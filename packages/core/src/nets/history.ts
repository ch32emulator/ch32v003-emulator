// Change history of ONE net driver (ZADANI.md §6.3): changes ordered by the key (time ns, index, order)
// of §6.2. A driver's state at a key is the state after the last change with a smaller key.
// Typed arrays, binary search; old entries can be dropped (the state before the first kept entry is remembered).
//
// A board that goes back in its recording (§7.4) keeps the changes of the recorded future: `n` changes are valid where the board stands,
// `m` ≥ `n` are stored. Going forward again produces the same changes (they are only recognized), and a jump forward to a later
// checkpoint makes them valid at once. Another future (§7.3) begins with `forgetFuture`.

/** State of a driver. Strong beats weak; two strong drivers with different values are a short circuit (§6.3). */
export const Drive = {
  /** Not driving (high impedance, input). */
  Z: 0,
  LOW: 1,
  HIGH: 2,
  /** Weak (pull-down / pull-up resistor, pull mode of an input). */
  WLOW: 3,
  WHIGH: 4,
} as const;

/** Lexicographic comparison of two keys: negative / 0 / positive. */
export function compareKeys(t1: number, i1: number, s1: number, t2: number, i2: number, s2: number): number {
  if (t1 !== t2) return t1 < t2 ? -1 : 1;
  if (i1 !== i2) return i1 < i2 ? -1 : 1;
  if (s1 !== s2) return s1 < s2 ? -1 : 1;
  return 0;
}

export interface HistoryState {
  readonly base: number;
  readonly t: number[];
  readonly i: number[];
  readonly s: number[];
  readonly st: number[];
}

export class History {
  private n = 0;
  private m = 0;
  private cap = 16;
  private t = new Float64Array(this.cap);
  private i = new Int32Array(this.cap);
  private s = new Float64Array(this.cap);
  private st = new Uint8Array(this.cap);
  /** State before the first kept entry (initially not driving). */
  private base: number = Drive.Z;

  get length(): number {
    return this.n;
  }

  /** Changes held in memory, the recorded future included. */
  get stored(): number {
    return this.m;
  }

  /** State after the last change. */
  get last(): number {
    return this.n > 0 ? this.st[this.n - 1]! : this.base;
  }

  /** Key of the last change, or null. */
  lastKey(): [number, number, number] | null {
    return this.n > 0 ? [this.t[this.n - 1]!, this.i[this.n - 1]!, this.s[this.n - 1]!] : null;
  }

  /** Append a change; ignored when the state does not change. Keys must not decrease. */
  append(t: number, index: number, seq: number, state: number): boolean {
    if (state === this.last) return false;
    if (this.n > 0 && compareKeys(t, index, seq, this.t[this.n - 1]!, this.i[this.n - 1]!, this.s[this.n - 1]!) < 0) {
      throw new Error(`history keys must not decrease: (${t},${index},${seq}) after (${this.t[this.n - 1]},${this.i[this.n - 1]},${this.s[this.n - 1]})`);
    }
    const k = this.n++;
    if (k < this.m && this.t[k] === t && this.i[k] === index && this.s[k] === seq && this.st[k] === state) return true; // the recorded future, again
    if (k === this.cap) this.grow();
    this.m = k + 1;
    this.t[k] = t;
    this.i[k] = index;
    this.s[k] = seq;
    this.st[k] = state;
    return true;
  }

  /** Index of the first entry with key >= (t,index,seq) (binary search). */
  private lowerBound(t: number, index: number, seq: number, end = this.n): number {
    let lo = 0;
    let hi = end;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (compareKeys(this.t[mid]!, this.i[mid]!, this.s[mid]!, t, index, seq) < 0) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }

  /** State seen by a read with key (t,index,seq): the last change with a SMALLER key (§6.2). */
  stateAt(t: number, index: number, seq: number): number {
    const k = this.lowerBound(t, index, seq);
    return k === 0 ? this.base : this.st[k - 1]!;
  }

  /** Time of the first change at or after `t`, or Infinity. */
  firstTimeAtOrAfter(t: number): number {
    const k = this.lowerBound(t, -1, -1);
    return k < this.n ? this.t[k]! : Infinity;
  }

  /** Time of the last change at or before `t`, or −1 when there is none (older changes may have been dropped). */
  lastTimeAtOrBefore(t: number): number {
    const k = this.lowerBound(t + 1, -1, -1);
    return k === 0 ? -1 : this.t[k - 1]!;
  }

  /** Visit the changes with `t0 <= time < t1` in key order. */
  forEachBetween(t0: number, t1: number, f: (t: number, index: number, seq: number, state: number) => void): void {
    for (let k = this.lowerBound(t0, -1, -1); k < this.n && this.t[k]! < t1; k++) f(this.t[k]!, this.i[k]!, this.s[k]!, this.st[k]!);
  }

  /** State before time `t0` (for waveform extraction). */
  stateBefore(t0: number): number {
    return this.stateAt(t0, -1, -1);
  }

  /** The state before the first kept change (a session starts later than the histories began, §7.4). */
  setBase(state: number): void {
    this.base = state;
  }

  private dropFirst(k: number): void {
    this.base = this.st[k - 1]!;
    this.t.copyWithin(0, k, this.m);
    this.i.copyWithin(0, k, this.m);
    this.s.copyWithin(0, k, this.m);
    this.st.copyWithin(0, k, this.m);
    this.n -= k;
    this.m -= k;
  }

  /** Drop every change with time < `beforeNs`; the state at that point is kept as the base (§6.3 cleanup). */
  trim(beforeNs: number): number {
    const k = this.lowerBound(beforeNs, -1, -1);
    if (k > 0) this.dropFirst(k);
    return k;
  }

  /**
   * Keep at most `max` changes: when there are more, the oldest ones are dropped down to half of `max` (amortized, §6.3 cleanup limit), but none
   * at or after `neededNs`, which somebody still reads.
   */
  limit(max: number, neededNs = Infinity): number {
    if (this.n <= max) return 0;
    const drop = Math.min(this.n - (max >> 1), this.lowerBound(neededNs, -1, -1));
    if (drop > 0) this.dropFirst(drop);
    return drop;
  }

  /** Drop every change with key >= (t,index,seq), stored future included. */
  truncateFrom(t: number, index: number, seq: number): void {
    this.n = this.m = this.lowerBound(t, index, seq);
  }

  /**
   * The owner goes to time `t` (restore of a snapshot, §7.2, §7.4): the changes before `t` are valid. Changes before `futureNs`, the end of
   * what the board has recorded, stay stored; later ones come from a run that does not count (a chip that ran ahead of a stop).
   */
  moveTo(t: number, futureNs: number): void {
    this.m = this.lowerBound(futureNs, -1, -1, this.m);
    this.n = this.lowerBound(t, -1, -1, this.m);
  }

  /** The same for a driver that numbers its changes itself: the changes with an order below `seq` are valid. */
  moveToSeq(seq: number): void {
    let k = 0;
    while (k < this.m && this.s[k]! < seq) k++;
    this.n = k;
  }

  /** Another future begins (§7.3): the stored changes behind the present are not valid any more. */
  forgetFuture(): void {
    this.m = this.n;
  }

  clear(): void {
    this.n = this.m = 0;
    this.base = Drive.Z;
  }

  saveState(): HistoryState {
    return { base: this.base, t: Array.from(this.t.subarray(0, this.n)), i: Array.from(this.i.subarray(0, this.n)), s: Array.from(this.s.subarray(0, this.n)), st: Array.from(this.st.subarray(0, this.n)) };
  }

  loadState(s: HistoryState): void {
    while (this.cap < s.t.length) this.grow();
    this.n = this.m = s.t.length;
    this.base = s.base;
    for (let k = 0; k < this.n; k++) {
      this.t[k] = s.t[k]!;
      this.i[k] = s.i[k]!;
      this.s[k] = s.s[k]!;
      this.st[k] = s.st[k]!;
    }
  }

  private grow(): void {
    const cap = this.cap * 2;
    const t = new Float64Array(cap);
    t.set(this.t);
    const i = new Int32Array(cap);
    i.set(this.i);
    const s = new Float64Array(cap);
    s.set(this.s);
    const st = new Uint8Array(cap);
    st.set(this.st);
    this.t = t;
    this.i = i;
    this.s = s;
    this.st = st;
    this.cap = cap;
  }
}
