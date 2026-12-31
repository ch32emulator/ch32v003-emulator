// Opening a board in the editor (faze/F12-editor-desky.md, M29): what the file does not draw is placed and wired here, so that every board opens, also
// one written by hand or made by a program. `nets` are right when the drawing says something else.
import { DEFAULT_PART } from '@ch32v003/core';
import type { BoardSpec, ChipSpec, ComponentSpec, LayoutItem, LayoutRotation, LayoutWire } from '@ch32v003/core';
import { keyOf, isJunction, ownerOf, placeItem, shapeOf, viewOf, wireGroups, withNets } from './document';
import type { EditorDoc, PlacedItem, PlacedPin } from './document';
import { OUTWARD, overlaps, turned } from './geometry';
import type { Box, Point, Shape, Side } from './geometry';

/** The box of a part with the room for its texts: the name above (or beside a part that stands upright), the value or the program below. */
export function roomOf(shape: Shape, at: Point): Box {
  const boxed = shape.kind === 'chip' || shape.kind === 'box' || shape.kind === 'source' || shape.kind === 'digits';
  const beside = !boxed && shape.h > shape.w ? 9 : 0;
  // (a chip has the numbers of its pins beside it)
  const sides = shape.kind === 'chip' ? 3 : 0;
  const above = beside > 0 ? 0 : sides > 0 && shape.pins.some((p) => p.side === 'top') ? 3 : 1;
  return { x: at.x - sides, y: at.y - above, w: shape.w + 2 * sides + beside, h: shape.h + above + (beside > 0 ? 0 : 2) };
}

/** The free place nearest to `want`; moving up or down is better than aside, for parts in a row (`aside`) the other way round. */
export function freeSpot(shape: Shape, want: Point, boxes: readonly Box[], aside = false): Point {
  const at = { x: Math.round(want.x), y: Math.round(want.y) };
  const free = (x: number, y: number): boolean => !boxes.some((b) => overlaps(roomOf(shape, { x, y }), b, 2));
  let best: { x: number; y: number; cost: number } | null = null;
  for (let r = 0; r <= 200; r++) {
    if (best !== null && best.cost <= r) break;
    for (const [dx, dy] of ring(r)) {
      const cost = aside ? Math.abs(dx) + 2 * Math.abs(dy) : Math.abs(dy) + 2 * Math.abs(dx);
      if ((best === null || cost < best.cost) && free(at.x + dx, at.y + dy)) best = { x: at.x + dx, y: at.y + dy, cost };
    }
  }
  if (best !== null) return { x: best.x, y: best.y };
  return { x: Math.max(0, ...boxes.map((b) => b.x + b.w)) + 4, y: at.y };
}
/** Offsets with the larger of |dx|, |dy| equal to `r`, below and to the right first. */
export function ring(r: number): Array<readonly [number, number]> {
  if (r === 0) return [[0, 0]];
  const out: Array<readonly [number, number]> = [];
  for (let k = 0; k <= r; k++) for (const s of k === 0 ? [1] : [1, -1]) out.push([s * k, r], [s * k, -r], [r, s * k], [-r, s * k]);
  return out;
}

/** Room between a chip and the components at its pins, and between two chips. */
const GAP = 10;
const CHIP_GAP = 56;
const OPPOSITE: Readonly<Record<Side, Side>> = { left: 'right', right: 'left', top: 'bottom', bottom: 'top' };

/** Places for the chips and components that have none: the chips in rows, every component beside a pin it is wired to. */
export function autoPlace(doc: EditorDoc): EditorDoc {
  const items: Record<string, LayoutItem> = { ...doc.items };
  const placed = new Map<string, PlacedItem>();
  const put = (owner: ChipSpec | ComponentSpec, at: LayoutItem): void => {
    items[owner.id] = at;
    placed.set(owner.id, placeItem(owner, at));
  };
  const owners = [...doc.chips, ...doc.components];
  for (const o of owners) if (items[o.id] !== undefined) placed.set(o.id, placeItem(o, items[o.id]!));
  const boxes = (): Box[] => [...placed.values()].map((p) => roomOf(p.shape, p.box));

  const chips = doc.chips.filter((c) => items[c.id] === undefined);
  const columns = Math.ceil(Math.sqrt(chips.length));
  const right = placed.size === 0 ? 0 : Math.max(...boxes().map((b) => b.x + b.w)) + CHIP_GAP;
  let y = 0;
  for (let k = 0; k < chips.length; k += columns) {
    const row = chips.slice(k, k + columns).map((c) => ({ c, s: shapeOf(c) }));
    let x = right;
    for (const { c, s } of row) {
      put(c, { x, y });
      x += s.w + CHIP_GAP;
    }
    y += Math.max(...row.map(({ s }) => s.h)) + 16;
  }

  const keysOf = new Map<string, string[][]>();
  for (const n of doc.nets) {
    const keys = n.pins.map((p) => keyOf(doc, p)).filter((k) => k !== null);
    for (const id of new Set(keys.map(ownerOf))) (keysOf.get(id) ?? keysOf.set(id, []).get(id)!).push(keys);
  }
  const isChip = (id: string): boolean => doc.chips.some((c) => c.id === id);
  /** The pin of the component to place it by and the pin of something placed it is wired to; a chip is better than a component. */
  const anchor = (id: string): { own: string; to: PlacedPin } | null => {
    let found: { own: string; to: PlacedPin } | null = null;
    for (const keys of keysOf.get(id) ?? []) {
      const own = keys.find((k) => ownerOf(k) === id)!;
      for (const k of keys) {
        const to = placed.get(ownerOf(k))?.pins.find((p) => p.key === k);
        if (to === undefined || ownerOf(k) === id) continue;
        if (found === null || (isChip(to.owner) && !isChip(found.to.owner))) found = { own, to };
      }
    }
    return found;
  };
  const symbol = (c: ComponentSpec): boolean => c.type === 'gnd' || c.type === 'vdd';
  /** Its pins are above or below it: such parts stand in a row over the wires, so that their own wires do not run through each other. */
  const hangs = (c: ComponentSpec): boolean => shapeOf(c).pins.every((p) => p.side === 'top' || p.side === 'bottom');
  let rest = doc.components.filter((c) => items[c.id] === undefined);
  while (rest.length > 0) {
    // what is wired to something placed comes first, the symbols of the supply last (they are small and there are many)
    const next = rest.find((c) => !symbol(c) && !hangs(c) && anchor(c.id) !== null) ?? rest.find((c) => !symbol(c) && anchor(c.id) !== null) ?? rest.find((c) => anchor(c.id) !== null) ?? rest[0]!;
    rest = rest.filter((c) => c !== next);
    const a = anchor(next.id);
    const shape = shapeOf(next);
    if (a === null) {
      const all = boxes();
      put(next, freeSpot(shape, { x: Math.min(0, ...all.map((b) => b.x)), y: Math.max(0, ...all.map((b) => b.y + b.h)) + 4 }, all));
      continue;
    }
    const name = a.own.slice(next.id.length + 1);
    const pinOf = (r: LayoutRotation): { s: typeof shape; p: (typeof shape)['pins'][number] } => {
      const s = turned(shape, r);
      return { s, p: s.pins.find((p) => p.names[0] === name)! };
    };
    const out = a.to.shape.side;
    const upright = pinOf(0);
    // a part with its pins at the sides turns towards the pin; the others stay upright
    const turn = upright.p.side === 'top' || upright.p.side === 'bottom' ? 0 : (([0, 90, 180, 270] as const).find((r) => pinOf(r).p.side === OPPOSITE[out]) ?? 0);
    const { s, p } = pinOf(turn);
    const far = hangs(next) ? 4 : GAP;
    // a part with its pin above or below stands under or over the wire, not across it
    const down = p.side === 'top' ? 2 : p.side === 'bottom' ? -2 : 0;
    const want = { x: a.to.x + OUTWARD[out].x * far - p.x, y: a.to.y + OUTWARD[out].y * far - p.y + down };
    put(next, { ...freeSpot(s, want, boxes(), hangs(next) && !symbol(next)), ...(turn !== 0 ? { rotate: turn } : {}) });
  }
  return { ...doc, items };
}

/** Wires for the pins of a net that no wire joins yet, always between the nearest two. */
export function completeWires(doc: EditorDoc): { readonly doc: EditorDoc; readonly added: number } {
  const pins = viewOf(doc).pins;
  const groupOf = new Map<string, number>();
  wireGroups(doc).forEach((g, i) => g.keys.forEach((k) => groupOf.set(k, i)));
  const added: LayoutWire[] = [];
  for (const n of doc.nets) {
    /** Parts of the net that hang together: each a list of its pins. */
    const parts = new Map<string, Array<{ ref: string; pin: PlacedPin }>>();
    const seen = new Set<string>();
    for (const ref of n.pins) {
      const key = keyOf(doc, ref);
      const pin = key === null ? undefined : pins.get(key);
      if (key === null || pin === undefined || seen.has(key)) continue;
      seen.add(key);
      const g = groupOf.get(key);
      const part = g === undefined ? key : `#${g}`;
      parts.set(part, [...(parts.get(part) ?? []), { ref, pin }]);
    }
    const list = [...parts.values()];
    const joined = list.shift() ?? [];
    while (list.length > 0) {
      let best = { from: '', to: '', part: 0, distance: Infinity };
      for (const a of joined) {
        list.forEach((part, k) => {
          for (const b of part) {
            const distance = Math.abs(a.pin.x - b.pin.x) + Math.abs(a.pin.y - b.pin.y);
            if (distance < best.distance) best = { from: a.ref, to: b.ref, part: k, distance };
          }
        });
      }
      added.push({ from: best.from, to: best.to });
      joined.push(...list.splice(best.part, 1)[0]!);
    }
  }
  return added.length === 0 ? { doc, added: 0 } : { doc: { ...doc, wires: [...doc.wires, ...added] }, added: added.length };
}

/** The wires of the file that say the same as `nets`: known ends, and pins of one net only. */
function checkedWires(doc: EditorDoc): EditorDoc {
  const netOf = new Map<string, string>();
  for (const n of doc.nets) for (const p of n.pins) netOf.set(keyOf(doc, p)!, n.id);
  const net = (end: string): string | undefined => netOf.get(keyOf(doc, end)!);
  const known = doc.wires.filter(
    (w) =>
      w.from !== w.to &&
      [w.from, w.to].every((e) => (isJunction(e) ? Object.hasOwn(doc.junctions, e.slice(1)) : keyOf(doc, e) !== null)) &&
      // a wire between pins of two nets is wrong by itself; through junctions the whole tangle is
      (isJunction(w.from) || isJunction(w.to) || net(w.from) === net(w.to)),
  );
  const next = { ...doc, wires: known };
  const wrong = new Set(
    wireGroups(next)
      .filter((g) => g.keys.length === 0 || g.keys.some((k) => !netOf.has(k)) || new Set(g.keys.map((k) => netOf.get(k))).size > 1)
      .flatMap((g) => g.wires),
  );
  const wires = known.filter((_, i) => !wrong.has(i));
  const used = new Set(wires.flatMap((w) => [w.from, w.to]));
  return { ...next, wires, junctions: Object.fromEntries(Object.entries(doc.junctions).filter(([k]) => used.has(`#${k}`))) };
}

export interface OpenedBoard {
  readonly doc: EditorDoc;
  /** How many wires the drawing of the file was missing and how many it had that `nets` do not (0 for a file without a drawing). */
  readonly added: number;
  readonly removed: number;
}

/** The document of a board: with its drawing as far as it agrees with `nets`, the rest placed and wired here. */
export function openBoard(spec: BoardSpec, programs: Readonly<Record<string, string>> = {}): OpenedBoard {
  const { formatVersion: _v, chips, components, nets, layout, ...rest } = spec;
  const ids = new Set([...chips, ...components].map((o) => o.id));
  const items = Object.fromEntries(Object.entries(layout?.items ?? {}).filter(([id]) => ids.has(id)));
  const file: EditorDoc = { rest, chips, components, nets, items, wires: layout?.wires ?? [], junctions: { ...layout?.junctions }, programs };
  const checked = checkedWires(autoPlace(file));
  const { doc, added } = completeWires(checked);
  return { doc: withNets(doc), added: layout === undefined ? 0 : added, removed: file.wires.length - checked.wires.length };
}

/** An empty board: one chip and nothing else (`defaultBoard` of the host, §6.8). */
export function newBoard(part: string = DEFAULT_PART): EditorDoc {
  return openBoard({ formatVersion: 3, seed: 0, profile: 'dev', chips: [{ id: 'chip0', part }], components: [], nets: [] }).doc;
}
