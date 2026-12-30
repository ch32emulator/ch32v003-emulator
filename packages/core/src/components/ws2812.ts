// Strip or matrix of WS2812 LEDs (faze/F15-soucastky.md, M38; A-061): one data line, every bit is a high pulse whose length says 0 or 1. An LED keeps the
// first 24 bits after a reset and passes the rest on; the colours appear after the line has been low for the reset time. The component listens like a
// display: it drives nothing but `dout`, and that only when it is wired.
//   { "id": "strip1", "type": "ws2812", "count": 8, "columns": 8, "serpentine": false, "order": "GRB", "resetNs": 50000 }
//
// Sources, the datasheets of Worldsemi, which differ from each other:
//   2013: https://www.cl.cam.ac.uk/teaching/1516/ECAD+Arch/files/pcb/WS2812B.pdf           T0H 0.4 µs ± 150 ns, T1H 0.8 µs ± 150 ns, RES above 50 µs
//   2016: https://cdn.shopify.com/s/files/1/0174/1800/files/WS2812B-LED-datasheet.pdf       T0H 0.4 µs ± 150 ns, T1H 0.85 µs ± 150 ns, RES above 50 µs
//   V6:   https://www.tme.com/Document/f57342b0dc3e7d573aa1f8b6b5942fcf/WS2812B-2020-V6_V1.2_EN.pdf   T0H 220 to 380 ns, T1H 580 ns to 1 µs, RES > 280 µs
// All of them: 24 bits G7…G0 R7…R0 B7…B0, "the high bit sent at first"; transmission delay DIN → DOUT at most 300 ns (tPLZ).
import { Drive } from '../nets/history';
import type { NetDriver } from '../nets/driver';
import { ClusterDriver } from './cluster';
import type { Behaviour, BehaviourHost } from './cluster';
import type { ComponentEnv, ComponentSpec, ComponentView } from './component';
import type { StateArchive } from '../snapshot/state';

/** Most LEDs of one component (R3 of F15). */
export const WS2812_MAX_LEDS = 256;
/** Shortest high level that any of the datasheets allows (T0H of V6). */
const T0H_MIN_NS = 220;
/** Longest 0 that any of them allows (2013, 2016) and shortest 1 (V6); no datasheet allows what is between them. */
const T0H_MAX_NS = 550;
const T1H_MIN_NS = 580;
/** Low level after which the older LEDs take the colours over, and what the newer ones need (R2 of F15). */
export const WS2812_RESET_NS = 50_000;
const NEW_RESET_NS = 280_000;
/** DIN → DOUT: the largest transmission delay of the datasheets, once for the whole component (A-061). */
const DOUT_DELAY_NS = 300;

const EV_QUIET = 1;
const EV_DOUT = 2;

/** What a high level of `ns` on the data line means. `doubtful`: no datasheet allows that length, a real LED may read it the other way. */
export function ws2812Bit(ns: number): { readonly bit: 0 | 1; readonly doubtful: boolean } {
  return { bit: ns * 2 < T0H_MAX_NS + T1H_MIN_NS ? 0 : 1, doubtful: ns < T0H_MIN_NS || (ns > T0H_MAX_NS && ns < T1H_MIN_NS) };
}

function whole(spec: ComponentSpec, key: string, fallback: number, min: number, max: number): number {
  const v = spec[key] === undefined ? fallback : spec[key];
  if (typeof v !== 'number' || !Number.isInteger(v) || v < min || v > max) throw new Error(`ws2812 "${spec.id}": "${key}" must be a whole number between ${min} and ${max}`);
  return v;
}

export class Ws2812 implements Behaviour {
  readonly behaviour = true;
  readonly type = 'ws2812';
  readonly terminals = ['din'] as const; // (`dout` is optional: the board adds it when it is wired)
  readonly watched = ['din'] as const;
  readonly count: number;
  readonly columns: number;
  private readonly serpentine: boolean;
  private readonly order: 'GRB' | 'RGB';
  private readonly resetNs: number;
  private readonly out: ClusterDriver;

  /** Colours that shine and colours that came since the last reset, R G B of every LED. */
  readonly shown: Uint8Array;
  private readonly next: Uint8Array;
  /** Frames taken over so far (at least one LED got all its bits). */
  frames = 0;
  /** Bits since the last reset (it stops at the last LED: the rest goes to `dout`), and the bits of the LED that is being sent. */
  private bits = 0;
  private word = 0;
  /** Length of the first pulse of this LED that no datasheet allows, −1: none. */
  private oddNs = -1;
  private riseNs = -1;
  private fallNs = -1;
  /** An `EV_QUIET` is on its way: at most one, however many bits come. */
  private waiting = false;
  /** The high level under way goes to `dout`. */
  private passing = false;
  /** Colours were taken over and no bit has come since. */
  private fresh = false;

  constructor(
    readonly id: string,
    env: ComponentEnv,
    spec: ComponentSpec,
  ) {
    this.count = whole(spec, 'count', 8, 1, WS2812_MAX_LEDS);
    this.columns = Math.min(this.count, whole(spec, 'columns', this.count, 1, WS2812_MAX_LEDS));
    this.serpentine = spec['serpentine'] === true;
    const order = spec['order'] ?? 'GRB';
    if (order !== 'GRB' && order !== 'RGB') throw new Error(`ws2812 "${id}": "order" must be "GRB" or "RGB"`);
    this.order = order;
    this.resetNs = whole(spec, 'resetNs', WS2812_RESET_NS, 1000, 1e9);
    this.shown = new Uint8Array(3 * this.count);
    this.next = new Uint8Array(3 * this.count);
    this.out = new ClusterDriver(`${id}.dout`, env.index);
  }

  /** Is `dout` wired? (Only then its driver belongs to a cluster.) */
  private get chained(): boolean {
    return this.out.cluster !== null;
  }

  driver(terminal: string): NetDriver | null {
    return terminal === 'dout' ? this.out : null;
  }

  start(host: BehaviourHost): void {
    if (this.chained) host.schedule(host.timeNs, EV_DOUT, Drive.LOW);
    if (host.level('din') === 1) this.riseNs = host.timeNs;
  }

  onNetChange(host: BehaviourHost, _terminal: string, level: 0 | 1): void {
    const t = host.timeNs;
    if (level === 1) {
      this.riseNs = t;
      this.afterGap(host, t - this.fallNs);
      this.passing = this.bits >= 24 * this.count;
      if (this.passing && this.chained) host.schedule(t + DOUT_DELAY_NS, EV_DOUT, Drive.HIGH);
      return;
    }
    if (this.riseNs < 0) return;
    this.fallNs = t;
    if (this.passing) {
      if (this.chained) host.schedule(t + DOUT_DELAY_NS, EV_DOUT, Drive.LOW);
    } else this.take(host, t - this.riseNs);
    this.passing = false;
    if (!this.waiting) this.waitForQuiet(host);
  }

  /** A bit of a colour of this component. */
  private take(host: BehaviourHost, ns: number): void {
    const { bit, doubtful } = ws2812Bit(ns);
    if (doubtful && this.oddNs < 0) this.oddNs = ns;
    this.word = (this.word << 1) | bit;
    if (++this.bits % 24 !== 0) return;
    // (said only about a colour that is complete: a pulse from setting up the pin is no bit of anything)
    if (this.oddNs >= 0) host.warn('W-WS2812-BIT', `${this.id}: a high pulse of ${this.oddNs} ns is read as ${ws2812Bit(this.oddNs).bit}, but no datasheet of the WS2812B allows it (a 0 is ${T0H_MIN_NS} to ${T0H_MAX_NS} ns, a 1 at least ${T1H_MIN_NS} ns): a real LED may read it the other way`, this.id);
    this.oddNs = -1;
    const at = this.bits / 8 - 3;
    const [first, second] = [(this.word >> 16) & 0xff, (this.word >> 8) & 0xff];
    this.next[at] = this.order === 'GRB' ? second : first;
    this.next[at + 1] = this.order === 'GRB' ? first : second;
    this.next[at + 2] = this.word & 0xff;
    this.word = 0;
  }

  /** The line rose after `ns` of a low level: was that a reset for every LED, or only for some? */
  private afterGap(host: BehaviourHost, ns: number): void {
    if (this.fresh && ns < NEW_RESET_NS && this.resetNs < NEW_RESET_NS) {
      host.warn('W-WS2812-GAP', `${this.id}: the colours were taken over after a pause of ${Math.round(ns / 1000)} µs. The older LEDs need ${WS2812_RESET_NS / 1000} µs, the newer ones (datasheet V6) more than ${NEW_RESET_NS / 1000} µs: they would not show them`, this.id);
    } else if (!this.fresh && this.bits > 0 && ns >= WS2812_RESET_NS) {
      host.warn('W-WS2812-GAP', `${this.id}: a pause of ${Math.round(ns / 1000)} µs between two frames is shorter than the reset time of these LEDs (${this.resetNs / 1000} µs): the colours were not taken over`, this.id);
    }
    this.fresh = false;
  }

  private waitForQuiet(host: BehaviourHost): void {
    this.waiting = true;
    host.schedule(this.fallNs + this.resetNs, EV_QUIET);
  }

  onEvent(host: BehaviourHost, kind: number, arg: number): void {
    if (kind === EV_DOUT) {
      host.drive('dout', arg);
      return;
    }
    this.waiting = false;
    if (host.level('din') === 1) return; // (the end of this pulse waits again)
    if (host.timeNs < this.fallNs + this.resetNs) {
      this.waitForQuiet(host);
      return;
    }
    // an LED that got less than its 24 bits keeps its colour, and so do the LEDs behind it
    const got = 3 * Math.floor(this.bits / 24);
    this.bits = 0;
    this.word = 0;
    this.oddNs = -1;
    if (got === 0) return; // (a pin that was only set up: MOSI idles high until its first word)
    this.shown.set(this.next.subarray(0, got));
    this.fresh = true;
    this.frames++;
  }

  reactionNs(): number {
    return this.chained ? DOUT_DELAY_NS : Infinity;
  }

  view(): ComponentView {
    let pixels = '';
    for (const v of this.shown) pixels += v.toString(16).padStart(2, '0');
    return { id: this.id, type: this.type, props: { count: this.count, columns: this.columns, serpentine: this.serpentine, pixels } };
  }

  visitState(a: StateArchive): void {
    a.u8s('shown', this.shown);
    a.u8s('next', this.next);
    this.frames = a.num('frames', this.frames);
    this.bits = a.num('bits', this.bits);
    this.word = a.num('word', this.word);
    this.oddNs = a.num('oddNs', this.oddNs);
    this.riseNs = a.num('riseNs', this.riseNs);
    this.fallNs = a.num('fallNs', this.fallNs);
    this.waiting = a.bool('waiting', this.waiting);
    this.passing = a.bool('passing', this.passing);
    this.fresh = a.bool('fresh', this.fresh);
  }
}
