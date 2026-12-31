// Nets, their drivers and the evaluation of a net's value (ZADANI.md §6.3, §6.4 pravidlo 1).
//
// A net is an ideal wire joining pins (of one or more chips) and terminals of components. Every driver keeps
// its OWN history of changes ordered by the key (time ns, index, order) (§6.2); there is no common history,
// because drivers write at different moments of the real run. The value of a net for a read with key k is
// computed from the states the drivers had at k, and it is VALID only if every driver has already executed
// everything with a key < k (its progress key is >= k). Otherwise the reader must wait (`needSync`).
import type { NetDriver } from './driver';
import type { History } from './history';
import { Drive } from './history';

/** Result flags of `NetSet.read` (bit 0 of the code is the level). */
export const NetFlag = {
  /** No driver at all (or only conflicting weak ones): the value is the deterministic default (A-015). */
  FLOATING: 1,
  /** Two strong drivers with different values: short circuit (A-016). */
  SHORT: 2,
} as const;

export class Net {
  /** True when any driver is not owned by the chip(s) that read the net: reads must check validity (§6.4). */
  external = false;
  /** The net as the digital inputs of single pins see it (`NetSet.addInput`). */
  readonly inputs: InputNet[] = [];
  /** A net seen through the input of a pin: 0 is read while the gate drives LOW (the Schmitt trigger is off), null: a plain net. */
  readonly gate: NetDriver | null = null;
  /** Nets of the board file that resistors between signals have joined into this one, and those resistors (A-059); empty: a plain net. */
  joined: readonly string[] = [];
  resistors: readonly string[] = [];
  constructor(
    readonly id: number,
    readonly name: string,
    readonly drivers: NetDriver[] = [],
  ) {}
}

/**
 * What the digital side of a chip sees of `base` through one pin: the same wire (drivers, id), but level 0 while the Schmitt trigger of the pin is off, as in the
 * analog mode (TRM 7.2.9; measured for INDR, EXTI and both timers: GPIOPROBE path.0, to-analog.*). The switch is a driver with a history of its own, so a receiver
 * finds the edge that the switch makes in the history like any other.
 */
export class InputNet extends Net {
  constructor(base: Net, override readonly gate: NetDriver) {
    super(base.id, base.name, base.drivers);
  }
}

/**
 * How far back a run that goes on from a cut still reads the histories (§6.3: what is older than the oldest time still needed may be dropped).
 * It is earlier than the cut: a synchronizer sees a pin a few cycles later, a receiver decides the bits of a word when the word is over.
 */
export interface HistoryNeeds {
  /** Every net from this board time on. */
  readonly fromNs: number;
  /** Nets that are needed from an earlier time: net id, time, net id, time, … */
  readonly nets: readonly number[];
}

/** The time from which the history of net `id` is needed. */
export function neededFrom(needs: HistoryNeeds, id: number): number {
  let t = needs.fromNs;
  for (let k = 0; k < needs.nets.length; k += 2) if (needs.nets[k] === id && needs.nets[k + 1]! < t) t = needs.nets[k + 1]!;
  return t;
}

export interface NetSetConfig {
  /** Level read from a net that nobody drives (A-015). */
  floatingLevel?: 0 | 1;
  /** Level of a net with two conflicting strong drivers (A-016: low wins, like a stronger pull-down). */
  shortLevel?: 0 | 1;
}

/** Is a net with this code of `NetSet.read` held low by something? (Two outputs against each other pull it low as well, A-016.) */
export const isDrivenLow = (code: number): boolean => (code & 1) === 0 && ((code >> 1) & NetFlag.FLOATING) === 0;

/** Is a net with this code held high by something? */
export const isDrivenHigh = (code: number): boolean => code === 1;

/** For the message about a short circuit: a net that resistors have joined, where the two outputs may be at different ends (Q-044, K1). */
export function joinedText(net: Net): string {
  if (net.joined.length === 0) return '';
  const list = (x: readonly string[]): string => x.map((n) => `"${n}"`).join(', ');
  return ` (the net joins ${list([net.name, ...net.joined])} through ${net.resistors.length === 1 ? 'the resistor' : 'the resistors'} ${list(net.resistors)}: between outputs at different ends of a resistor there is no short circuit on a real board, which the emulator does not compute)`;
}

export class NetSet {
  readonly nets: Net[] = [];
  private readonly byName = new Map<string, Net>();
  private readonly pinNets = new Map<string, Net>();
  private nextDriverId = 0;
  readonly floatingLevel: 0 | 1;
  readonly shortLevel: 0 | 1;
  /**
   * Time (ns) until which inputs from the UI cannot change: the end of the running batch (§6.6). Drivers that
   * change only at batch boundaries (buttons) are valid for reads before it.
   */
  batchEndNs = Infinity;

  constructor(cfg: NetSetConfig = {}) {
    this.floatingLevel = cfg.floatingLevel ?? 0;
    this.shortLevel = cfg.shortLevel ?? 0;
  }

  addNet(name: string): Net {
    if (this.byName.has(name)) throw new Error(`duplicate net "${name}"`);
    const net = new Net(this.nets.length, name);
    this.nets.push(net);
    this.byName.set(name, net);
    return net;
  }

  net(name: string): Net | undefined {
    return this.byName.get(name);
  }

  /** The nets `names` of the board file are part of `net`: the `resistors` join them. They can be asked for by their names, too. */
  join(net: Net, names: readonly string[], resistors: readonly string[]): void {
    for (const name of names) {
      if (this.byName.has(name)) throw new Error(`duplicate net "${name}"`);
      this.byName.set(name, net);
    }
    net.joined = names;
    net.resistors = resistors;
  }

  /** The net of a chip pin; every pin has one (created on demand: pins of a lone chip are nets too, §6.3). */
  pinNet(chipIndex: number, pinName: string): Net {
    const key = `${chipIndex}.${pinName}`;
    let n = this.pinNets.get(key);
    if (!n) {
      n = this.byName.get(key) ?? this.addNet(`chip${chipIndex}.${pinName}`);
      this.pinNets.set(key, n);
    }
    return n;
  }

  /** The net a chip pin was placed on, if any. */
  assignedNet(chipIndex: number, pinName: string): Net | undefined {
    return this.pinNets.get(`${chipIndex}.${pinName}`);
  }

  /** Place a chip pin on an existing net (board configuration); must happen before the pin is first used. */
  assignPin(chipIndex: number, pinName: string, net: Net): void {
    const key = `${chipIndex}.${pinName}`;
    const prev = this.pinNets.get(key);
    if (prev && prev !== net) throw new Error(`pin ${pinName} of chip ${chipIndex} is already on net "${prev.name}"`);
    this.pinNets.set(key, net);
  }

  /** Attach a driver to a net. `own` marks drivers of the chip that reads the net (no validity check needed for them). */
  attach(net: Net, driver: NetDriver): void {
    driver.id = this.nextDriverId++;
    net.drivers.push(driver);
    this.updateExternal(net);
  }

  private updateExternal(net: Net): void {
    // a net is "external" when it has drivers of more than one source (chip or component)
    const first = net.drivers[0];
    net.external = net.drivers.some((d) => d.source !== first!.source);
    for (const n of net.inputs) n.external = net.external;
  }

  /** The digital input of a pin on `net`, cut off while `gate` drives LOW. */
  addInput(net: Net, gate: NetDriver): InputNet {
    const n = new InputNet(net, gate);
    n.external = net.external;
    n.joined = net.joined; // (`join` comes first: the chips are created after the nets of the board)
    n.resistors = net.resistors;
    net.inputs.push(n);
    return n;
  }

  /**
   * Value of `net` for a read with key (t, index, seq): bit 0 = level, bits 1.. = `NetFlag`s (shifted left by 1).
   * Pure: no state changes (the interruptible read of §5.4 depends on it).
   */
  read(net: Net, t: number, index: number, seq: number): number {
    if (net.gate !== null && net.gate.stateAt(t, index, seq) === Drive.LOW) return 0;
    let strongLow = false;
    let strongHigh = false;
    let weakLow = false;
    let weakHigh = false;
    const ds = net.drivers;
    for (let k = 0; k < ds.length; k++) {
      switch (ds[k]!.stateAt(t, index, seq)) {
        case Drive.LOW: strongLow = true; break;
        case Drive.HIGH: strongHigh = true; break;
        case Drive.WLOW: weakLow = true; break;
        case Drive.WHIGH: weakHigh = true; break;
        default: break;
      }
    }
    if (strongLow || strongHigh) {
      if (strongLow && strongHigh) return this.shortLevel | (NetFlag.SHORT << 1);
      return strongHigh ? 1 : 0;
    }
    if (weakLow !== weakHigh) return weakHigh ? 1 : 0;
    return this.floatingLevel | (NetFlag.FLOATING << 1);
  }

  /**
   * The first driver of `net` that has not yet executed everything with a key < (t, index, seq), or null when the
   * value read at that key is valid (§6.3, §6.4 pravidlo 1; `lookahead` L shifts the requested key to (t − L, …)).
   */
  firstInvalid(net: Net, t: number, index: number, seq: number, lookahead = 0): NetDriver | null {
    if (!net.external) return null;
    const ds = net.drivers;
    for (let k = 0; k < ds.length; k++) {
      const d = ds[k]!;
      // the reader's own drivers are always up to date for its own access (§6.2): its progress may only be lowered by a look it owes
      // at a recorded edge, which must not make it wait for itself
      if (d.source === index) continue;
      if (!d.validAt(t - lookahead, index, seq)) return d;
    }
    return null;
  }

  /**
   * Waveform of a net between `t0` and `t1`: the level at `t0` and every change of the level or flags
   * after it, in key order. Used by the UI (pins, LED, logic analyzer).
   */
  waveform(net: Net, t0: number, t1: number): Array<{ timeNs: number; code: number }> {
    const times: Array<[number, number, number]> = [];
    this.forEachChange(net, t0, t1, (t, i, s) => times.push([t, i, s]));
    times.sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2]);
    const out: Array<{ timeNs: number; code: number }> = [{ timeNs: t0, code: this.read(net, t0, -1, -1) }];
    for (const [t, i, s] of times) {
      // the new state is visible to a read with a key just behind the change
      const code = this.read(net, t, i, s + 1);
      if (code !== out[out.length - 1]!.code) out.push({ timeNs: t, code });
    }
    return out;
  }

  /**
   * Voltage of `net` at board time `t` for the ADC (A-024): the value of an analog source on it, else 0 V or `vdd` from the digital level
   * at the access key `(t, index, seq)`.
   */
  analogVolts(net: Net, t: number, vdd: number, index: number, seq: number): number {
    for (const d of net.drivers) {
      const a = d as { voltageAt?: (t: number) => number };
      if (a.voltageAt !== undefined) return a.voltageAt(t);
    }
    return (this.read(net, t, index, seq) & 1) !== 0 ? vdd : 0;
  }

  /** Is there an analog source on `net`? */
  hasAnalog(net: Net): boolean {
    for (const d of net.drivers) if ((d as { voltageAt?: unknown }).voltageAt !== undefined) return true;
    return false;
  }

  /** τ (HBCLK cycles) of the touch pad on `net` at board time `t` (`TouchPad`, the touch key unit of the ADC, A-055), null: no touch pad on the net. */
  touchTauCycles(net: Net, t: number): number | null {
    for (const d of net.drivers) {
      const a = d as { tauAt?: (t: number) => number };
      if (a.tauAt !== undefined) return a.tauAt(t);
    }
    return null;
  }

  /** Visit the key of every change of a driver of `net` (or of its gate) with `t0 <= time < t1`, driver by driver. */
  forEachChange(net: Net, t0: number, t1: number, f: (timeNs: number, index: number, seq: number) => void): void {
    for (const d of net.drivers) d.forEachChange(t0, t1, f);
    net.gate?.forEachChange(t0, t1, f);
  }

  /**
   * Level (0/1) of `net` just before time `t`: what a reader with the smallest key at `t` sees (all changes with time < t).
   */
  levelBefore(net: Net, t: number): 0 | 1 {
    return (this.read(net, t, -1, -1) & 1) as 0 | 1;
  }

  /**
   * Visit the changes of the LEVEL of `net` with `t0 <= time < t1` in key order; `initial` is the level before `t0`.
   * Returns the level at `t1` (§6.4: receivers derive their events from the history of the nets they watch).
   */
  levelChanges(net: Net, t0: number, t1: number, initial: 0 | 1, f: (timeNs: number, level: 0 | 1) => void): 0 | 1 {
    const keys: Array<[number, number, number]> = [];
    this.forEachChange(net, t0, t1, (t, i, s) => keys.push([t, i, s]));
    if (keys.length === 0) return initial;
    keys.sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2]);
    let level = initial;
    for (const [t, i, s] of keys) {
      // the new state is visible to a read with a key just behind the change
      const now = (this.read(net, t, i, s + 1) & 1) as 0 | 1;
      if (now !== level) {
        level = now;
        f(t, now);
      }
    }
    return level;
  }

  /** Time of the last change of any driver of `net` at or before `t` (−1: none), for per-edge variations (§6.8). */
  lastChange(net: Net, t: number): number {
    let m = -1;
    for (const d of net.drivers) {
      const c = d.lastChangeAtOrBefore?.(t) ?? -1;
      if (c > m) m = c;
    }
    return m;
  }

  /** Time of the first change of any driver of `net` at or after `t` (known so far), or Infinity. */
  nextChange(net: Net, t: number): number {
    let m = net.gate === null ? Infinity : net.gate.nextChangeAtOrAfter(t);
    for (const d of net.drivers) {
      const c = d.nextChangeAtOrAfter(t);
      if (c < m) m = c;
    }
    return m;
  }

  /** Time up to which the histories of all drivers of `net` except those of `exceptSource` are complete (§6.4 pravidlo 2). */
  coveredUntil(net: Net, exceptSource: number): number {
    let m = Infinity;
    for (const d of net.drivers) {
      if (d.source === exceptSource) continue;
      const c = d.coveredUntilNs();
      if (c < m) m = c;
    }
    return m;
  }

  /** Fraction of [t0, t1) the net was high (for dimming an LED while it blinks fast). */
  highFraction(net: Net, t0: number, t1: number): number {
    if (t1 <= t0) return this.read(net, t0, -1, -1) & 1;
    const w = this.waveform(net, t0, t1);
    let high = 0;
    for (let k = 0; k < w.length; k++) {
      const a = w[k]!.timeNs;
      const b = k + 1 < w.length ? w[k + 1]!.timeNs : t1;
      if (w[k]!.code & 1) high += b - a;
    }
    return high / (t1 - t0);
  }

  /**
   * Does an LED between `anode` and `cathode` light at the key (t, index, seq)? Both nets must be DRIVEN (strongly or weakly), the anode high and the
   * cathode low: a net that nothing drives reads 0, but no current flows into it (A-060).
   */
  lit(anode: Net, cathode: Net, t: number, index: number, seq: number): boolean {
    return this.read(anode, t, index, seq) === 1 && isDrivenLow(this.read(cathode, t, index, seq));
  }

  /** Fraction of [t0, t1) in which the LED between `anode` and `cathode` lights. */
  litFraction(anode: Net, cathode: Net, t0: number, t1: number): number {
    if (t1 <= t0) return this.lit(anode, cathode, t0, -1, -1) ? 1 : 0;
    const a = this.waveform(anode, t0, t1);
    const k = this.waveform(cathode, t0, t1);
    let i = 0;
    let j = 0;
    let on = 0;
    for (let t = t0; t < t1; ) {
      while (i + 1 < a.length && a[i + 1]!.timeNs <= t) i++;
      while (j + 1 < k.length && k[j + 1]!.timeNs <= t) j++;
      const next = Math.min(t1, a[i + 1]?.timeNs ?? t1, k[j + 1]?.timeNs ?? t1);
      if (a[i]!.code === 1 && isDrivenLow(k[j]!.code)) on += next - t;
      t = next;
    }
    return on / (t1 - t0);
  }

  /** Everything that keeps a history of its own: the drivers of the nets and the gates of the inputs. */
  private *stored(): Generator<NetDriver> {
    for (const n of this.nets) yield* this.storedOf(n);
  }
  private *storedOf(n: Net): Generator<NetDriver> {
    yield* n.drivers;
    for (const i of n.inputs) yield i.gate;
  }

  /** Memory limit (§6.3): no driver keeps more than `max` changes, except those that the run still reads (`needs`, asked only when there are too many). */
  limitHistory(max: number, needs?: () => HistoryNeeds): void {
    let known: HistoryNeeds | undefined;
    for (const n of this.nets) {
      for (const d of this.storedOf(n)) {
        if ((historyOf(d)?.length ?? 0) <= max) continue;
        known ??= needs?.();
        d.limit?.(max, known === undefined ? Infinity : neededFrom(known, n.id));
      }
    }
  }

  /** Chip `source` is restored to `t` (§7.2, §7.4): its changes before `t` are valid, the ones up to `futureNs` stay stored (`History.moveTo`). */
  moveSource(source: number, t: number, futureNs: number): void {
    for (const d of this.stored()) if (d.source === source) historyOf(d)?.moveTo(t, futureNs);
  }

  /** Another future begins (§7.3). */
  forgetFuture(): void {
    for (const d of this.stored()) historyOf(d)?.forgetFuture();
  }

  /** Changes held in memory by all drivers. */
  storedChanges(): number {
    let k = 0;
    for (const d of this.stored()) k += historyOf(d)?.stored ?? 0;
    return k;
  }

  /** Drop the history that nobody needs (§6.3 cleanup). */
  trim(needs: HistoryNeeds): void {
    for (const n of this.nets) {
      const t = neededFrom(needs, n.id);
      for (const d of this.storedOf(n)) d.trim(t);
    }
  }
}

/** The stored history of a driver (pins, buttons, outputs of components with behaviour), undefined for constants and functions of time. */
export function historyOf(d: NetDriver): History | undefined {
  return (d as { history?: History }).history;
}
