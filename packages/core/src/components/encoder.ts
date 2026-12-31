// Rotary encoder with a push button (faze/F15-soucastky.md, M40; A-063): two contacts against a common terminal that open and close a quarter of a period
// apart, so that the program sees which way the knob goes, and a third contact that is closed while the knob is pressed.
//   { "id": "knob1", "type": "encoder", "edges": 4, "stepNs": 20000000, "bounceNs": 0 }
// The user turns it by detents (`Board.setDeviceValue`, values `cw`, `ccw` and `press`). A detent is a sequence of edges in board time, never a jump; what
// comes while the knob still turns is added, so no detent is lost. A contact that bounces opens and closes again a few times within `bounceNs`: how many
// times and when is drawn from the seed of the board (§6.8), so a run can be repeated exactly.
//
// Source of the shape of the signals: Alps Alpine EC11 (https://www.farnell.com/cad/2735989.pdf): two-phase outputs A and B; the datasheets of the series
// give a bounce of at most 2 to 5 ms, and one pulse or half a pulse per detent.
import { Drive } from '../nets/history';
import type { NetDriver } from '../nets/driver';
import { Purpose, draw } from '../random/draw';
import { ClusterDriver } from './cluster';
import type { Behaviour, BehaviourHost } from './cluster';
import type { ComponentEnv, ComponentSpec, ComponentView } from './component';
import type { StateArchive } from '../snapshot/state';

const CONTACTS = ['a', 'b', 'sw'] as const;
const EV_EDGE = 1;
/** `arg`: 2 · contact + 1 when it closes. */
const EV_CONTACT = 2;
/** Inputs of the user (`setDeviceValue` posts 100 + the index of the value). */
const INPUTS = ['cw', 'ccw', 'press'] as const;
const EV_INPUT = 100;
/** Most detents of one input. */
const MAX_DETENTS = 1000;

/** Is contact 0 (`a`) or 1 (`b`) closed at this quarter of a period? Clockwise A closes first. */
const closedAt = (contact: number, phase: number): boolean => {
  const q = ((phase % 4) + 4) % 4;
  return contact === 0 ? q === 1 || q === 2 : q === 2 || q === 3;
};

export class RotaryEncoder implements Behaviour {
  readonly behaviour = true;
  readonly type = 'encoder';
  readonly terminals = ['a', 'c', 'b'] as const; // (`sw` is optional: the board adds it when it is wired)
  readonly watched = [] as const;
  private readonly drivers: readonly ClusterDriver[];
  private readonly closed: number;
  private readonly edges: number;
  private readonly edgeNs: number;
  private readonly bounceNs: number;
  private readonly seed: number;
  private readonly index: number;

  /** Quarters of a period since the start, clockwise, and where the knob is going. */
  private phase = 0;
  private target = 0;
  private turning = false;
  private pressed = false;

  constructor(
    readonly id: string,
    env: ComponentEnv,
    spec: ComponentSpec,
  ) {
    const whole = (key: string, fallback: number, min: number, max: number): number => {
      const v = spec[key] ?? fallback;
      if (typeof v !== 'number' || !Number.isInteger(v) || v < min || v > max) throw new Error(`encoder "${id}": "${key}" must be a whole number between ${min} and ${max}`);
      return v;
    };
    this.edges = whole('edges', 4, 2, 4);
    if (this.edges === 3) throw new Error(`encoder "${id}": "edges" must be 2 or 4`);
    this.edgeNs = Math.floor(whole('stepNs', 20_000_000, 10_000, 1e9) / this.edges);
    // (a contact is quiet again before the next one moves)
    this.bounceNs = Math.min(whole('bounceNs', 0, 0, 100_000_000), Math.floor(this.edgeNs / 2));
    this.seed = env.seed ?? 0;
    this.index = env.index;
    // where the common terminal is; nowhere: the contacts drive nothing (`board/wiring.ts` says so)
    const common = env.wiring?.common;
    this.closed = common === 'gnd' ? Drive.LOW : common === 'vdd' ? Drive.HIGH : Drive.Z;
    this.drivers = CONTACTS.map((t) => new ClusterDriver(`${id}.${t}`, env.index));
  }

  driver(terminal: string): NetDriver | null {
    return this.drivers[CONTACTS.indexOf(terminal as (typeof CONTACTS)[number])] ?? null;
  }
  valueIndex(name: string): number {
    return INPUTS.indexOf(name as (typeof INPUTS)[number]);
  }

  start(): void {} // every contact is open
  onNetChange(): void {}

  onEvent(host: BehaviourHost, kind: number, arg: number): void {
    if (kind === EV_CONTACT) {
      const contact = arg >> 1;
      // (`sw` that is not wired has a driver without a net)
      if (this.drivers[contact]!.cluster !== null) host.drive(CONTACTS[contact]!, arg & 1 ? this.closed : Drive.Z);
      return;
    }
    if (kind === EV_EDGE) {
      const before = this.phase;
      this.phase += Math.sign(this.target - this.phase);
      for (const contact of [0, 1]) if (closedAt(contact, before) !== closedAt(contact, this.phase)) this.move(host, contact, closedAt(contact, this.phase));
      this.turning = this.phase !== this.target;
      if (this.turning) host.schedule(host.timeNs + this.edgeNs, EV_EDGE);
      return;
    }
    const input = INPUTS[kind - EV_INPUT];
    if (input === 'press') {
      if ((arg !== 0) === this.pressed) return;
      this.pressed = arg !== 0;
      this.move(host, 2, this.pressed);
      return;
    }
    this.target += (input === 'cw' ? 1 : -1) * this.edges * Math.min(arg, MAX_DETENTS);
    if (!this.turning && this.target !== this.phase) {
      this.turning = true;
      host.schedule(host.timeNs + 1, EV_EDGE);
    }
  }

  /** The contact changes, and bounces before it stays so. */
  private move(host: BehaviourHost, contact: number, closed: boolean): void {
    const t = host.timeNs + 1;
    host.schedule(t, EV_CONTACT, 2 * contact + (closed ? 1 : 0));
    if (this.bounceNs < 16) return;
    // an even number of changes, so the last one is the state it stays in; each in a part of the time of its own
    const n = 2 * (1 + (draw(this.seed, this.index, Purpose.bounce, t) % 4));
    for (let k = 0; k < n; k++) {
      const u = draw(this.seed, this.index, Purpose.bounce, t + 1 + k) / 2 ** 32;
      host.schedule(t + 1 + Math.floor((this.bounceNs * (k + u)) / n), EV_CONTACT, 2 * contact + ((k % 2 === 1) === closed ? 1 : 0));
    }
  }

  reactionNs(): number {
    return Infinity;
  }

  /** `quarters`: where the knob stands now, for its picture. */
  view(): ComponentView {
    return { id: this.id, type: this.type, props: { quarters: this.phase, edges: this.edges, pressed: this.pressed } };
  }

  visitState(a: StateArchive): void {
    this.phase = a.num('phase', this.phase);
    this.target = a.num('target', this.target);
    this.turning = a.bool('turning', this.turning);
    this.pressed = a.bool('pressed', this.pressed);
  }
}
