// One chip: CPU, bus, memories, scheduler, time base and the M2 peripherals
// (RCC, FLASH, SysTick, PFIC, debug module data registers, ESIG, EXTEN); ZADANI.md §5.1, §5.12.
// A Machine contains NO module-level state: any number of instances may coexist (§5.2 bod 6).
import { WarningLog } from './assumptions';
import type { WarningRecord } from './assumptions';
import { Bus, BusStatus } from './bus/bus';
import { FLASH_BASE, FLASH_SIZE, RAM_SIZE } from './bus/memmap';
import { Cpu, CpuState, HaltReason, StopReason } from './cpu/cpu';
import type { CpuSnapshot } from './cpu/cpu';
import { StateImager } from './snapshot/pages';
import type { PageTable, SnapshotContext, StateImage } from './snapshot/pages';
import { StateWriter, applyState, describeState, schemaText } from './snapshot/state';
import type { StateArchive, StateObject, Stateful } from './snapshot/state';
import { fingerprint } from './util/hash';
import type { HistoryState } from './nets/history';
import { runCal } from './cpu/cpuDispatchCal';
import { runFast } from './cpu/cpuDispatchFast';
import { parseElf } from './loader/elf';
import type { LoadedElf } from './loader/elf';
import { ChipDebug } from './debug/chipDebug';
import { DEFAULT_DEBUG_HOST_DELAY_CYCLES, DebugModule } from './peripherals/debugmod';
import { EventKind, Irq } from './peripherals/context';
import type { ChipContext } from './peripherals/context';
import { Afio } from './peripherals/afio';
import { Esig } from './peripherals/esig';
import { Exti } from './peripherals/exti';
import { Exten } from './peripherals/exten';
import { Gpio } from './peripherals/gpio';
import type { PortName } from './peripherals/gpio';
import { NetSet } from './nets/netset';
import type { SensitiveInput } from './nets/sensitive';
import { FlashRegs } from './peripherals/flashreg';
import { Pfic } from './peripherals/pfic';
import { DEFAULT_CLOCK, Rcc } from './peripherals/rcc';
import type { ClockConfig } from './peripherals/rcc';
import { SysTick } from './peripherals/systick';
import { Usart } from './peripherals/usart';
import { I2c } from './peripherals/i2c';
import { Pwr } from './peripherals/pwr';
import { Mco } from './peripherals/mco';
import { OptionBytes, SystemFlash } from './peripherals/optionbytes';
import type { OptionBytesConfig } from './peripherals/optionbytes';
import { Spi } from './peripherals/spi';
import { Tim, TIM1_DEF, TIM2_DEF } from './peripherals/tim';
import { Dma } from './peripherals/dma';
import { Iwdg, Wwdg } from './peripherals/watchdog';
import { binSegment, parseIntelHex } from './loader/image';
import { utf8Decode } from './util/utf8';
import type { ImageSegment } from './loader/image';
import { Adc } from './peripherals/adc';
import { ChipVariations } from './board/variations';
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
  /** Seed of the `ramInit = random` pattern (default: the board seed; profile `dev` uses 0, ZADANI.md §6.8). */
  ramSeed?: number;
  /** Supply voltage of the chip in volts (ADC reference and the level of a digital net read as an analog voltage, A-024); default 3.3. */
  vdd?: number;
  /** Option bytes at power-on (the non-volatile settings, M14): the factory state, or this (`board.json` `optionBytes`). */
  optionBytes?: OptionBytesConfig;
  /** Delay of the emulated debug host in chip cycles (ZADANI.md §8.1, A-018). */
  debugHostDelayCycles?: number;
  /** Variation mode of this chip (ZADANI.md §6.8): the items that are on (HSI and RAM are applied when the board is built). */
  variations?: { readonly pllStartup?: boolean; readonly hseStartup?: boolean; readonly irqLatency?: boolean; readonly inputSync?: boolean; readonly debugHost?: boolean };
}

export type RunResult =
  | { readonly reason: 'limit' }
  | { readonly reason: 'halted'; readonly haltReason: number }
  | { readonly reason: 'sleepingForever' }
  | { readonly reason: 'needSync'; readonly netId: number; readonly timeNs: number }
  | { readonly reason: 'timeRange'; readonly message: string };

/** Readable, self-contained state of a chip (tests, debugging). The snapshots of a board are `ChipImage`s. */
export interface MachineSnapshot {
  readonly version: typeof MACHINE_STATE_VERSION;
  readonly cpu: CpuSnapshot;
  readonly sched: SchedulerState;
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

/** Version of the layout of the chip state (`visitState`); version 1 (M2–M15) was a tree of objects. */
export const MACHINE_STATE_VERSION = 2;

/**
 * Snapshot of a chip in a board (ZADANI.md §7.1): complete tables of shared, immutable pages. It has no histories of the pins (a restored
 * chip truncates them) and stands on its own: restoring it needs no other snapshot. `release` gives its pages back.
 */
export class ChipImage {
  constructor(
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

const RESET_KINDS = ['software', 'watchdog', 'wwdg', 'lowpower'] as const;
const RESET_SOURCE = { software: 1, watchdog: 2, wwdg: 3, lowpower: 4 } as const;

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
  readonly afio: Afio;
  readonly exti: Exti;
  readonly usart: Usart;
  readonly i2c: I2c;
  readonly pwr: Pwr;
  readonly mco: Mco;
  readonly optionBytes: OptionBytes;
  /** Number of chip resets by source since power-on (`software`, `watchdog`, `wwdg`, `lowpower`), M14. */
  resetCounts: Record<string, number> = { software: 0, watchdog: 0, wwdg: 0, lowpower: 0 };
  readonly spi: Spi;
  readonly tim1: Tim;
  readonly tim2: Tim;
  readonly dma: Dma;
  readonly iwdg: Iwdg;
  readonly wwdg: Wwdg;
  readonly adc: Adc;
  /** GPIO ports A, C, D (pins are net drivers and readers, ZADANI.md §6.3, §8.1). */
  readonly gpio: Readonly<Record<PortName, Gpio>>;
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

  private readonly peripherals: ReadonlyArray<{ key: string; p: Stateful }>;
  private readonly imager = new StateImager(this);
  private readonly ctx: ChipContext;

  constructor(config: MachineConfig = {}, shared: { nets?: NetSet } = {}) {
    this.nets = shared.nets ?? new NetSet();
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

    const v = config.variations ?? {};
    this.vary = new ChipVariations({
      seed: this.config.seed,
      index: this.config.index,
      pllStartup: v.pllStartup === true,
      hseStartup: v.hseStartup === true,
      irqLatency: v.irqLatency === true,
      inputSync: v.inputSync === true,
      debugHost: v.debugHost === true,
      irqTolerance: this.timing.irqTolerance,
      inputSyncTolerance: this.timing.inputSyncTolerance,
      extiSyncTolerance: this.timing.extiSyncTolerance,
    });
    if (v.irqLatency === true) this.cpu.irqJitter = (cycle) => this.vary.irqExtraCycles(this.time.timeOf(cycle));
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
        this.exti?.onClockChange(); // looks planned with the old time base must be moved
        this.iwdg?.onClockChange();
        this.wwdg?.onClockChange();
        this.usart?.onClockChange();
        this.i2c?.onClockChange();
        this.spi?.onClockChange();
        this.pwr?.onClockChange();
        this.tim1?.onClockChange();
        this.tim2?.onClockChange();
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
      endSlice: () => {
        // only a run of the board (runUntilNs) has a scheduler that computes horizons; the instruction under way completes
        if (this.timeLimitNs === null) return;
        const c = this.cpu.cycles;
        if (c < this.cpu.runLimit) this.cpu.runLimit = c;
        this.cpu.stopAt = -1;
      },
      shortCircuit: (message) => {
        this.warnings.warn('A-016', message, config.chipId, this.cpu.pc);
        // strict mode: the instruction completes, then the chip halts with reason FAULT (ZADANI.md §6.3, §11)
        if (config.strict === true) this.cpu.halt(HaltReason.FAULT);
      },
    };

    this.pfic = new Pfic(this.ctx);
    this.systick = new SysTick(this.ctx, this.pfic);
    this.rcc = new Rcc(this.ctx, clock);
    this.optionBytes = new OptionBytes(config.optionBytes);
    this.flashRegs = new FlashRegs(this.ctx, this.optionBytes);
    const apb2 = () => this.rcc.apb2pcenr;
    this.gpio = { A: new Gpio(this.ctx, 'A', apb2), C: new Gpio(this.ctx, 'C', apb2), D: new Gpio(this.ctx, 'D', apb2) };
    this.afio = new Afio(this.ctx, apb2);
    this.exti = new Exti(this.ctx, this.pfic, this.afio, apb2);
    this.usart = new Usart(this.ctx, this.pfic, this.afio, this.gpio, apb2);
    this.i2c = new I2c(this.ctx, this.pfic, this.afio, this.gpio, () => this.rcc.apb1pcenr);
    this.spi = new Spi(this.ctx, this.pfic, this.afio, this.gpio, apb2);
    this.tim1 = new Tim(this.ctx, this.pfic, this.afio, this.gpio, () => (this.rcc.apb2pcenr & (1 << 11)) !== 0, TIM1_DEF);
    this.tim2 = new Tim(this.ctx, this.pfic, this.afio, this.gpio, () => (this.rcc.apb1pcenr & 1) !== 0, TIM2_DEF);
    this.tim1.peer = this.tim2;
    this.tim2.peer = this.tim1;
    this.dma = new Dma(this.ctx, this.pfic, () => (this.rcc.ahbpcenr & 1) !== 0);
    this.adc = new Adc(this.ctx, this.pfic, apb2, () => (this.rcc.cfgr0Value >>> 11) & 31);
    this.iwdg = new Iwdg(this.ctx);
    this.iwdg.onStart = () => this.rcc.forceLsi();
    this.rcc.pfic = this.pfic;
    this.pwr = new Pwr(this.ctx, this.pfic, this.exti, this.rcc, this.flashRegs, () => this.runningPeripherals());
    this.mco = new Mco(this.ctx, this.rcc, this.gpio.C);
    this.wwdg = new Wwdg(this.ctx, this.pfic, () => (this.rcc.apb1pcenr & (1 << 11)) !== 0);
    this.adc.dma = this.dma;
    this.usart.dma = this.dma;
    // requests of the peripherals to the DMA channels (TRM table 8-2; channels are 0-based here)
    this.dma.levels[3]!.push(() => this.usart.dmaTxLevel());
    this.dma.levels[4]!.push(() => this.usart.dmaRxLevel());
    this.i2c.dma = this.dma;
    this.dma.levels[5]!.push(() => this.i2c.dmaTxLevel());
    this.dma.levels[6]!.push(() => this.i2c.dmaRxLevel());
    this.spi.dma = this.dma;
    this.dma.levels[1]!.push(() => this.spi.dmaRxLevel());
    this.dma.levels[2]!.push(() => this.spi.dmaTxLevel());
    // timers: DMA requests of TIM1 (CC1 → 2, CC2 → 3, CC3 → 6, CC4 / COM / TRIG → 4, UP → 5) and TIM2 (CC3 → 1, UP → 2, CC1 → 5, CC2 / CC4 → 7)
    const t1 = [4, 1, 2, 5, 3, 3, 3]; // by `TimDma` source: UP, CC1, CC2, CC3, CC4, COM, TRIG → 0-based channel
    const t2 = [1, 4, 6, 0, 6, -1, -1];
    this.tim1.onDmaRequest = (src) => { const c = t1[src]!; if (c >= 0) this.dma.request(c); };
    this.tim2.onDmaRequest = (src) => { const c = t2[src]!; if (c >= 0) this.dma.request(c); };
    // timer events as triggers of the ADC
    this.tim1.onTrigger = (src, cycle) => this.adc.onTimerTrigger(0, src, cycle);
    this.tim2.onTrigger = (src, cycle) => this.adc.onTimerTrigger(1, src, cycle);
    // RCC_APB2PRSTR.TIM1RST (bit 11) and RCC_APB1PRSTR.TIM2RST (bit 0) hold the timers in reset (TRM 3.4.4, 3.4.5)
    this.rcc.resetListeners.push((a2, a1) => {
      if ((a2 & (1 << 11)) !== 0) this.tim1.reset();
      if ((a1 & 1) !== 0) this.tim2.reset();
      if ((a2 & (1 << 9)) !== 0) this.adc.reset();
      if ((a1 & (1 << 11)) !== 0) this.wwdg.reset();
      if ((a1 & (1 << 21)) !== 0) this.i2c.reset(); // I2C1RST (TRM 3.4.5)
      if ((a2 & (1 << 12)) !== 0) this.spi.reset(); // SPI1RST (TRM 3.4.4)
      if ((a1 & (1 << 28)) !== 0) this.pwr.reset(); // PWRRST (TRM 3.4.5)
    });
    this.debugmod = new DebugModule(this.ctx);
    this.debugmod.debuggerAttached = config.debuggerAttached ?? true;
    this.debugmod.hostDelayCycles = config.debugHostDelayCycles ?? DEFAULT_DEBUG_HOST_DELAY_CYCLES;
    this.debugmod.onOutput = (cycle, bytes) => this.onDebugOutput?.(this.time.timeOf(cycle), bytes);
    this.exten = new Exten();
    const idx = this.config.index;
    const uid = config.uid ?? ([draw(0, idx, Purpose.uid, 0), draw(0, idx, Purpose.uid, 1), draw(0, idx, Purpose.uid, 2)] as const);
    this.esig = new Esig(FLASH_SIZE / 1024, uid);

    for (const p of [this.pfic, this.systick, this.rcc, this.flashRegs, this.debugmod, this.exten, this.esig, this.afio, this.exti, this.usart, this.i2c, this.spi, this.optionBytes, new SystemFlash(this.ctx), this.pwr, this.tim1, this.tim2, this.dma, this.adc, this.iwdg, this.wwdg, this.gpio.A, this.gpio.C, this.gpio.D]) this.bus.addPeripheral(p);
    this.peripherals = [
      { key: 'pfic', p: this.pfic },
      { key: 'systick', p: this.systick },
      { key: 'rcc', p: this.rcc },
      { key: 'flash', p: this.flashRegs },
      { key: 'debugmod', p: this.debugmod },
      { key: 'exten', p: this.exten },
      { key: 'afio', p: this.afio },
      { key: 'exti', p: this.exti },
      { key: 'usart', p: this.usart },
      { key: 'i2c', p: this.i2c },
      { key: 'spi', p: this.spi },
      { key: 'optionbytes', p: this.optionBytes },
      { key: 'pwr', p: this.pwr },
      { key: 'mco', p: this.mco },
      { key: 'tim1', p: this.tim1 },
      { key: 'tim2', p: this.tim2 },
      { key: 'dma', p: this.dma },
      { key: 'adc', p: this.adc },
      { key: 'iwdg', p: this.iwdg },
      { key: 'wwdg', p: this.wwdg },
      { key: 'gpioA', p: this.gpio.A },
      { key: 'gpioC', p: this.gpio.C },
      { key: 'gpioD', p: this.gpio.D },
    ];

    this.flashRegs.onLatency = (latency) => this.timing.setFlashLatency(latency);
    this.sched.setHandler(EventKind.CHIP_RESET, (_c, _t, source) => this.resetChip(source === RESET_SOURCE.watchdog ? 'watchdog' : source === RESET_SOURCE.wwdg ? 'wwdg' : source === RESET_SOURCE.lowpower ? 'lowpower' : 'software'));
    this.cpu.interruptAck = (n) => {
      this.pfic.onInterruptTaken(n);
      if (n === Irq.SWI) this.systick.onSwiTaken();
    };
    this.cpu.mretHook = (n) => {
      const sleep = this.pfic.onMret(n);
      if (n >= 0) {
        this.exti.onInterruptReturn(n);
        this.usart.onInterruptReturn(n);
        this.i2c.onInterruptReturn(n);
        this.spi.onInterruptReturn(n);
        this.tim1.onInterruptReturn(n);
        this.tim2.onInterruptReturn(n);
        this.dma.onInterruptReturn(n);
        this.adc.onInterruptReturn(n);
        this.wwdg.onInterruptReturn(n);
      }
      return sleep;
    };
    for (const g of [this.gpio.A, this.gpio.C, this.gpio.D]) g.onPinChange = () => {
        this.exti.onLocalChange();
        this.usart.onLocalChange();
        this.i2c.onLocalChange();
        this.spi.onLocalChange();
        this.mco.refresh(); // PC4 may have become (or stopped being) the MCO pin
        this.tim1.onLocalChange();
        this.tim2.onLocalChange();
      };
    this.cpu.vtfLookup = (n) => this.pfic.vtfTarget(n);
    this.cpu.recomputeHook = () => this.pfic.recompute();

    // the time base starts at the reset HCLK
    this.time.setFrequency(0, this.rcc.hclkHz());
    this.warnings.clock = () => this.timeNs;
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
    this.elfFlashGeneration = this.bus.flashGeneration;
    this.flashCheck = null;
    return elf;
  }

  /** Write segments of a HEX / BIN image into the flash by physical address (no ELF: symbols and line information are not available). */
  loadImage(segments: readonly ImageSegment[]): void {
    for (const seg of segments) {
      const a = seg.addr;
      const off = a < FLASH_SIZE ? a : a - FLASH_BASE;
      if (off < 0 || off + seg.data.length > FLASH_SIZE) {
        this.warnings.warn('W-ELF', `image segment at 0x${a.toString(16)} (${seg.data.length} bytes) is not in flash: not loaded`, this.config.chipId);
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
      const off = a < FLASH_SIZE ? a : a - FLASH_BASE;
      if (off < 0 || off + seg.data.length > FLASH_SIZE) continue;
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
    const mode = this.config.ramInit ?? { mode: 'zero' };
    const ram = this.bus.ram8;
    if (mode.mode === 'zero') ram.fill(0);
    else if (mode.mode === 'fill') ram.fill(mode.byte & 0xff);
    else {
      const w = this.bus.ram32;
      for (let i = 0; i < RAM_SIZE / 4; i++) w[i] = draw(this.config.ramSeed ?? this.config.seed, this.config.index, Purpose.ram, 0x2000_0000 + i * 4);
    }
    this.bus.ramPages.markAll();
    this.bus.cache.clearRam();
    const regs = this.cpu.regs;
    regs.fill(0);
    for (let r = 1; r <= 15; r++) {
      if (mode.mode === 'fill') regs[r] = (mode.byte & 0xff) * 0x01010101;
      else if (mode.mode === 'random') regs[r] = draw(this.config.ramSeed ?? this.config.seed, this.config.index, Purpose.reg, r);
    }
    this.debugmod.powerOn();
    this.sched.reset();
    this.cpu.reset();
    this.pfic.reset();
    this.systick.reset();
    this.flashRegs.powerOn();
    this.exten.reset();
    this.afio.reset();
    this.exti.reset();
    this.rcc.powerOn();
    for (const g of [this.gpio.A, this.gpio.C, this.gpio.D]) g.reset();
    this.usart.reset(); // after the ports: the TX pin idles high
    this.i2c.reset(); // after the ports: the lines idle released
    this.spi.reset();
    this.tim1.reset();
    this.tim2.reset();
    this.dma.reset();
    this.adc.reset();
    this.iwdg.reset();
    if (this.flashRegs.iwdgHardware) this.iwdg.startHardware(); // IWDG_SW = 0 in the option bytes (M14)
    this.wwdg.reset();
    this.pwr.reset();
    this.mco.reset();
    this.afterReset('power');
  }

  /** Reset-time rules that depend on the option bytes loaded by the flash controller (M14). */
  private afterReset(source: string): void {
    if (this.flashRegs.bootSelected(source)) {
      // the boot loader is selected: it is not emulated, the chip waits in it like the real one waits for a programmer (A-045)
      this.warnings.warn('W-BOOT', 'the boot loader area is selected (option byte START_MODE, or FLASH_STATR.MODE before a software reset): the boot loader is not emulated, the chip waits in it', this.config.chipId, 0);
      this.cpu.sleepWfe = false;
      this.cpu.state = CpuState.SLEEP;
    }
  }

  /** Chip reset (SYSRESET, watchdog): SRAM, registers and the debug module data registers survive (A-027, A-020). */
  resetChip(source: 'software' | 'watchdog' | 'wwdg' | 'lowpower' = 'software'): void {
    this.resetCounts[source] = (this.resetCounts[source] ?? 0) + 1;
    this.sched.reset();
    this.cpu.reset();
    this.pfic.reset();
    this.systick.reset();
    this.flashRegs.reset();
    this.exten.reset();
    this.afio.reset();
    this.exti.reset();
    this.rcc.reset(source);
    for (const g of [this.gpio.A, this.gpio.C, this.gpio.D]) g.reset();
    this.usart.reset();
    this.i2c.reset();
    this.spi.reset();
    this.tim1.reset();
    this.tim2.reset();
    this.dma.reset();
    this.adc.reset();
    this.iwdg.reset();
    if (this.flashRegs.iwdgHardware) this.iwdg.startHardware();
    this.wwdg.reset();
    this.pwr.reset();
    this.mco.reset();
    this.debugmod.reset(); // keeps DMDATA0/1 (A-020), re-arms the host for data left in them
    this.afterReset(source);
  }

  /** Names of the peripherals that run now (for the standby warning: in hardware their clocks stop, in the model they go on, A-046). */
  private runningPeripherals(): string[] {
    const bit = (addr: number, mask: number): boolean => (this.bus.peek(addr, 4) & mask) !== 0;
    const out: string[] = [];
    if (bit(0x40012c00, 1)) out.push('TIM1');
    if (bit(0x40000000, 1)) out.push('TIM2');
    if (bit(0x4001380c, 1 << 13)) out.push('USART1');
    if (bit(0x40012408, 1)) out.push('ADC1');
    if (bit(0x40005400, 1)) out.push('I2C1');
    if (bit(0x40013000, 1 << 6)) out.push('SPI1');
    return out;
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
    this.exti.onRunStart();
    this.usart.onRunStart();
    this.i2c.onRunStart();
    this.spi.onRunStart();
    this.tim1.onRunStart();
    this.tim2.onRunStart();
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
      c = this.sched.nextCycleExcept(EventKind.EXTI_PLAN, EventKind.USART_RX_PLAN, EventKind.TIM1_PLAN, EventKind.TIM2_PLAN, EventKind.I2C1_PLAN, EventKind.SPI1_PLAN);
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
    this.exti.settle(toNs);
    this.usart.settle(toNs);
    this.i2c.settle(toNs);
    this.spi.settle(toNs);
    this.tim1.settle(toNs);
    this.tim2.settle(toNs);
  }

  /** Time of the look the chip still owes at a change of a watched net that is already recorded (Infinity: none). */
  unscannedNs(): number {
    return Math.min(this.exti.unscannedNs(), this.usart.unscannedNs(), this.i2c.unscannedNs(), this.spi.unscannedNs(), this.tim1.unscannedNs(), this.tim2.unscannedNs());
  }

  /**
   * Board time of the earliest event of the chip that can change something on its own: the events that only LOOK at the
   * histories of the input nets (EXTI_PLAN, USART_RX_PLAN) are left out, they can wake the chip only through an edge of another
   * driver, which is the horizon's business (§6.4 pravidlo 2). Infinity: none.
   */
  ownEventNs(): number {
    const c = this.sched.nextCycleExcept(EventKind.EXTI_PLAN, EventKind.USART_RX_PLAN, EventKind.TIM1_PLAN, EventKind.TIM2_PLAN, EventKind.I2C1_PLAN, EventKind.SPI1_PLAN);
    return c === Infinity ? Infinity : this.time.timeOf(c);
  }

  /** The nets this chip reacts to without a CPU read, with their semantic lookahead (§6.4 pravidlo 2). */
  sensitiveInputs(): readonly SensitiveInput[] {
    return [...this.exti.sensitiveInputs(), ...this.usart.sensitiveInputs(), ...this.i2c.sensitiveInputs(), ...this.spi.sensitiveInputs(), ...this.tim1.sensitiveInputs(), ...this.tim2.sensitiveInputs()];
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
  }

  /** Text typed into the console: delivered to the firmware at the host's next acknowledgement (ZADANI.md §8.1). */
  sendConsoleInput(bytes: ArrayLike<number>): void {
    this.debugmod.pushInput(bytes);
  }

  /**
   * Execute exactly one instruction (an interrupt entry plus the first instruction of its handler counts
   * as one step) and halt with `HaltReason.STEP`. A sleeping chip first idles until a wake-up condition
   * arises; if none comes within `maxIdleNs` of chip time it stops where it is with a warning (ZADANI.md §10.4).
   */
  step(maxIdleNs = 1_000_000): RunResult {
    const cpu = this.cpu;
    if (cpu.state === CpuState.HALTED) cpu.resume();
    const idleLimit = this.time.firstCycleAtOrAfter(this.timeNs + maxIdleNs);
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
        if (next >= idleLimit) {
          cpu.halt(HaltReason.STEP);
          this.warnings.warn('W-STEP-SLEEP', 'step: the sleeping chip did not wake up within the idle limit', this.config.chipId, cpu.pc);
          return { reason: 'halted', haltReason: HaltReason.STEP };
        }
        limit = next + 1;
      }
      const r = this.runUntil(limit);
      if (r.reason !== 'limit') return r; // breakpoint-free halt (ebreak), needSync, …
      if (cpu.stallStart > 0) {
        // the instruction is still waiting for its fetch: let it start (cycle `stallStart`) and run it
        const start = cpu.stallStart;
        const r2 = this.runUntil(start + 1);
        if (r2.reason !== 'limit') return r2;
        if (cpu.stallStart > 0) continue;
      } else if (wasAsleep && cpu.state === CpuState.SLEEP && cpu.pc === pc0) {
        continue; // idled without executing anything: look again
      } else if (cpu.irqEntries !== entries && cpu.pc === cpu.irqEntryPc) {
        // an interrupt entry used up the budget: the first instruction of the handler belongs to this step (A-033)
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
    for (const k of RESET_KINDS) this.resetCounts[k] = a.num(`resets_${k}`, this.resetCounts[k]!);
    for (const { key, p } of this.peripherals) a.part(key, p);
    this.warnings.visitCounts(a);
    if (a.loading) this.pfic.recompute();
  }

  /** Fingerprint of the layout of the state: a session file can be loaded only by a build with the same layout (§7.4). */
  stateLayout(): string {
    return fingerprint(schemaText(new StateWriter().schema(this)));
  }

  /** Snapshot of the chip that shares the unchanged pages with the previous ones of the board. */
  capture(ctx: SnapshotContext): ChipImage {
    return new ChipImage(this.bus.ramPages.capture(ctx.store), this.bus.flashPages.capture(ctx.store), this.imager.capture(ctx), this.warnings.shape());
  }

  /** Put the chip into the state of `image`; only the pages that differ are written, and only their decoded instructions are dropped (§5.6). */
  restore(ctx: SnapshotContext, image: ChipImage): void {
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
      cpu: this.cpu.saveState(),
      sched: this.sched.saveState(),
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
