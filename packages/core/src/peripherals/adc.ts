// ADC1 (TRM chapter 9; ZADANI.md §8.4, A-024). Registers (APB2, 0x40012400, 32 bit): STATR +0x00, CTLR1 +0x04, CTLR2 +0x08, SAMPTR1 +0x0C, SAMPTR2 +0x10,
// IOFR1…4 +0x14…0x20, WDHTR +0x24, WDLTR +0x28, RSQR1…3 +0x2C…0x34, ISQR +0x38, IDATAR1…4 +0x3C…0x48, RDATAR +0x4C, DLYR +0x50.
//
// MODEL. A conversion of channel n lasts (sampling time of SMPn + 11) ADCCLK cycles (TRM 9.2.2.5); ADCCLK = HCLK / ADCPRE (RCC_CFGR0 [15:11]); the voltage is taken at the END of the
// sampling time, from the net of the pin of the channel at that board time: the voltage of an analog source on it, else 0 V / VDD from the logic level (`NetSet.analogVolts`).
// The result is round(V / VDD · 1023) (10 bit, A-024), right aligned or (ALIGN) left aligned (<< 6); injected results are reduced by IOFRx (sign-extended).
// Channels: 0…7 = PA2, PA1, PC4, PD2, PD3, PD5, PD6, PD4; 8 = Vrefint (1.2 V, datasheet), 9 = Vcal (CALVOL: 2/4 or 3/4 AVDD, TRM 9.3.2).
// Groups: regular (RSQR, RLEN + 1 conversions, SCAN, CONT, DISCEN / DISCNUM) and injected (ISQR, JL + 1, JAUTO, JDISCEN; the injected group takes the ADC at the end of the
// conversion under way and the regular group goes on afterwards). Start: SWSTART with EXTSEL = 111 (no EXTTRIG needed, as ch32fun's adc_polled uses it), JSWSTART with JEXTSEL = 111,
// a write of ADON = 1 to a powered ADC, timers (EXTSEL 000…101: TIM1 TRGO, CC1, CC2, TIM2 TRGO, CC1, CC2; JEXTSEL 000…011: TIM1 CC3, CC4, TIM2 CC3, CC4; the timer calls
// `onTimerTrigger`). The pin triggers (EXTSEL = 110, JEXTSEL = 110: EXTI line) are not emulated (`W-ADC`).
// EOC is set at the end of every regular conversion (TRM 9.2.2.5) and cleared by a read of RDATAR; JEOC at the end of the injected group; the DMA request (channel 1) comes with
// every regular conversion when CTLR2.DMA is set. The analog watchdog compares the raw result (AWDEN regular, JAWDEN injected, AWDSGL + AWDCH one channel) with WDLTR / WDHTR.
// CH32V00x variant (`def.variant` = 'v00x', RM CH32V00x chapter 9; A-052): 12 bits, round(V / VDD · 4095), left alignment << 4; TCONV = sampling time + 12.5 ADCCLK cycles (RM 9.2.2, 3 Msps at 48 MHz); the sampling times
// 3.5 / 7.5 / 11.5 / 19.5 / 35.5 / 55.5 / 71.5 / 239.5 (ADC_CTLR3.ADC_LP = 0) or 3.5 / 7.5 / 13.5 / 28.5 / 41.5 / 55.5 / 71.5 / 239.5 (ADC_LP = 1, the reset state) come from SAMPTR2 (SMP0…9, no SAMPTR1, no DLYR);
// RCC_CFGR0.ADC_CLK_MODE = 1 makes ADCCLK = HCLK; CTLR3 (+0x50, reset 1), WDTR1 / WDTR2 (+0x54 / +0x58, reset 0x0FFF0000) are stored (the watchdogs 1 and 2 are not modelled); no CAL / RSTCAL (no calibration, the bits are reserved);
// CTLR2 has TGINJE (bit 5) and TGREGU (bit 4, OPA trigger selection, stored); channel 9 is the OPA output (0 V until M22); the start semantics of ADON = 1 on a powered ADC are those of the CH32V003 (Q-020).
// Calibration: RSTCAL clears after 9 ADCCLK cycles and CAL after 83 (STM32F1 values, estimates, A-024); the code goes to RDATAR (0). tSTAB after ADON = 1: 7 µs (datasheet).
import { BusStatus } from '../bus/bus';
import { Peripheral32 } from '../bus/peripheral';
import { EventKind } from './context';
import type { ChipContext } from './context';
import type { Dma } from './dma';
import type { OpaSource } from './opa';
import { TOUCH_TAU_UNTOUCHED } from '../components/touchpad';
import type { Pfic } from './pfic';
import type { PeriphDesc } from '../chips/chip';
import type { StateArchive } from '../snapshot/state';

// STATR
const AWD = 1;
const EOC = 2;
const JEOC = 4;
const JSTRT = 8;
const STRT = 16;
// CTLR1
const EOCIE = 1 << 5;
const AWDIE = 1 << 6;
const JEOCIE = 1 << 7;
const SCAN = 1 << 8;
const AWDSGL = 1 << 9;
const JAUTO = 1 << 10;
const DISCEN = 1 << 11;
const JDISCEN = 1 << 12;
const JAWDEN = 1 << 22;
const AWDEN = 1 << 23;
const TKENABLE = 1 << 24;
// CTLR2
const ADON = 1;
const CONT = 2;
const CAL = 4;
const RSTCAL = 8;
const DMA = 1 << 8;
const ALIGN = 1 << 11;
const JEXTTRIG = 1 << 15;
const EXTTRIG = 1 << 20;
const JSWSTART = 1 << 21;
const SWSTART = 1 << 22;

const SAMPLE_CYCLES = [3, 9, 15, 30, 43, 57, 73, 241] as const;
/** CH32V00x sampling times in HALF ADCCLK cycles (RM CH32V00x 9.3.4): ADC_LP = 1 (reset) and ADC_LP = 0. */
const SAMPLE_HALF_LP = [7, 15, 27, 57, 83, 111, 143, 479] as const;
const SAMPLE_HALF = [7, 15, 23, 39, 71, 111, 143, 479] as const;
const CONV_HALF_V00X = 25;
const MASK_CTLR1_V00X = 0x07c0ffff;
const MASK_CTLR2_V00X = 0x007ef933;
const CTLR3_MASK = 0x00ff077f;
const WDTR_RESET = 0x0fff0000;
const CONV_CYCLES = 11;
const RSTCAL_ADC_CYCLES = 9;
const CAL_ADC_CYCLES = 83;
const TSTAB_NS = 7000;
const VREFINT = 1.2;

/**
 * ADCPRE (RCC_CFGR0 [15:11]) → division of HCLK (TRM 3.4.2, ch32v003hw.h:1849–1881 `RCC_ADCPRE_DIVn`): bits [4:3] select /2, /4, /6, /8, bits [2:0]
 * below 4 leave it, 4…7 multiply it by 2, 4, 8, 16.
 */
function adcDivider(code: number): number {
  const base = [2, 4, 6, 8][(code >>> 3) & 3]!;
  const lo = code & 7;
  return lo < 4 ? base : base << (lo - 3);
}

export class Adc extends Peripheral32 {
  readonly name: string;
  readonly base: number;
  readonly size: number;

  private statr = 0; private ctlr1 = 0; private ctlr2 = 0; private samptr1 = 0; private samptr2 = 0;
  private readonly iofr = [0, 0, 0, 0];
  private wdhtr = 0; private wdltr = 0; private rsqr1 = 0; private rsqr2 = 0; private rsqr3 = 0; private isqr = 0;
  private readonly idatar = [0, 0, 0, 0];
  private rdatar = 0; private dlyr = 0;
  // CH32V00x: CTLR3, WDTR1, WDTR2 (stored)
  private ctlr3 = 1; private wdtr1 = WDTR_RESET; private wdtr2 = WDTR_RESET;
  // TKEY (RM CH32V00x chapter 10): charge and discharge time in HBCLK cycles; a write to TKEY_DISCHG starts the conversion
  private tkChg = 0; private tkDischg = 0; private tkeyPending = false; private convTkey = false;
  private busy = 0; private startCycle = 0; private convChannel = 0; private convSample = 0;
  private regActive = false; private regIdx = 0; private regLeft = 0;
  private injPending = false; private injActive = false; private injIdx = 0; private injLeft = 0; private injAfterReg = false;
  private stableAt = 0; private irqHigh = 0; private calRst = 0; private cal = 0;

  /** The DMA controller and the request of a regular conversion to its channel; set by the machine. */
  dma: Dma | null = null;
  /** The operational amplifier whose output the channel of its output pin reads (and channel 9 of the CH32V00x), or null (A-057). */
  opa: OpaSource | null = null;
  dmaRequest: (() => void) | null = null;
  /** The ADC was reset: a DMA request of it that nobody served is gone (measured, A-026). */
  dmaDrop: (() => void) | null = null;
  /** Full scale of a conversion (10 bits on the CH32V003). */
  private readonly maxCode: number;
  private readonly v00x: boolean;

  constructor(
    private readonly ctx: ChipContext,
    private readonly pfic: Pfic,
    private readonly def: PeriphDesc,
    /** RCC_CFGR0 (ADCPRE [15:11], on the CH32V00x also ADC_CLK_MODE bit 31). */
    private readonly cfgr0: () => number,
  ) {
    super();
    this.name = def.name;
    this.base = def.base;
    this.size = def.size;
    this.maxCode = 2 ** def.params['bits']! - 1;
    this.v00x = def.variant === 'v00x';
    this.wdhtr = this.v00x ? 0xfff : 0;
    ctx.sched.setHandler(EventKind.ADC_DONE, (cycle) => this.onDone(cycle));
    ctx.sched.setHandler(EventKind.ADC_CAL_DONE, (_c, t) => this.onCalDone(t));
  }

  // ------------------------------------------------------------------ helpers

  private div(): number {
    const c = this.cfgr0();
    return this.v00x && (c >>> 31) !== 0 ? 1 : adcDivider((c >>> 11) & 31);
  }

  /** HCLK cycles of `half` half ADCCLK cycles (CH32V00x: 3.5-cycle steps). */
  private halfCycles(half: number): number {
    return Math.ceil((half * this.div()) / 2);
  }

  /** Channel number of position `pos` (0-based) of the regular sequence (SQ1 = pos 0, TRM 9.3.9–9.3.11). */
  private regChannel(pos: number): number {
    if (pos < 6) return (this.rsqr3 >>> (5 * pos)) & 31;
    if (pos < 12) return (this.rsqr2 >>> (5 * (pos - 6))) & 31;
    return (this.rsqr1 >>> (5 * (pos - 12))) & 31;
  }

  private regLen(): number {
    return ((this.rsqr1 >>> 20) & 15) + 1;
  }

  private injLen(): number {
    return ((this.isqr >>> 20) & 3) + 1;
  }

  /** Channel of the injected position `pos`: with JL < 3 the conversion starts at JSQ(4 − JL) (STM32F1 RM, TRM 9.3.12). */
  private injChannel(pos: number): number {
    const first = 4 - this.injLen();
    return (this.isqr >>> (5 * (first + pos))) & 31;
  }

  /** Sampling time of channel `ch` in HCLK cycles. */
  private sampleHclk(ch: number): number {
    if (this.v00x) {
      const sel = ch < 10 ? (this.samptr2 >>> (3 * ch)) & 7 : 0;
      return this.halfCycles(((this.ctlr3 & 1) !== 0 ? SAMPLE_HALF_LP : SAMPLE_HALF)[sel]!);
    }
    const sel = ch < 10 ? (this.samptr2 >>> (3 * ch)) & 7 : (this.samptr1 >>> (3 * (ch - 10))) & 7;
    return SAMPLE_CYCLES[sel]! * this.div();
  }

  /** HCLK cycles of the conversion proper (after the sampling time). */
  private convHclk(): number {
    return this.v00x ? this.halfCycles(CONV_HALF_V00X) : CONV_CYCLES * this.div();
  }

  private powered(): boolean {
    return (this.ctlr2 & ADON) !== 0;
  }

  /** Voltage of channel `ch` at board time `t`. */
  private voltage(ch: number, t: number): number {
    const vdd = this.ctx.vdd;
    if (ch === 8) return VREFINT;
    if (ch === 9) return this.v00x ? (this.opa?.outputVolts(t) ?? 0) : (((this.ctlr1 >>> 25) & 3) === 2 ? 0.75 : 0.5) * vdd; // V00x: the internal output of the OPA
    if (ch > 7) return 0;
    const [port, pin] = this.def.pins[`IN${ch}`]![0]!;
    const out = this.opa?.opaEnabled === true ? this.opa.outputPin() : null;
    if (out !== null && out[0] === port && out[1] === pin) return this.opa!.outputVolts(t); // the pin of the OPA output carries its voltage
    const net = this.ctx.nets.pinNet(this.ctx.index, `P${port}${pin}`);
    return this.ctx.nets.analogVolts(net, t, vdd, this.ctx.index, this.ctx.netSeq.value);
  }

  /**
   * Touch key conversion (A-055): the channel charges for `tkChg` cycles, the pad is an RC element: V = VDD · tCHG / (tCHG + τ), τ from the touch pad on the net of the pin (`TouchPad`, untouched or touched) or, without a pad,
   * the τ of an untouched one; the code is round(V / VDD · 4095).
   */
  private tkeyCode(ch: number, t: number): number {
    const pin = ch < 8 ? this.def.pins[`IN${ch}`]![0]! : null;
    const net = pin === null ? null : this.ctx.nets.pinNet(this.ctx.index, `P${pin[0]}${pin[1]}`);
    const tau = (net === null ? null : this.ctx.nets.touchTauCycles(net, t)) ?? TOUCH_TAU_UNTOUCHED;
    const c = Math.round((this.tkChg / (this.tkChg + tau)) * this.maxCode);
    return c < 0 ? 0 : c > this.maxCode ? this.maxCode : c;
  }

  private code(volts: number): number {
    const c = Math.round((volts / this.ctx.vdd) * this.maxCode);
    return c < 0 ? 0 : c > this.maxCode ? this.maxCode : c;
  }

  // ---------------------------------------------------------------- conversion

  private startRegular(cycle: number): void {
    this.regActive = true;
    this.regIdx = 0;
    const scan = (this.ctlr1 & SCAN) !== 0;
    this.regLeft = (this.ctlr1 & DISCEN) !== 0 ? ((this.ctlr1 >>> 13) & 7) + 1 : scan ? this.regLen() : 1;
    this.statr |= STRT;
    this.kick(cycle);
  }

  private startInjected(cycle: number): void {
    this.injPending = true;
    this.statr |= JSTRT;
    this.kick(cycle);
  }

  /** Start the next conversion when the ADC is idle: an injected group before a regular conversion. */
  private kick(cycle: number): void {
    if (this.busy !== 0 || !this.powered()) return;
    const at = Math.max(cycle, this.stableAt);
    if (this.injPending && !this.injActive) {
      this.injActive = true;
      this.injIdx = 0;
      this.injLeft = (this.ctlr1 & JDISCEN) !== 0 ? ((this.ctlr1 >>> 13) & 7) + 1 : this.injLen();
      this.injPending = false;
    }
    let ch: number;
    if (this.injActive) {
      ch = this.injChannel(this.injIdx);
      this.busy = 2;
    } else if (this.regActive) {
      ch = this.regChannel(this.regIdx);
      this.busy = 1;
    } else return;
    this.convChannel = ch;
    this.convTkey = this.tkeyPending && this.busy === 1;
    if (this.busy === 1) this.tkeyPending = false;
    this.convSample = this.convTkey ? this.tkDischg + this.tkChg : this.sampleHclk(ch); // HCLK cycles
    this.startCycle = at;
    this.ctx.sched.schedule(at + this.convSample + this.convHclk(), EventKind.ADC_DONE);
  }

  private onDone(cycle: number): void {
    const ch = this.convChannel;
    // the sampling ends `CONV_CYCLES` ADCCLK cycles before the end of the conversion
    const tSample = this.ctx.time.timeOf(this.startCycle + this.convSample);
    const raw = this.convTkey ? this.tkeyCode(ch, tSample) : this.code(this.voltage(ch, tSample));
    const awdOn = this.busy === 1 ? (this.ctlr1 & AWDEN) !== 0 : (this.ctlr1 & JAWDEN) !== 0;
    if (awdOn && ((this.ctlr1 & AWDSGL) === 0 || ch === (this.ctlr1 & 31)) && (raw > (this.wdhtr & this.maxCode) || raw < (this.wdltr & this.maxCode))) this.statr |= AWD;
    if (this.busy === 1) {
      this.rdatar = (this.ctlr2 & ALIGN) !== 0 ? raw << (this.v00x ? 4 : 6) : raw;
      this.statr |= EOC;
      if ((this.ctlr2 & DMA) !== 0) this.dmaRequest?.();
      this.busy = 0;
      this.regIdx++;
      this.regLeft--;
      const len = this.regLen();
      const scan = (this.ctlr1 & SCAN) !== 0;
      const more = this.regLeft > 0 && (scan ? this.regIdx < len : false);
      if (!more) {
        const discontinuous = (this.ctlr1 & DISCEN) !== 0 && scan && this.regIdx < len;
        if (discontinuous) this.regActive = false; // the next trigger converts the next DISCNUM + 1 channels (the index is kept)
        else {
          this.regIdx = 0;
          if ((this.ctlr2 & CONT) !== 0) {
            this.regLeft = scan ? len : 1;
            this.statr |= STRT;
          } else this.regActive = false;
          if ((this.ctlr1 & JAUTO) !== 0 && !this.regActive) this.injPending = true;
        }
      }
    } else {
      // injected data: the result minus the offset IOFRx, sign-extended (TRM 9.2.2.6)
      const off = this.iofr[this.injIdx]! & this.maxCode;
      const v = raw - off;
      this.idatar[this.injIdx] = (this.ctlr2 & ALIGN) !== 0 ? (this.v00x ? ((v << 3) & 0x7fff) | (v < 0 ? 0x8000 : 0) : ((v << 6) & 0xffff) | (v < 0 ? 0x10000 : 0)) : v & 0xffff;
      this.busy = 0;
      this.injIdx++;
      this.injLeft--;
      if (this.injLeft <= 0 || this.injIdx >= this.injLen()) {
        this.statr |= JEOC;
        this.injActive = false;
        this.injIdx = 0;
        if ((this.ctlr2 & CONT) !== 0 && (this.ctlr1 & JAUTO) !== 0 && !this.regActive) this.injPending = true;
      }
    }
    this.updateIrq();
    this.kick(cycle);
  }

  private onCalDone(which: number): void {
    if (which === 0) this.ctlr2 &= ~RSTCAL;
    else {
      this.ctlr2 &= ~CAL;
      this.rdatar = 0; // the calibration code is put into RDATAR (TRM 9.2.2.4)
    }
  }

  // ------------------------------------------------------------ triggers

  /** A timer event (`Tim.onTrigger`): `timer` 0 = TIM1, 1 = TIM2; `source` 0 = TRGO, 1…4 = CCx. */
  onTimerTrigger(timer: number, source: number, cycle: number): void {
    if (!this.powered()) return;
    const ext = (this.ctlr2 >>> 17) & 7;
    const jext = (this.ctlr2 >>> 12) & 7;
    // timer 2 = TIM3 of the CH32V00x: only CC1 and CC2 as the trigger of the injected group (JEXTSEL 100, 101; RM table 9-4)
    const reg = timer === 2 ? -1 : timer === 0 ? (source === 0 ? 0 : source === 1 ? 1 : source === 2 ? 2 : -1) : source === 0 ? 3 : source === 1 ? 4 : source === 2 ? 5 : -1;
    const inj = timer === 2 ? (source === 1 ? 4 : source === 2 ? 5 : -1) : timer === 0 ? (source === 3 ? 0 : source === 4 ? 1 : -1) : source === 3 ? 2 : source === 4 ? 3 : -1;
    if ((this.ctlr2 & EXTTRIG) !== 0 && reg >= 0 && reg === ext && !this.regActive) this.startRegular(cycle);
    if ((this.ctlr2 & JEXTTRIG) !== 0 && inj >= 0 && inj === jext) this.startInjected(cycle);
  }

  // ------------------------------------------------------------ interrupts

  private updateIrq(): void {
    const h = ((this.statr & EOC) !== 0 && (this.ctlr1 & EOCIE) !== 0) || ((this.statr & AWD) !== 0 && (this.ctlr1 & AWDIE) !== 0) || ((this.statr & JEOC) !== 0 && (this.ctlr1 & JEOCIE) !== 0) ? 1 : 0;
    if (h === 1 && this.irqHigh === 0) this.pfic.setPending(this.def.irq['GLOBAL']!);
    this.irqHigh = h;
  }

  onInterruptReturn(irq: number): void {
    if (irq !== this.def.irq['GLOBAL']!) return;
    this.irqHigh = 0;
    this.updateIrq();
  }

  // ------------------------------------------------------------------- bus

  private checkClock(): void {
    if (this.ctx.clockOn(this.def)) return;
    this.ctx.warn('W-CLK', 'ADC1 accessed while its clock is disabled (RCC_APB2PCENR.ADC1EN)');
    if (this.ctx.strict) this.ctx.bus.status = BusStatus.FAULT;
  }

  peek32(off: number): number {
    if (this.v00x) {
      switch (off & ~3) {
        case 0x0c: return 0; // no SAMPTR1
        case 0x50: return this.ctlr3;
        case 0x54: return this.wdtr1;
        case 0x58: return this.wdtr2;
        default: break;
      }
    }
    switch (off & ~3) {
      case 0x00: return this.statr;
      case 0x04: return this.ctlr1;
      case 0x08: return this.ctlr2;
      case 0x0c: return this.samptr1;
      case 0x10: return this.samptr2;
      case 0x14: case 0x18: case 0x1c: case 0x20: return this.iofr[(off - 0x14) >> 2]!;
      case 0x24: return this.wdhtr;
      case 0x28: return this.wdltr;
      case 0x2c: return this.rsqr1;
      case 0x30: return this.rsqr2;
      case 0x34: return this.rsqr3;
      case 0x38: return this.isqr;
      case 0x3c: case 0x40: case 0x44: case 0x48: return this.idatar[(off - 0x3c) >> 2]!;
      case 0x4c: return this.rdatar;
      case 0x50: return this.dlyr;
      default: return 0;
    }
  }

  read32(off: number): number {
    this.checkClock();
    const v = this.peek32(off);
    if ((off & ~3) === 0x4c) { this.statr &= ~EOC; this.updateIrq(); } // a read of RDATAR clears EOC (STM32F1 RM)
    return v;
  }

  write32(off: number, value: number): void {
    this.checkClock();
    const v = value >>> 0;
    const cycle = this.ctx.cpu.cycles;
    if (this.v00x) {
      switch (off & ~3) {
        case 0x0c: return;
        case 0x3c: if ((this.ctlr1 & TKENABLE) !== 0) this.tkChg = v & 0x7ff; return; // TKEY_CHG (a read is IDATAR1)
        case 0x4c: { // TKEY_DISCHG: the discharge time; starts a touch key conversion of the first channel of the regular sequence
          if ((this.ctlr1 & TKENABLE) === 0 || !this.powered()) return;
          this.tkDischg = v & 0x7ff;
          this.tkeyPending = true;
          this.regLeft = 1;
          this.regIdx = 0;
          this.regActive = true;
          this.statr |= STRT;
          this.kick(cycle);
          return;
        }
        case 0x50: this.ctlr3 = v & CTLR3_MASK; return;
        case 0x54: this.wdtr1 = v & 0x0fff0fff; return;
        case 0x58: this.wdtr2 = v & 0x0fff0fff; return;
        default: break;
      }
    }
    switch (off & ~3) {
      case 0x00: this.statr &= v | ~0x1f; this.updateIrq(); break; // the flags clear by writing 0
      case 0x04: this.ctlr1 = v & (this.v00x ? MASK_CTLR1_V00X : 0x07ffffff); this.updateIrq(); break;
      case 0x08: this.writeCtlr2(v, cycle); break;
      case 0x0c: this.samptr1 = v & 0x00ffffff; break;
      case 0x10: this.samptr2 = v & 0x3fffffff; break;
      case 0x14: case 0x18: case 0x1c: case 0x20: this.iofr[(off - 0x14) >> 2] = v & this.maxCode; break;
      case 0x24: this.wdhtr = v & this.maxCode; break;
      case 0x28: this.wdltr = v & this.maxCode; break;
      case 0x2c: this.rsqr1 = v & 0x00ffffff; this.restartIfRunning(); break;
      case 0x30: this.rsqr2 = v & 0x3fffffff; this.restartIfRunning(); break;
      case 0x34: this.rsqr3 = v & 0x3fffffff; this.restartIfRunning(); break;
      case 0x38: this.isqr = v & 0x003fffff; break;
      default: break;
    }
  }

  /** A change of the regular sequence ends the conversion under way and starts a new one (TRM 9.2.2.3 note): modelled for the sequence position only. */
  private restartIfRunning(): void {
    this.regIdx = 0;
  }

  private writeCtlr2(vIn: number, cycle: number): void {
    const v = this.v00x ? vIn & MASK_CTLR2_V00X : vIn; // V00x: no CAL / RSTCAL (bits 2, 3 reserved)
    const was = this.ctlr2;
    const keep = was & (CAL | RSTCAL);
    this.ctlr2 = (v & (this.v00x ? MASK_CTLR2_V00X : 0x00fef90f) & ~(CAL | RSTCAL | SWSTART | JSWSTART)) | keep;
    const on = (this.ctlr2 & ADON) !== 0;
    if (on && (was & ADON) === 0) this.stableAt = this.ctx.cycleAfterNs(TSTAB_NS);
    if (!on && (was & ADON) !== 0) {
      // power down: the conversion under way ends (TRM 9.2.2.1)
      this.ctx.sched.cancel(EventKind.ADC_DONE);
      this.busy = 0;
      this.regActive = false;
      this.injActive = false;
      this.injPending = false;
    }
    const adcClock = this.div();
    if ((v & RSTCAL) !== 0 && on) {
      this.ctlr2 |= RSTCAL;
      this.ctx.sched.schedule(cycle + RSTCAL_ADC_CYCLES * adcClock, EventKind.ADC_CAL_DONE, 0);
    }
    if ((v & CAL) !== 0 && on) {
      this.ctlr2 |= CAL;
      this.ctx.sched.schedule(cycle + CAL_ADC_CYCLES * adcClock, EventKind.ADC_CAL_DONE, 1);
    }
    if (on) {
      // ADON written to an ADC that is already on starts a regular conversion unless an external trigger is selected (TRM table 9-3). On the
      // CH32V003 only when no other bit changes (TRM 9.3.3 note, measured: DMAPROBE adc conversion-before-dma-bit, A-024); the CH32V00x
      // starts also then, as examples_x00x/adc_polled needs (Q-020, not measured)
      const onlyAdon = this.v00x || ((this.ctlr2 ^ was) & ~(CAL | RSTCAL)) === 0;
      if ((was & ADON) !== 0 && (v & ADON) !== 0 && (v & EXTTRIG) === 0 && (v & (SWSTART | CAL | RSTCAL)) === 0 && onlyAdon && !this.regActive) this.startRegular(cycle);
      const ext = (this.ctlr2 >>> 17) & 7;
      if ((v & SWSTART) !== 0 && ext === 7) { if (!this.regActive || this.busy === 0) this.startRegular(cycle); }
      if ((v & SWSTART) !== 0 && ext === 6) this.ctx.warn('W-ADC', 'ADC1: the external trigger from a pin (EXTSEL = 110) is not emulated');
      if ((v & JSWSTART) !== 0 && ((this.ctlr2 >>> 12) & 7) === 7) this.startInjected(cycle);
    }
    this.dma?.poke();
  }

  reset(): void {
    this.dmaDrop?.();
    this.ctlr3 = 1;
    this.tkChg = this.tkDischg = 0;
    this.tkeyPending = this.convTkey = false;
    this.wdtr1 = this.wdtr2 = WDTR_RESET;
    this.statr = this.ctlr1 = this.ctlr2 = this.samptr1 = this.samptr2 = this.wdhtr = this.wdltr = this.rsqr1 = this.rsqr2 = this.rsqr3 = this.isqr = this.rdatar = this.dlyr = 0;
    for (let i = 0; i < 4; i++) this.iofr[i] = this.idatar[i] = 0;
    if (this.v00x) this.wdhtr = 0xfff; // RM CH32V00x 9.3.6: reset FFFh
    this.busy = 0; this.startCycle = 0; this.convChannel = 0; this.convSample = 0;
    this.regActive = this.injPending = this.injActive = false;
    this.regIdx = this.regLeft = this.injIdx = this.injLeft = 0;
    this.stableAt = 0; this.irqHigh = 0; this.calRst = 0; this.cal = 0;
    this.ctx.sched.cancel(EventKind.ADC_DONE);
    this.ctx.sched.cancel(EventKind.ADC_CAL_DONE);
  }

  visitState(a: StateArchive): void {
    this.statr = a.num('statr', this.statr);
    this.ctlr1 = a.num('ctlr1', this.ctlr1);
    this.ctlr2 = a.num('ctlr2', this.ctlr2);
    this.samptr1 = a.num('samptr1', this.samptr1);
    this.samptr2 = a.num('samptr2', this.samptr2);
    this.wdhtr = a.num('wdhtr', this.wdhtr);
    this.wdltr = a.num('wdltr', this.wdltr);
    this.rsqr1 = a.num('rsqr1', this.rsqr1);
    this.rsqr2 = a.num('rsqr2', this.rsqr2);
    this.rsqr3 = a.num('rsqr3', this.rsqr3);
    this.isqr = a.num('isqr', this.isqr);
    this.rdatar = a.num('rdatar', this.rdatar);
    this.dlyr = a.num('dlyr', this.dlyr);
    if (this.v00x) {
      this.tkChg = a.num('tkChg', this.tkChg);
      this.tkDischg = a.num('tkDischg', this.tkDischg);
      this.tkeyPending = a.bool('tkeyPending', this.tkeyPending);
      this.convTkey = a.bool('convTkey', this.convTkey);
      this.ctlr3 = a.num('ctlr3', this.ctlr3);
      this.wdtr1 = a.num('wdtr1', this.wdtr1);
      this.wdtr2 = a.num('wdtr2', this.wdtr2);
    }
    a.f64s('iofr', this.iofr);
    a.f64s('idatar', this.idatar);
    this.startCycle = a.num('startCycle', this.startCycle);
    this.convSample = a.num('convSample', this.convSample);
    this.stableAt = a.num('stableAt', this.stableAt);
    this.calRst = a.num('calRst', this.calRst);
    this.cal = a.num('cal', this.cal);
    this.busy = a.i8('busy', this.busy);
    this.convChannel = a.i8('convChannel', this.convChannel);
    this.regIdx = a.i8('regIdx', this.regIdx);
    this.regLeft = a.i8('regLeft', this.regLeft);
    this.injIdx = a.i8('injIdx', this.injIdx);
    this.injLeft = a.i8('injLeft', this.injLeft);
    this.irqHigh = a.i8('irqHigh', this.irqHigh);
    this.regActive = a.bool('regActive', this.regActive);
    this.injPending = a.bool('injPending', this.injPending);
    this.injActive = a.bool('injActive', this.injActive);
    this.injAfterReg = a.bool('injAfterReg', this.injAfterReg);
  }
}
