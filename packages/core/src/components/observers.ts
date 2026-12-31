// Parts that only look at their nets and have no state (faze/F15-soucastky.md, M39; A-062): seven-segment displays and a buzzer. What they show is worked
// out when the window asks for it, from the last 50 ms of the histories of their nets, like the brightness of an LED (A-060). They cost nothing otherwise.
import type { NetDriver } from '../nets/driver';
import { isDrivenHigh, isDrivenLow } from '../nets/netset';
import type { Component, ComponentEnv, ComponentSpec, ComponentView } from './component';

type Props = Readonly<Record<string, string | number | boolean>>;

/** A part of a waveform: from `timeNs` on the net has this code of `NetSet.read`. */
export interface NetStep {
  readonly timeNs: number;
  readonly code: number;
}

/** A component whose picture follows from the waveforms of its nets. */
export interface Observer extends Component {
  /** `waveform` of a terminal in [fromNs, toNs), its first step at `fromNs`; null: the terminal is not wired. `fromNs` = `toNs`: only that moment. */
  observe(waveform: (terminal: string) => readonly NetStep[] | null, fromNs: number, toNs: number): Props;
}

export function isObserver(c: Component): c is Observer {
  return typeof (c as Partial<Observer>).observe === 'function';
}

/** Go through the parts of [from, to) in which none of the waveforms changes; `codes` are those of the part (floating where there is no net). */
function sweep(waves: ReadonlyArray<readonly NetStep[] | null>, fromNs: number, toNs: number, f: (codes: Int32Array, t: number, ns: number) => void): void {
  const at = new Int32Array(waves.length);
  const codes = Int32Array.from(waves, (w) => w?.[0]!.code ?? 2);
  if (toNs <= fromNs) return f(codes, fromNs, 0);
  for (let t = fromNs; t < toNs; ) {
    let next = toNs;
    for (let k = 0; k < waves.length; k++) {
      const w = waves[k]!;
      if (w === null) continue;
      while (at[k]! + 1 < w.length && w[at[k]! + 1]!.timeNs <= t) at[k]!++;
      codes[k] = w[at[k]!]!.code;
      const n = w[at[k]! + 1]?.timeNs;
      if (n !== undefined && n < next) next = n;
    }
    f(codes, t, next - t);
    t = next;
  }
}

export const SEGMENTS = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'dp'] as const;

/**
 * Seven-segment display with one digit (`com`) or four (`d1` … `d4`, multiplexed). Every segment is an LED between the terminal of the segment and that of
 * the digit and lights by the rule of an LED (A-060), so digits that take turns are seen together, each a quarter as bright.
 */
export class SevenSegment implements Observer {
  readonly terminals: readonly string[];
  private readonly commons: readonly string[];
  private readonly anode: boolean;
  constructor(
    readonly id: string,
    readonly type: 'seven-segment' | 'seven-segment-4',
    _env: ComponentEnv,
    spec: ComponentSpec,
  ) {
    const common = spec['common'] ?? 'cathode';
    if (common !== 'cathode' && common !== 'anode') throw new Error(`${type} "${id}": "common" must be "cathode" or "anode"`);
    this.anode = common === 'anode';
    this.commons = type === 'seven-segment' ? ['com'] : ['d1', 'd2', 'd3', 'd4'];
    this.terminals = [...SEGMENTS.slice(0, 7), ...this.commons]; // (`dp` is optional)
  }
  driver(): NetDriver | null {
    return null;
  }
  view(): ComponentView {
    return { id: this.id, type: this.type, props: { digits: this.commons.length } };
  }
  /** `lit`: two hex digits (0 to ff) for each segment a … g, dp of every digit, the part of the time it was lit. */
  observe(waveform: (terminal: string) => readonly NetStep[] | null, fromNs: number, toNs: number): Props {
    const n = SEGMENTS.length;
    const [segmentOn, commonOn] = this.anode ? [isDrivenLow, isDrivenHigh] : [isDrivenHigh, isDrivenLow];
    const lit = new Float64Array(this.commons.length * n);
    const total = toNs > fromNs ? toNs - fromNs : 1;
    sweep([...SEGMENTS, ...this.commons].map((t) => waveform(t)), fromNs, toNs, (codes, _t, ns) => {
      for (let d = 0; d < this.commons.length; d++) {
        if (!commonOn(codes[n + d]!)) continue;
        for (let s = 0; s < n; s++) if (segmentOn(codes[s]!)) lit[d * n + s]! += toNs > fromNs ? ns : 1;
      }
    });
    let hex = '';
    for (const v of lit) hex += Math.round((255 * v) / total).toString(16).padStart(2, '0');
    return { lit: hex };
  }
  visitState(): void {} // no state
}

/** Periods that differ less belong to one tone (a program that switches the pin itself is not exact). */
const SAME_TONE = 0.05;
/** An active buzzer that was on this short a time ago is still heard. */
const RING_NS = 1_000_000;

/**
 * Buzzer between `a` (+) and `k` (−). A passive one sounds with the frequency it gets, an active one with its own tone while it has a voltage the right
 * way round. `hz` 0: silence. `loud` (0 to 1): the share of the first harmonic of a pulse of that width, sin(π · duty).
 */
export class Buzzer implements Observer {
  readonly type = 'buzzer';
  readonly terminals = ['a', 'k'] as const;
  private readonly active: boolean;
  private readonly toneHz: number;
  constructor(
    readonly id: string,
    _env: ComponentEnv,
    spec: ComponentSpec,
  ) {
    const kind = spec['kind'] ?? 'passive';
    if (kind !== 'passive' && kind !== 'active') throw new Error(`buzzer "${id}": "kind" must be "passive" or "active"`);
    this.active = kind === 'active';
    const hz = spec['toneHz'] ?? 2300;
    if (typeof hz !== 'number' || !(hz >= 20 && hz <= 20_000)) throw new Error(`buzzer "${id}": "toneHz" must be between 20 and 20000`);
    this.toneHz = hz;
  }
  driver(): NetDriver | null {
    return null;
  }
  view(): ComponentView {
    return { id: this.id, type: this.type, props: { kind: this.active ? 'active' : 'passive', toneHz: this.toneHz } };
  }
  observe(waveform: (terminal: string) => readonly NetStep[] | null, fromNs: number, toNs: number): Props {
    // the voltage across it: +1, −1, or 0 (also when one side is driven by nothing)
    const steps: Array<{ readonly t: number; readonly v: number }> = [];
    sweep([waveform('a'), waveform('k')], fromNs, toNs, ([a, k], t) => {
      const v = isDrivenHigh(a!) && isDrivenLow(k!) ? 1 : isDrivenLow(a!) && isDrivenHigh(k!) ? -1 : 0;
      if (steps.length === 0 || steps[steps.length - 1]!.v !== v) steps.push({ t, v });
    });
    if (this.active) {
      const last = steps[steps.length - 1]!;
      const on = last.v === 1 || (steps.length > 1 && steps[steps.length - 2]!.v === 1 && toNs - last.t < RING_NS);
      return { hz: on ? this.toneHz : 0, loud: on ? 1 : 0 };
    }
    const top = Math.max(...steps.map((s) => s.v));
    const rises = steps.flatMap((s, k) => (k > 0 && s.v === top ? [k] : []));
    const silence = { hz: 0, loud: 0 };
    if (rises.length < 2) return silence;
    // the periods of the tone that sounds now, from the last one back
    const time = (k: number): number => steps[rises[k]!]!.t;
    const end = rises.length - 1;
    const period = time(end) - time(end - 1);
    if (toNs - time(end) > 2.5 * period) return silence; // it has stopped
    let first = end - 1;
    while (first > 0 && Math.abs(time(first) - time(first - 1) - period) <= SAME_TONE * period) first--;
    const span = time(end) - time(first);
    let on = 0;
    for (let k = first; k < end; k++) on += steps[rises[k]! + 1]!.t - time(k);
    return { hz: Math.round(((end - first) * 1e10) / span) / 10, loud: Math.round(100 * Math.sin((Math.PI * on) / span)) / 100 };
  }
  visitState(): void {} // no state
}
