// The Worker as the port the stores of the application expect (`PortLike`, desktop `emuLink.ts`): commands in, events out.
import type { PortLike } from '@desktop/renderer/src/emuLink';

/** Start the emulator Worker and wrap it. Browser only (the page calls it after it is mounted, never during the build of the page). */
export async function startEmulatorWorker(): Promise<{ port: PortLike; terminate(): void }> {
  const { default: EmulatorWorker } = await import('./emulator.worker?worker');
  const worker = new EmulatorWorker();
  const port: PortLike = {
    postMessage: (m) => worker.postMessage(m),
    start: () => {},
    close: () => worker.terminate(),
    set onmessage(fn: ((event: { data: unknown }) => void) | null) {
      worker.onmessage = fn === null ? null : (e: MessageEvent): void => fn({ data: e.data });
    },
    get onmessage() {
      return null;
    },
  } as PortLike;
  return { port, terminate: () => worker.terminate() };
}
