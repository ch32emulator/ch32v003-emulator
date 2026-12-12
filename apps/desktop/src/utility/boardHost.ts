// The board of a process (the utility process, the browser mock, a test) and the commands that REPLACE it: opening a board file, a board given
// as data (`openBoard`, examples and lessons, M17) and a session file. Everything else goes to the controller of the current board.
// Node-free; what differs between the hosts (reading a file from disk, starting GDB servers) comes in through the constructor.
import { Board, parseSession, specToBoardConfig } from '@ch32v003/core';
import type { EmuCommand, EmuEvent } from '@ch32v003/core';
import type { DriverEnv } from './boardDriver';
import { loadBoardData } from './boardData';
import type { LoadedBoard } from './boardData';
import { BoardController } from './controller';
import type { LayeredSources } from './layeredSources';

/** A session file (the text): the board of the recording, standing at its start, replaying it when it runs (ZADANI.md §7.4). */
export function loadSessionText(text: string): LoadedBoard {
  const session = parseSession(text);
  const board = Board.fromSession(session, { reverse: true });
  return {
    board,
    spec: { formatVersion: 2, chips: [], components: [], nets: [] },
    firmware: new Map(session.chips.filter((c) => c.firmware.name !== '').map((c) => [c.id, c.firmware.name])),
    gdbPorts: new Map(),
  };
}

export interface BoardHostOptions {
  /** Reads a `board.json` and its firmware from disk (`loadBoard`); absent where there is no file system. */
  readonly loadBoardFile?: (path: string) => LoadedBoard;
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
    this.controller.setFirmwareNames(initial.firmware);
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
    const firmware = new Map(cur.firmware);
    for (const c of spec.chips) {
      const image = cur.board.firmwareImage(c.id);
      if (image === null) continue;
      board.loadFirmware(c.id, image.bytes, image.name);
      if (image.name !== '') firmware.set(c.id, image.name);
    }
    return { board, spec, firmware, gdbPorts: cur.gdbPorts };
  }

  /** Replace the board by another one: every window gets the new state (the windows ask with `refresh`, or the host does it for them). */
  install(loaded: LoadedBoard): void {
    this.loaded = loaded;
    this.controller.driver.dispose();
    this.controller = new BoardController(loaded.board, this.env, this.broadcast, this.sources);
    this.controller.setFirmwareNames(loaded.firmware);
    this.broadcast({ type: 'boardReplaced', chipIds: loaded.board.chips.map((c) => c.config.chipId!) });
    for (const e of this.controller.snapshotEvents()) this.broadcast(e);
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
          if (this.loaded.spec.chips.length === 0) throw new Error('a board of a session file cannot be saved as a board.json');
          reply({ type: 'boardFile', name: 'board.json', text: JSON.stringify(this.loaded.spec, null, 2) + '\n' });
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
