// GPIO ports A, C, D (TRM chapter 7 "GPIO and Alternate function", tables 7-8…7-16; ZADANI.md §8.1).
//
// Every pin is a net driver and a reader (§6.3): CFGLR/OUTDR/BSHR/BCR decide what the pin drives, and its
// state is appended to the pin's own history with the key (board time of the writing instruction, chip index,
// order) (§6.2). INDR is read from the NET of the pin, also when the pin is an output (`examples/vector_free_table_irq`
// triggers EXTI with its own output). Reading INDR is interruptible (§5.4, §6.4 pravidlo 1): when another driver of
// one of the nets is behind, `syncCheck` asks the board to synchronize first and the instruction is repeated.
//
// TRM 7.3.1: CFGLR reset 0x44444444 (floating inputs); MODEy: 00 input, 01/10/11 output (speed only);
// input CNF: 00 analog, 01 floating, 10 pull (OUTDR picks pull-up / pull-down), 11 reserved;
// output CNF: 00 push-pull, 01 open-drain, 10 alternate push-pull, 11 alternate open-drain.
// OUTDR bits 7:0; BSHR: BS[7:0] sets, BR[23:16] clears, BS wins; BCR: BR[7:0] clears. INDR[7:0] read-only.
//
// CH32V003 as measured on two chips (M16, docs/GPIO.md, Q-033; in brackets the lines of firmware/probe_gpio_a, PA, and probe_gpio_b, PB):
//  - only the bits of the pins that the chip has exist in CFGLR and OUTDR (PA cfglr.a, outdr.a); LCKR does not exist, it reads 0 and locks nothing (PA lckr.hold, lock.*);
//  - a byte or halfword is written to all parts of the register (PA w.*); without the clock of the port writes are lost and a read gives again what the last read of the
//    port gave, the pins go on driving (PA clock.*); RCC_APB2PRSTR holds the registers at their reset values (PA rst.*);
//  - the outputs of several peripherals on one pin are ORed (PA af.*); an output that is off takes no part;
//  - the analog mode and PA12_RM cut the pin off from every digital input: INDR, EXTI and the timers see 0, with an edge when the pin was high (PA path.0, to-analog.*, pa12.*);
//  - PD7 is pulled up while it is the reset pin (PA pd7).
// CH32V00x (variant `v00x`): nothing of it has been measured, it keeps the former model: all bits, the lock sequence of the TRM (write 1 – write 0 – write 1 – read 0 – read 1),
// narrow writes change their part, the clock is not needed, the peripheral that wrote last drives the pin, the analog mode is seen by INDR only.
import { BusStatus } from '../bus/bus';
import type { Bus } from '../bus/bus';
import { Peripheral32 } from '../bus/peripheral';
import { PinDriver } from '../nets/drivers';
import { Drive } from '../nets/history';
import type { Net } from '../nets/netset';
import { NetFlag, joinedText } from '../nets/netset';
import type { ChipContext } from './context';
import type { HistoryState } from '../nets/history';
import type { StateArchive } from '../snapshot/state';
import type { PeriphDesc, PortName } from '../chips/chip';

/** Level of an alternate-function output that a peripheral owns but does not drive (high impedance, no warning; SPI MISO of a deselected slave). */
export const AF_HIGH_Z = 2;
/** The output is a clock with a driver of its own (the MCO): it shows on the pin while the others are 0 (PA af.pc4.*). */
export const AF_CLOCK = 3;
/** The peripherals with alternate-function outputs: each keeps its own level of every pin (the CH32V00x has one for all). */
export const AfSource = { OTHER: 0, TIM1: 1, TIM2: 2, USART: 3, I2C: 4, SPI: 5, MCO: 6 } as const;
const SOURCES = 7;

export type Ports = Readonly<Record<PortName, Gpio>>;

export const CFGLR_RESET = 0x4444_4444;

/** Pin configuration as shown by the UI. */
export type PinMode = 'input' | 'input-pull' | 'analog' | 'output' | 'output-od' | 'af' | 'af-od' | 'unavailable';

export class Gpio extends Peripheral32 {
  readonly name: string;
  readonly base: number;
  readonly size: number;
  readonly port: PortName;
  private cfglr = CFGLR_RESET;
  private outdr = 0;
  private lckBits = 0;
  private lockActive = false;
  private lockStep = 0;
  private lockSeq = 0;
  private lockReadPhase = 0;
  /** Output level requested by each alternate-function peripheral per pin, `8 * source + pin` (−1: none). */
  private readonly afLevel = new Int8Array(8 * SOURCES).fill(-1);
  /** Weak level (−1: none) of a peripheral whose output is disabled: it gives way to `afLevel`; TIM1 pins idle low (A-040). */
  private readonly afIdle = new Int8Array(8 * SOURCES).fill(-1);
  /** Level that an analog output (the operational amplifier) drives on the pin, −1: none. It needs no alternate function: an input pin carries it. */
  private readonly analogOut = new Int8Array(8).fill(-1);
  private readonly drivers: Array<PinDriver | null> = new Array<PinDriver | null>(8).fill(null);
  private readonly nets: Array<Net | null> = new Array<Net | null>(8).fill(null);
  /** CH32V003: the nets as the digital inputs see them, and the switches that cut them off (LOW: off). */
  private readonly inputs: Array<Net | null> = new Array<Net | null>(8).fill(null);
  private readonly gates: Array<PinDriver | null> = new Array<PinDriver | null>(8).fill(null);
  readonly v00x: boolean;
  /** Bits of the pins that exist: in OUTDR, in CFGLR. */
  private readonly outMask: number;
  private readonly cfgMask: number;
  /** Pins taken away from all functions by PA12_RM (TRM 7.3.2.1). */
  private taken = 0;
  /** What the last read of the port gave (a read without the clock gives it again, PA clock.read). */
  private lastRead = 0;
  /** The pin of this port that is NRST, −1: none; is the reset function on (option bytes, RST_MODE)? */
  private readonly nrst: number;
  nrstOn: (() => boolean) | null = null;
  /** Called after a pin of this port changed what it drives (EXTI watches the chip's own pins too, §6.4). */
  onPinChange: (() => void) | null = null;
  /** Called after the mode of a pin was written, also when the pin drives the same as before (the MCO waits for its pin to become an output). */
  onPinMode: (() => void) | null = null;
  /** Another output holds the pin of the MCO high from now on. */
  onClockHeld: (() => void) | null = null;

  constructor(
    private readonly ctx: ChipContext,
    private readonly def: PeriphDesc,
  ) {
    super();
    this.name = def.name;
    this.base = def.base;
    this.size = def.size;
    this.port = def.name.slice(-1) as PortName;
    this.v00x = def.variant === 'v00x';
    const pins = ctx.chip.ports.get(this.port) ?? [];
    this.outMask = this.v00x ? 0xff : pins.reduce((m, i) => m | (1 << i), 0);
    this.cfgMask = this.v00x ? ~0 : pins.reduce((m, i) => m | (0xf << (4 * i)), 0);
    const nrst = ctx.chip.signals['NRST'];
    this.nrst = !this.v00x && nrst !== undefined && nrst[0] === this.port ? nrst[1] : -1;
    this.cfglr = CFGLR_RESET & this.cfgMask;
    for (let i = 0; i < 8; i++) {
      if (!pins.includes(i)) continue;
      const pinName = `P${this.port}${i}`;
      const net = ctx.nets.pinNet(ctx.index, pinName);
      const progress = { keyTimeNs: () => ctx.progressNs(), seq: () => ctx.netSeq.value, changed: () => ctx.ownChange() };
      const drv = new PinDriver(`chip${ctx.index}.${pinName}`, ctx.index, progress);
      ctx.nets.attach(net, drv);
      this.drivers[i] = drv;
      this.nets[i] = this.inputs[i] = net;
      if (this.v00x) continue;
      const gate = new PinDriver(`chip${ctx.index}.${pinName}.in`, ctx.index, progress);
      this.gates[i] = gate;
      this.inputs[i] = ctx.nets.addInput(net, gate);
    }
  }

  // ------------------------------------------------------------ pin model

  /** Net of pin `i` (null when the pin does not exist on this package). */
  netOf(i: number): Net | null {
    return this.nets[i] ?? null;
  }

  /** The net of pin `i` as the digital inputs of the chip see it: 0 while the pin is cut off (analog mode, PA12_RM). Every digital receiver reads this one. */
  inputNet(i: number): Net {
    return this.inputs[i] ?? this.ctx.nets.pinNet(this.ctx.index, `P${this.port}${i}`);
  }

  driverOf(i: number): PinDriver | null {
    return this.drivers[i] ?? null;
  }

  private cnf(i: number): number {
    return (this.cfglr >>> (4 * i + 2)) & 3;
  }
  private mode(i: number): number {
    return (this.cfglr >>> (4 * i)) & 3;
  }

  /** Configuration of pin `i` for the UI. */
  pinMode(i: number): PinMode {
    if (!this.drivers[i]) return 'unavailable';
    const cnf = this.cnf(i);
    if (this.mode(i) === 0) return cnf === 0 ? 'analog' : cnf === 2 ? 'input-pull' : 'input';
    return cnf === 0 ? 'output' : cnf === 1 ? 'output-od' : cnf === 2 ? 'af' : 'af-od';
  }

  /** Is the Schmitt trigger of pin `i` off (TRM 7.2.9; PA12_RM: PA pa12.1)? */
  private cutOff(i: number): boolean {
    return ((this.taken >>> i) & 1) !== 0 || (this.mode(i) === 0 && this.cnf(i) === 0);
  }

  /** What the alternate-function peripherals put on pin `i`: 0, 1, `AF_HIGH_Z` (somebody owns the pin, nobody drives it), −1 (nobody). */
  private afOut(i: number): number {
    if (this.v00x) return this.afLevel[i]! >= 0 ? this.afLevel[i]! : this.afIdle[i]!;
    let level = -1;
    let idle = -1;
    let owned = false;
    let clock = false;
    for (let k = i; k < 8 * SOURCES; k += 8) {
      const l = this.afLevel[k]!;
      const w = this.afIdle[k]!;
      if (l === AF_CLOCK) clock = true;
      else if (l === AF_HIGH_Z) owned = true;
      else if (l >= 0) level = level === 1 ? 1 : l;
      else if (w === AF_HIGH_Z) owned = true;
      else if (w >= 0) idle = idle === 1 ? 1 : w;
    }
    if (level < 0) level = idle;
    if (clock) return level === 1 ? 1 : AF_HIGH_Z;
    return level >= 0 ? level : owned ? AF_HIGH_Z : -1;
  }

  /** Does another output keep pin `i` at 1, so that the clock of the MCO cannot show? */
  afHoldsHigh(i: number): boolean {
    return !this.v00x && this.afOut(i) === 1;
  }

  /** What pin `i` drives, from CFGLR / OUTDR (TRM 7.2.6–7.2.8). */
  private driveState(i: number): number {
    const s = ((this.taken >>> i) & 1) !== 0 ? Drive.Z : this.modeState(i);
    // the pull-up of NRST (datasheet table 3-19, RPU) holds the pin while nothing else does (PA pd7)
    return s === Drive.Z && i === this.nrst && this.nrstOn?.() === true ? Drive.WHIGH : s;
  }

  private modeState(i: number): number {
    const out = (this.outdr >>> i) & 1;
    const cnf = this.cnf(i);
    const analog = this.analogOut[i]!;
    // every input mode, also with a pull (measured: ADCPROBE opa.adc.*); an alternate function that drives nothing
    const af = cnf >= 2 ? this.afOut(i) : 0;
    if (analog >= 0 && (this.mode(i) === 0 || af < 0 || (af === AF_HIGH_Z && (!this.v00x || this.afLevel[i]! < 0)))) return analog === 1 ? Drive.HIGH : Drive.LOW;
    if (this.mode(i) === 0) {
      if (cnf === 2) return out ? Drive.WHIGH : Drive.WLOW; // pull-up / pull-down chosen by OUTDR
      return Drive.Z; // analog, floating, reserved
    }
    switch (cnf) {
      case 0: return out ? Drive.HIGH : Drive.LOW;
      case 1: return out ? Drive.Z : Drive.LOW;
      default: {
        // alternate function: the peripheral decides (M7/M11); without one nothing drives the pin (warning)
        const lv = af;
        if (lv === AF_HIGH_Z) return Drive.Z; // the peripheral owns the pin and drives nothing now (MISO of a slave that is not selected)
        if (lv < 0) {
          this.ctx.warn('W-GPIO-AF', `${this.name} pin ${i} is an alternate-function output, but no peripheral drives it (not emulated yet): the pin is left floating`);
          return Drive.Z;
        }
        if (cnf === 2) return lv ? Drive.HIGH : Drive.LOW;
        return lv ? Drive.Z : Drive.LOW;
      }
    }
  }

  /** Place of `source` in the levels of pin `i`. */
  private slot(i: number, source: number): number {
    return this.v00x ? i : 8 * source + i;
  }

  /** An alternate-function peripheral sets the level it outputs on pin `i` (−1: releases it; `AF_HIGH_Z`: drives nothing). Used from M7. */
  setAfLevel(i: number, level: -1 | 0 | 1 | typeof AF_HIGH_Z | typeof AF_CLOCK, timeNs?: number, source: number = AfSource.OTHER): void {
    this.afLevel[this.slot(i, source)] = level;
    this.commitAf(i, timeNs, source);
  }

  /**
   * A peripheral that owns pin `i` but does not drive its output now sets the level an alternate-function pin has then (−1: none). The alternate
   * function mux outputs this level (0 for TIM1, measured, A-040) unless a peripheral drives the pin (`setAfLevel`).
   */
  setAfIdle(i: number, level: -1 | 0 | 1 | typeof AF_HIGH_Z, timeNs?: number, source: number = AfSource.OTHER): void {
    this.afIdle[this.slot(i, source)] = level;
    this.commitAf(i, timeNs, source);
  }

  private commitAf(i: number, timeNs: number | undefined, source: number): void {
    // an output that rises silences the clock of the MCO on the same pin first (it has a driver of its own)
    if (source !== AfSource.MCO && this.afLevel[this.slot(i, AfSource.MCO)] === AF_CLOCK && this.afHoldsHigh(i)) this.onClockHeld?.();
    this.commit(1 << i, timeNs);
  }

  /** An analog output drives pin `i` with the level `level` from now on (−1: no more). */
  setAnalogOut(i: number, level: -1 | 0 | 1, timeNs?: number): void {
    if (this.analogOut[i] === level) return;
    this.analogOut[i] = level;
    this.commit(1 << i, timeNs);
  }

  /** Level the peripheral `source` currently requests on pin `i` (−1: none). */
  afLevelOf(i: number, source: number = AfSource.OTHER): number {
    return this.afLevel[this.slot(i, source)]!;
  }

  /** The idle level that `source` has set for pin `i` (−1: none). */
  afIdleOf(i: number, source: number = AfSource.OTHER): number {
    return this.afIdle[this.slot(i, source)]!;
  }

  /** PA12_RM takes the pins in `mask` away from all functions, or gives them back (TRM 7.3.2.1). */
  setTaken(mask: number): void {
    const changed = this.taken ^ mask;
    this.taken = mask;
    if (changed !== 0) this.commit(changed);
  }

  /** Recompute and record the driver state of the pins in `mask` at the key of the current access (§6.2). */
  private commit(mask: number, timeNs?: number): void {
    const ctx = this.ctx;
    // a peripheral that acts at its own event time (USART bits) passes it; CPU accesses use the time of the instruction
    const t = timeNs ?? ctx.keyTimeNs();
    const seq = ctx.netSeq.value++;
    let changed = 0;
    let cut = false;
    for (let i = 0; i < 8; i++) {
      if ((mask & (1 << i)) === 0) continue;
      if (this.drivers[i]?.set(t, seq, this.driveState(i)) === true) changed |= 1 << i;
      if (this.gates[i]?.set(t, seq, this.cutOff(i) ? Drive.LOW : Drive.Z) === true) cut = true;
    }
    if (changed === 0 && !cut) return;
    // judged when all pins of the access have changed: two of them may be on one net (a pin of the package shared by several GPIO)
    for (let i = 0; i < 8; i++) {
      if ((changed & (1 << i)) === 0) continue;
      this.checkShort(i, t, seq);
      ctx.erc?.driveChanged(this.port, i);
    }
    this.onPinChange?.();
  }

  /** Two strong drivers with different values on a net: short circuit (A-016); strict mode halts the chip (§6.3). */
  private checkShort(i: number, t: number, seq: number): void {
    const net = this.nets[i]!;
    if (net.drivers.length < 2) return;
    // the new change is visible to a read just behind it; drivers that are not valid yet cannot be judged now (the chip's own always can)
    if (net.external && !this.ownShort(net) && this.ctx.nets.firstInvalid(net, t, this.ctx.index, seq + 1) !== null) return;
    if (this.ownShort(net) || (this.ctx.nets.read(net, t, this.ctx.index, seq + 1) >> 1) & NetFlag.SHORT) this.ctx.shortCircuit(`short circuit on net "${net.name}": two strong drivers disagree (pin P${this.port}${i}); the net reads ${this.ctx.nets.shortLevel}${joinedText(net)}`);
  }

  /** Do two pins of this chip on `net` (bonded to one pin of the package, or joined by the board) drive different strong levels? */
  private ownShort(net: Net): boolean {
    let seen = 0;
    for (const d of net.drivers) if (d.source === this.ctx.index && d instanceof PinDriver) seen |= d.state === Drive.LOW ? 1 : d.state === Drive.HIGH ? 2 : 0;
    return seen === 3;
  }

  // ------------------------------------------------------- input data reg

  /** INDR as the firmware sees it at the current access (delayed by the input synchronizer, A-010); a transfer of the DMA has a time of its own, also inside an instruction. */
  private indr(report: boolean): number {
    const ctx = this.ctx;
    const cycles = ctx.busTimeNs !== null ? ctx.time.firstCycleAtOrAfter(ctx.busTimeNs) : ctx.cpu.cycles;
    const sync = ctx.cpu.getTimingModel().inputSyncCycles;
    const t = ctx.time.timeOf(cycles > sync ? cycles - sync : 0);
    const vary = ctx.vary.inputSyncActive;
    const nowNs = vary ? ctx.keyTimeNs() : 0;
    const seq = ctx.netSeq.value;
    let v = 0;
    let floating = '';
    let shorted = '';
    let joined = '';
    for (let i = 0; i < 8; i++) {
      const net = this.inputs[i];
      if (!net) continue;
      if (this.v00x && this.mode(i) === 0 && this.cnf(i) === 0) continue; // analog mode: the Schmitt trigger is off, INDR reads 0
      let tp = t;
      if (vary) {
        // variation mode: the synchronizer delay of the latest edge of this pin differs from the nominal one (§6.8, per edge)
        const tl = ctx.nets.lastChange(net, nowNs);
        if (tl >= 0) {
          const d = ctx.vary.indrSyncExtraCycles(tl, i);
          if (d !== 0) tp = ctx.time.timeOf(Math.max(0, cycles - sync - d));
        }
      }
      const code = ctx.nets.read(net, tp, ctx.index, seq);
      if (code & 1) v |= 1 << i;
      if (report) {
        const flags = code >> 1;
        if (flags & NetFlag.FLOATING) floating += ` ${i}`;
        if (flags & NetFlag.SHORT) {
          shorted += ` ${i}`;
          joined ||= joinedText(net);
        }
      }
    }
    if (floating) ctx.warn('A-015', `${this.name}->INDR: pin(s)${floating} are floating (nothing drives them); read as ${ctx.nets.floatingLevel}`);
    if (shorted) ctx.shortCircuit(`short circuit seen on ${this.name} pin(s)${shorted}${joined}`);
    return v;
  }

  /** Interruptible read (§5.4): INDR needs every other driver of the pins' nets to have reached this instruction. */
  syncCheck(offset: number, _width: number, _bus: Bus): boolean {
    return (offset & ~3) === 0x08 && this.behind();
  }

  /** Does anything but this chip drive a net of this port? */
  shared(): boolean {
    return this.nets.some((net) => net !== null && net.external);
  }

  /** Is another driver of a net of this port behind the current access? Sets the sync request of the bus; pure. */
  behind(): boolean {
    const ctx = this.ctx;
    const { bus } = ctx;
    const t = ctx.keyTimeNs();
    const seq = ctx.netSeq.value;
    for (let i = 0; i < 8; i++) {
      const net = this.nets[i];
      if (!net) continue;
      // L = 0 for INDR and direct sampling (§6.4): the value of the net is needed at the key of this access
      if (ctx.nets.firstInvalid(net, t, ctx.index, seq) !== null) {
        bus.syncNetId = net.id;
        bus.syncTimeNs = t;
        return true;
      }
    }
    return false;
  }

  // ---------------------------------------------------------- registers

  private checkClock(): void {
    if (this.ctx.clockOn(this.def)) return;
    this.ctx.warn('W-CLK', `${this.name} accessed while its clock is disabled (RCC_APB2PCENR)`);
    if (this.ctx.strict) this.ctx.bus.status = BusStatus.FAULT;
  }

  peek32(off: number): number {
    switch (off & ~3) {
      case 0x00: return this.cfglr | 0;
      case 0x08: return this.indr(false);
      case 0x0c: return this.outdr;
      case 0x18: return (this.lckBits | (this.lockActive ? 0x100 : 0)) >>> 0;
      default: return 0; // BSHR / BCR are write-only; the rest is reserved
    }
  }

  read32(off: number): number {
    this.checkClock();
    if (this.v00x) return this.readReg(off);
    if (this.ctx.clockOn(this.def)) this.lastRead = this.readReg(off);
    return this.lastRead;
  }

  private readReg(off: number): number {
    switch (off & ~3) {
      case 0x08: return this.indr(true);
      case 0x18: {
        // TRM: write 1 – write 0 – write 1 – read 0 – read 1: the first read after the sequence shows LCKK = 0
        if (this.lockStep === 3 && this.lockReadPhase === 0) {
          this.lockReadPhase = 1;
          return this.lckBits;
        }
        return (this.lckBits | (this.lockActive ? 0x100 : 0)) >>> 0;
      }
      default: return this.peek32(off);
    }
  }

  /** A byte or halfword is written to all parts of the register (PA w.*). */
  override write8(off: number, value: number): void {
    if (this.v00x) super.write8(off, value);
    else this.write32(off, Math.imul(value & 0xff, 0x01010101));
  }
  override write16(off: number, value: number): void {
    if (this.v00x) super.write16(off, value);
    else this.write32(off, Math.imul(value & 0xffff, 0x00010001));
  }

  write32(off: number, value: number): void {
    this.checkClock();
    if (!this.v00x && (!this.ctx.clockOn(this.def) || this.ctx.inReset(this.def))) return; // lost (PA clock.write, rst.*)
    const v = value >>> 0;
    switch (off & ~3) {
      case 0x00: {
        // locked pins keep their configuration until the next reset (TRM 7.3.1.6)
        let next = v & this.cfgMask;
        if (this.lockActive) {
          for (let i = 0; i < 8; i++) if (this.lckBits & (1 << i)) next = (next & ~(0xf << (4 * i))) | (this.cfglr & (0xf << (4 * i)));
        }
        const changed = this.changedNibbles(this.cfglr, next);
        this.cfglr = next | 0;
        if (!changed) break;
        this.commit(changed);
        this.onPinMode?.();
        const { erc } = this.ctx;
        if (erc !== null) for (let i = 0; i < 8; i++) if ((changed & (1 << i)) !== 0 && this.drivers[i]) erc.pinConfigured(this.port, i);
        break;
      }
      case 0x0c: {
        const before = this.outdr;
        this.outdr = v & this.outMask;
        const changed = before ^ this.outdr;
        // a pull-mode input also changes with OUTDR (pull-up / pull-down), so every pin that differs is recomputed
        if (changed) this.commit(changed);
        break;
      }
      case 0x10: {
        const set = v & 0xff;
        const reset = (v >>> 16) & 0xff;
        const before = this.outdr;
        this.outdr = ((this.outdr & ~reset) | set) & this.outMask; // BS wins over BR (TRM 7.3.1.4)
        const changed = before ^ this.outdr;
        if (changed) this.commit(changed);
        break;
      }
      case 0x14: {
        const before = this.outdr;
        this.outdr = this.outdr & ~(v & 0xff);
        const changed = before ^ this.outdr;
        if (changed) this.commit(changed);
        break;
      }
      case 0x18:
        if (this.v00x) this.writeLckr(v);
        else this.ctx.warn('W-GPIO-LCKR', `${this.name}->LCKR does nothing on the CH32V003: the register reads 0 and the configuration of the pins is not locked (measured, Q-033)`);
        break;
      default:
        break; // INDR is read-only; the rest is reserved
    }
  }

  private changedNibbles(a: number, b: number): number {
    let m = 0;
    for (let i = 0; i < 8; i++) if (((a ^ b) >>> (4 * i)) & 0xf) m |= 1 << i;
    return m;
  }

  /** Lock key sequence (TRM 7.3.1.6): any error aborts it; while it runs LCK[7:0] must not change. */
  private writeLckr(v: number): void {
    const lckk = (v >>> 8) & 1;
    const mask = v & 0xff;
    if (this.lockActive) return; // locked until the next reset
    switch (this.lockStep) {
      case 0:
        if (lckk === 1) {
          this.lockStep = 1;
          this.lockSeq = mask;
          this.lckBits = mask;
        } else this.lckBits = mask;
        break;
      case 1:
        if (lckk === 0 && mask === this.lockSeq) this.lockStep = 2;
        else this.abortLock(mask);
        break;
      case 2:
        if (lckk === 1 && mask === this.lockSeq) {
          this.lockStep = 3;
          this.lockActive = true;
          this.lockReadPhase = 0;
        } else this.abortLock(mask);
        break;
      default:
        break;
    }
  }

  private abortLock(mask: number): void {
    this.lockStep = 0;
    if (!this.lockActive) this.lckBits = mask;
  }

  // ------------------------------------------------------ reset / state

  /** Reset values: floating inputs, OUTDR 0, no lock; every pin stops driving (at the key of the reset). */
  reset(): void {
    this.lastRead = 0;
    this.taken = 0;
    this.afLevel.fill(-1);
    this.afIdle.fill(-1);
    this.analogOut.fill(-1);
    this.resetRegs();
  }

  /** The reset of the port by RCC_APB2PRSTR: the registers only, what the peripherals put on the pins stays (PA rst.*). */
  resetByRcc(): void {
    this.resetRegs();
    this.onPinMode?.();
  }

  private resetRegs(): void {
    this.cfglr = CFGLR_RESET & this.cfgMask;
    this.outdr = 0;
    this.lckBits = 0;
    this.lockActive = false;
    this.lockStep = 0;
    this.lockSeq = 0;
    this.lockReadPhase = 0;
    this.commit(0xff);
  }

  /** The chip has been powered on at the start of the board: what the pins do from there on (the pull-up of NRST) is how their histories begin, not a change. */
  beginHistories(): void {
    for (const d of this.drivers) {
      if (d === null || d.history.length === 0) continue;
      const { state } = d;
      d.history.clear();
      d.history.setBase(state);
    }
  }

  /** Bits of OUTDR / pin level requested, for the UI. */
  get outputData(): number {
    return this.outdr;
  }

  /** Histories of the pin drivers (readable snapshots of a lone chip; the snapshots of a board truncate them instead, §7.2). */
  saveHistories(): Array<HistoryState | null> {
    return [...this.drivers, ...this.gates].map((d) => (d ? d.saveState() : null));
  }
  loadHistories(h: ReadonlyArray<HistoryState | null>): void {
    h.forEach((x, i) => {
      if (x) (i < 8 ? this.drivers[i] : this.gates[i - 8])?.loadState(x);
    });
  }

  visitState(a: StateArchive): void {
    // (the histories of the pins are not part of it: a snapshot of a board truncates them, §7.2; `Machine.saveState` adds them)
    this.cfglr = a.num('cfglr', this.cfglr);
    this.outdr = a.num('outdr', this.outdr);
    this.lckBits = a.num('lckBits', this.lckBits);
    this.lockSeq = a.num('lockSeq', this.lockSeq);
    this.lockActive = a.bool('lockActive', this.lockActive);
    this.lockStep = a.u8('lockStep', this.lockStep);
    this.lockReadPhase = a.u8('lockReadPhase', this.lockReadPhase);
    a.i8s('afLevel', this.afLevel);
    a.i8s('afIdle', this.afIdle);
    a.i8s('analogOut', this.analogOut);
    this.taken = a.u8('taken', this.taken);
    this.lastRead = a.num('lastRead', this.lastRead);
  }
}
