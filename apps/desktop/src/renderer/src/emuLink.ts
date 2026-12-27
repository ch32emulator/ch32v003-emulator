// The ONLY module that touches the MessagePort to the utility process.
// Components and stores use the typed API below (ZADANI.md §3, §4).
import { nextTick } from 'vue';
import type { EmuCommand, EmuEvent } from '@ch32v003/core';
import type { PortReason } from '../../shared/guard';

/** Minimal port surface (a DOM MessagePort or a Node MessagePort in tests). */
export interface PortLike {
  postMessage(message: unknown): void;
  start?(): void;
  close(): void;
  onmessage: ((event: { data: unknown }) => void) | null;
}

export interface EmuLink {
  send(command: EmuCommand): void;
  close(): void;
}

/**
 * Runs `fn` when Vue has updated the page, in a task of its own, so that a click that waits goes first. Not `requestAnimationFrame` and not
 * `setTimeout`: in a hidden window the first stands still and the second is slowed down to a second and more.
 */
function afterUpdates(): { run(fn: () => void): void; close(): void } {
  const { port1, port2 } = new MessageChannel();
  const due: Array<() => void> = [];
  port1.onmessage = () => due.shift()?.();
  (port1 as { unref?: () => void }).unref?.(); // in Node (the tests) an open port would keep the process alive
  const queue = (fn: () => void): void => {
    due.push(fn);
    port2.postMessage(null);
  };
  return { run: (fn) => void nextTick().then(() => queue(fn), () => queue(fn)), close: () => port1.close() };
}

export function createEmuLink(port: PortLike, onEvent: (event: EmuEvent) => void): EmuLink {
  const updated = afterUpdates();
  port.onmessage = (e) => {
    const event = e.data as EmuEvent;
    if (event.type !== 'publication') return onEvent(event);
    try {
      for (const x of event.events) onEvent(x);
    } finally {
      // the emulator sends the next publication only after this (M32); without it the window would stand still for ever
      updated.run(() => port.postMessage({ type: 'published', seq: event.seq } satisfies EmuCommand));
    }
  };
  port.start?.();
  // the browser slows a hidden window down: the emulator must not take that for a board that is too busy (M33)
  const page = typeof document === 'undefined' ? null : document;
  const tellVisible = (): void => port.postMessage({ type: 'windowVisible', visible: page!.visibilityState !== 'hidden' } satisfies EmuCommand);
  page?.addEventListener('visibilitychange', tellVisible);
  if (page?.visibilityState === 'hidden') tellVisible();
  return {
    send: (command) => port.postMessage(command),
    close: () => {
      page?.removeEventListener('visibilitychange', tellVisible);
      updated.close();
      port.close();
    },
  };
}

/** Waits for the port that the main process delivers via the preload script. */
export function listenForEmuPort(onPort: (port: PortLike, reason: PortReason) => void): () => void {
  const handler = (e: MessageEvent): void => {
    const m = /^emu-port(?::(\w+))?$/.exec(typeof e.data === 'string' ? e.data : '');
    if (e.source !== window || m === null || e.ports.length === 0) return;
    onPort(e.ports[0] as unknown as PortLike, (m[1] ?? 'new') as PortReason);
  };
  window.addEventListener('message', handler);
  return () => window.removeEventListener('message', handler);
}
