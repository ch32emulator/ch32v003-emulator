// What is under the pointer in the board editor, from the geometry of the document (the picture is not asked, so the same rule holds in a test).
import { viewOf, wireGroups } from './document';
import type { EditorDoc } from './document';
import { nearestOn } from './geometry';
import type { Box, Point } from './geometry';

export type Hit = { readonly kind: 'pin'; readonly key: string } | { readonly kind: 'wire'; readonly index: number; readonly at: Point } | { readonly kind: 'part'; readonly id: string };

/** `reach`: how far from a pin or a wire still counts (steps of the grid); `wiring`: while a wire is drawn, a wire is a better target than a part. */
export function hitAt(doc: EditorDoc, p: Point, reach: number, wiring: boolean): Hit | null {
  const view = viewOf(doc);
  let pin: { key: string; distance: number } | null = null;
  for (const item of view.items.values()) {
    for (const q of item.pins) {
      const distance = Math.hypot(q.x - p.x, q.y - p.y);
      if (distance <= reach && (pin === null || distance < pin.distance)) pin = { key: q.key, distance };
    }
  }
  if (pin !== null) return { kind: 'pin', key: pin.key };
  let wire: { index: number; at: Point; distance: number } | null = null;
  view.paths.forEach((path, index) => {
    if (path.length < 2) return;
    const near = nearestOn(path, p);
    if (near.distance <= reach && (wire === null || near.distance < wire.distance)) wire = { index, at: near.at, distance: near.distance };
  });
  // the part drawn last lies on top
  const part = [...view.items.values()].reverse().find(({ box }) => p.x >= box.x && p.x <= box.x + box.w && p.y >= box.y && p.y <= box.y + box.h);
  const w = wire as { index: number; at: Point } | null;
  if (w !== null && (wiring || part === undefined)) return { kind: 'wire', index: w.index, at: w.at };
  return part === undefined ? null : { kind: 'part', id: part.id };
}

/** Everything joined with a pin or a wire. */
export function groupAt(doc: EditorDoc, hit: Hit | null): { readonly keys: ReadonlySet<string>; readonly wires: ReadonlySet<number> } {
  if (hit === null || hit.kind === 'part') return { keys: new Set(), wires: new Set() };
  const g = wireGroups(doc).find((x) => (hit.kind === 'pin' ? x.keys.includes(hit.key) : x.wires.includes(hit.index)));
  return { keys: new Set(g?.keys ?? (hit.kind === 'pin' ? [hit.key] : [])), wires: new Set(g?.wires ?? []) };
}

/** The part of the plane the drawing takes, or null for an empty one. */
export function extent(doc: EditorDoc): Box | null {
  const view = viewOf(doc);
  const points = [...[...view.items.values()].flatMap(({ box: b }) => [{ x: b.x, y: b.y }, { x: b.x + b.w, y: b.y + b.h }]), ...view.paths.flat()];
  if (points.length === 0) return null;
  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  const [x, y] = [Math.min(...xs), Math.min(...ys)];
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
}
