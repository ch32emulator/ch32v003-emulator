// Memory and latency of reverse debugging (ZADANI.md §7.1, §7.4, M15).
//   pnpm --filter @ch32v003/core bench:reverse
// Run with `node --expose-gc` through run-bench (the script passes no flags: the heap is measured with and without a forced collection if available).
// Reports, for the default settings (checkpoint every 10 ms, budget 64 MiB): the estimated and the measured memory per checkpoint, how long a
// reverse step and a reverse continue take, and how much time the recording costs the run.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { Board } from '../src/board/board';
import type { BoardConfig } from '../src/board/board';
import { DEFAULT_CHECKPOINT_BUDGET_BYTES, DEFAULT_CHECKPOINT_INTERVAL_NS } from '../src/board/reverse';

const fw = (name: string): Uint8Array => new Uint8Array(readFileSync(path.resolve('firmware/prebuilt', name)));
const MS = 1_000_000;
const gc = (globalThis as { gc?: () => void }).gc;
const heap = (): number => {
  gc?.();
  return process.memoryUsage().heapUsed;
};

interface Scenario {
  readonly name: string;
  readonly elfs: readonly string[];
  readonly nets: BoardConfig['nets'];
  readonly ms: number;
}
const ring = (n: number): NonNullable<BoardConfig['nets']> => Array.from({ length: n }, (_, k) => ({ id: `R${k}`, pins: [`c${k}.PD5`, `c${(k + 1) % n}.PD6`] }));
const scenarios: Scenario[] = [
  { name: '1 chip, blink', elfs: ['blink.elf'], nets: [], ms: 400 },
  { name: '2 chips, uart_ping', elfs: ['uart_ping_a.elf', 'uart_ping_b.elf'], nets: [{ id: 'AB', pins: ['c0.PD5', 'c1.PD6'] }, { id: 'BA', pins: ['c1.PD5', 'c0.PD6'] }], ms: 400 },
  { name: '10 chips, uart_ring', elfs: ['uart_ring_head.elf', ...Array.from({ length: 9 }, () => 'uart_ring_node.elf')], nets: ring(10), ms: 200 },
];

function make(s: Scenario, reverse: boolean): Board {
  const b = new Board({ chips: s.elfs.map((_, i) => ({ chipId: `c${i}`, timing: { model: 'calibrated' as const } })), nets: s.nets, ...(reverse ? { reverse: true } : {}) });
  s.elfs.forEach((e, i) => b.chips[i]!.loadElf(fw(e)));
  return b;
}

console.log(`checkpoint every ${DEFAULT_CHECKPOINT_INTERVAL_NS / MS} ms, budget ${DEFAULT_CHECKPOINT_BUDGET_BYTES / 1048576} MiB${gc ? '' : ' (no --expose-gc: heap figures are rough)'}`);
for (const s of scenarios) {
  const plain = make(s, false);
  let t0 = performance.now();
  plain.runUntilTime(s.ms * MS);
  const tPlain = performance.now() - t0;
  const h0 = heap();
  const b = make(s, true);
  const h1 = heap();
  t0 = performance.now();
  b.runUntilTime(s.ms * MS);
  const tRec = performance.now() - t0;
  const h2 = heap();
  const tl = b.timeline();
  b.halt();
  // latency of one reverse step of chip 0 and of a reverse continue (a breakpoint on main of chip 0 is the only hit, at the start)
  t0 = performance.now();
  for (let k = 0; k < 20; k++) b.reverseStep('c0');
  const tStep = (performance.now() - t0) / 20;
  b.chips[0]!.debug.addBreakpoint(b.chips[0]!.symbolAddress('main')!);
  t0 = performance.now();
  b.reverseContinue();
  const tCont = performance.now() - t0;
  const heapPerCp = (h2 - h1) / Math.max(1, tl.checkpoints);
  console.log(
    `${s.name}: ${s.ms} ms emulated, ${tl.checkpoints} checkpoints, estimate ${(tl.bytes / 1024 / tl.checkpoints).toFixed(1)} KiB per checkpoint (${(tl.bytes / 1048576).toFixed(2)} MiB), ` +
      `measured heap +${((h2 - h1) / 1048576).toFixed(2)} MiB (${(heapPerCp / 1024).toFixed(1)} KiB per checkpoint; board itself ${((h1 - h0) / 1048576).toFixed(2)} MiB); ` +
      `run ${tPlain.toFixed(0)} ms without, ${tRec.toFixed(0)} ms with the recording (${((tRec / tPlain - 1) * 100).toFixed(1)} %); ` +
      `reverse step ${tStep.toFixed(1)} ms, reverse continue over the whole recording ${tCont.toFixed(0)} ms`,
  );
}
