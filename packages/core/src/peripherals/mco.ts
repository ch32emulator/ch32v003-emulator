// MCO: the clock output on PC4 (TRM 3.3.5.4, RCC_CFGR0.MCO[2:0]; ZADANI.md §8.6, M14, A-047). MCO = 100 SYSCLK, 101 HSI, 110 HSE, 111 PLL output (doubled input); the pin must be an
// alternate-function push-pull output (the examples `mco_clock_output` and `hsitrim` configure PC4 so; measured: no other mode shows it, the port clock is not needed, `mco.mode`, `mco.clocks`). The signal has a 50 % duty cycle and tens of MHz: it is NOT made of events
// (that would be 96 million per second) but is a pure function of board time, like the waveform generator: `ClockDriver` keeps the list of SEGMENTS (start time, frequency, 0 = silent),
// the level at a time follows from the edge times `E(k) = start + ceil(k · 0.5 s / f)`; the first half period is high. A segment starts whenever the frequency or the use of the pin
// changes (the source, the clock behind it, the pin configuration). The extraction of the edges of a net for the UI (`forEachChange`) is limited to `MAX_EDGES` per call (A-047).
import type { NetDriver } from '../nets/driver';
import { Drive, compareKeys } from '../nets/history';
import type { Net } from '../nets/netset';
import type { ChipContext } from './context';
import { AF_CLOCK, AF_HIGH_Z, AfSource } from './gpio';
import type { PortName } from '../chips/chip';
import type { Rcc } from './rcc';
import type { StateArchive } from '../snapshot/state';

/** The edges of the MCO net handed out by one call of `forEachChange` (the picture of the logic analyzer needs far fewer, a longer window is cut here). */
export const MAX_EDGES = 200_000;

interface Segment {
  /** Board time (ns) the segment starts, and the key order of its start. */
  readonly t0: number;
  readonly seq: number;
  /** Frequency in Hz, 0: the pin is not driven by the MCO. */
  readonly hz: number;
}

export class ClockDriver implements NetDriver {
  id = -1;
  readonly name: string;
  /** Segments in time order (the history of this driver, kept in the snapshot of the chip). */
  segments: Segment[] = [];
  /** `NetSet.moveSource` moves a driver that has a `history`: the model has none, the snapshot restores the list. */
  constructor(
    private readonly ctx: ChipContext,
    readonly source: number,
    signal = 'MCO',
  ) {
    this.name = `chip${source}.${signal}`;
  }

  /** The frequency from the present access on (0: silent): a new segment when it changed. */
  setHz(hz: number): void {
    const last = this.segments[this.segments.length - 1];
    if ((last?.hz ?? 0) === hz) return;
    const t = this.ctx.keyTimeNs();
    // a segment that begins at the very time of the previous one replaces it
    const seq = this.ctx.netSeq.value++;
    if (last !== undefined && last.t0 === t) this.segments.pop();
    this.segments.push({ t0: t, seq, hz });
  }

  visitState(a: StateArchive): void {
    const flat = a.list('segments', a.loading ? [] : this.segments.flatMap((s) => [s.t0, s.seq, s.hz]));
    if (!a.loading) return;
    this.segments = [];
    for (let i = 0; i < flat.length; i += 3) this.segments.push({ t0: flat[i]!, seq: flat[i + 1]!, hz: flat[i + 2]! });
  }

  /** Edge `k` ≥ 1 of the segment starting at `t0` with frequency `hz` (ns). */
  private static edge(t0: number, hz: number, k: number): number {
    return t0 + Math.ceil((k * 5e8) / hz);
  }

  /** Number of edges up to and including time `t` (0 = in the first half period), exact against `edge`. */
  private static edgesUpTo(t0: number, hz: number, t: number): number {
    if (t < t0) return 0;
    let k = Math.floor(((t - t0) * 2 * hz) / 1e9);
    while (ClockDriver.edge(t0, hz, k + 1) <= t) k++;
    while (k > 0 && ClockDriver.edge(t0, hz, k) > t) k--;
    return k;
  }

  /** The segment in force for a read with key (t, index, seq) and the key rule of §6.2: a change at `t` is seen by a larger key only. */
  private segmentAt(t: number, index: number, seq: number): Segment | null {
    let found: Segment | null = null;
    for (const s of this.segments) {
      if (s.t0 < t || (s.t0 === t && compareKeys(s.t0, this.source, s.seq, t, index, seq) < 0)) found = s;
      else break;
    }
    return found;
  }

  stateAt(t: number, index: number, seq: number): number {
    const s = this.segmentAt(t, index, seq);
    if (s === null || s.hz === 0) return Drive.Z;
    // edges at time `t` itself are seen by larger keys only (a reader with a smaller index than the chip's sees them as past, §6.2 like the generator)
    let n = ClockDriver.edgesUpTo(s.t0, s.hz, t);
    if (n > 0 && ClockDriver.edge(s.t0, s.hz, n) === t && !(this.source < index || (this.source === index && seq > 0))) n--;
    return (n & 1) === 0 ? Drive.HIGH : Drive.LOW;
  }

  validAt(t: number, index: number, seq: number): boolean {
    return compareKeys(this.ctx.progressNs(), this.source, this.ctx.netSeq.value, t, index, seq) >= 0;
  }

  coveredUntilNs(): number {
    return this.ctx.progressNs();
  }

  nextChangeAtOrAfter(t: number): number {
    let best = Infinity;
    for (let i = 0; i < this.segments.length; i++) {
      const s = this.segments[i]!;
      const end = i + 1 < this.segments.length ? this.segments[i + 1]!.t0 : Infinity;
      if (s.t0 >= t) {
        best = Math.min(best, s.t0);
        break;
      }
      if (s.hz === 0 || end <= t) continue;
      const e = ClockDriver.edge(s.t0, s.hz, ClockDriver.edgesUpTo(s.t0, s.hz, t - 1) + 1);
      best = Math.min(best, e < end ? e : end);
      break;
    }
    return best;
  }

  lastChangeAtOrBefore(): number {
    return -1;
  }

  forEachChange(t0: number, t1: number, f: (t: number, index: number, seq: number) => void): void {
    let count = 0;
    for (let i = 0; i < this.segments.length && count < MAX_EDGES; i++) {
      const s = this.segments[i]!;
      if (s.t0 >= t1) break;
      const end = Math.min(i + 1 < this.segments.length ? this.segments[i + 1]!.t0 : Infinity, t1);
      if (s.t0 >= t0) {
        f(s.t0, this.source, s.seq);
        count++;
      }
      if (s.hz === 0) continue;
      let k = ClockDriver.edgesUpTo(s.t0, s.hz, Math.max(t0, s.t0) - 1) + 1;
      for (; count < MAX_EDGES; k++) {
        const e = ClockDriver.edge(s.t0, s.hz, k);
        if (e >= end) break;
        if (e >= t0) {
          f(e, this.source, 0);
          count++;
        }
      }
    }
  }

  trim(beforeNs: number): void {
    // keep the segment in force just before `beforeNs` and everything after it
    let keep = 0;
    for (let i = 0; i < this.segments.length; i++) if (this.segments[i]!.t0 < beforeNs) keep = i;
    if (keep > 0) this.segments.splice(0, keep);
  }
}

const NONE = -1;

export class Mco {
  private driver: ClockDriver | null = null;
  /** What the pin shows: a frequency in Hz, 0 = the level 0 (a source that has no clock), NONE = the MCO does not drive it. */
  private out = NONE;
  private readonly port: PortName;
  private readonly pin: number;
  private net: Net | null = null;

  constructor(
    private readonly ctx: ChipContext,
    private readonly rcc: Rcc,
  ) {
    // the pin of the MCO (TRM 3.3.5.4, datasheet table 2-1; ch32fun `mco_clock_output`)
    [this.port, this.pin] = ctx.chip.signals['MCO']!;
    rcc.mcoListeners.push(() => this.refresh());
  }

  /** Does the pin drive the MCO now (an AF push-pull output)? */
  private pinReady(): boolean {
    return this.ctx.ports[this.port].pinMode(this.pin) === 'af';
  }

  /** The selection, the clock or the pin changed: a new segment when the output frequency changed. */
  refresh(): void {
    const port = this.ctx.ports[this.port];
    const ready = this.pinReady();
    // another output on the pin that is 1 covers the clock: they are ORed (PA af.pc4.*)
    const hz = ready && !port.afHoldsHigh(this.pin) ? this.rcc.mcoHz() : 0;
    // CH32V003: a chosen source without a clock holds the pin at 0, 0xx leaves it alone (mco.code, mco.off)
    const out = hz > 0 ? hz : ready && !port.v00x && this.rcc.mcoSource !== 0 ? 0 : NONE;
    if (out === this.out) return;
    this.out = out;
    if (this.driver === null) {
      if (out === NONE) return;
      this.net = this.ctx.nets.pinNet(this.ctx.index, `P${this.port}${this.pin}`);
      this.driver = new ClockDriver(this.ctx, this.ctx.index);
      this.ctx.nets.attach(this.net, this.driver);
    }
    this.driver.setHz(hz);
    // the pin owns the output while the MCO is on: no warning, no idle level of a timer on it (the clock has a driver of its own)
    port.setAfLevel(this.pin, out === NONE ? -1 : out === 0 ? 0 : port.v00x ? AF_HIGH_Z : AF_CLOCK, undefined, AfSource.MCO);
  }

  reset(): void {
    this.out = NONE;
    if (this.driver !== null) {
      const t = this.ctx.keyTimeNs();
      const segs = this.driver.segments;
      if (segs.length > 0 && segs[segs.length - 1]!.hz !== 0) {
        if (segs[segs.length - 1]!.t0 === t) segs.pop();
        segs.push({ t0: t, seq: this.ctx.netSeq.value++, hz: 0 });
      }
    }
  }

  visitState(a: StateArchive): void {
    this.out = a.num('out', this.out);
    const attached = a.bool('attached', this.driver !== null);
    const flat = a.list('segments', a.loading || this.driver === null ? [] : this.driver.segments.flatMap((s) => [s.t0, s.seq, s.hz]));
    if (!a.loading) return;
    if (attached && this.driver === null) {
      this.net = this.ctx.nets.pinNet(this.ctx.index, `P${this.port}${this.pin}`);
      this.driver = new ClockDriver(this.ctx, this.ctx.index);
      this.ctx.nets.attach(this.net, this.driver);
    }
    if (this.driver !== null) {
      this.driver.segments = [];
      for (let i = 0; i < flat.length; i += 3) this.driver.segments.push({ t0: flat[i]!, seq: flat[i + 1]!, hz: flat[i + 2]! });
    }
  }
}
