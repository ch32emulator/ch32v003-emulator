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
// OUTDR bits 7:0; BSHR: BS[7:0] sets, BR[23:16] clears, BS wins; BCR: BR[7:0] clears; LCKR: lock sequence
// write 1 – write 0 – write 1 – read 0 – read 1. INDR[7:0] read-only.
import { BusStatus } from '../bus/bus';
import type { Bus } from '../bus/bus';
import { Peripheral32 } from '../bus/peripheral';
import { PinDriver } from '../nets/drivers';
import { Drive } from '../nets/history';
import type { Net } from '../nets/netset';
import { NetFlag } from '../nets/netset';
import type { ChipContext } from './context';
import type { HistoryState } from '../nets/history';
import type { StateArchive } from '../snapshot/state';
import type { PeriphDesc, PortName } from '../chips/chip';

/** Level of an alternate-function output that a peripheral owns but does not drive (high impedance, no warning; SPI MISO of a deselected slave). */
export const AF_HIGH_Z = 2;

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
  /** Output level requested by an alternate-function peripheral per pin (−1: none, set by M7/M11 peripherals). */
  private readonly afLevel = new Int8Array(8).fill(-1);
  /** Weak level (−1: none) of a peripheral whose output is disabled: it gives way to `afLevel`; TIM1 pins idle low (A-040). */
  private readonly afIdle = new Int8Array(8).fill(-1);
  /** Level that an analog output (the operational amplifier) drives on the pin, −1: none. It needs no alternate function: an input pin carries it. */
  private readonly analogOut = new Int8Array(8).fill(-1);
  private readonly drivers: Array<PinDriver | null> = new Array<PinDriver | null>(8).fill(null);
  private readonly nets: Array<Net | null> = new Array<Net | null>(8).fill(null);
  /** Called after a pin of this port changed what it drives (EXTI watches the chip's own pins too, §6.4). */
  onPinChange: (() => void) | null = null;
  /** Called after the mode of a pin was written, also when the pin drives the same as before (the MCO waits for its pin to become an output). */
  onPinMode: (() => void) | null = null;

  constructor(
    private readonly ctx: ChipContext,
    private readonly def: PeriphDesc,
  ) {
    super();
    this.name = def.name;
    this.base = def.base;
    this.size = def.size;
    this.port = def.name.slice(-1) as PortName;
    const pins = ctx.chip.ports.get(this.port) ?? [];
    for (let i = 0; i < 8; i++) {
      if (!pins.includes(i)) continue;
      const pinName = `P${this.port}${i}`;
      const net = ctx.nets.pinNet(ctx.index, pinName);
      const drv = new PinDriver(`chip${ctx.index}.${pinName}`, ctx.index, { keyTimeNs: () => ctx.progressNs(), seq: () => ctx.netSeq.value });
      ctx.nets.attach(net, drv);
      this.drivers[i] = drv;
      this.nets[i] = net;
    }
  }

  // ------------------------------------------------------------ pin model

  /** Net of pin `i` (null when the pin does not exist on this package). */
  netOf(i: number): Net | null {
    return this.nets[i] ?? null;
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

  /** What pin `i` drives, from CFGLR / OUTDR (TRM 7.2.6–7.2.8). */
  private driveState(i: number): number {
    const out = (this.outdr >>> i) & 1;
    const cnf = this.cnf(i);
    const analog = this.analogOut[i]!;
    // every input mode, also with a pull (measured: ADCPROBE opa.adc.*); an alternate function that drives nothing
    if (analog >= 0 && (this.mode(i) === 0 || (cnf >= 2 && this.afLevel[i]! < 0 && (this.afIdle[i]! < 0 || this.afIdle[i] === AF_HIGH_Z)))) return analog === 1 ? Drive.HIGH : Drive.LOW;
    if (this.mode(i) === 0) {
      if (cnf === 2) return out ? Drive.WHIGH : Drive.WLOW; // pull-up / pull-down chosen by OUTDR
      return Drive.Z; // analog, floating, reserved
    }
    switch (cnf) {
      case 0: return out ? Drive.HIGH : Drive.LOW;
      case 1: return out ? Drive.Z : Drive.LOW;
      default: {
        // alternate function: the peripheral decides (M7/M11); without one nothing drives the pin (warning)
        const lv = this.afLevel[i]! >= 0 ? this.afLevel[i]! : this.afIdle[i]!;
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

  /** An alternate-function peripheral sets the level it outputs on pin `i` (−1: releases it; `AF_HIGH_Z`: drives nothing). Used from M7. */
  setAfLevel(i: number, level: -1 | 0 | 1 | typeof AF_HIGH_Z, timeNs?: number): void {
    this.afLevel[i] = level;
    this.commit(1 << i, timeNs);
  }

  /**
   * A peripheral that owns pin `i` but does not drive its output now sets the level an alternate-function pin has then (−1: none). The alternate
   * function mux outputs this level (0 for TIM1, measured, A-040) unless another peripheral drives the pin (`setAfLevel`).
   */
  setAfIdle(i: number, level: -1 | 0 | 1 | typeof AF_HIGH_Z, timeNs?: number): void {
    this.afIdle[i] = level;
    this.commit(1 << i, timeNs);
  }

  /** An analog output drives pin `i` with the level `level` from now on (−1: no more). */
  setAnalogOut(i: number, level: -1 | 0 | 1, timeNs?: number): void {
    if (this.analogOut[i] === level) return;
    this.analogOut[i] = level;
    this.commit(1 << i, timeNs);
  }

  /** Level an alternate-function peripheral currently requests on pin `i` (−1: none). */
  afLevelOf(i: number): number {
    return this.afLevel[i]!;
  }

  /** The idle level set for pin `i` (−1: none). */
  afIdleOf(i: number): number {
    return this.afIdle[i]!;
  }

  /** Recompute and record the driver state of the pins in `mask` at the key of the current access (§6.2). */
  private commit(mask: number, timeNs?: number): void {
    const ctx = this.ctx;
    // a peripheral that acts at its own event time (USART bits) passes it; CPU accesses use the time of the instruction
    const t = timeNs ?? ctx.keyTimeNs();
    const seq = ctx.netSeq.value++;
    let changed = 0;
    for (let i = 0; i < 8; i++) {
      if ((mask & (1 << i)) !== 0 && this.drivers[i]?.set(t, seq, this.driveState(i)) === true) changed |= 1 << i;
    }
    if (changed === 0) return;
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
    if (this.ownShort(net) || (this.ctx.nets.read(net, t, this.ctx.index, seq + 1) >> 1) & NetFlag.SHORT) this.ctx.shortCircuit(`short circuit on net "${net.name}": two strong drivers disagree (pin P${this.port}${i}); the net reads ${this.ctx.nets.shortLevel}`);
  }

  /** Do two pins of this chip on `net` (bonded to one pin of the package, or joined by the board) drive different strong levels? */
  private ownShort(net: Net): boolean {
    let seen = 0;
    for (const d of net.drivers) if (d.source === this.ctx.index && d instanceof PinDriver) seen |= d.state === Drive.LOW ? 1 : d.state === Drive.HIGH ? 2 : 0;
    return seen === 3;
  }

  // ------------------------------------------------------- input data reg

  /** INDR as the firmware sees it at the current access (delayed by the input synchronizer, A-010). */
  private indr(report: boolean): number {
    const ctx = this.ctx;
    const cycles = ctx.cpu.cycles;
    const sync = ctx.cpu.getTimingModel().inputSyncCycles;
    const t = ctx.time.timeOf(cycles > sync ? cycles - sync : 0);
    const vary = ctx.vary.inputSyncActive;
    const nowNs = vary ? ctx.keyTimeNs() : 0;
    const seq = ctx.netSeq.value;
    let v = 0;
    let floating = '';
    let shorted = '';
    for (let i = 0; i < 8; i++) {
      const net = this.nets[i];
      if (!net) continue;
      if (this.mode(i) === 0 && this.cnf(i) === 0) continue; // analog mode: the Schmitt trigger is off, INDR reads 0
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
        if (flags & NetFlag.SHORT) shorted += ` ${i}`;
      }
    }
    if (floating) ctx.warn('A-015', `${this.name}->INDR: pin(s)${floating} are floating (nothing drives them); read as ${ctx.nets.floatingLevel}`);
    if (shorted) ctx.shortCircuit(`short circuit seen on ${this.name} pin(s)${shorted}`);
    return v;
  }

  /** Interruptible read (§5.4): INDR needs every other driver of the pins' nets to have reached this instruction. */
  syncCheck(offset: number, _width: number, bus: Bus): boolean {
    if ((offset & ~3) !== 0x08) return false;
    const ctx = this.ctx;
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

  write32(off: number, value: number): void {
    this.checkClock();
    const v = value >>> 0;
    switch (off & ~3) {
      case 0x00: {
        // locked pins keep their configuration until the next reset (TRM 7.3.1.6)
        let next = v;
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
        this.outdr = v & 0xff;
        const changed = before ^ this.outdr;
        // a pull-mode input also changes with OUTDR (pull-up / pull-down), so every pin that differs is recomputed
        if (changed) this.commit(changed);
        break;
      }
      case 0x10: {
        const set = v & 0xff;
        const reset = (v >>> 16) & 0xff;
        const before = this.outdr;
        this.outdr = ((this.outdr & ~reset) | set) & 0xff; // BS wins over BR (TRM 7.3.1.4)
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
        this.writeLckr(v);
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
    this.cfglr = CFGLR_RESET;
    this.outdr = 0;
    this.lckBits = 0;
    this.lockActive = false;
    this.lockStep = 0;
    this.lockSeq = 0;
    this.lockReadPhase = 0;
    this.afLevel.fill(-1);
    this.afIdle.fill(-1);
    this.analogOut.fill(-1);
    this.commit(0xff);
  }

  /** Bits of OUTDR / pin level requested, for the UI. */
  get outputData(): number {
    return this.outdr;
  }

  /** Histories of the pin drivers (readable snapshots of a lone chip; the snapshots of a board truncate them instead, §7.2). */
  saveHistories(): Array<HistoryState | null> {
    return this.drivers.map((d) => (d ? d.saveState() : null));
  }
  loadHistories(h: ReadonlyArray<HistoryState | null>): void {
    h.forEach((x, i) => {
      if (x && this.drivers[i]) this.drivers[i]!.loadState(x);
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
  }
}
