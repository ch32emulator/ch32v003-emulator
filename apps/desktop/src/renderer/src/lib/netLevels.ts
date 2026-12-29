// The level of every wire of the drawing while the board stands (faze/F14-schema-a-web.md, M36, U2). While it runs the wires have no level: the picture
// changes thirty times a second at most, a signal is often faster.
import type { PinInfo } from '@ch32v003/core';
import { componentOf, keyOf, ownerOf, wireGroups } from '../../../editor/document';
import type { EditorDoc } from '../../../editor/document';

export type WireLevel = 'high' | 'low' | 'floating' | 'short';

/** Per index of the wire; a wire that is not there has no level the window could know (no chip is on it), or an analog one. */
export function wireLevels(doc: EditorDoc, chips: ReadonlyArray<{ readonly chipId: string; readonly pins: readonly PinInfo[] }>): ReadonlyMap<number, WireLevel> {
  const pins = new Map<string, PinInfo>();
  for (const c of chips) {
    for (const p of c.pins) {
      const key = p.lead === null ? null : keyOf(doc, `${c.chipId}.${p.name}`);
      // of the GPIO that share a pin of the package the one that says more
      if (key !== null && !(pins.get(key)?.short === true)) pins.set(key, p);
    }
  }
  const out = new Map<number, WireLevel>();
  for (const g of wireGroups(doc)) {
    const types = g.keys.map((k) => componentOf(doc, ownerOf(k))?.type);
    const known = g.keys.flatMap((k) => pins.get(k) ?? []);
    const level = ((): WireLevel | null => {
      if (known.some((p) => p.short)) return 'short';
      if (types.includes('analog') || known.some((p) => p.mode === 'analog')) return null;
      const p = known[0];
      if (p !== undefined) return p.floating ? 'floating' : p.level === 1 ? 'high' : 'low';
      return types.includes('gnd') ? 'low' : types.includes('vdd') ? 'high' : null;
    })();
    if (level !== null) for (const w of g.wires) out.set(w, level);
  }
  return out;
}
