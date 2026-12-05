// Reads a board file (`board.json`) and the firmware images it names, relative to the file (ZADANI.md §6.1, §3.1 bod 1:
// paths only through node:path). The result is data for `Board` plus the loaded images.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { Board, parseBoardJson, specToBoardConfig } from '@ch32v003/core';
import type { BoardSpec } from '@ch32v003/core';

export interface LoadedBoard {
  readonly board: Board;
  readonly spec: BoardSpec;
  /** Firmware file name per chip id (for the UI). */
  readonly firmware: ReadonlyMap<string, string>;
  /** TCP ports of the GDB servers given by the file (the others get the default 3333 + index). */
  readonly gdbPorts: ReadonlyMap<string, number>;
}

export function loadBoardFile(file: string): LoadedBoard {
  const spec = parseBoardJson(readFileSync(file, 'utf8'));
  // the application records the run for reverse debugging and the session file (§7.4) unless the file says otherwise
  const board = new Board(specToBoardConfig(spec, { reverse: true }));
  const firmware = new Map<string, string>();
  const dir = path.dirname(path.resolve(file));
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
