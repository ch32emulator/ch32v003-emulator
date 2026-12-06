// Memory and latency of reverse debugging (ZADANI.md §7.1, §7.4, M15, M19).
//   pnpm --filter @ch32v003/core bench:reverse [filter]
// Uses only the public API of the board, so that the same file can measure an older checkout (docs/BENCHMARKS.md compares M15 and M19).
// For the default settings and for a uniform spacing of 10 ms it reports: the memory per checkpoint (as the board counts it and as the heap
// grows), the reach of the 64 MiB budget, the latency of a reverse step, of the slider (seek) and of a reverse continue, the cost of the
// recording while the board runs.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { Board } from '../src/board/board';
import type { BoardConfig } from '../src/board/board';

const root = process.env['BENCH_ROOT'] ?? '.';
const fw = (name: string): Uint8Array => new Uint8Array(readFileSync(path.resolve(root, 'firmware/prebuilt', name)));
const MS = 1_000_000;
const gc = (globalThis as { gc?: () => void }).gc;
const heap = (): number => {
  gc?.();
  const m = process.memoryUsage();
  return m.heapUsed + m.arrayBuffers;
};
const median = (v: number[]): number => v.sort((a, b) => a - b)[v.length >> 1]!;

interface Scenario {
  readonly name: string;
  readonly elfs: readonly string[];
  readonly nets: BoardConfig['nets'];
  readonly ms: number;
  /** Part of the recording (ms from its start) where the chips are awake. */
  readonly activeMs: number;
}
const ring = (n: number): NonNullable<BoardConfig['nets']> => Array.from({ length: n }, (_, k) => ({ id: `R${k}`, pins: [`c${k}.PD5`, `c${(k + 1) % n}.PD6`] }));
const scenarios: Scenario[] = [
  { name: '1 chip, blink', elfs: ['blink.elf'], nets: [], ms: 1000, activeMs: 1000 },
  { name: '2 chips, uart_ping', elfs: ['uart_ping_a.elf', 'uart_ping_b.elf'], nets: [{ id: 'AB', pins: ['c0.PD5', 'c1.PD6'] }, { id: 'BA', pins: ['c1.PD5', 'c0.PD6'] }], ms: 400, activeMs: 8 },
  { name: '10 chips, uart_ring', elfs: ['uart_ring_head.elf', ...Array.from({ length: 9 }, () => 'uart_ring_node.elf')], nets: ring(10), ms: 200, activeMs: 20 },
].filter((s) => s.name.includes(process.argv[2] ?? ''));

function make(s: Scenario, reverse: BoardConfig['reverse']): Board {
  const b = new Board({ chips: s.elfs.map((_, i) => ({ chipId: `c${i}`, timing: { model: 'calibrated' as const } })), nets: s.nets, ...(reverse !== undefined ? { reverse } : {}) });
  s.elfs.forEach((e, i) => b.chips[i]!.loadElf(fw(e)));
  return b;
}
const timed = (f: () => void): number => {
  const t0 = performance.now();
  f();
  return performance.now() - t0;
};

for (const s of scenarios) {
  // warm up, then runs with and without the recording alternately
  for (let k = 0; k < 2; k++) for (const rv of [undefined, true]) make(s, rv).runUntilTime((s.ms * MS) / 4);
  const plain: number[] = [];
  const rec: number[] = [];
  for (let k = 0; k < 5; k++) {
    const a = make(s, undefined);
    const b = make(s, true);
    gc?.();
    plain.push(timed(() => a.runUntilTime(s.ms * MS)));
    gc?.();
    rec.push(timed(() => b.runUntilTime(s.ms * MS)));
  }
  console.log(`${s.name}: ${s.ms} ms emulated, run ${median(plain).toFixed(0)} ms without (${plain.map((x) => x.toFixed(0)).join(' ')}), ${median(rec).toFixed(0)} ms with the recording (${rec.map((x) => x.toFixed(0)).join(' ')})`);

  for (const [label, rv] of [['default', true], ['10 ms', { intervalNs: 10 * MS }]] as const) {
    const b = make(s, rv);
    const h0 = heap();
    b.runUntilTime((s.ms * MS) / 2);
    const half = b.timeline();
    const h1 = heap();
    b.runUntilTime(s.ms * MS);
    const tl = b.timeline();
    const h2 = heap();
    b.halt();
    const n = tl.checkpoints - half.checkpoints;
    const perCp = (tl.bytes - half.bytes) / n;
    const step = median(Array.from({ length: 41 }, () => timed(() => b.reverseStep('c0'))));
    // a fixed pseudo-random sequence of targets
    let x = 1;
    const target = (from: number, to: number): number => {
      x = (x * 48271) % 2147483647;
      return Math.round(from + (x / 2147483647) * (to - from));
    };
    const seeks = (from: number, to: number): number => {
      const v = Array.from({ length: 61 }, () => {
        const t = target(from, to);
        return timed(() => b.seek(t));
      });
      return v.reduce((p, q) => p + q, 0) / v.length;
    };
    const all = seeks(0, s.ms * MS);
    const active = seeks(0, s.activeMs * MS);
    // a single reverse step somewhere in the recording (the steps above follow each other)
    const single = Array.from({ length: 41 }, () => {
      b.seek(target(0, s.activeMs * MS));
      return timed(() => b.reverseStep('c0'));
    }).reduce((p, q) => p + q / 41, 0);
    b.seek(s.ms * MS);
    b.chips[0]!.debug.addBreakpoint(b.chips[0]!.symbolAddress('main')!);
    const cont = timed(() => b.reverseContinue());
    console.log(
      `  ${label}: ${tl.checkpoints} checkpoints, ${(tl.bytes / 1024).toFixed(0)} KiB; each further one ${(perCp / 1024).toFixed(2)} KiB (heap ${((h2 - h1) / n / 1024).toFixed(2)} KiB; first half +${((h1 - h0) / 1024).toFixed(0)} KiB); ` +
        `reverse step ${step.toFixed(2)} ms (a single one after a seek ${single.toFixed(2)} ms), seek ${all.toFixed(2)} ms (while the chips are awake ${active.toFixed(2)} ms), reverse continue over the whole recording ${cont.toFixed(0)} ms`,
    );
  }
}
