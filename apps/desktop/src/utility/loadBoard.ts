// Reads a board file (`board.json`) and the firmware images it names, relative to the file (ZADANI.md §6.1, §3.1 bod 1:
// paths only through node:path). The result is data for `Board` plus the loaded images.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { Board, parseBoardJson, resolveTimingTables, specToBoardConfig } from '@ch32v003/core';
import type { FirmwareFile, LoadedBoard } from './boardData';

export type { LoadedBoard } from './boardData';

/** `program`: the firmware of the first chip in place of the one the file names (Upload of the Arduino IDE, M44). */
export function loadBoardFile(file: string, program?: string): LoadedBoard {
  const dir = path.dirname(path.resolve(file));
  // the tables of `timing.table` files become data of the board: it is self-contained from here on (Save board, session files)
  const spec = resolveTimingTables(parseBoardJson(readFileSync(file, 'utf8')), (table) => readFileSync(path.resolve(dir, table), 'utf8'));
  // the application records the run for reverse debugging and the session file (§7.4) unless the file says otherwise
  const board = new Board(specToBoardConfig(spec, { reverse: true }));
  const firmware = new Map<string, string>();
  const files = new Map<string, FirmwareFile>();
  const problems: string[] = [];
  for (const chip of spec.chips) {
    const named = chip === spec.chips[0] && program !== undefined ? program : chip.firmware;
    if (named === undefined) continue;
    const elf = path.resolve(dir, named);
    let bytes: Uint8Array;
    try {
      bytes = new Uint8Array(readFileSync(elf));
    } catch (e) {
      // the board opens without it: its components and wiring are there, and the firmware can be chosen in the window
      const why = (e as NodeJS.ErrnoException).code === 'ENOENT' ? 'was not found' : `cannot be read (${e instanceof Error ? e.message : String(e)})`;
      // the warning is part of the state of the board (and of a session file): it names the file as the board file does, not by its full path
      board.chip(chip.id).warnings.warnLoad('W-ELF', `firmware "${named}" of the board file ${why} (a path in board.json is relative to the board file): the chip has no firmware, load one with "Open ELF…" in its panel`, chip.id);
      problems.push(`chip ${chip.id}: firmware ${elf} ${why}; the board is open without it`);
      files.set(chip.id, { path: elf, bytes: null });
      continue;
    }
    board.loadElf(chip.id, bytes);
    firmware.set(chip.id, path.basename(elf));
    files.set(chip.id, { path: elf, bytes });
  }
  const gdbPorts = new Map<string, number>();
  for (const c of spec.chips) if (c.gdbPort !== undefined) gdbPorts.set(c.id, c.gdbPort);
  return { board, spec, firmware, gdbPorts, files, problems, file: path.resolve(file) };
}
