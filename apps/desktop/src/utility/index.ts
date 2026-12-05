// Utility process entry: hosts the board and its driver (ZADANI.md §4). Messages from every window
// arrive over its own MessagePort; board state is broadcast to all of them.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { Board, parseSession } from '@ch32v003/core';
import type { EmuCommand, EmuEvent } from '@ch32v003/core';
import type { UtilityControl } from '../shared/ipc';
import { nodeEnv } from './nodeEnv';
import { BoardController } from './controller';
import { GdbServers } from './gdbServers';
import { FileSources } from './sourceFiles';
import { loadBoardFile } from './loadBoard';
import type { LoadedBoard } from './loadBoard';

/** A session file (the text): the board of the recording, standing at its start, replaying it when it runs (ZADANI.md §7.4). */
function loadSessionText(text: string): LoadedBoard {
  const session = parseSession(text);
  const board = Board.fromSession(session, { reverse: true });
  return {
    board,
    spec: { formatVersion: 1, chips: [], components: [], nets: [] },
    firmware: new Map(session.chips.filter((c) => c.firmware.name !== '').map((c) => [c.id, c.firmware.name])),
    gdbPorts: new Map(),
  };
}

const host = `utility:${process.pid}`;
const ports = new Set<Electron.MessagePortMain>();

function broadcast(event: EmuEvent): void {
  for (const port of ports) port.postMessage(event);
}

/** The source roots outlive the board: they describe this machine, not the firmware. */
const sources = new FileSources();

// The default board: one chip, profile `dev` (ZADANI.md §6.8): tolerant mode, calibrated timing,
// SRAM filled from the draw with seed 0, debugger attached.
let controller = makeController(new Board({ chips: [{ chipId: 'chip0' }], seed: 0, profile: 'dev', reverse: true }));
const gdb = new GdbServers();

function makeController(board: Board): BoardController {
  return new BoardController(board, nodeEnv, broadcast, sources);
}

/** Replace the board by another one (a board file was opened): every window gets the new state. */
function installBoard(loaded: LoadedBoard): void {
  controller.driver.dispose();
  controller = makeController(loaded.board);
  controller.setFirmwareNames(loaded.firmware);
  void startGdb(loaded.gdbPorts);
}

/** (Re)start the GDB servers of the current board; a taken port is shown in the UI, the board runs on without it. */
async function startGdb(ports: ReadonlyMap<string, number> = new Map()): Promise<void> {
  const error = await gdb.start(controller, ports);
  if (error !== null) broadcast({ type: 'error', message: error });
  for (const e of controller.snapshotEvents()) broadcast(e);
}

// Development aids: EMU_ELF=<firmware .elf> for the default board, EMU_BOARD=<board.json>
const elfPath = process.env['EMU_ELF'];
if (elfPath) controller.loadElf('chip0', new Uint8Array(readFileSync(elfPath)), path.basename(elfPath));
const boardPath = process.env['EMU_BOARD'];
if (boardPath) {
  // a board file that cannot be read must not kill the utility process: the windows would wait for a board for ever
  try {
    installBoard(loadBoardFile(boardPath));
  } catch (err) {
    const message = `EMU_BOARD ${boardPath}: ${err instanceof Error ? err.message : String(err)}`;
    console.error(message);
    void startGdb().then(() => broadcast({ type: 'error', message }));
  }
} else void startGdb();

process.parentPort.on('message', (event) => {
  const control = event.data as UtilityControl;
  if (control.type === 'attach-port') {
    const port = event.ports[0];
    if (!port) return;
    ports.add(port);
    port.on('message', (e) => {
      const command = e.data as EmuCommand;
      if (command.type === 'ping') port.postMessage({ type: 'pong', seq: command.seq, host } satisfies EmuEvent);
      if (command.type === 'loadBoard') {
        try {
          installBoard(loadBoardFile(command.path));
        } catch (err) {
          port.postMessage({ type: 'error', message: err instanceof Error ? err.message : String(err) } satisfies EmuEvent);
        }
        return;
      }
      if (command.type === 'importSession') {
        try {
          installBoard(loadSessionText(command.text));
        } catch (err) {
          port.postMessage({ type: 'error', message: err instanceof Error ? err.message : String(err) } satisfies EmuEvent);
        }
        return;
      }
      controller.handle(command, (reply) => port.postMessage(reply));
    });
    port.on('close', () => ports.delete(port));
    port.start();
    for (const e of controller.snapshotEvents()) port.postMessage(e);
  } else if (control.type === 'shutdown') {
    controller.driver.dispose();
    for (const port of ports) port.close();
    ports.clear();
    // every TCP server is closed before the process ends (ZADANI.md §3.1 bod 7)
    void gdb.stop().finally(() => process.exit(0));
  }
});
