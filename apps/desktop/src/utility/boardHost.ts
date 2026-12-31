// The board of a process (the utility process, the browser mock, a test) and the commands that REPLACE it: opening a board file, a board given
// as data (`openBoard`, examples and lessons, M17) and a session file. Everything else goes to the controller of the current board.
// Node-free; what differs between the hosts (reading a file from disk, starting GDB servers) comes in through the constructor.
import { BOARD_FORMAT_VERSION, Board, decodeValue, parseBoardJson, parseSession, specToBoardConfig } from '@ch32v003/core';
import type { BoardConfig, BoardPayload, BoardSpec, EmuCommand, EmuEvent } from '@ch32v003/core';
import type { KeptBoard } from '../shared/guard';
import type { DriverEnv } from './boardDriver';
import { loadBoardData, loadBoardPayload, payloadToSave } from './boardData';
import type { BoardToSave, LoadedBoard } from './boardData';
import { BoardController } from './controller';
import type { WindowWatch } from './controller';
import type { LayeredSources } from './layeredSources';
import { withSerialMonitor } from './serialMonitor';
import { CONSOLE_BACKLOG, WindowFeed, merge } from './windowFeed';

/** What a session file knows of its board, as a description to draw it from: the parts and the nets, without a drawing (it has none). */
function sessionDrawing(config: BoardConfig): BoardSpec | undefined {
  try {
    // a board of the older versions has the open terminals of an LED and a button on the ground: `parseBoardJson` writes that down
    return parseBoardJson({
      formatVersion: config.openTerminals === true ? BOARD_FORMAT_VERSION : 2,
      chips: config.chips.map((c, i) => ({ id: c.chipId ?? `chip${i}`, ...(c.part !== undefined ? { part: c.part } : {}) })),
      components: config.components ?? [],
      nets: config.nets ?? [],
    });
  } catch {
    return undefined; // the recording can be replayed all the same, only without a drawing
  }
}

/** A session file (the text): the board of the recording, standing at its start, replaying it when it runs (ZADANI.md §7.4). */
export function loadSessionText(text: string): LoadedBoard {
  const session = parseSession(text);
  const board = Board.fromSession(session, { reverse: true });
  const drawing = sessionDrawing(decodeValue(session.config as Parameters<typeof decodeValue>[0]) as BoardConfig);
  return {
    board,
    spec: { formatVersion: BOARD_FORMAT_VERSION, chips: [], components: [], nets: [] },
    firmware: new Map(session.chips.filter((c) => c.firmware.name !== '').map((c) => [c.id, c.firmware.name])),
    gdbPorts: new Map(),
    ...(drawing !== undefined ? { drawing } : {}),
    session: text,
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
  /** Read the file of a program again (only the application has files). */
  readonly readFirmware?: (path: string) => Uint8Array;
  /** The board is another one, or its programs, file or speed are: what a new process would need to build it again (M34). */
  readonly onKept?: (kept: KeptBoard) => void;
  /** The window runs in the same thread as the board (the browser mock): it cannot be measured, the user is never asked. */
  readonly sameThread?: boolean;
}

/** The host's end of the connection to one window. */
export interface BoardWindow {
  /** A message of the window. */
  receive(command: EmuCommand): void;
  /** The window is gone. */
  close(): void;
  /** To be asked every `LOOK_MS`: does the window not answer any more (M34)? */
  stuck(): boolean;
}

type ConsoleEvent = Extract<EmuEvent, { type: 'console' }>;

export class BoardHost {
  controller: BoardController;
  private readonly feeds = new Set<WindowFeed>();
  /** The board as it was opened: its data (for `setPart` and `saveBoard`). */
  private loaded: LoadedBoard;
  /** The setting "ask when the board is too busy" (R3): the last one a window has sent. */
  private askWhenBusy = true;
  /** The user has chosen less console output for this board (R2). */
  private lessOutput = false;
  /** The newest console output of every chip, for a window that is connected later: one that was loaded again shows it again (M34). */
  private readonly history = new Map<string, { events: ConsoleEvent[]; size: number }>();
  private keeping = false;
  private readonly windows: WindowWatch = {
    restart: () => {
      for (const feed of this.feeds) feed.restart();
    },
    // every window is asked, so that each of them is measured all the time
    overloaded: () => [...this.feeds].filter((feed) => feed.overloaded()).length > 0 && this.askWhenBusy && this.options.sameThread !== true,
    lessOutput: () => this.setLessOutput(true),
  };

  constructor(
    initial: LoadedBoard,
    private readonly env: DriverEnv,
    readonly sources: LayeredSources,
    private readonly options: BoardHostOptions = {},
  ) {
    this.loaded = initial;
    this.controller = new BoardController(initial.board, env, this.broadcast, sources, this.windows);
    this.controller.setFirmware(initial.firmware, initial.files);
    this.keepSoon();
  }

  /** Once for everything that a command changes. */
  private keepSoon(): void {
    if (this.keeping || !this.options.onKept) return;
    this.keeping = true;
    queueMicrotask(() => {
      this.keeping = false;
      const { mode, factor } = this.controller.driver.state;
      const { session } = this.loaded;
      this.options.onKept!({ board: session !== undefined ? { session } : this.payload(), overlay: this.sources.files(), roots: this.sources.roots(), speed: { mode, factor } });
    });
  }

  /** Build the board of a process that has ended again (R6): it stands at the time 0, or at the start of its session. */
  restore(kept: KeptBoard): void {
    this.sources.setOverlay(kept.overlay);
    for (const r of kept.roots) this.sources.setRoot(r.from, r.to);
    this.install('session' in kept.board ? loadSessionText(kept.board.session) : loadBoardPayload(kept.board));
    this.controller.driver.setSpeed(kept.speed.mode, kept.speed.factor);
  }

  private remember(event: ConsoleEvent): void {
    let h = this.history.get(event.chipId);
    if (!h) this.history.set(event.chipId, (h = { events: [], size: 0 }));
    h.events.push(event);
    h.size += event.bytes.length;
    let k = 0;
    while (h.size - h.events[k]!.bytes.length >= CONSOLE_BACKLOG) h.size -= h.events[k++]!.bytes.length;
    if (k > 0) h.events.splice(0, k);
  }

  private setLessOutput(on: boolean): void {
    this.lessOutput = on;
    for (const feed of this.feeds) feed.setLessOutput(on);
  }

  /** Send an event to every window. */
  readonly broadcast = (event: EmuEvent): void => {
    if (event.type === 'console') this.remember(event);
    if (event.type === 'chipInfo') this.keepSoon(); // a new board or another program
    for (const feed of this.feeds) feed.send(event);
  };

  /** Connect a window that gets its messages through `post`; it asks for the state of the board with `refresh`. `name` is what a ping is answered with. */
  connect(post: (event: EmuEvent) => void, name: string): BoardWindow {
    const feed = new WindowFeed(post, this.env.now);
    feed.setLessOutput(this.lessOutput);
    this.feeds.add(feed);
    for (const { events } of this.history.values()) feed.send(merge(events));
    return {
      receive: (command) => {
        if (command.type === 'published') feed.confirm(command.seq);
        else if (command.type === 'windowVisible') feed.setVisible(command.visible);
        else if (command.type === 'askWhenBusy') this.askWhenBusy = command.enabled;
        else if (command.type === 'ping') feed.send({ type: 'pong', seq: command.seq, host: name });
        else this.handle(command, (event) => feed.send(event));
      },
      close: () => void this.feeds.delete(feed),
      stuck: () => feed.stuck(),
    };
  }

  /**
   * Another part for a chip (M23): the board is built again from its data with the new part, the firmware images of the chips are loaded again (an image built for another
   * core warns when it is loaded, §5.13.2); the components, nets and the other chips stay. A board of a session file has no data to build from.
   */
  private setPart(chipId: string, part: string): LoadedBoard {
    const cur = this.loaded;
    if (cur.spec.chips.length === 0) throw new Error('the part of a chip cannot be changed on a board of a session file');
    if (!cur.spec.chips.some((c) => c.id === chipId)) throw new Error(`no chip "${chipId}"`);
    return this.rebuilt({ ...cur.spec, chips: cur.spec.chips.map((c) => (c.id === chipId ? { ...c, part } : c)) });
  }

  /** A serial monitor on the serial line of a chip (M42, `serialMonitor.ts`). A pin the program uses as an output now is not given a second driver. */
  private addSerialMonitor(command: Extract<EmuCommand, { type: 'addSerialMonitor' }>): LoadedBoard {
    const cur = this.loaded;
    if (cur.spec.chips.length === 0) throw new Error('a part cannot be added to a board of a session file');
    const pins = this.controller.board.pinsView().chips.find((c) => c.chipId === command.chipId)?.pins ?? [];
    const driven = pins.filter((p) => p.mode !== 'input' && p.mode !== 'input-pull' && p.mode !== 'analog').map((p) => p.name);
    return this.rebuilt(withSerialMonitor(cur.spec, command.chipId, { ...(command.tx !== undefined ? { tx: command.tx } : {}), ...(command.rx !== undefined ? { rx: command.rx } : {}), driven }));
  }

  /** The board built again from another description of it, with what runs on its chips. */
  private rebuilt(spec: BoardSpec): LoadedBoard {
    const cur = this.loaded;
    const board = new Board(specToBoardConfig(spec, { reverse: true }));
    // what runs on the chips now (the images of the board of the controller), by the names and files the controller knows
    const now = this.controller.firmware();
    for (const c of spec.chips) {
      const image = this.controller.board.firmwareImage(c.id);
      if (image !== null) board.loadFirmware(c.id, image.bytes, image.name);
    }
    return { board, spec, firmware: new Map(now.names), gdbPorts: cur.gdbPorts, files: new Map(now.files), unsaved: true, ...(cur.file !== undefined ? { file: cur.file } : {}) };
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

  /** The board that runs as data for the editor (M29): the parts and the programs as they are now. */
  private payload(): BoardPayload {
    const { spec, firmware } = this.boardToSave();
    const programs = firmware.map((f) => {
      const image = this.controller.board.firmwareImage(f.chipId);
      return 'file' in f ? { chipId: f.chipId, name: baseName(f.file), path: f.file, bytes: image?.bytes ?? null } : { chipId: f.chipId, name: baseName(f.name), path: null, bytes: f.bytes };
    });
    return { text: JSON.stringify(spec), file: this.loaded.file ?? null, unsaved: this.loaded.unsaved === true, programs };
  }

  /** The text of a board file for a host without a file system: the firmware named by file name, to be put beside the board file. */
  private textOf(board: BoardToSave): string {
    const names = new Map(board.firmware.map((f) => [f.chipId, baseName('file' in f ? f.file : f.name)]));
    const chips = board.spec.chips.map((c) => (names.has(c.id) ? { ...c, firmware: names.get(c.id)! } : c));
    return JSON.stringify({ ...board.spec, chips }, null, 2) + '\n';
  }

  /** The requests of the board editor; the answer always comes, with an error or without. */
  private editorRequest(c: Extract<EmuCommand, { type: 'boardGet' | 'boardApply' | 'boardSave' }>): Partial<Extract<EmuEvent, { type: 'boardReply' }>> {
    if (c.type === 'boardGet') return { board: this.payload() };
    if (c.type === 'boardApply') {
      const { mode, factor } = this.controller.driver.state;
      this.install(loadBoardPayload(c.board));
      this.controller.driver.setSpeed(mode, factor); // the speed is a setting of the user, not of the board
      return {};
    }
    const board = payloadToSave(c.board);
    if (c.path === undefined) return { text: this.textOf(board) };
    if (!this.options.saveBoardFile) throw new Error('this host cannot write files');
    const copied = this.options.saveBoardFile(c.path, board);
    if (c.running) this.savedTo(c.path);
    return { copied };
  }

  /** The board that runs has this file from now on. */
  private savedTo(file: string): void {
    this.loaded = { ...this.loaded, file, unsaved: false };
    this.keepSoon();
  }

  /** What the windows draw the board from. The paths of the programs stay here. */
  private specEvent(): EmuEvent {
    const { formatVersion, chips, components, nets, layout } = this.loaded.drawing ?? this.loaded.spec;
    return { type: 'boardSpec', spec: { formatVersion, chips: chips.map(({ id, part }) => ({ id, ...(part !== undefined ? { part } : {}) })), components, nets, ...(layout !== undefined ? { layout } : {}) } };
  }

  /** Replace the board by another one: every window gets the new state (the windows ask with `refresh`, or the host does it for them). */
  install(loaded: LoadedBoard): void {
    this.loaded = loaded;
    this.controller.driver.dispose();
    this.controller = new BoardController(loaded.board, this.env, this.broadcast, this.sources, this.windows);
    this.setLessOutput(false);
    this.history.clear();
    this.controller.setFirmware(loaded.firmware, loaded.files);
    this.broadcast({ type: 'boardReplaced', chipIds: loaded.board.chips.map((c) => c.config.chipId!) });
    this.broadcast(this.specEvent());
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
        case 'reloadFirmware': {
          const file = this.controller.firmware().files.get(command.chipId);
          if (file === undefined || !this.options.readFirmware) throw new Error(`the program of chip "${command.chipId}" has no file to load it from`);
          const { running } = this.controller.driver.state;
          this.controller.loadElf(command.chipId, this.options.readFirmware(file.path), baseName(file.path), file.path);
          if (running) this.controller.run();
          return;
        }
        case 'addSerialMonitor': {
          // (the user goes on where they were: the same speed, and a board that ran runs)
          const { mode, factor, running } = this.controller.driver.state;
          this.install(this.addSerialMonitor(command));
          this.controller.driver.setSpeed(mode, factor);
          if (running) this.controller.run();
          return;
        }
        case 'saveBoard': {
          const board = this.boardToSave();
          if (command.path === undefined) {
            reply({ type: 'boardFile', name: 'board.json', text: this.textOf(board) });
            return;
          }
          if (!this.options.saveBoardFile) throw new Error('this host cannot write files');
          reply({ type: 'boardSaved', path: command.path, copied: this.options.saveBoardFile(command.path, board) });
          this.savedTo(command.path);
          return;
        }
        case 'boardGet':
        case 'boardApply':
        case 'boardSave': {
          let answer: ReturnType<BoardHost['editorRequest']> = {};
          let error: string | null = null;
          try {
            answer = this.editorRequest(command);
          } catch (e) {
            error = e instanceof Error ? e.message : String(e);
          }
          reply({ type: 'boardReply', reqId: command.reqId, error, ...answer });
          return;
        }
        case 'refresh':
          reply(this.specEvent());
          this.controller.handle(command, reply);
          return;
        case 'importSession':
          this.sources.setOverlay([]);
          this.install(loadSessionText(command.text));
          return;
        default:
          this.controller.handle(command, reply);
          if (command.type === 'setSpeed' || command.type === 'setSourceRoot') this.keepSoon();
      }
    } catch (e) {
      reply({ type: 'error', message: e instanceof Error ? e.message : String(e) });
    }
  }
}
