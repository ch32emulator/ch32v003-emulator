// Bus fast path benchmark (ZADANI.md §5.4, M2): SRAM/flash loads and stores, and peripheral reads
// with and without the interruptible-read hook (`syncCheck`). The fast path must not get slower:
// compare with the run before the mechanism existed (BENCHMARKS.md) or run with BENCH_REF=1.
//   pnpm --filter @ch32v003/core bench:bus
import type { Bus } from '../src/bus/bus';
import { Machine } from '../src/machine';
import { addi, encode, wordsToBytes } from '../test/helpers/asm';
import { Op } from '../src/cpu/ops';
import { TestPeripheral } from '../test/helpers/periph';

class SyncPeripheral extends TestPeripheral {
  syncCheck(_o: number, _w: number, _b: Bus): boolean {
    return false;
  }
}

const ITER = 20_000_000;

/** Loop of 6 instructions: 2 loads from `base` (a5), 2 stores to SRAM (a3), addi, bne. Returns MIPS. */
function kernel(base: number, peripheral?: TestPeripheral): number {
  const m = new Machine({ timing: { model: 'instruction' } });
  if (peripheral) m.bus.addPeripheral(peripheral);
  // lui a5, base ; li a4, ITER ; loop: lw a0,0(a5) ; sw a0,4(a5) ; lw a1,8(a5) ; sw a1,12(a5) ; addi a4,a4,-1 ; bne a4,x0,loop ; ebreak
  const hi = base >>> 12;
  const words = [
    encode(Op.LUI, 15, 0, 0, (hi << 12) | 0),
    encode(Op.LUI, 13, 0, 0, 0x2000_0000 | 0), // stores always go to SRAM (a3)
    encode(Op.LUI, 14, 0, 0, ((ITER + 0x800) >>> 12) << 12),
    addi(14, 14, ((ITER << 20) >> 20)),
    encode(Op.LW, 10, 15, 0, 0),
    encode(Op.SW, 0, 13, 10, 4),
    encode(Op.LW, 11, 15, 0, 8),
    encode(Op.SW, 0, 13, 11, 12),
    addi(14, 14, -1),
    encode(Op.BNE, 0, 14, 0, -20),
    encode(Op.EBREAK),
  ];
  m.bus.writeFlashDirect(0, wordsToBytes(words));
  m.cpu.reset();
  const t0 = performance.now();
  m.cpu.runUntil(Infinity);
  const dt = (performance.now() - t0) / 1000;
  return (ITER * 6) / dt / 1e6;
}

const best = (f: () => number) => Math.max(f(), f(), f());
kernel(0x2000_0000); // warm-up
console.log(`node ${process.version}, ${ITER * 6 / 1e6} M instructions per run, best of 3`);
console.log(`SRAM        loads/stores            ${best(() => kernel(0x2000_0000)).toFixed(0).padStart(4)} MIPS`);
console.log(`flash       loads (stores to SRAM)   ${best(() => kernel(0x0800_0100)).toFixed(0).padStart(4)} MIPS`);
console.log(`peripheral  no syncCheck hook       ${best(() => kernel(0x4000_0000, new TestPeripheral())).toFixed(0).padStart(4)} MIPS`);
console.log(`peripheral  with syncCheck hook     ${best(() => kernel(0x4000_0000, new SyncPeripheral())).toFixed(0).padStart(4)} MIPS`);
