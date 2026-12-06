// The emulator of the documentation site (ZADANI.md §12.2): the REAL `core` in a Web Worker, behind the same protocol (`EmuCommand` in,
// `EmuEvent` out) and the same host (`BoardHost`: board, driver, controller) as the utility process of the application. The page talks to it
// through `workerPort.ts`; nothing here knows about the page.
import { Board } from '@ch32v003/core';
import type { EmuCommand, EmuEvent } from '@ch32v003/core';
import { BoardHost } from '@desktop/utility/boardHost';
import { LayeredSources } from '@desktop/utility/layeredSources';
import { createWorkerEnv } from './workerEnv';

interface WorkerScope {
  postMessage(message: unknown): void;
  onmessage: ((event: { data: unknown }) => void) | null;
}
const scope = self as unknown as WorkerScope;

const post = (event: EmuEvent): void => scope.postMessage(event);

// The first board is one empty chip (profile `dev`, seed 0, recording on), like the default board of the application; the page opens its own with `openBoard`.
const host = new BoardHost(new Board({ chips: [{ chipId: 'chip0' }], seed: 0, profile: 'dev', reverse: true }), createWorkerEnv(), post, new LayeredSources(null));

scope.onmessage = (event): void => {
  const command = event.data as EmuCommand;
  if (command.type === 'ping') post({ type: 'pong', seq: command.seq, host: 'web worker' });
  host.handle(command, post);
};
