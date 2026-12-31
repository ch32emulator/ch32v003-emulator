// The wiring of a board (faze/F12-editor-desky.md M28, docs/QUESTIONS.md Q-044, A-059, A-060): what the nets of `board.json` with supply symbols,
// resistors, LEDs and buttons mean for the drivers of the nets. It is evaluated ONCE, when the board is built, from data only; the evaluation of the
// nets while the firmware runs and the schedulers know nothing about it. The emulator computes no currents:
//
//  - `gnd` and `vdd` are strong drivers (`rail` below: a net with such a symbol),
//  - a resistor between a rail and a signal is a pull-up or a pull-down of the signal (a weak driver),
//  - a resistor between two signals joins their nets into one,
//  - a button needs a rail on one side and drives the other one; a net with nothing but resistors to one rail and buttons is that rail in series with a resistor,
//  - an LED drives nothing (`Board.pinsView` looks at both its nets),
//  - the supply pins of chips and devices are powered also when they are not wired (R2).
//
// The same function serves the board editor: it returns the findings with the nets and terminals they are about.
import { componentDesc } from '../components/catalog';
import type { ComponentSpec, ComponentWiring } from '../components/component';
import type { PartDesc } from '../chips';

export interface WiringChip {
  readonly id: string;
  readonly part: PartDesc;
  /** Supply voltage given in the configuration of the chip. */
  readonly vdd?: number | undefined;
}

export interface WiringInput {
  readonly chips: readonly WiringChip[];
  readonly components: readonly ComponentSpec[];
  readonly nets: ReadonlyArray<{ readonly id: string; readonly pins: readonly string[] }>;
  /** An LED without a cathode and a button without its other side are not wired there (board.json since version 3); else they are on the ground. */
  readonly openTerminals: boolean;
}

/** A net of the board after the resistors between signals have joined the nets of the file. */
export interface WiredNet {
  readonly id: string;
  readonly pins: readonly string[];
  /** The other nets of the file that are part of it. */
  readonly joined: readonly string[];
  /** The resistors that join them. */
  readonly resistors: readonly string[];
}

export interface WiringFinding {
  /** Rule of the electrical check (`ERC_RULES`), or `short` for what cannot be built. */
  readonly id: string;
  readonly subject: string;
  readonly message: string;
  /** Terminals and pins (`owner.pin`) it is about, for the editor. */
  readonly refs: readonly string[];
}

export interface Wiring {
  readonly nets: readonly WiredNet[];
  readonly components: ReadonlyMap<string, ComponentWiring>;
  /** Supply voltage of the chips whose VDD is wired to a `vdd` symbol. */
  readonly chipVdd: ReadonlyMap<string, number>;
  /** The board runs, but something on it does not do what the drawing says. */
  readonly warnings: readonly WiringFinding[];
  /** The board would burn on the bench or makes no sense: it does not start. */
  readonly errors: readonly WiringFinding[];
}

/** The board cannot be built: a short circuit of the supply or a supply pin on the wrong rail. */
export class WiringError extends Error {
  constructor(readonly findings: readonly WiringFinding[]) {
    super(findings.map((f) => f.message).join('; '));
    this.name = 'WiringError';
  }
}

type RailKind = 'gnd' | 'vdd';
interface Rail {
  readonly kind: RailKind;
  /** Voltage of a `vdd` symbol; 0 for the ground. */
  readonly volts: number;
}
interface Pull extends Rail {
  /** The resistor: `id.terminal`. */
  readonly ref: string;
}
/** Voltage of a symbol `vdd` without `volts` (the default VDD of the chips, too). */
export const DEFAULT_RAIL_VOLTS = 3.3;

const quoted = (list: readonly string[]): string => list.map((x) => `"${x}"`).join(' and ');

export function resolveWiring(input: WiringInput): Wiring {
  const warnings: WiringFinding[] = [];
  const errors: WiringFinding[] = [];
  const warn = (id: string, subject: string, refs: readonly string[], message: string): void => void warnings.push({ id, subject, message, refs });
  const chips = new Map(input.chips.map((c) => [c.id, c]));
  const specs = new Map(input.components.map((c) => [c.id, c]));
  const wiringOf = new Map<string, ComponentWiring>();
  const { nets } = input;
  /** Index of the net of every member. */
  const netOf = new Map<string, number>();
  nets.forEach((n, k) => n.pins.forEach((ref) => netOf.set(ref, k)));

  // 1. rails: the nets with supply symbols
  const rails = new Map<number, Rail>();
  for (const c of input.components) {
    if (c.type !== 'gnd' && c.type !== 'vdd') continue;
    const volts = c.type === 'gnd' ? 0 : typeof c['volts'] === 'number' ? c['volts'] : DEFAULT_RAIL_VOLTS;
    if (c.type === 'vdd') wiringOf.set(c.id, { volts: { p: volts } });
    const k = netOf.get(`${c.id}.p`);
    if (k === undefined) continue;
    const other = rails.get(k);
    if (other === undefined) rails.set(k, { kind: c.type, volts });
    else if (other.kind !== c.type) errors.push({ id: 'short', subject: `net ${nets[k]!.id}`, refs: nets[k]!.pins, message: `net "${nets[k]!.id}" joins the supply (vdd) and the ground (gnd): a short circuit of the supply` });
    else if (other.volts !== volts) errors.push({ id: 'short', subject: `net ${nets[k]!.id}`, refs: nets[k]!.pins, message: `net "${nets[k]!.id}" joins two supplies of different voltages (${other.volts} V and ${volts} V)` });
  }
  const railOf = (ref: string): Rail | undefined => {
    const k = netOf.get(ref);
    return k === undefined ? undefined : rails.get(k);
  };

  // 2. supply pins of the chips and of the devices
  const chipVdd = new Map<string, number>();
  for (const c of input.chips) {
    for (const name of new Set(c.part.package.pins.flatMap((p) => (p.supply !== null ? [p.supply] : [])))) {
      const ref = `${c.id}.${name}`;
      const k = netOf.get(ref);
      if (k === undefined) continue;
      const want: RailKind = name === 'VSS' ? 'gnd' : 'vdd';
      const rail = rails.get(k);
      if (rail === undefined) {
        warn('ERC-011', ref, [ref], `${name} of chip "${c.id}" is on the net "${nets[k]!.id}", which has no "${want}" symbol: the chip runs as if it were powered (VDD ${c.vdd ?? DEFAULT_RAIL_VOLTS} V), but the net carries no supply`);
      } else if (rail.kind !== want) {
        errors.push({ id: 'short', subject: ref, refs: [ref], message: `${name} of chip "${c.id}" is on the ${rail.kind === 'gnd' ? 'ground' : 'supply'} (net "${nets[k]!.id}"): the chip would be damaged` });
      } else if (want === 'vdd') {
        chipVdd.set(c.id, rail.volts);
        if (c.vdd !== undefined && c.vdd !== rail.volts) warn('ERC-011', `${ref} voltage`, [ref], `chip "${c.id}" has "vdd": ${c.vdd}, but its pin ${name} is wired to ${rail.volts} V: it runs at ${rail.volts} V`);
      }
    }
  }
  for (const c of input.components) {
    const desc = componentDesc(c.type);
    if (desc === undefined || desc.group === 'power') continue;
    for (const t of desc.terminals) {
      if (t.kind !== 'supply') continue;
      const ref = `${c.id}.${t.name}`;
      const k = netOf.get(ref);
      if (k === undefined) continue;
      const rail = rails.get(k);
      if (rail?.kind !== t.name) {
        const where = rail === undefined ? `on the net "${nets[k]!.id}", which has no "${t.name}" symbol` : `on the ${rail.kind === 'gnd' ? 'ground' : 'supply'}`;
        const parasite = c.type === 'ds18b20' && t.name === 'vdd' && rail?.kind === 'gnd';
        warn('ERC-011', ref, [ref], parasite ? `VDD of "${c.id}" is on the ground: power from the data line ("parasite power") is not emulated, the sensor works as if VDD were on the supply` : `${t.title} of "${c.id}" is ${where}: the emulator treats the component as powered, on a real board it does not work`);
      } else if (rail.kind === 'vdd') {
        // the level its outputs drive (ERC-005); an open-drain line has the voltage of its pull-up
        const volts: Record<string, number> = {};
        for (const o of desc.terminals) if (o.kind === 'out') volts[o.name] = rail.volts;
        wiringOf.set(c.id, { volts });
      }
    }
  }

  // 3. resistors: pulls of signals, and signals joined into one net
  const parent = nets.map((_, k) => k);
  const root = (k: number): number => {
    while (parent[k] !== k) k = parent[k]!;
    return k;
  };
  const pullsAt: Array<{ readonly net: number; readonly pull: Pull }> = [];
  const joints: Array<{ readonly net: number; readonly id: string }> = [];
  for (const c of input.components) {
    if (c.type === 'pullup' || c.type === 'pulldown') {
      const k = netOf.get(`${c.id}.a`);
      if (k !== undefined && !rails.has(k)) pullsAt.push({ net: k, pull: { kind: c.type === 'pullup' ? 'vdd' : 'gnd', volts: 0, ref: `${c.id}.a` } });
      continue;
    }
    if (c.type !== 'resistor') continue;
    const a = netOf.get(`${c.id}.a`);
    const b = netOf.get(`${c.id}.b`);
    if (a === undefined || b === undefined || a === b) continue;
    const ra = rails.get(a);
    const rb = rails.get(b);
    if (ra !== undefined && rb !== undefined) continue;
    if (ra === undefined && rb === undefined) {
      // the net that comes first in the file is the root
      const [x, y] = [root(a), root(b)];
      parent[Math.max(x, y)] = Math.min(x, y);
      joints.push({ net: a, id: c.id });
      continue;
    }
    const rail = (ra ?? rb)!;
    const terminal = ra === undefined ? 'a' : 'b';
    pullsAt.push({ net: ra === undefined ? a : b, pull: { ...rail, ref: `${c.id}.${terminal}` } });
    wiringOf.set(c.id, { pull: { terminal, to: rail.kind }, ...(rail.kind === 'vdd' ? { volts: { [terminal]: rail.volts } } : {}) });
  }
  const isGpio = (ref: string): boolean => {
    const dot = ref.indexOf('.');
    return chips.get(ref.slice(0, dot))?.part.hasGpio(ref.slice(dot + 1)) === true;
  };
  const wired: WiredNet[] = [];
  const pulls = new Map<number, Pull[]>();
  for (const { net, pull } of pullsAt) (pulls.get(root(net)) ?? pulls.set(root(net), []).get(root(net))!).push(pull);
  const membersOf = new Map<number, readonly string[]>();
  nets.forEach((n, k) => {
    if (root(k) !== k) return;
    const group = nets.filter((_, i) => root(i) === k);
    // the name of a net with a pin of a chip, else the first one of the file
    const named = group.find((g) => g.pins.some(isGpio)) ?? n;
    const pins = group.length === 1 ? n.pins : group.flatMap((g) => g.pins);
    membersOf.set(k, pins);
    wired.push({ id: named.id, pins, joined: group.filter((g) => g !== named).map((g) => g.id), resistors: group.length === 1 ? [] : joints.filter((j) => root(j.net) === k).map((j) => j.id) });
  });
  for (const [k, list] of pulls) {
    const up = list.filter((p) => p.kind === 'vdd');
    const down = list.filter((p) => p.kind === 'gnd');
    if (up.length === 0 || down.length === 0) continue;
    const name = wired.find((w) => w.pins === membersOf.get(k))!.id;
    const parts = (l: readonly Pull[]): string => quoted(l.map((p) => p.ref.slice(0, p.ref.indexOf('.'))));
    warn('ERC-009', `net ${name}`, list.map((p) => p.ref), `net "${name}" has resistors to the supply (${parts(up)}) and to the ground (${parts(down)}): the emulator does not compute voltage dividers, the net floats and an ADC reads 0 V on it. Use the component "analog" to give it a voltage`);
  }

  // 4. buttons: a rail on one side, a signal on the other
  const typeOf = (ref: string): string | undefined => specs.get(ref.slice(0, ref.indexOf('.')))?.type;
  /** The rail a side of a button is on, also through a resistor that serves nothing but buttons. */
  const sideOf = (ref: string): Rail | 'signal' | undefined => {
    const k = netOf.get(ref);
    if (k === undefined) return undefined;
    const rail = rails.get(k);
    if (rail !== undefined) return rail;
    const list = pulls.get(root(k)) ?? [];
    const only = membersOf.get(root(k))!.every((m) => ['button', 'resistor', 'pullup', 'pulldown'].includes(typeOf(m) ?? ''));
    return only && list.length > 0 && list.every((p) => p.kind === list[0]!.kind) ? list[0]! : 'signal';
  };
  for (const c of input.components) {
    if (c.type !== 'button') continue;
    const ra = `${c.id}.a`;
    const rb = `${c.id}.b`;
    const to = c['to'];
    const short = to === 'gnd' || to === 'vdd' ? to : input.openTerminals ? undefined : 'gnd';
    if (!netOf.has(rb) && short !== undefined) {
      // the short form: the other side is on the ground or on the supply already
      wiringOf.set(c.id, { button: { terminal: 'a', to: short } });
      if (input.openTerminals && !netOf.has(ra)) warn('ERC-010', ra, [ra], `terminal a of the button "${c.id}" is not wired: the button does nothing`);
      continue;
    }
    const a = sideOf(ra);
    const b = sideOf(rb);
    const idle = (refs: readonly string[], why: string): void => {
      wiringOf.set(c.id, { button: null });
      warn('ERC-010', c.id, refs, `the button "${c.id}" does nothing: ${why}`);
    };
    if (a === undefined || b === undefined) idle([ra, rb].filter((r) => !netOf.has(r)), `terminal ${a === undefined ? (b === undefined ? 'a and terminal b are' : 'a is') : 'b is'} not wired`);
    else if (root(netOf.get(ra)!) === root(netOf.get(rb)!)) idle([ra, rb], 'both its terminals are on one net');
    else if (a === 'signal' && b === 'signal') idle([ra, rb], 'it joins two signals (a matrix keyboard), which the emulator does not support. Wire one terminal to "gnd" or "vdd"');
    else if (a !== 'signal' && b !== 'signal') idle([ra, rb], a.kind === b.kind ? 'both its terminals are on the same supply' : 'it joins the supply and the ground (on a real board a short circuit while it is pressed, unless a resistor is in series)');
    else {
      const terminal = a === 'signal' ? 'a' : 'b';
      const rail = (a === 'signal' ? b : a) as Rail;
      wiringOf.set(c.id, { button: { terminal, to: rail.kind }, ...(rail.kind === 'vdd' && rail.volts > 0 ? { volts: { [terminal]: rail.volts } } : {}) });
    }
  }

  // 5. LEDs
  const drives = (ref: string): boolean => {
    if (isGpio(ref)) return true;
    const dot = ref.indexOf('.');
    const c = specs.get(ref.slice(0, dot));
    if (c === undefined) return false;
    if (c.type === 'button') return wiringOf.get(c.id)?.button?.terminal === ref.slice(dot + 1);
    const kind = componentDesc(c.type)?.terminals.find((t) => t.name === ref.slice(dot + 1))?.kind;
    return kind === 'out' || kind === 'od';
  };
  for (const c of input.components) {
    if (c.type !== 'led') continue;
    const k = netOf.has(`${c.id}.k`) ? 'net' : c['to'] === 'gnd' || !input.openTerminals ? 'gnd' : 'open';
    wiringOf.set(c.id, { cathode: k });
    if (!input.openTerminals && k === 'gnd') continue; // a board of the versions before: nothing new is said about it
    const never = (refs: readonly string[], why: string): void => warn('ERC-010', c.id, refs, `the LED "${c.id}" never lights: ${why}`);
    const open = [...(netOf.has(`${c.id}.a`) ? [] : ['a']), ...(k === 'open' ? ['k'] : [])];
    if (open.length > 0) {
      never(open.map((t) => `${c.id}.${t}`), open.length === 2 ? 'it is not wired' : `its ${open[0] === 'a' ? 'anode (a)' : 'cathode (k)'} is not wired`);
      continue;
    }
    if (railOf(`${c.id}.a`)?.kind === 'gnd' || railOf(`${c.id}.k`)?.kind === 'vdd') {
      never([`${c.id}.a`, `${c.id}.k`], 'its anode is on the ground or its cathode on the supply. Turn it round');
      continue;
    }
    for (const t of k === 'net' ? ['a', 'k'] : ['a']) {
      const n = netOf.get(`${c.id}.${t}`)!;
      if (rails.has(n) || pulls.has(root(n)) || membersOf.get(root(n))!.some(drives)) continue;
      never([`${c.id}.${t}`], `nothing drives the net "${wired.find((w) => w.pins === membersOf.get(root(n)))!.id}" on its ${t === 'a' ? 'anode' : 'cathode'} (the emulator does not compute LEDs in series)`);
      break;
    }
  }

  // 6. rotary encoders: the common terminal needs a rail, like one side of a button
  for (const c of input.components) {
    if (c.type !== 'encoder') continue;
    const ref = `${c.id}.c`;
    const rail = railOf(ref);
    wiringOf.set(c.id, { common: rail?.kind ?? null, ...(rail?.kind === 'vdd' && rail.volts > 0 ? { volts: { a: rail.volts, b: rail.volts, sw: rail.volts } } : {}) });
    if (rail === undefined && netOf.has(ref)) warn('ERC-010', c.id, [ref], `the encoder "${c.id}" does nothing: its common terminal C is on neither the ground nor the supply. Wire it to "gnd" or "vdd"`);
  }

  // 7. displays and buzzers that a supply symbol holds the wrong way round
  for (const c of input.components) {
    const wrong = (terminals: readonly string[], rail: RailKind): string[] => terminals.map((t) => `${c.id}.${t}`).filter((ref) => railOf(ref)?.kind === rail);
    if (c.type === 'seven-segment' || c.type === 'seven-segment-4') {
      const anode = c['common'] === 'anode';
      const refs = wrong(['com', 'd1', 'd2', 'd3', 'd4'], anode ? 'gnd' : 'vdd');
      if (refs.length > 0) warn('ERC-010', c.id, refs, `the display "${c.id}" never lights: it has a common ${anode ? 'anode' : 'cathode'}, which is on the ${anode ? 'ground' : 'supply'}. Wire it to the ${anode ? 'supply' : 'ground'}, or set the common terminal to ${anode ? 'cathode' : 'anode'}`);
    } else if (c.type === 'buzzer' && c['kind'] === 'active') {
      const refs = [...wrong(['a'], 'gnd'), ...wrong(['k'], 'vdd')];
      if (refs.length > 0) warn('ERC-010', c.id, refs, `the active buzzer "${c.id}" never sounds: its plus is on the ground or its minus on the supply. Turn it round`);
    }
  }
  return { nets: wired, components: wiringOf, chipVdd, warnings, errors };
}
