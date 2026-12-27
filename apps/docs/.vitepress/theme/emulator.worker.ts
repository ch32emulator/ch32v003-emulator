// The emulator of the documentation site (ZADANI.md §12.2): the REAL `core` in a Web Worker, behind the same protocol (`EmuCommand` in,
// `EmuEvent` out) and the same host (`BoardHost`: board, driver, controller) as the utility process of the application. The page talks to it
// through `workerPort.ts`; nothing here knows about the page.
import type { EmuCommand } from '@ch32v003/core';
import type { FromEmulator, ToEmulator } from '@desktop/shared/guard';
import { defaultBoard } from '@desktop/utility/boardData';
import { BoardHost } from '@desktop/utility/boardHost';
import type { BoardWindow } from '@desktop/utility/boardHost';
import { LayeredSources } from '@desktop/utility/layeredSources';
import { createWorkerEnv } from './workerEnv';

interface WorkerScope {
  postMessage(message: unknown): void;
  onmessage: ((event: { data: unknown }) => void) | null;
}
const scope = self as unknown as WorkerScope;

// The first board is the default board of the application (one chip, recording on); the page opens its own with `openBoard`.
const tellPage = (message: FromEmulator): void => scope.postMessage(message);
const host = new BoardHost(defaultBoard(), createWorkerEnv(), new LayeredSources(null), { onKept: (kept) => tellPage({ type: 'guard-kept', kept }) });
/** Connected with its first command: a board that is restored before it is not news for the page. */
let page: BoardWindow | null = null;

scope.onmessage = (event): void => {
  const message = event.data as EmuCommand | ToEmulator;
  if (message.type === 'guard-ping') tellPage({ type: 'guard-alive' });
  else if (message.type === 'guard-restore') host.restore(message.kept);
  else if (message.type !== 'guard-hang') (page ??= host.connect((e) => scope.postMessage(e), 'web worker')).receive(message);
};
