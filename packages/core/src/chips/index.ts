// The chips this build knows (ZADANI.md §5.13): the descriptions are data, validated once and never changed.
import { PartDesc, splitDies, validateChip } from './chip';
import type { ChipDesc } from './chip';
import ch32v003 from './ch32v003.chip.json';
import ch32v00x from './ch32v00x.chip.json';

export const CHIPS: readonly ChipDesc[] = [validateChip(ch32v003), ...splitDies(ch32v00x).map((d) => validateChip(d))];

const PARTS: ReadonlyMap<string, PartDesc> = new Map(CHIPS.flatMap((c) => [...c.parts.keys()].map((p) => [p, new PartDesc(p, c)] as const)));

/** The part of a chip whose configuration does not name one (§5.13.2). */
export const DEFAULT_PART = CHIPS[0]!.defaultPart;

export function partNames(): string[] {
  return [...PARTS.keys()];
}

/** Description of a part; an unknown name is an error that lists the known ones. */
export function partOf(name: string = DEFAULT_PART): PartDesc {
  const p = PARTS.get(name);
  if (!p) throw new Error(`unknown part "${name}" (known: ${partNames().join(', ')})`);
  return p;
}

export { ChipDescError, PartDesc, pinName, validateChip } from './chip';
export type { BusBit, ChipDesc, ClockDefaults, Electrical, FlashMemory, MemoryMap, PackageDesc, PackagePin, PeriphDesc, Pin, PortName } from './chip';
