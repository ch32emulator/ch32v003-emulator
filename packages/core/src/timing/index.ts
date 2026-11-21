import { validateTimingTable } from './table';
import type { TimingTable } from './table';
import raw from './tables/ch32v003.timing.json';

export * from './model';
export * from './params';
export * from './table';

/** The default table shipped with the emulator, validated at load time. */
export function defaultTimingTable(): TimingTable {
  return validateTimingTable(raw);
}
