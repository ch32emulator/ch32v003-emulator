// Differential test: dispatch variants A (switch) and B (handlers) must give
// identical results (ZADANI.md §5.7). Random structured programs, including
// loads/stores to SRAM, forward branches, CSR access and traps.
import { describe, expect, it } from 'vitest';
import { runA } from '../src/cpu/cpuDispatchA';
import { runB } from '../src/cpu/cpuDispatchB';
import { Op } from '../src/cpu/ops';
import { addi, encode } from './helpers/asm';
import { loadWords, makeRig } from './helpers/harness';
import { randomProgram, rng } from './helpers/randprog';
import type { Rig } from './helpers/harness';

function runVariant(words: number[], run: typeof runA, timing: 'instruction' | 'calibrated'): Rig {
  const rig = makeRig({ run, timing, haltOnEbreak: true });
  loadWords(rig.bus, 0, words);
  rig.cpu.reset();
  rig.cpu.runUntil(1_000_000);
  return rig;
}

describe('dispatch variants A and B are equivalent', () => {
  for (const timing of ['instruction', 'calibrated'] as const) {
    it(`200 random programs (${timing} model)`, () => {
      for (let seed = 1; seed <= 200; seed++) {
        const prog = randomProgram(seed * 7919, 80);
        const a = runVariant(prog, runA, timing);
        const b = runVariant(prog, runB, timing);
        expect(b.cpu.saveState(), `seed ${seed}`).toEqual(a.cpu.saveState());
        expect(Array.from(b.bus.ram8), `seed ${seed} RAM`).toEqual(Array.from(a.bus.ram8));
      }
    });
  }

  it('same result with traps (illegal words sprinkled in) and a handler', () => {
    for (let seed = 1; seed <= 30; seed++) {
      const prog = randomProgram(seed * 104729, 60);
      // overwrite a few instructions with illegal encodings; handler at 0x800 skips them
      const r = rng(seed);
      for (let k = 0; k < 4; k++) prog[20 + (r() % 40)] = 0xffffffff;
      const run = (fn: typeof runA) => {
        const rig = makeRig({ run: fn, timing: 'calibrated', haltOnEbreak: true });
        loadWords(rig.bus, 0, prog);
        // handler: mepc += 4 ; mret  (t0 = x5)
        loadWords(rig.bus, 0x800, [encode(Op.CSRRS, 5, 0, 0, 0x341), addi(5, 5, 4), encode(Op.CSRRW, 0, 5, 0, 0x341), encode(Op.MRET)]);
        rig.cpu.regs.fill(0);
        rig.cpu.reset();
        rig.cpu.mtvec = 0x800;
        rig.cpu.runUntil(1_000_000);
        return rig;
      };
      const a = run(runA);
      const b = run(runB);
      expect(b.cpu.saveState(), `seed ${seed}`).toEqual(a.cpu.saveState());
    }
  });
});
