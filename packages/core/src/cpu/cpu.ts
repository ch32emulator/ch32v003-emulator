// CPU state, CSRs, traps and the slow paths shared by both dispatch variants
// (ZADANI.md §5.5, §5.8–§5.10). The hot loops live in cpuDispatchA.ts / cpuDispatchB.ts.
import type { WarningLog } from '../assumptions';
import { BusStatus } from '../bus/bus';
import type { Bus } from '../bus/bus';
import { BP_FLAG } from '../bus/decodeCache';
import { flashOffset, ramOffset } from '../bus/memmap';
import type { ChipDesc, CoreMeasured } from '../chips/chip';
import type { Scheduler } from '../scheduler/scheduler';
import { applyState, describeState } from '../snapshot/state';
import type { StateArchive, StateObject } from '../snapshot/state';
import type { TimingModel } from '../timing/model';
import {
  CSR,
  Cause,
  EXC_VECTOR,
  INTSYSCR_HWSTKEN,
  INTSYSCR_INESTEN,
  INTSYSCR_STORED_MASK,
  MTVEC_MASK,
  MHARTID_VALUE,
  MSTATUS_MIE,
  MSTATUS_MPIE,
  MSTATUS_MPOP,
  MSTATUS_MPP,
  MSTATUS_MPPOP,
  MVENDORID_VALUE,
} from './csr';
import { Decoded, decode } from './decode';
import { FETCH_RING_MASK, FS } from './fetchslots';
import { Op, OP_CLASS, OpClass, SINK } from './ops';

/** Registers stacked by HPE, in stack order from N−4 downwards (manual table 3-3): x1, x5, x6, x7, x10–x15. */
const HPE_REGS: readonly number[] = [1, 5, 6, 7, 10, 11, 12, 13, 14, 15];

export const CpuState = { RUNNING: 0, SLEEP: 1, HALTED: 2 } as const;
export const HaltReason = {
  NONE: 0,
  BREAKPOINT: 1,
  EBREAK: 2,
  STEP: 3,
  /** Halt requested by the user / debugger (pause, Ctrl-C). */
  PAUSE: 4,
  /** `reset halt`: stopped before the first instruction after a chip reset. */
  RESET: 5,
  /** Strict mode found an error in the emulated hardware (short circuit, …): the instruction completed, then the chip halted. */
  FAULT: 6,
} as const;
/** Why `runUntil` returned. */
export const StopReason = {
  /** `cycles >= limit` reached. */
  LIMIT: 0,
  /** Breakpoint, ebreak or other halt; see `Cpu.haltReason`. */
  HALTED: 1,
  /** Asleep (wfi) with no event before the limit and an infinite limit. */
  SLEEPING_FOREVER: 2,
  /** A peripheral read needs the board to synchronize first; the instruction was NOT executed (ZADANI.md §5.4, §5.12). */
  NEED_SYNC: 3,
} as const;

export interface CpuConfig {
  /** The core of the chip description: identification CSRs, extensions (ZADANI.md §5.13). */
  core: ChipDesc['core'];
  /** Strict mode: unknown CSRs / unmapped accesses raise exceptions (ZADANI.md §11). */
  strict?: boolean;
  /** Override of the XW extension of the core (tests only). */
  xw?: boolean;
  /** A debugger is attached: `ebreak` halts instead of raising exception 3 (ZADANI.md §5.9). */
  haltOnEbreak?: boolean;
  chipId?: string;
}

/** Readable state of the core (`describeState`): the fields of `Cpu.visitState`. */
export type CpuSnapshot = StateObject & { readonly regs: number[]; readonly pc: number; readonly cycles: number; readonly state: number };

/** A hot loop (`runFast`: instruction model, `runCal`: calibrated model; ZADANI.md §5.7). */
export type RunFunction = (cpu: Cpu, limit: number) => number;

export interface RunFunctions {
  readonly fast: RunFunction;
  readonly cal: RunFunction;
}

export class Cpu {
  /** x0–x15 plus the sink register at index 16 (ZADANI.md §5.5). */
  readonly regs = new Int32Array(17);
  pc = 0;
  cycles = 0;
  state: number = CpuState.RUNNING;
  haltReason: number = HaltReason.NONE;

  // --- CSRs (separate fields, mstatus is composed on read; ZADANI.md §5.5)
  mie = 0;
  mpie = 0;
  mpop = 0;
  mppop = 0;
  mtvec = 0;
  mscratch = 0;
  mepc = 0;
  mcause = 0;
  /**
   * What a standard RISC-V `mtval` would hold after the last trap (faulting address, instruction bits). The CSR of the chip
   * reads 0 (A-002), so the firmware never sees this; it is for the debug API and the tests.
   */
  faultValue = 0;
  /**
   * The one hidden copy of mepc and mcause: written when a trap nests in a handler, read back by the `mret` that returns
   * to a handler (A-034). A third level therefore loses the values of the first.
   */
  private mepcShadow = 0;
  private mcauseShadow = 0;
  /** The NMI keeps the values of the context it preempted apart (`core.measured.nmiUnmaskable`): every level returns right, also a third one (probe_core_a c4). */
  private nmiEpc = 0;
  private nmiCause = 0;
  intsyscr = 0;
  dbgmcuCr = 0;
  dcsr = 0;
  dpc = 0;
  dscratch0 = 0;
  dscratch1 = 0;

  // --- interrupt interface (PFIC arrives in M2/M6): the CPU tests only these booleans
  /** An interrupt is pending and enabled by the interrupt controller (taken when MIE = 1). */
  irqPending = false;
  /** Number of the pending interrupt (mcause code, vector index). */
  irqNumber = 0;
  /** Called when an interrupt is taken (the controller marks it active). */
  interruptAck: ((irq: number) => void) | null = null;
  /**
   * Called by `mret` after the PC/MIE update with the interrupt that ended (−1: an exception or nothing
   * was left); the controller ends the service routine. Returns true when the core must go to sleep
   * (SLEEPONEXIT after the last level, ZADANI.md §5.9, §5.10).
   */
  mretHook: ((irq: number) => boolean) | null = null;
  /** Direct handler address of `irq` when a VTF channel serves it, else −1 (ZADANI.md §5.9 bod 6). */
  vtfLookup: ((irq: number) => number) | null = null;
  /** The interrupt controller must recompute (INTSYSCR changed: nesting rules). */
  recomputeHook: (() => void) | null = null;
  /**
   * Entered exception / interrupt contexts, innermost last: the interrupt number, or −1 for a synchronous
   * exception (§5.9: `mret` ends the innermost one; at most 2 levels nest, manual chapter 3.3).
   */
  trapStack: number[] = [];
  /** WFE event register: set by SETEVENT, EXTI events, SEVONPEND (manual chapter 5.2); consumed by WFE. */
  eventLatch = false;
  /** `PFIC_SCTLR.WFITOWFE`: a `wfi` is executed as WFE. */
  wfiToWfe = false;
  /** The current sleep was entered like a WFE (it is also woken by the event register). */
  sleepWfe = false;
  /** The sleeping core found a wake-up condition and continues at this cycle (`planWake`, A-037); −1: none yet. */
  wakeAt = -1;
  /** That cycle has come (the event CPU_WAKE ran). */
  wakeNow = false;
  /** An interrupt came while the core was falling asleep: nothing wakes it any more, only a reset (measured, A-037). */
  hung = false;
  /**
   * The chip does not wake at once: it looks for a wake-up condition only at fixed moments after falling asleep and needs some time to
   * start (A-037). Set by the machine when the timing model knows them: returns the cycle at which the core continues and schedules
   * an event for it, or −1 when the request hangs the core. null: the core wakes at once.
   */
  planWake: (() => number) | null = null;
  /** The core runs again behind a sleep (the DMA of the CH32V003 goes on). */
  wakeHook: (() => void) | null = null;
  /** The core hung (a warning of the machine). */
  hangHook: (() => void) | null = null;
  /** An exception came while an exception handler ran: the core locks up (`core.measured.lockup`); the machine resets the chip or stops the core. */
  lockupHook: (() => void) | null = null;
  /**
   * The PWR peripheral calls this when the core goes to sleep (`wfi`, sleep on exit): SLEEPDEEP with PDDS is standby (M14, TRM 2.3.3).
   * CH32V00x: it sets `standby` when the core really enters it. CH32V003: the core sleeps as usual, the clocks stop later (`Machine.stopClocks`).
   */
  sleepHook: (() => void) | null = null;
  /** The clocks of the chip stand (the standby of the CH32V003, `Machine.stopClocks`): nothing wakes the core before they run again. */
  noClock = false;
  /** CH32V00x: the core is in standby: only the sources of `standbyWake` (EXTI event / interrupt, AWU) wake it, not pending interrupts of other peripherals. */
  standby = false;
  standbyWake = false;
  /**
   * The flash does not answer (CH32V003, `Bus.flashClosed`, docs/FLASH.md): the core stands (state `SLEEP`) until it does. Unlike a sleep nothing else ends it and no interrupt is taken before.
   * With `hung` it stands until a reset.
   */
  flashWait = false;
  /** The instruction under way ends with such a wait: a half word store that programs, a `wfi`, an entry through a vector table in the flash. */
  private flashHold = false;
  /** A `wfi` waits for the flash: the core falls asleep only then (`wfi.*`). */
  private flashSleep = false;
  /** The answer of the flash changed: the hot loop has to pass `service` and look at it again. */
  private flashChanged = false;
  /** The next instruction and the end of the code words the prefetcher had when the flash was closed: they are still executed (`core.*`); −1: none. */
  private prefetchPc = -1;
  private prefetchEnd = 0;
  /** The core touched the flash in the moment behind an operation and stopped (a warning of the machine). */
  flashHangHook: (() => void) | null = null;
  /** Number of interrupt entries so far and the PC of the last one (single-stepping counts entry + first instruction as one step). */
  irqEntries = 0;
  irqEntryPc = -1;
  /** Synchronous exceptions taken (illegal instruction, faults, ecall, ebreak without a debugger): `--expect nofault`. */
  exceptions = 0;

  /** Address of a breakpoint that must be ignored once when resuming from it. */
  bpSkipPc = -1;
  /** Breakpoints are passed without stopping (the silent replay of reverse debugging, ZADANI.md §7.4); not part of the state. */
  bpSuppress = false;
  /** The core was in `SLEEP` when a debugger halted it (A-033: sleep cannot be applied while halted). */
  resumeSleep = false;
  /** Cycle at which the core last went to sleep: where reverse debugging looks for the last step of a sleeping chip (M15, ZADANI.md §7.4). */
  sleepSince = 0;
  /** Cycle at which the hot loop must call `service` (min of limit and next event, or −1). */
  stopAt = 0;
  /** `limit` of the running `runUntil`. */
  runLimit = 0;
  /**
   * Events of the chip scheduler with `cycle >= eventLimit` are NOT executed (they stay due until a later run). The lockstep
   * scheduler sets it to the limit of a slice: an event is an action with a key (§6.2) and may run only while that key is
   * the smallest of the board; an instruction that straddles the limit must not drag the events behind it along. Default:
   * no limit (a chip that runs alone).
   */
  eventLimit = Infinity;
  /** Variation mode (§6.8): extra cycles of an interrupt entry, a stateless function of the key (cycle) of the entry. */
  irqJitter: ((cycle: number) => number) | null = null;
  /**
   * Set when `runUntil` returned `LIMIT` because the next instruction, stalled by instruction fetch,
   * would only START at or after the limit: the cycle at which it will start (otherwise 0).
   */
  stallStart = 0;
  /** An instruction at `stallPc` (a jump target) waits for its fetch since `stallBase`: the stream restarts at that cycle whatever events interrupt the wait (−1: none). */
  stallPc = -1;
  stallBase = 0;

  strict: boolean;
  xw: boolean;
  /** The core multiplies (Zmmul of V2C): the decoder produces `mul*`, the hot loop of the core has their cases. */
  readonly zmmul: boolean;
  /** What the core does as measured, where the manual says nothing or else (docs/CORE.md); null: as the manual says (CH32V00x). */
  readonly measured: CoreMeasured | null;
  /** The NMI is taken whatever MIE says. */
  private readonly nmiFree: boolean;
  /** The cache entry where code from outside the flash and the SRAM is decoded, one instruction at a time (`core.measured.fetchAnywhere`). */
  private readonly foreignEntry: number;
  private readonly core: ChipDesc['core'];
  /** Timing rules of the core (`core.timingRules`, decided 2026-12-20 for the CH32V003 only): Q3 the first word of the handler during the entry, Q4 an exception enters like an interrupt. */
  private readonly handlerFirstWord: boolean;
  private readonly trapAsInterrupt: boolean;
  haltOnEbreak: boolean;
  readonly chipId: string | undefined;

  readonly bus: Bus;
  readonly sched: Scheduler;
  private timing: TimingModel;
  private readonly warnings: WarningLog;
  private readonly dec = new Decoded();
  private readonly runs: RunFunctions;
  /** Cycles added to every taken branch/jump (copied from the timing model). */
  private takenPenalty = 0;
  /** Cycles charged for entering a synchronous exception (from the timing model). */
  private trapCycles = 0;

  constructor(
    bus: Bus,
    sched: Scheduler,
    timing: TimingModel,
    runs: RunFunctions,
    cfg: CpuConfig,
  ) {
    this.bus = bus;
    this.sched = sched;
    this.timing = timing;
    this.runs = runs;
    this.warnings = bus.warnings;
    this.strict = cfg.strict ?? false;
    this.core = cfg.core;
    this.xw = cfg.xw ?? cfg.core.extensions.includes('xw');
    this.zmmul = cfg.core.extensions.includes('zmmul');
    this.measured = cfg.core.measured ?? null;
    this.handlerFirstWord = cfg.core.timingRules.handlerFirstWord;
    this.trapAsInterrupt = cfg.core.timingRules.trapAsInterrupt;
    this.nmiFree = this.measured?.nmiUnmaskable === true;
    this.foreignEntry = bus.cache.foreignEntry;
    bus.busFaults = this.measured?.busFaults ?? [];
    this.haltOnEbreak = cfg.haltOnEbreak ?? false;
    this.chipId = cfg.chipId;
    this.takenPenalty = timing.takenPenalty;
    this.trapCycles = timing.trapCycles;
    bus.strict = this.strict;
    bus.chipId = this.chipId;
  }

  /** Reset values (manual chapter 7): PC = 0 (ZADANI.md §5.3), CSRs 0. Cycles keep running. */
  reset(): void {
    this.pc = 0;
    this.state = CpuState.RUNNING;
    this.standby = false;
    this.standbyWake = false;
    this.haltReason = HaltReason.NONE;
    this.mie = this.mpie = this.mpop = this.mppop = 0;
    this.mtvec = this.faultValue = 0;
    // the CH32V003 keeps mscratch, mepc and mcause through a reset (probe_core_b d3): only the power-on clears them (`powerOnCsrs`)
    if (this.measured?.resetKeepsTrapCsrs !== true) this.mscratch = this.mepc = this.mcause = 0;
    this.mepcShadow = this.mcauseShadow = this.nmiEpc = this.nmiCause = 0;
    this.intsyscr = 0;
    this.irqPending = false;
    this.wakeAt = -1;
    this.wakeNow = false;
    this.hung = false;
    this.trapStack = [];
    this.eventLatch = false;
    this.sleepWfe = false;
    this.bpSkipPc = -1;
    this.resumeSleep = false;
    this.stallPc = -1;
    this.flashWait = this.flashHold = this.flashSleep = false;
    this.flashChanged = true;
    this.prefetchPc = -1;
    this.timing.resetFetch();
    // dbgmcuCr and the debug CSRs are not reset (debug module state, A-020 is analogous).
  }

  /** The CSRs a reset keeps start at 0 behind a power-on. */
  powerOnCsrs(): void {
    this.mscratch = this.mepc = this.mcause = 0;
  }

  /** May the pending interrupt be taken now? The NMI of the CH32V003 does not look at MIE (probe_core_a c4). */
  private takeable(): boolean {
    return this.irqPending && (this.mie !== 0 || (this.nmiFree && this.irqNumber === 2));
  }

  setStrict(strict: boolean): void {
    this.strict = strict;
    this.bus.strict = strict;
  }

  /** Change timing model; the decoded cycle counts are invalidated. */
  setTimingModel(timing: TimingModel): void {
    this.timing = timing;
    this.takenPenalty = timing.takenPenalty;
    this.trapCycles = timing.trapCycles;
    this.bus.cache.clear();
  }

  getTimingModel(): TimingModel {
    return this.timing;
  }

  // ---------------------------------------------------------------- run

  /**
   * Execute instructions while `cycles < limit` (ZADANI.md §5.12): every
   * instruction whose start is before the limit runs. Returns a `StopReason`.
   */
  runUntil(limit: number): number {
    if (this.state === CpuState.HALTED) return StopReason.HALTED;
    this.runLimit = limit;
    this.stallStart = 0;
    return (this.timing.fetchEnabled ? this.runs.cal : this.runs.fast)(this, limit);
  }

  /** `stopAt` for the hot loop: −1 forces a visit of `service` (interrupt takeable). */
  calcStop(): number {
    if (this.flashChanged || this.state !== CpuState.RUNNING || this.takeable()) return -1;
    const next = this.sched.nextCycle;
    return next < this.runLimit ? next : this.runLimit;
  }

  /**
   * Slow path between instructions: events, interrupts, sleep, limit.
   * Returns −1 to continue the hot loop (with `stopAt` updated) or a `StopReason`.
   */
  service(): number {
    for (;;) {
      // (read every time: a peripheral may end the slice of the board early, `ChipContext.endSlice`)
      const limit = this.runLimit;
      if (this.state === CpuState.HALTED) return StopReason.HALTED;
      this.flashChanged = false;
      if (this.flashHold) {
        this.flashHold = false;
        if (this.bus.flashClosed !== 0) this.waitFlash(false);
        else if (this.flashSleep) { // (the operation ended while a debugger held the core)
          this.flashSleep = false;
          this.wfi();
        }
      }
      if (this.cycles >= this.sched.nextCycle) {
        this.sched.runDue(this.cycles < this.eventLimit ? this.cycles : this.eventLimit - 1);
        // an event of a peripheral samples a net whose other drivers are behind: the chip waits (§6.4 pravidlo 1)
        if (this.sched.blocked) return StopReason.NEED_SYNC;
        if (this.runLimit !== limit) continue; // an event gave the cycles another meaning (HCLK, the clocks of a standby)
      }
      if (this.state === CpuState.SLEEP) {
        // the standby has a wake-up of its own (`standbyWake`), it does not follow the moments of the sleep
        if (this.planWake !== null && this.wakeAt < 0 && !this.standby && !this.flashWait && this.wakeRequest()) {
          this.wakeAt = this.planWake();
          if (this.wakeAt < 0) this.hang();
        }
        if (this.wakeCondition()) {
          // wake-up: the event register is consumed by the sleep that it ended (manual chapter 5.2)
          if (this.sleepWfe) this.eventLatch = false;
          this.state = CpuState.RUNNING;
          this.wakeAt = -1;
          this.wakeNow = false;
          this.sleepWfe = false;
          if (this.standby) {
            this.standby = false;
            this.standbyWake = false;
          }
          this.cycles += this.timing.irqWakeCycles;
          this.wakeHook?.();
        } else {
          const next = this.sched.nextCycle;
          const target = next < limit ? next : limit;
          if (target === Infinity) return StopReason.SLEEPING_FOREVER;
          if (target > this.cycles) this.cycles = target; // idle time skips ahead (ZADANI.md §5.10)
          if (this.cycles >= limit) return StopReason.LIMIT;
          continue; // an event is due at `cycles`; it runs at the top of the loop
        }
      }
      if (this.takeable()) {
        this.takeInterrupt();
        continue;
      }
      if (this.cycles >= limit) return StopReason.LIMIT;
      this.stopAt = this.calcStop();
      if (this.cycles < this.stopAt) return -1;
      // an event became due while we were handling others
    }
  }

  /**
   * What ends a sleep (measured, A-037): an interrupt that would be taken (with MIE = 0 nothing wakes a `wfi`), and for a WFE the event
   * register. SEVONPEND turns a new pending interrupt into an event, so it helps a WFE only.
   */
  private wakeRequest(): boolean {
    if (this.hung || this.noClock) return false;
    return this.takeable() || (this.eventLatch && this.sleepWfe);
  }

  private hang(): void {
    this.hung = true;
    this.hangHook?.();
  }

  /** Does the sleeping core continue now? (`planWake`: a request alone is not enough, its moment must have come.) */
  wakeCondition(): boolean {
    if (this.flashWait) return false;
    if (this.standby) return this.standbyWake;
    return this.wakeAt >= 0 ? this.wakeNow : this.wakeRequest();
  }

  /**
   * `wfi` (manual chapter 5): sleep until `wakeRequest`; an interrupt that can be taken now is taken instead. With `PFIC_SCTLR.WFITOWFE` the instruction acts as
   * WFE: an event that is already registered is consumed and the core does not sleep at all (ch32fun `__WFE`
   * relies on it: SETEVENT, then two `wfi`). Called with `pc` already behind the `wfi`.
   */
  wfi(): void {
    if (this.wfiToWfe && this.eventLatch) {
      this.eventLatch = false;
      return;
    }
    if (this.bus.flashClosed !== 0) { // the core cannot fall asleep before the flash has finished
      this.flashSleep = this.flashHold = true;
      return;
    }
    this.sleepWfe = this.wfiToWfe;
    if (this.wakeRequest()) return;
    this.state = CpuState.SLEEP;
    this.sleepSince = this.cycles;
    this.sleepHook?.();
  }

  // --------------------------------------------------------------- flash

  /**
   * The flash is closed by the store under way (docs/FLASH.md). `fromCpu`: the core executes it and goes on with the two code words behind it that the prefetcher has already (measured with
   * 32-bit instructions, `core.*`). `hold`: the store itself waits for the end of the operation.
   */
  flashCloses(fromCpu: boolean, hold: boolean): void {
    this.flashChanged = true;
    if (hold) this.flashHold = true;
    this.prefetchPc = -1;
    if (!fromCpu || hold) return;
    const next = this.pc + ((this.bus.peek(this.pc, 2) & 3) === 3 ? 4 : 2);
    this.prefetchPc = next;
    this.prefetchEnd = ((next + 3) & ~3) + 8;
  }

  /** The flash answers again. */
  flashOpens(): void {
    this.flashChanged = true;
    this.prefetchPc = -1;
    if (!this.flashWait || this.hung) return;
    this.flashWait = false;
    const halted = this.state === CpuState.HALTED; // a debugger halted the core while it waited
    this.state = CpuState.RUNNING;
    if (this.flashSleep) {
      this.flashSleep = false;
      this.wfi();
    }
    if (halted) {
      this.resumeSleep = (this.state as number) === CpuState.SLEEP;
      this.state = CpuState.HALTED;
    }
  }

  /** The core stands until the flash answers. `access`: it wants to read the flash now, which stops it for good in the moment behind an operation (`gap.*`). */
  waitFlash(access: boolean): void {
    this.flashWait = true;
    this.state = CpuState.SLEEP;
    this.sleepSince = this.cycles;
    if (this.bus.flashClosed === 3 || (access && this.bus.flashClosed === 2)) {
      this.hung = true;
      if (this.bus.flashClosed === 2) this.flashHangHook?.();
    }
  }

  private vectorFromClosedFlash(): void {
    this.flashHold = this.flashChanged = true;
    if (this.bus.flashClosed === 2) {
      this.flashHold = false;
      this.waitFlash(true);
    }
  }

  /**
   * The hot loop finds no code at `pc`: the flash is closed, or the address is not executable. Returns the cache index of an instruction that the prefetcher still has, −1 when the core waits
   * for the flash, −2 when the address is not executable.
   */
  fetchClosed(pc: number): number {
    const off = this.bus.flashClosed === 0 ? -1 : flashOffset(this.bus.mem, pc);
    if (off < 0) return this.measured?.fetchAnywhere === true ? this.fetchForeign(pc) : -2;
    if (pc === this.prefetchPc) {
      const end = pc + ((this.bus.flash16[off >> 1]! & 3) === 3 ? 4 : 2);
      if (end <= this.prefetchEnd) {
        this.prefetchPc = end;
        return off >> 1;
      }
    }
    this.prefetchPc = -1;
    this.waitFlash(true);
    return -1;
  }

  /**
   * Code outside the flash and the SRAM (`core.measured.fetchAnywhere`): the CH32V003 fetches it like a load reads it, from a register of a peripheral, the system flash or an address
   * without memory (which reads 0, an illegal instruction); only the ranges `busFaults` raise the access fault (probe_core_a b1). The instruction is decoded into one spare entry each time;
   * its words are read without side effects and timed like the SRAM. Returns that entry, or −2.
   */
  private fetchForeign(pc: number): number {
    if (this.bus.faults(pc)) return -2;
    const lo = this.bus.peek(pc, 2);
    let hi = 0;
    if ((lo & 3) === 3) {
      if (this.bus.faults((pc + 2) >>> 0)) return -2;
      hi = this.bus.peek((pc + 2) >>> 0, 2);
    }
    this.csrWarn('W-FETCH', `code fetched from 0x${(pc >>> 0).toString(16)}, outside the flash and the SRAM`);
    this.fillEntry(this.foreignEntry, lo, hi);
    return this.foreignEntry;
  }

  private takeInterrupt(): void {
    const n = this.irqNumber;
    this.irqPending = false;
    this.trap(n, true, 0);
    this.irqEntries++;
    this.irqEntryPc = this.pc;
    this.interruptAck?.(n);
  }

  // --------------------------------------------------------------- traps

  /**
   * Enter an exception or interrupt (ZADANI.md §5.9, manual chapter 2.2).
   * For exceptions `pc` is the faulting instruction; for interrupts the caller
   * has already advanced `pc` to the next unexecuted instruction.
   *
   * MIE stays set while the nesting level is below the last one (INESTEN, manual 2.2 bod 3, levels counted over exceptions
   * and interrupts), HPE stacks 10 registers (HWSTKEN, manual 3.4), a trap inside a handler saves mepc and mcause in the
   * hidden copy (A-034); an interrupt entry costs `irq.entry.*` cycles (§5.11.1 bod 5).
   */
  trap(cause: number, isInterrupt: boolean, tval: number): void {
    if (!isInterrupt) this.exceptions++;
    const m = this.measured;
    if (this.trapStack.length > 0) {
      if (isInterrupt && cause === 2 && this.nmiFree) {
        this.nmiEpc = this.mepc;
        this.nmiCause = this.mcause;
      } else {
        this.mepcShadow = this.mepc;
        this.mcauseShadow = this.mcause;
      }
    }
    this.mepc = this.pc & ~1;
    this.mcause = isInterrupt ? (0x8000_0000 | cause) >>> 0 : cause;
    this.faultValue = tval >>> 0;
    if (m !== null) {
      // an exception while an exception handler runs locks the core up (probe_core_b d1): mcause and mepc tell which one, the machine resets the chip or stops the core
      if (m.lockup && !isInterrupt && this.trapStack.length > 0 && this.trapStack[this.trapStack.length - 1] === -1) {
        this.lockupHook?.();
        if (this.trapAsInterrupt) this.cycles += this.trapCycles; // (without Q4 `raise` charges it)
        return;
      }
      if (m.trapSetsEvent) this.eventLatch = true; // every entry leaves an event for the next WFE (probe_core_a c8)
    }
    this.mpie = this.mie;
    // Without nesting MIE is cleared; with INESTEN it stays set until the last of two levels is entered.
    const levelAfter = this.trapStack.length + 1;
    if ((this.intsyscr & INTSYSCR_INESTEN) === 0 || levelAfter >= 2) this.mie = 0;
    this.trapStack.push(isInterrupt ? cause : -1);
    this.mppop = this.mpop;
    this.mpop = 0;
    if (this.state === CpuState.SLEEP) this.state = CpuState.RUNNING;
    this.prefetchPc = -1;
    const t = this.timing;
    const hpe = (this.intsyscr & INTSYSCR_HWSTKEN) !== 0;
    if (hpe) {
      // interrupts and synchronous exceptions alike (A-034, HWCHECK.ECALL_HPE)
      this.hpePush();
      this.mpop = 1; // the entered context must be unstacked by mret
    }
    // where the handler starts: VTF (interrupts only, whatever mtvec says, §5.9 bod 6), else mtvec
    let vectorRead = false;
    const vtf = isInterrupt && this.vtfLookup !== null ? this.vtfLookup(cause) : -1;
    if (vtf >= 0) {
      this.pc = vtf >>> 0;
    } else {
      const mtvec = this.mtvec;
      const base = mtvec & ~3;
      if ((mtvec & 1) === 0) {
        this.pc = base >>> 0; // MODE0 = 0: unified entry
      } else {
        // MODE0 = 1: base + 4 × n; synchronous exceptions use entry 3 (EXC), §5.9 bod 6.
        const n = isInterrupt ? cause : EXC_VECTOR;
        const entry = (base + 4 * n) >>> 0;
        if ((mtvec & 2) === 0) {
          this.pc = entry; // MODE1 = 0: the entry holds an instruction
        } else {
          // MODE1 = 1: the entry holds the absolute address of the handler.
          const closed = this.bus.flashClosed !== 0 && flashOffset(this.bus.mem, entry) >= 0;
          this.pc = ((closed ? this.bus.peek(entry, 4) : this.bus.read(entry, 4)) & ~1) >>> 0;
          if (closed) this.vectorFromClosedFlash();
          vectorRead = true;
        }
      }
    }
    if (!isInterrupt && !this.trapAsInterrupt) {
      // without the rule Q4 (`core.timingRules`, CH32V00x: the model of 2026-12-13): `raise` charges `ctrl.trap` after the entry, HPE on top,
      // no vector read; the handler is fetched as a new stream from the end of the entry
      if (hpe) this.cycles += t.hpePushCycles;
      return;
    }
    // Entry (measured 2026-12-12, docs/ANALYZA-Q024.md J3): the HPE stacking overlaps the read of the vector table, and the fetch of the
    // handler runs during the entry; only a handler in SRAM waits for the end of the stacking (the stack occupies the SRAM). A synchronous
    // exception enters the same way, with `ctrl.trap` in place of `irq.entry.*` (Q4, decided 2026-12-19: EXC.*.E, docs/TIMING.md).
    const take = this.cycles;
    let entry: number;
    if (isInterrupt) {
      entry = t.irqEntryBase;
      if (this.irqJitter !== null) entry += this.irqJitter(take);
      if (vtf >= 0) entry += t.irqEntryVtf;
    } else {
      entry = this.trapCycles;
    }
    const vec = vectorRead ? t.irqEntryVectorAbs : 0;
    const push = hpe ? t.hpePushCycles : 0;
    const total = entry + (vec > push ? vec : push);
    if (t.fetchEnabled) {
      if (this.handlerFirstWord) {
        // the HPE stacking writes the SRAM beside the entry: a handler in flash goes on fetching after the entry proper (J3.*.FLASH.*.HPE.E)
        this.handlerFetch(take, take + entry + vec, take + total, hpe);
      } else {
        // without the rule Q3 (CH32V00x): the fetch of the handler starts at the take, `fetch.depth` words (J3 of 2026-12-13)
        t.fs[FS.SEQ_OFF] = -1; // a new fetch stream (J1)
        this.stallPc = this.pc;
        this.stallBase = hpe && ramOffset(this.bus.mem, this.pc) >= 0 ? take + total : take;
      }
    }
    this.cycles = take + total;
  }

  /**
   * The fetch of the handler during an entry that starts at `take`, is done at `entered` and runs the handler at `end` (the HPE stacking may
   * take longer; Q3, decided 2026-12-19, docs/TIMING.md): only the first word of the handler comes during the entry (requested when the entry
   * starts, by a handler in SRAM with HPE when the stacking ends), the prefetcher reads the next one only after the entry (J3.*.MIS.E,
   * J3.VTF.FLASH.ALU1ST.E: the chip fetches one word, not `fetch.depth`).
   */
  private handlerFetch(take: number, entered: number, end: number, hpe: boolean): void {
    const t = this.timing;
    const mem = this.bus.mem;
    const ro = ramOffset(mem, this.pc);
    const fo = ro >= 0 ? -1 : flashOffset(mem, this.pc);
    if (ro < 0 && fo < 0) {
      // a handler outside the flash and the SRAM (`fetchForeign`): a plain new stream
      t.fs[FS.SEQ_OFF] = -1;
      this.stallPc = this.pc;
      this.stallBase = take;
      return;
    }
    const off = ro >= 0 ? mem.flash.size + ro : fo;
    const w0 = off >>> 2;
    const word = ro >= 0 ? t.sramWordCycles : t.flashWordCycles;
    let first = hpe && ro >= 0 ? end : take;
    const busFree = t.fs[FS.BUS_FREE]!;
    if (busFree > first) first = busFree;
    const arrive = first + word;
    const fs = t.fs;
    t.arriveRing[w0 & FETCH_RING_MASK] = arrive;
    fs[FS.SEQ_OFF] = off;
    fs[FS.LAST_WORD] = w0;
    fs[FS.LAST_ARRIVE] = arrive > entered ? arrive : entered; // the next word is read after the entry
    fs[FS.STREAM_START] = w0;
    fs[FS.CONSUMED] = w0;
    this.stallPc = -1;
  }

  /**
   * HPE prologue (manual 3.4, table 3-3): x1, x5, x6, x7, x10–x15 go to N−4 … N−40 of the user stack and SP becomes N−48.
   * The words at N−44 and N−48 are left untouched (A-034, HWCHECK.HPE_FRAME).
   */
  private hpePush(): void {
    const regs = this.regs;
    const n = regs[2]! >>> 0;
    const bus = this.bus;
    const list = this.hpeRegs();
    if ((n & 3) !== 0 && this.measured !== null) this.csrWarn('W-HPE-SP', `HPE with sp = 0x${n.toString(16)}: the chip stacks the registers word by word, but takes back other values at the mret`);
    for (let k = 0; k < list.length; k++) bus.write(this.hpeAddr((n - 4 - 4 * k) >>> 0), 4, regs[list[k]!]!);
    regs[2] = (n - 48) | 0;
  }

  /** HPE epilogue of `mret`: the inverse of `hpePush`. */
  private hpePop(): void {
    const regs = this.regs;
    const bus = this.bus;
    const sp = regs[2]! >>> 0;
    const n = (sp + 48) >>> 0;
    const list = this.hpeRegs();
    for (let k = 0; k < list.length; k++) regs[list[k]!] = bus.read(this.hpeAddr((n - 4 - 4 * k) >>> 0), 4) | 0;
    regs[2] = n | 0;
  }

  /** The registers HPE stacks: with INTSYSCR.EABIEN only seven on the CH32V003, the frame stays 48 bytes (probe_core_a b7). */
  private hpeRegs(): readonly number[] {
    return (this.intsyscr & 4) !== 0 && this.measured !== null ? this.measured.hpeEabi : HPE_REGS;
  }

  /** An address of the HPE frame: every 0x2xxxxxxx is the SRAM on the CH32V003 (the frame wraps, probe_core_a b7); a word of the frame is aligned. */
  private hpeAddr(a: number): number {
    if (this.measured?.hpeWrap !== true) return a;
    a = (a & ~3) >>> 0;
    if (a >>> 28 !== 2) return a;
    const sram = this.bus.mem.sram;
    return (sram.base + ((a - sram.base) & (sram.size - 1))) >>> 0;
  }

  /** Raise a synchronous exception at the current PC and charge its entry (timing model: `trap`, or here after it without the rule Q4). */
  raise(cause: number, tval: number): void {
    this.trap(cause, false, tval);
    if (!this.trapAsInterrupt) this.cycles += this.trapCycles;
  }

  /** Halt the core from outside (pause, step end, reset-halt). A sleeping core remembers its sleep (A-033). */
  halt(reason: number): void {
    if (this.state === CpuState.HALTED) return;
    this.resumeSleep = this.state === CpuState.SLEEP;
    this.state = CpuState.HALTED;
    this.haltReason = reason;
  }

  /**
   * Resume after a halt (ZADANI.md §10.1). A breakpoint at the current PC is skipped once, whatever the
   * halt reason was (stepping onto a breakpoint address and then running must not stop again at once).
   * After an `ebreak` halt the `ebreak` itself is skipped (A-033), otherwise the core would halt on it forever.
   */
  resume(): void {
    if (this.state !== CpuState.HALTED) return;
    if (this.haltReason === HaltReason.EBREAK) {
      this.pc = (this.pc + ((this.bus.peek(this.pc, 2) & 3) === 3 ? 4 : 2)) >>> 0;
      this.bpSkipPc = -1;
    } else {
      this.bpSkipPc = this.pc;
    }
    this.state = this.resumeSleep ? CpuState.SLEEP : CpuState.RUNNING;
    this.resumeSleep = false;
    this.haltReason = HaltReason.NONE;
  }

  /**
   * `mret`: PC ← mepc, MIE ← MPIE, MPOP ← MPPOP (ZADANI.md §5.9). The innermost context ends: HPE restores the
   * registers when the context was stacked (MPOP), the interrupt controller ends the service routine and
   * `SLEEPONEXIT` puts the core to sleep after the last level (§5.10). Adds `irq.hpe.pop` cycles to `cycles`.
   */
  mret(): void {
    this.pc = this.mepc >>> 0;
    const ended = this.trapStack.length > 0 ? this.trapStack.pop()! : -1;
    if (this.mpop !== 0) {
      this.hpePop();
      this.cycles += this.timing.hpePopCycles;
    }
    if (this.trapStack.length > 0) {
      // back in an interrupted handler: its mepc and mcause return; in the main program they keep the last values (A-034)
      if (ended === 2 && this.nmiFree) {
        this.mepc = this.nmiEpc;
        this.mcause = this.nmiCause;
      } else {
        this.mepc = this.mepcShadow;
        this.mcause = this.mcauseShadow;
      }
    }
    this.mie = this.mpie;
    this.mpie = 1; // A-029: standard RISC-V (the manual only says MIE is restored)
    this.mpop = this.mppop;
    this.mppop = 0;
    if (this.mretHook?.(ended) === true) {
      const pending = this.irqPending && this.mie !== 0;
      // a pending interrupt: the instruction model takes it first and its `mret` goes to sleep; the chip falls asleep and hangs (A-037)
      if (pending && this.planWake === null) return;
      this.sleepWfe = false;
      this.state = CpuState.SLEEP;
      this.sleepSince = this.cycles;
      this.sleepHook?.();
      if (pending && !this.standby) this.hang();
    }
  }

  // ----------------------------------------------------------------- CSR

  private csrWarn(id: string, msg: string): void {
    this.warnings.warn(id, msg, this.chipId, this.pc);
  }

  /** mstatus as composed from its bits (manual Table 7-5; MPP is fixed to 0b11). */
  mstatus(): number {
    return (
      (MSTATUS_MPP |
        (this.mie ? MSTATUS_MIE : 0) |
        (this.mpie ? MSTATUS_MPIE : 0) |
        (this.mpop ? MSTATUS_MPOP : 0) |
        (this.mppop ? MSTATUS_MPPOP : 0)) >>>
      0
    );
  }

  /**
   * Read a CSR. Returns the value, or −1 when the access must raise an illegal-instruction
   * exception (strict mode, unknown/debug CSR). Values are unsigned 32-bit.
   */
  csrRead(addr: number): number {
    switch (addr) {
      case CSR.MSTATUS: return this.mstatus();
      case CSR.MISA: return this.core.misa;
      case CSR.MTVEC: return this.mtvec >>> 0;
      case CSR.MSCRATCH: return this.mscratch >>> 0;
      case CSR.MEPC: return this.mepc >>> 0;
      case CSR.MCAUSE: return this.mcause >>> 0;
      case CSR.MTVAL: return 0; // hard-wired (A-002)
      case CSR.INTSYSCR: return this.intsyscr >>> 0;
      case CSR.DBGMCU_CR: return this.dbgmcuCr >>> 0;
      case CSR.MARCHID: return this.core.marchid;
      case CSR.MIMPID: return this.core.mimpid;
      case CSR.MVENDORID: return MVENDORID_VALUE;
      case CSR.MHARTID: return MHARTID_VALUE;
      case CSR.DCSR:
      case CSR.DPC:
      case CSR.DSCRATCH0:
      case CSR.DSCRATCH1: {
        // Debug-mode registers (manual: DRW). From M-mode: tolerant storage + warning, strict: illegal (A-022).
        if (this.strict) return -1;
        this.csrWarn('A-022', `read of debug CSR 0x${addr.toString(16)} from machine mode`);
        return (addr === CSR.DCSR ? this.dcsr : addr === CSR.DPC ? this.dpc : addr === CSR.DSCRATCH0 ? this.dscratch0 : this.dscratch1) >>> 0;
      }
      default:
        if (this.strict) return -1;
        this.csrWarn('A-003', `read of unknown CSR 0x${addr.toString(16)} returns 0`);
        return 0;
    }
  }

  /** Write a CSR. Returns false when the access must raise exception 2 (strict mode). */
  csrWrite(addr: number, value: number): boolean {
    const v = value | 0;
    switch (addr) {
      case CSR.MSTATUS:
        this.mie = (v & MSTATUS_MIE) !== 0 ? 1 : 0;
        this.mpie = (v & MSTATUS_MPIE) !== 0 ? 1 : 0;
        this.mpop = (v & MSTATUS_MPOP) !== 0 ? 1 : 0;
        this.mppop = (v & MSTATUS_MPPOP) !== 0 ? 1 : 0;
        return true; // MPP is hard-wired to 0b11
      case CSR.MISA:
        return true; // legal, WARL: write ignored, no warning (ZADANI.md §5.8)
      case CSR.MTVEC:
        this.mtvec = (v & MTVEC_MASK) >>> 0;
        if ((v & 0x3fc) !== 0) {
          // manual chapter 3.2: the vector table base must be 1 KB aligned; the chip drops bits 9:2 (A-021)
          this.csrWarn('A-021', `mtvec base 0x${((v & ~3) >>> 0).toString(16)} is not 1 KB aligned; the core uses 0x${((v & 0xfffffc00) >>> 0).toString(16)}`);
        }
        return true;
      case CSR.MSCRATCH:
        this.mscratch = v >>> 0;
        return true;
      case CSR.MEPC:
        this.mepc = (v & ~1) >>> 0; // bit 0 is always 0
        return true;
      case CSR.MCAUSE:
        this.mcause = (this.measured !== null ? v & this.measured.mcauseMask : v) >>> 0; // CH32V003: bit 31 and bits 7:0 (probe_core_a a5)
        return true;
      case CSR.MTVAL:
        return true; // the write has no effect (A-002, HWCHECK.MTVAL_WRITE)
      case CSR.INTSYSCR:
        // bits 2:0 exist, the rest reads as 0 (A-004)
        this.intsyscr = v & INTSYSCR_STORED_MASK;
        this.recomputeHook?.(); // the nesting rules of the interrupt controller depend on INESTEN
        return true;
      case CSR.DBGMCU_CR:
        this.dbgmcuCr = v >>> 0;
        return true;
      case CSR.DCSR:
      case CSR.DPC:
      case CSR.DSCRATCH0:
      case CSR.DSCRATCH1:
        if (this.strict) return false;
        this.csrWarn('A-022', `write of debug CSR 0x${addr.toString(16)} from machine mode (stored)`);
        if (addr === CSR.DCSR) {
          if (this.measured === null) this.dcsr = v >>> 0; // CH32V003: the write is lost (A-022)
        } else if (addr === CSR.DPC) this.dpc = (this.measured !== null ? v & this.measured.dpcMask : v) >>> 0; // CH32V003: without bit 0 (A-022)
        else if (addr === CSR.DSCRATCH0) this.dscratch0 = v >>> 0;
        else this.dscratch1 = v >>> 0;
        return true;
      case CSR.MARCHID:
      case CSR.MIMPID:
      case CSR.MVENDORID:
      case CSR.MHARTID:
        // Read-only CSR: a real write is ignored with a warning, strict mode raises exception 2.
        if (this.strict) return false;
        this.csrWarn('A-003', `write to read-only CSR 0x${addr.toString(16)} ignored`);
        return true;
      default:
        if (this.strict) return false;
        this.csrWarn('A-003', `write to unknown CSR 0x${addr.toString(16)} ignored`);
        return true;
    }
  }

  /**
   * Execute a CSR instruction (ZADANI.md §5.8 access rules). `src` is the value of
   * rs1 (register forms) or the zero-extended 5-bit immediate. `flags`: bit 0 = do not
   * read (csrrw/csrrwi with rd = x0), bit 1 = do not write (csrrs/csrrc with rs1 = x0,
   * *i forms with uimm = 0). Returns false when exception 2 must be raised.
   */
  execCsr(op: number, addr: number, src: number, flags: number, rd: number): boolean {
    const kind = (op - Op.CSRRW) % 3; // CSRRW/CSRRWI = 0, rs = 1, rc = 2
    let old = 0;
    if ((flags & 1) === 0) {
      old = this.csrRead(addr);
      if (old < 0) return false;
    }
    if ((flags & 2) === 0) {
      // csrrs/csrrc always read first (flag bit 0 is never set for them).
      const nv = kind === 0 ? src : kind === 1 ? old | src : old & ~src;
      if (!this.csrWrite(addr, nv)) return false;
    }
    this.regs[rd] = old | 0;
    return true;
  }

  /** Reconstruct the 32-bit encoding of a CSR instruction (for `faultValue` of an illegal-instruction exception). */
  csrInsnBits(ci: number): number {
    const c = this.bus.cache;
    const op = c.op[ci]! & 0x7f;
    const kind = (op - Op.CSRRW) % 3;
    const isImm = op >= Op.CSRRWI;
    const rd = c.rd[ci]! === SINK ? 0 : c.rd[ci]!;
    const f3 = kind + 1 + (isImm ? 4 : 0);
    return (0x73 | (rd << 7) | (f3 << 12) | (c.rs1[ci]! << 15) | (c.imm[ci]! << 20)) >>> 0;
  }

  // ------------------------------------------------------------- decode

  /**
   * Decode the instruction at `pc` into cache entry `ci` (called on a cache miss).
   * Returns false after raising instruction access fault when the parcels cannot be
   * fetched (cannot happen for valid `ci`, except a 32-bit instruction on the last halfword).
   */
  decodeMiss(pc: number, ci: number): boolean {
    const bus = this.bus;
    let lo: number;
    let hi = 0;
    let room: number; // bytes available up to the end of the region
    const flashEntries = bus.cache.flashEntries;
    if (ci < flashEntries) {
      lo = bus.flash16[ci]!;
      room = bus.flash8.length - (ci << 1);
      if ((lo & 3) === 3 && room >= 4) hi = bus.flash16[ci + 1]!;
    } else {
      const k = ci - flashEntries;
      lo = bus.ram16[k]!;
      room = bus.ram8.length - (k << 1);
      if ((lo & 3) === 3 && room >= 4) hi = bus.ram16[k + 1]!;
    }
    if ((lo & 3) === 3 && room < 4) {
      this.pc = pc;
      this.raise(Cause.INSN_ACCESS, (pc + 2) >>> 0);
      return false;
    }
    const cache = bus.cache;
    // the entry that a write dropped is about to be used again: remember the write for the next snapshot (`DecodeCache.takeWritten`)
    if (cache.op[ci] === 0 && ci >= flashEntries) bus.ramPages.markRange((ci - flashEntries) << 1, 2);
    this.fillEntry(ci, lo, hi);
    return true;
  }

  /** Decode the parcels into cache entry `ci`, with the cycles of the timing model. */
  private fillEntry(ci: number, lo: number, hi: number): void {
    const d = this.dec;
    decode(lo, hi, d, this.xw, this.zmmul, this.measured?.systemIgnoresRegs === true);
    const cache = this.bus.cache;
    const len = d.len;
    const cls: number = OP_CLASS[d.op]!;
    let cyc: number;
    let cyc2: number;
    if (cls === OpClass.BRANCH_NT) {
      cyc = this.timing.execCycles(OpClass.BRANCH_NT, len);
      cyc2 = this.timing.execCycles(OpClass.BRANCH_T, len) + this.takenPenalty;
    } else {
      cyc = this.timing.execCycles(cls, len);
      // a fence refills the pipeline like a taken jump (measured 2026-12-12, docs/ANALYZA-Q024.md J1)
      if (cls === OpClass.JAL || cls === OpClass.JALR || cls === OpClass.MRET || cls === OpClass.FENCE) cyc += this.takenPenalty;
      cyc2 = cyc;
    }
    cache.rd[ci] = d.rd;
    cache.rs1[ci] = d.rs1;
    cache.rs2[ci] = d.rs2;
    cache.imm[ci] = d.imm;
    cache.len[ci] = len;
    cache.cyc[ci] = cyc;
    cache.cyc2[ci] = cyc2;
    cache.op[ci] = cache.bp[ci] !== 0 ? d.op | BP_FLAG : d.op;
  }

  /**
   * A store of the hot loop lands within 12 bytes behind its own instruction (a cheap test there): does it change the code word the prefetcher already has? The CH32V003 then executes the old
   * instruction (probe_core_a a4: the word behind the store; a fence, fence.i or a jump between them helps). The emulator executes the new one and warns (P22 a).
   */
  codeAhead(pc: number, addr: number, width: number, len: number): void {
    if (this.measured === null) return;
    const from = (pc + len) >>> 0;
    const to = (((from + 3) & ~3) + 4) >>> 0;
    if (addr + width <= from || addr >= to) return;
    this.csrWarn('W-SMC', `the store at 0x${(pc >>> 0).toString(16)} changes the code at 0x${(addr >>> 0).toString(16)} right behind it: the chip still executes the old instruction there (a fence or a jump in between fetches the new one)`);
  }

  /** Map an executable address to its cache index, or −1 (not executable: A-030). */
  cacheIndex(pc: number): number {
    const { mem, cache } = this.bus;
    const fo = flashOffset(mem, pc);
    if (fo >= 0) return fo >> 1;
    const ro = ramOffset(mem, pc);
    if (ro >= 0) return cache.flashEntries + (ro >> 1);
    return -1;
  }

  // -------------------------------------------------------- breakpoints

  addBreakpoint(addr: number): void {
    const ci = this.cacheIndex(addr);
    if (ci < 0) throw new RangeError(`breakpoint address 0x${addr.toString(16)} is not in flash or SRAM`);
    const cache = this.bus.cache;
    cache.bp[ci] = 1;
    if ((cache.op[ci]! & 0x7f) !== 0) cache.op[ci] = cache.op[ci]! | BP_FLAG;
  }

  removeBreakpoint(addr: number): void {
    const ci = this.cacheIndex(addr);
    if (ci < 0) return;
    const cache = this.bus.cache;
    cache.bp[ci] = 0;
    if ((cache.op[ci]! & 0x7f) !== 0) cache.op[ci] = cache.op[ci]! & ~BP_FLAG;
  }

  // ----------------------------------------------------- bus convenience

  /** Memory read with fault reporting for the slow paths; returns −1 on fault (strict mode). */
  busRead(addr: number, width: number): number {
    const v = this.bus.read(addr, width);
    return this.bus.status === BusStatus.OK ? v : -1;
  }

  // ------------------------------------------------------------- state

  /**
   * Everything that defines the core, without the timing model (the machine saves it) and the decode cache (never saved, ZADANI.md §5.2
   * bod 7: whoever changes a memory while restoring drops the entries of the pages that changed, §5.6).
   */
  visitState(a: StateArchive): void {
    // (the fields that change all the time come first: they share pages)
    this.cycles = a.num('cycles', this.cycles);
    this.pc = a.num('pc', this.pc);
    a.i32s('regs', this.regs);
    this.stallPc = a.num('stallPc', this.stallPc);
    this.stallBase = a.num('stallBase', this.stallPc >= 0 || a.loading ? this.stallBase : 0);
    // the start of an instruction that waits for its fetch at the limit of the last run (a restored chip must not keep the value of a later run)
    this.stallStart = a.num('stallStart', this.stallStart);
    this.state = a.u8('state', this.state);
    this.haltReason = a.u8('haltReason', this.haltReason);
    this.mie = a.u8('mie', this.mie);
    this.mpie = a.u8('mpie', this.mpie);
    this.mpop = a.u8('mpop', this.mpop);
    this.mppop = a.u8('mppop', this.mppop);
    this.irqPending = a.bool('irqPending', this.irqPending);
    this.wakeAt = a.num('wakeAt', this.wakeAt);
    this.wakeNow = a.bool('wakeNow', this.wakeNow);
    this.hung = a.bool('hung', this.hung);
    this.flashWait = a.bool('flashWait', this.flashWait);
    this.flashHold = a.bool('flashHold', this.flashHold);
    this.flashSleep = a.bool('flashSleep', this.flashSleep);
    this.prefetchPc = a.num('prefetchPc', this.prefetchPc);
    this.prefetchEnd = a.num('prefetchEnd', this.prefetchPc >= 0 || a.loading ? this.prefetchEnd : 0);
    if (a.loading) this.flashChanged = true;
    this.resumeSleep = a.bool('resumeSleep', this.resumeSleep);
    this.eventLatch = a.bool('eventLatch', this.eventLatch);
    this.sleepWfe = a.bool('sleepWfe', this.sleepWfe);
    this.standby = a.bool('standby', this.standby);
    this.standbyWake = a.bool('standbyWake', this.standbyWake);
    this.irqNumber = a.num('irqNumber', this.irqNumber);
    this.sleepSince = a.num('sleepSince', this.sleepSince);
    this.bpSkipPc = a.num('bpSkipPc', this.bpSkipPc);
    this.mepc = a.num('mepc', this.mepc);
    this.mcause = a.num('mcause', this.mcause);
    this.mepcShadow = a.num('mepcShadow', this.mepcShadow);
    this.mcauseShadow = a.num('mcauseShadow', this.mcauseShadow);
    this.nmiEpc = a.num('nmiEpc', this.nmiEpc);
    this.nmiCause = a.num('nmiCause', this.nmiCause);
    this.faultValue = a.num('faultValue', this.faultValue);
    this.exceptions = a.num('exceptions', this.exceptions);
    this.mtvec = a.num('mtvec', this.mtvec);
    this.mscratch = a.num('mscratch', this.mscratch);
    this.intsyscr = a.num('intsyscr', this.intsyscr);
    this.dbgmcuCr = a.num('dbgmcuCr', this.dbgmcuCr);
    this.dcsr = a.num('dcsr', this.dcsr);
    this.dpc = a.num('dpc', this.dpc);
    this.dscratch0 = a.num('dscratch0', this.dscratch0);
    this.dscratch1 = a.num('dscratch1', this.dscratch1);
    this.trapStack = a.list('trapStack', this.trapStack);
  }

  /** Readable state (tests, debugging). */
  saveState(): CpuSnapshot {
    return describeState(this) as unknown as CpuSnapshot;
  }

  loadState(s: CpuSnapshot): void {
    applyState(this, s);
    // the memories may have been replaced behind our back: drop every decoded entry (ZADANI.md §5.6)
    this.bus.cache.clear();
  }
}
