// Board time base (ZADANI.md §6.2): board time is an integer number of nanoseconds
// stored in a `number` (range 2^53 ns ≈ 104 days); conversion cycles ↔ time is piecewise
// linear per chip, one segment per HCLK frequency.
//
//   timeOf(c) = startTimeNs + floor((c − startCycle) × 10⁹ / freqHz)
//
// The product exceeds 2^53 after ≈ 9·10⁶ cycles, so it is computed exactly without
// BigInt: quotient/remainder split plus a long division in base 1000 (every
// intermediate value stays below 10¹¹). Never used in the hot CPU loop (ZADANI.md §6.2).

import type { StateArchive } from '../snapshot/state';

/** Largest representable board time (2^53 − 1 ns). */
export const MAX_TIME_NS = Number.MAX_SAFE_INTEGER;

export class TimeRangeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TimeRangeError';
  }
}

export interface TimeSegment {
  readonly startCycle: number;
  readonly startTimeNs: number;
  readonly freqHz: number;
}

/** floor(d × 10⁹ / f) for integers 0 ≤ d, 0 < f ≤ 10¹², exact; throws when the result exceeds 2^53. */
export function scaleCyclesToNs(d: number, f: number): number {
  const q = Math.floor(d / f);
  let x = d - q * f; // 0 ≤ x < f
  let frac = 0;
  for (let i = 0; i < 3; i++) {
    const t = x * 1000; // < 10¹⁵ for f ≤ 10¹²
    const digit = Math.floor(t / f);
    x = t - digit * f;
    frac = frac * 1000 + digit;
  }
  const whole = q * 1e9;
  if (whole > MAX_TIME_NS - frac) {
    throw new TimeRangeError('board time exceeds 2^53 ns (about 104 days of emulated time)');
  }
  return whole + frac;
}

export class TimeBase {
  private segs: TimeSegment[];
  /** The segments as a flat list for the snapshots (kept until they change: a snapshot is taken far more often). */
  private flat: number[] | null = null;

  constructor(freqHz: number, startCycle = 0, startTimeNs = 0) {
    TimeBase.checkFreq(freqHz);
    this.segs = [{ startCycle, startTimeNs, freqHz }];
  }

  private static checkFreq(freqHz: number): void {
    if (!Number.isInteger(freqHz) || freqHz <= 0) throw new RangeError(`frequency must be a positive integer Hz, got ${freqHz}`);
  }

  get current(): TimeSegment {
    return this.segs[this.segs.length - 1]!;
  }

  get segments(): readonly TimeSegment[] {
    return this.segs;
  }

  get freqHz(): number {
    return this.current.freqHz;
  }

  /** Segment that contains cycle `c` (the last one whose start ≤ c). */
  private segForCycle(c: number): TimeSegment {
    const s = this.segs;
    let lo = 0;
    let hi = s.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (s[mid]!.startCycle <= c) lo = mid;
      else hi = mid - 1;
    }
    return s[lo]!;
  }

  /** Board time (ns) of the beginning of cycle `c` (c ≥ first segment start). */
  timeOf(c: number): number {
    const seg = this.segForCycle(c);
    return seg.startTimeNs + scaleCyclesToNs(c - seg.startCycle, seg.freqHz);
  }

  /**
   * Smallest cycle `c` with `timeOf(c) ≥ t`, defined exclusively through `timeOf`:
   * an estimate is corrected until `timeOf(c) ≥ t` and `timeOf(c − 1) < t`.
   */
  firstCycleAtOrAfter(t: number): number {
    const s = this.segs;
    // segment containing time t: the last whose start time ≤ t (else the first)
    let lo = 0;
    let hi = s.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (s[mid]!.startTimeNs <= t) lo = mid;
      else hi = mid - 1;
    }
    const seg = s[lo]!;
    if (t <= seg.startTimeNs) {
      // t is at or before the start of the first segment, or exactly on a segment start
      return seg.startCycle;
    }
    let c = seg.startCycle + Math.ceil(((t - seg.startTimeNs) * seg.freqHz) / 1e9);
    // a time at which the clock stood (`stand`): the next cycle is the first one behind it
    if (lo < s.length - 1 && c > s[lo + 1]!.startCycle) c = s[lo + 1]!.startCycle;
    // The estimate is within a cycle or two (double rounding); fix it exactly.
    while (this.timeOf(c) < t) c++;
    while (c > seg.startCycle && this.timeOf(c - 1) >= t) c--;
    return c;
  }

  /**
   * Start a new segment at cycle `c` with frequency `freqHz` (HCLK change, ZADANI.md §6.2).
   * `c` must not be earlier than the start of the current segment. A change to the same
   * frequency is a no-op.
   */
  setFrequency(c: number, freqHz: number): void {
    TimeBase.checkFreq(freqHz);
    const cur = this.current;
    if (freqHz === cur.freqHz) return;
    this.flat = null;
    if (c < cur.startCycle) throw new RangeError('frequency change before the start of the current segment');
    const startTimeNs = c === cur.startCycle ? cur.startTimeNs : this.timeOf(c);
    if (c === cur.startCycle) this.segs[this.segs.length - 1] = { startCycle: c, startTimeNs, freqHz };
    else this.segs.push({ startCycle: c, startTimeNs, freqHz });
  }

  /**
   * The clock stands at cycle `c` (the standby, docs/PWR.md): the current segment begins at that cycle and at board time `timeNs`. While it stands the owner counts with another frequency from
   * `c` on; when the clock runs again the segment begins anew at the later time and there is a gap between the cycle before and `c`.
   */
  stand(c: number, timeNs: number, freqHz: number): void {
    TimeBase.checkFreq(freqHz);
    const cur = this.current;
    if (c < cur.startCycle || timeNs < cur.startTimeNs) throw new RangeError('the clock stands before the start of the current segment');
    this.flat = null;
    const seg = { startCycle: c, startTimeNs: timeNs, freqHz };
    if (c === cur.startCycle) this.segs[this.segs.length - 1] = seg;
    else this.segs.push(seg);
  }

  /** The current segment begins at `timeNs` after all (`Machine.withStoppedClocks` looked at it from a later time). */
  restand(timeNs: number): void {
    this.segs[this.segs.length - 1] = { ...this.current, startTimeNs: timeNs };
    this.flat = null;
  }

  /** Drop segments that end before `cycle` (history is only needed back to the oldest snapshot). */
  trimBefore(cycle: number): void {
    let keep = 0;
    for (let i = 0; i < this.segs.length - 1; i++) if (this.segs[i + 1]!.startCycle <= cycle) keep = i + 1;
    if (keep === 0) return;
    this.segs = this.segs.slice(keep);
    this.flat = null;
  }

  visitState(a: StateArchive): void {
    const flat = a.list('segments', a.loading ? [] : (this.flat ??= this.segs.flatMap((x) => [x.startCycle, x.startTimeNs, x.freqHz])));
    if (!a.loading) return;
    const segs: TimeSegment[] = [];
    for (let i = 0; i < flat.length; i += 3) segs.push({ startCycle: flat[i]!, startTimeNs: flat[i + 1]!, freqHz: flat[i + 2]! });
    this.loadState(segs);
  }

  saveState(): TimeSegment[] {
    return this.segs.map((x) => ({ ...x }));
  }

  loadState(state: readonly TimeSegment[]): void {
    if (state.length === 0) throw new Error('empty time base state');
    this.segs = state.map((x) => ({ ...x }));
    this.flat = null;
  }
}
