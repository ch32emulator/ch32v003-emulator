// Utility process entry: hosts the board and its driver (ZADANI.md §4). Messages from every window
// arrive over its own MessagePort; board state is broadcast to all of them.
import { readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import type { EmuCommand } from '@ch32v003/core';
import type { UtilityControl } from '../shared/ipc';
import { LOOK_MS } from '../shared/guard';
import type { FromEmulator } from '../shared/guard';
import { nodeEnv } from './nodeEnv';
import { defaultBoard } from './boardData';
import { BoardHost } from './boardHost';
import type { BoardWindow } from './boardHost';
import type { BoardController } from './controller';
import { FirmwareWatch } from './firmwareWatch';
import { GdbServers } from './gdbServers';
import { FileSources } from './sourceFiles';
import { FallbackSources, LayeredSources } from './layeredSources';
import { BUNDLED_SOURCES } from './bundledSources';
import { loadBoardFile } from './loadBoard';
import { saveBoardFile } from './saveBoard';
import { sketchBoard } from './sketchBoard';

const host = `utility:${process.pid}`;
const ports = new Set<Electron.MessagePortMain>();
const tellMain = (message: FromEmulator): void => process.parentPort.postMessage(message);
/** The connected windows by their id in the main process, and whether that knows them as stuck (M34). */
const windows = new Map<BoardWindow, { readonly id: number; stuck: boolean }>();

/** The source roots outlive the board: they describe this machine, not the firmware. The overlay holds the sources of an example or a lesson (M17).
 *  A file that is not on this computer is taken from the copies built into the application (the firmware of the repository). */
const sources = new LayeredSources(new FallbackSources(new FileSources(), BUNDLED_SOURCES));

const gdb = new GdbServers();

// The default board (`defaultBoard`): profile `dev` (ZADANI.md §6.8) is tolerant mode, calibrated timing, SRAM filled from the draw with seed 0,
// debugger attached.
const boardHost = new BoardHost(defaultBoard(), nodeEnv, sources, {
  loadBoardFile,
  saveBoardFile,
  readFirmware: (file) => new Uint8Array(readFileSync(file)),
  // a new board (a board file, an example, a session): its GDB servers, and every window gets the new state
  onInstall: (c, loaded) => void startGdb(c, loaded.gdbPorts),
  onKept: (kept) => tellMain({ type: 'guard-kept', kept }),
});
/** The controller of the current board (it changes when a board is opened). */
const current = (): BoardController => boardHost.controller;

/** (Re)start the GDB servers of the board of `c`; a taken port is shown in the UI, the board runs on without it. */
async function startGdb(c: BoardController = current(), ports: ReadonlyMap<string, number> = new Map()): Promise<void> {
  const error = await gdb.start(c, ports);
  if (error !== null) boardHost.broadcast({ type: 'error', message: error });
  for (const e of c.snapshotEvents()) boardHost.broadcast(e);
}

// EMU_BOARD=<board.json>; EMU_ELF=<firmware .elf> for the default board, or for the first chip of EMU_BOARD; with EMU_SERIAL_MONITOR=1 the default board
// gets a serial monitor (scripts/emulator.mjs sets them, M44)
const elfPath = process.env['EMU_ELF'];
const withMonitor = process.env['EMU_SERIAL_MONITOR'] === '1';
if (elfPath && !process.env['EMU_BOARD'] && !withMonitor) current().loadElf('chip0', new Uint8Array(readFileSync(elfPath)), path.basename(elfPath), path.resolve(elfPath));
const boardPath = process.env['EMU_BOARD'];
if (boardPath) {
  // a board file that cannot be read must not kill the utility process: the windows would wait for a board for ever
  try {
    boardHost.install(loadBoardFile(boardPath, elfPath));
  } catch (err) {
    const message = `EMU_BOARD ${boardPath}: ${err instanceof Error ? err.message : String(err)}`;
    console.error(message);
    void startGdb().then(() => boardHost.broadcast({ type: 'error', message }));
  }
} else if (elfPath && withMonitor) {
  const bytes = new Uint8Array(readFileSync(elfPath));
  boardHost.install(sketchBoard(path.basename(elfPath), { path: path.resolve(elfPath), bytes }));
} else void startGdb();

/** The programs that were built again (F16, M43). */
const firmwareWatch = new FirmwareWatch({
  stat: (file) => statSync(file, { throwIfNoEntry: false }) ?? null,
  read: (file) => new Uint8Array(readFileSync(file)),
});
setInterval(() => {
  try {
    current().setNewerFirmware(firmwareWatch.look(current().firmware().files));
  } catch {
    // (a folder that cannot be read any more: nothing is offered)
  }
}, 1000);

setInterval(() => {
  for (const [window, w] of windows) {
    const stuck = window.stuck();
    if (stuck === w.stuck) continue;
    w.stuck = stuck;
    tellMain({ type: 'guard-window', window: w.id, stuck });
  }
}, LOOK_MS);

process.parentPort.on('message', (event) => {
  const control = event.data as UtilityControl;
  if (control.type === 'attach-port') {
    const port = event.ports[0];
    if (!port) return;
    ports.add(port);
    const window = boardHost.connect((event) => port.postMessage(event), host);
    windows.set(window, { id: control.window, stuck: false });
    port.on('message', (e) => window.receive(e.data as EmuCommand));
    port.on('close', () => {
      window.close();
      windows.delete(window);
      ports.delete(port);
    });
    port.start();
    window.receive({ type: 'refresh' });
  } else if (control.type === 'guard-ping') tellMain({ type: 'guard-alive' });
  else if (control.type === 'guard-restore') boardHost.restore(control.kept);
  else if (control.type === 'guard-hang') {
    if (process.env['EMU_SMOKE_GUARD'] === '1') for (;;);
  } else if (control.type === 'shutdown') {
    current().driver.dispose();
    for (const port of ports) port.close();
    ports.clear();
    // every TCP server is closed before the process ends (ZADANI.md §3.1 bod 7)
    void gdb.stop().finally(() => process.exit(0));
  }
});
