// Pins that a unit without input logic of its own reacts to: the triggers of the ADC from a pin and the inputs of the operational amplifier (ADC.md, A-057).
//
// Like EXTI (ZADANI.md §6.4, exti.ts) the events come from the HISTORY of the nets, never from a call of the writer: `advance` examines the changes of the
// watched nets with time < toNs, `plan` schedules the next look (PIN_PLAN). There is one watcher per chip with a fixed set of slots, because the schedulers ask
// the receivers all the time: with nothing watched every question is answered at once.
import { EventKind } from './context';
import type { ChipContext } from './context';
import type { Net } from '../nets/netset';
import type { SensitiveInput, SensitiveSource } from '../nets/sensitive';
import type { StateArchive, Stateful } from '../snapshot/state';

/** The slots. */
export const PinSlot = { ADC_REGULAR: 0, ADC_INJECTED: 1, OPA_P: 2, OPA_N: 3 } as const;
const NAMES = ['ADC1.ETRGREG', 'ADC1.ETRGINJ', 'OPA.P', 'OPA.N'] as const;
const SLOTS = NAMES.length;

export class PinWatch implements SensitiveSource, Stateful {
  private readonly netId = new Int32Array(SLOTS).fill(-1);
  private readonly level = new Int8Array(SLOTS);
  private readonly scanNs = new Float64Array(SLOTS);
  /** Number of slots in use. */
  private used = 0;
  /** Told about every change of the level of a slot, with the cycle and the board time of the edge. */
  readonly onEdge: Array<((level: 0 | 1, cycle: number, timeNs: number) => void) | null> = new Array<null>(SLOTS).fill(null);

  constructor(private readonly ctx: ChipContext) {
    ctx.sched.setHandler(EventKind.PIN_PLAN, (cycle) => {
      this.advance(this.ctx.time.timeOf(cycle));
      this.plan();
    });
  }

  /** Slot `slot` watches `net` from the current access on (null: nothing); returns the level it starts with. */
  watch(slot: number, net: Net | null): 0 | 1 {
    const id = net === null ? -1 : net.id;
    if (this.netId[slot] !== id) {
      const t = this.ctx.keyTimeNs();
      if (this.used > 0) this.advance(t);
      if (this.netId[slot]! >= 0) this.used--;
      this.netId[slot] = id;
      if (net !== null) {
        this.used++;
        this.level[slot] = this.ctx.nets.levelBefore(net, t);
        this.scanNs[slot] = t;
      } else this.level[slot] = 0;
      this.plan();
    }
    return this.level[slot] as 0 | 1;
  }

  private net(slot: number): Net | null {
    const id = this.netId[slot]!;
    return id < 0 ? null : this.ctx.nets.nets[id]!;
  }

  private advance(toNs: number, clamp = true): void {
    const ctx = this.ctx;
    let edges: Array<[time: number, slot: number, level: 0 | 1]> | null = null;
    for (let i = 0; i < SLOTS; i++) {
      const net = this.net(i);
      if (net === null || toNs <= this.scanNs[i]!) continue;
      const covered = ctx.nets.coveredUntil(net, ctx.index);
      const upTo = clamp && covered < toNs ? covered : toNs;
      if (upTo <= this.scanNs[i]!) continue;
      this.level[i] = ctx.nets.levelChanges(net, this.scanNs[i]!, upTo, this.level[i] as 0 | 1, (t, lv) => { (edges ??= []).push([t, i, lv]); });
      this.scanNs[i] = upTo;
    }
    if (edges === null) return;
    // told in the order of time when the slots are up to date: who is told may change a pin, which leads back here
    (edges as Array<[number, number, 0 | 1]>).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    for (const [t, i, lv] of edges as Array<[number, number, 0 | 1]>) this.onEdge[i]?.(lv, ctx.time.firstCycleAtOrAfter(t), t);
  }

  /** Schedule the next look at the histories (see `Exti.plan`). */
  private plan(): void {
    const ctx = this.ctx;
    ctx.sched.cancel(EventKind.PIN_PLAN);
    if (this.used === 0) return;
    let want = Infinity;
    let ready = false;
    for (let i = 0; i < SLOTS; i++) {
      const net = this.net(i);
      if (net === null) continue;
      const change = ctx.nets.nextChange(net, this.scanNs[i]!);
      const covered = ctx.nets.coveredUntil(net, ctx.index);
      const t = change < covered ? change : covered;
      if (t < want) { want = t; ready = change < covered; } else if (t === want && change < covered) ready = true;
    }
    if (want === Infinity) return;
    const cycle = ctx.time.firstCycleAtOrAfter(want) + 1;
    if (cycle <= ctx.cpu.cycles && !ready) return;
    ctx.sched.schedule(cycle, EventKind.PIN_PLAN);
  }

  unscannedNs(): number {
    if (this.used === 0) return Infinity;
    let m = Infinity;
    for (let i = 0; i < SLOTS; i++) {
      const net = this.net(i);
      if (net === null) continue;
      const c = this.ctx.nets.nextChange(net, this.scanNs[i]!);
      if (c < Infinity) m = Math.min(m, this.ctx.time.timeOf(this.ctx.time.firstCycleAtOrAfter(c) + 1));
    }
    return m;
  }

  /** At a cut of the board every history is final up to `toNs` (see `Exti.settle`). */
  settle(toNs: number): void {
    this.ctx.sched.cancel(EventKind.PIN_PLAN);
    if (this.used > 0) this.advance(toNs, false);
  }

  onLocalChange(): void {
    if (this.used === 0) return;
    this.advance(this.ctx.keyTimeNs());
    this.plan();
  }

  onRunStart(): void {
    if (this.used > 0) this.plan();
  }

  onClockChange(): void {
    if (this.used > 0) this.plan();
  }

  /** The clocks run again at `t` (the standby): what happened meanwhile was not seen, a level that is another one now is an edge. */
  onClockRestart(t: number): void {
    if (this.used === 0) return;
    for (let i = 0; i < SLOTS; i++) {
      const net = this.net(i);
      if (net === null) continue;
      this.scanNs[i] = t;
      const level = this.ctx.nets.levelBefore(net, t);
      if (level === this.level[i]) continue;
      this.level[i] = level;
      this.onEdge[i]?.(level, this.ctx.cpu.cycles, t);
    }
    this.plan();
  }

  sensitiveInputs(): readonly SensitiveInput[] {
    if (this.used === 0) return NONE;
    const out: SensitiveInput[] = [];
    // a conversion or a level on the output follows the edge at once
    for (let i = 0; i < SLOTS; i++) if (this.netId[i]! >= 0) out.push({ netId: this.netId[i]!, source: NAMES[i]!, lookaheadNs: 0, notBeforeNs: 0 });
    return out;
  }

  reset(): void {
    this.netId.fill(-1);
    this.level.fill(0);
    this.used = 0;
    this.ctx.sched.cancel(EventKind.PIN_PLAN);
  }

  visitState(a: StateArchive): void {
    a.i32s('netId', this.netId);
    a.i8s('level', this.level);
    a.f64s('scanNs', this.scanNs);
    this.used = a.num('used', this.used);
  }
}

const NONE: readonly SensitiveInput[] = [];
