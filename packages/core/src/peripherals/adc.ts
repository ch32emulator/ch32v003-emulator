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
// Calibration: RSTCAL clears after 9 ADCCLK cycles and CAL after 83 (STM32F1 values, estimates, A-024); the code goes to RDATAR (0). tSTAB after ADON = 1: 7 µs (datasheet).
import { BusStatus } from '../bus/bus';
import { Peripheral32 } from '../bus/peripheral';
import { EventKind, Irq } from './context';
import type { ChipContext } from './context';
import type { Dma } from './dma';
import type { Pfic } from './pfic';
import type { PortName } from './gpio';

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
const CONV_CYCLES = 11;
const RSTCAL_ADC_CYCLES = 9;
const CAL_ADC_CYCLES = 83;
const TSTAB_NS = 7000;
const VREFINT = 1.2;
const PINS: ReadonlyArray<readonly [PortName, number]> = [['A', 2], ['A', 1], ['C', 4], ['D', 2], ['D', 3], ['D', 5], ['D', 6], ['D', 4]];

/**
 * ADCPRE (RCC_CFGR0 [15:11]) → division of HCLK (TRM 3.4.2, ch32v003hw.h:1849–1881 `RCC_ADCPRE_DIVn`): bits [4:3] select /2, /4, /6, /8, bits [2:0]
 * below 4 leave it, 4…7 multiply it by 2, 4, 8, 16.
 */
function adcDivider(code: number): number {
  const base = [2, 4, 6, 8][(code >>> 3) & 3]!;
  const lo = code & 7;
  return lo < 4 ? base : base << (lo - 3);
}

export interface AdcState {
  statr: number; ctlr1: number; ctlr2: number; samptr1: number; samptr2: number; iofr: number[]; wdhtr: number; wdltr: number;
  rsqr1: number; rsqr2: number; rsqr3: number; isqr: number; idatar: number[]; rdatar: number; dlyr: number;
  /** 0 idle, 1 regular conversion running, 2 injected conversion running */
  busy: number; startCycle: number; convChannel: number; convSample: number;
  regActive: boolean; regIdx: number; regLeft: number; injPending: boolean; injActive: boolean; injIdx: number; injLeft: number; injAfterReg: boolean;
  stableAt: number; irqHigh: number; calRst: number; cal: number;
}

export class Adc extends Peripheral32 {
  readonly name = 'ADC1';
  readonly base = 0x40012400;
  readonly size = 0x400;

  private statr = 0; private ctlr1 = 0; private ctlr2 = 0; private samptr1 = 0; private samptr2 = 0;
  private readonly iofr = [0, 0, 0, 0];
  private wdhtr = 0; private wdltr = 0; private rsqr1 = 0; private rsqr2 = 0; private rsqr3 = 0; private isqr = 0;
  private readonly idatar = [0, 0, 0, 0];
  private rdatar = 0; private dlyr = 0;
  private busy = 0; private startCycle = 0; private convChannel = 0; private convSample = 0;
  private regActive = false; private regIdx = 0; private regLeft = 0;
  private injPending = false; private injActive = false; private injIdx = 0; private injLeft = 0; private injAfterReg = false;
  private stableAt = 0; private irqHigh = 0; private calRst = 0; private cal = 0;

  /** The DMA controller (channel 1 requests of the regular conversions); set by the machine. */
  dma: Dma | null = null;

  constructor(
    private readonly ctx: ChipContext,
    private readonly pfic: Pfic,
    private readonly apb2enr: () => number,
    private readonly adcpre: () => number,
  ) {
    super();
    ctx.sched.setHandler(EventKind.ADC_DONE, (cycle) => this.onDone(cycle));
    ctx.sched.setHandler(EventKind.ADC_CAL_DONE, (_c, t) => this.onCalDone(t));
  }

  // ------------------------------------------------------------------ helpers

  private div(): number {
    return adcDivider(this.adcpre());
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

  private sampleCycles(ch: number): number {
    const sel = ch < 10 ? (this.samptr2 >>> (3 * ch)) & 7 : (this.samptr1 >>> (3 * (ch - 10))) & 7;
    return SAMPLE_CYCLES[sel]!;
  }

  private powered(): boolean {
    return (this.ctlr2 & ADON) !== 0;
  }

  /** Voltage of channel `ch` at board time `t`. */
  private voltage(ch: number, t: number): number {
    const vdd = this.ctx.vdd;
    if (ch === 8) return VREFINT;
    if (ch === 9) return (((this.ctlr1 >>> 25) & 3) === 2 ? 0.75 : 0.5) * vdd;
    if (ch > 7) return 0;
    const [port, pin] = PINS[ch]!;
    const net = this.ctx.nets.pinNet(this.ctx.index, `P${port}${pin}`);
    return this.ctx.nets.analogVolts(net, t, vdd, this.ctx.index, this.ctx.netSeq.value);
  }

  private code(volts: number): number {
    const c = Math.round((volts / this.ctx.vdd) * 1023);
    return c < 0 ? 0 : c > 1023 ? 1023 : c;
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
    const div = this.div();
    this.convChannel = ch;
    this.convSample = this.sampleCycles(ch);
    this.startCycle = at;
    this.ctx.sched.schedule(at + (this.convSample + CONV_CYCLES) * div, EventKind.ADC_DONE);
  }

  private onDone(cycle: number): void {
    const ch = this.convChannel;
    // the sampling ends `CONV_CYCLES` ADCCLK cycles before the end of the conversion
    const tSample = this.ctx.time.timeOf(this.startCycle + this.convSample * this.div());
    const raw = this.code(this.voltage(ch, tSample));
    const awdOn = this.busy === 1 ? (this.ctlr1 & AWDEN) !== 0 : (this.ctlr1 & JAWDEN) !== 0;
    if (awdOn && ((this.ctlr1 & AWDSGL) === 0 || ch === (this.ctlr1 & 31)) && (raw > (this.wdhtr & 0x3ff) || raw < (this.wdltr & 0x3ff))) this.statr |= AWD;
    if (this.busy === 1) {
      this.rdatar = (this.ctlr2 & ALIGN) !== 0 ? raw << 6 : raw;
      this.statr |= EOC;
      if ((this.ctlr2 & DMA) !== 0) this.dma?.request(0);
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
      const off = this.iofr[this.injIdx]! & 0x3ff;
      const v = raw - off;
      this.idatar[this.injIdx] = (this.ctlr2 & ALIGN) !== 0 ? ((v << 6) & 0xffff) | (v < 0 ? 0x10000 : 0) : v & 0xffff;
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
    const reg = timer === 0 ? (source === 0 ? 0 : source === 1 ? 1 : source === 2 ? 2 : -1) : source === 0 ? 3 : source === 1 ? 4 : source === 2 ? 5 : -1;
    const inj = timer === 0 ? (source === 3 ? 0 : source === 4 ? 1 : -1) : source === 3 ? 2 : source === 4 ? 3 : -1;
    if ((this.ctlr2 & EXTTRIG) !== 0 && reg >= 0 && reg === ext && !this.regActive) this.startRegular(cycle);
    if ((this.ctlr2 & JEXTTRIG) !== 0 && inj >= 0 && inj === jext) this.startInjected(cycle);
  }

  // ------------------------------------------------------------ interrupts

  private updateIrq(): void {
    const h = ((this.statr & EOC) !== 0 && (this.ctlr1 & EOCIE) !== 0) || ((this.statr & AWD) !== 0 && (this.ctlr1 & AWDIE) !== 0) || ((this.statr & JEOC) !== 0 && (this.ctlr1 & JEOCIE) !== 0) ? 1 : 0;
    if (h === 1 && this.irqHigh === 0) this.pfic.setPending(Irq.ADC1);
    this.irqHigh = h;
  }

  onInterruptReturn(irq: number): void {
    if (irq !== Irq.ADC1) return;
    this.irqHigh = 0;
    this.updateIrq();
  }

  // ------------------------------------------------------------------- bus

  private checkClock(): void {
    if ((this.apb2enr() & (1 << 9)) !== 0) return;
    this.ctx.warn('W-CLK', 'ADC1 accessed while its clock is disabled (RCC_APB2PCENR.ADC1EN)');
    if (this.ctx.strict) this.ctx.bus.status = BusStatus.FAULT;
  }

  peek32(off: number): number {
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
    switch (off & ~3) {
      case 0x00: this.statr &= v | ~0x1f; this.updateIrq(); break; // the flags clear by writing 0
      case 0x04: this.ctlr1 = v & 0x07ffffff; this.updateIrq(); break;
      case 0x08: this.writeCtlr2(v, cycle); break;
      case 0x0c: this.samptr1 = v & 0x00ffffff; break;
      case 0x10: this.samptr2 = v & 0x3fffffff; break;
      case 0x14: case 0x18: case 0x1c: case 0x20: this.iofr[(off - 0x14) >> 2] = v & 0x3ff; break;
      case 0x24: this.wdhtr = v & 0x3ff; break;
      case 0x28: this.wdltr = v & 0x3ff; break;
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

  private writeCtlr2(v: number, cycle: number): void {
    const was = this.ctlr2;
    const keep = was & (CAL | RSTCAL);
    this.ctlr2 = (v & 0x00fef90f & ~(CAL | RSTCAL | SWSTART | JSWSTART)) | keep;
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
      // ADON written to an ADC that is already on starts a regular conversion unless an external trigger is selected (TRM table 9-3)
      if ((was & ADON) !== 0 && (v & ADON) !== 0 && (v & EXTTRIG) === 0 && (v & (SWSTART | CAL | RSTCAL)) === 0 && !this.regActive) this.startRegular(cycle);
      const ext = (this.ctlr2 >>> 17) & 7;
      if ((v & SWSTART) !== 0 && ext === 7) { if (!this.regActive || this.busy === 0) this.startRegular(cycle); }
      if ((v & SWSTART) !== 0 && ext === 6) this.ctx.warn('W-ADC', 'ADC1: the external trigger from a pin (EXTSEL = 110) is not emulated');
      if ((v & JSWSTART) !== 0 && ((this.ctlr2 >>> 12) & 7) === 7) this.startInjected(cycle);
    }
    this.dma?.poke();
  }

  reset(): void {
    this.statr = this.ctlr1 = this.ctlr2 = this.samptr1 = this.samptr2 = this.wdhtr = this.wdltr = this.rsqr1 = this.rsqr2 = this.rsqr3 = this.isqr = this.rdatar = this.dlyr = 0;
    for (let i = 0; i < 4; i++) this.iofr[i] = this.idatar[i] = 0;
    this.busy = 0; this.startCycle = 0; this.convChannel = 0; this.convSample = 0;
    this.regActive = this.injPending = this.injActive = false;
    this.regIdx = this.regLeft = this.injIdx = this.injLeft = 0;
    this.stableAt = 0; this.irqHigh = 0; this.calRst = 0; this.cal = 0;
    this.ctx.sched.cancel(EventKind.ADC_DONE);
    this.ctx.sched.cancel(EventKind.ADC_CAL_DONE);
  }

  saveState(): AdcState {
    return {
      statr: this.statr, ctlr1: this.ctlr1, ctlr2: this.ctlr2, samptr1: this.samptr1, samptr2: this.samptr2, iofr: [...this.iofr], wdhtr: this.wdhtr, wdltr: this.wdltr,
      rsqr1: this.rsqr1, rsqr2: this.rsqr2, rsqr3: this.rsqr3, isqr: this.isqr, idatar: [...this.idatar], rdatar: this.rdatar, dlyr: this.dlyr,
      busy: this.busy, startCycle: this.startCycle, convChannel: this.convChannel, convSample: this.convSample, regActive: this.regActive, regIdx: this.regIdx, regLeft: this.regLeft,
      injPending: this.injPending, injActive: this.injActive, injIdx: this.injIdx, injLeft: this.injLeft, injAfterReg: this.injAfterReg, stableAt: this.stableAt, irqHigh: this.irqHigh, calRst: this.calRst, cal: this.cal,
    };
  }

  loadState(state: unknown): void {
    const s = state as AdcState;
    this.statr = s.statr; this.ctlr1 = s.ctlr1; this.ctlr2 = s.ctlr2; this.samptr1 = s.samptr1; this.samptr2 = s.samptr2; this.wdhtr = s.wdhtr; this.wdltr = s.wdltr;
    this.rsqr1 = s.rsqr1; this.rsqr2 = s.rsqr2; this.rsqr3 = s.rsqr3; this.isqr = s.isqr; this.rdatar = s.rdatar; this.dlyr = s.dlyr;
    for (let i = 0; i < 4; i++) { this.iofr[i] = s.iofr[i]!; this.idatar[i] = s.idatar[i]!; }
    this.busy = s.busy; this.startCycle = s.startCycle; this.convChannel = s.convChannel; this.convSample = s.convSample; this.regActive = s.regActive; this.regIdx = s.regIdx; this.regLeft = s.regLeft;
    this.injPending = s.injPending; this.injActive = s.injActive; this.injIdx = s.injIdx; this.injLeft = s.injLeft; this.injAfterReg = s.injAfterReg; this.stableAt = s.stableAt; this.irqHigh = s.irqHigh; this.calRst = s.calRst; this.cal = s.cal;
  }
}
