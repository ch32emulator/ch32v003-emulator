// One chip: CPU, bus, memories, scheduler, time base and the M2 peripherals
// (RCC, FLASH, SysTick, PFIC, debug module data registers, ESIG, EXTEN); ZADANI.md §5.1, §5.12.
// A Machine contains NO module-level state: any number of instances may coexist (§5.2 bod 6).
import { WarningLog } from './assumptions';
import { Bus, BusStatus } from './bus/bus';
import { FLASH_BASE, FLASH_SIZE, RAM_SIZE } from './bus/memmap';
import { Cpu, StopReason } from './cpu/cpu';
import type { CpuSnapshot } from './cpu/cpu';
import { runCal } from './cpu/cpuDispatchCal';
import { runFast } from './cpu/cpuDispatchFast';
import { parseElf } from './loader/elf';
import type { LoadedElf } from './loader/elf';
import { DebugModule } from './peripherals/debugmod';
import { EventKind } from './peripherals/context';
import type { ChipContext } from './peripherals/context';
import { Esig } from './peripherals/esig';
import { Exten } from './peripherals/exten';
import { FlashRegs } from './peripherals/flashreg';
import { Pfic } from './peripherals/pfic';
import { DEFAULT_CLOCK, Rcc } from './peripherals/rcc';
import type { ClockConfig } from './peripherals/rcc';
import { SysTick } from './peripherals/systick';
import { Purpose, draw } from './random/draw';
import { Scheduler } from './scheduler/scheduler';
import type { SchedulerState } from './scheduler/scheduler';
import { TimeBase, TimeRangeError } from './time/timebase';
import type { TimeSegment } from './time/timebase';
import { CalibratedTimingModel, InstructionTimingModel, defaultTimingTable, validateTimingTable } from './timing';
import type { TimingModel, TimingModelState } from './timing';

export type RamInit = { readonly mode: 'zero' } | { readonly mode: 'fill'; readonly byte: number } | { readonly mode: 'random' };

export interface MachineConfig {
  chipId?: string;
  /** Index of the chip on the board (draw source, default UID). */
  index?: number;
  strict?: boolean;
  /** Decode XW (always true for the CH32V003). */
  xw?: boolean;
  /** A debugger is attached: `ebreak` halts, DMSTATUS_SENTINEL reads 0 (ZADANI.md §5.9, §8.1). */
  debuggerAttached?: boolean;
  timing?: { readonly model: 'instruction' | 'calibrated'; /** Replacement table (plain data); default: the shipped one. */ readonly table?: unknown };
  clock?: Partial<ClockConfig>;
  /** UID words of the ESIG block (default: derived from the chip index). */
  uid?: readonly [number, number, number];
  /** Board seed for the stateless draws (ZADANI.md §6.8). */
  seed?: number;
  ramInit?: RamInit;
}

export type RunResult =
  | { readonly reason: 'limit' }
  | { readonly reason: 'halted'; readonly haltReason: number }
  | { readonly reason: 'sleepingForever' }
  | { readonly reason: 'needSync'; readonly netId: number; readonly timeNs: number }
  | { readonly reason: 'timeRange'; readonly message: string };

export interface MachineSnapshot {
  readonly version: 1;
  readonly cpu: CpuSnapshot;
  readonly sched: SchedulerState;
  readonly timing: TimingModelState;
  readonly time: TimeSegment[];
  readonly ram: Uint8Array;
  readonly flashGeneration: number;
  /** Present only when the flash changed since the snapshot base (or when requested). */
  readonly flash: Uint8Array | null;
  readonly peripherals: Record<string, unknown>;
}

const RESET_SOURCE = { software: 1, watchdog: 2 } as const;

export class Machine {
  readonly config: Readonly<Required<Pick<MachineConfig, 'index' | 'seed'>>> & MachineConfig;
  readonly warnings: WarningLog;
  readonly bus: Bus;
  readonly sched = new Scheduler();
  readonly time: TimeBase;
  readonly cpu: Cpu;
  readonly timing: TimingModel;
  readonly rcc: Rcc;
  readonly flashRegs: FlashRegs;
  readonly systick: SysTick;
  readonly pfic: Pfic;
  readonly debugmod: DebugModule;
  readonly esig: Esig;
  readonly exten: Exten;
  elf: LoadedElf | null = null;
  /** Board-time limit of the running `runUntilNs`, or null. */
  private timeLimitNs: number | null = null;

  private readonly peripherals: ReadonlyArray<{ key: string; p: { saveState(): unknown; loadState(s: unknown): void } }>;
  private readonly ctx: ChipContext;

  constructor(config: MachineConfig = {}) {
    this.config = { ...config, index: config.index ?? 0, seed: config.seed ?? 0 };
    this.warnings = new WarningLog();
    this.bus = new Bus(this.warnings);

    const t = config.timing ?? { model: 'calibrated' };
    this.timing = t.model === 'instruction' ? new InstructionTimingModel() : new CalibratedTimingModel(t.table === undefined ? defaultTimingTable() : validateTimingTable(t.table));

    this.cpu = new Cpu(this.bus, this.sched, this.timing, { fast: runFast, cal: runCal }, {
      strict: config.strict ?? false,
      xw: config.xw ?? true,
      haltOnEbreak: config.debuggerAttached ?? true,
      chipId: config.chipId,
    });

    const clock: ClockConfig = { ...DEFAULT_CLOCK, ...config.clock };
    // The time base starts with the reset HCLK, known only after the RCC exists: bootstrap with 1 Hz, fixed below.
    this.time = new TimeBase(1);
    this.ctx = {
      chipId: config.chipId,
      index: this.config.index,
      bus: this.bus,
      cpu: this.cpu,
      sched: this.sched,
      time: this.time,
      warnings: this.warnings,
      strict: config.strict ?? false,
      setHclk: (hz) => {
        this.time.setFrequency(this.cpu.cycles, hz);
        // a run that is limited by board time must end at the same instant under the new frequency
        if (this.timeLimitNs !== null) this.cpu.runLimit = this.time.firstCycleAtOrAfter(this.timeLimitNs);
      },
      requestReset: (source) => this.sched.schedule(this.cpu.cycles, EventKind.CHIP_RESET, 0, RESET_SOURCE[source]),
      cycleAfterNs: (ns) => this.time.firstCycleAtOrAfter(this.time.timeOf(this.cpu.cycles) + ns),
      warn: (id, message) => this.warnings.warn(id, message, config.chipId, this.cpu.pc),
    };

    this.pfic = new Pfic(this.ctx);
    this.systick = new SysTick(this.ctx, this.pfic);
    this.rcc = new Rcc(this.ctx, clock);
    this.flashRegs = new FlashRegs(this.ctx);
    this.debugmod = new DebugModule();
    this.debugmod.debuggerAttached = config.debuggerAttached ?? true;
    this.exten = new Exten();
    const idx = this.config.index;
    const uid = config.uid ?? ([draw(0, idx, Purpose.uid, 0), draw(0, idx, Purpose.uid, 1), draw(0, idx, Purpose.uid, 2)] as const);
    this.esig = new Esig(FLASH_SIZE / 1024, uid);

    for (const p of [this.pfic, this.systick, this.rcc, this.flashRegs, this.debugmod, this.exten, this.esig]) this.bus.addPeripheral(p);
    this.peripherals = [
      { key: 'pfic', p: this.pfic },
      { key: 'systick', p: this.systick },
      { key: 'rcc', p: this.rcc },
      { key: 'flash', p: this.flashRegs },
      { key: 'debugmod', p: this.debugmod },
      { key: 'exten', p: this.exten },
    ];

    this.flashRegs.onLatency = (latency) => this.timing.setFlashLatency(latency);
    this.sched.setHandler(EventKind.CHIP_RESET, (_c, _t, source) => this.resetChip(source === RESET_SOURCE.watchdog ? 'watchdog' : 'software'));
    this.cpu.interruptAck = (n) => this.pfic.onInterruptTaken(n);
    this.cpu.mretHook = () => this.pfic.onMret();

    // the time base starts at the reset HCLK
    this.time.setFrequency(0, this.rcc.hclkHz());
    this.powerOn();
  }

  // ------------------------------------------------------------- loading

  /** Parse an ELF image and write its segments into flash (by physical address, ZADANI.md §9). */
  loadElf(bytes: Uint8Array): LoadedElf {
    const elf = parseElf(bytes);
    for (const w of elf.warnings) this.warnings.warn('W-ELF', w, this.config.chipId);
    for (const seg of elf.segments) {
      if (seg.data.length === 0) continue;
      const a = seg.paddr;
      const off = a < FLASH_SIZE ? a : a - FLASH_BASE;
      if (off < 0 || off + seg.data.length > FLASH_SIZE) {
        this.warnings.warn('W-ELF', `segment at 0x${a.toString(16)} (${seg.data.length} bytes) is not in flash: not loaded`, this.config.chipId);
        continue;
      }
      this.bus.writeFlashDirect(off, seg.data);
    }
    this.elf = elf;
    return elf;
  }

  symbolAddress(name: string): number | undefined {
    return this.elf?.symbols.find((s) => s.name === name)?.addr;
  }

  // ------------------------------------------------------------ reset/power

  /**
   * Power-on: SRAM and registers get the configured pattern (ZADANI.md §6.8), peripherals and CPU
   * their reset values. Flash is not touched. Board time of this chip restarts only via a new Machine.
   */
  powerOn(): void {
    const mode = this.config.ramInit ?? { mode: 'zero' };
    const ram = this.bus.ram8;
    if (mode.mode === 'zero') ram.fill(0);
    else if (mode.mode === 'fill') ram.fill(mode.byte & 0xff);
    else {
      const w = this.bus.ram32;
      for (let i = 0; i < RAM_SIZE / 4; i++) w[i] = draw(this.config.seed, this.config.index, Purpose.ram, 0x2000_0000 + i * 4);
    }
    this.bus.cache.clearRam();
    const regs = this.cpu.regs;
    regs.fill(0);
    for (let r = 1; r <= 15; r++) {
      if (mode.mode === 'fill') regs[r] = (mode.byte & 0xff) * 0x01010101;
      else if (mode.mode === 'random') regs[r] = draw(this.config.seed, this.config.index, Purpose.reg, r);
    }
    this.debugmod.powerOn();
    this.sched.reset();
    this.cpu.reset();
    this.pfic.reset();
    this.systick.reset();
    this.flashRegs.reset();
    this.exten.reset();
    this.rcc.powerOn();
  }

  /** Chip reset (SYSRESET, watchdog): SRAM, registers and the debug module data registers survive (A-027, A-020). */
  resetChip(source: 'software' | 'watchdog' = 'software'): void {
    this.sched.reset();
    this.cpu.reset();
    this.pfic.reset();
    this.systick.reset();
    this.flashRegs.reset();
    this.exten.reset();
    this.rcc.reset(source);
    // the debug module is not reset (A-020)
  }

  // ------------------------------------------------------------------ run

  /** Board-independent run until `limitCycle` (ZADANI.md §5.12). */
  runUntil(limitCycle: number): RunResult {
    try {
      const r = this.cpu.runUntil(limitCycle);
      switch (r) {
        case StopReason.LIMIT: return { reason: 'limit' };
        case StopReason.HALTED: return { reason: 'halted', haltReason: this.cpu.haltReason };
        case StopReason.SLEEPING_FOREVER: return { reason: 'sleepingForever' };
        case StopReason.NEED_SYNC:
          return { reason: 'needSync', netId: this.bus.syncNetId, timeNs: this.bus.syncTimeNs };
        default: throw new Error(`unknown stop reason ${r}`);
      }
    } catch (e) {
      if (e instanceof TimeRangeError) return { reason: 'timeRange', message: e.message };
      throw e;
    }
  }

  /**
   * Run until every instruction that starts before board time `limitNs` has executed (the cut
   * (T, −∞) of ZADANI.md §6.2). The cycle limit is derived by the exact inverse of the time
   * conversion and re-derived whenever HCLK changes during the run.
   */
  runUntilNs(limitNs: number): RunResult {
    this.timeLimitNs = limitNs;
    try {
      return this.runUntil(this.time.firstCycleAtOrAfter(limitNs));
    } finally {
      this.timeLimitNs = null;
    }
  }

  /** Board time (ns) of the beginning of the chip's current cycle. */
  get timeNs(): number {
    return this.time.timeOf(this.cpu.cycles);
  }

  // ------------------------------------------------------------- snapshots

  /**
   * Complete state of the chip as plain data and typed arrays (ZADANI.md §5.2 bod 7, §7.1).
   * The flash is included only if it changed since `baseFlashGeneration` (or when that is undefined).
   */
  saveState(baseFlashGeneration?: number): MachineSnapshot {
    const peripherals: Record<string, unknown> = {};
    for (const { key, p } of this.peripherals) peripherals[key] = p.saveState();
    return {
      version: 1,
      cpu: this.cpu.saveState(),
      sched: this.sched.saveState(),
      timing: this.timing.saveState(),
      time: this.time.saveState(),
      ram: this.bus.ram8.slice(),
      flashGeneration: this.bus.flashGeneration,
      flash: baseFlashGeneration === this.bus.flashGeneration ? null : this.bus.flash8.slice(),
      peripherals,
    };
  }

  loadState(s: MachineSnapshot): void {
    if (s.version !== 1) throw new Error(`unsupported machine snapshot version ${String(s.version)}`);
    this.bus.ram8.set(s.ram);
    if (s.flash !== null) {
      this.bus.flash8.set(s.flash);
      this.bus.flashGeneration = s.flashGeneration;
      this.bus.cache.clearFlash();
    } else if (s.flashGeneration !== this.bus.flashGeneration) {
      throw new Error('snapshot has no flash image but the flash changed since its base generation');
    }
    this.time.loadState(s.time);
    this.cpu.loadState(s.cpu); // also drops the whole decode cache (ZADANI.md §5.6)
    this.sched.loadState(s.sched);
    this.timing.loadState(s.timing);
    for (const { key, p } of this.peripherals) p.loadState(s.peripherals[key]);
    this.pfic.recompute();
  }

  /** Bus failure helper for tests/debug: true when the last slow-path access faulted. */
  get lastBusFault(): boolean {
    return this.bus.status === BusStatus.FAULT;
  }
}
