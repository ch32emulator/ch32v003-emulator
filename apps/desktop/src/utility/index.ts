// Utility process entry: hosts the board and its driver (ZADANI.md §4). Messages from every window
// arrive over its own MessagePort; board state is broadcast to all of them.
import { readFileSync } from 'node:fs';
import { Board } from '@ch32v003/core';
import type { BoardStateEvent, EmuCommand, EmuEvent } from '@ch32v003/core';
import type { UtilityControl } from '../shared/ipc';
import { BoardDriver, nodeEnv } from './boardDriver';
import type { DriverState } from './boardDriver';

const host = `utility:${process.pid}`;
const ports = new Set<Electron.MessagePortMain>();

function broadcast(event: EmuEvent): void {
  for (const port of ports) port.postMessage(event);
}

function toEvent(s: DriverState): BoardStateEvent {
  return {
    type: 'boardState',
    running: s.running,
    timeNs: s.boardTimeNs,
    mode: s.mode,
    factor: s.factor,
    ratio: s.ratio,
    stopped: s.stopped ? s.stopped.reason : null,
  };
}

// The default board: one chip, profile `dev` (ZADANI.md §6.8): tolerant mode, calibrated timing,
// SRAM filled from the draw with seed 0, debugger attached.
const board = new Board({ chips: [{ chipId: 'chip0', timing: { model: 'calibrated' }, ramInit: { mode: 'random' }, debuggerAttached: true }], seed: 0 });
const driver = new BoardDriver(board, nodeEnv, (s) => broadcast(toEvent(s)));

// Development aid until the UI can open files (M3): EMU_ELF=<path to a firmware .elf>
const elfPath = process.env['EMU_ELF'];
if (elfPath) board.chips[0]!.loadElf(new Uint8Array(readFileSync(elfPath)));

function handle(port: Electron.MessagePortMain, command: EmuCommand): void {
  switch (command.type) {
    case 'ping': {
      const reply: EmuEvent = { type: 'pong', seq: command.seq, host };
      port.postMessage(reply);
      port.postMessage(toEvent(driver.state));
      break;
    }
    case 'run':
      driver.run();
      break;
    case 'pause':
      driver.pause();
      break;
    case 'setSpeed':
      driver.setSpeed(command.mode, command.factor ?? 1);
      break;
    case 'loadElf': {
      driver.pause();
      const chip = board.chip(command.chipId);
      chip.loadElf(new Uint8Array(command.bytes));
      chip.powerOn();
      break;
    }
  }
}

process.parentPort.on('message', (event) => {
  const control = event.data as UtilityControl;
  if (control.type === 'attach-port') {
    const port = event.ports[0];
    if (!port) return;
    ports.add(port);
    port.on('message', (e) => handle(port, e.data as EmuCommand));
    port.on('close', () => ports.delete(port));
    port.start();
    port.postMessage(toEvent(driver.state));
  } else if (control.type === 'shutdown') {
    driver.dispose();
    for (const port of ports) port.close();
    ports.clear();
    // Later: close every GDB TCP server here (ZADANI.md §3.1 bod 7).
    process.exit(0);
  }
});
