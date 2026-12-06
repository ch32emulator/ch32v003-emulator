// The board of a process (the utility process, the browser mock, a test) and the commands that REPLACE it: opening a board file, a board given
// as data (`openBoard`, examples and lessons, M17) and a session file. Everything else goes to the controller of the current board.
// Node-free; what differs between the hosts (reading a file from disk, starting GDB servers) comes in through the constructor.
import { Board, parseSession } from '@ch32v003/core';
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

  constructor(
    initial: Board,
    private readonly env: DriverEnv,
    private readonly broadcast: (event: EmuEvent) => void,
    readonly sources: LayeredSources,
    private readonly options: BoardHostOptions = {},
  ) {
    this.controller = new BoardController(initial, env, broadcast, sources);
  }

  /** Replace the board by another one: every window gets the new state (the windows ask with `refresh`, or the host does it for them). */
  install(loaded: LoadedBoard): void {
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
