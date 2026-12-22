import { MessageChannel } from 'node:worker_threads';
import type { MessagePort } from 'node:worker_threads';
import { createPinia, setActivePinia } from 'pinia';
import { beforeEach, describe, expect, it } from 'vitest';
import type { EmuCommand, EmuEvent } from '@ch32v003/core';
import { useEmuStore } from '../src/renderer/src/stores/emu';
import type { PortLike } from '../src/renderer/src/emuLink';
import { barText } from '../src/renderer/src/lib/strings';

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

describe('a time jump blocks the window until it is done (M15)', () => {
  beforeEach(() => setActivePinia(createPinia()));

  it('busy from the jump command to `reverseDone`; a second jump in the meantime is not sent', async () => {
    const { port1, port2 } = new MessageChannel();
    const received: EmuCommand[] = [];
    port2.on('message', (cmd: EmuCommand) => received.push(cmd));
    const store = useEmuStore();
    store.attach(nodePort(port1));
    expect(store.busy).toBeNull();
    store.seek(2_000_000);
    expect(store.busy?.what).toMatch(/2\.000 ms/);
    store.stepBack('chip0'); // ignored: the first jump is not finished
    store.reverseContinue();
    store.seek(5_000_000);
    await new Promise((r) => setTimeout(r, 30));
    expect(received).toEqual([{ type: 'seek', timeNs: 2_000_000 }]);
    port2.postMessage({ type: 'reverseDone', ok: true } satisfies EmuEvent);
    await new Promise((r) => setTimeout(r, 30));
    expect(store.busy).toBeNull();
    store.stepBack('chip0');
    await new Promise((r) => setTimeout(r, 30));
    expect(received.at(-1)).toEqual({ type: 'stepBack', chipId: 'chip0' });
    port1.close();
    port2.close();
  });
});

describe('Run while a debugger is connected', () => {
  beforeEach(() => setActivePinia(createPinia()));

  it('the window says which chips the debugger holds and where to continue; a hold of the UI is not one', async () => {
    const { port1, port2 } = new MessageChannel();
    const store = useEmuStore();
    store.attach(nodePort(port1));
    const publish = async (holds: Array<{ chipId: string; owner: 'ui' | 'gdb' }>): Promise<void> => {
      port2.postMessage({ type: 'boardState', running: false, timeNs: 0, mode: 'max', factor: 1, ratio: 0, stopped: 'held', holds, profile: 'dev', seed: 0 } satisfies EmuEvent);
      await new Promise((r) => setTimeout(r, 20));
    };
    await publish([{ chipId: 'A', owner: 'gdb' }, { chipId: 'B', owner: 'ui' }]);
    expect(store.heldByDebugger).toEqual(['A']);
    expect(barText.heldByDebugger(store.heldByDebugger)).toBe('The debugger holds A: press Continue in VS Code');
    await publish([{ chipId: 'B', owner: 'ui' }]);
    expect(store.heldByDebugger).toEqual([]);
    port1.close();
  });
});
