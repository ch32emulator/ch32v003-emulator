// `--timing-table [chip=]<file|id>` of `emu run` / `emu sweep` (ZADANI.md §5.11.6): another timing table for the chips of a board. The table is read here and put into the board
// data as data, so that the board (and a board.json written for a failed run) is self-contained; `core` never reads a file.
import { readFileSync } from 'node:fs';
import { defaultTimingTable, partOf, validateTimingTable } from '@ch32v003/core';
import type { BoardSpec, TimingTable } from '@ch32v003/core';
import { UsageError } from './args';

export interface TimingTableOption {
  /** The chip it is for, or null: every chip of the board with the core of the table. */
  readonly chipId: string | null;
  readonly table: TimingTable;
  readonly source: string;
}

const IDS = ['ch32v003', 'ch32v00x'];

/** Parse and load the values of the option: `file.json`, `ch32v00x`, `B=file.json`. */
export function loadTimingTables(values: readonly string[]): TimingTableOption[] {
  return values.map((v) => {
    const m = /^([A-Za-z][A-Za-z0-9_-]*)=(.+)$/.exec(v);
    const chipId = m === null ? null : m[1]!;
    const source = m === null ? v : m[2]!;
    let table: TimingTable;
    try {
      table = IDS.includes(source) ? defaultTimingTable(source) : validateTimingTable(JSON.parse(readFileSync(source, 'utf8')));
    } catch (e) {
      throw new UsageError(`--timing-table ${v}: ${e instanceof Error ? e.message : String(e)}`);
    }
    return { chipId, table, source };
  });
}

/** The board with the tables of the options; a table that fits no chip is a mistake. */
export function applyTimingTables(spec: BoardSpec, options: readonly TimingTableOption[]): BoardSpec {
  if (options.length === 0) return spec;
  let chips = [...spec.chips];
  for (const o of options) {
    let used = 0;
    chips = chips.map((c) => {
      if (o.chipId !== null && c.id !== o.chipId) return c;
      const core = partOf(c.part).chip.core.name;
      if (core !== o.table.header.core) {
        if (o.chipId !== null) throw new UsageError(`--timing-table ${o.chipId}=${o.source}: the table is for the core ${o.table.header.core}, chip "${c.id}" (${partOf(c.part).name}) has the core ${core}`);
        return c;
      }
      used++;
      const model = typeof c.timing === 'string' ? c.timing : c.timing?.model;
      return { ...c, timing: { ...(model !== undefined ? { model } : {}), table: o.table } };
    });
    if (used === 0) throw new UsageError(o.chipId !== null ? `--timing-table ${o.chipId}=${o.source}: the board has no chip "${o.chipId}"` : `--timing-table ${o.source}: the board has no chip with the core ${o.table.header.core}`);
  }
  return { ...spec, chips };
}
