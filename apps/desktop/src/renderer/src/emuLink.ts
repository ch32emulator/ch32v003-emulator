// The ONLY module that touches the MessagePort to the utility process.
// Components and stores use the typed API below (ZADANI.md §3, §4).
import type { EmuCommand, EmuEvent } from '@ch32v003/core';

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

export function createEmuLink(port: PortLike, onEvent: (event: EmuEvent) => void): EmuLink {
  port.onmessage = (e) => onEvent(e.data as EmuEvent);
  port.start?.();
  return {
    send: (command) => port.postMessage(command),
    close: () => port.close(),
  };
}

/** Waits for the port that the main process delivers via the preload script. */
export function listenForEmuPort(onPort: (port: PortLike) => void): () => void {
  const handler = (e: MessageEvent): void => {
    if (e.source !== window || e.data !== 'emu-port' || e.ports.length === 0) return;
    onPort(e.ports[0] as unknown as PortLike);
  };
  window.addEventListener('message', handler);
  return () => window.removeEventListener('message', handler);
}
