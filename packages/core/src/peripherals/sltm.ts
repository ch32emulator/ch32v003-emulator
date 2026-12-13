// TIM3, the streamlined timer (SLTM) of the CH32V006 / V007 (RM CH32V00x chapter 13; ZADANI.md §8.8, A-056). Registers (APB1, 0x40000800, 16 bit): CTLR +0x00, DMAINTENR +0x04, CNT +0x08, ATRLR +0x0C,
// CH1CVR … CH4CVR +0x10 … 0x1C. There is no status register, no interrupt and no pin: the timer only
//   - makes a compare event of channel 1 / 2 (`onTrigger(1 | 2)`: the trigger of the injected ADC group, JEXTSEL = 100 / 101, RM 9.2.3), and
//   - requests the DMA at a compare match of channel 3 / 4 when CC3DE / CC4DE are set (DMA channel 1 / 4, RM table 8-2).
// The counter counts HCLK (no prescaler): up (DIR = 0), down (DIR = 1) or center-aligned (CMS ≠ 0). The update event (counter overflow / underflow, UDIS = 0) loads the preloaded registers
// (ARPE, OCxPE). In the center-aligned modes the compare match counts when the counter goes down (CMS = 01), up (10) or either way (11) (RM 13.4.1).
//
// Model: the counter is one sequence of N phases (edge-aligned N = ATRLR + 1, center-aligned N = 2 · ATRLR); the phase at a known cycle is stored (`anchor`), the next event (update or one of the four
// compare matches) is computed from it and planned as ONE scheduler event (`TIM3_RUN`). Not emulated (warning `W-TIM3`): the slave modes SMS ≠ 000 (reset, gated, trigger, external clock from TIM1); a counter value above
// ATRLR continues from 0 at once (A-056).
import { Peripheral32 } from '../bus/peripheral';
import { EventKind } from './context';
import type { ChipContext } from './context';
import type { PeriphDesc } from '../chips/chip';
import type { StateArchive } from '../snapshot/state';

const CEN = 1;
const UDIS = 2;
const DIR = 1 << 4;
const ARPE = 1 << 7;
const CC3DE = 1 << 11;
const CC4DE = 1 << 12;
const CTLR_MASK = 0x07f3; // SMS [10:8], ARPE, CMS [6:5], DIR, UDIS, CEN
const DMAINTENR_MASK = CC3DE | CC4DE | 0xf;

export class Sltm extends Peripheral32 {
  readonly name: string;
  readonly base: number;
  readonly size: number;

  private ctlr = 0;
  private dmainter = 0;
  private arrReg = 0xffff;
  private arrAct = 0xffff;
  private readonly ccrReg = [0, 0, 0, 0];
  private readonly ccrAct = [0, 0, 0, 0];
  /** The phase of the counter at the cycle `anchor` (valid while the counter runs; otherwise `cnt` is the value). */
  private phase = 0;
  private anchor = 0;
  private cnt = 0;
  private warnedSms = false;

  /** DMA request of the compare channel `3` or `4`; wired by the machine. */
  onDmaRequest: ((channel: number, cycle: number) => void) | null = null;
  /** The timer was reset: a DMA request of it that nobody served is gone. */
  onDmaDrop: (() => void) | null = null;
  /** Compare event of channel `1` or `2` at `cycle` (the trigger of the ADC); wired by the machine. */
  onTrigger: ((channel: number, cycle: number) => void) | null = null;

  constructor(
    private readonly ctx: ChipContext,
    def: PeriphDesc,
  ) {
    super();
    this.name = def.name;
    this.base = def.base;
    this.size = def.size;
    ctx.sched.setHandler(EventKind.TIM3_RUN, (cycle) => this.onRun(cycle));
  }

  // ------------------------------------------------------------------ counter

  private get running(): boolean {
    return (this.ctlr & CEN) !== 0;
  }

  private get center(): boolean {
    return ((this.ctlr >>> 5) & 3) !== 0;
  }

  /** Number of phases of one counting period. */
  private period(): number {
    return this.center ? Math.max(1, 2 * this.arrAct) : this.arrAct + 1;
  }

  /** Counter value of phase `p`. */
  private counterOf(p: number): number {
    if (this.center) return p <= this.arrAct ? p : 2 * this.arrAct - p;
    return (this.ctlr & DIR) !== 0 ? this.arrAct - p : p;
  }

  /** Phase of the counter value `v` (counting down edge-aligned: the phase runs ARR … 0 as the value). */
  private phaseOf(v: number): number {
    const c = v > this.arrAct ? 0 : v;
    return !this.center && (this.ctlr & DIR) !== 0 ? this.arrAct - c : c;
  }

  /** Phase at `cycle` (≥ anchor) when nothing changes in between. */
  private phaseAt(cycle: number): number {
    return (this.phase + (cycle - this.anchor)) % this.period();
  }

  private value(cycle: number): number {
    return this.running ? this.counterOf(this.phaseAt(cycle)) : this.cnt;
  }

  /** Stop the clock of the model at `cycle`: from now the phase is the stored one (the registers may change). */
  private freeze(cycle: number): void {
    if (!this.running) return;
    this.phase = this.phaseAt(cycle);
    this.anchor = cycle;
    this.cnt = this.counterOf(this.phase);
  }

  // ------------------------------------------------------------------ events

  /** Cycles until the phase `target` is reached again (at least 1) from the phase `from`. */
  private static until(from: number, target: number, n: number): number {
    const d = (((target - from) % n) + n) % n;
    return d === 0 ? n : d;
  }

  /**
   * Phases at which the channel `k` (0…3) matches. Center-aligned: the phases 1 … ATRLR are counting up (the values 1 … ATRLR), ATRLR + 1 … 2 · ATRLR − 1 and 0 counting down (the values ATRLR − 1 … 1 and 0);
   * CMS = 01 counts the matches counting down, CMS = 10 counting up, CMS = 11 both (RM 13.4.1).
   */
  private matchPhases(k: number): number[] {
    const x = this.ccrAct[k]!;
    const arr = this.arrAct;
    if (x > arr) return [];
    if (!this.center) return [this.phaseOf(x)];
    const cms = (this.ctlr >>> 5) & 3;
    const out: number[] = [];
    if (cms !== 1 && x >= 1) out.push(x);
    if (cms !== 2) {
      if (x === 0) out.push(0);
      else if (x < arr) out.push(2 * arr - x);
    }
    return out;
  }

  /** Plan the next event after the model was brought up to `cycle`. */
  private plan(cycle: number): void {
    this.ctx.sched.cancel(EventKind.TIM3_RUN);
    if (!this.running) return;
    const n = this.period();
    const p = this.phaseAt(cycle);
    let best = Infinity;
    if ((this.ctlr & UDIS) === 0) best = Sltm.until(p, 0, n);
    for (let k = 0; k < 4; k++) {
      const wanted = k < 2 || (this.dmainter & (k === 2 ? CC3DE : CC4DE)) !== 0;
      if (!wanted) continue;
      for (const t of this.matchPhases(k)) best = Math.min(best, Sltm.until(p, t, n));
    }
    if (best !== Infinity) this.ctx.sched.schedule(cycle + best, EventKind.TIM3_RUN);
  }

  private onRun(cycle: number): void {
    if (!this.running) return;
    const p = this.phaseAt(cycle);
    this.phase = p;
    this.anchor = cycle;
    if (p === 0 && (this.ctlr & UDIS) === 0) this.update();
    for (let k = 0; k < 4; k++) {
      if (!this.matchPhases(k).includes(p)) continue;
      if (k < 2) this.onTrigger?.(k + 1, cycle);
      else if ((this.dmainter & (k === 2 ? CC3DE : CC4DE)) !== 0) this.onDmaRequest?.(k + 1, cycle);
    }
    this.plan(cycle);
  }

  /** Update event: the preloaded registers are loaded (ARPE, OCxPE). */
  private update(): void {
    if ((this.ctlr & ARPE) !== 0) this.arrAct = this.arrReg;
    for (let k = 0; k < 4; k++) if (((this.dmainter >>> k) & 1) !== 0) this.ccrAct[k] = this.ccrReg[k]!;
  }

  // ------------------------------------------------------------------ bus

  peek32(off: number): number {
    const cycle = this.ctx.cpu.cycles;
    switch (off & ~3) {
      case 0x00: return this.ctlr;
      case 0x04: return this.dmainter;
      case 0x08: return this.value(cycle);
      case 0x0c: return this.arrReg;
      case 0x10: case 0x14: case 0x18: case 0x1c: return this.ccrReg[(off - 0x10) >> 2]!;
      default: return 0;
    }
  }

  read32(off: number): number {
    return this.peek32(off);
  }

  write32(off: number, value: number): void {
    const v = value & 0xffff;
    const cycle = this.ctx.cpu.cycles;
    switch (off & ~3) {
      case 0x00: {
        this.freeze(cycle);
        const was = this.ctlr;
        this.ctlr = v & CTLR_MASK;
        if (((this.ctlr >>> 8) & 7) !== 0 && !this.warnedSms) {
          this.warnedSms = true;
          this.ctx.warn('W-TIM3', 'TIM3: the slave modes (SMS ≠ 000: reset, gated, trigger, external clock of TIM1) are not emulated, the counter counts HCLK');
        }
        if (this.ctlr !== was) {
          // a change of the direction or mode re-reads the phase from the counter value; the counting starts at the write
          this.phase = this.phaseOf(this.cnt);
          this.anchor = cycle;
          if (!this.running) this.cnt = this.counterOf(this.phase);
          if ((this.ctlr & ARPE) === 0) this.arrAct = this.arrReg;
          this.plan(cycle);
        }
        break;
      }
      case 0x04:
        this.freeze(cycle);
        this.dmainter = v & DMAINTENR_MASK;
        for (let k = 0; k < 4; k++) if (((this.dmainter >>> k) & 1) === 0) this.ccrAct[k] = this.ccrReg[k]!; // without preload the register acts at once
        this.plan(cycle);
        break;
      case 0x08:
        this.freeze(cycle);
        this.cnt = v;
        this.phase = this.phaseOf(v);
        this.anchor = cycle;
        this.plan(cycle);
        break;
      case 0x0c:
        this.freeze(cycle);
        this.arrReg = v;
        if ((this.ctlr & ARPE) === 0) {
          this.arrAct = v;
          this.phase = this.phaseOf(this.cnt);
          this.anchor = cycle;
        }
        this.plan(cycle);
        break;
      case 0x10: case 0x14: case 0x18: case 0x1c: {
        const k = (off - 0x10) >> 2;
        this.freeze(cycle);
        this.ccrReg[k] = v;
        if (((this.dmainter >>> k) & 1) === 0) this.ccrAct[k] = v;
        this.plan(cycle);
        break;
      }
      default:
        break;
    }
  }

  reset(): void {
    this.onDmaDrop?.();
    this.ctx.sched.cancel(EventKind.TIM3_RUN);
    this.ctlr = 0;
    this.dmainter = 0;
    this.arrReg = this.arrAct = 0xffff;
    for (let k = 0; k < 4; k++) this.ccrReg[k] = this.ccrAct[k] = 0;
    this.phase = this.anchor = this.cnt = 0;
    this.warnedSms = false;
  }

  visitState(a: StateArchive): void {
    this.ctlr = a.num('ctlr', this.ctlr);
    this.dmainter = a.num('dmainter', this.dmainter);
    this.arrReg = a.num('arrReg', this.arrReg);
    this.arrAct = a.num('arrAct', this.arrAct);
    a.f64s('ccrReg', this.ccrReg);
    a.f64s('ccrAct', this.ccrAct);
    this.phase = a.num('phase', this.phase);
    this.anchor = a.num('anchor', this.anchor);
    this.cnt = a.num('cnt', this.cnt);
    this.warnedSms = a.bool('warnedSms', this.warnedSms);
  }
}
