// A board given as data (the text of a `board.json` and the firmware images by chip id), without a file system: what `openBoard` carries
// (M17). Used by the utility process, the browser mock and the tests; `loadBoardFile` is the same thing for a file on disk.
import { BOARD_FORMAT_VERSION, Board, DEFAULT_PART, parseBoardJson, specToBoardConfig } from '@ch32v003/core';
import type { BoardPayload, BoardSpec } from '@ch32v003/core';

/** A file of this computer the firmware of a chip came from: `bytes` is what was read from it, null when it could not be read. */
export interface FirmwareFile {
  readonly path: string;
  readonly bytes: Uint8Array | null;
}

/** A board to be written as a `board.json`: each chip with firmware either has a file to refer to, or an image to be written beside the board file. */
export interface BoardToSave {
  /** The description of the board, without the firmware of the chips. */
  readonly spec: BoardSpec;
  readonly firmware: ReadonlyArray<{ readonly chipId: string } & ({ readonly file: string } | { readonly name: string; readonly bytes: Uint8Array })>;
}

export interface LoadedBoard {
  readonly board: Board;
  readonly spec: BoardSpec;
  /** Firmware file name per chip id (for the UI). */
  readonly firmware: ReadonlyMap<string, string>;
  /** TCP ports of the GDB servers given by the file (the others get the default 3333 + index). */
  readonly gdbPorts: ReadonlyMap<string, number>;
  /** The files the firmware came from, per chip id (none for a board given as data). */
  readonly files?: ReadonlyMap<string, FirmwareFile>;
  /** The board file (a board opened from a file, or saved to one since). */
  readonly file?: string;
  /** The board differs from the file (another part was chosen, the editor applied a change). */
  readonly unsaved?: boolean;
  /** The description of a board of a session file, for its drawing only; `spec` is empty there. */
  readonly drawing?: BoardSpec;
  /** The text of the session file the board comes from; it has no data to build it from otherwise. */
  readonly session?: string;
  /** What could not be done when the board was opened (a firmware file that is missing); the board is open nevertheless. */
  readonly problems?: readonly string[];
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

/** The board of the editor (M29): `loadBoardData` with the files the programs came from, so that a later save refers to them again. */
export function loadBoardPayload(p: BoardPayload): LoadedBoard {
  const loaded = loadBoardData(p.text, p.programs.flatMap((x) => (x.bytes === null ? [] : [{ chipId: x.chipId, name: x.name, bytes: x.bytes }])));
  const files = new Map(p.programs.flatMap((x) => (x.path === null ? [] : [[x.chipId, { path: x.path, bytes: x.bytes }] as const])));
  return { ...loaded, files, unsaved: p.unsaved, ...(p.file !== null ? { file: p.file } : {}) };
}

/** What to write for the board of the editor; a program with a file is referred to, the others are written beside the board file. */
export function payloadToSave(p: BoardPayload): BoardToSave {
  return {
    spec: parseBoardJson(p.text),
    firmware: p.programs.flatMap((x): BoardToSave['firmware'][number][] => (x.path !== null ? [{ chipId: x.chipId, file: x.path }] : x.bytes !== null ? [{ chipId: x.chipId, name: x.name, bytes: x.bytes }] : [])),
  };
}

/**
 * The board a host starts with (the application, the web documentation, the in-page mock): one chip of the default part, no components,
 * profile `dev` with board seed 0 (§6.8). It is a board with data like any other, so its part can be chosen and it can be saved (M23).
 */
export function defaultBoard(): LoadedBoard {
  return loadBoardData(JSON.stringify({ formatVersion: BOARD_FORMAT_VERSION, seed: 0, profile: 'dev', chips: [{ id: 'chip0', part: DEFAULT_PART }], components: [], nets: [] }), []);
}
