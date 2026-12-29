// How a board is drawn (the editor, the Board panel, the pictures of the documentation): sizes in pixels, the texts beside a part, the names of the nets.
import { DEFAULT_PART, componentDesc } from '@ch32v003/core';
import type { ChipSpec, ComponentSpec, LayoutRotation } from '@ch32v003/core';
import { isAutoName, joinsOf, viewOf } from '../../../editor/document';
import type { EditorDoc, PlacedItem } from '../../../editor/document';
import { OUTWARD } from '../../../editor/geometry';
import type { Point } from '../../../editor/geometry';
import { showParam } from '../../../editor/values';
import { ohmsText } from './strings';

/** Pixels of one step of the grid at the zoom 1. */
export const STEP = 8;

export const linePath = (points: readonly Point[]): string => points.map((p, k) => `${k === 0 ? 'M' : 'L'}${p.x * STEP} ${p.y * STEP}`).join('');

/** What stands beside a component: its value with the unit (a resistance, a voltage, an address). */
export function valueLines(c: ComponentSpec): string[] {
  for (const p of componentDesc(c.type)?.params ?? []) {
    if (p.kind !== 'number' && p.kind !== 'numberChoice') continue;
    const v = c[p.name] ?? p.default;
    if (typeof v !== 'number') return [];
    if (!('unit' in p) || p.unit === undefined) return 'hex' in p && p.hex === true ? [showParam(p, v)] : [];
    return [p.unit === 'Ω' ? ohmsText(v) : `${v} ${p.unit}`];
  }
  return [];
}

/** Terminals that are not wired but have a place ("to" of an LED or a button). */
export function terminalMarks(c: ComponentSpec): Record<string, string> {
  return Object.fromEntries((componentDesc(c.type)?.params ?? []).flatMap((p) => (p.unlessWired !== undefined && c[p.name] !== undefined ? [[p.unlessWired, String(c[p.name]).toUpperCase()]] : [])));
}

export const colorOf = (c: ComponentSpec): string | undefined => {
  const p = componentDesc(c.type)?.params.find((x) => x.kind === 'color');
  return p === undefined ? undefined : String(c[p.name] ?? (p.kind === 'color' ? p.default : ''));
};

export const isComponent = (o: ChipSpec | ComponentSpec): o is ComponentSpec => 'type' in o;

/** A chip or a component with everything its picture needs. */
export interface DrawnPart {
  readonly item: PlacedItem;
  readonly owner: ChipSpec | ComponentSpec;
  readonly rotate: LayoutRotation;
  /** The name above it (a supply symbol has none). */
  readonly name: string;
  readonly lines: readonly string[];
  readonly color: string | undefined;
  readonly marks: Readonly<Record<string, string>>;
}

/** `programs`: the name of the program of a chip. */
export function drawnParts(doc: EditorDoc, programs: Readonly<Record<string, string | undefined>> = {}): DrawnPart[] {
  const { items } = viewOf(doc);
  return [...doc.chips, ...doc.components].flatMap((owner): DrawnPart[] => {
    const item = items.get(owner.id);
    if (item === undefined) return [];
    const common = { item, owner, rotate: doc.items[owner.id]!.rotate ?? 0, name: item.shape.kind === 'gnd' || item.shape.kind === 'vdd' ? '' : owner.id };
    if (isComponent(owner)) return [{ ...common, lines: valueLines(owner), color: colorOf(owner), marks: terminalMarks(owner) }];
    const program = programs[owner.id];
    return [{ ...common, lines: [owner.part ?? DEFAULT_PART, ...(program !== undefined ? [program] : [])], color: undefined, marks: {} }];
  });
}

export interface NetLabel extends Point {
  readonly id: string;
  readonly anchor: 'start' | 'middle' | 'end';
  /** The net has no wire: the name stands at its pin. */
  readonly alone: boolean;
}

/** Names of nets the user gave: at the longest part of a wire, or at the pin of a net without wires. */
export function netLabels(doc: EditorDoc): NetLabel[] {
  const view = viewOf(doc);
  return doc.nets.flatMap((n): NetLabel[] => {
    if (isAutoName(n.id)) return [];
    const { wires, pin } = joinsOf(doc, n);
    if (wires.length === 0) {
      const p = pin === null ? undefined : view.pins.get(pin);
      if (p === undefined) return [];
      const o = OUTWARD[p.shape.side];
      return [{ id: n.id, x: p.x + o.x * 2.4 + (o.x === 0 ? 0.6 : 0), y: p.y + o.y * 2.4, anchor: o.x < 0 ? 'end' : 'start', alone: true }];
    }
    let best = { x: 0, y: 0, length: -1, flat: true };
    for (const k of wires) {
      const path = view.paths[k]!;
      for (let i = 1; i < path.length; i++) {
        const [a, b] = [path[i - 1]!, path[i]!];
        const flat = a.y === b.y;
        const length = Math.hypot(a.x - b.x, a.y - b.y) * (flat ? 2 : 1); // a name fits better on a horizontal line
        if (length > best.length) best = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, length, flat };
      }
    }
    return [{ id: n.id, x: best.x + (best.flat ? 0 : 0.5), y: best.y - (best.flat ? 0.4 : 0), anchor: best.flat ? 'middle' : 'start', alone: false }];
  });
}
