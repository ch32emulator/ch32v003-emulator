// Utility process entry: hosts the board and its driver (ZADANI.md §4). Messages from every window
// arrive over its own MessagePort; board state is broadcast to all of them.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { Board } from '@ch32v003/core';
import type { EmuCommand, EmuEvent } from '@ch32v003/core';
import type { UtilityControl } from '../shared/ipc';
import { nodeEnv } from './nodeEnv';
import { BoardController } from './controller';

const host = `utility:${process.pid}`;
const ports = new Set<Electron.MessagePortMain>();

function broadcast(event: EmuEvent): void {
  for (const port of ports) port.postMessage(event);
}

// The default board: one chip, profile `dev` (ZADANI.md §6.8): tolerant mode, calibrated timing,
// SRAM filled from the draw with seed 0, debugger attached.
const board = new Board({ chips: [{ chipId: 'chip0' }], seed: 0, profile: 'dev' });
const controller = new BoardController(board, nodeEnv, broadcast);

// Development aid: EMU_ELF=<path to a firmware .elf>
const elfPath = process.env['EMU_ELF'];
if (elfPath) controller.loadElf('chip0', new Uint8Array(readFileSync(elfPath)), path.basename(elfPath));

process.parentPort.on('message', (event) => {
  const control = event.data as UtilityControl;
  if (control.type === 'attach-port') {
    const port = event.ports[0];
    if (!port) return;
    ports.add(port);
    port.on('message', (e) => {
      const command = e.data as EmuCommand;
      if (command.type === 'ping') port.postMessage({ type: 'pong', seq: command.seq, host } satisfies EmuEvent);
      controller.handle(command, (reply) => port.postMessage(reply));
    });
    port.on('close', () => ports.delete(port));
    port.start();
    for (const e of controller.snapshotEvents()) port.postMessage(e);
  } else if (control.type === 'shutdown') {
    controller.driver.dispose();
    for (const port of ports) port.close();
    ports.clear();
    // Later: close every GDB TCP server here (ZADANI.md §3.1 bod 7).
    process.exit(0);
  }
});
