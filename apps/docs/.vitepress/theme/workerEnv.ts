// The clocks and the yield of the board driver inside the Web Worker (the browser has no `setImmediate`): `MessageChannel` yields without the
// 4 ms clamp of nested `setTimeout`, so the board runs at the speed of the emulator, not of the timer.
import type { DriverEnv } from '@desktop/utility/boardDriver';

export function createWorkerEnv(): DriverEnv {
  const channel = new MessageChannel();
  const queue: Array<() => void> = [];
  // in Node (the tests) an open port would keep the process alive; a browser has no `unref`
  (channel.port1 as { unref?: () => void }).unref?.();
  channel.port1.onmessage = (): void => {
    const fn = queue.shift();
    if (fn) fn();
  };
  return {
    now: () => performance.now(),
    yieldThen: (fn) => {
      queue.push(fn);
      channel.port2.postMessage(0);
    },
    later: (fn, ms) => {
      const t = setTimeout(fn, ms);
      return () => clearTimeout(t);
    },
  };
}
