// How the board editor draws the document: sizes in pixels and the texts beside a part.
import { componentDesc } from '@ch32v003/core';
import type { ChipSpec, ComponentSpec } from '@ch32v003/core';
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
