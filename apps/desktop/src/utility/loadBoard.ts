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
}

export function loadBoardFile(file: string): LoadedBoard {
  const spec = parseBoardJson(readFileSync(file, 'utf8'));
  const board = new Board(specToBoardConfig(spec));
  const firmware = new Map<string, string>();
  const dir = path.dirname(path.resolve(file));
  for (const chip of spec.chips) {
    if (chip.firmware === undefined) continue;
    const elf = path.resolve(dir, chip.firmware);
    board.loadElf(chip.id, new Uint8Array(readFileSync(elf)));
    firmware.set(chip.id, path.basename(elf));
  }
  return { board, spec, firmware };
}
