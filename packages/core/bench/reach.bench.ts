// Reach of the recording (ZADANI.md §7.1, M19): how much board time fits into a budget before the first checkpoint has to go, and how fast a
// long series of reverse steps is (a line step back of GDB over a delay loop). Public API only, like reverse.bench.ts.
//   node scripts/run-bench.mjs packages/core/bench/reach.bench.ts
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { Board } from '../src/board/board';
import type { BoardConfig } from '../src/board/board';

const MS = 1_000_000;
const fw = new Uint8Array(readFileSync(path.resolve('firmware/prebuilt/blink.elf')));
const make = (reverse: BoardConfig['reverse'], model: 'calibrated' | 'instruction'): Board => {
  const b = new Board({ chips: [{ chipId: 'c0', timing: { model } }], reverse });
  b.loadElf('c0', fw);
  return b;
};
for (const [label, intervalNs] of [['default spacing', undefined], ['10 ms', 10 * MS]] as const) {
  const b = make({ budgetBytes: 4 * 1048576, ...(intervalNs !== undefined ? { intervalNs } : {}) }, 'instruction');
  let bytes = 0;
  for (let t = 100 * MS; ; t += 100 * MS) {
    b.runUntilTime(t);
    const now = b.timeline().bytes;
    if (now < bytes * 0.95 || now > 4 * 1048576 * 0.97 || t > 120_000 * MS) break;
    bytes = Math.max(bytes, now);
  }
  console.log(`budget 4 MiB, ${label}: full after ${(b.timeNs / 1e9).toFixed(1)} s of board time, ${b.timeline().checkpoints} checkpoints`);
}
const b = make(true, 'calibrated');
b.runUntilTime(100 * MS);
b.halt();
const t0 = performance.now();
const from = b.timeNs;
for (let k = 0; k < 3000; k++) b.reverseStep('c0');
console.log(`3000 reverse steps through Delay_Ms: ${((performance.now() - t0) / 1000).toFixed(1)} s, ${((from - b.timeNs) / 1e6).toFixed(3)} ms of board time`);
