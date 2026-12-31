// The check of a board while it is drawn (faze/F12-editor-desky.md, M31): what the wiring rules (`wiring.ts`) and the static electrical rules (`erc.ts`)
// find in a description, without building the board, and three rules that are only about the drawing (ERC-012 to ERC-014). Every finding says which pins
// it is about, so that the editor can show it there. Nothing here keeps a board from being saved. The same rules run in the board, so a finding of the
// drawing and a warning of the running board never disagree (test `check.test.ts`).
import { partOf, pinName } from '../chips';
import { componentDesc } from '../components/catalog';
import { SEGMENTS } from '../components/observers';
import { oneWireSerial } from '../components/onewire';
import type { ComponentSpec } from '../components/component';
import type { BoardSpec } from './boardConfig';
import { isI2cLine, staticFindings } from './erc';
import type { I2cLine, StaticNet } from './erc';
import { DEFAULT_RAIL_VOLTS, resolveWiring } from './wiring';

export interface BoardFinding {
  /** Rule (`ERC_RULES`), or `short`: the board does not start with it. */
  readonly id: string;
  readonly severity: 'error' | 'warning';
  readonly message: string;
  /** Pins and terminals (`owner.pin`) it is about. */
  readonly refs: readonly string[];
}

const ownerOf = (ref: string): string => ref.slice(0, ref.indexOf('.'));
const nameOf = (ref: string): string => ref.slice(ref.indexOf('.') + 1);

export function checkDrawing(spec: BoardSpec): BoardFinding[] {
  const chips = spec.chips.map((c) => ({ id: c.id, part: partOf(c.part), vdd: c.vdd }));
  const wiring = resolveWiring({ chips, components: spec.components, nets: spec.nets, openTerminals: true });
  const out: BoardFinding[] = [
    ...wiring.errors.map((f): BoardFinding => ({ id: f.id, severity: 'error', message: f.message, refs: f.refs })),
    ...wiring.warnings.map((f): BoardFinding => ({ id: f.id, severity: 'warning', message: f.message, refs: f.refs })),
  ];
  const warn = (id: string, refs: readonly string[], message: string): void => void out.push({ id, severity: 'warning', message, refs });
  const specs = new Map(spec.components.map((c) => [c.id, c]));

  // the static rules of the board, over the nets as the resistors join them
  const pulledUp = new Set<string>();
  for (const c of spec.components) {
    if (c.type === 'pullup') pulledUp.add(`${c.id}.a`);
    const pull = wiring.components.get(c.id)?.pull;
    if (pull?.to === 'vdd') pulledUp.add(`${c.id}.${pull.terminal}`);
  }
  const netOf = new Map<string, StaticNet>();
  const nets = wiring.nets.map((n): StaticNet => {
    const pins = new Map<string, StaticNet['pins'][number]>();
    const terminals: Array<StaticNet['terminals'][number]> = [];
    for (const ref of n.pins) {
      const chip = chips.find((c) => c.id === ownerOf(ref));
      if (chip === undefined) {
        const c = specs.get(ownerOf(ref))!;
        const own = c['vdd'];
        terminals.push({ component: c.id, terminal: nameOf(ref), volts: typeof own === 'number' ? own : wiring.components.get(c.id)?.volts?.[nameOf(ref)] });
      } else for (const g of chip.part.pinOf(nameOf(ref))?.gpio ?? []) pins.set(`${chip.id}.${g}`, { chipId: chip.id, name: g, part: chip.part, vdd: wiring.chipVdd.get(chip.id) ?? chip.vdd ?? DEFAULT_RAIL_VOLTS });
    }
    // in the order of the chips and of their ports, as the board has them
    const order = chips.flatMap((c) => [...c.part.chip.ports].flatMap(([port, list]) => list.map((k) => pins.get(`${c.id}.P${port}${k}`)).filter((p) => p !== undefined)));
    const net: StaticNet = { name: n.id, pins: order, terminals, pullUp: n.pins.some((p) => pulledUp.has(p)) };
    for (const ref of n.pins) netOf.set(ref, net);
    return net;
  });
  const lines = spec.components.flatMap((c) => (componentDesc(c.type)?.terminals ?? []).flatMap((t): I2cLine[] => {
    const net = isI2cLine(t.name) ? netOf.get(`${c.id}.${t.name}`) : undefined; // (a line that is not wired has ERC-012)
    return net === undefined ? [] : [{ component: c.id, terminal: t.name, net }];
  }));
  // several pins with one mistake are one finding, as in the log of the board
  const about = new Map<string, { id: string; message: string; refs: string[] }>();
  for (const f of staticFindings(nets, lines)) {
    const first = about.get(`${f.id} ${f.subject}`);
    if (first === undefined) about.set(`${f.id} ${f.subject}`, { id: f.id, message: f.message, refs: [...f.refs] });
    else first.refs.push(...f.refs);
  }
  for (const f of about.values()) warn(f.id, f.refs, f.message);

  openTerminals(spec, netOf, warn);
  sameAddresses(spec, netOf, warn);
  oneWire(spec, netOf, warn);
  bareLeds(spec, warn);
  swappedSerial(spec, netOf, warn);
  return out;
}

type Warn = (id: string, refs: readonly string[], message: string) => void;

/** ERC-012: a terminal that has to be wired is not. An output that nobody reads is no mistake, unless the whole component is unwired. */
function openTerminals(spec: BoardSpec, netOf: ReadonlyMap<string, StaticNet>, warn: Warn): void {
  for (const c of spec.components) {
    if (c.type === 'led' || c.type === 'button') continue; // ERC-010 says what comes of it
    const needed = (componentDesc(c.type)?.terminals ?? []).filter((t) => t.optional !== true);
    const open = needed.filter((t) => !netOf.has(`${c.id}.${t.name}`));
    if (c.type === 'serial-monitor') {
      const refs = [`${c.id}.rx`, `${c.id}.tx`];
      if (!refs.some((r) => netOf.has(r))) warn('ERC-012', refs, `"${c.id}" is not wired: it shows nothing. Wire its RX to the TX pin of a chip`);
      continue;
    }
    if (open.length === needed.length) {
      if (needed.length > 0) warn('ERC-012', open.map((t) => `${c.id}.${t.name}`), `"${c.id}" is not wired: it does nothing`);
      continue;
    }
    const missing = open.filter((t) => t.kind !== 'out');
    if (missing.length > 0) warn('ERC-012', missing.map((t) => `${c.id}.${t.name}`), `${missing.map((t) => t.title).join(', ')} of "${c.id}" ${missing.length === 1 ? 'is' : 'are'} not wired`);
  }
}

/**
 * ERC-016: a serial monitor whose RX is on the RX pin of a USART and its TX on the TX pin (at the mapping after a reset): the two transmitters are on one wire.
 * Said only when both are the wrong way round, because a program may use any pins (a serial line made by software, another mapping).
 */
function swappedSerial(spec: BoardSpec, netOf: ReadonlyMap<string, StaticNet>, warn: Warn): void {
  for (const c of spec.components) {
    if (c.type !== 'serial-monitor') continue;
    const on = (terminal: string, signal: 'RX' | 'TX'): StaticNet['pins'][number] | undefined => netOf.get(`${c.id}.${terminal}`)?.pins.find((p) => p.part.chip.peripherals.some((u) => {
      const pin = u.type === 'usart' ? u.pins[signal]?.[0] : undefined;
      return pin !== undefined && pinName(pin) === p.name;
    }));
    const [rx, tx] = [on('rx', 'RX'), on('tx', 'TX')];
    if (rx === undefined || tx === undefined) continue;
    warn('ERC-016', [`${c.id}.rx`, `${c.id}.tx`], `RX and TX of "${c.id}" are swapped: its RX is on ${rx.name}, where chip "${rx.chipId}" receives, and its TX on ${tx.name}, where chip "${tx.chipId}" sends. Wire TX of one side to RX of the other`);
  }
}

/** ERC-013: devices with one address on the same two lines; both answer, and the data of both are mixed on SDA. */
function sameAddresses(spec: BoardSpec, netOf: ReadonlyMap<string, StaticNet>, warn: Warn): void {
  const buses = new Map<StaticNet, Map<StaticNet, Map<number, ComponentSpec[]>>>();
  for (const c of spec.components) {
    const p = componentDesc(c.type)?.params.find((x) => x.name === 'address');
    const [scl, sda] = [netOf.get(`${c.id}.scl`), netOf.get(`${c.id}.sda`)];
    if (p === undefined || scl === undefined || sda === undefined) continue;
    const address = c['address'] ?? ('default' in p ? p.default : undefined);
    if (typeof address !== 'number') continue;
    const bus = buses.get(scl) ?? buses.set(scl, new Map()).get(scl)!;
    const onBus = bus.get(sda) ?? bus.set(sda, new Map()).get(sda)!;
    onBus.set(address, [...(onBus.get(address) ?? []), c]);
  }
  for (const bus of buses.values()) for (const devices of bus.values()) for (const [address, list] of devices) {
    if (list.length < 2) continue;
    warn('ERC-013', list.flatMap((c) => [`${c.id}.scl`, `${c.id}.sda`]), `${list.map((c) => `"${c.id}"`).join(' and ')} have the same I2C address 0x${address.toString(16).toUpperCase()} on one bus: both answer at once. Give one of them another address`);
  }
}

/** ERC-015: a 1-Wire line without a resistor to the supply; ERC-013: two devices with one serial number on it, which a program cannot tell apart. */
function oneWire(spec: BoardSpec, netOf: ReadonlyMap<string, StaticNet>, warn: Warn): void {
  const buses = new Map<StaticNet, ComponentSpec[]>();
  for (const c of spec.components) {
    if (c.type !== 'ds18b20') continue;
    const net = netOf.get(`${c.id}.dq`);
    if (net !== undefined) buses.set(net, [...(buses.get(net) ?? []), c]);
  }
  for (const [net, list] of buses) {
    if (!net.pullUp) warn('ERC-015', list.map((c) => `${c.id}.dq`), `the 1-Wire line "${net.name}" has no pull-up resistor: the devices only pull it low. The pull-up inside the chip is too weak for them on a real board. Put a resistor of about 4.7 kΩ between the line and the supply`);
    const bySerial = new Map<number, ComponentSpec[]>();
    for (const c of list) bySerial.set(oneWireSerial(c), [...(bySerial.get(oneWireSerial(c)) ?? []), c]);
    for (const same of bySerial.values()) if (same.length > 1) warn('ERC-013', same.map((c) => `${c.id}.dq`), `${same.map((c) => `"${c.id}"`).join(' and ')} have the same serial number on one 1-Wire line: both answer at once. Give one of them another number`);
  }
}

/**
 * ERC-014: an LED between two places that hold their level, with nothing to limit the current. An LED whose cathode is not wired but said to be on the
 * ground (`"to": "gnd"`) is the short way of writing an LED with its resistor, as `pullup` is of a resistor to the supply: nothing is said about it.
 */
function bareLeds(spec: BoardSpec, warn: Warn): void {
  const chips = new Map(spec.chips.map((c) => [c.id, partOf(c.part)]));
  const types = new Map(spec.components.map((c) => [c.id, c.type]));
  /** A pin of a chip, a supply, an output of a component, or a switch: it gives as much current as the LED takes. */
  const holds = (ref: string): boolean => {
    if (chips.has(ownerOf(ref))) return true;
    const type = types.get(ownerOf(ref));
    if (type === 'gnd' || type === 'vdd' || type === 'button') return true;
    const kind = componentDesc(type ?? '')?.terminals.find((t) => t.name === nameOf(ref))?.kind;
    return kind === 'out' || kind === 'od';
  };
  const held = (ref: string): boolean => spec.nets.find((n) => n.pins.includes(ref))?.pins.some(holds) === true;
  for (const c of spec.components) {
    if (c.type === 'seven-segment' || c.type === 'seven-segment-4') {
      // one finding for a display: a segment is held on both its sides
      const refs = (names: readonly string[]): string[] => names.map((t) => `${c.id}.${t}`).filter(held);
      const bare = refs(SEGMENTS);
      if (bare.length > 0 && refs(['com', 'd1', 'd2', 'd3', 'd4']).length > 0) warn('ERC-014', bare, `${bare.length === 1 ? 'a segment' : `${bare.length} segments`} of the display "${c.id}" ${bare.length === 1 ? 'has' : 'have'} no resistor: on a real board nothing limits the current and the pin or the segment is overloaded. Put a resistor (about 330 Ω to 1 kΩ) in series with every segment`);
      continue;
    }
    if (c.type !== 'led') continue;
    // the nets of the file: a resistor in series has the LED on a net of its own
    const sides = ['a', 'k'].map((t) => spec.nets.find((n) => n.pins.includes(`${c.id}.${t}`)));
    if (sides.every((n) => n !== undefined && n.pins.some(holds))) warn('ERC-014', [`${c.id}.a`, `${c.id}.k`], `the LED "${c.id}" has no resistor: on a real board nothing limits its current and the pin or the LED is overloaded. Put a resistor (about 330 Ω to 1 kΩ) in series`);
  }
}

/** What a warning of a running board is about (`WarningRecord.subject` of the rules in `erc.ts` and `wiring.ts`), as pins of the board; none when it is not known. */
export function refsOfWarning(spec: BoardSpec, w: { readonly id: string; readonly chipId?: string | undefined; readonly subject?: string | undefined; readonly message: string }): string[] {
  const chip = spec.chips.find((c) => c.id === w.chipId);
  const onNet = (name: string): string[] | null => {
    const n = spec.nets.find((x) => x.id === name);
    if (n !== undefined) return [...n.pins];
    // a pin without a net has one named after its place: `chip0.PD6`, `chip0.pin8` (the chips by their index)
    const m = /^chip(\d+)\.(?:pin(\S+)|(\S+))$/.exec(name);
    const c = m === null ? undefined : spec.chips[Number(m[1])];
    if (m === null || c === undefined) return null;
    const pin = m[3] ?? partOf(c.part).package.pins.find((p) => p.number === m[2])?.gpio[0];
    return pin === undefined ? null : [`${c.id}.${pin}`];
  };
  if (w.id === 'A-016') return onNet(/^short circuit on net "([^"]*)"/.exec(w.message)?.[1] ?? '') ?? [];
  if (w.subject === undefined || !w.id.startsWith('ERC-')) return [];
  const net = /^net (.*?)(?: overvoltage| supplies)?$/.exec(w.subject);
  if (net !== null) return onNet(w.subject.slice(4)) ?? onNet(net[1]!) ?? [];
  if (chip !== undefined) {
    const lead = /^pin (\S+)$/.exec(w.subject);
    const gpio = lead !== null ? partOf(chip.part).package.pins.find((p) => p.number === lead[1])?.gpio[0] : /^(P[A-Z]\d+)\b/.exec(w.subject)?.[1];
    return gpio === undefined ? [] : [`${chip.id}.${gpio}`];
  }
  // a component, or a pin of anything: `led1`, `chip0.VDD`, `chip0.VDD voltage`
  const ref = w.subject.split(' ')[0]!;
  if (ref.includes('.')) return [ref];
  const c = spec.components.find((x) => x.id === ref);
  return (componentDesc(c?.type ?? '')?.terminals ?? []).map((t) => `${ref}.${t.name}`);
}
