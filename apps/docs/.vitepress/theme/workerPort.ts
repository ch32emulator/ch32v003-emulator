// The Worker as the port the stores of the application expect (`PortLike`, desktop `emuLink.ts`): commands in, events out. The page also watches it (M34):
// a Worker that does not answer is ended and a new one builds the same board, as the main process of the application does with its emulator process.
import type { EmuEvent } from '@ch32v003/core';
import type { PortLike } from '@desktop/renderer/src/emuLink';
import { ASK_AGAIN_MS, LOOK_MS, STUCK_MS, Silence } from '@desktop/shared/guard';
import type { FromEmulator, KeptBoard, ToEmulator } from '@desktop/shared/guard';

/** What is used of a `Worker` (a test has its own). */
export interface WorkerLike {
  postMessage(message: unknown): void;
  terminate(): void;
  onmessage: ((event: { data: unknown }) => void) | null;
}

export class EmulatorWorkerPort {
  private worker: WorkerLike;
  private kept: KeptBoard | null = null;
  private readonly silence: Silence;
  private asked = false;
  private notBefore = 0;
  private readonly timer: ReturnType<typeof setInterval>;

  /** `onStuck`: the Worker does not answer (ask the user), or it answers again. */
  constructor(
    private readonly create: () => WorkerLike,
    private readonly onStuck: (stuck: boolean) => void,
    private readonly now: () => number = () => performance.now(),
  ) {
    this.worker = create();
    this.silence = new Silence(now());
    this.timer = setInterval(() => this.look(), LOOK_MS);
  }

  private tell(message: ToEmulator): void {
    this.worker.postMessage(message);
  }

  private look(): void {
    this.tell({ type: 'guard-ping' });
    if (this.silence.look(this.now()) < STUCK_MS || this.asked || this.now() < this.notBefore) return;
    this.asked = true;
    this.onStuck(true);
  }

  private answered(): void {
    this.silence.answered();
    this.notBefore = 0;
    if (!this.asked) return;
    this.asked = false;
    this.onStuck(false);
  }

  /** The user waits: asked again later when it still does not answer. */
  wait(): void {
    this.asked = false;
    this.notBefore = this.now() + ASK_AGAIN_MS;
    this.onStuck(false);
  }

  /** The port of the Worker that runs now; what the Worker says to the page itself does not go through it. */
  port(): PortLike {
    const { worker } = this;
    const deliver = (fn: ((event: { data: unknown }) => void) | null, data: EmuEvent | FromEmulator): void => {
      if (data.type === 'guard-alive') this.answered();
      else if (data.type === 'guard-kept') this.kept = data.kept;
      else fn?.({ data });
    };
    return {
      postMessage: (m) => worker.postMessage(m),
      close: () => worker.terminate(),
      set onmessage(fn: ((event: { data: unknown }) => void) | null) {
        worker.onmessage = (e) => deliver(fn, e.data as EmuEvent | FromEmulator);
      },
      get onmessage() {
        return worker.onmessage;
      },
    };
  }

  /** End the Worker and start another one with the same board, at the time 0 (R6). */
  restart(): PortLike {
    this.worker.terminate();
    this.worker = this.create();
    this.answered();
    if (this.kept !== null) this.tell({ type: 'guard-restore', kept: this.kept });
    return this.port();
  }

  terminate(): void {
    clearInterval(this.timer);
    this.worker.terminate();
  }
}
