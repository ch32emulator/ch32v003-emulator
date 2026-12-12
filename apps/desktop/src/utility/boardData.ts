// A board given as data (the text of a `board.json` and the firmware images by chip id), without a file system: what `openBoard` carries
// (M17). Used by the utility process, the browser mock and the tests; `loadBoardFile` is the same thing for a file on disk.
import { Board, DEFAULT_PART, parseBoardJson, specToBoardConfig } from '@ch32v003/core';
import type { BoardSpec } from '@ch32v003/core';

export interface LoadedBoard {
  readonly board: Board;
  readonly spec: BoardSpec;
  /** Firmware file name per chip id (for the UI). */
  readonly firmware: ReadonlyMap<string, string>;
  /** TCP ports of the GDB servers given by the file (the others get the default 3333 + index). */
  readonly gdbPorts: ReadonlyMap<string, number>;
}

/** Build the board of `boardText` and load `firmware` into the chips; the application records the run for reverse debugging unless the file says otherwise (§7.4). */
export function loadBoardData(boardText: string, firmware: ReadonlyArray<{ readonly chipId: string; readonly name: string; readonly bytes: ArrayBuffer | Uint8Array }>): LoadedBoard {
  const spec = parseBoardJson(boardText);
  const board = new Board(specToBoardConfig(spec, { reverse: true }));
  const names = new Map<string, string>();
  for (const f of firmware) {
    board.loadElf(f.chipId, f.bytes instanceof Uint8Array ? f.bytes : new Uint8Array(f.bytes));
    names.set(f.chipId, f.name);
  }
  const gdbPorts = new Map<string, number>();
  for (const c of spec.chips) if (c.gdbPort !== undefined) gdbPorts.set(c.id, c.gdbPort);
  return { board, spec, firmware: names, gdbPorts };
}

/**
 * The board a host starts with (the application, the web documentation, the in-page mock): one chip of the default part, no components,
 * profile `dev` with board seed 0 (§6.8). It is a board with data like any other, so its part can be chosen and it can be saved (M23).
 */
export function defaultBoard(): LoadedBoard {
  return loadBoardData(JSON.stringify({ formatVersion: 2, seed: 0, profile: 'dev', chips: [{ id: 'chip0', part: DEFAULT_PART }], components: [], nets: [] }), []);
}
