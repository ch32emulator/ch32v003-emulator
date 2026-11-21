import { MessageChannel } from 'node:worker_threads';
import type { MessagePort } from 'node:worker_threads';
import { createPinia, setActivePinia } from 'pinia';
import { beforeEach, describe, expect, it } from 'vitest';
import type { EmuCommand, EmuEvent } from '@ch32v003/core';
import { useEmuStore } from '../src/renderer/src/stores/emu';
import type { PortLike } from '../src/renderer/src/emuLink';

/** Adapts a Node MessagePort to the DOM-style `PortLike` used by the store. */
function nodePort(port: MessagePort): PortLike {
  const adapted: PortLike = {
    postMessage: (m) => port.postMessage(m),
    start: () => port.start?.(),
    close: () => port.close(),
    onmessage: null,
  };
  port.on('message', (data) => adapted.onmessage?.({ data }));
  return adapted;
}

describe('emu store ping/pong', () => {
  beforeEach(() => setActivePinia(createPinia()));

  it('sends ping over the port and records the pong', async () => {
    const { port1, port2 } = new MessageChannel();
    // fake utility process on port2
    port2.on('message', (cmd: EmuCommand) => {
      if (cmd.type === 'ping') {
        const pong: EmuEvent = { type: 'pong', seq: cmd.seq, host: 'fake-utility' };
        port2.postMessage(pong);
      }
    });
    const store = useEmuStore();
    expect(store.connected).toBe(false);
    store.attach(nodePort(port1));
    expect(store.connected).toBe(true);
    store.ping();
    await new Promise((r) => setTimeout(r, 50));
    expect(store.pingsSent).toBe(1);
    expect(store.pongCount).toBe(1);
    expect(store.lastPong?.host).toBe('fake-utility');
    expect(store.lastPong?.seq).toBe(1);
    port1.close();
    port2.close();
  });
});
