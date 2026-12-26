// Edits of several parts at once (faze/F12-editor-desky.md, M30): move, turn, delete, align, spread. A group is a list of ids of chips and components
// and of wires (by their index); one part is a group of one. The same rules as in `edits.ts`: a new document, or an `EditError` with a sentence.
import type { LayoutItem, LayoutPoint, LayoutRotation } from '@ch32v003/core';
import { removePart, tidy } from './edits';
import { isJunction, ownerOf, viewOf, withNets } from './document';
import type { EditorDoc } from './document';
import type { Box, Point } from './geometry';

export interface Selection {
  readonly parts: readonly string[];
  readonly wires: readonly number[];
}
export const NOTHING_SELECTED: Selection = { parts: [], wires: [] };

const boxOf = (doc: EditorDoc, id: string): Box | undefined => viewOf(doc).items.get(id)?.box;

/** Everything that goes with the parts: the junctions whose wires lead only to them, and the wires between them. */
function belonging(doc: EditorDoc, ids: ReadonlySet<string>): { readonly junctions: ReadonlySet<string>; readonly wire: (k: number) => boolean } {
  const free = new Set(Object.keys(doc.junctions));
  // a junction with a wire to a part that stays stays too, and so does every junction it is joined with
  for (let again = true; again; ) {
    again = false;
    for (const w of doc.wires) {
      for (const [a, b] of [[w.from, w.to], [w.to, w.from]] as const) {
        if (!isJunction(a) || !free.has(a.slice(1))) continue;
        if (isJunction(b) ? free.has(b.slice(1)) : ids.has(ownerOf(b))) continue;
        free.delete(a.slice(1));
        again = true;
      }
    }
  }
  const goes = (end: string): boolean => (isJunction(end) ? free.has(end.slice(1)) : ids.has(ownerOf(end)));
  return { junctions: free, wire: (k) => goes(doc.wires[k]!.from) && goes(doc.wires[k]!.to) };
}

/** Put the parts somewhere else and take the wires between them along; a wire that leads out keeps its bends and is pulled by its end. */
function transform(doc: EditorDoc, ids: readonly string[], item: (at: LayoutItem, box: Box) => LayoutItem, point: (p: Point) => Point): EditorDoc {
  const set = new Set(ids);
  const own = belonging(doc, set);
  return {
    ...doc,
    items: Object.fromEntries(Object.entries(doc.items).map(([id, at]) => [id, set.has(id) ? item(at, boxOf(doc, id)!) : at])),
    junctions: Object.fromEntries(Object.entries(doc.junctions).map(([k, p]) => [k, own.junctions.has(k) ? point(p) : p])),
    wires: doc.wires.map((w, k) =>
      own.wire(k) && w.points !== undefined
        ? { ...w, points: w.points.map(([x, y]): LayoutPoint => {
            const p = point({ x, y });
            return [p.x, p.y];
          }) }
        : w,
    ),
  };
}

export function moveGroup(doc: EditorDoc, ids: readonly string[], by: Point): EditorDoc {
  if ((by.x === 0 && by.y === 0) || ids.length === 0) return doc;
  return transform(doc, ids, (at) => ({ ...at, x: at.x + by.x, y: at.y + by.y }), (p) => ({ x: p.x + by.x, y: p.y + by.y }));
}

/** The box around the parts. */
export function boxAround(doc: EditorDoc, ids: readonly string[]): Box | null {
  const boxes = ids.map((id) => boxOf(doc, id)).filter((b): b is Box => b !== undefined);
  if (boxes.length === 0) return null;
  const x = Math.min(...boxes.map((b) => b.x));
  const y = Math.min(...boxes.map((b) => b.y));
  return { x, y, w: Math.max(...boxes.map((b) => b.x + b.w)) - x, h: Math.max(...boxes.map((b) => b.y + b.h)) - y };
}

/** A quarter of a turn clockwise about the middle of the group. */
export function rotateGroup(doc: EditorDoc, ids: readonly string[]): EditorDoc {
  const around = boxAround(doc, ids);
  if (around === null) return doc;
  const c = { x: Math.round(around.x + around.w / 2), y: Math.round(around.y + around.h / 2) };
  const turn = (p: Point): Point => ({ x: c.x - (p.y - c.y), y: c.y + (p.x - c.x) });
  return transform(
    doc,
    ids,
    (at, box) => {
      const middle = turn({ x: at.x + box.w / 2, y: at.y + box.h / 2 }); // (sizes are even, so this is on the grid)
      const rotate = (((at.rotate ?? 0) + 90) % 360) as LayoutRotation;
      const { rotate: _old, ...rest } = at;
      return { ...rest, x: middle.x - box.h / 2, y: middle.y - box.w / 2, ...(rotate !== 0 ? { rotate } : {}) };
    },
    turn,
  );
}

export function removeGroup(doc: EditorDoc, s: Selection): EditorDoc {
  const gone = new Set(s.wires);
  let next = gone.size === 0 ? doc : withNets(tidy({ ...doc, wires: doc.wires.filter((_, k) => !gone.has(k)) }));
  for (const id of s.parts) next = removePart(next, id);
  return next;
}

export type AlignTo = 'left' | 'center' | 'right' | 'top' | 'middle' | 'bottom';

/** Put the edges or the middles of the parts on one line. */
export function alignGroup(doc: EditorDoc, ids: readonly string[], to: AlignTo): EditorDoc {
  const all = boxAround(doc, ids);
  if (all === null || ids.length < 2) return doc;
  let next = doc;
  for (const id of ids) {
    const b = boxOf(doc, id);
    if (b === undefined) continue;
    const x = { left: all.x, center: Math.round(all.x + (all.w - b.w) / 2), right: all.x + all.w - b.w, top: b.x, middle: b.x, bottom: b.x }[to];
    const y = { top: all.y, middle: Math.round(all.y + (all.h - b.h) / 2), bottom: all.y + all.h - b.h, left: b.y, center: b.y, right: b.y }[to];
    next = moveGroup(next, [id], { x: x - b.x, y: y - b.y });
  }
  return next;
}

/** The same gaps between the parts; the outer two stay. */
export function spreadGroup(doc: EditorDoc, ids: readonly string[], along: 'x' | 'y'): EditorDoc {
  const size = along === 'x' ? 'w' : 'h';
  const list = ids.flatMap((id) => (boxOf(doc, id) === undefined ? [] : [{ id, box: boxOf(doc, id)! }])).sort((a, b) => a.box[along] + a.box[size] / 2 - (b.box[along] + b.box[size] / 2));
  if (list.length < 3) return doc;
  const first = list[0]!.box;
  const last = list[list.length - 1]!.box;
  const inner = list.slice(1, -1);
  const gap = (last[along] - first[along] - first[size] - inner.reduce((sum, i) => sum + i.box[size], 0)) / (list.length - 1);
  let at = first[along] + first[size] + gap;
  let next = doc;
  for (const { id, box } of inner) {
    const by = Math.round(at) - box[along];
    next = moveGroup(next, [id], along === 'x' ? { x: by, y: 0 } : { x: 0, y: by });
    at += box[size] + gap;
  }
  return next;
}

/** What lies wholly inside the area (R3): parts, and wires with their whole line. */
export function insideArea(doc: EditorDoc, a: Point, b: Point): Selection {
  const [x1, x2, y1, y2] = [Math.min(a.x, b.x), Math.max(a.x, b.x), Math.min(a.y, b.y), Math.max(a.y, b.y)];
  const inside = (p: Point): boolean => p.x >= x1 && p.x <= x2 && p.y >= y1 && p.y <= y2;
  const view = viewOf(doc);
  return {
    parts: [...view.items.values()].filter(({ box }) => inside(box) && inside({ x: box.x + box.w, y: box.y + box.h })).map((i) => i.id),
    wires: view.paths.flatMap((p, k) => (p.length > 0 && p.every(inside) ? [k] : [])),
  };
}

export const everything = (doc: EditorDoc): Selection => ({ parts: [...doc.chips, ...doc.components].map((o) => o.id), wires: doc.wires.map((_, k) => k) });

/** Add what is not selected and take out what is. */
export function toggled(s: Selection, t: Selection): Selection {
  const flip = <T>(a: readonly T[], b: readonly T[]): T[] => [...a.filter((x) => !b.includes(x)), ...b.filter((x) => !a.includes(x))];
  return { parts: flip(s.parts, t.parts), wires: flip(s.wires, t.wires) };
}
