// One chip: CPU, bus, memories, scheduler, time base and the M2 peripherals
// (RCC, FLASH, SysTick, PFIC, debug module data registers, ESIG, EXTEN); ZADANI.md §5.1, §5.12.
// A Machine contains NO module-level state: any number of instances may coexist (§5.2 bod 6).
import { WarningLog } from './assumptions';
import type { WarningRecord } from './assumptions';
import { Bus, BusStatus } from './bus/bus';
import { flashOffset } from './bus/memmap';
import type { Peripheral } from './bus/peripheral';
import { partOf } from './chips';
import type { PartDesc, PeriphDesc } from './chips';
import { Cpu, CpuState, HaltReason, StopReason } from './cpu/cpu';
import type { CpuSnapshot } from './cpu/cpu';
import { StateImager } from './snapshot/pages';
import type { PageTable, SnapshotContext, StateImage } from './snapshot/pages';
import { StateWriter, applyState, describeState, schemaText } from './snapshot/state';
import type { StateArchive, StateObject, Stateful } from './snapshot/state';
import { fingerprint } from './util/hash';
import type { HistoryState } from './nets/history';
import { DISPATCH } from './cpu/dispatch';
import { parseElf } from './loader/elf';
import type { LoadedElf } from './loader/elf';
import { ChipDebug } from './debug/chipDebug';
import { DEFAULT_DEBUG_HOST_DELAY_CYCLES, DebugModule } from './peripherals/debugmod';
import { EventKind } from './peripherals/context';
import type { ChipContext } from './peripherals/context';
import { Afio } from './peripherals/afio';
import { Esig } from './peripherals/esig';
import { Exti } from './peripherals/exti';
import { Exten } from './peripherals/exten';
import { ExtenOpa, Opa } from './peripherals/opa';
import { Sltm } from './peripherals/sltm';
import { Gpio } from './peripherals/gpio';
import type { Ports } from './peripherals/gpio';
import { NetSet } from './nets/netset';
import type { SensitiveInput } from './nets/sensitive';
import { FlashRegs } from './peripherals/flashreg';
import { FlashRegsV00x } from './peripherals/flashreg-v00x';
import { Pfic } from './peripherals/pfic';
import { Rcc } from './peripherals/rcc';
import type { ClockConfig } from './peripherals/rcc';
import { SysTick, SysTickV00x } from './peripherals/systick';
import { Usart } from './peripherals/usart';
import { I2c } from './peripherals/i2c';
import { Pwr } from './peripherals/pwr';
import { PwrV00x } from './peripherals/pwr-v00x';
import { Unsupported } from './peripherals/unsupported';
import { LsiSignal } from './peripherals/lsi';
import { Mco } from './peripherals/mco';
import { OptionBytes, SystemFlash } from './peripherals/optionbytes';
import type { OptionBytesConfig } from './peripherals/optionbytes';
import { Spi } from './peripherals/spi';
import { Tim, TimDma } from './peripherals/tim';
import { Dma, DMA_SOURCE_ADC, dmaSourceTimer } from './peripherals/dma';
import { Iwdg, Wwdg } from './peripherals/watchdog';
import { IwdgV00x, WwdgV00x } from './peripherals/watchdog-v00x';
import { binSegment, parseIntelHex } from './loader/image';
import { utf8Decode } from './util/utf8';
import type { ImageSegment } from './loader/image';
import { Adc } from './peripherals/adc';
import { AdcV00x } from './peripherals/adc-v00x';
import { PinWatch } from './peripherals/pinwatch';
import type { ErcHooks } from './board/erc';
import { ChipVariations } from './board/variations';
import { Purpose, draw } from './random/draw';
import { Scheduler } from './scheduler/scheduler';
import type { SchedulerState } from './scheduler/scheduler';
import { TimeBase, TimeRangeError, scaleCyclesToNs } from './time/timebase';
import type { TimeSegment } from './time/timebase';
import { CalibratedTimingModel, InstructionTimingModel, defaultTimingTable, validateTimingTable, withShippedDefaults } from './timing';
import type { TimingModel, TimingModelState } from './timing';
import type { WakeGrid } from './timing/model';

export type RamInit = { readonly mode: 'zero' } | { readonly mode: 'fill'; readonly byte: number } | { readonly mode: 'random' };

/** The timing table of a chip as the windows show it (§5.11.6). */
export interface TimingInfo {
  /** A table of the board file (`timing.table`), not the one the description of the chip names. */
  readonly custom: boolean;
  readonly origin: string;
  readonly date: string;
  readonly core: string;
  readonly part: string | null;
  /** `false`: its calibration did not fit the model. */
  readonly valid: boolean;
}

export interface MachineConfig {
  chipId?: string;
  /** The part (chip and package, ZADANI.md §5.13.2); default `CH32V003F4P6`. */
  part?: string;
  /** Index of the chip on the board (draw source, default UID). */
  index?: number;
  strict?: boolean;
  /** Override of the XW extension (tests); default: the core of the part. */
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
  /** Seed of the `ramInit = random` pattern (default: the board seed; profile `dev` uses 0, ZADANI.md §6.8). */
  ramSeed?: number;
  /** Supply voltage of the chip in volts (ADC reference and the level of a digital net read as an analog voltage, A-024); default 3.3. */
  vdd?: number;
  /** Option bytes at power-on (the non-volatile settings, M14): the factory state, or this (`board.json` `optionBytes`). */
  optionBytes?: OptionBytesConfig;
  /** Delay of the emulated debug host in chip cycles (ZADANI.md §8.1, A-018). */
  debugHostDelayCycles?: number;
  /** Variation mode of this chip (ZADANI.md §6.8): the items that are on (HSI and RAM are applied when the board is built). */
  variations?: { readonly pllStartup?: boolean; readonly hseStartup?: boolean; readonly irqLatency?: boolean; readonly inputSync?: boolean; readonly debugHost?: boolean; readonly flash?: boolean };
}

export type RunResult =
  | { readonly reason: 'limit' }
  | { readonly reason: 'halted'; readonly haltReason: number }
  | { readonly reason: 'sleepingForever' }
  | { readonly reason: 'needSync'; readonly netId: number; readonly timeNs: number }
  /** A step on a board: the instruction cannot start, the core waits for the flash (docs/FLASH.md); the board runs on until it does and tries again. */
  | { readonly reason: 'flashWait' }
  | { readonly reason: 'timeRange'; readonly message: string };

/** Readable, self-contained state of a chip (tests, debugging). The snapshots of a board are `ChipImage`s. */
export interface MachineSnapshot {
  readonly version: typeof MACHINE_STATE_VERSION;
  /** Part the state belongs to (§5.13.2). */
  readonly part: string;
  readonly cpu: CpuSnapshot;
  readonly sched: SchedulerState;
  /** The clocks in the standby: `StoppedClocks`. */
  readonly stopped: StateObject;
  readonly timing: TimingModelState;
  readonly time: TimeSegment[];
  readonly ram: Uint8Array;
  readonly flashGeneration: number;
  /** Present only when the flash changed since the snapshot base (or when requested). */
  readonly flash: Uint8Array | null;
  /** State of every peripheral by its key; the GPIO ports also have the histories of their pins. */
  readonly peripherals: Record<string, StateObject | PortState>;
  /** Order counter of the chip's net accesses. */
  readonly netSeq: number;
  /** Resets of the chip by source since power-on (M14: the CLI rule "no reset by a watchdog"). */
  readonly resetCounts: Record<string, number>;
}

/** Readable state of a GPIO port with the histories of its pins. */
export interface PortState {
  readonly state: StateObject;
  readonly histories: ReadonlyArray<HistoryState | null>;
}

/** Version of the layout of the chip state (`visitState`); version 1 (M2–M15) was a tree of objects, version 2 (M19) had no part, version 3 (M20) the DMA state from before the measurement of its behaviour, version 4 the state of TIM1 and TIM2 from before theirs, version 5 the state of the USART from before its own, version 6 that of the ADC, version 7 that of the GPIO, AFIO and EXTI, version 8 that of the RCC and the SysTick, version 9 that of the FLASH, version 10 that of the PWR and the watchdogs (and the clocks that stand), version 12 that of I2C1, SPI1 and the USART from before their measurement between two chips, version 13 the USART receiver that took the synchronous mode as the asynchronous one, version 14 the timing model before the final measurement (the prefetcher without the bus of a data access, the DMA without its delays). */
export const MACHINE_STATE_VERSION = 15;

/**
 * Snapshot of a chip in a board (ZADANI.md §7.1): complete tables of shared, immutable pages. It has no histories of the pins (a restored
 * chip truncates them) and stands on its own: restoring it needs no other snapshot. `release` gives its pages back.
 */
export class ChipImage {
  constructor(
    readonly part: string,
    readonly ram: PageTable,
    readonly flash: PageTable,
    readonly state: StateImage,
    readonly warnings: readonly WarningRecord[],
  ) {}
  release(): void {
    this.ram.release();
    this.flash.release();
    this.state.release();
  }
}

type Unit = Peripheral;

/** What a peripheral may want to know about (a peripheral without a hook is not told). */
interface Hooks {
  onClockChange(): void;
  onInterruptReturn(irq: number): void;
  settle(toNs: number): void;
}

/**
 * The synchronizers show a pin as it was a few cycles ago (`sync.gpio.indr`, `sync.exti` with the tolerance of the variation mode, the USART; up to 8 cycles),
 * and an event inside an instruction comes with its own, earlier cycle: so far back every net is still read (`Machine.historyNeeds`).
 */
const RECENT_CYCLES = 64;

interface Receiver {
  /** Nets it still reads from a time before the cut where it was settled (`HistoryNeeds`), see `Usart.historyNeeds`; without it: none. */
  historyNeeds?(cycle: number, stoodNs: number, nowNs: number, out: number[]): void;
  onRunStart(): void;
  onLocalChange(): void;
  settle(toNs: number): void;
  unscannedNs(): number;
  sensitiveInputs(): readonly SensitiveInput[];
}

/** Order in which the RCC reset registers act on the peripherals. */
const RESET_BY_RCC_ORDER = ['gpio', 'afio', 'tim', 'adc', 'wwdg', 'i2c', 'spi', 'pwr', 'usart', 'sltm'] as const;
/** Events that need no HCLK: they go on while the clocks stand in the standby of the CH32V003 (docs/PWR.md). */
const STANDBY_KINDS: readonly number[] = [
  EventKind.IWDG_EXPIRE, EventKind.IWDG_UPD, EventKind.AWU_EVENT, EventKind.RCC_LSI_READY, EventKind.EXTI_PLAN, EventKind.EXTI_FLAG, EventKind.CHIP_RESET,
  EventKind.DEBUG_HOST_ACK, // the host reads the last characters (the programmer of a real chip loses it in the standby, docs/PROGRAMATOR.md)
];
/** Register offset and bit that tell that a peripheral of a type runs (TIM CEN, USART UE, ADC ADON, I2C PE, SPI SPE). */
const RUNNING_BIT: ReadonlyArray<readonly [type: string, offset: number, mask: number]> = [['tim', 0, 1], ['usart', 0x0c, 1 << 13], ['adc', 0x08, 1], ['i2c', 0, 1], ['spi', 0, 1 << 6]];

/** The clocks of a chip in standby: do they stand, since which cycle and board time, and the events that wait for them (`Machine.stopClocks`). */
class StoppedClocks implements Stateful {
  on = false;
  cycle = 0;
  ns = 0;
  readonly held = new Scheduler();
  visitState(a: StateArchive): void {
    this.on = a.bool('on', this.on);
    this.cycle = a.num('cycle', this.cycle);
    this.ns = a.num('ns', this.ns);
    a.part('held', this.held);
  }
}

const RESET_KINDS = ['software', 'watchdog', 'wwdg', 'lowpower'] as const;
const RESET_SOURCE = { software: 1, watchdog: 2, wwdg: 3, lowpower: 4, lockup: 5 } as const;

export class Machine {
  readonly config: Readonly<Required<Pick<MachineConfig, 'index' | 'seed'>>> & MachineConfig;
  readonly warnings: WarningLog;
  readonly bus: Bus;
  readonly sched = new Scheduler();
  readonly time: TimeBase;
  readonly cpu: Cpu;
  readonly timing: TimingModel;
  /** Where the timing table of the chip comes from (for the windows, §5.11.6); null with the instruction model. */
  readonly timingInfo: TimingInfo | null;
  readonly rcc: Rcc;
  readonly flashRegs: FlashRegs | FlashRegsV00x;
  readonly systick: SysTick | SysTickV00x;
  readonly pfic: Pfic;
  readonly debugmod: DebugModule;
  readonly esig: Esig;
  readonly exten: Exten;
  readonly afio: Afio;
  readonly exti: Exti;
  readonly usart: Usart;
  readonly i2c: I2c;
  readonly pwr: Pwr | PwrV00x;
  readonly lsi: LsiSignal;
  readonly mco: Mco;
  readonly optionBytes: OptionBytes;
  /** Number of chip resets by source since power-on (`software`, `watchdog`, `wwdg`, `lowpower`), M14. */
  resetCounts: Record<string, number> = { software: 0, watchdog: 0, wwdg: 0, lowpower: 0, lockup: 0 };
  readonly spi: Spi;
  readonly tim1: Tim;
  readonly tim2: Tim;
  /** TIM3, the streamlined timer (CH32V006 / 007), or null. */
  readonly tim3: Sltm | null;
  /** The operational amplifier and comparators (CH32V005 / 006 / 007) or the OPA of the EXTEN register (CH32V003), or null; ideal elements (A-057). */
  readonly opa: Opa | ExtenOpa | null;
  readonly dma: Dma;
  readonly iwdg: Iwdg | IwdgV00x;
  readonly wwdg: Wwdg | WwdgV00x;
  readonly adc: Adc | AdcV00x;
  /** The pins that the ADC triggers and the OPA of the CH32V003 react to. */
  readonly pinWatch: PinWatch;
  /** GPIO ports by letter (pins are net drivers and readers, ZADANI.md §6.3, §8.1). */
  readonly gpio: Ports;
  /** The same ports as a list, in the order of the description. */
  readonly ports: readonly Gpio[];
  /** Chip and package this machine is built from (ZADANI.md §5.13). */
  readonly part: PartDesc;
  /** The nets this chip is on: the board's, or a private set of one-pin nets for a lone chip. */
  readonly nets: NetSet;
  /** Draws of the variation mode (all nominal when it is off). */
  readonly vary: ChipVariations;
  /** Order counter of the chip's accesses to nets (the third part of the key, §6.2). */
  private readonly netSeq = { value: 0 };
  /** Debug API (ZADANI.md §10.1), shared by the UI and the GDB stub. */
  readonly debug: ChipDebug = new ChipDebug(this);
  /** Console output of the firmware (debug printf): board time of the host's acknowledgement and the characters. */
  onDebugOutput: ((timeNs: number, bytes: Uint8Array) => void) | null = null;
  elf: LoadedElf | null = null;
  /** Board-time limit of the running `runUntilNs`, or null. */
  private timeLimitNs: number | null = null;
  /** Set by the causal scheduler for a slice whose horizon counts on no change of a pin that feeds a cluster the chip itself watches. */
  endsOnOwnChange = false;

  private readonly peripherals: ReadonlyArray<{ key: string; p: Stateful }>;
  private onClock: ReadonlyArray<Pick<Hooks, 'onClockChange'>> = []; // (the RCC sets HCLK before the others exist)
  /**
   * Peripherals that look at input nets (§6.4) beyond the first of every kind. The schedulers ask the receivers hundreds of thousands of
   * times per second: the ones every chip has are called by name (a loop over objects of several classes made boards that wait on EXTI 2.5 ×
   * slower, docs/BENCHMARKS.md, M20), only further instances go through this list.
   */
  private readonly moreReceivers: readonly Receiver[];
  private readonly resetOrder: readonly Unit[];
  private readonly resetOrder2: readonly Unit[];
  private readonly imager = new StateImager(this);
  private readonly ctx: ChipContext;

  constructor(config: MachineConfig = {}, shared: { nets?: NetSet } = {}) {
    this.nets = shared.nets ?? new NetSet();
    this.config = { ...config, index: config.index ?? 0, seed: config.seed ?? 0 };
    this.warnings = new WarningLog();
    this.part = partOf(config.part);
    const chip = this.part.chip;
    this.bus = new Bus(chip.memory, this.warnings);

    const t = config.timing ?? { model: 'calibrated' };
    if (t.model === 'instruction') {
      this.timing = new InstructionTimingModel();
      this.timingInfo = null;
    } else {
      const table = t.table === undefined ? defaultTimingTable(chip.timingTable) : withShippedDefaults(validateTimingTable(t.table), chip.timingTable);
      if (table.header.core !== chip.core.name) throw new Error(`the timing table is for the core ${table.header.core}, the part ${this.part.name} has the core ${chip.core.name}`);
      this.timing = new CalibratedTimingModel(table, chip.memory);
      const { header } = table;
      this.timingInfo = { custom: t.table !== undefined, origin: header.origin, date: header.date, core: header.core, part: header.part ?? null, valid: header.valid !== false };
      if (header.valid === false) this.warnings.warnLoad('W-TIMING', `the timing table of this chip is marked as not valid (${header.origin}): its calibration did not fit the model, do not rely on the times (docs/CALIBRATION.md)`, config.chipId);
    }

    this.cpu = new Cpu(this.bus, this.sched, this.timing, DISPATCH[chip.core.name]!, {
      core: chip.core,
      strict: config.strict ?? false,
      ...(config.xw !== undefined ? { xw: config.xw } : {}),
      haltOnEbreak: config.debuggerAttached ?? true,
      chipId: config.chipId,
    });

    const v = config.variations ?? {};
    this.vary = new ChipVariations({
      seed: this.config.seed,
      index: this.config.index,
      pllStartup: v.pllStartup === true,
      hseStartup: v.hseStartup === true,
      irqLatency: v.irqLatency === true,
      inputSync: v.inputSync === true,
      debugHost: v.debugHost === true,
      flash: v.flash === true,
      irqTolerance: this.timing.irqTolerance,
      inputSyncTolerance: this.timing.inputSyncTolerance,
      extiSyncTolerance: this.timing.extiSyncTolerance,
    });
    if (v.irqLatency === true) this.cpu.irqJitter = (cycle) => this.vary.irqExtraCycles(this.time.timeOf(cycle));
    const clock: ClockConfig = { ...chip.clock, hseAvailable: false, ...config.clock };
    // The time base starts with the reset HCLK, known only after the RCC exists: bootstrap with 1 Hz, fixed below.
    this.time = new TimeBase(1);
    const ports: Partial<Record<string, Gpio>> = {};
    this.ctx = {
      chip,
      ports: ports as Ports,
      clockOn: (def) => def.clock === null || this.rcc.enabled(def.clock),
      inReset: (def) => def.reset !== null && this.rcc.heldInReset(def.reset),
      chipId: config.chipId,
      index: this.config.index,
      bus: this.bus,
      cpu: this.cpu,
      sched: this.sched,
      time: this.time,
      warnings: this.warnings,
      strict: config.strict ?? false,
      setHclk: (hz) => {
        if (this.standing) return; // a debugger changed the RCC: it is in force when the clocks run again (`startClocks`)
        const wakeNs = this.cpu.wakeAt >= 0 ? this.time.timeOf(this.cpu.wakeAt) : -1; // paced by the HSI, not by HCLK
        this.time.setFrequency(this.cpu.cycles, hz);
        if (wakeNs >= 0) this.cpu.wakeAt = this.scheduleWake(wakeNs);
        for (const u of this.onClock) u.onClockChange(); // looks planned with the old time base must be moved
        // a run that is limited by board time must end at the same instant under the new frequency
        if (this.timeLimitNs !== null) {
          this.cpu.runLimit = this.time.firstCycleAtOrAfter(this.timeLimitNs);
          if (this.cpu.eventLimit !== Infinity) this.cpu.eventLimit = this.cpu.runLimit;
        }
      },
      requestReset: (source) => this.sched.schedule(this.cpu.cycles, EventKind.CHIP_RESET, 0, RESET_SOURCE[source]),
      cycleAfterNs: (ns) => this.time.firstCycleAtOrAfter(this.time.timeOf(this.cpu.cycles) + ns),
      warn: (id, message) => this.warnings.warn(id, message, config.chipId, this.cpu.pc),
      vdd: config.vdd ?? 3.3,
      busTimeNs: null,
      nets: this.nets,
      netSeq: this.netSeq,
      keyTimeNs: () => (this.ctx.busTimeNs !== null ? this.ctx.busTimeNs : this.time.timeOf(this.cpu.cycles)),
      progressNs: () => this.progressNs(),
      vary: this.vary,
      erc: null,
      endSlice: () => {
        // only a run of the board (runUntilNs) has a scheduler that computes horizons; the instruction under way completes
        if (this.timeLimitNs === null) return;
        const c = this.cpu.cycles;
        if (c < this.cpu.runLimit) this.cpu.runLimit = c;
        this.cpu.stopAt = -1;
      },
      ownChange: () => {
        if (!this.endsOnOwnChange) return;
        // (a change of HCLK in the same event would derive the limit again from the time)
        if (this.timeLimitNs !== null) this.timeLimitNs = Math.min(this.timeLimitNs, this.time.timeOf(this.cpu.cycles));
        this.ctx.endSlice();
      },
      shortCircuit: (message) => {
        this.warnings.warn('A-016', message, config.chipId, this.cpu.pc);
        // strict mode: the instruction completes, then the chip halts with reason FAULT (ZADANI.md §6.3, §11)
        if (config.strict === true) this.cpu.halt(HaltReason.FAULT);
      },
    };

    this.bus.inputs = {
      behind: () => this.ports.some((g) => g.behind()),
      changed: () => { if (this.ports.some((g) => g.shared())) this.ctx.endSlice(); }, // nobody else drives a pin: no horizon to compute
    };

    // ---- the peripherals of the description, in an order in which each one finds what it needs
    const built = new Map<PeriphDesc, Unit>();
    const build = <T extends Unit>(type: string, make: (def: PeriphDesc) => T): T[] => {
      const out = chip.peripherals.filter((d) => d.type === type && d.supported).map((d) => {
        const u = make(d);
        built.set(d, u);
        return u;
      });
      if (out.length === 0) throw new Error(`chip description ${chip.family}: no peripheral of type "${type}"`);
      return out;
    };
    const one = <T extends Unit>(type: string, make: (def: PeriphDesc) => T): T => build(type, make)[0]!;
    const { ctx } = this;
    this.pfic = one('pfic', (d) => new Pfic(ctx, d));
    this.systick = one('systick', (d): SysTick | SysTickV00x => (d.variant === 'v00x' ? new SysTickV00x(ctx, d, this.pfic) : new SysTick(ctx, d, this.pfic)));
    this.rcc = one('rcc', (d) => new Rcc(ctx, d, clock));
    this.optionBytes = one('optionbytes', (d) => new OptionBytes(d, config.optionBytes));
    this.flashRegs = one('flash', (d): FlashRegs | FlashRegsV00x => (d.variant === 'v00x' ? new FlashRegsV00x(ctx, d, this.optionBytes) : new FlashRegs(ctx, d, this.optionBytes, this.pfic, () => this.rcc.hsiFreq())));
    this.ports = build('gpio', (d) => {
      const g = new Gpio(ctx, d);
      ports[g.port] = g;
      return g;
    });
    this.gpio = ctx.ports;
    this.afio = one('afio', (d) => new Afio(ctx, d));
    this.exti = one('exti', (d) => new Exti(ctx, this.pfic, this.afio, d));
    this.usart = one('usart', (d) => new Usart(ctx, this.pfic, this.afio, d));
    this.i2c = one('i2c', (d) => new I2c(ctx, this.pfic, this.afio, d));
    this.spi = one('spi', (d) => new Spi(ctx, this.pfic, this.afio, d));
    const tims = build('tim', (d) => new Tim(ctx, this.pfic, this.afio, d));
    this.tim1 = tims[0]!;
    this.tim2 = tims[1]!;
    this.tim3 = chip.peripherals.some((d) => d.type === 'sltm') ? one('sltm', (d) => new Sltm(ctx, d)) : null;
    this.tim1.peer = this.tim2;
    this.tim2.peer = this.tim1;
    this.rcc.gateListeners.push(() => { this.tim1.onClockGate(); this.tim2.onClockGate(); });
    this.dma = one('dma', (d) => new Dma(ctx, this.pfic, d));
    this.pinWatch = new PinWatch(ctx);
    this.adc = one('adc', (d): Adc | AdcV00x => (d.variant === 'v00x' ? new AdcV00x(ctx, this.pfic, d, () => this.rcc.cfgr0Value) : new Adc(ctx, this.pfic, this.afio, this.pinWatch, d, () => this.rcc.cfgr0Value)));
    this.lsi = new LsiSignal(ctx, this.rcc);
    this.iwdg = one('iwdg', (d): Iwdg | IwdgV00x => (d.variant === 'v00x' ? new IwdgV00x(ctx, d, clock.lsiHz) : new Iwdg(ctx, d, this.lsi)));
    this.iwdg.onStart = (atReset) => this.rcc.forceLsi(atReset);
    this.rcc.pfic = this.pfic;
    this.rcc.onStop = () => this.stopClock();
    this.pwr = one('pwr', (d): Pwr | PwrV00x => {
      const running = (): string[] => this.runningPeripherals();
      if (this.flashRegs instanceof FlashRegsV00x) return new PwrV00x(ctx, d, this.pfic, this.exti, this.rcc, this.flashRegs, running);
      return new Pwr(ctx, d, this.pfic, this.exti, this.rcc, this.flashRegs, this.lsi, this, running);
    });
    this.mco = new Mco(ctx, this.rcc);
    if (!this.afio.v00x) {
      this.tim1.lsi = this.lsi.net;
      this.lsi.listeners.push(() => this.tim1.onLocalChange()); // the LSI starts behind the settings of the timer (PWRPROBE awu.lsi.0)
    }
    this.wwdg = one('wwdg', (d): Wwdg | WwdgV00x => (d.variant === 'v00x' ? new WwdgV00x(ctx, this.pfic, d) : new Wwdg(ctx, this.pfic, d)));
    this.debugmod = one('debugmod', (d) => new DebugModule(ctx, d));
    this.debugmod.debuggerAttached = config.debuggerAttached ?? true;
    this.setDcsr(config.debuggerAttached ?? true);
    this.debugmod.hostDelayCycles = config.debugHostDelayCycles ?? DEFAULT_DEBUG_HOST_DELAY_CYCLES;
    this.debugmod.onOutput = (cycle, bytes) => this.onDebugOutput?.(this.time.timeOf(cycle), bytes);
    this.exten = one('exten', (d) => new Exten(d, ctx.warn));
    // the OPA: a block of its own (CH32V005 / 006 / 007) or bits of EXTEN_CTR (CH32V003, `params.opa` of EXTEN in the description)
    this.opa = chip.peripherals.some((d) => d.type === 'opa')
      ? one('opa', (d) => new Opa(ctx, d, d.params['cmp1'] === 1))
      : chip.peripherals.some((d) => d.type === 'exten' && d.params['opa'] === 1)
        ? new ExtenOpa(ctx, this.exten, this.pinWatch)
        : null;
    const idx = this.config.index;
    const uid = config.uid ?? ([draw(0, idx, Purpose.uid, 0), draw(0, idx, Purpose.uid, 1), draw(0, idx, Purpose.uid, 2)] as const);
    this.esig = one('esig', (d) => new Esig(d, chip.memory.flash.size / 1024, uid));
    build('sysflash', (d) => new SystemFlash(ctx, d));

    for (const d of chip.peripherals) if (!d.supported) built.set(d, new Unsupported(ctx, d)); // listed in the description, emulated later (§8.8)
    const units = chip.peripherals.map((def) => {
      const p = built.get(def);
      if (p === undefined) throw new Error(`chip description ${chip.family}: this build has no peripheral of type "${def.type}" (${def.name})`);
      return { def, p };
    });
    for (const u of units) this.bus.addPeripheral(u.p);
    this.peripherals = [...units.map(({ def, p }) => ({ key: def.key, p })), { key: 'mco', p: this.mco }, { key: 'lsi', p: this.lsi }, { key: 'pinWatch', p: this.pinWatch }];

    // ---- wiring: requests to the DMA channels (1-based in the description), timer events, peripheral resets
    for (const { def, p } of units) {
      const channel = (request: string): number => (def.dma[request] ?? 0) - 1;
      if (p instanceof Usart) p.dma = this.dma;
      else if (p instanceof I2c || p instanceof Spi) {
        p.dma = this.dma;
        this.dma.levels[channel('TX')]!.push(() => p.dmaTxLevel());
        this.dma.levels[channel('RX')]!.push(() => p.dmaRxLevel());
      } else if (p instanceof Sltm) {
        const source = dmaSourceTimer(def.params['unit']!);
        p.onDmaRequest = (ch) => this.dma.request(channel(`CC${ch}`), source);
        p.onDmaDrop = () => this.dma.dropRequests(source); // as measured for TIM1, TIM2 and the ADC of the CH32V003 (A-026)
        p.onTrigger = (src, cycle) => { if (this.adc instanceof AdcV00x) this.adc.onTimerTrigger(def.params['unit']!, src, cycle); };
      } else if (p instanceof Adc || p instanceof AdcV00x) {
        p.dma = this.dma;
        p.opa = this.opa;
        p.dmaRequest = (cycle?: number) => this.dma.request(channel('DATA'), DMA_SOURCE_ADC, cycle);
        p.dmaDrop = () => this.dma.dropRequests(DMA_SOURCE_ADC);
      } else if (p instanceof Tim) {
        const map = Object.keys(TimDma).map(channel); // by `TimDma` source
        const unit = def.params['unit']!;
        const source = dmaSourceTimer(unit);
        p.onDmaRequest = (src, cycle) => { const c = map[src]!; if (c >= 0) this.dma.request(c, source, cycle); };
        p.onDmaDrop = () => this.dma.dropRequests(source);
        const adc = this.adc;
        if (adc instanceof AdcV00x) p.onTrigger = (src, cycle) => adc.onTimerTrigger(unit, src, cycle);
        else p.onLevel = (src, level, cycle) => adc.onTimerLevel(unit, src, level, cycle);
      }
    }
    this.rcc.gateListeners.push(() => { for (const { p } of units) if (p instanceof Usart || p instanceof Adc || p instanceof Spi || p instanceof Wwdg) p.onClockGate(); });
    if (this.adc instanceof Adc) this.adc.timerLevel = (timer, source) => tims[timer]!.levelOf(source);
    const resets = RESET_BY_RCC_ORDER.flatMap((type) => units.filter((u) => u.def.type === type && u.def.reset !== null));
    this.rcc.resetListeners.push((apb2, apb1) => {
      // the reset registers of the RCC hold a peripheral in reset (TRM 3.4.4, 3.4.5)
      for (const { def, p } of resets) if ((((def.reset!.bus === 'APB2' ? apb2 : apb1) >>> def.reset!.bit) & 1) !== 0) {
        // the ports and AFIO: the registers, not what the peripherals put on the pins
        if (p instanceof Gpio || p instanceof Afio) p.resetByRcc();
        else p.reset();
      }
    });
    // who is told what, in a fixed order: it decides the order of events planned for the same cycle
    const having = <K extends keyof Hooks>(hook: K, types: readonly string[]): Array<Pick<Hooks, K>> =>
      types.flatMap((type) => units.filter((u) => u.def.type === type).map((u) => u.p as unknown as Pick<Hooks, K>).filter((p) => p[hook] !== undefined));
    this.onClock = [...having('onClockChange', ['exti', 'iwdg', 'wwdg', 'usart', 'i2c', 'spi', 'pwr', 'tim', 'flash']), this.pinWatch];
    const onReturn = having('onInterruptReturn', ['exti', 'usart', 'i2c', 'spi', 'tim', 'dma', 'adc', 'wwdg', 'systick', 'rcc', 'flash']);
    const receivers = having('settle', ['exti', 'usart', 'i2c', 'spi', 'tim']) as unknown as Receiver[];
    const named: readonly unknown[] = [this.exti, this.usart, this.i2c, this.spi, this.tim1, this.tim2];
    this.moreReceivers = receivers.filter((u) => !named.includes(u));
    this.resetOrder = ['exten', 'afio', 'exti'].flatMap((t) => units.filter((u) => u.def.type === t).map((u) => u.p));
    this.resetOrder2 = ['gpio', 'usart', 'i2c', 'spi', 'tim', 'dma', 'adc'].flatMap((t) => units.filter((u) => u.def.type === t).map((u) => u.p));

    this.flashRegs.onLatency = (latency) => this.timing.setFlashLatency(latency);
    this.sched.setHandler(EventKind.CHIP_RESET, (_c, _t, source) => this.resetChip(source === RESET_SOURCE.watchdog ? 'watchdog' : source === RESET_SOURCE.wwdg ? 'wwdg' : source === RESET_SOURCE.lowpower ? 'lowpower' : source === RESET_SOURCE.lockup ? 'lockup' : 'software'));
    this.cpu.interruptAck = (n) => {
      this.pfic.onInterruptTaken(n);
      if (n === this.systick.swIrq) this.systick.onSwiTaken();
    };
    this.pfic.onPendingCleared = (n) => {
      this.exti.onInterruptReturn(n);
      this.systick.onPendingCleared(n);
      this.rcc.onInterruptReturn(n);
      if (this.flashRegs instanceof FlashRegs) this.flashRegs.onInterruptReturn(n);
    };
    this.cpu.mretHook = (n) => {
      const sleep = this.pfic.onMret(n);
      if (n >= 0) for (const u of onReturn) u.onInterruptReturn(n);
      return sleep;
    };
    const beforeMco = receivers.filter((u) => !(u instanceof Tim));
    for (const g of this.ports) {
      g.nrstOn = () => this.flashRegs.resetPinOn;
      g.onClockHeld = () => this.mco.refresh();
      g.onPinMode = () => this.mco.refresh(); // the pin may have become the MCO output without a change of what it drives
      g.onPinChange = () => {
        for (const u of beforeMco) u.onLocalChange();
        this.pinWatch.onLocalChange();
        this.mco.refresh(); // its pin may have become (or stopped being) the MCO output
        for (const t of tims) t.onLocalChange();
      };
    }
    // PA12_RM takes the pins of the crystal away from their other functions (TRM 7.3.2.1)
    const crystal = ['OSCI', 'OSCO'].map((s) => chip.signals[s]).filter((p) => p !== undefined);
    this.afio.listeners.push(() => {
      for (const g of this.ports) g.setTaken(this.afio.pa12Taken ? crystal.reduce((m, [port, i]) => (port === g.port ? m | (1 << i) : m), 0) : 0);
    });
    this.cpu.vtfLookup = (n) => this.pfic.vtfTarget(n);
    const grid = this.timing.wakeGrid;
    if (grid !== null) {
      this.cpu.planWake = () => {
        if (!this.standing && this.cpu.cycles - this.cpu.sleepSince < grid.hang) return -1;
        const standby = this.pwr instanceof Pwr ? this.pwr.wakeDelay(grid.standby) : null;
        if (standby === null) return this.scheduleWake(this.wakeTimeNs(grid));
        return standby < 0 ? -1 : this.scheduleWake(this.timeNs + scaleCyclesToNs(standby, this.rcc.hsiFreq()));
      };
    }
    // the CH32V003 locks up at an exception in an exception handler (probe_core_b d1): LKUPEN resets it without a flag in RSTSCKR, without it the core stands until a reset
    this.cpu.lockupHook = () => {
      if (this.exten.lockupResets) {
        this.ctx.warn('W-LOCKUP', 'an exception came while an exception handler ran: the core locked up and LKUPEN reset the chip (RSTSCKR shows no flag, EXTEN_CTR.LKUPRST does); see docs/CORE.md');
        this.exten.markLockup();
        this.sched.schedule(this.cpu.cycles, EventKind.CHIP_RESET, 0, RESET_SOURCE.lockup);
      } else {
        this.ctx.warn('W-LOCKUP', 'an exception came while an exception handler ran: the core locked up and stands until a reset (LKUPEN = 0); see docs/CORE.md');
        this.cpu.hung = true;
        this.cpu.state = CpuState.SLEEP;
        this.cpu.sleepSince = this.cpu.cycles;
      }
    };
    this.cpu.hangHook = () =>
      this.ctx.warn('W-SLEEP-HANG', 'the interrupt came exactly while the core was falling asleep: the chip hangs and only a reset (a watchdog) helps; see docs/PROGRAMATOR.md');
    this.cpu.wakeHook = () => {
      if (this.pwr instanceof Pwr) this.pwr.onWake();
      this.dma.onWake();
    };
    this.cpu.flashHangHook = () =>
      this.ctx.warn('W-FLASH-HANG', 'the core read the flash (an instruction, a vector or data) less than 1 µs after the end of an operation of the FLASH controller: the chip hangs and only a reset helps. Code in the SRAM has to wait a little behind BSY = 0; see docs/FLASH.md');
    if (this.flashRegs instanceof FlashRegs) this.flashRegs.onReady = () => this.dma.onFlashReady();
    this.sched.setHandler(EventKind.CPU_WAKE, () => { this.cpu.wakeNow = true; });
    this.cpu.recomputeHook = () => this.pfic.recompute();

    // the time base starts at the reset HCLK
    this.time.setFrequency(0, this.rcc.hclkHz());
    this.warnings.clock = () => this.timeNs;
    this.powerOn();
    for (const g of this.ports) g.beginHistories();
  }

  // --------------------------------------------------------------- sleep

  /**
   * Board time at which the core, asleep since `cpu.sleepSince`, continues when a wake-up condition is there now (A-037, measured,
   * docs/PROGRAMATOR.md): it looks for one only `first`, `first + period`, … HSI cycles after falling asleep, and runs again `start`
   * HSI cycles after the moment that found it. A condition that comes right behind falling asleep (`near`) ends the sleep early. The moments follow the HSI whatever HCLK is (48, 24, 8, 3 MHz, PLL off, HSITRIM).
   */
  private wakeTimeNs(grid: WakeGrid): number {
    const hsi = this.rcc.hsiFreq();
    const asleep = this.time.timeOf(this.cpu.sleepSince);
    const now = this.timeNs - asleep;
    if (now <= scaleCyclesToNs(grid.near, hsi)) return asleep + scaleCyclesToNs(grid.nearStart, hsi);
    // an estimate, then exact (like `TimeBase.firstCycleAtOrAfter`)
    let k = Math.max(0, Math.ceil(((now * hsi) / 1e9 - grid.first) / grid.period));
    const moment = (i: number): number => scaleCyclesToNs(grid.first + i * grid.period, hsi);
    while (moment(k) < now) k++;
    while (k > 0 && moment(k - 1) >= now) k--;
    return asleep + scaleCyclesToNs(grid.first + k * grid.period + grid.start, hsi);
  }

  /** The (one) event that ends the sleep; returns its cycle. */
  private scheduleWake(atNs: number): number {
    const cycle = Math.max(this.time.firstCycleAtOrAfter(atNs), this.cpu.cycles);
    this.sched.cancel(EventKind.CPU_WAKE);
    this.sched.schedule(cycle, EventKind.CPU_WAKE);
    return cycle;
  }

  // ------------------------------------------------------------- loading

  /** Parse an ELF image and write its segments into flash (by physical address, ZADANI.md §9). */
  loadElf(bytes: Uint8Array): LoadedElf {
    const elf = parseElf(bytes, this.part.chip.core);
    for (const w of elf.warnings) this.warnings.warnLoad('W-ELF', w, this.config.chipId);
    for (const seg of elf.segments) {
      if (seg.data.length === 0) continue;
      const a = seg.paddr;
      const off = flashOffset(this.bus.mem, a);
      if (off < 0 || off + seg.data.length > this.bus.flash8.length) {
        this.warnings.warnLoad('W-ELF', `segment at 0x${a.toString(16)} (${seg.data.length} bytes) is not in flash: not loaded`, this.config.chipId);
        continue;
      }
      this.bus.writeFlashDirect(off, seg.data);
    }
    this.elf = elf;
    this.elfFlashGeneration = this.bus.flashGeneration;
    this.flashCheck = null;
    return elf;
  }

  /** Write segments of a HEX / BIN image into the flash by physical address (no ELF: symbols and line information are not available). */
  loadImage(segments: readonly ImageSegment[]): void {
    for (const seg of segments) {
      const a = seg.addr;
      const off = flashOffset(this.bus.mem, a);
      if (off < 0 || off + seg.data.length > this.bus.flash8.length) {
        this.warnings.warnLoad('W-ELF', `image segment at 0x${a.toString(16)} (${seg.data.length} bytes) is not in flash: not loaded`, this.config.chipId);
        continue;
      }
      this.bus.writeFlashDirect(off, seg.data);
    }
    this.elf = null;
    this.flashCheck = null;
  }

  /**
   * Load a firmware by the extension of its file name: `.hex` / `.ihx` Intel HEX, `.bin` a raw image at address 0 (the alias of the flash, the boot address),
   * anything else an ELF (ZADANI.md §8.6, §9). Returns the ELF information, or null for a HEX / BIN image.
   */
  loadFirmware(bytes: Uint8Array, fileName = ''): LoadedElf | null {
    const lower = fileName.toLowerCase();
    if (lower.endsWith('.hex') || lower.endsWith('.ihx')) {
      this.loadHex(utf8Decode(bytes));
      return null;
    }
    if (lower.endsWith('.bin')) {
      this.loadBin(bytes, 0);
      return null;
    }
    return this.loadElf(bytes);
  }

  loadHex(text: string): void {
    this.loadImage(parseIntelHex(text));
  }

  /** A raw binary image at `address` (default: the start of the flash). */
  loadBin(bytes: Uint8Array, address = 0): void {
    this.loadImage(binSegment(bytes, address));
  }

  private elfFlashGeneration = -1;
  private flashCheck: { generation: number; modified: boolean } | null = null;

  /**
   * Does the flash differ from the image of the loaded ELF (a `load` from GDB, a flash write of the debugger)?
   * Symbols and DWARF may then disagree with the code (ZADANI.md §10.3). Cached per flash generation.
   */
  flashModifiedSinceElf(): boolean {
    if (this.elf === null) return false;
    if (this.bus.flashGeneration === this.elfFlashGeneration) return false;
    if (this.flashCheck?.generation === this.bus.flashGeneration) return this.flashCheck.modified;
    let modified = false;
    for (const seg of this.elf.segments) {
      if (seg.data.length === 0) continue;
      const a = seg.paddr;
      const off = flashOffset(this.bus.mem, a);
      if (off < 0 || off + seg.data.length > this.bus.flash8.length) continue;
      for (let i = 0; i < seg.data.length && !modified; i++) if (this.bus.flash8[off + i] !== seg.data[i]) modified = true;
      if (modified) break;
    }
    this.flashCheck = { generation: this.bus.flashGeneration, modified };
    return modified;
  }

  /** The loaded firmware as a reference for a checkpoint (§7.1): the parsed ELF and whether the flash still holds its image. */
  elfRef(): { readonly elf: LoadedElf | null; readonly modified: boolean } {
    return { elf: this.elf, modified: this.flashModifiedSinceElf() };
  }

  /** Back to the firmware of a checkpoint (the flash has just been restored with it). */
  restoreElfRef(r: { readonly elf: LoadedElf | null; readonly modified: boolean }): void {
    this.elf = r.elf;
    this.elfFlashGeneration = r.modified ? -1 : this.bus.flashGeneration;
    this.flashCheck = null;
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
    this.startClocks();
    const mode = this.config.ramInit ?? { mode: 'zero' };
    const ram = this.bus.ram8;
    if (mode.mode === 'zero') ram.fill(0);
    else if (mode.mode === 'fill') ram.fill(mode.byte & 0xff);
    else {
      const w = this.bus.ram32;
      for (let i = 0; i < w.length; i++) w[i] = draw(this.config.ramSeed ?? this.config.seed, this.config.index, Purpose.ram, this.bus.mem.sram.base + i * 4);
    }
    this.bus.ramPages.markAll();
    this.bus.cache.clearRam();
    const regs = this.cpu.regs;
    regs.fill(0);
    for (let r = 1; r < this.part.chip.core.registers; r++) {
      if (mode.mode === 'fill') regs[r] = (mode.byte & 0xff) * 0x01010101;
      else if (mode.mode === 'random') regs[r] = draw(this.config.ramSeed ?? this.config.seed, this.config.index, Purpose.reg, r);
    }
    this.debugmod.powerOn(draw(this.config.ramSeed ?? this.config.seed, this.config.index, Purpose.debugRegs, 0));
    this.sched.reset();
    this.cpu.reset();
    this.cpu.powerOnCsrs();
    this.pfic.reset();
    // CNT and CMP of the SysTick have no defined value after power-on either (RCCPROBE val.first)
    const pattern = (key: number): number => (mode.mode === 'fill' ? (mode.byte & 0xff) * 0x01010101 : mode.mode === 'random' ? draw(this.config.ramSeed ?? this.config.seed, this.config.index, Purpose.reg, key) : 0);
    this.systick.powerOn(pattern(0x108), pattern(0x110));
    this.exten.powerOn();
    this.flashRegs.powerOn();
    this.resetPeripherals(() => this.rcc.powerOn(this.flashRegs.powerOnViaBootLoader));
    this.afterReset('power');
  }

  private resetPeripherals(rcc: () => void): void {
    for (const p of this.resetOrder) p.reset();
    rcc();
    for (const p of this.resetOrder2) p.reset(); // the ports first: the pins of the peripherals then get their idle levels
    this.iwdg.reset();
    if (this.flashRegs.iwdgHardware) this.iwdg.startHardware(); // IWDG_SW = 0 in the option bytes (M14)
    this.wwdg.reset();
    this.pwr.reset();
    this.mco.reset();
    this.lsi.refresh();
  }

  /** Reset-time rules that depend on the option bytes loaded by the flash controller (M14). */
  private afterReset(source: string): void {
    if (this.flashRegs.bootSelected(source)) {
      // the boot loader is selected: it is not emulated, the chip waits in it like the real one waits for a programmer (A-045)
      this.warnings.warn('W-BOOT', 'the boot loader area is selected (FLASH_STATR.MODE before a software reset): the boot loader is not emulated, the chip waits in it', this.config.chipId, 0);
      this.cpu.sleepWfe = false;
      this.cpu.state = CpuState.SLEEP;
      this.cpu.sleepSince = this.cpu.cycles;
    }
  }

  /** Chip reset (SYSRESET, watchdog): SRAM, registers and the debug module data registers survive (A-027, A-020). */
  resetChip(source: 'software' | 'watchdog' | 'wwdg' | 'lowpower' | 'lockup' = 'software'): void {
    this.startClocks();
    this.resetCounts[source] = (this.resetCounts[source] ?? 0) + 1;
    this.sched.reset();
    this.cpu.reset();
    this.pfic.reset();
    this.systick.reset();
    this.flashRegs.reset();
    this.resetPeripherals(() => this.rcc.reset(source));
    this.debugmod.reset(); // keeps DMDATA0/1 (A-020), re-arms the host for data left in them
    this.afterReset(source);
  }

  /**
   * The clock of the chip stops (P12 a in docs/PRUZKUM-PERIFERII.md): the core sleeps for ever and no event of a peripheral runs any more, only the IWDG goes on with the LSI. The outputs
   * keep their levels. `resetChip` ends it.
   */
  private stopClock(): void {
    this.settleReceivers(this.timeNs); // the same state of the receivers however the run is sliced
    this.sched.freeze([EventKind.IWDG_EXPIRE, EventKind.IWDG_UPD, EventKind.RCC_LSI_READY, EventKind.CHIP_RESET], new Scheduler()); // the others are lost: nothing but a reset starts the clock again
    this.systick.freeze();
    this.cpu.hung = true;
    this.cpu.state = CpuState.SLEEP;
    this.cpu.sleepSince = this.cpu.cycles;
    this.cpu.stopAt = -1; // the store that stopped the clock is the last instruction
    this.iwdg.onClockChange();
  }

  // ------------------------------------------------------------- standby

  /**
   * Standby of the CH32V003 (docs/PWR.md, P17 a): HCLK stands. Everything in the peripherals is counted in cycles of HCLK, so the chip simply stops counting them: the cycle at which the
   * clocks stopped is the one at which they go on, and whatever was planned for a later cycle waits for it (`held`). While the clocks stand `cpu.cycles` goes on as a count of the HSI for the
   * events that need no HCLK (STANDBY_KINDS: the LSI with the IWDG and the AWU, the EXTI, a reset) and for the schedulers of the board; `startClocks` counts it back. The time base then has a gap.
   */
  private readonly stopped = new StoppedClocks();

  /** Do the clocks stand in the standby? */
  get standing(): boolean {
    return this.stopped.on;
  }

  /** The accesses from outside, the core and the MCO follow `standing` (it changed, or a state was loaded). */
  private standingChanged(): void {
    this.bus.standing = this.stopped.on ? (p, f) => this.withStoppedClocks(p, f) : null;
    this.rcc.standing = this.cpu.noClock = this.stopped.on;
  }

  stopClocks(): void {
    if (this.standing) return;
    const t = this.timeNs;
    this.settleReceivers(t); // the same state of the receivers however the run is sliced
    this.rcc.enterStandby();
    this.stopped.on = true;
    this.stopped.cycle = this.cpu.cycles;
    this.stopped.ns = t;
    this.time.stand(this.cpu.cycles, t, this.rcc.hsiFreq());
    this.sched.freeze(STANDBY_KINDS, this.stopped.held);
    this.standingChanged();
    this.rcc.clockSwitched();
    for (const u of [this.exti, this.iwdg, this.pwr]) u.onClockChange();
    this.newRunLimit(0);
  }

  startClocks(): void {
    if (!this.standing) return;
    const t = this.timeNs;
    const { cycle, held } = this.stopped;
    const shift = cycle - this.cpu.cycles;
    this.cpu.cycles = cycle;
    this.time.stand(cycle, t, this.rcc.hclkHz());
    this.sched.thaw(held, shift);
    this.stopped.on = false;
    this.standingChanged();
    this.rcc.clockSwitched();
    for (const u of this.onClock) u.onClockChange();
    for (const u of [this.tim1, this.tim2, this.spi, this.i2c, this.usart, this.pinWatch]) u.onClockRestart(t);
    this.newRunLimit(shift);
  }

  /** The cycles of the run that is under way mean other times now: a run of the board ends at the same instant, a run for a number of cycles after as many of them. */
  private newRunLimit(shift: number): void {
    const limit = this.timeLimitNs !== null ? this.time.firstCycleAtOrAfter(this.timeLimitNs) : this.cpu.runLimit + shift;
    if (this.cpu.eventLimit !== Infinity) this.cpu.eventLimit = limit;
    this.cpu.runLimit = limit;
  }

  /** An access of a debugger while the clocks stand: a peripheral that counts HCLK is seen, and changed, as if they started right now. */
  private withStoppedClocks<T>(p: Peripheral, f: () => T): T {
    if (!(p instanceof Tim || p instanceof SysTick || p instanceof Usart || p instanceof Spi || p instanceof I2c || p instanceof Adc || p instanceof Dma || p instanceof Wwdg || p instanceof FlashRegs)) return f();
    const { cycles } = this.cpu;
    const { cycle, ns, held } = this.stopped;
    const now = this.timeNs;
    this.cpu.cycles = cycle;
    this.time.restand(now);
    this.sched.swap(held);
    try {
      return f();
    } finally {
      this.sched.swap(held);
      this.time.restand(ns);
      this.cpu.cycles = cycles;
    }
  }

  /** Names of the peripherals that run now (for the warning of the standby, which stops their clocks; those of a CH32V00x go on in the model, A-046). */
  private runningPeripherals(): string[] {
    return RUNNING_BIT.flatMap(([type, offset, mask]) =>
      this.part.chip.peripherals.filter((d) => d.type === type && (this.bus.peek(d.base + offset, 4) & mask) !== 0).map((d) => d.name));
  }

  /** Connect the electrical rule check of the board (ZADANI.md §6.10). */
  setErc(erc: ErcHooks): void {
    this.ctx.erc = erc;
  }

  /** VDD of the chip (config `vdd`, changed by `setVdd`; ZADANI.md §6.10 compares it with the limits of the inputs it drives). */
  get vdd(): number {
    return this.ctx.vdd;
  }

  /** Change VDD of the chip (a board input at a batch boundary): ADC conversions and the PVD follow (M14). */
  setVdd(volts: number): void {
    this.ctx.vdd = volts;
    this.pwr.onVddChange();
  }

  /** The HSE oscillator fails (a board input): the clock security system reacts (M14, TRM 3.3.6). */
  failHse(): void {
    this.rcc.failHse();
  }

  // ------------------------------------------------------------------ run

  /** Board-independent run until `limitCycle` (ZADANI.md §5.12). */
  runUntil(limitCycle: number): RunResult {
    if (this.standing) this.exti.onRunStart(); // the only receiver without HCLK
    else if (!this.rcc.stopped) this.startReceivers();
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

  private startReceivers(): void {
    this.exti.onRunStart();
    this.usart.onRunStart();
    this.i2c.onRunStart();
    this.spi.onRunStart();
    this.tim1.onRunStart();
    this.tim2.onRunStart();
    this.pinWatch.onRunStart();
    for (const u of this.moreReceivers) u.onRunStart();
    if (this.opa !== null) this.opa.refresh(this.timeNs); // the comparators follow the analog inputs that change at batch boundaries
  }

  /**
   * Run until every instruction that starts before board time `limitNs` has executed (the cut
   * (T, −∞) of ZADANI.md §6.2). The cycle limit is derived by the exact inverse of the time
   * conversion and re-derived whenever HCLK changes during the run.
   */
  runUntilNs(limitNs: number, opts: { cutEvents?: boolean } = {}): RunResult {
    this.timeLimitNs = limitNs;
    try {
      const limit = this.time.firstCycleAtOrAfter(limitNs);
      // `cutEvents`: events whose key is not before the limit stay due (lockstep and causal slices, §6.7)
      this.cpu.eventLimit = opts.cutEvents === true ? limit : Infinity;
      return this.runUntil(limit);
    } finally {
      this.timeLimitNs = null;
      this.cpu.eventLimit = Infinity;
    }
  }

  /**
   * Board time up to which the chip's outputs are final: every instruction and event with a smaller time has been executed
   * (ZADANI.md §6.4, §6.7; the key of the chip is `(progressNs, index, …)`). A running chip is at its next instruction, or at
   * a due event that has not run yet; a sleeping chip changes nothing before its next event (Infinity: it has none and only
   * an outside influence could wake it, which arrives as an event of this chip: pravidlo 4).
   */
  progressNs(): number {
    const cpu = this.cpu;
    let c = cpu.cycles;
    // an instruction that waits for its fetch starts later (`stallStart`): that is the time of its bus accesses (§6.2)
    if (cpu.stallStart > c && cpu.state !== CpuState.SLEEP) c = cpu.stallStart;
    if (cpu.state === CpuState.SLEEP && !cpu.wakeCondition()) {
      // a sleeping chip changes nothing before an event of its own; the events that only LOOK at the histories (EXTI_PLAN, USART_RX_PLAN)
      // are not changes: what they would find is a recorded edge, which `unscannedNs` accounts for (a sleeping chip must not chase its
      // neighbour one cycle at a time)
      c = this.sched.nextCycleExcept(EventKind.EXTI_PLAN, EventKind.USART_RX_PLAN, EventKind.USART2_RX_PLAN, EventKind.TIM1_PLAN, EventKind.TIM2_PLAN, EventKind.I2C1_PLAN, EventKind.SPI1_PLAN, EventKind.PIN_PLAN);
    } else {
      const next = this.sched.nextCycle;
      if (next < c) c = next;
    }
    if (this.sched.runningCycle < c) c = this.sched.runningCycle;
    const t = c === Infinity ? Infinity : this.time.timeOf(c);
    // a change already recorded on a watched net that the chip has not looked at yet is work to do at its time
    // (a chip that idled ahead within its horizon, §6.4, comes back to it)
    const u = this.unscannedNs();
    return u < t ? u : t;
  }

  /** Bring the receivers to the canonical state at a cut `(toNs, …)` of the board (see `Exti.settle`). */
  settle(toNs: number): void {
    if (this.standing) this.exti.settle(toNs);
    else if (!this.rcc.stopped) this.settleReceivers(toNs);
  }

  private settleReceivers(toNs: number): void {
    this.exti.settle(toNs);
    this.usart.settle(toNs);
    this.i2c.settle(toNs);
    this.spi.settle(toNs);
    this.tim1.settle(toNs);
    this.tim2.settle(toNs);
    this.pinWatch.settle(toNs);
    for (const u of this.moreReceivers) u.settle(toNs);
  }

  /** Time of the look the chip still owes at a change of a watched net that is already recorded (Infinity: none). */
  unscannedNs(): number {
    if (this.rcc.stopped) return Infinity; // the receivers have no clock
    if (this.standing) return this.exti.unscannedNs();
    let t = Math.min(this.exti.unscannedNs(), this.usart.unscannedNs(), this.i2c.unscannedNs(), this.spi.unscannedNs(), this.tim1.unscannedNs(), this.tim2.unscannedNs(), this.pinWatch.unscannedNs());
    for (const u of this.moreReceivers) t = Math.min(t, u.unscannedNs());
    return t;
  }

  /**
   * How far back the chip still reads the histories when it goes on from the cut at `cutNs`, where it is settled: it returns the time for every net and adds
   * the nets it needs from an earlier time to `out` (`HistoryNeeds`). `settle` has brought EXTI, the timers, SPI, I2C and the watched pins up to the cut; the
   * USART decides a bit, and the ADC a conversion, only later.
   */
  historyNeeds(cutNs: number, out: number[]): number {
    const cycle = Math.min(this.cpu.cycles, this.time.firstCycleAtOrAfter(cutNs));
    const recent = this.time.timeOf(Math.max(0, cycle - RECENT_CYCLES));
    if (this.rcc.stopped) return recent; // the peripherals have no clock before a reset
    const { on, cycle: stoodCycle, ns: stoodNs } = this.stopped;
    const hclk = on ? Math.min(cycle, stoodCycle) : cycle;
    for (const u of [this.usart, ...this.moreReceivers] as readonly Receiver[]) u.historyNeeds?.(hclk, on ? stoodNs : Infinity, cutNs, out);
    this.adc.historyNeeds(hclk, out);
    // (the core runs again long after the clocks: it does not look at a time before the standby)
    return on ? Math.max(recent, Math.min(stoodNs, cutNs)) : recent;
  }

  /**
   * Board time of the earliest event of the chip that can change something on its own: the events that only LOOK at the
   * histories of the input nets (EXTI_PLAN, USART_RX_PLAN) are left out, they can wake the chip only through an edge of another
   * driver, which is the horizon's business (§6.4 pravidlo 2). Infinity: none.
   */
  ownEventNs(): number {
    const c = this.sched.nextCycleExcept(EventKind.EXTI_PLAN, EventKind.USART_RX_PLAN, EventKind.USART2_RX_PLAN, EventKind.TIM1_PLAN, EventKind.TIM2_PLAN, EventKind.I2C1_PLAN, EventKind.SPI1_PLAN, EventKind.PIN_PLAN);
    return c === Infinity ? Infinity : this.time.timeOf(c);
  }

  /** The nets this chip reacts to without a CPU read, with their semantic lookahead (§6.4 pravidlo 2). */
  sensitiveInputs(): readonly SensitiveInput[] {
    if (this.rcc.stopped) return [];
    if (this.standing) return this.exti.sensitiveInputs();
    const out = [...this.exti.sensitiveInputs(), ...this.usart.sensitiveInputs(), ...this.i2c.sensitiveInputs(), ...this.spi.sensitiveInputs(), ...this.tim1.sensitiveInputs(), ...this.tim2.sensitiveInputs(), ...this.pinWatch.sensitiveInputs()];
    for (const u of this.moreReceivers) out.push(...u.sensitiveInputs());
    return out;
  }

  /** Run the events that are already due (a halted chip does not run them by itself); no instruction, no interrupt entry. */
  runDueEvents(): void {
    if (this.cpu.cycles >= this.sched.nextCycle) this.sched.runDue(this.cpu.cycles);
  }

  /** Board time (ns) of the beginning of the chip's current cycle. */
  get timeNs(): number {
    return this.time.timeOf(this.cpu.cycles);
  }

  // ------------------------------------------------------- debug / console

  /** Attach or detach the (emulated) debugger: DMSTATUS_SENTINEL, the printf host and `ebreak` follow (A-019). */
  setDebuggerAttached(attached: boolean): void {
    this.debugmod.debuggerAttached = attached;
    this.cpu.haltOnEbreak = attached;
    this.setDcsr(attached);
  }

  /** dcsr as the program reads it: the cause of a halt (3) once a debugger has halted the core (CH32V003: probe_core_a a5, probe_core_b d6). */
  private setDcsr(attached: boolean): void {
    const m = this.part.chip.core.measured;
    if (m !== null) this.cpu.dcsr = attached ? m.dcsrAttached : m.dcsr;
  }

  /** Text typed into the console: delivered to the firmware at the host's next acknowledgement (ZADANI.md §8.1). */
  sendConsoleInput(bytes: ArrayLike<number>): void {
    this.debugmod.pushInput(bytes);
  }

  /**
   * Execute exactly one instruction (an interrupt entry plus the first instruction of its handler counts
   * as one step) and halt with `HaltReason.STEP`. A sleeping chip first idles until a wake-up condition
   * arises; if none comes within `maxIdleNs` of chip time it stops where it is with a warning (ZADANI.md §10.4).
   * A wait for the flash ends by itself, however long it takes; on a board (`onBoard`) the other chips run meanwhile.
   */
  step(maxIdleNs = 1_000_000, onBoard = false): RunResult {
    const cpu = this.cpu;
    if (cpu.state === CpuState.HALTED) cpu.resume();
    const idleNs = this.timeNs + maxIdleNs;
    let entries = cpu.irqEntries;
    for (;;) {
      const wasAsleep = cpu.state === CpuState.SLEEP;
      const pc0 = cpu.pc;
      let limit = cpu.cycles + 1;
      if (wasAsleep) {
        const next = this.sched.nextCycle;
        if (next === Infinity) {
          cpu.halt(HaltReason.STEP);
          this.warnings.warn('W-STEP-SLEEP', 'step: the sleeping chip has no event that could wake it', this.config.chipId, cpu.pc);
          return { reason: 'halted', haltReason: HaltReason.STEP };
        }
        if (next >= this.time.firstCycleAtOrAfter(idleNs) && (!cpu.flashWait || cpu.hung)) {
          cpu.halt(HaltReason.STEP);
          this.warnings.warn('W-STEP-SLEEP', 'step: the sleeping chip did not wake up within the idle limit', this.config.chipId, cpu.pc);
          return { reason: 'halted', haltReason: HaltReason.STEP };
        }
        limit = next + 1;
      }
      const r = this.runUntil(limit);
      if (r.reason !== 'limit') return r; // breakpoint-free halt (ebreak), needSync, …
      if (onBoard && cpu.flashWait && cpu.pc === pc0 && cpu.irqEntries === entries) return { reason: 'flashWait' };
      if (cpu.stallStart > 0) {
        // the instruction is still waiting for its fetch: let it start (cycle `stallStart`) and run it
        const start = cpu.stallStart;
        const r2 = this.runUntil(start + 1);
        if (r2.reason !== 'limit') return r2;
        if (cpu.stallStart > 0) continue;
      } else if (wasAsleep && cpu.state === CpuState.SLEEP && cpu.pc === pc0) {
        continue; // idled without executing anything: look again
      }
      if (cpu.irqEntries !== entries && cpu.pc === cpu.irqEntryPc) {
        // an interrupt entry used up the budget (also behind an instruction that had waited for its fetch): the first instruction of the handler belongs to this step (A-033)
        entries = cpu.irqEntries;
        continue;
      }
      cpu.halt(HaltReason.STEP);
      return { reason: 'halted', haltReason: HaltReason.STEP };
    }
  }

  // ------------------------------------------------------------- snapshots

  /** The whole state of the chip except its memories, the histories of its pins and the texts of its warnings (ZADANI.md §5.2 bod 7, §7.1). */
  visitState(a: StateArchive): void {
    // what changes all the time first (it shares pages), the time base before the peripherals that may use it
    a.part('cpu', this.cpu);
    a.part('timing', this.timing);
    this.netSeq.value = a.num('netSeq', this.netSeq.value);
    a.part('sched', this.sched);
    a.part('time', this.time);
    a.part('stopped', this.stopped);
    if (a.loading) this.standingChanged();
    for (const k of RESET_KINDS) this.resetCounts[k] = a.num(`resets_${k}`, this.resetCounts[k]!);
    for (const { key, p } of this.peripherals) a.part(key, p);
    this.warnings.visitCounts(a);
    if (a.loading) this.pfic.recompute();
  }

  /** Fingerprint of the layout of the state: a session file can be loaded only by a build with the same layout (§7.4). */
  stateLayout(): string {
    return fingerprint(schemaText(new StateWriter().schema(this)));
  }

  private checkPart(part: string): void {
    if (part !== this.part.name) throw new Error(`the snapshot belongs to a ${part}, this chip is a ${this.part.name}`);
  }

  /** Snapshot of the chip that shares the unchanged pages with the previous ones of the board. */
  capture(ctx: SnapshotContext): ChipImage {
    return new ChipImage(this.part.name, this.bus.ramPages.capture(ctx.store), this.bus.flashPages.capture(ctx.store), this.imager.capture(ctx), this.warnings.shape());
  }

  /** Put the chip into the state of `image`; only the pages that differ are written, and only their decoded instructions are dropped (§5.6). */
  restore(ctx: SnapshotContext, image: ChipImage): void {
    this.checkPart(image.part);
    const { bus } = this;
    bus.ramPages.restore(ctx.store, image.ram, (off, len) => bus.cache.invalidateRam(off, len));
    let flashChanged = false;
    bus.flashPages.restore(ctx.store, image.flash, (off, len) => {
      bus.cache.invalidateFlash(off, len);
      flashChanged = true;
    });
    if (flashChanged) bus.flashGeneration++;
    this.warnings.restoreShape(image.warnings);
    this.imager.restore(ctx, image.state);
  }

  /**
   * Complete readable state of the chip (tests, debugging), generated from the layout of the packed state.
   * The flash is included only if it changed since `baseFlashGeneration` (or when that is undefined).
   */
  saveState(baseFlashGeneration?: number): MachineSnapshot {
    const peripherals: Record<string, StateObject | PortState> = {};
    for (const { key, p } of this.peripherals) {
      const state = describeState(p);
      peripherals[key] = p instanceof Gpio ? ({ state, histories: p.saveHistories() } satisfies PortState) : state;
    }
    return {
      version: MACHINE_STATE_VERSION,
      part: this.part.name,
      cpu: this.cpu.saveState(),
      sched: this.sched.saveState(),
      stopped: describeState(this.stopped),
      timing: this.timing.saveState(),
      time: this.time.saveState(),
      ram: this.bus.ram8.slice(),
      flashGeneration: this.bus.flashGeneration,
      flash: baseFlashGeneration === this.bus.flashGeneration ? null : this.bus.flash8.slice(),
      peripherals,
      netSeq: this.netSeq.value,
      resetCounts: { ...this.resetCounts },
    };
  }

  loadState(s: MachineSnapshot): void {
    if (s.version !== MACHINE_STATE_VERSION) throw new Error(`unsupported machine snapshot version ${String(s.version)}`);
    this.checkPart(s.part);
    this.bus.ram8.set(s.ram);
    this.bus.ramPages.markAll();
    if (s.flash !== null) {
      this.bus.flash8.set(s.flash);
      this.bus.flashPages.markAll();
      this.bus.flashGeneration = s.flashGeneration;
      this.bus.cache.clearFlash();
    } else if (s.flashGeneration !== this.bus.flashGeneration) {
      throw new Error('snapshot has no flash image but the flash changed since its base generation');
    }
    this.time.loadState(s.time);
    this.cpu.loadState(s.cpu); // also drops the whole decode cache (ZADANI.md §5.6)
    this.sched.loadState(s.sched);
    applyState(this.stopped, s.stopped);
    this.standingChanged();
    this.timing.loadState(s.timing);
    for (const { key, p } of this.peripherals) {
      const st = s.peripherals[key];
      if (st === undefined) throw new Error(`the snapshot has no state of "${key}"`);
      if (p instanceof Gpio) {
        const port = st as PortState;
        applyState(p, port.state);
        p.loadHistories(port.histories);
      } else applyState(p, st);
    }
    this.netSeq.value = s.netSeq;
    this.resetCounts = { software: 0, watchdog: 0, wwdg: 0, lowpower: 0, ...s.resetCounts };
    this.pfic.recompute();
  }

  /** Bus failure helper for tests/debug: true when the last slow-path access faulted. */
  get lastBusFault(): boolean {
    return this.bus.status === BusStatus.FAULT;
  }
}
