// Components with behaviour (ZADANI.md §6.1: I2C / SPI devices, scripted bus masters, …) evaluated ON DEMAND (Q-013, docs/CAUSAL.md).
//
// A component with behaviour reacts to the levels of the nets on its terminals and has events of its own (data, not closures), a
// serializable state and a declared reaction time. Components joined by nets they drive form a CLUSTER: e.g. ten devices on one I2C bus,
// each of them reads the wired-AND of SDA including the outputs of the others. The schedulers of the board do not run clusters. The
// layer of the nets advances a cluster (`advanceTo`) whenever something asks about a net it drives, in the order of the keys
// `(t, N + order, seq)` (§6.2), and never further than the histories of its INPUTS are complete (`coveredUntilNs` of the drivers of
// the chips, buttons, generators on its nets). A cluster therefore never runs ahead of its inputs and needs no rollback of its own: a
// read it cannot answer yet is invalid, and `needSync` (§6.4 pravidlo 1) lets the chip that lags behind catch up.
//
// Order inside one nanosecond t: the changes of the input drivers and the events of the members are processed in key order. An input
// change with key k is noticed by the members that watch the net at k (with the level just behind k). An event of member c drives its
// outputs with its own key (t, N + c, seq) and the watchers notice that change right after it. Reactions are never immediate: a member
// schedules an event at t + reaction (≥ 1 ns). Real devices have a propagation delay (I2C t_HD;DAT, SPI t_V); the 1 ns minimum keeps
// the order of causes and effects inside one nanosecond unambiguous.
//
// Horizons (§6.4 pravidlo 2): the earliest change of an output of a cluster is min(its next event, earliest change of an input +
// reaction time of the watchers of that input), computed with the LBTS values of the chips (`earliestNs`).
import type { NetDriver } from '../nets/driver';
import { HistoryDriver, PinDriver } from '../nets/drivers';
import type { HistoryState } from '../nets/history';
import type { Net, NetSet } from '../nets/netset';
import type { Component } from './component';
import { StateImager } from '../snapshot/pages';
import type { SnapshotContext, StateImage } from '../snapshot/pages';
import { applyState, describeState } from '../snapshot/state';
import type { StateArchive, StateObject } from '../snapshot/state';

/** What a member sees and may do while it reacts (only inside `onNetChange`, `onEvent`, `start`). */
export interface BehaviourHost {
  /** Board time (ns) of what is being processed. */
  readonly timeNs: number;
  /** Current level (0/1) of the net on one of the member's terminals (as last noticed by the cluster). */
  level(terminal: string): 0 | 1;
  /** Drive one of the member's output terminals (`Drive` state). Only inside `onEvent`: the change gets the key of the event. */
  drive(terminal: string, state: number): void;
  /** Schedule an event of this member at board time `atNs` (≥ now + 1 ns; at `start` ≥ now). */
  schedule(atNs: number, kind: number, arg?: number): void;
  /** A warning of the board (deduplicated like the warnings of the chips; with `subject` once for every subject). */
  warn(id: string, message: string, subject?: string): void;
  /** Text the member received now (a serial monitor): it goes the way of the console of a chip, under the name of the member. */
  output(bytes: Uint8Array): void;
}

/** What a member received (`BehaviourHost.output`). */
export type MemberOutput = (memberId: string, timeNs: number, bytes: Uint8Array) => void;

/** A component with behaviour (I2C / SPI device, scripted master, …). */
export interface Behaviour extends Component {
  readonly behaviour: true;
  /** Terminals whose level changes the member wants to notice. */
  readonly watched: readonly string[];
  /** Called once when the cluster starts (board time 0 or after a load): initial events. */
  start(host: BehaviourHost): void;
  /** The level of a watched net changed. */
  onNetChange(host: BehaviourHost, terminal: string, level: 0 | 1): void;
  /** An event of this member is due. */
  onEvent(host: BehaviourHost, kind: number, arg: number): void;
  /**
   * Shortest time (ns, ≥ 1) after a change of the net on `terminal` in which this member can change one of its outputs because of it, in
   * its CURRENT state (Infinity: a change of this input never causes an output change before one of the member's own events; it is only
   * sampled at them). A lower bound: smaller is always correct, only slower (§6.4).
   */
  reactionNs(terminal: string): number;
  // `visitState`: the internal state (the cluster saves it, with the events of the members)
}

export function isBehaviour(c: Component): c is Behaviour {
  return (c as Partial<Behaviour>).behaviour === true;
}

/** Output driver of a member: a history written by the cluster, completed on demand. */
export class ClusterDriver extends HistoryDriver {
  cluster: Cluster | null = null;
  override stateAt(t: number, index: number, seq: number): number {
    this.cluster?.advanceTo(t);
    return super.stateAt(t, index, seq);
  }
  validAt(t: number, index: number): boolean {
    const c = this.cluster;
    if (c === null) return true;
    // a reader with a smaller index than the cluster's members needs every change before t; a component reader also those at t
    const need = index >= this.source ? t + 1 : t;
    c.advanceTo(need);
    return c.doneNs >= need;
  }
  override nextChangeAtOrAfter(t: number): number {
    this.cluster?.advanceMax();
    return super.nextChangeAtOrAfter(t);
  }
  override lastChangeAtOrBefore(t: number): number {
    this.cluster?.advanceTo(t + 1);
    return super.lastChangeAtOrBefore(t);
  }
  coveredUntilNs(): number {
    const c = this.cluster;
    if (c === null) return Infinity;
    c.advanceMax();
    return c.doneNs;
  }
  override forEachChange(t0: number, t1: number, f: (t: number, index: number, seq: number) => void): void {
    if (t1 === Infinity) this.cluster?.advanceMax();
    else this.cluster?.advanceTo(t1);
    super.forEachChange(t0, t1, f);
  }
}

/** The cluster of a driver, or null (a driver of a chip, a button, a resistor, …). */
export function clusterOf(d: NetDriver): Cluster | null {
  return d instanceof ClusterDriver ? d.cluster : null;
}

interface ClusterEvent {
  t: number;
  /** Member (position in `members`). */
  m: number;
  s: number;
  kind: number;
  arg: number;
}

/** Readable state of a cluster (tests, debugging). */
export interface ClusterState {
  readonly state: StateObject;
  /** Histories of the outputs (`saveState({ histories: true })`); a rollback within a phase keeps them and truncates. */
  readonly histories?: HistoryState[];
}

interface Watch {
  readonly net: Net;
  /** Members that watch the net, in member order, with the terminal. */
  readonly watchers: Array<{ readonly m: number; readonly terminal: string }>;
  /** Drivers of the net that do not belong to the cluster (chips, buttons, generators, resistors). */
  readonly external: NetDriver[];
}

export class Cluster {
  readonly members: Behaviour[];
  /** Key index of every member (N + order). */
  private readonly index: number[];
  private readonly watches: Watch[] = [];
  /** Watch position of a net id. */
  private readonly watchOf = new Map<number, number>();
  private readonly external: NetDriver[] = [];
  private readonly outputs: ClusterDriver[] = [];
  /** Per member: terminal → net, terminal → own output driver. */
  private readonly termNet: Array<Map<string, Net>> = [];
  private readonly termDrv: Array<Map<string, ClusterDriver>> = [];
  /** Sources (chip indices, …) of the external drivers. */
  private readonly sources = new Set<number>();

  /** Every key with a time < doneNs has been processed. */
  doneNs = 0;
  private seq = 0;
  private started = false;
  private events: ClusterEvent[] = [];
  private levels: Int8Array;
  private busy = false;
  // what is being processed (for the host)
  private curT = 0;
  private curM = -1;
  private curSeq = 0;
  private curDriven: Net[] = [];
  /** 0 idle, 1 start of a member, 2 reaction to a change, 3 event of a member. */
  private mode = 0;
  private readonly host: BehaviourHost;

  constructor(
    members: readonly Behaviour[],
    indices: readonly number[],
    netOf: (member: Behaviour, terminal: string) => Net,
    private readonly nets: NetSet,
    private readonly warn: (id: string, message: string, subject?: string) => void,
    /**
     * Time up to which (exclusive) the history of an input driver is final. A sleeping chip claims to change nothing before its next
     * event, but another chip (or a cluster) can wake it earlier: the board bounds that claim by the lower bound of every change still
     * to come on the board (`Board.inputCoveredNs`).
     */
    private readonly coveredOf: (d: NetDriver) => number = (d) => d.coveredUntilNs(),
    /** Terminals that are there: those of the component and the optional outputs that are wired. */
    terminalsOf: (member: Behaviour) => readonly string[] = (m) => m.terminals,
    output: MemberOutput = () => {},
  ) {
    this.members = [...members];
    this.index = [...indices];
    const own = new Set<NetDriver>();
    this.members.forEach((m) => {
      const tn = new Map<string, Net>();
      const td = new Map<string, ClusterDriver>();
      for (const term of terminalsOf(m)) {
        tn.set(term, netOf(m, term));
        const d = m.driver(term);
        if (d instanceof ClusterDriver) {
          d.cluster = this;
          td.set(term, d);
          this.outputs.push(d);
          own.add(d);
        }
      }
      this.termNet.push(tn);
      this.termDrv.push(td);
    });
    this.members.forEach((m, k) => {
      for (const term of m.watched) {
        const net = this.termNet[k]!.get(term);
        if (net === undefined) {
          if (!m.terminals.includes(term)) continue; // an optional one that is not wired: it never changes
          throw new Error(`component "${m.id}": watched terminal "${term}" does not exist`);
        }
        let w = this.watchOf.get(net.id);
        if (w === undefined) {
          w = this.watches.length;
          this.watchOf.set(net.id, w);
          const external = net.drivers.filter((d) => !own.has(d));
          this.watches.push({ net, watchers: [], external });
          for (const d of external) {
            if (!this.external.includes(d)) this.external.push(d);
            if (d instanceof PinDriver) d.feedsCluster = true;
            this.sources.add(d.source);
          }
        }
        this.watches[w]!.watchers.push({ m: k, terminal: term });
      }
    });
    this.levels = new Int8Array(this.watches.length).fill(-1);
    const self = this; // eslint-disable-line @typescript-eslint/no-this-alias
    this.host = {
      get timeNs() {
        return self.curT;
      },
      level: (terminal) => self.levelOf(terminal),
      drive: (terminal, state) => self.driveOut(terminal, state),
      schedule: (atNs, kind, arg = 0) => self.post(self.curM, atNs, kind, arg, self.mode === 1 ? self.curT : self.curT + 1),
      warn: (id, message, subject) => this.warn(id, message, subject),
      output: (bytes) => output(self.members[self.curM]!.id, self.curT, bytes),
    };
  }

  /** Does an output of this cluster depend on a driver of `source` (a chip index)? */
  dependsOn(source: number): boolean {
    return this.sources.has(source);
  }

  /** Nets this cluster drives (the nets of its output drivers). */
  drives(net: Net): boolean {
    return net.drivers.some((d) => d instanceof ClusterDriver && d.cluster === this);
  }

  // ------------------------------------------------------------------ advancing

  /** Time up to which (exclusive) the histories of all inputs are complete. */
  private inputsCoveredNs(): number {
    let m = Infinity;
    for (const d of this.external) {
      const c = this.coveredOf(d);
      if (c < m) m = c;
    }
    return m;
  }

  /** Time of the next event of a member (Infinity: none). */
  nextEventNs(): number {
    return this.events.length > 0 ? this.events[0]!.t : Infinity;
  }

  /** Advance as far as the inputs allow, but not past the end of the running batch (no end outside a board run: nothing). */
  advanceMax(): void {
    const end = this.nets.batchEndNs;
    this.advanceTo(end === Infinity ? this.doneNs : end);
  }

  /** Process every key with a time < `targetNs` as far as the inputs allow. Deterministic: the result does not depend on when it is called. */
  advanceTo(targetNs: number): void {
    if (targetNs <= this.doneNs || this.busy) return;
    this.busy = true;
    try {
      if (!this.started) this.begin();
      for (;;) {
        // (recomputed after every nanosecond: a chip that watches an output of the cluster may owe a look at a change just made)
        const limit = Math.min(targetNs, this.inputsCoveredNs());
        if (this.doneNs >= limit) break;
        let t = this.events.length > 0 ? this.events[0]!.t : Infinity;
        for (const d of this.external) {
          const c = d.nextChangeAtOrAfter(this.doneNs);
          if (c < t) t = c;
        }
        if (t >= limit) {
          this.doneNs = limit;
          break;
        }
        this.processTime(t);
        this.doneNs = t + 1;
      }
    } finally {
      this.busy = false;
    }
  }

  private begin(): void {
    this.started = true;
    for (let w = 0; w < this.watches.length; w++) this.levels[w] = this.nets.read(this.watches[w]!.net, this.doneNs, -1, -1) & 1;
    this.curT = this.doneNs;
    this.mode = 1;
    this.members.forEach((m, k) => {
      this.curM = k;
      m.start(this.host);
    });
    this.curM = -1;
    this.mode = 0;
  }

  /** Process everything at board time t (every input change and every own event with this time, in key order). */
  private processTime(t: number): void {
    const keys: Array<{ i: number; s: number; w: number; ev: ClusterEvent | null }> = [];
    for (let w = 0; w < this.watches.length; w++) {
      for (const d of this.watches[w]!.external) d.forEachChange(t, t + 1, (_t, i, s) => keys.push({ i, s, w, ev: null }));
    }
    let n = 0;
    while (n < this.events.length && this.events[n]!.t === t) n++;
    const due = this.events.splice(0, n);
    for (const ev of due) keys.push({ i: this.index[ev.m]!, s: ev.s, w: -1, ev });
    keys.sort((a, b) => a.i - b.i || a.s - b.s);
    this.curT = t;
    for (const k of keys) {
      if (k.ev === null) {
        this.notice(k.w, t, k.i, k.s);
        continue;
      }
      const ev = k.ev;
      this.curM = ev.m;
      this.curSeq = ev.s;
      this.curDriven = [];
      this.mode = 3;
      this.members[ev.m]!.onEvent(this.host, ev.kind, ev.arg);
      this.mode = 0;
      const driven = this.curDriven;
      this.curDriven = [];
      this.curM = -1;
      for (const net of driven) {
        const w = this.watchOf.get(net.id);
        if (w !== undefined) this.notice(w, t, this.index[ev.m]!, ev.s);
      }
    }
  }

  /** The level of watched net `w` just behind key (t, i, s): tell its watchers when it changed. */
  private notice(w: number, t: number, i: number, s: number): void {
    const watch = this.watches[w]!;
    const lv = (this.nets.read(watch.net, t, i, s + 1) & 1) as 0 | 1;
    if (lv === this.levels[w]) return;
    this.levels[w] = lv;
    this.mode = 2;
    for (const x of watch.watchers) {
      this.curM = x.m;
      this.members[x.m]!.onNetChange(this.host, x.terminal, lv);
    }
    this.curM = -1;
    this.mode = 0;
  }

  private levelOf(terminal: string): 0 | 1 {
    const net = this.termNet[this.curM]?.get(terminal);
    if (net === undefined) throw new Error(`level of an unknown terminal "${terminal}"`);
    const w = this.watchOf.get(net.id);
    if (w !== undefined && this.levels[w]! >= 0) return this.levels[w] as 0 | 1;
    return (this.nets.read(net, this.curT, this.index[this.curM]!, this.curSeq) & 1) as 0 | 1;
  }

  private driveOut(terminal: string, state: number): void {
    const m = this.curM;
    const d = m >= 0 ? this.termDrv[m]!.get(terminal) : undefined;
    if (d === undefined) throw new Error(`drive of "${terminal}": not an output of the component`);
    if (this.mode !== 3) throw new Error(`component "${this.members[m]!.id}": drive outside an event of its own`);
    if (d.history.append(this.curT, this.index[m]!, this.curSeq, state)) {
      const net = this.termNet[m]!.get(terminal)!;
      if (!this.curDriven.includes(net)) this.curDriven.push(net);
    }
  }

  /** Schedule an event of member `m` at `atNs` ≥ `minNs`. */
  private post(m: number, atNs: number, kind: number, arg: number, minNs: number): void {
    if (m < 0) throw new Error('schedule outside a reaction of a component');
    if (!(atNs >= minNs)) throw new Error(`component "${this.members[m]!.id}": event at ${atNs} ns is before ${minNs} ns`);
    const ev: ClusterEvent = { t: atNs, m, s: this.seq++, kind, arg };
    // sorted by (t, index of the member, seq)
    let lo = 0;
    let hi = this.events.length;
    const ix = this.index[m]!;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      const e = this.events[mid]!;
      if (e.t < atNs || (e.t === atNs && (this.index[e.m]! < ix || (this.index[e.m]! === ix && e.s < ev.s)))) lo = mid + 1;
      else hi = mid;
    }
    this.events.splice(lo, 0, ev);
  }

  /** An input from outside (the UI through the journal) for member `memberId` at board time `atNs` (a batch boundary, ≥ doneNs). */
  postInput(memberId: string, atNs: number, kind: number, arg: number): void {
    const m = this.members.findIndex((x) => x.id === memberId);
    if (m < 0) throw new Error(`component "${memberId}" is not in this cluster`);
    if (!this.started) {
      this.busy = true;
      try {
        this.begin();
      } finally {
        this.busy = false;
      }
    }
    this.post(m, Math.max(atNs, this.doneNs), kind, arg, this.doneNs);
  }

  // ------------------------------------------------------------------ horizons (§6.4)

  /**
   * Lower bound of the time of the next change of any output of the cluster. `chipEarliest(source)` is the earliest possible change of an
   * output of chip `source` (its key in lockstep, the LBTS value in the causal scheduler); `chips` is the number of chips. `self`: the chip the
   * bound is for, when its slice ends at every change of its own pins (`Machine.endsOnOwnChange`): only the changes it has made count.
   */
  earliestNs(chips: number, chipEarliest: (source: number) => number, self = -1): number {
    this.advanceMax();
    let e = this.events.length > 0 ? this.events[0]!.t : Infinity;
    for (const watch of this.watches) {
      let r = Infinity;
      for (const x of watch.watchers) {
        const v = this.members[x.m]!.reactionNs(x.terminal);
        if (v < r) r = v;
      }
      if (r === Infinity) continue;
      if (r < 1) r = 1;
      for (const d of watch.external) {
        let b = d.nextChangeAtOrAfter(this.doneNs);
        const other = d.source === self && d instanceof PinDriver ? Infinity : d.source < chips ? chipEarliest(d.source) : this.coveredOf(d);
        if (other < b) b = other;
        if (b + r < e) e = b + r;
      }
    }
    return e < this.doneNs ? this.doneNs : e;
  }

  // ------------------------------------------------------------------ state

  visitState(a: StateArchive): void {
    this.doneNs = a.num('doneNs', this.doneNs);
    this.seq = a.num('seq', this.seq);
    this.started = a.bool('started', this.started);
    a.i8s('levels', this.levels);
    this.members.forEach((m, k) => a.part(`member${k}`, m));
    const flat = a.list('events', a.loading ? [] : this.events.flatMap((e) => [e.t, e.m, e.s, e.kind, e.arg]));
    if (!a.loading) return;
    this.events = [];
    for (let i = 0; i < flat.length; i += 5) this.events.push({ t: flat[i]!, m: flat[i + 1]!, s: flat[i + 2]!, kind: flat[i + 3]!, arg: flat[i + 4]! });
  }

  saveState(opts: { histories?: boolean } = {}): ClusterState {
    return { state: describeState(this), ...(opts.histories === true ? { histories: this.outputs.map((d) => d.history.saveState()) } : {}) };
  }

  loadState(s: ClusterState): void {
    applyState(this, s.state);
    if (s.histories !== undefined) this.outputs.forEach((d, k) => d.history.loadState(s.histories![k]!));
  }

  private readonly imager = new StateImager(this);

  capture(ctx: SnapshotContext): StateImage {
    return this.imager.capture(ctx);
  }

  /** Go to an image taken at `atNs` (§7.2): the outputs behind it are not valid until they are produced again; `futureNs`: see `History.moveTo`. */
  restore(ctx: SnapshotContext, image: StateImage, atNs: number, futureNs: number): void {
    this.imager.restore(ctx, image);
    for (const d of this.outputs) d.history.moveTo(atNs, futureNs);
  }
}

/**
 * Group the components with behaviour into clusters: two members are in one cluster when a net joins any of their terminals
 * (union–find over the nets).
 */
export function buildClusters(
  components: readonly Component[],
  indexOf: (c: Component) => number,
  netOf: (c: Component, terminal: string) => Net,
  nets: NetSet,
  warn: (id: string, message: string, subject?: string) => void,
  coveredOf?: (d: NetDriver) => number,
  terminalsOf: (c: Component) => readonly string[] = (c) => c.terminals,
  output?: MemberOutput,
): Cluster[] {
  const members = components.filter(isBehaviour);
  const parent = members.map((_, k) => k);
  const find = (k: number): number => (parent[k] === k ? k : (parent[k] = find(parent[k]!)));
  const byNet = new Map<number, number>();
  members.forEach((m, k) => {
    for (const term of terminalsOf(m)) {
      const id = netOf(m, term).id;
      const other = byNet.get(id);
      if (other === undefined) byNet.set(id, k);
      else parent[find(k)] = find(other);
    }
  });
  const groups = new Map<number, Behaviour[]>();
  members.forEach((m, k) => {
    const r = find(k);
    let g = groups.get(r);
    if (!g) groups.set(r, (g = []));
    g.push(m);
  });
  return [...groups.values()].map((g) => new Cluster(g, g.map(indexOf), (m, t) => netOf(m, t), nets, warn, coveredOf, terminalsOf, output));
}
