// Local event scheduler of one chip (ZADANI.md §5.2 bod 3).
// Min-heap ordered by (cycle, insertion number). Events are plain DATA
// `{ cycle, kind, targetId, payload }`; handlers are looked up by `kind` and
// are registered by the owner at construction, so the queue is serializable.

import { applyState, describeState } from '../snapshot/state';
import type { StateArchive } from '../snapshot/state';

export type EventHandler = (cycle: number, targetId: number, payload: number) => void;

export interface SchedulerState {
  readonly seq: number;
  readonly cycle: number[];
  readonly order: number[];
  readonly kind: number[];
  readonly target: number[];
  readonly payload: number[];
}

export class Scheduler {
  /** Cycle of the earliest event, `Infinity` when the queue is empty (read by the CPU loop). */
  nextCycle = Infinity;
  /**
   * Cycle of the event whose handler is running (Infinity: none). A handler that runs after the CPU went past its cycle (an instruction
   * crossed it) still changes pins at the event's time: the progress of the chip must not claim more (`Machine.progressNs`).
   */
  runningCycle = Infinity;

  /** Events executed so far: did a slice that moved no clock do anything? (a check of the board scheduler, not part of the state) */
  executed = 0;

  private n = 0;
  private cap = 64;
  private cycleA = new Float64Array(this.cap);
  private orderA = new Float64Array(this.cap);
  private kindA = new Int32Array(this.cap);
  private targetA = new Int32Array(this.cap);
  private payloadA = new Float64Array(this.cap);
  private seq = 0;
  private readonly handlers: Array<EventHandler | undefined> = [];
  private readonly checkResults: Array<((cycle: number, targetId: number, payload: number) => boolean) | undefined> = [];
  /**
   * The earliest due event cannot run yet: it samples a net whose other drivers are behind (§6.4 pravidlo 1, "zpracování události periferie
   * se odloží"). `runDue` stopped before it; the CPU returns `NEED_SYNC` and the event runs when the chip runs again.
   */
  blocked = false;

  /** Register the handler of event `kind` (not part of the saved state). */
  setHandler(kind: number, handler: EventHandler): void {
    this.handlers[kind] = handler;
  }

  /**
   * Register a check of event `kind` that runs before its handler and must not change any state: true = the event has to wait (the
   * check has set `bus.syncNetId` / `bus.syncTimeNs`).
   */
  setSyncCheck(kind: number, check: (cycle: number, targetId: number, payload: number) => boolean): void {
    this.checkResults[kind] = check;
  }

  get size(): number {
    return this.n;
  }

  /** The clock of the chip stands: only events of these kinds are taken (null: all). `reset` ends it. */
  only: readonly number[] | null = null;
  /** The cycles of the chip were counted back (`Machine.startClocks`) by the event that is running: `runDue` must not go on with the cycle it was called with. */
  private moved = false;

  schedule(cycle: number, kind: number, targetId = 0, payload = 0): void {
    if (this.only !== null && !this.only.includes(kind)) return;
    if (this.n === this.cap) this.grow();
    let i = this.n++;
    this.cycleA[i] = cycle;
    this.orderA[i] = this.seq++;
    this.kindA[i] = kind;
    this.targetA[i] = targetId;
    this.payloadA[i] = payload;
    // sift up
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (!this.less(i, parent)) break;
      this.exchange(i, parent);
      i = parent;
    }
    this.nextCycle = this.cycleA[0]!;
  }

  /** Cycle of the earliest event whose kind is none of `kinds` (Infinity: none). Linear scan, used by the board scheduler only. */
  nextCycleExcept(...kinds: number[]): number {
    let m = Infinity;
    for (let i = 0; i < this.n; i++) {
      if (this.cycleA[i]! >= m || kinds.includes(this.kindA[i]!)) continue;
      m = this.cycleA[i]!;
    }
    return m;
  }

  /** Remove all events of `kind` (and `targetId` unless it is -1); returns how many. */
  cancel(kind: number, targetId = -1): number {
    let removed = 0;
    let w = 0;
    for (let r = 0; r < this.n; r++) {
      if (this.kindA[r] === kind && (targetId === -1 || this.targetA[r] === targetId)) {
        removed++;
        continue;
      }
      if (w !== r) this.copy(r, w);
      w++;
    }
    if (removed > 0) {
      this.n = w;
      this.heapify();
    }
    return removed;
  }

  /** Execute all events with `cycle <= now` in (cycle, insertion) order. */
  runDue(now: number): void {
    this.blocked = false;
    this.moved = false;
    while (this.n > 0 && this.cycleA[0]! <= now) {
      const cycle = this.cycleA[0]!;
      const kind = this.kindA[0]!;
      const target = this.targetA[0]!;
      const payload = this.payloadA[0]!;
      const check = this.checkResults[kind];
      if (check !== undefined && check(cycle, target, payload)) {
        this.blocked = true;
        break;
      }
      this.popTop();
      const h = this.handlers[kind];
      if (!h) throw new Error(`no handler registered for event kind ${kind}`);
      this.runningCycle = cycle;
      this.executed++;
      try {
        h(cycle, target, payload); // may schedule further events
      } finally {
        this.runningCycle = Infinity;
      }
      if (this.moved) break;
    }
    this.nextCycle = this.n > 0 ? this.cycleA[0]! : Infinity;
  }

  /**
   * The clocks stop (the standby, docs/PWR.md): every event except those of `kinds`, which need no HCLK, goes to `held` and only those kinds are taken from now on. `thaw` brings the others
   * back at their cycles, with the events that came meanwhile moved by `shift` cycles.
   */
  freeze(kinds: readonly number[], held: Scheduler): void {
    held.n = 0;
    held.seq = this.seq;
    let w = 0;
    for (let r = 0; r < this.n; r++) {
      if (kinds.includes(this.kindA[r]!)) {
        if (w !== r) this.copy(r, w);
        w++;
      } else held.take(this, r);
    }
    this.n = w;
    this.only = kinds;
    this.heapify();
    held.heapify();
  }

  thaw(held: Scheduler, shift: number): void {
    for (let i = 0; i < this.n; i++) this.cycleA[i] = this.cycleA[i]! + shift;
    for (let i = 0; i < held.n; i++) this.take(held, i);
    held.n = 0;
    held.nextCycle = Infinity;
    this.only = null;
    this.moved = true;
    if (this.runningCycle !== Infinity) this.runningCycle += shift;
    this.heapify();
  }

  /** Append event `i` of `from` as it is (the caller heapifies). */
  private take(from: Scheduler, i: number): void {
    if (this.n === this.cap) this.grow();
    const k = this.n++;
    this.cycleA[k] = from.cycleA[i]!;
    this.orderA[k] = from.orderA[i]!;
    this.kindA[k] = from.kindA[i]!;
    this.targetA[k] = from.targetA[i]!;
    this.payloadA[k] = from.payloadA[i]!;
  }

  /** Exchange the queues of two schedulers (a debugger looks at a chip whose clocks stand, `Machine.withStoppedClocks`). */
  swap(other: Scheduler): void {
    const q = ['n', 'cap', 'cycleA', 'orderA', 'kindA', 'targetA', 'payloadA', 'only', 'nextCycle'] as const;
    const pick = (x: Scheduler): Partial<Scheduler> => Object.fromEntries(q.map((k) => [k, x[k]]));
    const mine = pick(this);
    Object.assign(this, pick(other));
    Object.assign(other, mine);
    this.seq = other.seq = Math.max(this.seq, other.seq);
  }

  reset(): void {
    this.only = null;
    this.n = 0;
    this.seq = 0;
    this.nextCycle = Infinity;
  }

  /** The queue as it lies in the heap: cycles, orders, kinds, targets and payloads of the events, one list each. */
  visitState(a: StateArchive): void {
    this.seq = a.num('seq', this.seq);
    const only = a.list('only', this.only === null ? [] : [...this.only]);
    if (a.loading) this.only = only.length === 0 ? null : only;
    const n = this.n;
    const cycle = a.head('cycle', this.cycleA, n);
    const order = a.head('order', this.orderA, n);
    const kind = a.head('kind', this.kindA, n);
    const target = a.head('target', this.targetA, n);
    const payload = a.head('payload', this.payloadA, n);
    if (cycle === null) return; // (saved)
    while (this.cap < cycle.length) this.grow();
    this.n = cycle.length;
    this.cycleA.set(cycle);
    this.orderA.set(order!);
    this.kindA.set(kind!);
    this.targetA.set(target!);
    this.payloadA.set(payload!);
    this.heapify();
  }

  /** Readable state (tests, debugging). */
  saveState(): SchedulerState {
    return describeState(this) as unknown as SchedulerState;
  }

  loadState(s: SchedulerState): void {
    applyState(this, s);
  }

  // ---------------------------------------------------------------- heap

  private less(a: number, b: number): boolean {
    const ca = this.cycleA[a]!;
    const cb = this.cycleA[b]!;
    return ca < cb || (ca === cb && this.orderA[a]! < this.orderA[b]!);
  }

  private exchange(a: number, b: number): void {
    const c = this.cycleA[a]!;
    this.cycleA[a] = this.cycleA[b]!;
    this.cycleA[b] = c;
    const o = this.orderA[a]!;
    this.orderA[a] = this.orderA[b]!;
    this.orderA[b] = o;
    const k = this.kindA[a]!;
    this.kindA[a] = this.kindA[b]!;
    this.kindA[b] = k;
    const t = this.targetA[a]!;
    this.targetA[a] = this.targetA[b]!;
    this.targetA[b] = t;
    const p = this.payloadA[a]!;
    this.payloadA[a] = this.payloadA[b]!;
    this.payloadA[b] = p;
  }

  private copy(from: number, to: number): void {
    this.cycleA[to] = this.cycleA[from]!;
    this.orderA[to] = this.orderA[from]!;
    this.kindA[to] = this.kindA[from]!;
    this.targetA[to] = this.targetA[from]!;
    this.payloadA[to] = this.payloadA[from]!;
  }

  private popTop(): void {
    this.n--;
    if (this.n > 0) {
      this.copy(this.n, 0);
      this.siftDown(0);
    }
    // `nextCycle` stays exact between the events of one `runDue`: the sync check of the next event asks for the progress of the chip
    // (`Machine.progressNs`), and a stale cycle of an event that already ran would claim less than the chip has done. A cluster of
    // components whose input is this chip could then never reach the time of the event, and the board would wait forever (Q-028).
    this.nextCycle = this.n > 0 ? this.cycleA[0]! : Infinity;
  }

  private siftDown(i: number): void {
    const n = this.n;
    for (;;) {
      const l = 2 * i + 1;
      const r = l + 1;
      let m = i;
      if (l < n && this.less(l, m)) m = l;
      if (r < n && this.less(r, m)) m = r;
      if (m === i) return;
      this.exchange(i, m);
      i = m;
    }
  }

  private heapify(): void {
    for (let i = (this.n >> 1) - 1; i >= 0; i--) this.siftDown(i);
    this.nextCycle = this.n > 0 ? this.cycleA[0]! : Infinity;
  }

  private grow(): void {
    const cap = this.cap * 2;
    const f64 = (a: Float64Array) => {
      const b = new Float64Array(cap);
      b.set(a);
      return b;
    };
    const i32 = (a: Int32Array) => {
      const b = new Int32Array(cap);
      b.set(a);
      return b;
    };
    this.cycleA = f64(this.cycleA);
    this.orderA = f64(this.orderA);
    this.kindA = i32(this.kindA);
    this.targetA = i32(this.targetA);
    this.payloadA = f64(this.payloadA);
    this.cap = cap;
  }
}
