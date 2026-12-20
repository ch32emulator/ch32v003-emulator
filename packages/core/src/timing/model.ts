// TimingModel interface (ZADANI.md §5.11.1): a function of the decoded instruction and the chip
// state; its own state (the prefetch buffer) belongs to the chip state and the snapshot.
import { Region, flashOffset, ramOffset, regionOf } from '../bus/memmap';
import type { MemoryMap } from '../chips/chip';
import { OpClass } from '../cpu/ops';
import { FETCH_RING, FETCH_RING_MASK, FS, busData } from '../cpu/fetchslots';
import { applyState, describeState } from '../snapshot/state';
import type { StateArchive, StateObject, Stateful } from '../snapshot/state';
import { TimingValues, timingTableHash } from './table';
import type { TimingTable } from './table';

export type TimingKind = 'instruction' | 'calibrated';

/** Readable state of a timing model (tests, debugging). */
export type TimingModelState = StateObject;

/** Parameters `wake.*`: HSI cycles counted from falling asleep (`hang`: HCLK cycles). */
export interface WakeGrid {
  /** A wake-up condition that comes within so many HCLK cycles hangs the core. */
  readonly hang: number;
  /** One that comes later but within `near` cycles ends the sleep at `nearStart`: the clocks have not stopped yet. */
  readonly near: number;
  readonly nearStart: number;
  readonly first: number;
  readonly period: number;
  readonly start: number;
  /** HSI cycles from the request to the running core when the chip is in the standby (0: a core without the parameter). */
  readonly standby: number;
}

export interface TimingModel extends Stateful {
  readonly kind: TimingKind;
  /** Fingerprint of the timing table; empty for the instruction model. */
  readonly tableHash: string;
  /** Does the model delay instructions by instruction fetch? (the hot loop skips `fetchStart` otherwise) */
  readonly fetchEnabled: boolean;
  /** Cycles of the instruction itself for `cls` (an `OpClass`) and form `len` (2 or 4 bytes). */
  execCycles(cls: number, len: number): number;
  /** Extra cycles of every taken branch / jal / jalr / mret (pipeline refill). */
  readonly takenPenalty: number;
  /** Cycles between a pin level change and its visibility in GPIOx_INDR (§5.11.1 bod 6, A-010). */
  readonly inputSyncCycles: number;
  /** Cycles charged for entering a synchronous exception. */
  readonly trapCycles: number;
  /** Interrupt entry (§5.11.1 bod 5): see the `irq.*` parameters. */
  readonly irqEntryBase: number;
  readonly irqEntryVectorAbs: number;
  readonly irqEntryVtf: number;
  readonly hpePushCycles: number;
  readonly hpePopCycles: number;
  readonly irqWakeCycles: number;
  /** Cycles from an interrupt request until the core can take it (ANALYZA-Q024 J4). */
  readonly irqPendDelay: number;
  /** Extra cycles of a jump from code in flash to a target in SRAM (ANALYZA-Q024 J1). */
  readonly sramEnterCycles: number;
  /** The moments at which a sleeping core looks for a wake-up condition, in HSI cycles (A-037); null: it wakes at once. */
  readonly wakeGrid: WakeGrid | null;
  /** Cycles between a pin change and the EXTI flag (§5.11.1 bod 6, A-010). */
  readonly extiSyncCycles: number;
  /** DMA (§5.11.1 bod 7, A-026): cycles of one transfer and the delay of the CPU per transfer. */
  readonly dmaTransferCycles: number;
  readonly dmaCpuStallCycles: number;
  /** Q7: cycles from a request (a pulse of a peripheral, the enable of a memory-to-memory channel) to its first transfer, and from a transfer to its flags. */
  readonly dmaReqDelay: number;
  readonly dmaTcDelay: number;
  /** `tolerance` of the table (cycles): the range of the variation mode (§6.8). */
  readonly irqTolerance: number;
  readonly inputSyncTolerance: number;
  readonly extiSyncTolerance: number;
  /**
   * Cycle at which the instruction at `pc` (length `len`) can start, given that the previous
   * instruction ended at `now`: waits for the instruction words to arrive from the prefetcher.
   * Updates the prefetch state. Never earlier than `now`. (The CPU loop performs the same
   * computation inline on `fs` and the rings; this method is the reference implementation.)
   */
  fetchStart(pc: number, len: number, now: number): number;
  /** Scalar prefetch state (see `FS`), the arrival and consumption rings, and parameters for the inline copy. */
  readonly fs: Float64Array;
  readonly arriveRing: Float64Array;
  readonly consumeRing: Float64Array;
  readonly fetchDepth: number;
  /** Cycles per word from flash at the current ACTLR latency. */
  readonly flashWordCycles: number;
  readonly sramWordCycles: number;
  /** Forget the prefetch stream (chip reset). */
  resetFetch(): void;
  /** Extra cycles of a data access in the fast paths (constants for SRAM, flash depends on ACTLR). */
  readonly dataSramLoad: number;
  readonly dataSramStore: number;
  readonly dataFlashLoad: number;
  /** Q1: cycles for which a data access holds the bus of the memory the code runs from (flash depends on ACTLR). */
  readonly dataSramLoadSame: number;
  readonly dataSramStoreSame: number;
  readonly dataFlashLoadSame: number;
  /**
   * Q1 (docs/TIMING.md "Rozšíření modelu" 2026-12-19): the current instruction accesses data in the memory its code runs from at `at` (its
   * start + its exec cycles) and holds the bus for `occupy` cycles. The prefetcher first starts the words it can start before then; the access
   * waits for them. Returns the cycles the instruction waits (0 when the bus is free); updates the prefetch state (`busData`, which the hot
   * loop calls itself).
   */
  dataSame(at: number, occupy: number): number;
  /**
   * Q2 (docs/TIMING.md "Rozšíření modelu" 2026-12-19): a redirect at `at` (a taken jump, `mret`, `fence`) waits for the word the prefetcher of
   * the old stream is reading then. Returns the cycle at which the new stream may start (≥ `at`); does not change the state.
   */
  redirectAt(at: number): number;
  /** Extra cycles of a data access to `addr` (slow path: peripherals and everything else). */
  dataCycles(addr: number, isStore: boolean): number;
  /** FLASH_ACTLR.LATENCY changed (0 or 1). */
  setFlashLatency(latency: number): void;
  saveState(): TimingModelState;
  loadState(state: TimingModelState): void;
}

const KINDS: readonly TimingKind[] = ['instruction', 'calibrated'];

/** A state belongs to one kind of model (the first field says which). */
function checkKind(a: StateArchive, kind: TimingKind): void {
  const k = a.u8('kind', KINDS.indexOf(kind));
  if (KINDS[k] !== kind) throw new Error(`timing model mismatch: ${String(KINDS[k])} vs ${kind}`);
}

/** Instruction model: one cycle per instruction, the fastest reference (ZADANI.md §5.11.1). */
export class InstructionTimingModel implements TimingModel {
  readonly kind = 'instruction' as const;
  readonly tableHash = '';
  readonly fetchEnabled = false;
  readonly takenPenalty = 0;
  readonly inputSyncCycles = 0;
  readonly trapCycles = 1;
  readonly irqEntryBase = 1;
  readonly irqEntryVectorAbs = 0;
  readonly irqEntryVtf = 0;
  readonly hpePushCycles = 0;
  readonly hpePopCycles = 0;
  readonly irqWakeCycles = 0;
  readonly irqPendDelay = 0;
  readonly sramEnterCycles = 0;
  readonly wakeGrid = null; // the instruction model: the core wakes at once
  readonly extiSyncCycles = 0;
  readonly dmaTransferCycles = 1;
  readonly dmaCpuStallCycles = 0; // the instruction model: a transfer does not delay the CPU (A-026)
  readonly dmaReqDelay = 0; // the instruction model: a request is served and flagged at once
  readonly dmaTcDelay = 0;
  readonly irqTolerance = 0;
  readonly inputSyncTolerance = 0;
  readonly extiSyncTolerance = 0;
  readonly dataSramLoad = 0;
  readonly dataSramStore = 0;
  readonly dataFlashLoad = 0;
  readonly dataSramLoadSame = 0;
  readonly dataSramStoreSame = 0;
  readonly dataFlashLoadSame = 0;
  private latency = 0;
  execCycles(_cls: number, _len: number): number {
    return 1;
  }
  readonly fs = new Float64Array(FS.COUNT);
  readonly arriveRing = new Float64Array(FETCH_RING);
  readonly consumeRing = new Float64Array(FETCH_RING);
  readonly fetchDepth = 1;
  readonly flashWordCycles = 0;
  readonly sramWordCycles = 0;
  fetchStart(_pc: number, _len: number, now: number): number {
    return now;
  }
  resetFetch(): void {}
  dataCycles(_addr: number, _isStore: boolean): number {
    return 0;
  }
  dataSame(_at: number, _occupy: number): number {
    return 0;
  }
  redirectAt(at: number): number {
    return at;
  }
  setFlashLatency(latency: number): void {
    this.latency = latency;
  }
  visitState(a: StateArchive): void {
    checkKind(a, this.kind);
    this.latency = a.num('latency', this.latency);
  }
  saveState(): TimingModelState {
    return describeState(this);
  }
  loadState(state: TimingModelState): void {
    applyState(this, state);
  }
}

// Parameter IDs by operation class: [16-bit form, 32-bit form]. Strings only.
const NONE = null;
const PARAM_BY_CLASS: ReadonlyArray<readonly [string | null, string | null]> = (() => {
  const t: Array<readonly [string | null, string | null]> = [];
  t[OpClass.ALU] = ['exec.alu.c16', 'exec.alu.c32'];
  t[OpClass.SHIFT] = ['exec.shift.c16', 'exec.shift.c32'];
  t[OpClass.UPPER] = ['exec.upper.c16', 'exec.upper.c32'];
  t[OpClass.BRANCH_NT] = ['exec.branch.nt.c16', 'exec.branch.nt.c32'];
  t[OpClass.BRANCH_T] = ['exec.branch.t.c16', 'exec.branch.t.c32'];
  t[OpClass.JAL] = ['exec.jal.c16', 'exec.jal.c32'];
  t[OpClass.JALR] = ['exec.jalr.c16', 'exec.jalr.c32'];
  t[OpClass.LOAD] = ['exec.load.c16', 'exec.load.c32'];
  t[OpClass.STORE] = ['exec.store.c16', 'exec.store.c32'];
  t[OpClass.CSR] = [NONE, 'exec.csr.c32'];
  t[OpClass.MRET] = [NONE, 'exec.mret.c32'];
  // ecall and ebreak cost nothing besides the entry of their exception (Q4: EXC.ECALL.*.E = EXC.ILLEGAL.*.E); the hot loop does not add it
  t[OpClass.ECALL_EBREAK] = ['ctrl.trap', 'ctrl.trap'];
  t[OpClass.FENCE] = [NONE, 'exec.fence.c32'];
  t[OpClass.WFI] = [NONE, 'exec.wfi.c32'];
  t[OpClass.MUL] = [NONE, 'exec.mul.c32'];
  return t;
})();

const NEVER = -1;

/**
 * Calibrated model: structure in code, all numbers in the table (ZADANI.md §5.11.1, §5.11.2).
 *
 * Fetch (bod 2): a prefetcher delivers one 32-bit word per `wordCycles` of the region and runs
 * ahead of execution by at most `depth` words. A taken control transfer (a taken jump, `mret`, a trap, a `fence`, and any PC
 * that is not the address following the previous instruction; ANALYZA-Q024 J1) restarts the stream: the target word arrives one
 * word time after the redirect. An instruction starts when all words it spans have arrived.
 * Instructions in SRAM are fetched like flash with the SRAM word time. A data access to the memory the code runs from holds its bus
 * for `data.*.same` cycles, after the words the prefetcher has already started; a word fetch never overlaps it (Q1, `dataSame`).
 * Q1 and Q2 (`redirectAt`) hold for the cores whose chip description has them (`core.timingRules`, the CH32V003, decided 2026-12-20); the hot
 * loop of the other cores (CH32V00x) adds `data.*.same` per code word the instruction starts and does not wait at a redirect (J2, 2026-12-13).
 */
export class CalibratedTimingModel implements TimingModel {
  readonly kind = 'calibrated' as const;
  readonly tableHash: string;
  readonly fetchEnabled = true;
  readonly takenPenalty: number;
  readonly inputSyncCycles: number;
  readonly trapCycles: number;
  readonly irqEntryBase: number;
  readonly irqEntryVectorAbs: number;
  readonly irqEntryVtf: number;
  readonly hpePushCycles: number;
  readonly hpePopCycles: number;
  readonly irqWakeCycles: number;
  readonly irqPendDelay: number;
  readonly sramEnterCycles: number;
  readonly wakeGrid: WakeGrid;
  readonly extiSyncCycles: number;
  readonly dmaTransferCycles: number;
  readonly dmaCpuStallCycles: number;
  readonly dmaReqDelay: number;
  readonly dmaTcDelay: number;
  readonly irqTolerance: number;
  readonly inputSyncTolerance: number;
  readonly extiSyncTolerance: number;
  dataSramLoad: number;
  dataSramStore: number;
  dataFlashLoad: number;
  readonly dataSramLoadSame: number;
  readonly dataSramStoreSame: number;
  dataFlashLoadSame: number;
  readonly fs = new Float64Array(FS.COUNT);
  readonly arriveRing = new Float64Array(FETCH_RING);
  readonly consumeRing = new Float64Array(FETCH_RING);
  readonly fetchDepth: number;
  flashWordCycles: number;
  readonly sramWordCycles: number;
  private readonly values: TimingValues;
  private readonly flashWord: number[];
  private readonly flashLoad: number[];
  private readonly flashLoadSame: number[];
  private readonly apbL: number;
  private readonly apbS: number;
  private readonly ahbL: number;
  private readonly ahbS: number;
  private readonly coreL: number;
  private readonly coreS: number;
  private readonly dbgL: number;
  private readonly dbgS: number;
  private latency = 0;

  constructor(
    readonly table: TimingTable,
    private readonly mem: MemoryMap,
  ) {
    const v = (this.values = new TimingValues(table));
    this.tableHash = timingTableHash(table);
    this.takenPenalty = v.value('ctrl.flush');
    this.trapCycles = v.value('ctrl.trap');
    this.inputSyncCycles = v.value('sync.gpio.indr');
    this.irqEntryBase = v.value('irq.entry.base');
    this.irqEntryVectorAbs = v.value('irq.entry.vector.abs');
    this.irqEntryVtf = v.value('irq.entry.vtf');
    this.hpePushCycles = v.value('irq.hpe.push');
    this.hpePopCycles = v.value('irq.hpe.pop');
    this.irqWakeCycles = v.value('irq.wake');
    this.irqPendDelay = v.value('irq.pend.delay');
    this.sramEnterCycles = v.value('fetch.sram.enter');
    this.wakeGrid = { hang: v.value('wake.hang'), near: v.value('wake.near'), nearStart: v.value('wake.near.start'), first: v.value('wake.first'), period: v.value('wake.period'), start: v.value('wake.start'), standby: table.header.core === 'V2A' ? v.value('wake.standby') : 0 };
    if (this.wakeGrid.period < 1) throw new Error('wake.period must be at least 1');
    this.extiSyncCycles = v.value('sync.exti');
    this.dmaTransferCycles = v.value('dma.transfer');
    this.dmaCpuStallCycles = v.value('dma.cpu.stall');
    this.dmaReqDelay = v.value('dma.req.delay');
    this.dmaTcDelay = v.value('dma.tc.delay');
    this.irqTolerance = v.tolerance('irq.entry.base');
    this.inputSyncTolerance = v.tolerance('sync.gpio.indr');
    this.extiSyncTolerance = v.tolerance('sync.exti');
    this.fetchDepth = v.value('fetch.depth');
    if (this.fetchDepth < 1 || this.fetchDepth > 4) throw new Error('fetch.depth must be 1..4');
    // the third latency (ACTLR = 2) only exists on the core V2C (RM CH32V00x 18.3.1): its table has the parameters
    const l2 = table.header.core === 'V2C';
    this.flashWord = [v.value('fetch.flash.word.l0'), v.value('fetch.flash.word.l1'), ...(l2 ? [v.value('fetch.flash.word.l2')] : [])];
    this.flashWordCycles = this.flashWord[0];
    this.sramWordCycles = v.value('fetch.sram.word');
    this.flashLoad = [v.value('data.flash.load.l0'), v.value('data.flash.load.l1'), ...(l2 ? [v.value('data.flash.load.l2')] : [])];
    this.dataSramLoad = v.value('data.sram.load');
    this.dataSramStore = v.value('data.sram.store');
    this.dataFlashLoad = this.flashLoad[0];
    this.flashLoadSame = [v.value('data.flash.load.same.l0'), v.value('data.flash.load.same.l1'), ...(l2 ? [v.value('data.flash.load.same.l2')] : [])];
    this.dataFlashLoadSame = this.flashLoadSame[0];
    this.dataSramLoadSame = v.value('data.sram.load.same');
    this.dataSramStoreSame = v.value('data.sram.store.same');
    this.apbL = v.value('data.apb.load');
    this.apbS = v.value('data.apb.store');
    this.ahbL = v.value('data.ahb.load');
    this.ahbS = v.value('data.ahb.store');
    this.coreL = v.value('data.core.load');
    this.coreS = v.value('data.core.store');
    this.dbgL = v.value('data.debug.load');
    this.dbgS = v.value('data.debug.store');
    this.resetFetch();
  }

  execCycles(cls: number, len: number): number {
    const ids = PARAM_BY_CLASS[cls];
    if (!ids) throw new Error(`no timing parameter for operation class ${cls}`);
    // A 16-bit form of a class that only exists as 32-bit (e.g. csr) cannot occur;
    // fall back to the 32-bit parameter defensively.
    const id = (len === 2 ? ids[0] : ids[1]) ?? ids[1] ?? ids[0];
    if (id == null) throw new Error(`no timing parameter for class ${cls} len ${len}`);
    return this.values.value(id);
  }

  setFlashLatency(latency: number): void {
    this.latency = Math.min(latency, this.flashLoad.length - 1);
    this.dataFlashLoad = this.flashLoad[this.latency]!;
    this.dataFlashLoadSame = this.flashLoadSame[this.latency]!;
    this.flashWordCycles = this.flashWord[this.latency]!;
  }

  dataCycles(addr: number, isStore: boolean): number {
    switch (regionOf(this.mem, addr)) {
      case Region.SRAM: return isStore ? this.dataSramStore : this.dataSramLoad;
      case Region.FLASH: return isStore ? 0 : this.dataFlashLoad;
      case Region.APB: return isStore ? this.apbS : this.apbL;
      case Region.AHB: return isStore ? this.ahbS : this.ahbL;
      case Region.CORE: return isStore ? this.coreS : this.coreL;
      case Region.DEBUG: return isStore ? this.dbgS : this.dbgL;
      default: return 0;
    }
  }

  /** Reference implementation of the fetch computation (the CPU loop has an inline copy). */
  fetchStart(pc: number, len: number, now: number): number {
    const fs = this.fs;
    const arrive = this.arriveRing;
    const consume = this.consumeRing;
    // word indices inside the region (flash aliases share the words); SRAM words are offset past flash
    const ro = ramOffset(this.mem, pc);
    const sram = ro >= 0;
    const off = sram ? this.mem.flash.size + ro : flashOffset(this.mem, pc);
    const w0 = off >>> 2;
    const w1 = (off + len - 1) >>> 2;
    const wn = (off + len) >>> 2;
    const wordCycles = sram ? this.sramWordCycles : this.flashWordCycles;
    let lastWord = fs[FS.LAST_WORD]!;
    let lastArrive = fs[FS.LAST_ARRIVE]!;
    let streamStart = fs[FS.STREAM_START]!;
    let consumed = fs[FS.CONSUMED]!;
    if (off !== fs[FS.SEQ_OFF]) {
      // redirect: a new stream; its first word is requested now
      lastWord = w0 - 1;
      lastArrive = now;
      streamStart = w0;
      consumed = w0;
    }
    const busFree = fs[FS.BUS_FREE]!;
    while (lastWord < w1) {
      const next = lastWord + 1;
      const freeWord = next - this.fetchDepth;
      const slotFree = freeWord >= streamStart ? consume[freeWord & FETCH_RING_MASK]! : NEVER; // the first `depth` slots are free at once
      let b = lastArrive > slotFree ? lastArrive : slotFree;
      if (busFree > b) b = busFree; // the bus is held by a data access (Q1)
      const t = b + wordCycles;
      arrive[next & FETCH_RING_MASK] = t;
      lastArrive = t;
      lastWord = next;
    }
    let start = now;
    const a0 = arrive[w0 & FETCH_RING_MASK]!;
    const a1 = arrive[w1 & FETCH_RING_MASK]!;
    if (a0 > start) start = a0;
    if (a1 > start) start = a1;
    // Once this instruction has issued, every word wholly before the next instruction is free for the prefetcher.
    for (let k = consumed; k < wn; k++) consume[k & FETCH_RING_MASK] = start;
    if (wn > consumed) consumed = wn;
    fs[FS.SEQ_OFF] = off + len;
    fs[FS.LAST_WORD] = lastWord;
    fs[FS.LAST_ARRIVE] = lastArrive;
    fs[FS.STREAM_START] = streamStart;
    fs[FS.CONSUMED] = consumed;
    return start;
  }

  /** Word time of the memory of the current stream (word indices: flash below `flash.size / 4`, the SRAM above). */
  private streamWordCycles(): number {
    return this.fs[FS.LAST_WORD]! >= this.mem.flash.size >>> 2 ? this.sramWordCycles : this.flashWordCycles;
  }

  redirectAt(at: number): number {
    const fs = this.fs;
    const wordCycles = this.streamWordCycles();
    let lastWord = fs[FS.LAST_WORD]!;
    let lastArrive = fs[FS.LAST_ARRIVE]!;
    const streamStart = fs[FS.STREAM_START]!;
    const consumed = fs[FS.CONSUMED]!;
    const busFree = fs[FS.BUS_FREE]!;
    // the words of the old stream the prefetcher starts before the redirect (a free slot, the bus free)
    for (;;) {
      const next = lastWord + 1;
      const freeWord = next - this.fetchDepth;
      if (freeWord >= consumed) break;
      const slotFree = freeWord >= streamStart ? this.consumeRing[freeWord & FETCH_RING_MASK]! : NEVER;
      let b = lastArrive > slotFree ? lastArrive : slotFree;
      if (busFree > b) b = busFree;
      if (b >= at) break;
      lastArrive = b + wordCycles;
      lastWord = next;
    }
    return lastArrive > at ? lastArrive : at;
  }

  dataSame(at: number, occupy: number): number {
    // the data come from the memory the code runs from: its word time (the hot loop calls the same function)
    return busData(this.fs, this.arriveRing, this.consumeRing, this.fetchDepth, at, occupy, this.streamWordCycles());
  }

  resetFetch(): void {
    this.fs.fill(0);
    this.fs[FS.SEQ_OFF] = NEVER;
    this.fs[FS.LAST_WORD] = NEVER;
    this.arriveRing.fill(0);
    this.consumeRing.fill(0);
  }

  visitState(a: StateArchive): void {
    checkKind(a, this.kind);
    const latency = a.num('latency', this.latency);
    if (a.loading) this.setFlashLatency(latency);
    a.f64s('fs', this.fs);
    a.f64s('arrive', this.arriveRing);
    a.f64s('consume', this.consumeRing);
  }

  saveState(): TimingModelState {
    return describeState(this);
  }

  loadState(state: TimingModelState): void {
    applyState(this, state);
  }
}
