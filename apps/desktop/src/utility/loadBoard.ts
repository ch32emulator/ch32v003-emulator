// Reads a board file (`board.json`) and the firmware images it names, relative to the file (ZADANI.md §6.1, §3.1 bod 1:
// paths only through node:path). The result is data for `Board` plus the loaded images.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { Board, parseBoardJson, resolveTimingTables, specToBoardConfig } from '@ch32v003/core';
import type { LoadedBoard } from './boardData';

export type { LoadedBoard } from './boardData';

export function loadBoardFile(file: string): LoadedBoard {
  const dir = path.dirname(path.resolve(file));
  // the tables of `timing.table` files become data of the board: it is self-contained from here on (Save board, session files)
  const spec = resolveTimingTables(parseBoardJson(readFileSync(file, 'utf8')), (table) => readFileSync(path.resolve(dir, table), 'utf8'));
  // the application records the run for reverse debugging and the session file (§7.4) unless the file says otherwise
  const board = new Board(specToBoardConfig(spec, { reverse: true }));
  const firmware = new Map<string, string>();
  for (const chip of spec.chips) {
    if (chip.firmware === undefined) continue;
    const elf = path.resolve(dir, chip.firmware);
    board.loadElf(chip.id, new Uint8Array(readFileSync(elf)));
    firmware.set(chip.id, path.basename(elf));
  }
  const gdbPorts = new Map<string, number>();
  for (const c of spec.chips) if (c.gdbPort !== undefined) gdbPorts.set(c.id, c.gdbPort);
  return { board, spec, firmware, gdbPorts };
}
