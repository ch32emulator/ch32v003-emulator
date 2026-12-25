// The document of the board editor (faze/F12-editor-desky.md, M29): one immutable value with the whole board and its drawing. Every edit
// (`edits.ts`) makes a new one, so a step back is the document before it (`history.ts`). The nets always follow from the wires: `withNets` is the
// last thing every edit does. No window, no Electron, no Node.js here.
import { DEFAULT_PART, componentDesc, partOf } from '@ch32v003/core';
import type { BoardLayout, BoardSpec, ChipSpec, ComponentSpec, LayoutItem, LayoutWire, NetSpec } from '@ch32v003/core';
import { chipShape, componentShape, turned, wirePath } from './geometry';
import type { Box, PinShape, Point, Shape, WireEnd } from './geometry';

export interface EditorDoc {
  /** Settings of the board the editor does not show (`seed`, `variations`, …) and its name: they are kept. */
  readonly rest: Omit<BoardSpec, 'chips' | 'components' | 'nets' | 'layout' | 'formatVersion'>;
  readonly chips: readonly ChipSpec[];
  readonly components: readonly ComponentSpec[];
  readonly nets: readonly NetSpec[];
  readonly items: Readonly<Record<string, LayoutItem>>;
  readonly wires: readonly LayoutWire[];
  readonly junctions: Readonly<Record<string, Point>>;
  /** The program of a chip: a name of an image that the window keeps (`stores/editor.ts`). */
  readonly programs: Readonly<Record<string, string>>;
}

export interface PlacedPin extends Point {
  /** `owner.name` with the first name of the pin: the same for every GPIO of a shared pin. */
  readonly key: string;
  readonly owner: string;
  readonly shape: PinShape;
}
export interface PlacedItem {
  readonly id: string;
  readonly shape: Shape;
  readonly box: Box;
  readonly pins: readonly PlacedPin[];
}
export interface DocView {
  readonly items: ReadonlyMap<string, PlacedItem>;
  readonly pins: ReadonlyMap<string, PlacedPin>;
  /** The line of every wire. */
  readonly paths: ReadonlyArray<readonly Point[]>;
}

export const isJunction = (end: string): boolean => end.startsWith('#');
export const ownerOf = (ref: string): string => ref.slice(0, ref.indexOf('.'));
const nameOf = (ref: string): string => ref.slice(ref.indexOf('.') + 1);
export const chipOf = (doc: EditorDoc, id: string): ChipSpec | undefined => doc.chips.find((c) => c.id === id);
export const componentOf = (doc: EditorDoc, id: string): ComponentSpec | undefined => doc.components.find((c) => c.id === id);

/** The shape of a chip or a component as it is drawn when it is not turned. */
export function shapeOf(owner: ChipSpec | ComponentSpec): Shape {
  if (!('type' in owner)) return chipShape(partOf((owner as ChipSpec).part ?? DEFAULT_PART));
  const desc = componentDesc((owner as ComponentSpec).type);
  if (desc === undefined) throw new Error(`component "${owner.id}": unknown type "${(owner as ComponentSpec).type}"`);
  return componentShape(desc);
}

export function placeItem(owner: ChipSpec | ComponentSpec, at: LayoutItem): PlacedItem {
  const shape = turned(shapeOf(owner), at.rotate ?? 0);
  return {
    id: owner.id,
    shape,
    box: { x: at.x, y: at.y, w: shape.w, h: shape.h },
    pins: shape.pins.map((p) => ({ key: `${owner.id}.${p.names[0]!}`, owner: owner.id, shape: p, x: at.x + p.x, y: at.y + p.y })),
  };
}

const views = new WeakMap<EditorDoc, DocView>();

/** Where everything is; computed once for a document. */
export function viewOf(doc: EditorDoc): DocView {
  let v = views.get(doc);
  if (v !== undefined) return v;
  const items = new Map<string, PlacedItem>();
  const pins = new Map<string, PlacedPin>();
  for (const owner of [...doc.chips, ...doc.components]) {
    const at = doc.items[owner.id];
    if (at === undefined) continue;
    const item = placeItem(owner, at);
    items.set(owner.id, item);
    for (const p of item.pins) if (p.shape.twin !== true) pins.set(p.key, p);
  }
  const end = (ref: string): WireEnd | undefined => {
    if (isJunction(ref)) return doc.junctions[ref.slice(1)];
    const p = pins.get(keyOf(doc, ref) ?? '');
    return p === undefined ? undefined : { x: p.x, y: p.y, side: p.shape.side, box: items.get(p.owner)!.box };
  };
  // the wires with bends first, they are where the user wants them; the others keep out of the way of the wires of other nets
  const paths: Point[][] = doc.wires.map(() => []);
  const boxes = [...items.values()].map((i) => i.box);
  const net = new Map(wireGroups(doc).flatMap((g, k) => g.wires.map((w) => [w, k] as const)));
  const bent = (k: number): boolean => (doc.wires[k]!.points ?? []).length > 0;
  const order = doc.wires.map((_, k) => k);
  for (const k of [...order.filter(bent), ...order.filter((i) => !bent(i))]) {
    const w = doc.wires[k]!;
    const [a, b] = [end(w.from), end(w.to)];
    if (a === undefined || b === undefined) continue;
    paths[k] = wirePath(a, (w.points ?? []).map(([x, y]) => ({ x, y })), b, { boxes, lines: paths.filter((p, i) => p.length > 0 && net.get(i) !== net.get(k)) });
  }
  v = { items, pins, paths };
  views.set(doc, v);
  return v;
}

/** The pin a name in `nets` or an end of a wire means (`PlacedPin.key`), or null: there is no such pin (any more). */
export function keyOf(doc: Pick<EditorDoc, 'chips' | 'components'>, ref: string): string | null {
  const id = ownerOf(ref);
  const name = nameOf(ref);
  const chip = doc.chips.find((c) => c.id === id);
  if (chip !== undefined) {
    const lead = partOf(chip.part ?? DEFAULT_PART).package.pins.find((p) => p.supply === name || p.gpio.includes(name));
    return lead === undefined ? null : `${id}.${lead.supply ?? lead.gpio[0]!}`;
  }
  const type = doc.components.find((c) => c.id === id)?.type;
  return type !== undefined && componentDesc(type)?.terminals.some((t) => t.name === name) === true ? ref : null;
}

/** What wires join together. */
export interface WireGroup {
  readonly keys: readonly string[];
  /** The pins as the wires name them. */
  readonly refs: readonly string[];
  readonly wires: readonly number[];
}

export function wireGroups(doc: EditorDoc): WireGroup[] {
  const parent = new Map<string, string>();
  const root = (k: string): string => {
    while (parent.get(k) !== undefined && parent.get(k) !== k) k = parent.get(k)!;
    return k;
  };
  const node = (end: string): string => (isJunction(end) ? end : (keyOf(doc, end) ?? end));
  for (const w of doc.wires) {
    const [a, b] = [root(node(w.from)), root(node(w.to))];
    if (a !== b) parent.set(b, a);
  }
  const groups = new Map<string, { keys: Set<string>; refs: string[]; wires: number[] }>();
  doc.wires.forEach((w, i) => {
    const r = root(node(w.from));
    let g = groups.get(r);
    if (g === undefined) groups.set(r, (g = { keys: new Set(), refs: [], wires: [] }));
    g.wires.push(i);
    for (const e of [w.from, w.to]) {
      if (isJunction(e)) continue;
      g.keys.add(node(e));
      if (!g.refs.includes(e)) g.refs.push(e);
    }
  });
  return [...groups.values()].map((g) => ({ keys: [...g.keys], refs: g.refs, wires: g.wires }));
}

/** A name the editor gave to a net; every other name comes from the user and is not lost when nets are joined or divided. */
export const isAutoName = (id: string): boolean => /^N\d+$/.test(id);

export function freeName(prefix: string, first: number, taken: (name: string) => boolean): string {
  for (let k = first; ; k++) if (!taken(`${prefix}${k}`)) return `${prefix}${k}`;
}

/**
 * The nets that follow from the wires. A net keeps its name, place and order of pins while its wires stay; of nets joined together the name given by
 * the user wins (of two such names the one that is first), a divided net leaves its name to the part with most of its pins. A net with a single
 * pin has no wire: it is a name of the pin (the logic analyzer shows it) and stays.
 */
export function withNets(doc: EditorDoc): EditorDoc {
  const groups = wireGroups(doc);
  const groupOf = new Map<string, number>();
  groups.forEach((g, i) => g.keys.forEach((k) => groupOf.set(k, i)));
  const before = doc.nets.map((n) => ({ id: n.id, pins: n.pins.flatMap((ref) => (keyOf(doc, ref) === null ? [] : [{ ref, key: keyOf(doc, ref)! }])) }));
  const claims: number[][] = groups.map(() => []);
  const out: Array<{ order: number; id: string | null; pins: string[] }> = [];
  before.forEach((n, i) => {
    const count = new Map<number, number>();
    for (const p of n.pins) {
      const g = groupOf.get(p.key);
      if (g !== undefined) count.set(g, (count.get(g) ?? 0) + 1);
    }
    let best = -1;
    for (const [g, c] of count) if (best < 0 || c > count.get(best)!) best = g;
    if (best >= 0) return void claims[best]!.push(i);
    if (n.pins.length === 0) return;
    // no wire is left: the name stays with a pin of a chip when the user gave it (or when it always was the name of one pin)
    const single = n.pins.every((p) => p.key === n.pins[0]!.key);
    const at = single && n.pins.length === doc.nets[i]!.pins.length ? n.pins[0]! : isAutoName(n.id) ? undefined : n.pins.find((p) => doc.chips.some((c) => c.id === ownerOf(p.key)));
    if (at !== undefined) out.push({ order: i, id: n.id, pins: n.pins.filter((p) => p.key === at.key).map((p) => p.ref) });
  });
  groups.forEach((g, i) => {
    if (g.keys.length === 0) return;
    const pick = claims[i]!.find((k) => !isAutoName(before[k]!.id)) ?? claims[i]![0];
    const own = (k: number): string[] => before[k]!.pins.filter((p) => groupOf.get(p.key) === i).map((p) => p.ref);
    const pins = [...(pick === undefined ? [] : own(pick)), ...before.flatMap((_, k) => (k === pick ? [] : own(k)))];
    const have = new Set(pins.map((r) => keyOf(doc, r)));
    for (const ref of g.refs) {
      const key = keyOf(doc, ref);
      if (have.has(key)) continue;
      have.add(key);
      pins.push(ref);
    }
    out.push({ order: pick ?? Infinity, id: pick === undefined ? null : before[pick]!.id, pins });
  });
  out.sort((a, b) => (a.order === b.order ? 0 : a.order - b.order));
  const taken = new Set(out.map((n) => n.id));
  const nets = out.map((n): NetSpec => {
    const id = n.id ?? freeName('N', 1, (x) => taken.has(x));
    taken.add(id);
    return { id, pins: n.pins };
  });
  const wired = new Set(nets.flatMap((n) => n.pins));
  // a terminal that is wired is there and nowhere else ("to" of an LED or a button says where an unwired one is)
  const components = doc.components.map((c) => {
    const gone = (componentDesc(c.type)?.params ?? []).filter((p) => p.unlessWired !== undefined && c[p.name] !== undefined && wired.has(`${c.id}.${p.unlessWired}`));
    if (gone.length === 0) return c;
    return Object.fromEntries(Object.entries(c).filter(([k]) => !gone.some((p) => p.name === k))) as unknown as ComponentSpec;
  });
  return { ...doc, nets, components: components.some((c, i) => c !== doc.components[i]) ? components : doc.components };
}

/** Names given by the user that are not in the new document although their pins still are: two nets have become one. */
export function lostNames(before: EditorDoc, after: EditorDoc): Array<{ readonly lost: string; readonly now: string }> {
  return before.nets.flatMap((n) => {
    if (isAutoName(n.id) || after.nets.some((m) => m.id === n.id)) return [];
    const now = after.nets.find((m) => m.pins.some((p) => n.pins.includes(p)));
    return now === undefined ? [] : [{ lost: n.id, now: now.id }];
  });
}

export const netAt = (doc: EditorDoc, key: string): NetSpec | undefined => doc.nets.find((n) => n.pins.some((p) => keyOf(doc, p) === key));

/** The board as it is saved; the programs of the chips go beside it. */
export function toSpec(doc: EditorDoc): BoardSpec {
  const layout: BoardLayout = {
    items: doc.items,
    wires: doc.wires.map(({ from, to, points }) => ({ from, to, ...(points !== undefined && points.length > 0 ? { points } : {}) })),
    ...(Object.keys(doc.junctions).length > 0 ? { junctions: doc.junctions } : {}),
  };
  return { formatVersion: 3, ...doc.rest, chips: doc.chips, components: doc.components, nets: doc.nets, layout };
}
export const toText = (doc: EditorDoc): string => JSON.stringify(toSpec(doc), null, 2);

/** Where a net is on the drawing: its wires, or its pin when it has none. */
export function joinsOf(doc: EditorDoc, net: NetSpec): { readonly wires: readonly number[]; readonly pin: string | null } {
  const key = keyOf(doc, net.pins[0]!);
  return { wires: wireGroups(doc).find((g) => key !== null && g.keys.includes(key))?.wires ?? [], pin: key };
}
