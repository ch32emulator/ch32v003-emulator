import type { Board } from '@ch32v003/core';
import type { DriverEnv } from '../src/utility/boardDriver';

/**
 * Deterministic fake of the environment: wall time advances only by the work the fake "CPU"
 * does (a fixed wall cost per batch) and by timers.
 */
export function fakeEnv(costPerBatchMs: number, board: Board) {
  let wall = 0;
  const queue: Array<{ at: number; fn: () => void }> = [];
  const env: DriverEnv = {
    now: () => wall,
    yieldThen: (fn) => queue.push({ at: wall, fn }),
    later: (fn, ms) => {
      const item = { at: wall + ms, fn };
      queue.push(item);
      return () => {
        const i = queue.indexOf(item);
        if (i >= 0) queue.splice(i, 1);
      };
    },
  };
  // every batch costs `costPerBatchMs` of wall time
  const origRun = board.runBatch.bind(board);
  board.runBatch = (u) => {
    wall += costPerBatchMs;
    return origRun(u);
  };
  /** Process queued callbacks until wall time `untilMs` (or the queue drains). */
  const advance = (untilMs: number) => {
    for (let guard = 0; guard < 1e6; guard++) {
      queue.sort((a, b) => a.at - b.at);
      const next = queue[0];
      if (!next || next.at > untilMs) break;
      queue.shift();
      if (next.at > wall) wall = next.at;
      next.fn();
    }
    if (wall < untilMs) wall = untilMs;
  };
  return { env, advance, wallNow: () => wall };
}

