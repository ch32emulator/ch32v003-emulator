// TIM1 (advanced-control, TRM chapter 10) and TIM2 (general-purpose, TRM chapter 11); ZADANI.md §5.2 bod 3, §6.4, §8.3.
// Registers (16 bit at a stride of 4): CTLR1 +0x00, CTLR2 +0x04, SMCFGR +0x08, DMAINTENR +0x0C, INTFR +0x10, SWEVGR +0x14, CHCTLR1 +0x18,
// CHCTLR2 +0x1C, CCER +0x20, CNT +0x24, PSC +0x28, ATRLR +0x2C, RPTCR +0x30 (TIM1), CH1CVR…CH4CVR +0x34…0x40, BDTR +0x44 (TIM1),
// DMACFGR +0x48, DMAADR +0x4C. The programming model is that of the STM32F1 timers (the TRM chapters follow it; differences are
// the CH32 additions CAPLVL / TMR_CAP_OV_EN of CTLR1).
//
// WHAT THE CHIP DOES was measured with firmware/probe_tim_a and probe_tim_b on two CH32V003 (calibration/2026-12-16, A-040, A-041,
// docs/TIM.md); "PA" and "PB" below name the lines of the two probes. It differs from the STM32F1 and from the TRM in several places.
//
// COUNTER (§5.2 bod 3: nothing ticks per cycle). With the internal clock the counter is a pure function of the cycle counter:
// CNT = `cnt` at the cycle `base`, one step per `psc + 1` cycles (PCLK = HCLK, TRM 3.4.1: the timers are on the AHB clock).
// The timeline of the timer is the set of INTERESTING TICKS: the update tick (overflow / underflow / turn of the center-aligned
// count), the tick at which CNT equals the compare value of a channel in output mode and the first tick behind a write that changes
// an output (`dirty`). Between them nothing happens, so one scheduler event `TIM_RUN` is planned for the next of them (and of the
// items below); it runs the timeline up to its cycle (`process`). Every register access first runs the timeline up to the cycle of the
// access, so reads see the exact state and the order of events is the same whatever the scheduler is.
//
// DELAYS inside the timer (cycles; t = the tick, c = the cycle of the access, e = the edge behind the synchronizer and the filter):
//   a read shows the state of the cycle before it (`snap`); UIF at t, CCxIF at t + 1 (`late`); UG of a running counter at c + 1;
//   ATRLR and CHxCVR without preload, OCxM of TIM1: from the tick c + 2 on, OCxM of TIM2: from c + 1 on; slave controller at e + 1 (+3
//   with MSM), encoder step and the result of a capture (the value is CNT at e) at e + 2; TRGO reaches the other timer 2 cycles later.
//
// OUTPUTS: OCxREF is evaluated only by a tick of the counter, when CEN is set and by UG of a running counter; while the counter stands
// a new mode or compare value does nothing (PA write.mode0, static.pwm0). The pin level comes from OCxREF, the polarity CCxP / CCxNP, the
// enables CCxE / CCxNE and (TIM1) MOE, OSSR, OISx, with the dead-time generator when both outputs of a channel are enabled (TRM
// 10.3.5–10.3.7, 10.4.18). The level is driven on the pin as an alternate function (`Gpio.setAfLevel`) at the exact cycle (edges only). The
// pins of TIM1 are driven low while the output is off, those of TIM2 float, and so do all of them without the clock of the timer (PA off-pins).
//
// INPUTS are SENSITIVE INPUTS (§6.4 pravidlo 2): TI1…TI4 (capture, encoder, trigger), ETR (external clock, trigger, clearing of OCxREF) and
// BKIN. The timer derives their edges itself from the HISTORY of the pin nets (pravidlo 4, like EXTI): `advanceInputs` examines the
// changes, applies the digital filter ICxF / ETF (an output change needs N equal samples in a row), queues the edges at (cycle of
// the edge + input synchronizer, A-040) and `plan` schedules the next look (TIM_PLAN). The semantic lookahead is 0: a capture or an
// encoder step can follow an edge within the synchronizer delay (§6.4 table).
//
// Not emulated (warning `W-TIM`): CAPLVL (no effect found on the chip either). MSM delays the slave only (the master half has no effect on the chip).
import { BusStatus } from '../bus/bus';
import { Peripheral32 } from '../bus/peripheral';
import type { Net } from '../nets/netset';
import type { SensitiveInput, SensitiveSource } from '../nets/sensitive';
import { EventKind } from './context';
import type { ChipContext } from './context';
import { AF_HIGH_Z, AfSource } from './gpio';
import type { Afio } from './afio';
import type { PeriphDesc, Pin } from '../chips/chip';
import type { Pfic } from './pfic';
import type { StateArchive } from '../snapshot/state';

// CTLR1 (TRM 10.4.1)
const CEN = 1 << 0;
const UDIS = 1 << 1;
const URS = 1 << 2;
const OPM = 1 << 3;
const DIR = 1 << 4;
const CMS = 3 << 5;
const ARPE = 1 << 7;
const CAP_OV_EN = 1 << 14;
const CAPLVL = 1 << 15;
// CTLR2 (10.4.2)
const CCPC = 1 << 0;
const CCUS = 1 << 2;
const CCDS = 1 << 3;
const TI1S = 1 << 7;
// SMCFGR (10.4.3)
const MSM = 1 << 7;
const ECE = 1 << 14;
const ETP = 1 << 15;
/** Delay added by MSM to every action of the slave controller (PB slave.trigger-msm, slave.reset-msm). */
const MSM_CYCLES = 3;
// INTFR (10.4.5) and DMAINTENR (10.4.4)
const UIF = 1 << 0;
const COMIF = 1 << 5;
const TIF = 1 << 6;
const BIF = 1 << 7;
const FLAG_MASK_ADV = 0x1ffff & ~(1 << 8) & ~(0x7 << 13);
const FLAG_MASK_GEN = (1 << 0) | (0xf << 1) | (1 << 6) | (0xf << 9);
// BDTR (10.4.18)
const OSSR = 1 << 11;
const BKE = 1 << 12;
const BKP = 1 << 13;
const AOE = 1 << 14;
const MOE = 1 << 15;
/** Delay of an input edge up to the timer (2 flip-flops of the input synchronizer, A-040; ≥ 2 so that the look at the history precedes it). */
const INPUT_SYNC_CYCLES = 2;

/** Inputs of the edge scanner: TI1…TI4 = 0…3, ETR = 4, BKIN = 5. */
const IN_ETR = 4;
const IN_BKIN = 5;
const INPUTS = 6;

// Items of the queue `edges` behind the six inputs: actions of the timer that follow their cause some cycles later, in this order within a cycle.
const OP_ITR = 6; // level of the trigger output of the other timer
const OP_GATE = 7; // gated mode: level of the gate
const OP_SLAVE = 8; // the slave controller acts on TRGI (level)
const OP_CLOCK = 9; // a step of the external clock 2
const OP_ENC = 10; // an edge of the encoder: bit 0 up, bit 1 it counts
const OP_UG = 11;
const OP_LOAD = 12; // registers without preload take effect
const OP_MOE = 13; // automatic output enable
const OP_CAP = 16; // + channel: the captured value

/** Codes of an output (`outCode`): released, driven 0 / 1, or the level of a switched-off output, which gives way to another peripheral. */
const OUT_NONE = -1;
const OUT_WEAK = 2; // + level
const OUT_FLOAT = 4;

/** Input filter ICxF / ETF (TRM 10.4.3, 10.4.7): [sampling divider relative to fDTS (0: fCK_INT), N equal samples in a row]. */
const FILTER: ReadonlyArray<readonly [number, number]> = [
  [1, 1], [0, 2], [0, 4], [0, 8], [2, 6], [2, 8], [4, 6], [4, 8], [8, 6], [8, 8], [16, 5], [16, 6], [16, 8], [32, 5], [32, 6], [32, 8],
];

/** Trigger and DMA request sources of a timer (the DMA of M12 maps them to channels, TRM table 8-2). */
export const TimDma = { UP: 0, CC1: 1, CC2: 2, CC3: 3, CC4: 4, COM: 5, TRIG: 6 } as const;

export class Tim extends Peripheral32 implements SensitiveSource {
  readonly name: string;
  readonly base: number;
  readonly size: number;
  /** The other timer (ITR wiring: TIM1.TRGO → TIM2.ITR0, TIM2.TRGO → TIM1.ITR1, TRM table 10-2). */
  peer: Tim | null = null;
  /** DMA request of the timer (source of `TimDma`) at a cycle; wired by the DMA controller (M12). */
  onDmaRequest: ((source: number, cycle: number) => void) | null = null;
  /** The timer was reset: a DMA request of it that nobody served is gone (measured, A-026). */
  onDmaDrop: (() => void) | null = null;
  /** The timer produced a compare match / TRGO event that the ADC of the CH32V00x uses as a trigger (source: 1…4 = CCx, 0 = TRGO). */
  onTrigger: ((source: number, cycle: number) => void) | null = null;
  /** TRGO (0) or the output of channel x (1…4) changed its level at `cycle`: the trigger lines of the ADC of the CH32V003 (PB trig.* of probe_adc_b). */
  onLevel: ((source: number, level: number, cycle: number) => void) | null = null;

  private readonly adv: boolean;
  private readonly n: number;
  private readonly runKind: number;
  private readonly planKind: number;

  private ctlr1 = 0; private ctlr2 = 0; private smcfgr = 0; private dmainter = 0; private intfr = 0;
  private chctlr1 = 0; private chctlr2 = 0; private ccer = 0;
  private pscReg = 0; private arrReg = 0; private rptcr = 0; private bdtr = 0; private dmacfgr = 0;
  private readonly ccrReg = [0, 0, 0, 0];
  // what is in effect: shadow registers (PSC, ATRLR, CHxCVR, repetition counter) and the control bits with their delay or preload (CCPC)
  private pscAct = 0; private arrAct = 0; private repCnt = 0;
  private readonly ccrAct = [0, 0, 0, 0];
  private readonly ocmAct = new Int8Array(4);
  private ccerAct = 0;
  /** LOCK of BDTR: taken by the first write of BDTR after a reset, whatever it says (PB lock 0). */
  private locked = false;

  /** The clock of the timer is on (RCC_APBxPCENR). */
  private clk = false;
  /** The value of the last read: what a read returns while the clock is off (PA clock-off). */
  private lastRead = 0;

  private cnt = 0;
  /** Cycle of the last counter step while the internal clock runs (the prescaler phase starts here). */
  private baseCycle = 0;
  /** 1: counting down (CTLR1.DIR). */
  private dir = 0;
  /** Prescaler counter while the internal clock stands, and of an external clock: it survives a stop (PA resume). */
  private pscCnt = 0;
  /** Gated mode: the gate is open. */
  private gate = false;
  /** The outputs have to be evaluated by the next tick (a write of a mode, a compare value or CNT). */
  private dirty = false;
  /** Compare flags that are set at the cycle `lateAt` (one cycle behind the tick). */
  private lateAt = Infinity;
  private lateMask = 0;

  private readonly ref = [0, 0, 0, 0];
  /** OCxREF held low by ETR until the next update (OCxCE), one bit per channel. */
  private clr = 0;
  /** OCxREF held at its compare level by the fast enable (OCxFE) until the next match or update, one bit per channel. */
  private fast = 0;
  /** Channels whose next capture follows an update event (TMR_CAP_OV_EN), one bit per channel. */
  private ovf = 0;
  /** Outputs of the dead-time generator: OCx_DT and OCxN_DT. */
  private readonly dtMain = [0, 0, 0, 0];
  private readonly dtComp = [1, 1, 1, 1];
  /** Pending dead-time application per output (index 2·ch + (0 main, 1 complement)): cycle (Infinity: none) and level. */
  private readonly dtAt = new Array<number>(8).fill(Infinity);
  private readonly dtLv = new Array<number>(8).fill(0);
  /** What the timer does with the pin of each output (index ch; 4 + ch for the complementary): `OUT_*`. */
  private readonly outCode = new Int8Array(8).fill(OUT_NONE);
  /** Levels of the outputs of the channels as the ADC sees them (`onLevel`). */
  private readonly outLevel = new Uint8Array(4);

  // inputs: level the timer has processed, position and level of the scan of the pin, net
  private readonly inLevel = new Int8Array(INPUTS).fill(-1);
  private readonly inScan = new Float64Array(INPUTS);
  private readonly inNet = new Int32Array(INPUTS).fill(-1);
  private readonly rawLevel = new Int8Array(INPUTS).fill(0);
  // digital filter: its output, the sample at which the output changes (Infinity: none), the change that was interrupted and when
  private readonly fOut = new Int8Array(INPUTS).fill(0);
  private readonly fPend = new Float64Array(INPUTS).fill(Infinity);
  private readonly fHold = new Float64Array(INPUTS).fill(Infinity);
  private readonly fBreak = new Float64Array(INPUTS);
  /** The sampling clocks of the filters count from the reset of the timer. */
  private sampleBase = 0;
  /** Accepted input edges and delayed actions, sorted: triples (cycle, input or `OP_*`, level or value). */
  private edges: number[] = [];
  private readonly icCount = [0, 0, 0, 0];
  private etrCount = 0;
  private trgiLevel = 0;
  /** Level of the trigger output TRGO. */
  private trgo = 0;
  /** DMA burst (DMACFGR): the register of the next access by the DMA, and the request that started the burst. */
  private burst = 0;
  private burstSource = 0;
  private readonly high = [0, 0, 0, 0];
  private remap = 0;
  /** The net of the LSI (CH32V003, set by the machine) and whether it is the input of CH1. */
  lsi: Net | null = null;
  private lsiIn = false;
  private readonly af: number;
  private readonly irqs: readonly number[];

  /** The registers as they were before the cycle `snapAt` changed them: INTFR, CNT, CTLR1, BDTR, CH1CVR … CH4CVR. */
  private snapAt = -1;
  /** Cycle of the item or access being carried out (no state: set before it is used). */
  private at = 0;
  private readonly snap = new Float64Array(8);

  constructor(
    private readonly ctx: ChipContext,
    private readonly pfic: Pfic,
    private readonly afio: Afio,
    private readonly def: PeriphDesc,
  ) {
    super();
    this.name = def.name;
    this.base = def.base;
    this.size = def.size;
    this.adv = def.variant === 'advanced';
    this.af = this.adv ? AfSource.TIM1 : AfSource.TIM2;
    this.n = def.params['unit']!;
    this.runKind = [EventKind.TIM1_RUN, EventKind.TIM2_RUN][this.n]!;
    this.planKind = [EventKind.TIM1_PLAN, EventKind.TIM2_PLAN][this.n]!;
    this.irqs = this.adv ? [def.irq['BRK']!, def.irq['UP']!, def.irq['TRG_COM']!, def.irq['CC']!] : [def.irq['GLOBAL']!];
    ctx.sched.setHandler(this.runKind, (cycle) => { this.process(cycle); this.replan(); });
    ctx.sched.setHandler(this.planKind, (cycle) => this.onPlan(cycle));
    afio.listeners.push(() => this.applyRemap());
  }

  // ------------------------------------------------------------------ helpers

  private warnUnsupported(what: string): void {
    this.ctx.warn('W-TIM', `${this.name}: ${what} is not emulated`);
  }

  private chctl(ch: number): number {
    return ((ch < 2 ? this.chctlr1 : this.chctlr2) >>> ((ch & 1) * 8)) & 0xff;
  }
  private ccs(ch: number): number { return this.chctl(ch) & 3; }
  /** The output mode in effect. */
  private ocm(ch: number): number { return this.ocmAct[ch]!; }
  private ocpe(ch: number): boolean { return (this.chctl(ch) & 8) !== 0; }
  private ocfe(ch: number): boolean { return (this.chctl(ch) & 4) !== 0; }
  private occe(ch: number): boolean { return this.ccs(ch) === 0 && (this.chctl(ch) & 0x80) !== 0; }
  /** Filter of TI(input + 1). It is taken from the same bits when the channel is an output: OCxM then filters the pin for the other channel (PB capture.own-output). */
  private icf(input: number): number { return this.chctl(input) >>> 4; }
  private icpsc(ch: number): number { return (this.chctl(ch) >>> 2) & 3; }
  private cce(ch: number): boolean { return ((this.ccerAct >>> (4 * ch)) & 1) !== 0; }
  private ccp(ch: number): number { return (this.ccer >>> (4 * ch + 1)) & 1; }
  private ccne(ch: number): boolean { return this.adv && ch < 3 && ((this.ccerAct >>> (4 * ch + 2)) & 1) !== 0; }
  private ccnp(ch: number): number { return (this.ccer >>> (4 * ch + 3)) & 1; }
  private get sms(): number { return this.smcfgr & 7; }
  private get ts(): number { return (this.smcfgr >>> 4) & 7; }
  /** Center-aligned mode; the encoder counts edge-aligned. */
  private get cms(): number { return this.encoder ? 0 : (this.ctlr1 >>> 5) & 3; }
  private get encoder(): boolean { const s = this.smcfgr & 7; return s >= 1 && s <= 3; }
  private get moe(): boolean { return !this.adv || (this.bdtr & MOE) !== 0; }
  private get mms(): number { return (this.ctlr2 >>> 4) & 7; }
  private get cen(): boolean { return (this.ctlr1 & CEN) !== 0; }
  private get ccpc(): boolean { return this.adv && (this.ctlr2 & CCPC) !== 0; }

  /** Is the counter clocked by CK_INT (no encoder, no external clock mode 1 or 2)? */
  private internalClock(): boolean {
    const s = this.sms;
    return (s === 0 || s >= 4 && s <= 6) && (this.smcfgr & ECE) === 0;
  }

  /** Does the counter count now (clock, CEN, in gated mode the gate; ATRLR = 0 stops it without any flag, TRM 10.4.12, PA arr0)? */
  private running(): boolean {
    return this.clk && this.cen && this.arrAct !== 0 && (this.sms !== 5 || this.gate);
  }

  /** The counter steps by itself. */
  private ticking(): boolean {
    return this.running() && this.internalClock();
  }

  private scale(): number {
    return this.pscAct + 1;
  }

  private timeOf(cycle: number): number {
    return this.ctx.time.timeOf(cycle);
  }

  /** Change something that starts or stops the internal clock at `cycle`: the phase of the prescaler survives a stop (PA resume, TIM2 too). */
  private reclock(cycle: number, change: () => void): void {
    if (this.ticking()) {
      this.advanceTo(cycle);
      this.pscCnt = Math.max(0, cycle - this.baseCycle);
    }
    change();
    if (this.ticking()) this.baseCycle = cycle - this.pscCnt;
  }

  /** The counter and its prescaler start anew at `cycle`. */
  private zeroPhase(cycle: number): void {
    this.baseCycle = cycle;
    this.pscCnt = 0;
  }

  // -------------------------------------------------------------------- pins

  private pinOf(kind: 'ch' | 'chn' | 'etr' | 'bkin', ch = 0): Pin | null {
    const pins = (signal: string): Pin => this.def.pins[signal]![this.remap]!;
    if (!this.adv) return kind === 'ch' ? pins(`CH${ch + 1}`) : kind === 'etr' ? pins('ETR') : null;
    switch (kind) {
      case 'ch': return pins(`CH${ch + 1}`);
      case 'chn': return pins(`CH${ch + 1}N`);
      case 'etr': return pins('ETR');
      default: return pins('BKIN');
    }
  }

  private inputNet(input: number): Net | null {
    const pin = input < 4 ? this.pinOf('ch', input) : input === IN_ETR ? this.pinOf('etr') : this.pinOf('bkin');
    if (pin === null) return null;
    if (input === 0 && this.lsiIn) return this.lsi;
    return this.ctx.ports[pin[0]].inputNet(pin[1]);
  }

  private applyRemap(): void {
    const remap = this.afio.mapping(this.def);
    const lsi = this.lsiSelected();
    if (remap === this.remap && lsi === this.lsiIn) return;
    this.process(this.ctx.cpu.cycles);
    this.advanceInputs(this.ctx.keyTimeNs());
    this.lsiIn = lsi;
    if (remap !== this.remap) this.moveOutputs(remap);
    this.reconfigureInputs();
    this.replan();
  }

  /** TIM1_IREMAP: the LSI instead of the pin of CH1, in every mapping (PA lsi.off, val.lsi.count). */
  private lsiSelected(): boolean {
    return this.adv && this.lsi !== null && this.afio.lsiOnTim1;
  }

  /**
   * Another mapping: the new pins get their level BEFORE the pins that are left lose it (a pin of both mappings never floats in between, no spurious
   * `W-GPIO-AF`); the pins left float, as the comment of examples/tim2_pwm_remap says.
   */
  private moveOutputs(remap: number): void {
    const old = this.outputPins();
    const was = this.outCode.slice();
    this.remap = remap;
    this.outCode.fill(OUT_NONE);
    this.refreshOutputs(this.ctx.cpu.cycles, true);
    const now = this.outputPins();
    old.forEach((p, i) => {
      if (p === null || was[i] === OUT_NONE) return;
      const k = now.findIndex((q) => q !== null && q[0] === p[0] && q[1] === p[1]);
      const code = k < 0 ? OUT_NONE : this.outCode[k]!;
      // the pin left, or it has another output now: the kind of level it had and has no more goes
      if (code === OUT_NONE || (code < OUT_WEAK) !== (was[i]! < OUT_WEAK)) this.release(p, was[i]!);
    });
  }

  /** Pins of the outputs in the current mapping, by the index of `outCode`. */
  private outputPins(): Array<Pin | null> {
    return Array.from({ length: 8 }, (_, i) => this.outPin(i));
  }

  private outPin(i: number): Pin | null {
    return i < 4 ? this.pinOf('ch', i) : this.adv && i < 7 ? this.pinOf('chn', i - 4) : null;
  }

  /** The timer lets go of pin `p`, which it handled as `code` says; the other timer may be mapped to the same pin. */
  private release(p: Pin, code: number, t?: number): void {
    const port = this.ctx.ports[p[0]];
    if (code >= 0 && code < OUT_WEAK) port.setAfLevel(p[1], -1, t, this.af);
    else if (code >= OUT_WEAK) port.setAfIdle(p[1], -1, t, this.af);
    this.peer?.reassert(p);
  }

  /** Drive pin `p` again if it is an output of this timer (the other timer has just released it). */
  private reassert(p: Pin): void {
    for (let i = 0; i < 8; i++) {
      const q = this.outCode[i] === OUT_NONE ? null : this.outPin(i);
      if (q !== null && q[0] === p[0] && q[1] === p[1]) this.apply(p, this.outCode[i]!);
    }
  }

  private apply(p: Pin, code: number, t?: number): void {
    const port = this.ctx.ports[p[0]];
    if (code < OUT_WEAK) port.setAfLevel(p[1], code as 0 | 1, t, this.af);
    else if (code < OUT_FLOAT) port.setAfIdle(p[1], (code - OUT_WEAK) as 0 | 1, t, this.af);
    else if (port.afIdleOf(p[1], this.af) < 0) port.setAfIdle(p[1], AF_HIGH_Z, t, this.af); // another peripheral may have an idle level there
  }

  // ----------------------------------------------------------------- outputs

  /**
   * Dead time in cycles (TRM 10.4.18 DTG, Tdtg = Tdts, CKD 10.4.1), measured in all four ranges and with CKD 0 to 3 (PB deadtime). A dead time of
   * one cycle takes two (PB deadtime.ckd 0, DTG = 1).
   */
  private deadTimeCycles(): number {
    const dtg = this.bdtr & 0xff;
    const ckd = (this.ctlr1 >>> 8) & 3;
    const tdts = ckd === 1 ? 2 : ckd === 2 ? 4 : 1;
    let units: number;
    if ((dtg & 0x80) === 0) units = dtg;
    else if ((dtg & 0x40) === 0) units = (64 + (dtg & 0x3f)) * 2;
    else if ((dtg & 0x20) === 0) units = (32 + (dtg & 0x1f)) * 8;
    else units = (32 + (dtg & 0x1f)) * 16;
    const dt = units * tdts;
    return dt === 1 ? 2 : dt;
  }

  /** OCxREF changed to `v` at `cycle`: dead-time generator (TRM 10.3.6): the rising edge of each output is delayed. */
  private setRef(ch: number, v: number, cycle: number): void {
    if (this.ref[ch] === v) return;
    this.ref[ch] = v;
    const dt = this.adv ? this.deadTimeCycles() : 0;
    const rise = (idx: 0 | 1, target: number): void => {
      const i = 2 * ch + idx;
      const arr = idx === 0 ? this.dtMain : this.dtComp;
      if (target === 0 || dt === 0) {
        arr[ch] = target;
        this.dtAt[i] = Infinity;
      } else {
        // the rising edge waits for the dead time; a pending edge is replaced (a pulse shorter than the dead time vanishes)
        this.dtAt[i] = cycle + dt;
        this.dtLv[i] = 1;
      }
    };
    rise(0, v);
    rise(1, 1 - v);
    // the falling side of the output that just fell must also cancel its own pending rise
    if (v === 1) this.dtAt[2 * ch + 1] = Infinity;
    else this.dtAt[2 * ch] = Infinity;
    if (v === 1 && dt > 0) this.dtComp[ch] = 0;
    if (v === 0 && dt > 0) this.dtMain[ch] = 0;
    this.refreshOutputs(cycle, false);
    if (this.mms === 4 + ch) this.setTrgo(v, cycle);
  }

  /** What output `ch` (or its complement) does with its pin: `OUT_*`. */
  private outOf(ch: number, comp: boolean): number {
    if (!this.clk) return OUT_FLOAT; // PA off-pins, the first group
    const input = this.ccs(ch) !== 0;
    const on = comp ? this.ccne(ch) : this.cce(ch);
    if (!this.adv) return input || !on ? OUT_FLOAT : this.ref[ch]! ^ this.ccp(ch);
    if (input) return ch === 3 ? OUT_FLOAT : OUT_WEAK; // PA off-pins, the seventh group
    const p = this.ccp(ch);
    const np = this.ccnp(ch);
    if (!this.moe) {
      // MOE = 0: the idle levels OISx / OISxN, whatever CCxE, CCxNE, OSSI and OSSR are; two levels that are both active give way to the
      // inactive ones (PB out moe0)
      const o = (this.ctlr2 >>> (8 + 2 * ch)) & 1;
      const no = (this.ctlr2 >>> (9 + 2 * ch)) & 1;
      const bad = ch < 3 && (o ^ p) === 1 && (no ^ np) === 1;
      const level = comp ? (bad ? np : no) : bad ? p : o;
      return on ? level : OUT_WEAK + level;
    }
    // MOE = 1, the output off: low, with OSSR the inactive level (PB out moe1)
    if (!on) return OUT_WEAK + ((this.bdtr & OSSR) !== 0 ? (comp ? np : p) : 0);
    const both = this.cce(ch) && this.ccne(ch);
    return comp ? (both ? this.dtComp[ch]! : this.ref[ch]!) ^ np : (both ? this.dtMain[ch]! : this.ref[ch]!) ^ p;
  }

  /** Level of a trigger line of the ADC: 0 = TRGO, 1…4 = the output of channel x, low while the output is off (probe_adc_b trig.modes, trig.output-times). */
  levelOf(source: number): number {
    return source === 0 ? this.trgo : this.outLevel[source - 1]!;
  }

  /** Recompute the pins and drive the ones that changed at `cycle` (`force`: all of them, after a remap). */
  private refreshOutputs(cycle: number, force: boolean): void {
    const t = cycle === this.ctx.cpu.cycles ? undefined : this.timeOf(cycle);
    const n = this.adv ? 7 : 4;
    for (let i = 0; i < n; i++) {
      const out = this.outOf(i & 3, i > 3);
      const was = this.outCode[i]!;
      if (out === was && !force) continue;
      this.outCode[i] = out;
      if (i < 4 && this.outLevel[i] !== (out === 1 ? 1 : 0)) {
        this.outLevel[i] = out === 1 ? 1 : 0;
        this.onLevel?.(1 + i, this.outLevel[i]!, cycle);
      }
      const pin = this.outPin(i)!;
      this.apply(pin, out, t);
      // from a driven level to the level of an output that is off, and back: the new one first, the pin never floats in between
      if (was !== OUT_NONE && (was < OUT_WEAK) !== (out < OUT_WEAK)) this.release(pin, was, t);
    }
  }

  /** The registers without preload, or with their preload off, take effect at `cycle`. */
  private loadDirect(cycle: number): void {
    if ((this.ctlr1 & ARPE) === 0 && this.arrAct !== this.arrReg) this.reclock(cycle, () => { this.arrAct = this.arrReg; });
    for (let ch = 0; ch < 4; ch++) if (!this.ocpe(ch) || this.ccs(ch) !== 0) this.ccrAct[ch] = this.ccrReg[ch]!;
    this.loadModes(false);
    this.dirty = true;
  }

  /** OCxM, CCxE, CCxNE: with CCPC the channels with a complementary output wait for COM (TRM 10.4.2; PB com). */
  private loadModes(com: boolean): void {
    const held = this.ccpc && !com;
    for (let ch = held ? 3 : 0; ch < 4; ch++) this.ocmAct[ch] = (this.chctl(ch) >>> 4) & 7;
  }
  private loadEnables(com: boolean): void {
    const held = this.ccpc && !com ? 0x0fff : 0;
    this.ccerAct = (this.ccerAct & held) | (this.ccer & ~held);
  }

  /** A register without preload was written at `cycle`: it decides from the tick two cycles later on (PA arr.race, ccr-race, write.ccr2). */
  private loadSoon(cycle: number): void {
    if (this.ticking()) this.queue(cycle + 1, OP_LOAD, 0);
    else this.loadDirect(cycle);
  }

  // ---------------------------------------------------------------- counting

  /** Move the counter by `k` steps that cross no interesting tick (monotonic). */
  private move(k: number): void {
    if (this.dir === 0) this.cnt = Math.min(this.cnt + k, 0xffff);
    else this.cnt = Math.max(this.cnt - k, 0);
  }

  /** Bring the counter to `cycle` by whole steps (no interesting tick lies before it, `process` ran first). */
  private advanceTo(cycle: number): void {
    if (!this.ticking() || cycle <= this.baseCycle) return;
    const s = this.scale();
    const k = Math.floor((cycle - this.baseCycle) / s);
    if (k <= 0) return;
    const at = this.baseCycle + k * s;
    if (at === cycle && this.snapAt !== cycle) {
      // the last step falls on this very cycle, a read in it still shows the value before
      this.move(k - 1);
      this.takeSnap(cycle);
      this.move(1);
    } else this.move(k);
    this.baseCycle = at;
  }

  /** Keep the registers as they are before `cycle` changes them. */
  private takeSnap(cycle: number): void {
    if (this.snapAt === cycle) return;
    this.snapAt = cycle;
    const s = this.snap;
    s[0] = this.intfr; s[1] = this.cnt; s[2] = this.ctlr1Value(); s[3] = this.bdtr;
    for (let ch = 0; ch < 4; ch++) s[4 + ch] = this.ccrReg[ch]!;
  }

  /** Steps from counter value `c` counting in direction `d` to the update tick (overflow, underflow, turn). */
  private stepsToUpdate(c: number, d: number): number {
    const arr = this.arrAct;
    if (this.cms === 0) return d === 0 ? (c <= arr ? arr - c + 1 : 0x10000 - c) : c + 1;
    return d === 0 ? (c < arr ? arr - c : 0x10000 - c) : (c > 0 ? c : 1); // counting up from ATRLR or above it runs on (PA center.from5, from8)
  }

  /**
   * Value of CNT at `cycle` without changing the state (debugger, `peek`): follows the update ticks that have not been processed
   * yet (a stopped chip does not run its events up to its last cycle); shadow registers are not reloaded here.
   */
  private cntAt(cycle: number): number {
    if (!this.ticking() || cycle <= this.baseCycle) return this.cnt;
    const s = this.scale();
    const center = this.cms !== 0;
    let c = this.cnt;
    let d = this.dir;
    let base = this.baseCycle;
    for (let guard = 0; guard < 100_000; guard++) {
      const k = this.stepsToUpdate(c, d);
      const t = base + k * s;
      if (t > cycle) {
        const m = Math.floor((cycle - base) / s);
        return d === 0 ? Math.min(c + m, 0xffff) : Math.max(c - m, 0);
      }
      base = t;
      if (!center) c = d === 0 ? 0 : this.arrAct;
      else if (d === 0) { if (c < this.arrAct) { c = this.arrAct; d = 1; } else c = 0; } else if (c === 0) c = 0xffff; else { c = 0; d = 0; }
    }
    return c;
  }

  /** Steps from the current state to the next interesting tick (update, compare match, an evaluation that waits), Infinity: none. */
  private stepsToNext(): number {
    if (this.dirty) return 1;
    const cnt = this.cnt;
    let k = this.stepsToUpdate(cnt, this.dir);
    for (let ch = 0; ch < 4; ch++) {
      if (this.ccs(ch) !== 0) continue;
      const v = this.ccrAct[ch]!;
      const kc = this.dir === 0 ? v - cnt : cnt - v;
      if (kc >= 1 && kc < k) k = kc;
    }
    return k;
  }

  /** Cycle of the next interesting tick of the internal clock (Infinity when the counter does not run on CK_INT). */
  private nextTickCycle(): number {
    if (!this.ticking()) return Infinity;
    return this.baseCycle + this.stepsToNext() * this.scale();
  }

  private nextDtCycle(): number {
    let m = Infinity;
    for (let i = 0; i < 8; i++) if (this.dtAt[i]! < m) m = this.dtAt[i]!;
    return m;
  }

  /** One counter step with every consequence (flags, update event, compare matches, outputs) at `cycle`. */
  private stepCounter(cycle: number): void {
    const arr = this.arrAct;
    let turn = false;
    if (this.cms === 0) {
      if (this.dir === 0) {
        if (this.cnt === arr || this.cnt >= 0xffff) { this.cnt = 0; turn = true; } else this.cnt++;
      } else if (this.cnt === 0) { this.cnt = arr; turn = true; } else this.cnt--;
    } else if (this.dir === 0) {
      if (this.cnt === arr - 1) { this.cnt = arr; this.dir = 1; turn = true; }
      else if (this.cnt >= 0xffff) { this.cnt = 0; turn = true; } else this.cnt++;
    } else if (this.cnt === 1) { this.cnt = 0; this.dir = 0; turn = true; }
    else this.cnt = this.cnt === 0 ? 0xffff : this.cnt - 1; // down from 0 it does not turn (PA regs.ones: DIR stays 1)
    const was = this.cen;
    if (turn) this.onTurn(cycle);
    this.evaluate(cycle, turn, turn);
    if (was && !this.cen) {
      // the end of the one pulse takes the outputs of the modes that act on the match low (PA match.opm1, match.opm3); a stop by software does not (match.stop)
      for (let ch = 0; ch < 4; ch++) if (this.ccs(ch) === 0 && this.ocm(ch) >= 1 && this.ocm(ch) <= 3) this.setRef(ch, 0, cycle);
    }
  }

  /** The counter overflowed / underflowed / turned: repetition counter and update event (TRM 10.2.3). */
  private onTurn(cycle: number): void {
    if (this.adv && this.repCnt !== 0) { this.repCnt--; return; }
    if (this.adv) this.repCnt = this.rptcr & 0xff;
    if ((this.ctlr1 & UDIS) !== 0) return;
    this.updateEvent(cycle, true);
    if ((this.ctlr1 & OPM) !== 0) this.stop(cycle);
  }

  /** Update event (UEV): the shadow registers are loaded, UIF, requests, TRGO (TRM 10.2.3). */
  private updateEvent(cycle: number, flag: boolean): void {
    this.pscAct = this.pscReg;
    if (this.arrAct !== this.arrReg) this.reclock(cycle, () => { this.arrAct = this.arrReg; });
    for (let ch = 0; ch < 4; ch++) this.ccrAct[ch] = this.ccrReg[ch]!;
    this.ovf = 15;
    if (this.adv && (this.bdtr & AOE) !== 0) this.queue(cycle + 1, OP_MOE, 1); // automatic output enable (PB aoe-moe)
    if ((this.ctlr2 & CCDS) !== 0) for (let ch = 0; ch < 4; ch++) this.dmaRequest(1 + ch); // PA ccds1
    if (flag) this.setFlag(UIF, TimDma.UP);
    if (this.mms === 2) this.pulseTrgo(cycle);
  }

  /** The counter is stopped by the timer itself (one-pulse mode). */
  private stop(cycle: number): void {
    this.reclock(cycle, () => { this.ctlr1 &= ~CEN; });
    if (this.mms === 1) this.setTrgo(0, cycle);
  }

  /** CEN goes to 1: the outputs are evaluated at once (PA pwm.pin, up flags). `edge`: started by the slave controller, the fast enable acts. */
  private start(cycle: number, edge: boolean): void {
    this.reclock(cycle, () => { this.ctlr1 |= CEN; });
    if (edge) this.fastEnable(cycle);
    if (this.ticking()) this.evaluate(cycle, false, false);
    if (this.mms === 1) this.setTrgo(1, cycle);
  }

  /** OCxFE: a trigger gives a PWM output its level behind the compare match at once, until the match or the update (TRM 10.4.7, PA fast-enable). */
  private fastEnable(cycle: number): void {
    for (let ch = 0; ch < 4; ch++) {
      if (this.ccs(ch) !== 0 || !this.ocfe(ch) || this.ocm(ch) < 6) continue;
      this.fast |= 1 << ch;
      this.setRef(ch, this.ocm(ch) === 7 ? 1 : 0, cycle);
    }
  }

  /**
   * The comparators at `cycle`: flags (one cycle later), OCxREF. `update`: the counter was reloaded (an OCxREF cleared by ETR is released); `turn`: by its
   * own step, then a compare value above ATRLR matches too (PA up: CC4 = 6 with ATRLR = 5).
   */
  private evaluate(cycle: number, update: boolean, turn: boolean): void {
    this.dirty = false;
    const etrf = this.etrf === 1;
    if (update && !etrf) this.clr = 0;
    const cms = this.cms;
    for (let ch = 0; ch < 4; ch++) {
      if (this.ccs(ch) !== 0) continue;
      const bit = 1 << ch;
      const v = this.ccrAct[ch]!;
      const equal = v === this.cnt;
      const over = turn && v > this.arrAct && (cms === 0 || this.dir === 1);
      if (equal || over) {
        // the center-aligned modes 1 and 2 flag one direction; the turning points belong to the direction that follows (PA center1, center2)
        if (over || cms === 0 || cms === 3 || (cms === 1) === (this.dir === 1)) {
          if (this.lateAt !== cycle + 1) { this.lateAt = cycle + 1; this.lateMask = 0; }
          this.lateMask |= 2 << ch;
        }
        this.onTrigger?.(1 + ch, cycle);
        if (ch === 0 && this.mms === 3) this.pulseTrgo(cycle);
      }
      if (equal || update) this.fast &= ~bit;
      if (etrf && this.occe(ch)) this.clr |= bit;
      const m = this.ocm(ch);
      let r = this.ref[ch]!;
      if (m === 4) r = 0;
      else if (m === 5) r = 1;
      else if ((this.clr & bit) !== 0) r = 0;
      else if (m >= 6) {
        if ((this.fast & bit) === 0) {
          // PWM: OCxREF as a function of CNT, CCRx and the direction (TRM 10.3.5, PA pwm.up … pwm.center2)
          const pwm1 = this.dir === 0 ? this.cnt < v : this.cnt <= v;
          r = (m === 6) === pwm1 ? 1 : 0;
        }
      } else if (equal && m !== 0) r = m === 1 ? 1 : m === 2 ? 0 : 1 - r;
      this.setRef(ch, r, cycle);
    }
  }

  // ---------------------------------------------------------- flags and IRQ

  /** A DMA request of `source` (`TimDma`) when it is enabled in DMAINTENR (bit 8 + source); it starts a burst anew. */
  private dmaRequest(source: number): void {
    if (((this.dmainter >>> (8 + source)) & 1) === 0) return;
    this.burstSource = source;
    this.onDmaRequest?.(source, this.at);
  }

  /** Set the flags `mask`; `dmaSource` (−1: none) raises the DMA request. */
  private setFlag(mask: number, dmaSource: number): void {
    this.intfr |= mask;
    if (dmaSource >= 0) this.dmaRequest(dmaSource);
    this.updateIrq();
  }

  /** Interrupt lines of the timer: TIM1 has four (BRK, UP, TRG_COM, CC), TIM2 one. */
  private irqLevels(): number[] {
    const f = this.intfr;
    const e = this.dmainter;
    if (!this.adv) return [(f & e & (0x7f)) !== 0 ? 1 : 0];
    return [
      (f & e & BIF) !== 0 ? 1 : 0,
      (f & e & UIF) !== 0 ? 1 : 0,
      (f & e & (TIF | COMIF)) !== 0 ? 1 : 0,
      (f & e & 0x1e) !== 0 ? 1 : 0,
    ];
  }

  private irqNumber(line: number): number {
    return this.adv ? this.irqs[line]! : this.irqs[0]!;
  }

  /** Request = flag ∧ enable (level), forwarded to the PFIC when it rises; asserted again after `mret` (see USART). */
  private updateIrq(): void {
    const lv = this.irqLevels();
    for (let l = 0; l < lv.length; l++) {
      if (lv[l] === 1 && this.high[l] === 0) this.pfic.setPending(this.irqNumber(l));
      this.high[l] = lv[l]!;
    }
  }

  onInterruptReturn(irq: number): void {
    for (let l = 0; l < (this.adv ? 4 : 1); l++) {
      if (this.irqNumber(l) === irq) {
        this.high[l] = 0;
        this.updateIrq();
      }
    }
  }

  // --------------------------------------------------------- master / slave

  /** Level of TRGO from now on (MMS 001 and 100…111: a level, TRM 10.4.2, PB mms.gated). */
  private setTrgo(level: number, cycle: number): void {
    if (this.trgo === level) return;
    this.trgo = level;
    this.onLevel?.(0, level, cycle);
    if (level === 1) this.onTrigger?.(0, cycle);
    this.peer?.onItr(this.n === 0 ? 0 : 1, cycle, level); // TIM1 → TIM2.ITR0, TIM2 → TIM1.ITR1 (TRM table 10-2, PB itr)
  }

  /** TRGO high for one cycle (MMS 000, 010, 011). */
  private pulseTrgo(cycle: number): void {
    this.setTrgo(1, cycle);
    this.setTrgo(0, cycle + 1);
  }

  /** The level TRGO has by the mode; a change of the mode may be an edge. */
  private retrgo(cycle: number): void {
    const m = this.mms;
    this.setTrgo(m === 1 ? (this.cen ? 1 : 0) : m >= 4 ? this.ref[m - 4]! : 0, cycle);
  }

  /** Does something listen to TRGI (slave controller, COM by the trigger, capture from TRC)? */
  private usesTrgi(): boolean {
    return this.sms >= 4 || (this.ccpc && (this.ctlr2 & CCUS) !== 0) || this.usesTrc();
  }
  private usesTrc(): boolean {
    for (let ch = 0; ch < 4; ch++) if (this.ccs(ch) === 3) return true;
    return false;
  }

  /** TRGO of the peer changed to `level`; it is seen as ITRx (TS 000…011) two cycles later (PB ms.*). */
  private onItr(itr: number, cycle: number, level: number): void {
    if (!this.clk || this.ts !== itr || !this.usesTrgi()) return;
    this.queue(cycle + 2, OP_ITR, level);
    this.replan();
  }

  /** The level of the selected trigger input now; TI1F_ED gives pulses only. */
  private trgiNow(): number {
    switch (this.ts) {
      case 5: return this.inLevel[0]! < 0 ? 0 : this.inLevel[0]! ^ this.ccp(0);
      case 6: return this.inLevel[1]! < 0 ? 0 : this.inLevel[1]! ^ this.ccp(1);
      case 7: return this.etrf;
      case 4: return 0;
      default: return this.ts === (this.n === 0 ? 1 : 0) && this.peer !== null ? this.peer.trgo : 0;
    }
  }

  /** The trigger input TRGI changed to `level` at `cycle` (TRM 10.3.8, 10.3.10): the slave controller acts one cycle later, with MSM three more. */
  private onTrgi(level: number, cycle: number): void {
    if (this.trgiLevel === level) return;
    this.trgiLevel = level;
    if (level === 1) {
      for (let ch = 0; ch < 4; ch++) if (this.ccs(ch) === 3 && this.ts < 5 && this.cce(ch)) this.capture(ch, cycle); // PB trc
      if (this.ccpc && (this.ctlr2 & CCUS) !== 0) this.comEvent(cycle); // PB com.ccus
    }
    const s = this.sms;
    if (s < 4) return;
    const d = (this.smcfgr & MSM) !== 0 ? MSM_CYCLES : 0;
    if (s === 5) this.queue(cycle + d, OP_GATE, level);
    if (s === 5 || level === 1) this.queue(cycle + d + 1, OP_SLAVE, level);
  }

  /** The slave controller acts (SMS 100…111). A stopped counter is not initialised and sets no TIF (PB slave.reset). */
  private slaveAction(cycle: number): void {
    const s = this.sms;
    if (s === 4) this.reinit(cycle, true);
    else if (s === 6 && !this.cen) this.start(cycle, true);
    if (s >= 4 && this.cen) this.setFlag(TIF, TimDma.TRIG);
    if (s === 7) this.extStep(cycle);
  }

  /** Commutation event: the preloaded control bits take effect (TRM 10.4.2 CCPC), COMIF. */
  private comEvent(cycle: number): void {
    this.loadModes(true);
    this.loadEnables(true);
    this.dirty = true;
    this.refreshOutputs(cycle, false);
    this.setFlag(COMIF, TimDma.COM);
  }

  // --------------------------------------------------------- counter control

  /**
   * UG and the reset slave mode (TRM 10.4.6): counter, prescaler and repetition counter start anew, the shadow registers are loaded. A stopped
   * counter keeps CNT (PA ug.stopped; the TRM says it is cleared), and one-pulse mode stops a running one (PA ug.running).
   */
  private reinit(cycle: number, slave: boolean): void {
    this.advanceTo(cycle);
    if (this.cms !== 0) this.dir = 0;
    this.zeroPhase(cycle);
    if (this.adv) this.repCnt = this.rptcr & 0xff;
    if ((this.ctlr1 & UDIS) === 0) this.updateEvent(cycle, (this.ctlr1 & URS) === 0);
    if (this.mms === 0 && !slave) this.pulseTrgo(cycle);
    if (!this.cen) return;
    this.cnt = this.dir === 1 ? this.arrAct : 0;
    this.evaluate(cycle, true, false);
    if ((this.ctlr1 & OPM) !== 0) this.stop(cycle);
  }

  /** One step of an external clock (ETR, ITR, TIx, encoder) through the prescaler (PB encoder.psc1). */
  private extStep(cycle: number): void {
    if (!this.running()) return;
    if (this.pscCnt < this.pscAct) { this.pscCnt++; return; }
    this.pscCnt = 0;
    this.stepCounter(cycle);
  }

  // ------------------------------------------------------------ input edges

  /** Level of the external trigger behind the polarity selector. */
  private get etrf(): number {
    return this.inLevel[IN_ETR]! < 0 ? 0 : this.inLevel[IN_ETR]! ^ ((this.smcfgr & ETP) !== 0 ? 1 : 0);
  }

  /** An accepted (filtered) input edge, or a delayed action of the timer, at `cycle`. */
  private onItem(cycle: number, what: number, value: number): void {
    switch (what) {
      case OP_ITR: if (this.ts < 4) this.onTrgi(value, cycle); return;
      case OP_GATE: if (this.sms === 5) this.reclock(cycle, () => { this.gate = value === 1; }); return;
      case OP_SLAVE: this.slaveAction(cycle); return;
      case OP_CLOCK: if ((this.smcfgr & ECE) !== 0) this.extStep(cycle); return;
      case OP_ENC:
        if (!this.encoder || !this.running()) return;
        this.dir = (value & 1) !== 0 ? 0 : 1;
        if ((value & 2) !== 0) this.extStep(cycle);
        return;
      case OP_UG: this.reinit(cycle, false); return;
      case OP_LOAD: this.loadDirect(cycle); return;
      case OP_MOE:
        if ((this.bdtr & AOE) !== 0 && !this.breakActive()) { this.bdtr |= MOE; this.refreshOutputs(cycle, false); }
        return;
      default:
        if (what >= OP_CAP) this.captured(what - OP_CAP, value);
        else this.onEdge(cycle, what, value);
    }
  }

  private onEdge(cycle: number, input: number, level: number): void {
    this.inLevel[input] = level;
    if (input === IN_BKIN) {
      if (this.breakActive()) this.breakEvent(cycle);
      return;
    }
    if (input === IN_ETR) { this.onEtr(cycle); return; }
    // encoder interface (SMS 001…011, TRM 10.3.9, table 10-1, PB encoder)
    const s = this.sms;
    if (this.encoder && input < 2) {
      const tix = (i: number): number => (this.inLevel[i]! < 0 ? 0 : this.inLevel[i]!) ^ this.ccp(i);
      const other = tix(1 - input);
      const up = (tix(input) === 1) === (other === input); // rising TI1 with TI2 low, rising TI2 with TI1 high …
      const counts = input === 0 ? s !== 1 : s !== 2; // mode 1 counts the edges of TI2 only, mode 2 those of TI1; DIR follows both (PB encoder 1, 2)
      // both inputs at once: no step (PB encoder.both)
      if (!this.unqueue(cycle + 2, OP_ENC)) this.queue(cycle + 2, OP_ENC, (up ? 1 : 0) | (counts ? 2 : 0));
    }
    for (let ch = 0; ch < 4; ch++) this.captureCheck(ch, input, level, cycle);
    // trigger input of the slave controller (TS 100…110): TI1F_ED (each edge is a pulse), TI1FP1, TI2FP2
    if (!this.usesTrgi()) return;
    const ts = this.ts;
    if (ts === 4 && input === 0) { this.onTrgi(1, cycle); this.trgiLevel = 0; }
    else if (ts === 5 && input === 0 || ts === 6 && input === 1) this.onTrgi(this.trgiNow(), cycle);
  }

  /** Input of channel `ch` is TI(ch) (CCxS 01), the paired TI (10), or TRC (11, `onTrgi`). */
  private captureSource(ch: number): number {
    const s = this.ccs(ch);
    if (s === 1) return ch;
    if (s === 2) return ch ^ 1;
    return -1;
  }

  private captureCheck(ch: number, input: number, level: number, cycle: number): void {
    if (!this.cce(ch) || this.captureSource(ch) !== input) return;
    // CCxP = 0: rising edge; CCxP = 1: falling edge; CCxNP changes nothing (PB edges: no capture of both edges as on the STM32F1)
    if ((level === 1) === (this.ccp(ch) === 1)) return;
    const psc = this.icpsc(ch);
    if (psc !== 0) {
      this.icCount[ch] = this.icCount[ch]! + 1;
      if (this.icCount[ch]! < (1 << psc)) return;
      this.icCount[ch] = 0;
    }
    this.capture(ch, cycle);
  }

  /** The counter is captured at `cycle`; register and flag show it two cycles later (PB capture.value, capture.flag, PB capture.cc1g-at-once). */
  private capture(ch: number, cycle: number): void {
    this.advanceTo(cycle);
    // TMR_CAP_OV_EN: the first capture behind an update event reads 0xFFFF (PB capture.ext 1)
    const v = (this.ctlr1 & CAP_OV_EN) !== 0 && (this.ovf & (1 << ch)) !== 0 ? 0xffff : this.cnt;
    this.ovf &= ~(1 << ch);
    this.queue(cycle + 2, OP_CAP + ch, v);
  }

  private captured(ch: number, value: number): void {
    this.ccrReg[ch] = value;
    this.ccrAct[ch] = value;
    if ((this.intfr & (2 << ch)) !== 0) this.intfr |= 0x200 << ch; // CCxOF: a capture while CCxIF is still set (TRM 10.3.1)
    this.setFlag(2 << ch, (this.ctlr2 & CCDS) !== 0 ? -1 : 1 + ch);
  }

  private onEtr(cycle: number): void {
    const level = this.etrf;
    if (level === 1) {
      // OCxCE: OCxREF goes low at once and stays there until the next update event (PA etr-clear.run); forced levels are not affected
      for (let ch = 0; ch < 4; ch++) {
        if (!this.occe(ch)) continue;
        this.clr |= 1 << ch;
        const m = this.ocm(ch);
        if (m !== 4 && m !== 5) this.setRef(ch, 0, cycle);
      }
      // ETPS: the first pulse of each group passes (PB etr.count)
      const pass = this.etrCount === 0;
      this.etrCount = (this.etrCount + 1) % (1 << ((this.smcfgr >>> 12) & 3));
      if (pass && (this.smcfgr & ECE) !== 0) this.queue(cycle + 1, OP_CLOCK, 0);
      if (pass && this.ts === 7 && this.usesTrgi()) this.onTrgi(1, cycle);
    } else if (this.ts === 7 && this.usesTrgi()) this.onTrgi(0, cycle);
  }

  private breakActive(): boolean {
    if (!this.adv || (this.bdtr & BKE) === 0) return false;
    const l = this.inLevel[IN_BKIN]!;
    if (l < 0) return false;
    return l === ((this.bdtr & BKP) !== 0 ? 1 : 0);
  }

  /** Break (TRM 10.3.7): MOE is cleared at once, the outputs go to the idle state, BIF is set. */
  private breakEvent(cycle: number): void {
    this.bdtr &= ~MOE;
    this.refreshOutputs(cycle, false);
    this.setFlag(BIF, -1);
  }

  // ----------------------------------------------------- timeline processing

  /** Run the timeline of the timer up to `cycle` inclusive: late flags, ticks, dead-time edges, then inputs and delayed actions, in cycle order. */
  private process(cycle: number): void {
    if (!this.clk) return;
    for (let guard = 0; guard < 1_000_000; guard++) {
      const tTick = this.nextTickCycle();
      const tDt = this.nextDtCycle();
      const tEdge = this.edges.length > 0 ? this.edges[0]! : Infinity;
      const t = Math.min(this.lateAt, tTick, tDt, tEdge);
      if (t > cycle) break;
      this.at = t;
      if (t === tTick && t !== this.lateAt) {
        // the counter reaches the interesting tick: whole steps before it, then one full step
        const k = this.stepsToNext();
        if (k > 1) this.move(k - 1);
        this.takeSnap(t);
        this.zeroPhase(t);
        this.stepCounter(t);
        continue;
      }
      if (this.snapAt !== t) { this.advanceTo(t - 1); this.takeSnap(t); }
      if (t === this.lateAt) {
        const mask = this.lateMask;
        this.lateAt = Infinity;
        this.lateMask = 0;
        this.intfr |= mask;
        if ((this.ctlr2 & CCDS) === 0) for (let ch = 0; ch < 4; ch++) if ((mask & (2 << ch)) !== 0) this.dmaRequest(1 + ch);
        this.updateIrq();
      } else if (t === tDt) {
        this.advanceTo(t); // a plain step of this cycle comes first
        for (let i = 0; i < 8; i++) {
          if (this.dtAt[i] === t) {
            this.dtAt[i] = Infinity;
            (i & 1 ? this.dtComp : this.dtMain)[i >> 1] = this.dtLv[i]!;
          }
        }
        this.refreshOutputs(t, false);
      } else {
        this.advanceTo(t);
        const c = this.edges.splice(0, 3);
        this.onItem(c[0]!, c[1]!, c[2]!);
      }
    }
    this.advanceTo(cycle);
    this.at = cycle;
  }

  /** Schedule the one `TIM_RUN` event at the earliest item of the timeline. */
  private replan(): void {
    const s = this.ctx.sched;
    s.cancel(this.runKind);
    if (!this.clk) return;
    // a late compare flag needs an event of its own only when an interrupt or a DMA request waits for it
    const late = (this.dmainter & (this.lateMask | (this.lateMask << 8))) !== 0 ? this.lateAt : Infinity;
    const t = Math.min(late, this.nextTickCycle(), this.nextDtCycle(), this.edges.length > 0 ? this.edges[0]! : Infinity);
    if (t !== Infinity) s.schedule(t, this.runKind);
  }

  /** Insert an item into the queue, ordered by (cycle, kind); items of the same kind and cycle in the order of their arrival. */
  private queue(cycle: number, what: number, value: number): void {
    const q = this.edges;
    let i = q.length;
    while (i > 0 && (q[i - 3]! > cycle || (q[i - 3] === cycle && q[i - 2]! > what))) i -= 3;
    q.splice(i, 0, cycle, what, value);
  }

  /** Remove the item `what` of `cycle`; false: there is none. */
  private unqueue(cycle: number, what: number): boolean {
    const q = this.edges;
    for (let i = 0; i < q.length; i += 3) if (q[i] === cycle && q[i + 1] === what) { q.splice(i, 3); return true; }
    return false;
  }

  // -------------------------------------------------------- input scanning

  /** The timer inputs something depends on now (TI1…TI4, ETR, BKIN). */
  private needed(input: number): boolean {
    if (!this.clk) return false;
    const ts = this.ts;
    switch (input) {
      case 0: case 1: case 2: case 3:
        for (let ch = 0; ch < 4; ch++) if (this.cce(ch) && this.captureSource(ch) === input) return true;
        if (input < 2 && this.encoder) return true;
        return (ts === 4 && input === 0 || ts === 5 && input === 0 || ts === 6 && input === 1) && this.usesTrgi();
      case IN_ETR:
        if ((this.smcfgr & ECE) !== 0 || (ts === 7 && this.usesTrgi())) return true;
        for (let ch = 0; ch < 4; ch++) if (this.occe(ch)) return true;
        return false;
      default: return this.adv && (this.bdtr & BKE) !== 0;
    }
  }

  /** TI1S: TI1 is the exclusive or of the pins of channels 1, 2 and 3 (TRM 10.4.2, PB ti1s). */
  private get xor(): boolean { return (this.ctlr2 & TI1S) !== 0; }

  /** The pins that are watched for them. */
  private watched(input: number): boolean {
    return this.needed(input) || (this.xor && (input === 1 || input === 2) && this.needed(0));
  }

  private signal(input: number): number {
    return input === 0 && this.xor ? this.rawLevel[0]! ^ this.rawLevel[1]! ^ this.rawLevel[2]! : this.rawLevel[input]!;
  }

  private reconfigureInputs(): void {
    const ctx = this.ctx;
    const t = ctx.keyTimeNs();
    let fresh = 0;
    const was = this.signal(0);
    const moved: number[] = [];
    for (let i = 0; i < INPUTS; i++) {
      const net = this.watched(i) ? this.inputNet(i) : null;
      if (net === null) {
        if (this.inNet[i]! >= 0 || this.inLevel[i]! >= 0) { this.inNet[i] = -1; this.inLevel[i] = -1; this.dropEdges(i); }
      } else if (this.inNet[i] !== net.id && this.inNet[i]! >= 0 && !this.afio.v00x) {
        // another pin (or the LSI) takes the place of the one before: the timer sees the difference of their levels as an edge (PA map.input, PB capture.remap)
        this.inNet[i] = net.id;
        this.inScan[i] = t;
        const level = ctx.nets.levelBefore(net, t);
        if (level === this.rawLevel[i]) continue;
        this.rawLevel[i] = level;
        moved.push(i);
      } else if (this.inNet[i] !== net.id) {
        this.inNet[i] = net.id;
        this.inScan[i] = t;
        this.rawLevel[i] = ctx.nets.levelBefore(net, t);
        fresh |= 1 << i;
      }
    }
    if (this.xor && (fresh & 7) !== 0) fresh |= 1;
    for (let i = 0; i < INPUTS; i++) {
      if (this.inNet[i]! < 0 || ((fresh >>> i) & 1) === 0) continue;
      this.dropEdges(i);
      this.inLevel[i] = this.fOut[i] = this.signal(i);
    }
    this.feedMoved(moved, t, (fresh & 1) === 0, was);
    this.plan();
  }

  /** The raw levels of the inputs `moved` are other ones from board time `t` on without an edge in the history of a net. `was`: the signal of TI1 before. */
  private feedMoved(moved: readonly number[], t: number, ti1: boolean, was: number): void {
    const cycle = this.ctx.time.firstCycleAtOrAfter(t);
    for (const i of moved) if (i > 0 && this.needed(i)) this.feed(i, cycle, this.rawLevel[i]!);
    if (ti1 && moved.some((i) => i < (this.xor ? 3 : 1)) && this.needed(0) && this.signal(0) !== was) this.feed(0, cycle, this.signal(0));
  }

  /** The clocks run again at `t` (the standby): what happened meanwhile was not seen, a level that is another one now is an edge. */
  onClockRestart(t: number): void {
    if (!this.anyWatched()) return;
    const was = this.signal(0);
    const moved: number[] = [];
    for (let i = 0; i < INPUTS; i++) {
      const net = this.netOf(i);
      if (net === null) continue;
      this.inScan[i] = t;
      const level = this.ctx.nets.levelBefore(net, t);
      if (level === this.rawLevel[i]) continue;
      this.rawLevel[i] = level;
      moved.push(i);
    }
    this.feedMoved(moved, t, true, was);
    this.plan();
    this.replan();
  }

  /** Forget the edges of `input` on their way through the filter and the synchronizer. */
  private dropEdges(input: number): void {
    const q = this.edges;
    for (let i = q.length - 3; i >= 0; i -= 3) if (q[i + 1] === input) q.splice(i, 3);
    this.fPend[input] = this.fHold[input] = Infinity;
  }

  private anyWatched(): boolean {
    for (let i = 0; i < INPUTS; i++) if (this.inNet[i]! >= 0) return true;
    return false;
  }

  private netOf(i: number): Net | null {
    return this.inNet[i]! >= 0 ? this.inputNet(i) : null;
  }

  /**
   * Examine the history of every watched input up to `toNs` (exclusive) and queue its edges. An edge reaches the timer
   * `INPUT_SYNC_CYCLES` + the filter time after it (§6.4 pravidlo 4: derived from the history, never from the writer's call).
   */
  private advanceInputs(toNs: number, clamp = true): void {
    const ctx = this.ctx;
    const xor = this.xor && this.inNet[0]! >= 0;
    const merged: Array<[number, number, number]> = [];
    for (let i = 0; i < INPUTS; i++) {
      if (this.inNet[i]! < 0 || toNs <= this.inScan[i]!) continue;
      const net = this.netOf(i);
      if (net === null) continue;
      const covered = ctx.nets.coveredUntil(net, ctx.index);
      const upTo = clamp && covered < toNs ? covered : toNs;
      if (upTo <= this.inScan[i]!) continue;
      const end = ctx.nets.levelChanges(net, this.inScan[i]!, upTo, this.rawLevel[i] as 0 | 1, (te, lv) => {
        const c = ctx.time.firstCycleAtOrAfter(te);
        if (xor && i < 3) merged.push([c, i, lv]);
        else this.feed(i, c, lv);
      });
      if (!xor || i > 2) this.rawLevel[i] = end;
      this.inScan[i] = upTo;
    }
    if (merged.length === 0) return;
    // three pins make TI1: their changes in the order of time (two in one cycle may cancel out)
    merged.sort((a, b) => a[0] - b[0]);
    for (let k = 0; k < merged.length; k++) {
      const [c, i, lv] = merged[k]!;
      const was = this.signal(0);
      this.rawLevel[i] = lv;
      if (i > 0 && this.needed(i)) this.feed(i, c, lv);
      if (k + 1 < merged.length && merged[k + 1]![0] === c) { if (this.signal(0) !== was) this.feed(0, c, this.signal(0)); continue; }
      this.feed(0, c, this.signal(0));
    }
  }

  /**
   * Digital filter (TRM 10.4.3, 10.4.7; PB filter, filter.train): the input is sampled at fCK_INT or at a fraction of fDTS (no filter: at fDTS), the output
   * changes when N samples in a row have the new level. The signal has the level `level` from `cycle` on.
   */
  private feed(i: number, cycle: number, level: number): void {
    if (this.fPend[i]! < cycle) { this.fOut[i] = 1 - this.fOut[i]!; this.fPend[i] = Infinity; } // the change before is through
    const [div, num] = FILTER[i === IN_BKIN ? 0 : i === IN_ETR ? (this.smcfgr >>> 8) & 15 : this.icf(i)]!;
    const ckd = (this.ctlr1 >>> 8) & 3;
    const d = div === 0 || i === IN_BKIN ? 1 : div * (ckd === 1 ? 2 : ckd === 2 ? 4 : 1);
    const sample = (c: number): number => this.sampleBase + Math.ceil((c - this.sampleBase) / d) * d;
    if (level !== this.fOut[i]) {
      if (this.fPend[i] !== Infinity) return;
      // an interruption between two samples was not seen
      const unseen = this.fHold[i] !== Infinity && sample(this.fBreak[i]!) >= cycle;
      const at = unseen ? this.fHold[i]! : sample(cycle) + (num - 1) * d;
      this.fPend[i] = at;
      this.fHold[i] = Infinity;
      this.queue(at + INPUT_SYNC_CYCLES, i, level);
    } else if (this.fPend[i] !== Infinity) {
      this.unqueue(this.fPend[i]! + INPUT_SYNC_CYCLES, i);
      this.fHold[i] = this.fPend[i]!;
      this.fBreak[i] = cycle;
      this.fPend[i] = Infinity;
    }
  }

  /** Schedule the next look at the history (like `Exti.plan`). */
  private plan(): void {
    const ctx = this.ctx;
    ctx.sched.cancel(this.planKind);
    let want = Infinity;
    let ready = false;
    for (let i = 0; i < INPUTS; i++) {
      if (this.inNet[i]! < 0) continue;
      const net = this.netOf(i);
      if (net === null) continue;
      const known = ctx.nets.nextChange(net, this.inScan[i]!);
      const covered = ctx.nets.coveredUntil(net, ctx.index);
      const t = known < covered ? known : covered;
      if (t < want) { want = t; ready = known < covered; } else if (t === want && known < covered) ready = true;
    }
    if (want === Infinity) return;
    const cycle = ctx.time.firstCycleAtOrAfter(want) + 1;
    if (cycle <= ctx.cpu.cycles && !ready) return;
    ctx.sched.schedule(cycle, this.planKind);
  }

  private onPlan(cycle: number): void {
    this.advanceInputs(this.ctx.time.timeOf(cycle));
    this.plan();
    this.replan();
  }

  unscannedNs(): number {
    let m = Infinity;
    for (let i = 0; i < INPUTS; i++) {
      if (this.inNet[i]! < 0) continue;
      const net = this.netOf(i);
      if (net === null) continue;
      const c = this.ctx.nets.nextChange(net, this.inScan[i]!);
      if (c < Infinity) m = Math.min(m, this.ctx.time.timeOf(this.ctx.time.firstCycleAtOrAfter(c) + 1));
    }
    return m;
  }

  /** At a cut of the board every history is final up to `toNs` (see `Exti.settle`). */
  settle(toNs: number): void {
    this.ctx.sched.cancel(this.planKind);
    if (this.anyWatched()) { this.advanceInputs(toNs, false); this.replan(); }
  }

  onLocalChange(): void {
    if (!this.anyWatched()) return;
    this.advanceInputs(this.ctx.keyTimeNs());
    this.plan();
    this.replan();
  }

  onRunStart(): void {
    if (this.anyWatched()) this.plan();
    this.replan();
  }

  onClockChange(): void {
    if (this.anyWatched()) this.plan();
  }

  sensitiveInputs(): readonly SensitiveInput[] {
    const out: SensitiveInput[] = [];
    for (let i = 0; i < INPUTS; i++) {
      if (this.inNet[i]! < 0 || (i === 0 && this.lsiIn)) continue; // nobody but this chip drives the LSI
      const net = this.netOf(i);
      // semantic lookahead ≈ 0: a capture, an encoder step or a trigger follows an edge within the synchronizer delay (§6.4 table)
      if (net !== null) out.push({ netId: net.id, source: `${this.name}.${i < 4 ? 'TI' + (i + 1) : i === IN_ETR ? 'ETR' : 'BKIN'}`, lookaheadNs: 0, notBeforeNs: 0 });
    }
    return out;
  }

  // ------------------------------------------------------------------- bus

  /** CTLR2, SMCFGR, CHCTLRx, CCER, BDTR (also by way of DMAADR) choose the inputs that are watched (docs/CAUSAL.md rule 5). */
  touchesInputs(off: number): boolean {
    let r = off & ~3;
    if (r === 0x4c) r = this.burstReg(this.ctx.busTimeNs === null ? 0 : this.burst);
    return r === 0x04 || r === 0x08 || r === 0x18 || r === 0x1c || r === 0x20 || r === 0x44;
  }

  /** Cycle of the access: of the transfer when the DMA is the master, not of the instruction under way. */
  private accessCycle(): number {
    const ctx = this.ctx;
    return ctx.busTimeNs !== null ? ctx.time.firstCycleAtOrAfter(ctx.busTimeNs) : ctx.cpu.cycles;
  }

  private checkClock(): void {
    if (this.clk) return;
    this.ctx.warn('W-CLK', `${this.name} accessed while its clock is disabled (RCC_${this.adv ? 'APB2' : 'APB1'}PCENR)`);
    if (this.ctx.strict) this.ctx.bus.status = BusStatus.FAULT;
  }

  /** The clock enable bit in the RCC may have changed: the counter stands without its clock, the pins are released (PA clock-off, off-pins). */
  onClockGate(): void {
    const on = this.ctx.clockOn(this.def);
    if (on === this.clk) return;
    const cycle = this.ctx.cpu.cycles;
    if (!on) { this.process(cycle); this.edges = []; this.lateAt = Infinity; this.lateMask = 0; }
    this.reclock(cycle, () => { this.clk = on; });
    this.refreshOutputs(cycle, false);
    this.reconfigureInputs();
    this.replan();
  }

  private ctlr1Value(): number {
    return (this.ctlr1 & ~DIR) | (this.dir << 4);
  }

  peek32(off: number): number {
    switch (off & ~3) {
      case 0x00: return this.ctlr1Value();
      case 0x04: return this.ctlr2;
      case 0x08: return this.smcfgr;
      case 0x0c: return this.dmainter;
      case 0x10: return this.lateAt <= this.ctx.cpu.cycles ? this.intfr | this.lateMask : this.intfr;
      case 0x14: return 0;
      case 0x18: return this.chctlr1;
      case 0x1c: return this.chctlr2;
      case 0x20: return this.ccer;
      case 0x24: return this.cntAt(this.ctx.cpu.cycles);
      case 0x28: return this.pscReg;
      case 0x2c: return this.arrReg;
      case 0x30: return this.adv ? this.rptcr : 0;
      case 0x34: case 0x38: case 0x3c: case 0x40: return this.ccrReg[(off - 0x34) >> 2]!;
      case 0x44: return this.adv ? this.bdtr : 0;
      case 0x48: return this.dmacfgr;
      case 0x4c: { const r = this.burstReg(0); return r < 0 ? 0 : this.peek32(r); }
      default: return 0;
    }
  }

  /** The register DMAADR stands for: DBA, and `k` behind it within a burst (−1: none). */
  private burstReg(k: number): number {
    const r = ((this.dmacfgr & 0x1f) + k) * 4;
    return r < 0x48 ? r : -1;
  }

  /** One access of the DMA to DMAADR: the next one of the burst follows (TRM 10.4.19; PA burst). The CPU always reaches the register DBA. */
  private burstAccess(): number {
    if (this.ctx.busTimeNs === null) return this.burstReg(0);
    const r = this.burstReg(this.burst);
    if (this.burst < ((this.dmacfgr >>> 8) & 0x1f)) { this.burst++; this.onDmaRequest?.(this.burstSource, this.at); } else this.burst = 0;
    return r;
  }

  read32(off: number): number {
    this.checkClock();
    if (!this.clk) return this.lastRead;
    const cycle = this.accessCycle();
    this.process(cycle);
    let r = off & ~3;
    if (r === 0x4c) { r = this.burstAccess(); if (r < 0) return 0; }
    // the registers as the cycle before left them; the DMA reads later than its request (PA dma.latency), it must see what requested it
    const old = this.snapAt === cycle && this.ctx.busTimeNs === null;
    let v: number;
    if (r >= 0x34 && r <= 0x40) {
      const ch = (r - 0x34) >> 2;
      v = old ? this.snap[4 + ch]! : this.ccrReg[ch]!;
      // reading a capture register clears CCxIF (TRM 10.3.1), with any width, only of a channel that is an input (PA ccr-read)
      if (this.ccs(ch) !== 0 && (this.intfr & (2 << ch)) !== 0) { this.intfr &= ~(2 << ch); this.updateIrq(); }
    } else if (!old) v = r === 0x24 ? this.cnt : this.peek32(r);
    else v = r === 0x10 ? this.snap[0]! : r === 0x24 ? this.snap[1]! : r === 0 ? this.snap[2]! : r === 0x44 && this.adv ? this.snap[3]! : this.peek32(r);
    this.lastRead = v;
    this.replan();
    return v;
  }

  /** A byte is written to both halves of the 16-bit register, at any of the four addresses; so is the upper halfword (PA regs.byte). */
  override write8(off: number, value: number): void {
    this.write32(off & ~3, (value & 0xff) * 0x101);
  }
  override write16(off: number, value: number): void {
    this.write32(off & ~3, value & 0xffff);
  }

  write32(off: number, value: number): void {
    this.checkClock();
    if (!this.clk) return;
    const cycle = this.accessCycle();
    this.process(cycle);
    let r = off & ~3;
    if (r === 0x4c) r = this.burstAccess();
    if (r >= 0) this.writeReg(r, value & 0xffff, cycle);
    this.snapAt = -1;
    this.replan();
  }

  private writeReg(r: number, v: number, cycle: number): void {
    switch (r) {
      case 0x00: this.writeCtlr1(v & (this.adv ? 0xf3ff : 0xd3ff), cycle); break; // masks: PA regs.ones
      case 0x04: {
        const lock = this.lock >= 1 ? 0x7f00 : 0;
        const held = this.ccpc;
        this.ctlr2 = (v & (this.adv ? 0x7ffd : 0x00f8) & ~lock) | (this.ctlr2 & lock);
        if (held && !this.ccpc) { this.loadModes(true); this.loadEnables(true); this.dirty = true; }
        this.refreshOutputs(cycle, false);
        this.retrgo(cycle);
        this.reconfigureInputs();
        break;
      }
      case 0x08: this.writeSmcfgr(v & 0xfff7, cycle); break;
      case 0x0c: this.dmainter = v & (this.adv ? 0x7fff : 0x5f5f); this.updateIrq(); break;
      case 0x10:
        this.intfr &= v | ~(this.adv ? FLAG_MASK_ADV : FLAG_MASK_GEN);
        if (this.breakActive()) this.intfr |= BIF; // the flag follows the level of the input (PB break.high)
        this.updateIrq();
        break;
      case 0x14: this.writeSwevgr(v, cycle); break;
      case 0x18: case 0x1c: this.writeChctlr(r === 0x18 ? 0 : 1, v, cycle); break;
      case 0x20: {
        const lock = this.lock >= 2 ? 0x2aaa : 0;
        this.ccer = (v & (this.adv ? 0x3fff : 0x3333) & ~lock) | (this.ccer & lock);
        this.loadEnables(false);
        for (let ch = 0; ch < 4; ch++) if (!this.cce(ch)) this.icCount[ch] = 0; // PB icpsc 2b
        this.refreshOutputs(cycle, false);
        this.reconfigureInputs();
        this.syncTrgi(cycle);
        break;
      }
      case 0x24: // the prescaler goes on (PA cnt-write.psc7); the outputs follow at the next tick (PA write.cnt)
        this.cnt = v;
        this.dirty = true;
        break;
      case 0x28: this.pscReg = v; break; // buffered: takes effect at the next update event (TRM 10.2.3)
      case 0x2c: this.arrReg = v; this.loadSoon(cycle); break;
      case 0x30: if (this.adv) this.rptcr = v & 0xff; break;
      case 0x34: case 0x38: case 0x3c: case 0x40: this.ccrReg[(r - 0x34) >> 2] = v; this.loadSoon(cycle); break;
      case 0x44: if (this.adv) this.writeBdtr(v, cycle); break;
      case 0x48: this.dmacfgr = v & 0x1f1f; this.burst = 0; break;
      default: break;
    }
  }

  private writeCtlr1(v: number, cycle: number): void {
    const was = this.cen;
    const oldCms = this.ctlr1 & CMS;
    // CMS cannot be changed while the counter is enabled (the write is ignored, PA cms-write), DIR only while the mode is edge-aligned (TRM 10.4.1, PA cms-write, center.dir-set)
    const cms = was ? oldCms : v & CMS;
    this.reclock(cycle, () => {
      if (oldCms === 0 && !this.encoder) this.dir = (v & DIR) !== 0 ? 1 : 0;
      this.ctlr1 = (v & ~(CMS | DIR | CEN)) | cms | (was && (v & CEN) !== 0 ? CEN : 0);
    });
    this.loadSoon(cycle); // ARPE cleared: ATRLR takes effect (PA arr.arpe-off)
    if (!was && (v & CEN) !== 0) this.start(cycle, false);
    else if (was && (v & CEN) === 0 && this.mms === 1) this.setTrgo(0, cycle);
    if ((v & CAPLVL) !== 0) this.warnUnsupported('CAPLVL (no effect was found on the chip)');
  }

  private writeSmcfgr(v: number, cycle: number): void {
    const old = this.smcfgr;
    if (v === old) return;
    const etrf = this.etrf;
    this.reclock(cycle, () => {
      this.smcfgr = v;
      if ((v & 7) !== 5 || (old & 7) !== 5) this.gate = false;
    });
    this.reconfigureInputs();
    if (etrf === 0 && this.etrf === 1) this.onEtr(cycle); // the polarity selector makes an edge (PB etr.count, ETP with ETPS)
    if (((v ^ old) & 0x77) !== 0) this.trgiLevel = 0;
    this.syncTrgi(cycle);
  }

  /** The trigger input by the configuration: a source that is already high is an edge for a mode just selected (PB slave.level). */
  private syncTrgi(cycle: number): void {
    if (this.usesTrgi()) this.onTrgi(this.trgiNow(), cycle);
    else this.trgiLevel = 0;
  }

  private writeSwevgr(v: number, cycle: number): void {
    if ((v & 1) !== 0) {
      // UG of a running counter acts one cycle later (PA ug.running-cnt, psc-write-ug)
      if (this.cen) this.queue(cycle + 1, OP_UG, 0);
      else this.reinit(cycle, false);
    }
    // CCxG of an output channel does nothing: no flag, no DMA request, no change of OCxREF, whatever CCxE, the mode or CEN (DMAPROBE …-cc1g, PA static.cc1g,
    // A-041; the STM32F1 sets CCxIF and acts on the output). An input channel captures.
    for (let ch = 0; ch < 4; ch++) if ((v & (2 << ch)) !== 0 && this.ccs(ch) !== 0) this.capture(ch, cycle);
    // TG sets TIF; the DMA request comes only while the counter runs (measured on TIM1, DMAPROBE tim1-tg-running / tim1-tg, A-041)
    if ((v & 0x40) !== 0) this.setFlag(TIF, this.cen ? TimDma.TRIG : -1);
    if (this.adv && (v & 0x20) !== 0) this.comEvent(cycle);
    if (this.adv && (v & 0x80) !== 0) this.breakEvent(cycle);
  }

  private writeChctlr(which: 0 | 1, v: number, cycle: number): void {
    const old = which === 0 ? this.chctlr1 : this.chctlr2;
    // LOCK 3: OCxM and OCxPE of a channel that is an output are protected (TRM 10.4.18, PB lock 3)
    let keep = 0;
    if (this.lock === 3) for (let k = 0; k < 2; k++) if (((v >>> (8 * k)) & 3) === 0) keep |= 0x78 << (8 * k);
    const n = (v & ~keep) | (old & keep);
    if (which === 0) this.chctlr1 = n; else this.chctlr2 = n;
    // the mode reaches the outputs of TIM1 one cycle later than those of TIM2 (PA write.mode2)
    if (this.adv) this.loadSoon(cycle);
    else { this.loadModes(false); this.loadSoon(cycle); this.dirty = true; }
    this.refreshOutputs(cycle, false);
    this.reconfigureInputs();
    this.syncTrgi(cycle);
  }

  private get lock(): number { return this.adv && this.locked ? (this.bdtr >>> 8) & 3 : 0; }

  private writeBdtr(v: number, cycle: number): void {
    const level = this.lock;
    // LOCK is written once after a reset, by the first write (PB lock)
    const keep = (this.locked ? 0x0300 : 0) | (level >= 1 ? 0x70ff : 0) | (level >= 2 ? 0x0c00 : 0);
    const active = this.breakActive();
    this.bdtr = (v & ~keep) | (this.bdtr & keep);
    this.locked = true;
    this.reconfigureInputs();
    // the break input is level-sensitive: while it is active, also for the last time by the old setting, MOE stays 0 (TRM 10.3.7, PB break.high, break.bke)
    if (active || this.breakActive()) this.breakEvent(cycle);
    this.refreshOutputs(cycle, false);
  }

  // ----------------------------------------------------------------- reset

  /** Peripheral reset (RCC_APBxPRSTR) and chip reset: all registers to their reset values. */
  reset(): void {
    this.onDmaDrop?.();
    const cycle = this.ctx.cpu.cycles;
    this.ctx.sched.cancel(this.runKind);
    this.ctx.sched.cancel(this.planKind);
    this.clk = this.ctx.clockOn(this.def);
    this.setTrgo(0, cycle);
    this.ctlr1 = this.ctlr2 = this.smcfgr = this.dmainter = this.intfr = this.chctlr1 = this.chctlr2 = this.ccer = this.ccerAct = 0;
    this.pscReg = this.rptcr = this.bdtr = this.dmacfgr = 0;
    this.pscAct = this.repCnt = 0;
    this.arrReg = this.arrAct = this.def.params['atrlr'] ?? 0xffff; // PA regs.reset (the TRM of the CH32V003 says 0, Q-030); RM CH32V00x 11.4 / 12.4: 0xFFFF
    for (let i = 0; i < 4; i++) {
      this.ccrReg[i] = this.ccrAct[i] = 0;
      this.ref[i] = this.dtMain[i] = 0;
      this.dtComp[i] = 1;
      this.icCount[i] = 0;
      this.high[i] = 0;
    }
    this.ocmAct.fill(0);
    this.dtAt.fill(Infinity);
    this.dtLv.fill(0);
    this.locked = this.gate = this.dirty = false;
    this.clr = this.fast = this.ovf = 0;
    this.cnt = this.dir = 0;
    this.zeroPhase(cycle);
    this.lateAt = Infinity;
    this.lateMask = 0;
    this.lastRead = 0;
    this.inLevel.fill(-1);
    this.inNet.fill(-1);
    this.inScan.fill(0);
    this.rawLevel.fill(0);
    this.fOut.fill(0);
    this.fPend.fill(Infinity);
    this.fHold.fill(Infinity);
    this.fBreak.fill(0);
    this.sampleBase = cycle;
    this.edges = [];
    this.etrCount = 0;
    this.trgiLevel = 0;
    this.burst = this.burstSource = 0;
    this.snapAt = -1;
    this.snap.fill(0);
    const remap = this.afio.mapping(this.def);
    this.lsiIn = this.lsiSelected();
    if (remap !== this.remap) this.moveOutputs(remap);
    else this.refreshOutputs(cycle, true);
  }

  visitState(a: StateArchive): void {
    this.ctlr1 = a.num('ctlr1', this.ctlr1);
    this.ctlr2 = a.num('ctlr2', this.ctlr2);
    this.smcfgr = a.num('smcfgr', this.smcfgr);
    this.dmainter = a.num('dmainter', this.dmainter);
    this.intfr = a.num('intfr', this.intfr);
    this.chctlr1 = a.num('chctlr1', this.chctlr1);
    this.chctlr2 = a.num('chctlr2', this.chctlr2);
    this.ccer = a.num('ccer', this.ccer);
    this.pscReg = a.num('pscReg', this.pscReg);
    this.arrReg = a.num('arrReg', this.arrReg);
    this.rptcr = a.num('rptcr', this.rptcr);
    this.bdtr = a.num('bdtr', this.bdtr);
    this.dmacfgr = a.num('dmacfgr', this.dmacfgr);
    this.pscAct = a.num('pscAct', this.pscAct);
    this.arrAct = a.num('arrAct', this.arrAct);
    this.repCnt = a.num('repCnt', this.repCnt);
    this.ccerAct = a.num('ccerAct', this.ccerAct);
    this.locked = a.bool('locked', this.locked);
    this.clk = a.bool('clk', this.clk);
    this.lastRead = a.num('lastRead', this.lastRead);
    a.i8s('ocmAct', this.ocmAct);
    // counter
    this.cnt = a.num('cnt', this.cnt);
    this.baseCycle = a.num('baseCycle', this.baseCycle);
    this.dir = a.num('dir', this.dir);
    this.pscCnt = a.num('pscCnt', this.pscCnt);
    this.gate = a.bool('gate', this.gate);
    this.dirty = a.bool('dirty', this.dirty);
    this.lateAt = a.num('lateAt', this.lateAt);
    this.lateMask = a.num('lateMask', this.lateMask);
    a.f64s('ccrReg', this.ccrReg);
    a.f64s('ccrAct', this.ccrAct);
    this.snapAt = a.num('snapAt', this.snapAt);
    a.f64s('snap', this.snap);
    // outputs
    this.clr = a.num('clr', this.clr);
    this.fast = a.num('fast', this.fast);
    this.ovf = a.num('ovf', this.ovf);
    a.f64s('dtAt', this.dtAt);
    a.i8s('ref', this.ref);
    a.i8s('dtMain', this.dtMain);
    a.i8s('dtComp', this.dtComp);
    a.i8s('dtLv', this.dtLv);
    a.i8s('outCode', this.outCode);
    a.u8s('outLevel', this.outLevel);
    // inputs
    a.f64s('inScan', this.inScan);
    a.f64s('icCount', this.icCount);
    a.i32s('inNet', this.inNet);
    a.i8s('inLevel', this.inLevel);
    a.i8s('rawLevel', this.rawLevel);
    a.i8s('fOut', this.fOut);
    a.f64s('fPend', this.fPend);
    a.f64s('fHold', this.fHold);
    a.f64s('fBreak', this.fBreak);
    this.sampleBase = a.num('sampleBase', this.sampleBase);
    a.i8s('high', this.high);
    this.etrCount = a.num('etrCount', this.etrCount);
    this.trgiLevel = a.num('trgiLevel', this.trgiLevel);
    this.trgo = a.num('trgo', this.trgo);
    this.burst = a.num('burst', this.burst);
    this.burstSource = a.num('burstSource', this.burstSource);
    this.edges = a.list('edges', this.edges);
    // (a load must not drive anything: the levels are part of the GPIO state and the pins keep their histories until they are truncated)
    if (a.loading) {
      this.remap = this.afio.mapping(this.def);
      this.lsiIn = this.lsiSelected();
    }
  }
}
