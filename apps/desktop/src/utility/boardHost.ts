// The board of a process (the utility process, the browser mock, a test) and the commands that REPLACE it: opening a board file, a board given
// as data (`openBoard`, examples and lessons, M17) and a session file. Everything else goes to the controller of the current board.
// Node-free; what differs between the hosts (reading a file from disk, starting GDB servers) comes in through the constructor.
import { BOARD_FORMAT_VERSION, Board, parseSession, specToBoardConfig } from '@ch32v003/core';
import type { EmuCommand, EmuEvent } from '@ch32v003/core';
import type { DriverEnv } from './boardDriver';
import { loadBoardData } from './boardData';
import type { BoardToSave, LoadedBoard } from './boardData';
import { BoardController } from './controller';
import type { LayeredSources } from './layeredSources';

/** A session file (the text): the board of the recording, standing at its start, replaying it when it runs (ZADANI.md §7.4). */
export function loadSessionText(text: string): LoadedBoard {
  const session = parseSession(text);
  const board = Board.fromSession(session, { reverse: true });
  return {
    board,
    spec: { formatVersion: BOARD_FORMAT_VERSION, chips: [], components: [], nets: [] },
    firmware: new Map(session.chips.filter((c) => c.firmware.name !== '').map((c) => [c.id, c.firmware.name])),
    gdbPorts: new Map(),
  };
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && a.every((v, i) => v === b[i]);
}

/** The name of a file without its folders (this module has no `node:path`: it also runs in a Web Worker). */
function baseName(file: string): string {
  return file.slice(Math.max(file.lastIndexOf('/'), file.lastIndexOf('\\')) + 1);
}

export interface BoardHostOptions {
  /** Reads a `board.json` and its firmware from disk (`loadBoard`); absent where there is no file system. */
  readonly loadBoardFile?: (path: string) => LoadedBoard;
  /** Writes a `board.json` and the firmware images beside it (`saveBoard` with a path); returns the images written. */
  readonly saveBoardFile?: (path: string, board: BoardToSave) => string[];
  /** A new board has been installed (the utility process restarts the GDB servers here, a test wraps the board in its fake clock). */
  readonly onInstall?: (controller: BoardController, loaded: LoadedBoard) => void;
}

export class BoardHost {
  controller: BoardController;
  /** The board as it was opened: its data (for `setPart` and `saveBoard`). */
  private loaded: LoadedBoard;

  constructor(
    initial: LoadedBoard,
    private readonly env: DriverEnv,
    private readonly broadcast: (event: EmuEvent) => void,
    readonly sources: LayeredSources,
    private readonly options: BoardHostOptions = {},
  ) {
    this.loaded = initial;
    this.controller = new BoardController(initial.board, env, broadcast, sources);
    this.controller.setFirmware(initial.firmware, initial.files);
  }

  /**
   * Another part for a chip (M23): the board is built again from its data with the new part, the firmware images of the chips are loaded again (an image built for another
   * core warns when it is loaded, §5.13.2); the components, nets and the other chips stay. A board of a session file has no data to build from.
   */
  private setPart(chipId: string, part: string): LoadedBoard {
    const cur = this.loaded;
    if (cur.spec.chips.length === 0) throw new Error('the part of a chip cannot be changed on a board of a session file');
    if (!cur.spec.chips.some((c) => c.id === chipId)) throw new Error(`no chip "${chipId}"`);
    const spec = { ...cur.spec, chips: cur.spec.chips.map((c) => (c.id === chipId ? { ...c, part } : c)) };
    const board = new Board(specToBoardConfig(spec, { reverse: true }));
    // what runs on the chips now (the images of the board of the controller), by the names and files the controller knows
    const now = this.controller.firmware();
    for (const c of spec.chips) {
      const image = this.controller.board.firmwareImage(c.id);
      if (image !== null) board.loadFirmware(c.id, image.bytes, image.name);
    }
    return { board, spec, firmware: new Map(now.names), gdbPorts: cur.gdbPorts, files: new Map(now.files) };
  }

  /**
   * What `saveBoard` writes: the description with the parts chosen, and for each chip its firmware, a reference to the file it was read
   * from when the chip still runs that file, else the image itself (an example, a lesson, a file picked in a browser).
   */
  private boardToSave(): BoardToSave {
    const cur = this.loaded;
    if (cur.spec.chips.length === 0) throw new Error('a board of a session file cannot be saved as a board.json');
    const { names, files } = this.controller.firmware();
    const firmware: Array<BoardToSave['firmware'][number]> = [];
    for (const c of cur.spec.chips) {
      const image = this.controller.board.firmwareImage(c.id);
      const file = files.get(c.id);
      if (image === null) {
        if (file) firmware.push({ chipId: c.id, file: file.path }); // a missing file stays named
      } else if (file?.bytes && sameBytes(image.bytes, file.bytes)) firmware.push({ chipId: c.id, file: file.path });
      else firmware.push({ chipId: c.id, name: names.get(c.id) ?? (image.name || `${c.id}.elf`), bytes: image.bytes });
    }
    const chips = cur.spec.chips.map(({ firmware: _old, ...chip }) => chip);
    return { spec: { ...cur.spec, chips }, firmware };
  }

  /** Replace the board by another one: every window gets the new state (the windows ask with `refresh`, or the host does it for them). */
  install(loaded: LoadedBoard): void {
    this.loaded = loaded;
    this.controller.driver.dispose();
    this.controller = new BoardController(loaded.board, this.env, this.broadcast, this.sources);
    this.controller.setFirmware(loaded.firmware, loaded.files);
    this.broadcast({ type: 'boardReplaced', chipIds: loaded.board.chips.map((c) => c.config.chipId!) });
    for (const e of this.controller.snapshotEvents()) this.broadcast(e);
    if (loaded.problems && loaded.problems.length > 0) this.broadcast({ type: 'error', message: loaded.problems.join(' · ') });
    this.options.onInstall?.(this.controller, loaded);
  }

  /** Handle a command of a window; the commands that replace the board are done here. */
  handle(command: EmuCommand, reply: (event: EmuEvent) => void): void {
    try {
      switch (command.type) {
        case 'loadBoard':
          if (!this.options.loadBoardFile) throw new Error('this host cannot open board files');
          this.sources.setOverlay([]);
          this.install(this.options.loadBoardFile(command.path));
          return;
        case 'openBoard':
          this.sources.setOverlay(command.sources ?? []);
          this.install(loadBoardData(command.board, command.firmware));
          return;
        case 'setPart':
          this.install(this.setPart(command.chipId, command.part));
          return;
        case 'saveBoard': {
          const board = this.boardToSave();
          if (command.path === undefined) {
            // no file system: the text only, the firmware named by file name (to be put beside the board file)
            const names = new Map(board.firmware.map((f) => [f.chipId, baseName('file' in f ? f.file : f.name)]));
            const chips = board.spec.chips.map((c) => (names.has(c.id) ? { ...c, firmware: names.get(c.id)! } : c));
            reply({ type: 'boardFile', name: 'board.json', text: JSON.stringify({ ...board.spec, chips }, null, 2) + '\n' });
            return;
          }
          if (!this.options.saveBoardFile) throw new Error('this host cannot write files');
          reply({ type: 'boardSaved', path: command.path, copied: this.options.saveBoardFile(command.path, board) });
          return;
        }
        case 'importSession':
          this.sources.setOverlay([]);
          this.install(loadSessionText(command.text));
          return;
        default:
          this.controller.handle(command, reply);
      }
    } catch (e) {
      reply({ type: 'error', message: e instanceof Error ? e.message : String(e) });
    }
  }
}
