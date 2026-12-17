// Operational amplifier and comparators as IDEAL elements (ZADANI.md §8.8, M22, A-057): OPA of the CH32V005 / V006 / V007 (RM CH32V00x chapter 17, registers at 0x40024000), CMP1 (CH32V007) and CMP2 (the comparator behind
// the OPA), and the OPA of the CH32V003 (EXTEN_CTR bits 16 … 18, TRM chapter 17; examples/adc_dma_opamp).
//
// The elements live in the analog domain of the board: the voltage of a net comes from an analog source on it or from its logic level (`NetSet.analogVolts`). The output of the OPA is a voltage that the ADC reads (the channel of the
// output pin and, on the CH32V00x, channel 9 = the internal output); the comparators drive their output pin through the GPIO (`setAfLevel`). Inputs change at batch boundaries (§6.6), so the elements are looked at at the start of every run of the
// chip (`refresh`) and at every write of their registers.
//
// OPA (CH32V00x, OPA_CTLR1): positive input PSEL1 [5:4] = PA2 / PD7 / PD3 / PD1; negative input NSEL1 [10:8] = 000 PA1, 001 PD0, 011…110 PGA with the gain 4 / 8 / 16 / 32 (FB_EN1 = 1; the negative input is the internal ground, with
// PGADIF = 1 it is PA4; the gain 32 does not exist with PGADIF), 010 and 111 off; output MODE1 [2:1] = 00 PD4, 01 PA5, 1x internal only. The result:
//   PGA:                 out = clamp(VB + G · (V+ − V−), 0, VDD), V− = 0 (PA4 with PGADIF), VB = 0, with VBEN = 1 VDD / 2 (VBSEL = 0) or VDD / 4 (VBSEL = 1);
//   external feedback:   a follower (the output pin and the negative pin are one net) gives V+; otherwise the amplifier is open loop: VDD for V+ > V−, else 0 (no offset, no delay).
// The RM formulas of the bias and gain with VREF (tables 17-1, 17-2), the front-end polling (POLL_*), the resets (RST_EN*) and the interrupts of the OPA are not emulated.
// CMP2 (OPA_CTLR2.CMP_EN2): the OPA output against VBCMP = VDD · (30 − k) / 33 + V+ · (3 + k) / 33, k = VBCMPSEL (RM table 17-3, 11 = off); its output is the brake source of TIM1 (not connected, A-057).
// CMP1 (OPA_CTLR2.CMP_EN1, PSEL1 [6:5] = PC5 / PB3 / PD2, NSEL1 [4:3] = PC2 / PD5 / PA6, MODE1 [2:1] = 00 pin PC0 / 01 TIM1_CH4 / 10 TIM2_CH4): V+ > V− (HYEN1: ±24 mV); the output on PC0 is driven; the inputs of the timers are not connected.
import { Peripheral32 } from '../bus/peripheral';
import type { ChipContext } from './context';
import type { PeriphDesc } from '../chips/chip';
import type { StateArchive } from '../snapshot/state';
import type { Net } from '../nets/netset';
import type { Exten } from './exten';
import { PinSlot } from './pinwatch';
import type { PinWatch } from './pinwatch';

/** What the ADC needs to know about an operational amplifier: whether it is on, which pin carries its output and the output voltage. */
export interface OpaSource {
  readonly opaEnabled: boolean;
  /** The pin that carries the output (`[port, pin]`) or null (internal only). */
  outputPin(): readonly [string, number] | null;
  /** Output voltage at board time `t`. */
  outputVolts(t: number): number;
  /** Every pin the output voltage may depend on. */
  readonly inputPins: ReadonlyArray<readonly [string, number]>;
}

/** The nets that a conversion of the ADC on the pin `pin` (null: an internal channel) reads: its own and, behind the output of the OPA, those of the amplifier. */
export function convertedNets(ctx: ChipContext, pin: readonly [string, number] | null, opa: OpaSource | null): Net[] {
  const pins = pin === null ? [] : [pin];
  const out = opa?.outputPin() ?? null;
  if (opa !== null && (pin === null || (out !== null && out[0] === pin[0] && out[1] === pin[1]))) pins.push(...opa.inputPins);
  return pins.map(([port, k]) => ctx.nets.assignedNet(ctx.index, `P${port}${k}`)).filter((n) => n !== undefined);
}

const KEY1 = 0x45670123;
const KEY2 = 0xcdef89ab;
const OPA_LOCK = 1 << 31;
const CMP_LOCK = 1 << 31;
const CTLR1_RESET = 0x800c0736;
const CTLR2_RESET = 0x80000078;
const CTLR1_WRITABLE = (1 << 20) | (3 << 18) | (1 << 17) | (1 << 16) | (1 << 12) | (1 << 11) | (7 << 8) | (3 << 4) | (3 << 1) | 1;
const CTLR2_WRITABLE = (3 << 26) | (1 << 25) | (1 << 24) | (1 << 16) | (1 << 8) | (1 << 7) | (3 << 5) | (3 << 3) | (3 << 1) | 1;
const CFGR1_WRITABLE = 0x0fff_ffff & ~((1 << 24) | (1 << 14) | (1 << 13) | (1 << 12)); // stored; POLL_SWSTRT is write only, the flags do not set
const HYSTERESIS = 0.024;
const OPA_P: ReadonlyArray<readonly [string, number]> = [['A', 2], ['D', 7], ['D', 3], ['D', 1]];
const CMP_P: ReadonlyArray<readonly [string, number]> = [['C', 5], ['B', 3], ['D', 2]];
const CMP_N: ReadonlyArray<readonly [string, number]> = [['C', 2], ['D', 5], ['A', 6]];

export class Opa extends Peripheral32 implements OpaSource {
  readonly name: string;
  readonly base: number;
  readonly size: number;

  private cfgr1 = 0;
  private ctlr1 = CTLR1_RESET;
  private cfgr2 = 0;
  private ctlr2 = CTLR2_RESET;
  private opaKey = 0;
  private cmpKey = 0;
  private pollKey = 0;
  /** CMP1 output as last driven (−1: not driven), for the hysteresis. */
  private cmp1 = -1;

  constructor(
    private readonly ctx: ChipContext,
    def: PeriphDesc,
    /** The ADC reads the output of the OPA through this unit. */
    private readonly hasCmp1: boolean,
  ) {
    super();
    this.name = def.name;
    this.base = def.base;
    this.size = def.size;
  }

  // ------------------------------------------------------------------ analog

  private volts(port: string, pin: number, t: number): number {
    const net = this.ctx.nets.pinNet(this.ctx.index, `P${port}${pin}`);
    return this.ctx.nets.analogVolts(net, t, this.ctx.vdd, this.ctx.index, this.ctx.netSeq.value);
  }

  readonly inputPins = [...OPA_P, ['A', 1], ['D', 0], ['A', 4]] as const;

  private clamp(v: number): number {
    return v < 0 ? 0 : v > this.ctx.vdd ? this.ctx.vdd : v;
  }

  get opaEnabled(): boolean {
    return (this.ctlr1 & 1) !== 0;
  }

  /** The pin that carries the output of the OPA (`[port, pin]`) or null when the output is internal only. */
  outputPin(): readonly [string, number] | null {
    const mode = (this.ctlr1 >>> 1) & 3;
    return mode === 0 ? ['D', 4] : mode === 1 ? ['A', 5] : null;
  }

  /** Output voltage of the OPA at board time `t` (0 V when it is off). */
  outputVolts(t: number): number {
    if (!this.opaEnabled) return 0;
    const [pp, pn] = OPA_P[(this.ctlr1 >>> 4) & 3]!;
    const vp = this.volts(pp, pn, t);
    const nsel = (this.ctlr1 >>> 8) & 7;
    const vdd = this.ctx.vdd;
    if (nsel >= 3 && nsel <= 6) {
      const gain = [4, 8, 16, 32][nsel - 3]!;
      const diff = (this.ctlr1 & (1 << 12)) !== 0;
      const vn = diff ? this.volts('A', 4, t) : 0;
      const vb = (this.ctlr1 & (1 << 16)) === 0 ? 0 : (this.ctlr1 & (1 << 17)) !== 0 ? vdd / 4 : vdd / 2;
      return this.clamp(vb + gain * (vp - vn));
    }
    if (nsel > 1) return 0; // 010, 111: off
    const [np, nn] = nsel === 0 ? (['A', 1] as const) : (['D', 0] as const);
    const out = this.outputPin();
    if (out !== null && this.ctx.nets.pinNet(this.ctx.index, `P${out[0]}${out[1]}`) === this.ctx.nets.pinNet(this.ctx.index, `P${np}${nn}`)) return this.clamp(vp); // a follower
    return this.volts(np, nn, t) < vp ? vdd : 0;
  }

  /** CMP2: the OPA output against VBCMP (RM table 17-3); null when the comparator is off. */
  cmp2(t: number): boolean | null {
    const k = (this.ctlr1 >>> 18) & 3;
    if ((this.ctlr2 & (1 << 16)) === 0 || !this.opaEnabled || k === 3) return null;
    const [pp, pn] = OPA_P[(this.ctlr1 >>> 4) & 3]!;
    const vbcmp = (this.ctx.vdd * (30 - k)) / 33 + (this.volts(pp, pn, t) * (3 + k)) / 33;
    return this.outputVolts(t) > vbcmp;
  }

  /**
   * The comparators are looked at: CMP1 drives its output pin (PC0, MODE1 = 00) at board time `t`. Called at the start of every run of the chip and at a write
   * of the registers; the hysteresis keeps the previous output between V− − 24 mV and V− + 24 mV.
   */
  refresh(t: number): void {
    if (!this.hasCmp1) return;
    const port = this.ctx.ports['C'];
    if (port === undefined) return;
    const on = (this.ctlr2 & 1) !== 0 && ((this.ctlr2 >>> 1) & 3) === 0;
    if (!on) {
      if (this.cmp1 !== -1) port.setAfLevel(0, -1, t);
      this.cmp1 = -1;
      return;
    }
    const [pp, pn] = CMP_P[Math.min(2, (this.ctlr2 >>> 5) & 3)]!;
    const [np, nn] = CMP_N[Math.min(2, (this.ctlr2 >>> 3) & 3)]!;
    const vp = this.volts(pp, pn, t);
    const vn = this.volts(np, nn, t);
    const h = (this.ctlr2 & (1 << 7)) !== 0 ? HYSTERESIS : 0;
    const level = this.cmp1 === 1 ? (vp > vn - h ? 1 : 0) : this.cmp1 === 0 ? (vp > vn + h ? 1 : 0) : vp > vn ? 1 : 0;
    if (level !== this.cmp1) port.setAfLevel(0, level as 0 | 1, t);
    this.cmp1 = level;
  }

  // ------------------------------------------------------------------ bus

  peek32(off: number): number {
    switch (off & ~3) {
      case 0x00: return this.cfgr1 >>> 0;
      case 0x04: return this.ctlr1 >>> 0;
      case 0x08: return this.cfgr2 >>> 0;
      case 0x0c: return this.ctlr2 >>> 0;
      default: return 0;
    }
  }

  read32(off: number): number {
    return this.peek32(off);
  }

  write32(off: number, value: number): void {
    const v = value >>> 0;
    const t = this.ctx.keyTimeNs();
    switch (off & ~3) {
      case 0x00: this.cfgr1 = v & CFGR1_WRITABLE; break;
      case 0x04:
        // locked: nothing is accepted (the lock itself is set by writing 1 and cleared by the key sequence)
        if ((this.ctlr1 & OPA_LOCK) === 0) this.ctlr1 = ((this.ctlr1 & ~(CTLR1_WRITABLE | OPA_LOCK)) | (v & CTLR1_WRITABLE) | (v & OPA_LOCK)) >>> 0;
        break;
      case 0x08: this.cfgr2 = v & 0x7fff_f33d & ~((1 << 15) | (7 << 12)); break;
      case 0x0c:
        if ((this.ctlr2 & CMP_LOCK) === 0) this.ctlr2 = ((this.ctlr2 & ~(CTLR2_WRITABLE | CMP_LOCK)) | (v & CTLR2_WRITABLE) | (v & CMP_LOCK)) >>> 0;
        break;
      case 0x10: this.key(v, 'opaKey', () => (this.ctlr1 = (this.ctlr1 & ~OPA_LOCK) >>> 0)); break;
      case 0x14: this.key(v, 'cmpKey', () => (this.ctlr2 = (this.ctlr2 & ~CMP_LOCK) >>> 0)); break;
      case 0x18: this.key(v, 'pollKey', () => undefined); break;
      default: break;
    }
    if ((off & ~3) === 0x04 || (off & ~3) === 0x0c) this.refresh(t);
  }

  /** The key sequence KEY1, KEY2 of a lock register. */
  private key(v: number, which: 'opaKey' | 'cmpKey' | 'pollKey', unlock: () => void): void {
    if (this[which] === 1 && v === KEY2) {
      this[which] = 0;
      unlock();
    } else this[which] = v === KEY1 ? 1 : 0;
  }

  reset(): void {
    this.cfgr1 = 0;
    this.ctlr1 = CTLR1_RESET;
    this.cfgr2 = 0;
    this.ctlr2 = CTLR2_RESET;
    this.opaKey = this.cmpKey = this.pollKey = 0;
    this.cmp1 = -1;
  }

  visitState(a: StateArchive): void {
    this.cfgr1 = a.num('cfgr1', this.cfgr1);
    this.ctlr1 = a.num('ctlr1', this.ctlr1);
    this.cfgr2 = a.num('cfgr2', this.cfgr2);
    this.ctlr2 = a.num('ctlr2', this.ctlr2);
    this.opaKey = a.num('opaKey', this.opaKey);
    this.cmpKey = a.num('cmpKey', this.cmpKey);
    this.pollKey = a.num('pollKey', this.pollKey);
    this.cmp1 = a.num('cmp1', this.cmp1);
  }
}

/**
 * The OPA of the CH32V003 (TRM chapter 17: EXTEN_CTR OPA_EN bit 16, OPA_NSEL bit 17, OPA_PSEL bit 18; datasheet table 2-1: OPN0 = PA1, OPN1 = PD0, OPP0 = PA2, OPP1 = PD7, OPO = PD4): the same ideal amplifier
 * without the PGA: a follower when the output pin is wired to the negative input, otherwise open loop (A-057). Its output drives PD4 in every input mode, so INDR, EXTI and the timers see it
 * (measured, ADCPROBE opa.*): HIGH above half of VDD. With equal inputs the offset of the chip decides (one board 1, the other 0), here it is 0; the delay of 0.4 to 0.9 µs is not modelled.
 *
 * The inputs are watched like those of EXTI (`PinWatch`); the voltage of an analog source has no edges and is looked at when a run of the chip starts (`refresh`, as for the other comparators).
 */
export class ExtenOpa implements OpaSource {
  readonly inputPins = [['A', 1], ['A', 2], ['D', 0], ['D', 7]] as const;

  constructor(
    private readonly ctx: ChipContext,
    private readonly exten: Exten,
    private readonly watch: PinWatch,
  ) {
    exten.onChange = () => this.configure();
    watch.onEdge[PinSlot.OPA_P] = watch.onEdge[PinSlot.OPA_N] = (_level, _cycle, timeNs) => this.drive(timeNs, timeNs);
  }

  get opaEnabled(): boolean {
    return (this.exten.value & (1 << 16)) !== 0;
  }

  outputPin(): readonly [string, number] | null {
    return ['D', 4];
  }

  private net(port: string, pin: number): Net {
    return this.ctx.nets.pinNet(this.ctx.index, `P${port}${pin}`);
  }

  private inputs(): { p: Net; n: Net; follower: boolean } {
    const value = this.exten.value;
    const p = (value & (1 << 18)) !== 0 ? this.net('D', 7) : this.net('A', 2);
    const n = (value & (1 << 17)) !== 0 ? this.net('D', 0) : this.net('A', 1);
    return { p, n, follower: this.net('D', 4) === n };
  }

  outputVolts(t: number): number {
    if (!this.opaEnabled) return 0;
    const { p, n, follower } = this.inputs();
    const volts = (net: Net): number => this.ctx.nets.analogVolts(net, t, this.ctx.vdd, this.ctx.index, this.ctx.netSeq.value);
    const vp = volts(p);
    const v = follower ? vp : volts(n) < vp ? this.ctx.vdd : 0;
    return v < 0 ? 0 : v > this.ctx.vdd ? this.ctx.vdd : v;
  }

  /** Put the level of the output at board time `t` on the pin; `timeNs`: the time of the change (undefined: the current access). */
  private drive(t: number, timeNs?: number): void {
    const level = !this.opaEnabled ? -1 : this.outputVolts(t) > this.ctx.vdd / 2 ? 1 : 0;
    this.ctx.ports['D']!.setAnalogOut(4, level, timeNs);
  }

  /** EXTEN_CTR was written or reset. */
  private configure(): void {
    const on = this.opaEnabled;
    const { p, n, follower } = this.inputs();
    this.watch.watch(PinSlot.OPA_P, on ? p : null);
    this.watch.watch(PinSlot.OPA_N, on && !follower ? n : null);
    this.drive(this.ctx.keyTimeNs());
  }

  /** A run of the chip starts: analog inputs may have changed. */
  refresh(t: number): void {
    if (!this.opaEnabled) return;
    const { p, n } = this.inputs();
    if (this.ctx.nets.hasAnalog(p) || this.ctx.nets.hasAnalog(n)) this.drive(t);
  }
}
