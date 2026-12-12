import { validateTimingTable } from './table';
import type { TimingTable } from './table';
import { partOf } from '../chips';
import raw from './tables/ch32v003.timing.json';
import rawV00x from './tables/ch32v00x.timing.json';

export * from './model';
export * from './params';
export * from './table';

/** The tables shipped with the emulator by the name the chip descriptions use (ZADANI.md §5.11.6). */
const TABLES: Readonly<Record<string, unknown>> = { ch32v003: raw, ch32v00x: rawV00x };

/** The ids of the shipped tables: what `timing.table` of a board may name instead of a file. */
export const TIMING_TABLE_IDS: readonly string[] = Object.keys(TABLES);

/** A shipped table, validated. */
export function defaultTimingTable(name: string = partOf().chip.timingTable): TimingTable {
  const t = TABLES[name];
  if (t === undefined) throw new Error(`unknown timing table "${name}" (known: ${Object.keys(TABLES).join(', ')})`);
  return validateTimingTable(t);
}
