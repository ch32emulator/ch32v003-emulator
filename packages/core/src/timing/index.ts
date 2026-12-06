import { validateTimingTable } from './table';
import type { TimingTable } from './table';
import raw from './tables/ch32v003.timing.json';

export * from './model';
export * from './params';
export * from './table';

/** The tables shipped with the emulator by the name the chip descriptions use (ZADANI.md §5.11.6). */
const TABLES: Readonly<Record<string, unknown>> = { ch32v003: raw };

/** A shipped table, validated. */
export function defaultTimingTable(name = 'ch32v003'): TimingTable {
  const t = TABLES[name];
  if (t === undefined) throw new Error(`unknown timing table "${name}" (known: ${Object.keys(TABLES).join(', ')})`);
  return validateTimingTable(t);
}
