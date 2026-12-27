// M34: the page watches the Worker of the live emulator, ends one that does not answer and gives the new one the same board.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ASK_AGAIN_MS, STUCK_MS } from '@desktop/shared/guard';
import type { KeptBoard } from '@desktop/shared/guard';
import { EmulatorWorkerPort } from '../.vitepress/theme/workerPort';
import type { WorkerLike } from '../.vitepress/theme/workerPort';

class FakeWorker implements WorkerLike {
  onmessage: ((event: { data: unknown }) => void) | null = null;
  readonly got: Array<{ type: string }> = [];
  ended = false;
  hangs = false;
  postMessage(m: unknown): void {
    this.got.push(m as { type: string });
    if (!this.hangs && (m as { type: string }).type === 'guard-ping') this.onmessage?.({ data: { type: 'guard-alive' } });
  }
  terminate(): void {
    this.ended = true;
  }
}

describe('the Worker of the page', () => {
  beforeEach(() => void vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'performance'] }));
  afterEach(() => void vi.useRealTimers());

  it('is asked about when it does not answer, waited for, and started again with its board', () => {
    const workers: FakeWorker[] = [];
    const stuck: boolean[] = [];
    const guard = new EmulatorWorkerPort(
      () => (workers.push(new FakeWorker()), workers.at(-1)!),
      (now) => stuck.push(now),
    );
    const seen: unknown[] = [];
    guard.port().onmessage = (e) => seen.push(e.data);
    const kept = { roots: [], overlay: [], speed: { mode: 'max', factor: 1 }, board: { session: 'x' } } as KeptBoard;
    workers[0]!.onmessage!({ data: { type: 'guard-kept', kept } });
    workers[0]!.onmessage!({ data: { type: 'pong', seq: 1, host: 'w' } });
    expect(seen).toEqual([{ type: 'pong', seq: 1, host: 'w' }]); // the stores hear nothing of the guard

    vi.advanceTimersByTime(60_000);
    expect(stuck).toEqual([]);
    workers[0]!.hangs = true;
    vi.advanceTimersByTime(STUCK_MS + 1000);
    expect(stuck).toEqual([true]);
    guard.wait();
    vi.advanceTimersByTime(ASK_AGAIN_MS - 1000);
    expect(stuck).toEqual([true, false]);
    vi.advanceTimersByTime(2000);
    expect(stuck).toEqual([true, false, true]);

    const port = guard.restart();
    expect(stuck.at(-1)).toBe(false);
    expect(workers[0]!.ended).toBe(true);
    expect(workers[1]!.got).toEqual([{ type: 'guard-restore', kept }]);
    port.onmessage = (): void => {};
    vi.advanceTimersByTime(60_000);
    expect(stuck.at(-1)).toBe(false);
    guard.terminate();
  });

  it('that answers at last closes the question', () => {
    const w = new FakeWorker();
    const stuck: boolean[] = [];
    const guard = new EmulatorWorkerPort(() => w, (now) => stuck.push(now));
    guard.port().onmessage = (): void => {};
    w.hangs = true;
    vi.advanceTimersByTime(STUCK_MS + 1000);
    w.hangs = false;
    vi.advanceTimersByTime(1000);
    expect(stuck).toEqual([true, false]);
    guard.terminate();
  });
});
