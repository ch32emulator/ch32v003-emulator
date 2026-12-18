// ADC1 of the CH32V003 (TRM chapter 9; ZADANI.md §8.4, A-024), as measured on the chip: firmware/probe_adc_a and probe_adc_b, the cases are quoted as (PA name) and (PB name);
// docs/ADC.md describes the behaviour, Q-032 the differences from the TRM. The ADC of the CH32V00x is a model of its own (adc-v00x.ts).
// Registers (APB2, 0x40012400, 32 bit): STATR +0x00, CTLR1 +0x04, CTLR2 +0x08, SAMPTR1 +0x0C, SAMPTR2 +0x10, IOFR1…4 +0x14…0x20, WDHTR +0x24, WDLTR +0x28, RSQR1…3 +0x2C…0x34, ISQR +0x38,
// IDATAR1…4 +0x3C…0x48, RDATAR +0x4C, DLYR +0x50.
//
// TIME. Everything happens at the edges of ADCCLK = HCLK / ADCPRE, which runs freely (PA time.phase): a start waits for the next edge S. One conversion occupies the converter for (sampling
// time + 11) cycles of ADCCLK, the next one of a sequence follows at once; the voltage is taken one cycle after the sampling time, at S + (SMP + 1) (PA sample.fall). STRT comes one ADCCLK cycle
// after S, the result one after the end and the flags 2 HCLK cycles later (PA time.smp, time.data, start.sr). The phase of ADCCLK against a program is arbitrary on the chip (it depends on
// the history of ADCPRE); here the edges are the multiples of the divider since the power-on. ADCPRE written in a conversion is valid from the next one on.
//
// VALUE. round(V / VDD · 1023), ideal (P5 a in docs/PRUZKUM-PERIFERII.md). Channels 0…7 = PA2, PA1, PC4, PD2, PD3, PD5, PD6, PD4; 8 = Vref (1.2 V, datasheet), 9 = Vcal (CALVOL 00: 0.35 VDD
// measured, 01: 2/4, 10: 3/4, 11: floats); bit 4 of the channel number is ignored, 10…15 are not connected (PA val.none).
// CAL converts Vcal twice with the shortest sampling time (29 cycles of ADCCLK), leaves the code in RDATAR and takes (code − expected) off every later result, where 1/4, 2/4, 3/4 and 4/4 of VDD are expected for
// CALVOL 00…11 and a negative difference counts as 0 (PA val.calvol). So CAL with CALVOL = 00, the value a plain write to CTLR1 leaves, makes everything about 100 codes too low. RSTCAL does nothing visible.
//
// GROUPS. A slot of the converter belongs to the regular group, the injected group or the calibration. An injected start aborts the regular conversion under way, which is repeated after the group
// (PB inj.in-regular). EOC comes at the end of a sequence, not after every conversion (PA scan, disc.eoc), and with JEOC (PB inj.time); DMA requests come after every regular conversion. DISCEN and
// JDISCEN walk through the sequence also without SCAN, JDISCEN always by one (PB jdisc). A start of a group that is busy is lost (PA again.sw). A write to RSQRx starts the regular sequence anew (PA mid.rsqr3).
//
// TRIGGERS. EXTSEL / JEXTSEL select one line: the level of TRGO or of the output of a compare channel (after CCxP, CCxE and MOE; PB trig.modes, trig.output-times), or a pin (PD3 or PC2; PD1 or PA2). A rising
// edge behind the selector starts the group when EXTTRIG / JEXTTRIG is set, also the edge that the selection of a high line makes (PB pin.high-enable). ADON written once more starts the regular group
// whatever EXTSEL and EXTTRIG are (PA start.extsel). DLYR delays the triggers of one group and JSWSTART, not SWSTART (PB delay.software).
//
// Interrupts: flag ∧ enable, level. The pins of the triggers are watched by `PinWatch`. Vref and Vcal do not follow the sampling time.
import { BusStatus } from '../bus/bus';
import { Peripheral32 } from '../bus/peripheral';
import { EventKind } from './context';
import { PinSlot } from './pinwatch';
import type { PinWatch } from './pinwatch';
import type { ChipContext } from './context';
import type { Afio } from './afio';
import type { Dma } from './dma';
import { convertedNets } from './opa';
import type { OpaSource } from './opa';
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
const DLYSRC = 1 << 9;

/** Bits that exist (PA regs.ones); RSTCAL reads 0 at once (PA cal). */
const CTLR1_MASK = 0x06c0ffff;
const CTLR2_MASK = 0x007ef907;
const CTLR1_RESET = 1 << 25; // CALVOL = 01 (PA regs.reset; the register list of the TRM says 0)
const MAX = 0x3ff;

const SAMPLE_CYCLES = [3, 9, 15, 30, 43, 57, 73, 241] as const;
/** Cycles of ADCCLK that a conversion occupies the converter after the sampling time (TRM 9.2.2.5). */
const CONV_CYCLES = 11;
/** From the edge of ADCCLK that ends a step to what the CPU sees of it, in HCLK cycles (PA start.sr, time.data, time.smp). */
const STRT_DELAY = 3;
const DATA_DELAY = 2;
const FLAG_DELAY = 2;
const VREFINT = 1.2;
/** Vcal as a part of VDD by CALVOL: 00 is a level that the TRM calls invalid (360 and 357 of 1023 on two chips), 11 floats. */
const VCAL = [0.35, 0.5, 0.75, 0.5] as const;

const SEL_PIN = 6;
const SEL_SOFTWARE = 7;
/** Timer (0 = TIM1) and source (0 = TRGO, 1…4 = CCx) of EXTSEL and JEXTSEL (TRM tables 9-1, 9-2, PB trig.reg, trig.inj). */
const REGULAR_SOURCES: ReadonlyArray<readonly [number, number]> = [[0, 0], [0, 1], [0, 2], [1, 0], [1, 1], [1, 2]];
const INJECTED_SOURCES: ReadonlyArray<readonly [number, number]> = [[0, 3], [0, 4], [1, 3], [1, 4]];

/**
 * ADCPRE (RCC_CFGR0 [15:11]) → division of HCLK (TRM 3.4.2, ch32v003hw.h:1849–1881 `RCC_ADCPRE_DIVn`, PA time.adcpre): bits [4:3] select /2, /4, /6, /8, bits [2:0]
 * below 4 leave it, 4…7 multiply it by 2, 4, 8, 16.
 */
export function adcDivider(code: number): number {
  const base = [2, 4, 6, 8][(code >>> 3) & 3]!;
  const lo = code & 7;
  return lo < 4 ? base : base << (lo - 3);
}

/** Who uses the converter. */
const Slot = { FREE: 0, REGULAR: 1, INJECTED: 2, CAL: 3 } as const;

export class Adc extends Peripheral32 {
  readonly name: string;
  readonly base: number;
  readonly size: number;

  private statr = 0; private ctlr1 = CTLR1_RESET; private ctlr2 = 0; private samptr1 = 0; private samptr2 = 0;
  private readonly iofr = [0, 0, 0, 0];
  private wdhtr = MAX; private wdltr = 0; private rsqr1 = 0; private rsqr2 = 0; private rsqr3 = 0; private isqr = 0; private dlyr = 0;
  /** Results: the regular one, the injected ones behind their offset; ALIGN acts when they are read (PA mid.align, PB inj.align-late). */
  private rdata = 0;
  private readonly idata = [0, 0, 0, 0];
  /** What the last calibration takes off every result. */
  private calOffset = 0;

  /** The slot under way: owner, channel, its start and the cycle in which the converter is free again (Infinity: none). */
  private slot = 0; private slotCh = 0; private slotStart = 0; private tDone = Infinity;
  /** Starts that wait for their edge of ADCCLK (or for DLYR), STRT / JSTRT to be set. */
  private tReg = Infinity; private tInj = Infinity; private tCal = Infinity; private tStrt = Infinity; private tJstrt = Infinity;
  /** The regular group: under way, place in the sequence, conversions left of a discontinuous part, STRT is due, started by SWSTART. */
  private regActive = false; private regIdx = 0; private regLeft = 0; private regNew = false; private regSw = false;
  private injActive = false; private injIdx = 0; private injNew = false;
  /** JAUTO started the injected group; switching between the groups then takes a pause. */
  private autoInj = false;
  /** Conversions of a calibration that are left. */
  private calLeft = 0;
  /** The result on its way to the registers: owner, code, channel, place, flags to set, times of the data and of the flags. */
  private outKind = 0; private outRaw = 0; private outCh = 0; private outIdx = 0; private outFlags = 0; private tData = Infinity; private tFlag = Infinity;
  /** Levels of the two trigger lines behind EXTSEL and JEXTSEL. */
  private readonly line = [0, 0];
  private irqHigh = 0;
  /** The clock of the peripheral; what the last read returned (a read without the clock gives it again, PA clock-off); since when it stands. */
  private clk = false; private lastRead = 0; private offAt = 0;

  /** The DMA controller and the request of a regular conversion to its channel; set by the machine. */
  dma: Dma | null = null;
  /** The operational amplifier whose output the channel of its output pin reads, or null (A-057). */
  opa: OpaSource | null = null;
  dmaRequest: ((cycle: number) => void) | null = null;
  /** The ADC was reset: a DMA request of it that nobody served is gone (measured, A-026). */
  dmaDrop: (() => void) | null = null;
  /** Level of a trigger source of a timer (timer 0 = TIM1; source 0 = TRGO, 1…4 = the output of CCx); set by the machine. */
  timerLevel: ((timer: number, source: number) => number) | null = null;

  constructor(
    private readonly ctx: ChipContext,
    private readonly pfic: Pfic,
    private readonly afio: Afio,
    private readonly watch: PinWatch,
    private readonly def: PeriphDesc,
    /** RCC_CFGR0 (ADCPRE [15:11]). */
    private readonly cfgr0: () => number,
  ) {
    super();
    this.name = def.name;
    this.base = def.base;
    this.size = def.size;
    ctx.sched.setHandler(EventKind.ADC_DONE, (cycle) => this.run(cycle));
    watch.onEdge[PinSlot.ADC_REGULAR] = (level, cycle) => this.setLine(0, level, cycle);
    watch.onEdge[PinSlot.ADC_INJECTED] = (level, cycle) => this.setLine(1, level, cycle);
    afio.listeners.push(() => this.selectLines(this.now()));
  }

  // ------------------------------------------------------------------ helpers

  /** Cycle of the access: of the transfer when the DMA is the master, not of the instruction under way. */
  private now(): number {
    const ctx = this.ctx;
    return ctx.busTimeNs !== null ? ctx.time.firstCycleAtOrAfter(ctx.busTimeNs) : ctx.cpu.cycles;
  }

  private div(): number {
    return adcDivider((this.cfgr0() >>> 11) & 31);
  }

  /** The first edge of ADCCLK at or after `cycle`. */
  private edge(cycle: number): number {
    const d = this.div();
    return Math.ceil(cycle / d) * d;
  }

  private on(): boolean {
    return (this.ctlr2 & ADON) !== 0;
  }

  /** Channel number of position `pos` (0-based) of the regular sequence (TRM 9.3.9–9.3.11). */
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

  /** Channel of the injected position `pos`: the sequence begins at JSQ(5 − length) (TRM 9.3.12, PB inj.scan). */
  private injChannel(pos: number): number {
    return (this.isqr >>> (5 * (4 - this.injLen() + pos))) & 31;
  }

  /** The regular group is split into parts of DISCNUM + 1 conversions; not together with JAUTO (PB jauto.disc). */
  private disc(): boolean {
    return (this.ctlr1 & (DISCEN | JAUTO)) === DISCEN;
  }

  /** Cycles of ADCCLK of the sampling time of the slot; a calibration always takes the shortest (PA cal.smp). */
  private sampling(): number {
    const ch = this.slotCh & 15;
    if (this.slot === Slot.CAL) return SAMPLE_CYCLES[0];
    return SAMPLE_CYCLES[(ch < 10 ? this.samptr2 >>> (3 * ch) : this.samptr1 >>> (3 * (ch - 10))) & 7]!;
  }

  /** Voltage of channel `ch` at board time `t`. */
  private voltage(chan: number, t: number): number {
    const vdd = this.ctx.vdd;
    const ch = chan & 15; // PA val.none: 16…31 are 0…15 again
    if (ch === 8) return VREFINT;
    if (ch === 9) return VCAL[(this.ctlr1 >>> 25) & 3]! * vdd;
    if (ch > 9) return vdd / 2; // nothing is connected: the sampling capacitor rests at about half of VDD
    const [port, pin] = this.def.pins[`IN${ch}`]![0]!;
    const out = this.opa?.opaEnabled === true ? this.opa.outputPin() : null;
    if (out !== null && out[0] === port && out[1] === pin) return this.opa!.outputVolts(t); // the pin of the OPA output carries its voltage
    const net = this.ctx.nets.pinNet(this.ctx.index, `P${port}${pin}`);
    return this.ctx.nets.analogVolts(net, t, vdd, this.ctx.index, this.ctx.netSeq.value);
  }

  /** A conversion under way looks at its pin when it is done, at the time its sampling ended (`finish`): the nets it reads, from its beginning on (`HistoryNeeds`). */
  historyNeeds(cycle: number, out: number[]): void {
    if (this.slot === Slot.FREE) return;
    const t = this.ctx.time.timeOf(Math.min(cycle, this.slotStart));
    for (const n of convertedNets(this.ctx, this.def.pins[`IN${this.slotCh & 15}`]?.[0] ?? null, this.opa)) out.push(n.id, t);
  }

  private code(volts: number): number {
    const c = Math.round((volts / this.ctx.vdd) * MAX);
    return c < 0 ? 0 : c > MAX ? MAX : c;
  }

  /** The code behind the correction of the calibration; the upper end of the range stays (PA val.calvol). */
  private corrected(raw: number): number {
    return raw === MAX ? MAX : Math.max(0, raw - this.calOffset);
  }

  // ------------------------------------------------------------------- events

  /**
   * One event for the earliest of the waiting times. What happens at an edge of ADCCLK is worked out one cycle later, so that a write in the very cycle of the edge still counts
   * (PB inj.in-regular.4: an injected start in the last cycle of a conversion). The data need no event, `read32` looks at `tData` itself.
   */
  private plan(): void {
    this.ctx.sched.cancel(EventKind.ADC_DONE);
    if (!this.clk) return;
    const t = Math.min(Math.min(this.tDone, this.tReg, this.tInj, this.tCal) + 1, this.tStrt, this.tJstrt, this.tFlag);
    if (t !== Infinity) this.ctx.sched.schedule(t, EventKind.ADC_DONE);
  }

  /** Everything that is due at `cycle`. An injected start comes before the end of a regular conversion (which it still aborts, PB inj.in-regular), a regular one after it. */
  private run(cycle: number): void {
    if (this.tFlag <= cycle) { this.deliver(); this.tFlag = Infinity; this.flags(cycle); }
    if (this.tInj < cycle) { const t = this.tInj; this.tInj = Infinity; this.beginInjected(t); }
    if (this.tDone < cycle) { const t = this.tDone; this.tDone = Infinity; this.finish(t); }
    if (this.tCal < cycle) { const t = this.tCal; this.tCal = Infinity; this.calLeft = this.slot === Slot.FREE ? 2 : 1; if (this.slot === Slot.FREE) this.next(t); }
    if (this.tReg < cycle) { const t = this.tReg; this.tReg = Infinity; this.beginRegular(t); }
    if (this.tStrt <= cycle) { this.tStrt = Infinity; this.statr |= STRT; this.ctlr2 &= ~SWSTART; }
    if (this.tJstrt <= cycle) { this.tJstrt = Infinity; this.statr |= JSTRT; this.ctlr2 &= ~JSWSTART; }
    this.plan();
  }

  private beginRegular(cycle: number): void {
    if (this.regActive) return; // busy: the start is lost (PA again.sw)
    this.regActive = true;
    this.regNew = true;
    if (!this.disc()) this.regIdx = 0;
    this.regLeft = ((this.ctlr1 >>> 13) & 7) + 1;
    if (this.slot === Slot.FREE) this.next(cycle);
    else if (this.slot === Slot.CAL) this.markStart(cycle, true); // it takes part in the conversion of the calibration (PA cal.start-in-cal)
  }

  private beginInjected(cycle: number): void {
    if (this.injActive) return; // PB inj.again
    this.injActive = true;
    this.injNew = true;
    this.autoInj = false;
    if ((this.ctlr1 & JDISCEN) === 0) this.injIdx = 0;
    if (this.slot === Slot.REGULAR) {
      // the conversion under way is thrown away and comes again after the group (TRM 9.2.4, PB inj.in-regular, inj.in-scan)
      this.slot = Slot.FREE;
      this.tDone = Infinity;
    }
    if (this.slot === Slot.FREE) this.next(cycle);
  }

  /** The converter is free from `cycle` on: who is next? `pause`: a switch between the groups by JAUTO takes one cycle of ADCCLK more, with ADCPRE = /2 two (TRM 9.2.4, PB jauto.gap). */
  private next(cycle: number, pause = false): void {
    const d = this.div();
    const start = cycle + (pause ? (d === 2 ? 2 : 1) * d : 0);
    if (this.calLeft > 0) {
      this.slot = Slot.CAL;
      this.slotCh = 9;
    } else if (this.injActive) {
      this.slot = Slot.INJECTED;
      this.slotCh = this.injChannel(this.injIdx);
    } else if (this.regActive) {
      this.slot = Slot.REGULAR;
      this.slotCh = this.regChannel(this.regIdx);
    } else {
      this.slot = Slot.FREE;
      return;
    }
    this.slotStart = start;
    if (this.slot !== Slot.CAL) this.markStart(start, this.slot === Slot.REGULAR);
    this.tDone = start + (this.sampling() + CONV_CYCLES) * d;
  }

  /** STRT or JSTRT one cycle of ADCCLK behind the first conversion of a group. */
  private markStart(cycle: number, regular: boolean): void {
    const t = cycle + this.div() + STRT_DELAY;
    if (regular && this.regNew) { this.regNew = false; this.tStrt = t; }
    if (!regular && this.injNew) { this.injNew = false; this.tJstrt = t; }
  }

  /** The converter is done with the slot at `cycle`: the result leaves for the registers, the next conversion begins. */
  private finish(cycle: number): void {
    const d = this.div();
    const kind = this.slot;
    // edges up to the end of the sampling count
    const raw = this.code(this.voltage(this.slotCh, this.ctx.time.timeOf(this.slotStart + (this.sampling() + 1) * d)));
    this.outKind = kind;
    this.outRaw = raw;
    this.outCh = this.slotCh;
    this.outFlags = 0;
    this.tData = cycle + d + DATA_DELAY;
    this.tFlag = this.tData + FLAG_DELAY;
    this.slot = Slot.FREE;
    let pause = false;
    if (kind === Slot.CAL) this.calLeft--;
    if (kind === Slot.REGULAR || (kind === Slot.CAL && this.regActive && !this.regNew)) pause = this.finishRegular();
    else if (kind === Slot.INJECTED) pause = this.finishInjected();
    this.next(cycle, pause);
  }

  /** The place of the regular group after a conversion; returns whether JAUTO changes the group now. */
  private finishRegular(): boolean {
    const disc = this.disc();
    if (((this.ctlr1 & SCAN) !== 0 || disc) && this.regIdx < this.regLen() - 1) {
      this.regIdx++;
      if (disc && --this.regLeft <= 0) this.regActive = false; // the next start goes on from here (PA disc)
      return false;
    }
    this.outFlags |= EOC;
    const sequence = (this.ctlr1 & SCAN) !== 0 || disc;
    if (sequence) this.regIdx = 0; // without SCAN a continuous mode stays at its channel (PA cont.scan-off)
    this.regActive = (this.ctlr2 & CONT) !== 0 && !disc; // PA disc.cont
    if ((this.ctlr1 & JAUTO) === 0) return false;
    this.injActive = this.injNew = this.autoInj = true;
    this.injIdx = 0;
    return true;
  }

  private finishInjected(): boolean {
    this.outIdx = this.injIdx;
    const single = (this.ctlr1 & JDISCEN) !== 0;
    if (((this.ctlr1 & SCAN) !== 0 || single) && this.injIdx < this.injLen() - 1) {
      this.injIdx++;
      if (single) this.injActive = false; // one at a time, DISCNUM does not count (PB jdisc)
      return false;
    }
    this.outFlags |= EOC | JEOC; // PB inj.time
    this.injIdx = 0;
    const auto = this.autoInj;
    this.autoInj = false;
    // CONT repeats the group unless a regular conversion waits (PB inj.cont, inj.cont-both)
    this.injActive = !auto && !single && (this.ctlr2 & CONT) !== 0 && !this.regActive;
    return auto;
  }

  /** The result reaches its register (once). */
  private deliver(): void {
    if (this.tData === Infinity) return;
    this.tData = Infinity;
    if (this.outKind === Slot.CAL) { if (this.calLeft === 0) this.rdata = this.outRaw; } // the first conversion leaves nothing (PA cal.data)
    else if (this.outKind === Slot.REGULAR) this.rdata = this.corrected(this.outRaw);
    else this.idata[this.outIdx] = this.corrected(this.outRaw) - this.iofr[this.outIdx]!;
  }

  private flags(cycle: number): void {
    const kind = this.outKind;
    if (kind === Slot.CAL && this.calLeft === 0 && (this.ctlr2 & CAL) !== 0) {
      this.ctlr2 &= ~CAL;
      this.calOffset = Math.max(0, this.outRaw - Math.round(((((this.ctlr1 >>> 25) & 3) + 1) / 4) * MAX));
    }
    // the watchdog compares the corrected code, before the offset and the alignment, with the thresholds as they are now (PB awd.value, awd.threshold-late)
    const enabled = kind === Slot.REGULAR ? AWDEN : kind === Slot.INJECTED ? JAWDEN : 0;
    if ((this.ctlr1 & enabled) !== 0 && ((this.ctlr1 & AWDSGL) === 0 || this.outCh === (this.ctlr1 & 31))) {
      // and every guarded conversion decides the flag anew: one inside of the thresholds clears it (PB awd.sticky, awd.scan)
      const v = this.corrected(this.outRaw);
      if (v > this.wdhtr || v < this.wdltr) this.statr |= AWD;
      else this.statr &= ~AWD;
    }
    this.statr |= this.outFlags;
    if (kind === Slot.REGULAR && (this.ctlr2 & DMA) !== 0) this.dmaRequest?.(cycle);
    this.updateIrq();
  }

  // ------------------------------------------------------------------ starts

  /** A start of the regular (0) or the injected group (1) at `cycle`; `delayed`: DLYR may hold it back. */
  private request(group: 0 | 1, cycle: number, delayed: boolean): void {
    if (!this.on() || !this.clk || (group === 0 ? this.tReg : this.tInj) !== Infinity) return; // a second one while the first waits is lost (PB delay.again)
    const wait = delayed && ((this.dlyr & DLYSRC) !== 0 ? 1 : 0) === group ? (this.dlyr & 0x1ff) * this.div() : 0;
    const t = this.edge(cycle) + wait;
    if (group === 0) this.tReg = t;
    else this.tInj = t;
    this.plan();
  }

  /** The trigger line of a group has the level `level` from `cycle` on. */
  private setLine(group: 0 | 1, level: number, cycle: number): void {
    if (this.line[group] === level) return;
    this.line[group] = level;
    if (level === 0 || (this.ctlr2 & (group === 0 ? EXTTRIG : JEXTTRIG)) === 0) return;
    if (group === 0) this.regSw = false;
    this.request(group, cycle, true);
  }

  /** A source of a timer changed its level (`Tim.onLevel`). */
  onTimerLevel(timer: number, source: number, level: number, cycle: number): void {
    for (const group of [0, 1] as const) {
      const s = (group === 0 ? REGULAR_SOURCES : INJECTED_SOURCES)[this.selected(group)];
      if (s !== undefined && s[0] === timer && s[1] === source) this.setLine(group, level, source === 0 ? cycle + 1 : cycle); // TRGO is a cycle late (PB trig.time)
    }
  }

  private selected(group: 0 | 1): number {
    return (this.ctlr2 >>> (group === 0 ? 17 : 12)) & 7;
  }

  /** EXTSEL, JEXTSEL or the mapping of the trigger pins may have changed: the lines follow. */
  private selectLines(cycle: number): void {
    for (const group of [0, 1] as const) {
      const sel = this.selected(group);
      const slot = group === 0 ? PinSlot.ADC_REGULAR : PinSlot.ADC_INJECTED;
      let level = 0;
      if (sel === SEL_PIN && this.clk) {
        // AFIO_PCFR1 ADC_ETRGREG_RM (bit 18) and ADC_ETRGINJ_RM (bit 17), PB pin.*. A pin in the analog mode does not trigger (measured from PC2 driven by
        // another chip: probe_link adc.pc2-analog, docs/PRUZKUM-PERIFERII.md 9 E2); the mode is looked at when the trigger is selected
        const [port, pin] = this.def.pins[group === 0 ? 'ETRGREG' : 'ETRGINJ']![this.afio.mapping(this.def)]!;
        if (this.ctx.ports[port].pinMode(pin) === 'analog') this.watch.watch(slot, null);
        else level = this.watch.watch(slot, this.ctx.nets.pinNet(this.ctx.index, `P${port}${pin}`));
      } else {
        this.watch.watch(slot, null);
        const s = (group === 0 ? REGULAR_SOURCES : INJECTED_SOURCES)[sel];
        if (s !== undefined) level = this.timerLevel?.(s[0], s[1]) ?? 0;
      }
      this.setLine(group, level, cycle);
    }
  }

  // ------------------------------------------------------------ interrupts

  private updateIrq(): void {
    const s = this.statr;
    const e = this.ctlr1;
    const h = ((s & EOC) !== 0 && (e & EOCIE) !== 0) || ((s & AWD) !== 0 && (e & AWDIE) !== 0) || ((s & JEOC) !== 0 && (e & JEOCIE) !== 0) ? 1 : 0;
    if (h === 1 && this.irqHigh === 0) this.pfic.setPending(this.def.irq['GLOBAL']!);
    this.irqHigh = h;
  }

  onInterruptReturn(irq: number): void {
    if (irq !== this.def.irq['GLOBAL']!) return;
    this.irqHigh = 0;
    this.updateIrq();
  }

  // ------------------------------------------------------------------- bus

  /** CTLR2 with a trigger from a pin (EXTSEL or JEXTSEL = 110, now or before; a narrow write goes to all parts): the line starts with the level of the pin (docs/CAUSAL.md rule 5). */
  touchesInputs(offset: number, width: number, value: number): boolean {
    if ((offset & ~3) !== 0x08) return false;
    const pin = (v: number): boolean => ((v >>> 17) & 7) === SEL_PIN || ((v >>> 12) & 7) === SEL_PIN;
    return width < 4 || pin(value) || pin(this.ctlr2);
  }

  private checkClock(): void {
    if (this.clk) return;
    this.ctx.warn('W-CLK', 'ADC1 accessed while its clock is disabled (RCC_APB2PCENR.ADC1EN)');
    if (this.ctx.strict) this.ctx.bus.status = BusStatus.FAULT;
  }

  /** The clock enable bit in the RCC may have changed: without its clock the ADC stands and goes on later (PA clock-off). */
  onClockGate(): void {
    const on = this.ctx.clockOn(this.def);
    if (on === this.clk) return;
    const cycle = this.ctx.cpu.cycles;
    this.clk = on;
    if (!on) this.offAt = cycle;
    else {
      const d = this.div();
      const shift = Math.ceil((cycle - this.offAt) / d) * d;
      this.slotStart += shift;
      this.tDone += shift; this.tReg += shift; this.tInj += shift; this.tCal += shift; this.tStrt += shift; this.tJstrt += shift; this.tData += shift; this.tFlag += shift;
    }
    this.selectLines(cycle);
    this.plan();
  }

  peek32(off: number): number {
    const left = (this.ctlr2 & ALIGN) !== 0;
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
      case 0x3c: case 0x40: case 0x44: case 0x48: return (this.idata[(off - 0x3c) >> 2]! << (left ? 5 : 0)) & 0xffff; // bit 15 is the sign (PB inj.align)
      case 0x4c: return left ? this.rdata << 6 : this.rdata;
      case 0x50: return this.dlyr;
      default: return 0;
    }
  }

  read32(off: number): number {
    this.checkClock();
    if (!this.clk) return this.lastRead;
    if (this.tData <= this.now()) this.deliver();
    const v = this.peek32(off);
    if ((off & ~3) === 0x4c) { this.statr &= ~EOC; this.updateIrq(); } // any width (PA eoc.clear)
    this.lastRead = v;
    return v;
  }

  /** A byte or halfword is written to all parts of the register (PA regs.byte). */
  override write8(off: number, value: number): void {
    this.write32(off, Math.imul(value & 0xff, 0x01010101));
  }
  override write16(off: number, value: number): void {
    this.write32(off, Math.imul(value & 0xffff, 0x00010001));
  }

  write32(off: number, value: number): void {
    this.checkClock();
    if (!this.clk) return;
    const v = value >>> 0;
    const cycle = this.now();
    switch (off & ~3) {
      case 0x00: this.statr &= v; this.updateIrq(); break; // the flags clear by writing 0 (PA statr.write)
      case 0x04: this.ctlr1 = v & CTLR1_MASK; this.updateIrq(); break;
      case 0x08: this.writeCtlr2(v, cycle); break;
      case 0x0c: this.samptr1 = v & 0x00ffffff; this.resample(cycle); break;
      case 0x10: this.samptr2 = v & 0x3fffffff; this.resample(cycle); break;
      case 0x14: case 0x18: case 0x1c: case 0x20: this.iofr[(off - 0x14) >> 2] = v & MAX; break;
      case 0x24: this.wdhtr = v & MAX; break;
      case 0x28: this.wdltr = v & MAX; break;
      case 0x2c: this.rsqr1 = v & 0x00ffffff; this.restart(cycle); break;
      case 0x30: this.rsqr2 = v & 0x3fffffff; this.restart(cycle); break;
      case 0x34: this.rsqr3 = v & 0x3fffffff; this.restart(cycle); break;
      case 0x38: this.isqr = v & 0x003fffff; break;
      case 0x50: this.dlyr = v & MAX; break;
      default: break; // the data registers cannot be written (PA regs.ones, rdatar.write)
    }
  }

  /** The sampling time changed: it counts from the start of the conversion under way (PA mid.samptr2). */
  private resample(cycle: number): void {
    if (this.slot === Slot.FREE) return;
    this.tDone = Math.max(this.slotStart + (this.sampling() + CONV_CYCLES) * this.div(), cycle);
    this.plan();
  }

  /** A write to RSQRx starts the sequence anew, whatever is written (TRM 9.2.2.3 note, PA mid.rsqr*, scan.rsqr*). */
  private restart(cycle: number): void {
    if (!this.regActive) return;
    if (this.slot === Slot.REGULAR && this.tStrt !== Infinity) this.slotCh = this.regChannel(this.regIdx); // not begun yet: only the channel is another
    else {
      this.regIdx = 0;
      this.regLeft = ((this.ctlr1 >>> 13) & 7) + 1;
      if (this.slot !== Slot.REGULAR) return;
      this.next(this.edge(cycle));
    }
    this.plan();
  }

  private writeCtlr2(value: number, cycle: number): void {
    const v = value & CTLR2_MASK;
    const was = this.ctlr2;
    this.ctlr2 = v | (was & CAL); // CAL is only cleared by the end of the calibration (PA cal.off)
    const sel = this.selected(0);
    if (!this.on()) {
      // power down: the conversion under way ends, the flags stay (TRM 9.2.2.1, PA off.sr)
      this.stop();
      this.selectLines(cycle);
      return;
    }
    this.selectLines(cycle);
    if ((v & SWSTART) === 0 && sel !== SEL_SOFTWARE && this.regSw && this.slot === Slot.REGULAR && this.tStrt !== Infinity) {
      // SWSTART is taken back before the conversion has begun (PA mid.extsel)
      this.regActive = false;
      this.slot = Slot.FREE;
      this.tDone = this.tStrt = Infinity;
    }
    if ((was & ADON) !== 0 && v === was && (value & RSTCAL) === 0) { this.regSw = false; this.request(0, cycle + 1, false); } // TRM 9.3.3 note, PA start.extsel; one cycle later than SWSTART
    if ((v & SWSTART) !== 0 && sel === SEL_SOFTWARE) {
      // a conversion under way: the start is lost and the bit reads 0 at once (PA start.c2-lost); it can still be in time for the end (PA again.last)
      if (this.regActive && this.slot === Slot.REGULAR) this.ctlr2 &= ~SWSTART;
      this.regSw = true;
      this.request(0, cycle, false);
    }
    if ((v & JSWSTART) !== 0 && this.selected(1) === SEL_SOFTWARE) this.request(1, cycle, true);
    if ((v & CAL) !== 0 && (was & CAL) === 0) {
      if (((this.ctlr1 >>> 25) & 3) === 0) this.ctx.warn('W-ADC', 'ADC1: calibration with CTLR1.CALVOL = 00 (a write to CTLR1 without the bits 26:25 clears them): every result is about 100 codes too low until a calibration with CALVOL = 01 or 10');
      this.tCal = this.edge(cycle);
    }
    this.plan();
    this.dma?.poke();
  }

  /** No conversion is under way or waits. */
  private stop(): void {
    this.slot = Slot.FREE;
    this.tDone = this.tReg = this.tInj = this.tCal = this.tStrt = this.tJstrt = this.tData = this.tFlag = Infinity;
    this.regActive = this.regNew = this.regSw = this.injActive = this.injNew = this.autoInj = false;
    this.regIdx = this.regLeft = this.injIdx = this.calLeft = 0;
    this.ctx.sched.cancel(EventKind.ADC_DONE);
  }

  reset(): void {
    this.dmaDrop?.();
    this.statr = this.ctlr2 = this.samptr1 = this.samptr2 = this.wdltr = this.rsqr1 = this.rsqr2 = this.rsqr3 = this.isqr = this.dlyr = this.rdata = this.calOffset = 0;
    this.ctlr1 = CTLR1_RESET;
    this.wdhtr = MAX;
    this.iofr.fill(0);
    this.idata.fill(0);
    this.stop();
    this.slotCh = this.slotStart = this.outKind = this.outRaw = this.outCh = this.outIdx = this.outFlags = this.irqHigh = 0;
    this.line.fill(0);
    this.watch.watch(PinSlot.ADC_REGULAR, null);
    this.watch.watch(PinSlot.ADC_INJECTED, null);
    this.clk = this.ctx.clockOn(this.def);
    this.line[0] = this.timerLevel?.(0, 0) ?? 0;
    this.line[1] = this.timerLevel?.(0, 3) ?? 0;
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
    this.dlyr = a.num('dlyr', this.dlyr);
    this.rdata = a.num('rdata', this.rdata);
    this.calOffset = a.num('calOffset', this.calOffset);
    a.f64s('iofr', this.iofr);
    a.f64s('idata', this.idata);
    a.f64s('line', this.line);
    this.slotStart = a.num('slotStart', this.slotStart);
    this.tDone = a.num('tDone', this.tDone);
    this.tReg = a.num('tReg', this.tReg);
    this.tInj = a.num('tInj', this.tInj);
    this.tCal = a.num('tCal', this.tCal);
    this.tStrt = a.num('tStrt', this.tStrt);
    this.tJstrt = a.num('tJstrt', this.tJstrt);
    this.tData = a.num('tData', this.tData);
    this.tFlag = a.num('tFlag', this.tFlag);
    this.offAt = a.num('offAt', this.offAt);
    this.lastRead = a.num('lastRead', this.lastRead);
    this.outRaw = a.num('outRaw', this.outRaw);
    this.slot = a.i8('slot', this.slot);
    this.slotCh = a.i8('slotCh', this.slotCh);
    this.regIdx = a.i8('regIdx', this.regIdx);
    this.regLeft = a.i8('regLeft', this.regLeft);
    this.injIdx = a.i8('injIdx', this.injIdx);
    this.calLeft = a.i8('calLeft', this.calLeft);
    this.outKind = a.i8('outKind', this.outKind);
    this.outCh = a.i8('outCh', this.outCh);
    this.outIdx = a.i8('outIdx', this.outIdx);
    this.outFlags = a.i8('outFlags', this.outFlags);
    this.irqHigh = a.i8('irqHigh', this.irqHigh);
    this.regActive = a.bool('regActive', this.regActive);
    this.regNew = a.bool('regNew', this.regNew);
    this.regSw = a.bool('regSw', this.regSw);
    this.injActive = a.bool('injActive', this.injActive);
    this.injNew = a.bool('injNew', this.injNew);
    this.autoInj = a.bool('autoInj', this.autoInj);
    this.clk = a.bool('clk', this.clk);
  }
}
