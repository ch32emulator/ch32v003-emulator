// Dispatch benchmark (ZADANI.md §5.7): addi, add, bne, lw, sw loop, 32-bit and
// compressed forms, 280 million instructions per run. Run with:
//   pnpm --filter @ch32v003/core bench
import { runCal } from '../src/cpu/cpuDispatchCal';
import { runFast } from '../src/cpu/cpuDispatchFast';
import { hexToBytes } from '../test/helpers/asm';
import { loadBytes, makeRig } from '../test/helpers/harness';

// Assembled with riscv64-unknown-elf-as -march=rv32ec (kernels in docs/BENCHMARKS.md).
const K32 = 'b70700209387071037676202130707a003a5070013051500b385a50023a0a700130636001307f7ffe31407fe73001000';
const K16 = 'b70700209387071037676202130707a088430505aa9588c30d067d1775fb0290';
const ITER = 40_000_000;
const PER_ITER = 7;
const RUNS = Number(process.env['BENCH_RUNS'] ?? 3);
const MODELS = (process.env['BENCH_MODELS'] ?? 'instruction,calibrated').split(',') as Array<'instruction' | 'calibrated'>;

function once(hex: string, timing: 'instruction' | 'calibrated'): number {
  const rig = makeRig({ run: { fast: runFast, cal: runCal }, timing, haltOnEbreak: true });
  loadBytes(rig.bus, 0, hexToBytes(hex));
  rig.cpu.reset();
  const t0 = performance.now();
  rig.cpu.runUntil(Infinity);
  const dt = (performance.now() - t0) / 1000;
  return (ITER * PER_ITER) / dt / 1e6;
}

console.log(`node ${process.version}, ${(ITER * PER_ITER) / 1e6} M instructions per run, best of ${RUNS}`);
for (const timing of MODELS) {
  for (const [name, hex] of [['32-bit', K32], ['16-bit (RVC)', K16]] as const) {
    once(hex, timing); // warm-up
    let a = 0;
    for (let i = 0; i < RUNS; i++) a = Math.max(a, once(hex, timing));
    console.log(`${timing.padEnd(11)} ${name.padEnd(13)} ${a.toFixed(0).padStart(4)} MIPS`);
  }
}
