// Shapes of the board editor (faze/F12-editor-desky.md, M29): the size of every symbol and the places of its pins, in steps of the grid. A chip is
// drawn from its description (packages, §5.13), a component from the catalog; the parts everybody knows from schematics have a symbol of their own.
// Nothing here knows the name of a part, the number of its pins or the name of a port. Pure data: no window, no Electron.
import type { ComponentDesc, LayoutRotation, PartDesc } from '@ch32v003/core';

export type Side = 'left' | 'top' | 'right' | 'bottom';
export interface Point {
  readonly x: number;
  readonly y: number;
}
export interface Box extends Point {
  readonly w: number;
  readonly h: number;
}

/** One point a wire can be joined to. */
export interface PinShape extends Point {
  /** What it is in `nets`: all the GPIO of a shared pin of the package, one name otherwise. The first one is written into the file. */
  readonly names: readonly string[];
  readonly side: Side;
  readonly label: string;
  /** Number of the pin of the package. */
  readonly number?: string;
  /** Drawn, but wires start at the pin with the same name (a supply brought out several times). */
  readonly twin?: true;
}

export type SymbolKind = 'chip' | 'box' | 'gnd' | 'vdd' | 'resistor' | 'button' | 'led' | 'pull' | 'source' | 'digits' | 'buzzer' | 'knob';
export interface Shape {
  readonly kind: SymbolKind;
  readonly w: number;
  readonly h: number;
  readonly pins: readonly PinShape[];
  /** Of a seven-segment display (`digits`). */
  readonly digits?: number;
  /** Pads under the body (number 0 of a QFN): nothing to wire, their supply has a pin too. */
  readonly pads?: readonly string[];
}

/** A body with the names of the pins inside; the other symbols are lines, and what is written stands beside them when they are upright. */
export const isBoxed = (shape: Pick<Shape, 'kind'>): boolean => ['chip', 'box', 'source', 'digits', 'knob'].includes(shape.kind);

/** Distance of neighbouring pins. */
const PITCH = 2;
/** Width of a letter of a pin name, in steps. */
const LETTER = 0.85;
const even = (n: number): number => 2 * Math.ceil(n / 2);
const longest = (pins: ReadonlyArray<{ readonly label: string }>): number => Math.max(0, ...pins.map((p) => p.label.length));

/** The package seen from above: pin 1 at the top left, numbered counter-clockwise. */
export function chipShape(part: PartDesc): Shape {
  const pkg = part.package;
  const leads = pkg.pins.filter((p) => p.number !== '0');
  const named = new Set<string>();
  const list = leads.map((p) => {
    const names = p.supply !== null ? [p.supply] : p.gpio;
    const twin = p.supply !== null && named.has(p.supply);
    for (const n of names) named.add(n);
    return { names, label: names.join('/'), number: p.number, ...(twin ? { twin: true as const } : {}) };
  });
  const order: readonly Side[] = pkg.sides === 4 ? ['left', 'bottom', 'right', 'top'] : ['left', 'right'];
  const per = Math.ceil(list.length / order.length);
  const at = (side: Side): typeof list => list.slice(order.indexOf(side) * per, (order.indexOf(side) + 1) * per);
  const labels = (longest(list.filter((_, i) => order[Math.floor(i / per)] === 'left')) + longest(at('right'))) * LETTER;
  const across = pkg.sides === 4 ? Math.max(longest(at('top')), longest(at('bottom'))) * LETTER : 0;
  // four sides: the names of the pins above and below run along the body, so it is a square with room for them
  const inner = even((per + 1) * PITCH + 2 * across);
  const w = pkg.sides === 4 ? Math.max(inner, even(labels + 4)) : Math.max(10, even(labels + 4));
  const h = pkg.sides === 4 ? w : (per + 1) * PITCH;
  const first = (length: number): number => Math.round((length - (per - 1) * PITCH) / 2);
  const pins = list.map((p, i): PinShape => {
    const side = order[Math.floor(i / per)]!;
    const k = i % per;
    switch (side) {
      case 'left': return { ...p, side, x: 0, y: first(h) + k * PITCH };
      case 'right': return { ...p, side, x: w, y: h - first(h) - k * PITCH };
      case 'bottom': return { ...p, side, x: first(w) + k * PITCH, y: h };
      case 'top': return { ...p, side, x: w - first(w) - k * PITCH, y: 0 };
    }
  });
  const pads = pkg.pins.filter((p) => p.number === '0').map((p) => `${p.supply ?? p.gpio.join('/')} (pad)`);
  return { kind: 'chip', w, h, pins, ...(pads.length > 0 ? { pads } : {}) };
}

const one = (name: string, label: string, side: Side, x: number, y: number): PinShape => ({ names: [name], label, side, x, y });

const SEGMENT_PINS: readonly PinShape[] = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'dp'].map((name, k) => one(name, name.toUpperCase(), 'left', 0, 2 + PITCH * k));

/** Symbols of schematics by the type of the component; every other component is a box with its terminals (nothing has to be added for it). */
const SYMBOLS: Readonly<Record<string, Shape>> = {
  gnd: { kind: 'gnd', w: 2, h: 2, pins: [one('p', 'GND', 'top', 1, 0)] },
  vdd: { kind: 'vdd', w: 2, h: 2, pins: [one('p', 'VDD', 'bottom', 1, 2)] },
  resistor: { kind: 'resistor', w: 6, h: 2, pins: [one('a', 'A', 'left', 0, 1), one('b', 'B', 'right', 6, 1)] },
  button: { kind: 'button', w: 6, h: 2, pins: [one('a', 'A', 'left', 0, 1), one('b', 'B', 'right', 6, 1)] },
  led: { kind: 'led', w: 4, h: 2, pins: [one('a', 'A', 'left', 0, 1), one('k', 'K', 'right', 4, 1)] },
  pullup: { kind: 'pull', w: 2, h: 6, pins: [one('a', 'A', 'bottom', 1, 6)] },
  pulldown: { kind: 'pull', w: 2, h: 6, pins: [one('a', 'A', 'top', 1, 0)] },
  'seven-segment': { kind: 'digits', digits: 1, w: 16, h: 18, pins: [...SEGMENT_PINS, one('com', 'COM', 'right', 16, 8)] },
  'seven-segment-4': { kind: 'digits', digits: 4, w: 28, h: 18, pins: [...SEGMENT_PINS, ...[1, 2, 3, 4].map((k) => one(`d${k}`, `D${k}`, 'right', 28, 2 + 2 * PITCH * (k - 1)))] },
  encoder: { kind: 'knob', w: 12, h: 8, pins: [one('a', 'A', 'left', 0, 2), one('c', 'C', 'left', 0, 4), one('b', 'B', 'left', 0, 6), one('sw', 'SW', 'right', 12, 4)] },
  ds18b20: { kind: 'box', w: 12, h: 6, pins: [one('dq', 'DQ', 'left', 0, 3), one('vdd', 'VDD', 'top', 6, 0), one('gnd', 'GND', 'bottom', 9, 6)] },
  'serial-monitor': { kind: 'box', w: 12, h: 8, pins: [one('rx', 'RX', 'left', 0, 2), one('tx', 'TX', 'left', 0, 6)] },
  buzzer: { kind: 'buzzer', w: 6, h: 4, pins: [one('a', '+', 'left', 0, 2), one('k', '−', 'right', 6, 2)] },
  // (the middle is free for the LEDs, `ledRoom` in lib/ledMatrix.ts)
  ws2812: { kind: 'box', w: 24, h: 6, pins: [one('din', 'DIN', 'left', 0, 3), one('dout', 'DOUT', 'right', 24, 3), one('vdd', 'VDD', 'top', 4, 0), one('gnd', 'GND', 'bottom', 6, 6)] },
};

/** A component from the catalog: inputs on the left, outputs on the right, the supply above and the ground below. */
export function componentShape(desc: ComponentDesc): Shape {
  const known = SYMBOLS[desc.type];
  // (the symbol is used only while it has exactly the terminals of the catalog)
  if (known !== undefined && known.pins.map((p) => p.names[0]).join() === desc.terminals.map((t) => t.name).join()) return known;
  const right = desc.terminals.filter((t) => t.kind === 'out');
  const supply = desc.terminals.filter((t) => t.kind === 'supply');
  const left = desc.terminals.filter((t) => t.kind !== 'out' && t.kind !== 'supply');
  const label = (t: { readonly title: string }): { label: string } => ({ label: t.title });
  const w = Math.max(10, even((longest(left.map(label)) + longest(right.map(label))) * LETTER + 4), even(supply.length * 4));
  const h = Math.max(4, (Math.max(left.length, right.length) + 1) * PITCH);
  const above = supply.filter((t) => t.name !== 'gnd');
  const below = supply.filter((t) => t.name === 'gnd');
  const row = (list: typeof supply, side: 'top' | 'bottom'): PinShape[] => list.map((t, k) => one(t.name, t.title, side, w / 2 + k * 4, side === 'top' ? 0 : h));
  const column = (list: typeof supply, side: 'left' | 'right'): PinShape[] => list.map((t, k) => one(t.name, t.title, side, side === 'left' ? 0 : w, (k + 1) * PITCH));
  const pins = [...column(left, 'left'), ...column(right, 'right'), ...row(above, 'top'), ...row(below, 'bottom')];
  return { kind: desc.group === 'sources' || desc.group === 'inputs' ? 'source' : 'box', w, h, pins };
}

const TURN: Readonly<Record<Side, Side>> = { left: 'top', top: 'right', right: 'bottom', bottom: 'left' };

/** The shape turned clockwise; the top left corner of the turned box stays at (0, 0). */
export function turned(shape: Shape, rotate: LayoutRotation): Shape {
  let s = shape;
  for (let k = 0; k < rotate / 90; k++) {
    const { w, h } = s;
    s = { ...s, w: h, h: w, pins: s.pins.map((p) => ({ ...p, x: h - p.y, y: p.x, side: TURN[p.side] })) };
  }
  return s;
}

export const OUTWARD: Readonly<Record<Side, Point>> = { left: { x: -1, y: 0 }, right: { x: 1, y: 0 }, top: { x: 0, y: -1 }, bottom: { x: 0, y: 1 } };

/** An end of a wire: a place and, at a pin, the side the wire leaves to and the box it should not cross. */
export interface WireEnd extends Point {
  readonly side?: Side | undefined;
  readonly box?: Box | undefined;
}

/** Out of a pin a wire runs straight at least this far. */
const STUB = 2;

/** Drop repeated points and points in the middle of a straight run. */
export function simplify(points: readonly Point[]): Point[] {
  const out: Point[] = [];
  for (const p of points) {
    const a = out[out.length - 1];
    if (a !== undefined && a.x === p.x && a.y === p.y) continue;
    const b = out[out.length - 2];
    if (a !== undefined && b !== undefined && ((a.x === b.x && p.x === a.x && Math.sign(a.y - b.y) === Math.sign(p.y - a.y)) || (a.y === b.y && p.y === a.y && Math.sign(a.x - b.x) === Math.sign(p.x - a.x)))) out.pop();
    out.push(p);
  }
  return out;
}

/** What a wire should keep away from. */
export interface Surroundings {
  readonly boxes: readonly Box[];
  /** Lines of the wires of other nets: a wire must not look joined with them. */
  readonly lines: ReadonlyArray<readonly Point[]>;
}

/** Does the line from `a` to `b` run through the box or along its edge? (A pin on the edge is only touched.) */
function through(a: Point, b: Point, box: Box): boolean {
  const x = Math.min(Math.max(a.x, b.x), box.x + box.w) - Math.max(Math.min(a.x, b.x), box.x);
  const y = Math.min(Math.max(a.y, b.y), box.y + box.h) - Math.max(Math.min(a.y, b.y), box.y);
  return x >= 0 && y >= 0 && x + y > 0;
}

const on = (p: Point, a: Point, b: Point): boolean => (a.x === b.x ? p.x === a.x && p.y >= Math.min(a.y, b.y) && p.y <= Math.max(a.y, b.y) : p.y === a.y && p.x >= Math.min(a.x, b.x) && p.x <= Math.max(a.x, b.x));

/** The better the smaller: length, bends, running back over itself, through symbols, and over or into the wires of other nets. */
function cost(path: readonly Point[], own: readonly Box[], around: Surroundings, limit: number): number {
  let sum = 0;
  for (let k = 1; k < path.length; k++) {
    const [a, b] = [path[k - 1]!, path[k]!];
    sum += Math.abs(a.x - b.x) + Math.abs(a.y - b.y) + 1;
    const c = path[k - 2];
    if (c !== undefined && ((c.x === a.x && a.x === b.x) || (c.y === a.y && a.y === b.y))) sum += 200; // it turns back
  }
  // the surroundings only for a way that can still win: this runs for every wire while a part is dragged
  for (let k = 1; k < path.length && sum < limit; k++) {
    const [a, b] = [path[k - 1]!, path[k]!];
    for (const box of own) if (through(a, b, box)) sum += 200;
    for (const box of around.boxes) if (through(a, b, box)) sum += 60;
    const [x1, x2, y1, y2] = [Math.min(a.x, b.x), Math.max(a.x, b.x), Math.min(a.y, b.y), Math.max(a.y, b.y)];
    for (const line of around.lines) {
      if (sum >= limit) break;
      for (let i = 1; i < line.length; i++) {
        const c1 = line[i - 1]!;
        const c2 = line[i]!;
        if (Math.max(c1.x, c2.x) < x1 || Math.min(c1.x, c2.x) > x2 || Math.max(c1.y, c2.y) < y1 || Math.min(c1.y, c2.y) > y2) continue;
        // they meet: an end or a bend of one on the other looks like a joint, two lines that only cross do not
        sum += on(a, c1, c2) || on(b, c1, c2) || on(c1, a, b) || on(c2, a, b) ? 100 : 3;
      }
    }
  }
  return sum;
}

const NOTHING: Surroundings = { boxes: [], lines: [] };
/** How far a simple way may be moved to get out of the way of others. */
const SHIFTS = [0, 1, -1, 2, -2, 3, -3, 4, -4, 6, -6, 8, -8];

/**
 * The line of a wire: right angles only, through its bends in order. Between two places that are not on one line it takes the best of simple ways
 * (at most round one symbol); it does not search for a way through the whole board, the user adds a bend for that.
 */
export function wirePath(from: WireEnd, bends: readonly Point[], to: WireEnd, around: Surroundings = NOTHING): Point[] {
  const out = (e: WireEnd, far: number): Point => (e.side === undefined ? { x: e.x, y: e.y } : { x: e.x + OUTWARD[e.side].x * far, y: e.y + OUTWARD[e.side].y * far });
  const own = [from.box, to.box].filter((b): b is Box => b !== undefined);
  let best: Point[] = [];
  let least = Infinity;
  const offer = (points: readonly Point[]): void => {
    const path = simplify(points);
    const c = cost(path, own, around, least);
    if (c < least) [best, least] = [path, c];
  };
  const start = { x: from.x, y: from.y };
  const end = { x: to.x, y: to.y };
  if (bends.length > 0) {
    let path: Point[] = [start];
    for (const next of [...bends, end]) {
      const a = path[path.length - 1]!;
      least = Infinity;
      const before = path;
      if (a.x === next.x || a.y === next.y) offer([...before, next]);
      else for (const corner of [{ x: next.x, y: a.y }, { x: a.x, y: next.y }]) offer([...before, corner, next]);
      path = best;
    }
    return path;
  }
  // straight on
  if (start.x === end.x || start.y === end.y) offer([start, end]);
  else for (const corner of [{ x: end.x, y: start.y }, { x: start.x, y: end.y }]) offer([start, corner, end]);
  // out of the pins, and across in the middle or beside it
  const [a, b] = [out(from, STUB), out(to, STUB)];
  const mx = Math.round((a.x + b.x) / 2);
  const my = Math.round((a.y + b.y) / 2);
  for (const corner of [{ x: b.x, y: a.y }, { x: a.x, y: b.y }]) offer([start, a, corner, b, end]);
  for (const s of SHIFTS) {
    offer([start, a, { x: mx + s, y: a.y }, { x: mx + s, y: b.y }, b, end]);
    offer([start, a, { x: a.x, y: my + s }, { x: b.x, y: my + s }, b, end]);
  }
  // round a symbol at one of the ends, nearer to it or farther
  for (let k = 0; k < 5; k++) {
    for (let m = 0; m < 5; m++) {
      const [p, q] = [out(from, STUB + k), out(to, STUB + m)];
      for (const box of own) {
        for (const y of [box.y - STUB - k - 1, box.y + box.h + STUB + k + 1]) offer([start, p, { x: p.x, y }, { x: q.x, y }, q, end]);
        for (const x of [box.x - STUB - k - 1, box.x + box.w + STUB + k + 1]) offer([start, p, { x, y: p.y }, { x, y: q.y }, q, end]);
      }
    }
  }
  return best;
}

/** The nearest place of the line to `p` on the grid, and the segment it is on. */
export function nearestOn(path: readonly Point[], p: Point): { readonly at: Point; readonly segment: number; readonly distance: number } {
  let best = { at: path[0]!, segment: 0, distance: Infinity };
  for (let k = 1; k < path.length; k++) {
    const [a, b] = [path[k - 1]!, path[k]!];
    const clamp = (v: number, m: number, n: number): number => Math.min(Math.max(v, Math.min(m, n)), Math.max(m, n));
    const on = { x: clamp(p.x, a.x, b.x), y: clamp(p.y, a.y, b.y) };
    const distance = Math.hypot(on.x - p.x, on.y - p.y);
    if (distance < best.distance) best = { at: { x: Math.round(on.x), y: Math.round(on.y) }, segment: k - 1, distance };
  }
  return best;
}

export const overlaps = (a: Box, b: Box, gap = 0): boolean => a.x < b.x + b.w + gap && b.x < a.x + a.w + gap && a.y < b.y + b.h + gap && b.y < a.y + a.h + gap;
