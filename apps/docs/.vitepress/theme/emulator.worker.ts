// The emulator of the documentation site (ZADANI.md §12.2): the REAL `core` in a Web Worker, behind the same protocol (`EmuCommand` in,
// `EmuEvent` out) and the same host (`BoardHost`: board, driver, controller) as the utility process of the application. The page talks to it
// through `workerPort.ts`; nothing here knows about the page.
import type { EmuCommand, EmuEvent } from '@ch32v003/core';
import { defaultBoard } from '@desktop/utility/boardData';
import { BoardHost } from '@desktop/utility/boardHost';
import { LayeredSources } from '@desktop/utility/layeredSources';
import { createWorkerEnv } from './workerEnv';

interface WorkerScope {
  postMessage(message: unknown): void;
  onmessage: ((event: { data: unknown }) => void) | null;
}
const scope = self as unknown as WorkerScope;

const post = (event: EmuEvent): void => scope.postMessage(event);

// The first board is the default board of the application (one chip, recording on); the page opens its own with `openBoard`.
const host = new BoardHost(defaultBoard(), createWorkerEnv(), post, new LayeredSources(null));

scope.onmessage = (event): void => {
  const command = event.data as EmuCommand;
  if (command.type === 'ping') post({ type: 'pong', seq: command.seq, host: 'web worker' });
  host.handle(command, post);
};
