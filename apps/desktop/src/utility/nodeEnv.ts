// The real environment of the board driver (Node, utility process).
import type { DriverEnv } from './boardDriver';

/** The real environment (Node). */
export const nodeEnv: DriverEnv = {
  now: () => performance.now(),
  yieldThen: (fn) => {
    setImmediate(fn);
  },
  later: (fn, ms) => {
    const t = setTimeout(fn, ms);
    return () => clearTimeout(t);
  },
};
