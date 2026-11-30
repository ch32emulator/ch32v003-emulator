// TIM1 (advanced-control, TRM chapter 10) and TIM2 (general-purpose, TRM chapter 11); ZADANI.md §5.2 bod 3, §6.4, §8.3.
// Registers (16 bit at a stride of 4): CTLR1 +0x00, CTLR2 +0x04, SMCFGR +0x08, DMAINTENR +0x0C, INTFR +0x10, SWEVGR +0x14, CHCTLR1 +0x18,
// CHCTLR2 +0x1C, CCER +0x20, CNT +0x24, PSC +0x28, ATRLR +0x2C, RPTCR +0x30 (TIM1), CH1CVR…CH4CVR +0x34…0x40, BDTR +0x44 (TIM1),
// DMACFGR +0x48, DMAADR +0x4C. The programming model is that of the STM32F1 timers (the TRM chapters follow it; differences are
// the CH32 additions CAPLVL / TMR_CAP_OV_EN of CTLR1, which are stored but not emulated, and CHxCVR bit 16).
//
// COUNTER (§5.2 bod 3: nothing ticks per cycle). With the internal clock the counter is a pure function of the cycle counter:
// CNT = `cnt` at the cycle `base`, one step per `psc + 1` cycles (PCLK = HCLK, TRM 3.4.1: the timers are on the AHB clock).
// The timeline of the timer is the set of INTERESTING TICKS: the update tick (overflow / underflow / turn of the center-aligned
// count) and the tick at which CNT equals the compare value of a channel in output mode. Between them nothing happens, so one
// scheduler event `TIM_RUN` is planned for the next of them (and of the pending dead-time and input-edge items); it runs the
// timeline up to its cycle (`process`). Every register access first runs the timeline up to the cycle of the access, so reads
// see the exact state and the order of events is the same whatever the scheduler is.
//
// OUTPUTS: OCxREF follows the mode in OCxM (PWM 1/2 are functions of CNT, CCRx and the direction; toggle / active / inactive act
// on the compare match; forced modes). The pin level comes from OCxREF, the polarity CCxP / CCxNP, the enables CCxE / CCxNE and
// (TIM1) MOE, OSSI, OISx, with the dead-time generator when both outputs of a channel are enabled (TRM 10.3.5–10.3.7,
// STM32F1 RM table "Output control bits for complementary OCx and OCxN channels with break feature"). The pin is driven as an
// alternate function through `Gpio.setAfLevel` at the time of the event; a disabled output releases the pin (A-040).
//
// INPUTS are SENSITIVE INPUTS (§6.4 pravidlo 2): TI1…TI4 (capture, encoder, trigger), ETR (external clock, trigger) and BKIN. The
// timer derives their edges itself from the HISTORY of the pin nets (pravidlo 4, like EXTI): `advance` examines the changes
// (the optional digital filter ICxF / ETF: an edge is accepted when the level stays for N samples, otherwise it is a glitch),
// queues the edges at (cycle of the edge + input synchronizer, A-040) and `plan` schedules the next look (TIM_PLAN). The semantic
// lookahead is 0: a capture or an encoder step can follow an edge within the synchronizer delay (§6.4 table).
//
// Not emulated (warning `W-TIM`): TI1S (hall sensor XOR), CCPC/CCUS/COMG preloaded control bits, OSSR, LOCK, DMA burst mode
// (DMACFGR/DMAADR), ETR clearing of OCxREF (OCxCE), CAPLVL, TMR_CAP_OV_EN.
import { BusStatus } from '../bus/bus';
import { Peripheral32 } from '../bus/peripheral';
import type { Net } from '../nets/netset';
import type { SensitiveInput, SensitiveSource } from '../nets/sensitive';
import { EventKind, Irq } from './context';
import type { ChipContext } from './context';
import type { Afio } from './afio';
import type { Gpio, PortName } from './gpio';
import type { Pfic } from './pfic';

// CTLR1 (TRM 10.4.1)
const CEN = 1 << 0;
const UDIS = 1 << 1;
const URS = 1 << 2;
const OPM = 1 << 3;
const DIR = 1 << 4;
const ARPE = 1 << 7;
// CTLR2 (10.4.2)
const CCPC = 1 << 0;
const CCUS = 1 << 2;
const TI1S = 1 << 7;
// SMCFGR (10.4.3)
const MSM = 1 << 7;
const ECE = 1 << 14;
const ETP = 1 << 15;
// INTFR (10.4.5) and DMAINTENR (10.4.4)
const UIF = 1 << 0;
const COMIF = 1 << 5;
const TIF = 1 << 6;
const BIF = 1 << 7;
const FLAG_MASK_ADV = 0x1ffff & ~(1 << 8) & ~(0x7 << 13);
const FLAG_MASK_GEN = (1 << 0) | (0xf << 1) | (1 << 6) | (0xf << 9);
// BDTR (10.4.18)
const OSSI = 1 << 10;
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

type Pin = readonly [PortName, number];
/** Pins by remap (TRM 7.3.2.1): [remap][channel]. */
const TIM1_CH: ReadonlyArray<readonly Pin[]> = [
  [['D', 2], ['A', 1], ['C', 3], ['C', 4]],
  [['C', 6], ['C', 7], ['C', 0], ['D', 3]],
  [['D', 2], ['A', 1], ['C', 3], ['C', 4]],
  [['C', 4], ['C', 7], ['C', 5], ['D', 4]],
];
const TIM1_CHN: ReadonlyArray<readonly Pin[]> = [
  [['D', 0], ['A', 2], ['D', 1]],
  [['C', 3], ['C', 4], ['D', 1]],
  [['D', 0], ['A', 2], ['D', 1]],
  [['C', 3], ['D', 2], ['C', 6]],
];
const TIM1_ETR_PIN: readonly Pin[] = [['C', 5], ['C', 5], ['D', 4], ['C', 2]];
const TIM1_BKIN_PIN: readonly Pin[] = [['C', 2], ['C', 1], ['C', 2], ['C', 1]];
const TIM2_CH: ReadonlyArray<readonly Pin[]> = [
  [['D', 4], ['D', 3], ['C', 0], ['D', 7]],
  [['C', 5], ['C', 2], ['D', 2], ['C', 1]],
  [['C', 1], ['D', 3], ['C', 0], ['D', 7]],
  [['C', 1], ['C', 7], ['D', 6], ['D', 5]],
];

/** Input filter ICxF / ETF (TRM 10.4.3, 10.4.7): [sampling divider relative to fDTS (0: fCK_INT), N samples]. */
const FILTER: ReadonlyArray<readonly [number, number]> = [
  [0, 0], [0, 2], [0, 4], [0, 8], [2, 6], [2, 8], [4, 6], [4, 8], [8, 6], [8, 8], [16, 5], [16, 6], [16, 8], [32, 5], [32, 6], [32, 8],
];

export interface TimDef {
  /** 0 = TIM1, 1 = TIM2 (target of the scheduler events and the ITR wiring). */
  readonly n: 0 | 1;
  readonly name: string;
  readonly base: number;
  readonly advanced: boolean;
}

export const TIM1_DEF: TimDef = { n: 0, name: 'TIM1', base: 0x40012c00, advanced: true };
export const TIM2_DEF: TimDef = { n: 1, name: 'TIM2', base: 0x40000000, advanced: false };

/** Trigger and DMA request sources of a timer (the DMA of M12 maps them to channels, TRM table 8-2). */
export const TimDma = { UP: 0, CC1: 1, CC2: 2, CC3: 3, CC4: 4, COM: 5, TRIG: 6 } as const;

export interface TimState {
  ctlr1: number; ctlr2: number; smcfgr: number; dmainter: number; intfr: number; chctlr1: number; chctlr2: number; ccer: number;
  pscReg: number; arrReg: number; rptcr: number; ccrReg: number[]; bdtr: number; dmacfgr: number; dmaadr: number;
  // active (shadow) values
  pscAct: number; arrAct: number; ccrAct: number[]; repCnt: number;
  // counter
  cnt: number; base: number; dir: number; pscCnt: number; gate: boolean;
  // outputs
  ref: number[]; dtMain: number[]; dtComp: number[]; dtAt: number[]; dtLv: number[]; driven: number[];
  // inputs
  inLevel: number[]; rawLevel: number[]; inScan: number[]; inNet: number[]; edges: number[]; icCount: number[]; etrCount: number; trgiLevel: number; lastSeq: number;
  high: number[];
}

export class Tim extends Peripheral32 implements SensitiveSource {
  readonly name: string;
  readonly base: number;
  readonly size = 0x400;
  /** The other timer (ITR wiring: TIM1.TRGO → TIM2.ITR0, TIM2.TRGO → TIM1.ITR1, TRM table 10-2). */
  peer: Tim | null = null;
  /** DMA request of the timer (source of `TimDma`); wired by the DMA controller (M12). */
  onDmaRequest: ((source: number) => void) | null = null;
  /** The timer produced a compare match / TRGO event that the ADC can use as a trigger (source: 1…4 = CCx, 0 = TRGO); wired by the ADC (M12). */
  onTrigger: ((source: number, cycle: number) => void) | null = null;

  private readonly adv: boolean;
  private readonly n: 0 | 1;
  private readonly runKind: number;
  private readonly planKind: number;

  private ctlr1 = 0; private ctlr2 = 0; private smcfgr = 0; private dmainter = 0; private intfr = 0;
  private chctlr1 = 0; private chctlr2 = 0; private ccer = 0;
  private pscReg = 0; private arrReg = 0; private rptcr = 0; private bdtr = 0; private dmacfgr = 0; private dmaadr = 0;
  private readonly ccrReg = [0, 0, 0, 0];
  private pscAct = 0; private arrAct = 0; private repCnt = 0;
  private readonly ccrAct = [0, 0, 0, 0];

  private cnt = 0;
  /** Cycle of the last counter step (the prescaler phase starts here). */
  private baseCycle = 0;
  private dir = 0;
  /** Prescaler counter of an external clock (the internal clock derives it from the cycles). */
  private pscCnt = 0;
  /** Gated mode: the trigger input is high. */
  private gate = false;

  private readonly ref = [0, 0, 0, 0];
  /** Outputs of the dead-time generator: OCx_DT and OCxN_DT. */
  private readonly dtMain = [0, 0, 0, 0];
  private readonly dtComp = [0, 0, 0, 0];
  /** Pending dead-time application per output (index 2·ch + (0 main, 1 complement)): cycle (Infinity: none) and level. */
  private readonly dtAt = new Array<number>(8).fill(Infinity);
  private readonly dtLv = new Array<number>(8).fill(0);
  /** Level the timer drives on the pin of each output (index ch; 4 + ch for the complementary): −1 released. */
  private readonly driven = new Array<number>(8).fill(-1);
  private drivenPin: Array<Pin | null> = new Array<Pin | null>(8).fill(null);

  // inputs
  private readonly inLevel = new Int8Array(INPUTS).fill(-1);
  private readonly inScan = new Float64Array(INPUTS);
  private readonly inNet = new Int32Array(INPUTS).fill(-1);
  /** Accepted input edges not yet processed, sorted: triples (cycle, input, level). */
  private edges: number[] = [];
  private readonly icCount = [0, 0, 0, 0];
  private etrCount = 0;
  private trgiLevel = 0;
  private readonly high = [0, 0, 0, 0];
  private lastSeq = 0;
  private remap = 0;

  constructor(
    private readonly ctx: ChipContext,
    private readonly pfic: Pfic,
    private readonly afio: Afio,
    private readonly ports: Readonly<Record<PortName, Gpio>>,
    private readonly clockEnabled: () => boolean,
    def: TimDef,
  ) {
    super();
    this.name = def.name;
    this.base = def.base;
    this.adv = def.advanced;
    this.n = def.n;
    this.runKind = def.n === 0 ? EventKind.TIM1_RUN : EventKind.TIM2_RUN;
    this.planKind = def.n === 0 ? EventKind.TIM1_PLAN : EventKind.TIM2_PLAN;
    ctx.sched.setHandler(this.runKind, (cycle) => { this.process(cycle); this.replan(); });
    ctx.sched.setHandler(this.planKind, (cycle) => this.onPlan(cycle));
    afio.listeners.push(() => this.applyRemap());
  }

  // ------------------------------------------------------------------ helpers

  private warnUnsupported(what: string): void {
    this.ctx.warn('W-TIM', `${this.name}: ${what} is not emulated`);
  }

  private ccs(ch: number): number {
    return ((ch < 2 ? this.chctlr1 : this.chctlr2) >>> ((ch & 1) * 8)) & 3;
  }
  private ocm(ch: number): number {
    return (((ch < 2 ? this.chctlr1 : this.chctlr2) >>> ((ch & 1) * 8 + 4)) & 7);
  }
  private ocpe(ch: number): boolean {
    return (((ch < 2 ? this.chctlr1 : this.chctlr2) >>> ((ch & 1) * 8 + 3)) & 1) !== 0;
  }
  private icf(input: number): number {
    return (((input < 2 ? this.chctlr1 : this.chctlr2) >>> ((input & 1) * 8 + 4)) & 15);
  }
  private icpsc(ch: number): number {
    return (((ch < 2 ? this.chctlr1 : this.chctlr2) >>> ((ch & 1) * 8 + 2)) & 3);
  }
  private cce(ch: number): boolean { return ((this.ccer >>> (4 * ch)) & 1) !== 0; }
  private ccp(ch: number): number { return (this.ccer >>> (4 * ch + 1)) & 1; }
  private ccne(ch: number): boolean { return this.adv && ch < 3 && ((this.ccer >>> (4 * ch + 2)) & 1) !== 0; }
  private ccnp(ch: number): number { return (this.ccer >>> (4 * ch + 3)) & 1; }
  private get sms(): number { return this.smcfgr & 7; }
  private get ts(): number { return (this.smcfgr >>> 4) & 7; }
  private get cms(): number { return (this.ctlr1 >>> 5) & 3; }
  private get moe(): boolean { return !this.adv || (this.bdtr & MOE) !== 0; }
  private get mms(): number { return (this.ctlr2 >>> 4) & 7; }

  /** Is the counter clocked by CK_INT (no encoder, no external clock mode 1 or 2)? */
  private internalClock(): boolean {
    const s = this.sms;
    return (s === 0 || s >= 4 && s <= 6) && (this.smcfgr & ECE) === 0;
  }

  /** Does the counter count now (CEN, and in gated mode the gate open)? */
  private running(): boolean {
    return (this.ctlr1 & CEN) !== 0 && (this.sms !== 5 || this.gate);
  }

  private scale(): number {
    return this.pscAct + 1;
  }

  private timeOf(cycle: number): number {
    return this.ctx.time.timeOf(cycle);
  }

  // -------------------------------------------------------------------- pins

  private pinOf(kind: 'ch' | 'chn' | 'etr' | 'bkin', ch = 0): Pin | null {
    if (!this.adv) return kind === 'ch' ? TIM2_CH[this.remap]![ch]! : kind === 'etr' ? TIM2_CH[this.remap]![0]! : null;
    switch (kind) {
      case 'ch': return TIM1_CH[this.remap]![ch]!;
      case 'chn': return TIM1_CHN[this.remap]![ch]!;
      case 'etr': return TIM1_ETR_PIN[this.remap]!;
      default: return TIM1_BKIN_PIN[this.remap]!;
    }
  }

  private inputNet(input: number): Net | null {
    const pin = input < 4 ? this.pinOf('ch', input) : input === IN_ETR ? this.pinOf('etr') : this.pinOf('bkin');
    if (pin === null) return null;
    return this.ctx.nets.pinNet(this.ctx.index, `P${pin[0]}${pin[1]}`);
  }

  private applyRemap(): void {
    const remap = this.n === 0 ? this.afio.tim1Remap : this.afio.tim2Remap;
    if (remap === this.remap) return;
    this.process(this.ctx.cpu.cycles);
    this.advanceInputs(this.ctx.keyTimeNs());
    this.releaseDriven();
    this.moveIdle(remap);
    this.refreshOutputs(this.ctx.cpu.cycles, true);
    this.reconfigureInputs();
    this.replan();
  }

  /** Let go of the levels the timer drives on its pins (the idle level stays, so that the pins never float in between). */
  private releaseDriven(): void {
    for (let i = 0; i < 8; i++) {
      const p = this.drivenPin[i];
      if (p !== null && p !== undefined) this.ports[p[0]].setAfLevel(p[1], -1);
      this.drivenPin[i] = null;
      this.driven[i] = -1;
    }
  }

  /** Channel pins (TIMx_CHy and the complementary TIM1_CHyN) of mapping `remap`. */
  private channelPins(remap: number): Pin[] {
    const out: Pin[] = [...(this.n === 0 ? TIM1_CH : TIM2_CH)[remap]!];
    if (this.adv) out.push(...TIM1_CHN[remap]!);
    return out;
  }

  /**
   * The channel pins of the mapping idle low as alternate-function outputs while the output is off (A-040). A change of the mapping gives the new
   * pins their idle level BEFORE the pins that are left lose it (a pin of both mappings never floats, no spurious `W-GPIO-AF`); the pins left
   * float, as the comment of examples/tim2_pwm_remap says.
   */
  private moveIdle(remap: number): void {
    const keep = this.channelPins(remap);
    const old = this.channelPins(this.remap);
    this.remap = remap;
    for (const p of keep) this.ports[p[0]].setAfIdle(p[1], 0);
    for (const p of old) if (!keep.some((k) => k[0] === p[0] && k[1] === p[1])) this.ports[p[0]].setAfIdle(p[1], -1);
  }

  // ----------------------------------------------------------------- outputs

  /** Dead time in cycles (TRM 10.4.18 DTG, Tdtg = Tdts, CKD 10.4.1). */
  private deadTimeCycles(): number {
    const dtg = this.bdtr & 0xff;
    const ckd = (this.ctlr1 >>> 8) & 3;
    const tdts = ckd === 1 ? 2 : ckd === 2 ? 4 : 1;
    let units: number;
    if ((dtg & 0x80) === 0) units = dtg;
    else if ((dtg & 0x40) === 0) units = (64 + (dtg & 0x3f)) * 2;
    else if ((dtg & 0x20) === 0) units = (32 + (dtg & 0x1f)) * 8;
    else units = (32 + (dtg & 0x1f)) * 16;
    return units * tdts;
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
    this.emitOcRef(ch, v, cycle);
  }

  /** Level of the pin of output `idx` (ch for the main, 4 + ch for the complementary) from the state, or −1 (not driven). */
  private pinLevel(ch: number, comp: boolean): number {
    const e = this.cce(ch);
    const ne = this.ccne(ch);
    if (comp ? !ne : !e) return -1;
    if (!this.moe) {
      // break / idle state (TRM 10.3.7): OSSI = 1 forces the idle level OISx, otherwise the output is disabled
      if ((this.bdtr & OSSI) === 0) return 0;
      return (this.ctlr2 >>> (8 + 2 * ch + (comp ? 1 : 0))) & 1;
    }
    const both = e && ne;
    if (!comp) return (both ? this.dtMain[ch]! : this.ref[ch]!) ^ this.ccp(ch);
    return (both ? this.dtComp[ch]! : this.ref[ch]!) ^ this.ccnp(ch);
  }

  /** Recompute the pins and drive the ones that changed at `cycle` (`force`: drive again, e.g. after a remap). */
  private refreshOutputs(cycle: number, force: boolean): void {
    const t = cycle === this.ctx.cpu.cycles ? undefined : this.timeOf(cycle);
    const nch = 4;
    for (let ch = 0; ch < nch; ch++) {
      for (let c = 0; c < 2; c++) {
        if (c === 1 && !(this.adv && ch < 3)) continue;
        const idx = ch + 4 * c;
        const out = this.ccs(ch) === 0 ? this.pinLevel(ch, c === 1) : -1;
        const pin = this.pinOf(c === 1 ? 'chn' : 'ch', ch);
        if (pin === null) continue;
        if (!force && out === this.driven[idx]) continue;
        if (out < 0) {
          if (this.drivenPin[idx] !== null) this.ports[this.drivenPin[idx]![0]].setAfLevel(this.drivenPin[idx]![1], -1, t);
          this.drivenPin[idx] = null;
        } else {
          this.ports[pin[0]].setAfLevel(pin[1], out as 0 | 1, t);
          this.drivenPin[idx] = pin;
        }
        this.driven[idx] = out;
      }
    }
  }

  /** TRGO and ADC trigger output of OCxREF (MMS 100…111, TRM 10.4.2). */
  private emitOcRef(ch: number, v: number, cycle: number): void {
    if (v === 1 && this.mms === 4 + ch) this.emitTrgo(cycle);
  }

  // ---------------------------------------------------------------- counting


  /** Move the counter by `k` steps that cross no interesting tick (monotonic). */
  private move(k: number): void {
    if (this.dir === 0) this.cnt = Math.min(this.cnt + k, 0xffff);
    else this.cnt = Math.max(this.cnt - k, 0);
  }

  /** Bring the counter to `cycle` by whole steps (no interesting tick lies before it, `process` ran first). */
  private advanceTo(cycle: number): void {
    if (!this.running() || !this.internalClock() || cycle <= this.baseCycle) return;
    const s = this.scale();
    const k = Math.floor((cycle - this.baseCycle) / s);
    if (k > 0) {
      this.move(k);
      this.baseCycle += k * s;
    }
  }

  /** Steps from counter value `c` counting in direction `d` to the update tick (overflow, underflow, turn). */
  private stepsToUpdate(c: number, d: number): number {
    const arr = this.arrAct;
    if (this.cms === 0) return d === 0 ? (c <= arr ? arr - c + 1 : 0x10000 - c) : c + 1;
    return d === 0 ? (c < arr ? arr - c : 1) : (c > 0 ? c : 1);
  }

  /**
   * Value of CNT at `cycle` without changing the state (debugger, `peek`): follows the update ticks that have not been processed
   * yet (a stopped chip does not run its events up to its last cycle); shadow registers are not reloaded here.
   */
  private cntAt(cycle: number): number {
    if (!this.running() || !this.internalClock() || cycle <= this.baseCycle) return this.cnt;
    const s = this.scale();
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
      if (this.cms === 0) c = d === 0 ? 0 : this.arrAct;
      else { c = d === 0 ? this.arrAct : 0; d = 1 - d; }
    }
    return c;
  }

  /** Steps from the current state to the next interesting tick (update or compare match), Infinity: none. */
  private stepsToNext(): number {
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
    if (!this.running() || !this.internalClock()) return Infinity;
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
    const wasUp = this.dir === 0;
    if (this.cms === 0) {
      if (this.dir === 0) {
        if (this.cnt === arr || this.cnt >= 0xffff) { this.cnt = 0; turn = true; } else this.cnt++;
      } else if (this.cnt === 0) { this.cnt = arr; turn = true; } else this.cnt--;
    } else if (this.dir === 0) {
      this.cnt = Math.min(this.cnt + 1, 0xffff);
      if (this.cnt >= arr) { this.cnt = arr; this.dir = 1; turn = true; }
    } else {
      if (this.cnt > 0) this.cnt--;
      if (this.cnt === 0) { this.dir = 0; turn = true; }
    }
    if (turn) this.onTurn(cycle);
    this.afterCount(cycle, wasUp);
  }

  /** The counter overflowed / underflowed / turned: repetition counter and update event (TRM 10.2.3). */
  private onTurn(cycle: number): void {
    if (this.adv) {
      if (this.repCnt === 0) { this.repCnt = this.rptcr & 0xff; this.updateEvent(cycle, true); } else this.repCnt--;
    } else this.updateEvent(cycle, true);
  }

  /** Update event (UEV): the shadow registers are loaded unless UDIS (TRM 10.2.3). */
  private updateEvent(cycle: number, fromCounter: boolean): void {
    if ((this.ctlr1 & UDIS) !== 0) return;
    const scaleChanged = this.pscAct !== this.pscReg;
    this.pscAct = this.pscReg;
    this.arrAct = this.arrReg;
    for (let ch = 0; ch < 4; ch++) this.ccrAct[ch] = this.ccrReg[ch]!;
    if (scaleChanged) this.baseCycle = cycle; // the prescaler counter restarts with the new value
    if (this.adv && (this.bdtr & AOE) !== 0 && !this.breakActive()) this.bdtr |= MOE; // automatic output enable
    if (fromCounter || (this.ctlr1 & URS) === 0) this.setFlag(UIF, TimDma.UP);
    if (this.mms === 2) this.emitTrgo(cycle);
    if ((this.ctlr1 & OPM) !== 0 && fromCounter) this.ctlr1 &= ~CEN;
  }

  /** Compare matches of the output channels after the counter reached its current value, then the PWM levels. */
  private afterCount(cycle: number, movedUp: boolean): void {
    for (let ch = 0; ch < 4; ch++) {
      if (this.ccs(ch) !== 0 || this.ccrAct[ch] !== this.cnt) continue;
      // center-aligned modes 1/2 flag only one direction of the count (CMS, TRM 10.4.1)
      const cms = this.cms;
      if (cms === 1 && movedUp) continue;
      if (cms === 2 && !movedUp) continue;
      this.setFlag(2 << ch, 1 + ch);
      this.onTrigger?.(1 + ch, cycle);
      const m = this.ocm(ch);
      if (m === 1) this.setRef(ch, 1, cycle);
      else if (m === 2) this.setRef(ch, 0, cycle);
      else if (m === 3) this.setRef(ch, 1 - this.ref[ch]!, cycle);
    }
    this.recomputePwm(cycle);
  }

  /** PWM modes: OCxREF as a function of CNT, CCRx and the direction (TRM 10.3.5). */
  private recomputePwm(cycle: number): void {
    for (let ch = 0; ch < 4; ch++) {
      if (this.ccs(ch) !== 0) continue;
      const m = this.ocm(ch);
      if (m < 6) continue;
      const v = this.ccrAct[ch]!;
      const pwm1 = this.dir === 0 ? this.cnt < v : this.cnt <= v;
      this.setRef(ch, (m === 6 ? pwm1 : !pwm1) ? 1 : 0, cycle);
    }
  }

  /** Forced output modes and the level after a mode change (OCxM 100 = low, 101 = high). */
  private applyForced(ch: number, cycle: number): void {
    const m = this.ocm(ch);
    if (m === 4) this.setRef(ch, 0, cycle);
    else if (m === 5) this.setRef(ch, 1, cycle);
    else if (m >= 6) this.recomputePwm(cycle);
  }

  // ---------------------------------------------------------- flags and IRQ

  /** Set the flags `mask`; `dmaSource` (`TimDma`, −1: none) raises the DMA request when it is enabled in DMAINTENR (bit 8 + source). */
  private setFlag(mask: number, dmaSource: number): void {
    this.intfr |= mask;
    if (dmaSource >= 0 && ((this.dmainter >>> (8 + dmaSource)) & 1) !== 0) this.onDmaRequest?.(dmaSource);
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
    return this.adv ? [Irq.TIM1_BRK, Irq.TIM1_UP, Irq.TIM1_TRG_COM, Irq.TIM1_CC][line]! : Irq.TIM2;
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

  /** TRGO pulse to the other timer (ITR) at `cycle`. */
  private emitTrgo(cycle: number): void {
    this.onTrigger?.(0, cycle);
    this.peer?.onItr(this.n === 0 ? 0 : 1, cycle); // TIM1 → TIM2.ITR0, TIM2 → TIM1.ITR1 (TRM table 10-2)
  }

  /** TRGO of the peer reaches this timer as ITRx (TS 000…011); only the selected one drives the slave controller (TRM 10.3.10). */
  private onItr(itr: number, cycle: number): void {
    if (this.ts !== itr || this.sms < 4) return;
    this.process(cycle);
    this.onTrgi(1, cycle);
    this.onTrgi(0, cycle);
    this.replan();
  }

  /** The trigger input TRGI changed to `level` at `cycle`: slave mode controller (SMS 100…111, TRM 10.3.8, 10.3.10). */
  private onTrgi(level: number, cycle: number): void {
    const was = this.trgiLevel;
    this.trgiLevel = level;
    const s = this.sms;
    if (s < 4) return;
    if (s === 5) {
      this.advanceTo(cycle);
      if (this.gate !== (level === 1)) {
        this.gate = level === 1;
        this.baseCycle = cycle;
        this.setFlag(TIF, TimDma.TRIG);
      }
      return;
    }
    if (level === 1 && was === 0) {
      this.setFlag(TIF, TimDma.TRIG);
      if (s === 4) this.resetCounter(cycle, true);
      else if (s === 6) {
        if ((this.ctlr1 & CEN) === 0) { this.ctlr1 |= CEN; this.baseCycle = cycle; if (this.mms === 1) this.emitTrgo(cycle); }
      } else if (s === 7) this.extStep(cycle);
    }
  }

  // --------------------------------------------------------- counter control

  /** UG and the reset slave mode: re-initialise the counter and the prescaler, load the shadow registers (TRM 10.4.6). */
  private resetCounter(cycle: number, slave: boolean): void {
    void slave;
    this.advanceTo(cycle);
    this.cnt = this.dir === 1 && this.cms === 0 ? this.arrReg : 0;
    if (this.cms !== 0) this.dir = 0;
    this.baseCycle = cycle;
    this.pscCnt = 0;
    this.repCnt = this.adv ? this.rptcr & 0xff : 0;
    if ((this.ctlr1 & UDIS) === 0) {
      this.pscAct = this.pscReg;
      this.arrAct = this.arrReg;
      for (let ch = 0; ch < 4; ch++) this.ccrAct[ch] = this.ccrReg[ch]!;
      if (this.cms === 0 && this.dir === 1) this.cnt = this.arrAct;
      if (this.adv && (this.bdtr & AOE) !== 0 && !this.breakActive()) this.bdtr |= MOE;
      if ((this.ctlr1 & URS) === 0) this.setFlag(UIF, TimDma.UP);
    }
    if (this.mms === 0 && !slave) this.emitTrgo(cycle);
    if (this.mms === 2) this.emitTrgo(cycle);
    this.recomputePwm(cycle);
  }

  /** One step of an external clock (ETR, ITR, encoder step handled by the caller) through the prescaler. */
  private extStep(cycle: number): void {
    if (!this.running()) return;
    if (this.pscCnt < this.pscAct) { this.pscCnt++; return; }
    this.pscCnt = 0;
    this.stepCounter(cycle);
  }

  // ------------------------------------------------------------ input edges

  /** Level of the polarity-adjusted filtered input TIxFPy (TRM 10.2.2). */
  private tiLevel(input: number): number {
    return this.inLevel[input]! < 0 ? 0 : this.inLevel[input]!;
  }

  /** An accepted (filtered) input edge reaches the timer at `cycle`. */
  private onEdge(cycle: number, input: number, level: number): void {
    this.inLevel[input] = level;
    if (input === IN_BKIN) { this.onBreakInput(cycle, level); return; }
    if (input === IN_ETR) { this.onEtr(cycle, level); return; }
    // encoder interface (SMS 001…011, TRM 10.3.9, Table 10-1)
    const s = this.sms;
    if (s >= 1 && s <= 3 && input < 2) {
      const tix = (i: number): number => this.tiLevel(i) ^ this.ccp(i);
      const other = tix(1 - input);
      const rising = (tix(input) === 1);
      let up: boolean | null = null;
      if (input === 0 && s !== 1) up = rising ? other === 0 : other === 1; // counts on TI1FP1 edges
      if (input === 1 && s !== 2) up = rising ? other === 1 : other === 0; // counts on TI2FP2 edges
      if (up !== null && this.running()) {
        this.dir = up ? 0 : 1;
        this.pscCnt = 0;
        this.stepCounter(cycle);
      }
    }
    // capture channels
    for (let ch = 0; ch < 4; ch++) this.captureCheck(ch, input, level, cycle);
    // trigger input of the slave controller (TS 100…110): TI1F_ED, TI1FP1, TI2FP2
    if (this.sms >= 4) {
      const ts = this.ts;
      if (ts === 4 && input === 0) { this.onTrgi(1, cycle); this.onTrgi(0, cycle); } // TI1F_ED: each edge is a pulse
      else if (ts === 5 && input === 0) this.onTrgi(level ^ this.ccp(0), cycle);
      else if (ts === 6 && input === 1) this.onTrgi(level ^ this.ccp(1), cycle);
    }
  }

  /** Input of channel `ch` is TI(ch) (CCxS 01), the paired TI (10), or TRC (11, not driven by an edge here). */
  private captureSource(ch: number): number {
    const s = this.ccs(ch);
    if (s === 1) return ch;
    if (s === 2) return ch ^ 1;
    return -1;
  }

  private captureCheck(ch: number, input: number, level: number, cycle: number): void {
    if (!this.cce(ch) || this.captureSource(ch) !== input) return;
    const p = this.ccp(ch);
    const np = this.ccnp(ch);
    const both = p === 1 && np === 1;
    const rising = level === 1;
    // CCxP = 0: rising edge; CCxP = 1: falling edge; CCxP = CCxNP = 1: both (TRM 10.4.9)
    if (!both && rising === (p === 1)) return;
    const psc = this.icpsc(ch);
    if (psc !== 0) {
      this.icCount[ch] = this.icCount[ch]! + 1;
      if (this.icCount[ch]! < (1 << psc)) return;
      this.icCount[ch] = 0;
    }
    this.advanceTo(cycle);
    this.ccrReg[ch] = this.cnt;
    this.ccrAct[ch] = this.cnt;
    if ((this.intfr & (2 << ch)) !== 0) this.intfr |= 0x200 << ch; // CCxOF: a capture while CCxIF is still set (TRM 10.3.1)
    this.setFlag(2 << ch, 1 + ch);
  }

  private onEtr(cycle: number, level: number): void {
    const etrf = level ^ ((this.smcfgr & ETP) !== 0 ? 1 : 0);
    if (etrf === 1) {
      const div = 1 << ((this.smcfgr >>> 12) & 3);
      this.etrCount++;
      if (this.etrCount < div) return;
      this.etrCount = 0;
      if ((this.smcfgr & ECE) !== 0) this.extStep(cycle);
    }
    if (this.ts === 7 && this.sms >= 4) this.onTrgi(etrf, cycle);
  }

  private onBreakInput(cycle: number, level: number): void {
    if (!this.adv || (this.bdtr & BKE) === 0) return;
    const active = level === ((this.bdtr & BKP) !== 0 ? 1 : 0);
    if (!active) return;
    this.breakEvent(cycle);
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

  /** Run the timeline of the timer up to `cycle` inclusive: ticks, dead-time edges, then input edges, in cycle order. */
  private process(cycle: number): void {
    for (let guard = 0; guard < 1_000_000; guard++) {
      const tTick = this.nextTickCycle();
      const tDt = this.nextDtCycle();
      const tEdge = this.edges.length > 0 ? this.edges[0]! : Infinity;
      const t = Math.min(tTick, tDt, tEdge);
      if (t > cycle) break;
      if (t === tTick) {
        // the counter reaches the interesting tick: whole steps before it, then one full step
        const k = this.stepsToNext();
        if (k > 1) this.move(k - 1);
        this.baseCycle = t;
        this.stepCounter(t);
      } else if (t === tDt) {
        for (let i = 0; i < 8; i++) {
          if (this.dtAt[i] === t) {
            this.dtAt[i] = Infinity;
            (i & 1 ? this.dtComp : this.dtMain)[i >> 1] = this.dtLv[i]!;
          }
        }
        this.refreshOutputs(t, false);
      } else {
        const c = this.edges.splice(0, 3);
        this.onEdge(c[0]!, c[1]!, c[2]!);
      }
    }
    this.advanceTo(cycle);
  }

  /** Schedule the one `TIM_RUN` event at the earliest item of the timeline. */
  private replan(): void {
    const s = this.ctx.sched;
    s.cancel(this.runKind);
    const t = Math.min(this.nextTickCycle(), this.nextDtCycle(), this.edges.length > 0 ? this.edges[0]! : Infinity);
    if (t !== Infinity) s.schedule(t, this.runKind);
  }

  // -------------------------------------------------------- input scanning

  /** The inputs that something depends on now. */
  private watched(input: number): boolean {
    const s = this.sms;
    switch (input) {
      case 0: case 1: case 2: case 3: {
        for (let ch = 0; ch < 4; ch++) if (this.cce(ch) && this.captureSource(ch) === input) return true;
        if (input < 2 && s >= 1 && s <= 3) return true;
        if (s >= 4 && (this.ts === 4 && input === 0 || this.ts === 5 && input === 0 || this.ts === 6 && input === 1)) return true;
        return false;
      }
      case IN_ETR: return (this.smcfgr & ECE) !== 0 || (s >= 4 && this.ts === 7);
      default: return this.adv && (this.bdtr & BKE) !== 0;
    }
  }

  /** Number of CK_INT cycles of the input filter of `input` (0: none). */
  private filterCycles(input: number): number {
    const f = input === IN_ETR ? (this.smcfgr >>> 8) & 15 : this.icf(input);
    const [div, nSamples] = FILTER[f]!;
    if (nSamples === 0) return 0;
    const ckd = (this.ctlr1 >>> 8) & 3;
    const tdts = ckd === 1 ? 2 : ckd === 2 ? 4 : 1;
    return nSamples * (div === 0 ? 1 : div * tdts);
  }

  private reconfigureInputs(): void {
    const ctx = this.ctx;
    const t = ctx.keyTimeNs();
    for (let i = 0; i < INPUTS; i++) {
      const net = this.watched(i) ? this.inputNet(i) : null;
      if (net === null) {
        this.inNet[i] = -1;
      } else if (this.inNet[i] !== net.id) {
        this.inNet[i] = net.id;
        this.inScan[i] = t;
        this.rawLevel[i] = ctx.nets.levelBefore(net, t);
        this.inLevel[i] = this.rawLevel[i]!;
      }
    }
    this.plan();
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
   * The digital filter is a pure delay of N samples; glitches shorter than the filter are not suppressed (A-040, `W-TIM`).
   */
  private advanceInputs(toNs: number, clamp = true): void {
    const ctx = this.ctx;
    for (let i = 0; i < INPUTS; i++) {
      if (this.inNet[i]! < 0 || toNs <= this.inScan[i]!) continue;
      const net = this.netOf(i);
      if (net === null) continue;
      const covered = ctx.nets.coveredUntil(net, ctx.index);
      const upTo = clamp && covered < toNs ? covered : toNs;
      if (upTo <= this.inScan[i]!) continue;
      const fc = this.filterCycles(i);
      if (fc > 0) this.ctx.warn('W-TIM', `${this.name}: the input filter only delays the edges, glitches are not suppressed (A-040)`);
      const end = ctx.nets.levelChanges(net, this.inScan[i]!, upTo, this.rawLevel[i] as 0 | 1, (te, lv) => {
        this.queueEdge(ctx.time.firstCycleAtOrAfter(te) + INPUT_SYNC_CYCLES + fc, i, lv);
      });
      this.rawLevel[i] = end;
      this.inScan[i] = upTo;
    }
  }

  /** Level of each watched net at `inScan` (the baseline of the next scan; `inLevel` is the level the timer has processed). */
  private readonly rawLevel = new Int8Array(INPUTS).fill(0);

  /** Insert an accepted edge into the queue, ordered by (cycle, input). */
  private queueEdge(cycle: number, input: number, level: number): void {
    const q = this.edges;
    let i = 0;
    while (i < q.length && (q[i]! < cycle || (q[i] === cycle && q[i + 1]! <= input))) i += 3;
    q.splice(i, 0, cycle, input, level);
  }

  /** Schedule the next look at the history (like `Exti.plan`). */
  private plan(): void {
    const ctx = this.ctx;
    ctx.sched.cancel(this.planKind);
    let want = Infinity;
    for (let i = 0; i < INPUTS; i++) {
      if (this.inNet[i]! < 0) continue;
      const net = this.netOf(i);
      if (net === null) continue;
      const known = ctx.nets.nextChange(net, this.inScan[i]!);
      const covered = ctx.nets.coveredUntil(net, ctx.index);
      const t = known < covered ? known : covered;
      if (t < want) want = t;
    }
    if (want === Infinity) return;
    const cycle = ctx.time.firstCycleAtOrAfter(want) + 1;
    if (cycle <= ctx.cpu.cycles && !this.knownBefore(want)) return;
    ctx.sched.schedule(cycle, this.planKind);
  }

  private knownBefore(want: number): boolean {
    for (let i = 0; i < INPUTS; i++) {
      if (this.inNet[i]! < 0) continue;
      const net = this.netOf(i);
      if (net !== null && this.ctx.nets.nextChange(net, this.inScan[i]!) === want) return true;
    }
    return false;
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
      if (this.inNet[i]! < 0) continue;
      const net = this.netOf(i);
      // semantic lookahead ≈ 0: a capture, an encoder step or a trigger follows an edge within the synchronizer delay (§6.4 table)
      if (net !== null) out.push({ netId: net.id, source: `${this.name}.${i < 4 ? 'TI' + (i + 1) : i === IN_ETR ? 'ETR' : 'BKIN'}`, lookaheadNs: 0, notBeforeNs: 0 });
    }
    return out;
  }

  // ------------------------------------------------------------------- bus

  private checkClock(): void {
    if (this.clockEnabled()) return;
    this.ctx.warn('W-CLK', `${this.name} accessed while its clock is disabled (RCC_${this.adv ? 'APB2' : 'APB1'}PCENR)`);
    if (this.ctx.strict) this.ctx.bus.status = BusStatus.FAULT;
  }

  private ccrValue(ch: number): number {
    return this.ccrReg[ch]!;
  }

  peek32(off: number): number {
    switch (off & ~3) {
      case 0x00: return this.ctlr1;
      case 0x04: return this.ctlr2;
      case 0x08: return this.smcfgr;
      case 0x0c: return this.dmainter;
      case 0x10: return this.intfr;
      case 0x14: return 0;
      case 0x18: return this.chctlr1;
      case 0x1c: return this.chctlr2;
      case 0x20: return this.ccer;
      case 0x24: return this.cntAt(this.ctx.cpu.cycles);
      case 0x28: return this.pscReg;
      case 0x2c: return this.arrReg;
      case 0x30: return this.adv ? this.rptcr : 0;
      case 0x34: case 0x38: case 0x3c: case 0x40: return this.ccrValue((off - 0x34) >> 2);
      case 0x44: return this.adv ? this.bdtr : 0;
      case 0x48: return this.dmacfgr;
      case 0x4c: return this.dmaadr;
      default: return 0;
    }
  }

  read32(off: number): number {
    this.checkClock();
    this.process(this.ctx.cpu.cycles);
    const r = off & ~3;
    if (r >= 0x34 && r <= 0x40) {
      const ch = (r - 0x34) >> 2;
      const v = this.ccrValue(ch);
      // reading a capture register clears CCxIF (TRM 10.3.1)
      if (this.ccs(ch) !== 0 && (this.intfr & (2 << ch)) !== 0) { this.intfr &= ~(2 << ch); this.updateIrq(); }
      return v;
    }
    return this.peek32(off);
  }

  write32(off: number, value: number): void {
    this.checkClock();
    const cycle = this.ctx.cpu.cycles;
    this.process(cycle);
    const v = value >>> 0;
    const r = off & ~3;
    switch (r) {
      case 0x00: this.writeCtlr1(v & 0xc3ff, cycle); break;
      case 0x04:
        this.ctlr2 = v & (this.adv ? 0x7fff : 0x00f8);
        if ((v & (TI1S | CCPC | CCUS)) !== 0 && this.adv) this.warnUnsupported('TI1S / CCPC / CCUS');
        if (this.adv) this.refreshOutputs(cycle, false);
        break;
      case 0x08:
        this.smcfgr = v & 0xfff7;
        if ((v & MSM) !== 0) this.warnUnsupported('MSM (master/slave synchronisation delay)');
        this.gate = this.sms === 5 ? this.trgiLevel === 1 : false;
        this.baseCycle = cycle;
        this.reconfigureInputs();
        break;
      case 0x0c: this.dmainter = v & (this.adv ? 0x7fff : 0x5f5f); this.updateIrq(); break;
      case 0x10: this.intfr &= v | ~(this.adv ? FLAG_MASK_ADV : FLAG_MASK_GEN); this.updateIrq(); break;
      case 0x14: this.writeSwevgr(v, cycle); break;
      case 0x18: case 0x1c: this.writeChctlr(r === 0x18 ? 0 : 1, v & 0xffff, cycle); break;
      case 0x20: this.advanceTo(cycle); this.ccer = v & (this.adv ? 0xbfff : 0x3333); this.afterConfig(cycle); break;
      case 0x24:
        this.advanceTo(cycle);
        this.cnt = v & 0xffff;
        this.baseCycle = cycle;
        this.pscCnt = 0;
        this.recomputePwm(cycle);
        break;
      case 0x28: this.pscReg = v & 0xffff; break; // buffered: takes effect at the next update event (TRM 10.2.3)
      case 0x2c:
        this.advanceTo(cycle);
        this.arrReg = v & 0xffff;
        if ((this.ctlr1 & ARPE) === 0) this.arrAct = this.arrReg;
        break;
      case 0x30: if (this.adv) this.rptcr = v & 0xff; break;
      case 0x34: case 0x38: case 0x3c: case 0x40: {
        const ch = (r - 0x34) >> 2;
        this.advanceTo(cycle);
        this.ccrReg[ch] = v & 0xffff;
        if (!this.ocpe(ch) || this.ccs(ch) !== 0) this.ccrAct[ch] = this.ccrReg[ch]!;
        this.recomputePwm(cycle);
        break;
      }
      case 0x44:
        if (this.adv) {
          this.advanceTo(cycle);
          const moeWas = (this.bdtr & MOE) !== 0;
          this.bdtr = v & 0xffff;
          if ((v & 0x0300) !== 0) this.warnUnsupported('LOCK');
          this.reconfigureInputs();
          // the break input is level-sensitive: while it is active the outputs stay off (TRM 10.3.7)
          if (!moeWas && (this.bdtr & MOE) !== 0 || this.breakActive() && (this.bdtr & MOE) !== 0) {
            if (this.breakActive()) this.breakEvent(cycle);
          }
          this.refreshOutputs(cycle, false);
        }
        break;
      case 0x48: this.dmacfgr = v & 0x1f1f; if ((v & 0x1f1f) !== 0) this.warnUnsupported('DMA burst mode (DMACFGR)'); break;
      case 0x4c: this.dmaadr = v & 0xffff; break;
      default: break;
    }
    this.replan();
  }

  private writeCtlr1(v: number, cycle: number): void {
    this.advanceTo(cycle);
    const wasRunning = this.running();
    const oldDir = this.ctlr1 & DIR;
    this.ctlr1 = v;
    if ((v & DIR) !== oldDir && this.cms === 0) this.dir = (v & DIR) !== 0 ? 1 : 0;
    if (this.running() && !wasRunning) {
      this.baseCycle = cycle; // the prescaler starts counting with CEN
      this.pscCnt = 0;
      if (this.mms === 1) this.emitTrgo(cycle);
    }
    if ((v & 0xc000) !== 0) this.warnUnsupported('CAPLVL / TMR_CAP_OV_EN');
    this.recomputePwm(cycle);
    this.reconfigureInputs();
  }

  private writeSwevgr(v: number, cycle: number): void {
    if ((v & 1) !== 0) this.resetCounter(cycle, false);
    for (let ch = 0; ch < 4; ch++) {
      if ((v & (2 << ch)) === 0) continue;
      this.advanceTo(cycle);
      if (this.ccs(ch) === 0) {
        // software compare event: like a match
        this.setFlag(2 << ch, 1 + ch);
        const m = this.ocm(ch);
        if (m === 1) this.setRef(ch, 1, cycle);
        else if (m === 2) this.setRef(ch, 0, cycle);
        else if (m === 3) this.setRef(ch, 1 - this.ref[ch]!, cycle);
      } else {
        this.ccrReg[ch] = this.cnt;
        this.ccrAct[ch] = this.cnt;
        this.setFlag(2 << ch, 1 + ch);
      }
    }
    if ((v & 0x40) !== 0) this.setFlag(TIF, TimDma.TRIG);
    if (this.adv && (v & 0x20) !== 0) this.setFlag(COMIF, TimDma.COM);
    if (this.adv && (v & 0x80) !== 0) this.breakEvent(cycle);
  }

  private writeChctlr(which: 0 | 1, v: number, cycle: number): void {
    this.advanceTo(cycle);
    const prevOcm = [this.ocm(0), this.ocm(1), this.ocm(2), this.ocm(3)];
    const prevCcs = [this.ccs(0), this.ccs(1), this.ccs(2), this.ccs(3)];
    if (which === 0) this.chctlr1 = v; else this.chctlr2 = v;
    for (let k = 0; k < 2; k++) {
      const ch = which * 2 + k;
      if (this.ocm(ch) !== prevOcm[ch] || this.ccs(ch) !== prevCcs[ch]) this.applyForced(ch, cycle);
    }
    this.afterConfig(cycle);
  }

  /** CCER / CHCTLR changed: inputs, outputs and the pins follow. */
  private afterConfig(cycle: number): void {
    this.recomputePwm(cycle);
    this.refreshOutputs(cycle, false);
    this.reconfigureInputs();
  }

  // ----------------------------------------------------------------- reset

  /** Peripheral reset (RCC_APBxPRSTR) and chip reset: all registers to their reset values, the pins released. */
  reset(): void {
    this.releaseDriven();
    this.ctx.sched.cancel(this.runKind);
    this.ctx.sched.cancel(this.planKind);
    this.ctlr1 = this.ctlr2 = this.smcfgr = this.dmainter = this.intfr = this.chctlr1 = this.chctlr2 = this.ccer = 0;
    this.pscReg = this.arrReg = this.rptcr = this.bdtr = this.dmacfgr = this.dmaadr = 0;
    this.pscAct = this.arrAct = this.repCnt = 0;
    for (let i = 0; i < 4; i++) {
      this.ccrReg[i] = this.ccrAct[i] = 0;
      this.ref[i] = this.dtMain[i] = this.dtComp[i] = 0;
      this.icCount[i] = 0;
      this.high[i] = 0;
    }
    this.dtAt.fill(Infinity);
    this.dtLv.fill(0);
    this.driven.fill(-1);
    this.cnt = 0;
    this.baseCycle = this.ctx.cpu.cycles;
    this.dir = 0;
    this.pscCnt = 0;
    this.gate = false;
    this.inLevel.fill(-1);
    this.inNet.fill(-1);
    this.inScan.fill(0);
    this.rawLevel.fill(0);
    this.edges = [];
    this.etrCount = 0;
    this.trgiLevel = 0;
    this.moveIdle(this.n === 0 ? this.afio.tim1Remap : this.afio.tim2Remap);
  }

  saveState(): TimState {
    return {
      ctlr1: this.ctlr1, ctlr2: this.ctlr2, smcfgr: this.smcfgr, dmainter: this.dmainter, intfr: this.intfr, chctlr1: this.chctlr1,
      chctlr2: this.chctlr2, ccer: this.ccer, pscReg: this.pscReg, arrReg: this.arrReg, rptcr: this.rptcr, ccrReg: [...this.ccrReg],
      bdtr: this.bdtr, dmacfgr: this.dmacfgr, dmaadr: this.dmaadr, pscAct: this.pscAct, arrAct: this.arrAct, ccrAct: [...this.ccrAct],
      repCnt: this.repCnt, cnt: this.cnt, base: this.baseCycle, dir: this.dir, pscCnt: this.pscCnt, gate: this.gate, ref: [...this.ref],
      dtMain: [...this.dtMain], dtComp: [...this.dtComp], dtAt: this.dtAt.map((x) => (x === Infinity ? -1 : x)), dtLv: [...this.dtLv],
      driven: [...this.driven], inLevel: Array.from(this.inLevel), rawLevel: Array.from(this.rawLevel), inScan: Array.from(this.inScan), inNet: Array.from(this.inNet),
      edges: [...this.edges], icCount: [...this.icCount], etrCount: this.etrCount, trgiLevel: this.trgiLevel, lastSeq: this.lastSeq,
      high: [...this.high],
    };
  }

  loadState(state: unknown): void {
    const s = state as TimState;
    this.ctlr1 = s.ctlr1; this.ctlr2 = s.ctlr2; this.smcfgr = s.smcfgr; this.dmainter = s.dmainter; this.intfr = s.intfr;
    this.chctlr1 = s.chctlr1; this.chctlr2 = s.chctlr2; this.ccer = s.ccer; this.pscReg = s.pscReg; this.arrReg = s.arrReg;
    this.rptcr = s.rptcr; this.bdtr = s.bdtr; this.dmacfgr = s.dmacfgr; this.dmaadr = s.dmaadr; this.pscAct = s.pscAct;
    this.arrAct = s.arrAct; this.repCnt = s.repCnt; this.cnt = s.cnt; this.baseCycle = s.base; this.dir = s.dir; this.pscCnt = s.pscCnt;
    this.gate = s.gate;
    for (let i = 0; i < 4; i++) {
      this.ccrReg[i] = s.ccrReg[i]!; this.ccrAct[i] = s.ccrAct[i]!; this.ref[i] = s.ref[i]!; this.dtMain[i] = s.dtMain[i]!;
      this.dtComp[i] = s.dtComp[i]!; this.icCount[i] = s.icCount[i]!; this.high[i] = s.high[i]!;
    }
    for (let i = 0; i < 8; i++) {
      this.dtAt[i] = s.dtAt[i]! < 0 ? Infinity : s.dtAt[i]!;
      this.dtLv[i] = s.dtLv[i]!;
      this.driven[i] = s.driven[i]!;
    }
    this.inLevel.set(s.inLevel); this.rawLevel.set(s.rawLevel); this.inScan.set(s.inScan); this.inNet.set(s.inNet);
    this.edges = [...s.edges];
    this.etrCount = s.etrCount; this.trgiLevel = s.trgiLevel; this.lastSeq = s.lastSeq;
    this.moveIdle(this.n === 0 ? this.afio.tim1Remap : this.afio.tim2Remap);
    // the pins the timer drives are part of the GPIO state (afLevel); `drivenPin` is derived from the mapping
    for (let i = 0; i < 8; i++) this.drivenPin[i] = this.driven[i]! < 0 ? null : this.pinOf(i < 4 ? 'ch' : 'chn', i & 3);
  }
}
