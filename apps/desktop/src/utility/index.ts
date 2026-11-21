// Utility process entry: hosts the board (M0: only answers ping with pong).
// The board driver (loop, setImmediate, real-time throttling) arrives in M2
// as `boardDriver.ts` (ZADANI.md §4, §6.6).
import type { EmuCommand, EmuEvent } from '@ch32v003/core';
import type { UtilityControl } from '../shared/ipc';

const host = `utility:${process.pid}`;

function handle(port: Electron.MessagePortMain, command: EmuCommand): void {
  switch (command.type) {
    case 'ping': {
      const reply: EmuEvent = { type: 'pong', seq: command.seq, host };
      port.postMessage(reply);
      break;
    }
  }
}

const ports = new Set<Electron.MessagePortMain>();

process.parentPort.on('message', (event) => {
  const control = event.data as UtilityControl;
  if (control.type === 'attach-port') {
    const port = event.ports[0];
    if (!port) return;
    ports.add(port);
    port.on('message', (e) => handle(port, e.data as EmuCommand));
    port.on('close', () => ports.delete(port));
    port.start();
  } else if (control.type === 'shutdown') {
    for (const port of ports) port.close();
    ports.clear();
    // Later: close every GDB TCP server here (ZADANI.md §3.1 bod 7).
    process.exit(0);
  }
});
