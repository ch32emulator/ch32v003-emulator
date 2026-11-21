// Multiple instances, serializable state and determinism (ZADANI.md §5.2 bod 6–7, §13).
import { describe, expect, it } from 'vitest';
import type { Rig } from './helpers/harness';
import { RAM_BASE, loadWords, makeRig } from './helpers/harness';
import { randomProgram } from './helpers/randprog';
import { addi, ebreak, encode } from './helpers/asm';
import { Op } from '../src/cpu/ops';

function newRig(prog: number[]): Rig {
  const rig = makeRig({ timing: 'calibrated', haltOnEbreak: true });
  loadWords(rig.bus, 0, prog);
  rig.cpu.reset();
  return rig;
}

/** Everything that defines a chip in M1: CPU, scheduler queue, SRAM. */
function chipState(rig: Rig) {
  return { cpu: rig.cpu.saveState(), sched: rig.sched.saveState(), timing: rig.cpu.getTimingModel().saveState(), ram: Array.from(rig.bus.ram8) };
}

describe('independent instances (ZADANI.md §5.2 bod 6)', () => {
  it('two CPUs with different programs, run in interleaved slices, do not influence each other', () => {
    const pa = randomProgram(11, 120);
    const pb = randomProgram(22, 120);
    const soloA = newRig(pa);
    soloA.cpu.runUntil(1e6);
    const soloB = newRig(pb);
    soloB.cpu.runUntil(1e6);

    const a = newRig(pa);
    const b = newRig(pb);
    for (let t = 7; t < 100000 && !(a.cpu.state === 2 && b.cpu.state === 2); t += 7) {
      a.cpu.runUntil(t);
      b.cpu.runUntil(t + 3);
    }
    expect(chipState(a)).toEqual(chipState(soloA));
    expect(chipState(b)).toEqual(chipState(soloB));
    // sanity: the programs really differ
    expect(chipState(soloA).cpu.regs).not.toEqual(chipState(soloB).cpu.regs);
  });

  it('breakpoints and caches belong to the instance', () => {
    const a = newRig([addi(10, 0, 1), addi(10, 10, 1), ebreak()]);
    const b = newRig([addi(10, 0, 1), addi(10, 10, 1), ebreak()]);
    a.cpu.addBreakpoint(4);
    expect(b.cpu.runUntil(100)).toBe(1);
    expect(b.cpu.pc).toBe(8); // reached the ebreak, did not stop at a's breakpoint
    expect(a.cpu.runUntil(100)).toBe(1);
    expect(a.cpu.pc).toBe(4);
  });
});

describe('save / load state (ZADANI.md §5.2 bod 7)', () => {
  for (let seed = 1; seed <= 25; seed++) {
    it(`random program ${seed}: snapshot mid-run, continue = restore + continue`, () => {
      const prog = randomProgram(seed * 31337, 150);
      const total = 800 + seed * 13;
      const cut = 100 + ((seed * 977) % 500);

      const ref = newRig(prog);
      ref.cpu.runUntil(total);

      const a = newRig(prog);
      a.cpu.runUntil(cut);
      const snap = JSON.parse(JSON.stringify(chipState(a))); // plain data only
      a.cpu.runUntil(total);

      const b = newRig(prog); // a fresh instance, restored from the snapshot
      b.cpu.loadState(snap.cpu);
      b.sched.loadState(snap.sched);
      b.cpu.getTimingModel().loadState(snap.timing);
      b.bus.ram8.set(snap.ram);
      b.cpu.runUntil(total);

      expect(chipState(a)).toEqual(chipState(ref));
      expect(chipState(b)).toEqual(chipState(ref));
    });
  }

  it('a snapshot with a pending scheduler event and a sleeping CPU restores exactly', () => {
    const mk = () => {
      const rig = makeRig({ haltOnEbreak: true });
      loadWords(rig.bus, 0, [addi(10, 0, 0x100), encode(Op.CSRRW, 0, 10, 0, 0x305), encode(Op.CSRRWI, 0, 8, 0, 0x300), encode(Op.WFI), addi(11, 0, 1), ebreak()]);
      loadWords(rig.bus, 0x100, [ebreak()]);
      rig.cpu.interruptAck = () => {};
      rig.sched.setHandler(1, () => {
        rig.cpu.irqPending = true;
        rig.cpu.irqNumber = 12;
      });
      rig.sched.schedule(500, 1);
      return rig;
    };
    const a = mk();
    a.cpu.runUntil(100); // asleep
    expect(a.cpu.state).toBe(1);
    const snap = JSON.parse(JSON.stringify(chipState(a)));
    a.cpu.runUntil(1000);
    const b = mk();
    b.sched.reset();
    b.cpu.loadState(snap.cpu);
    b.sched.loadState(snap.sched);
    b.cpu.getTimingModel().loadState(snap.timing);
    b.cpu.runUntil(1000);
    expect(chipState(b)).toEqual(chipState(a));
    expect(b.cpu.mcause >>> 0).toBe(0x8000000c);
  });

  it('restoring clears the decode cache (self-modified code is decoded again)', () => {
    const rig = makeRig({ haltOnEbreak: true });
    loadWords(rig.bus, RAM_BASE, [addi(10, 0, 1), ebreak()]);
    rig.cpu.pc = RAM_BASE;
    rig.cpu.runUntil(10);
    const snap = rig.cpu.saveState();
    rig.bus.ram8.set(new Uint8Array(new Uint32Array([addi(10, 0, 9)]).buffer), 0); // change SRAM behind the cache's back
    rig.cpu.loadState(snap);
    rig.cpu.resume();
    rig.cpu.pc = RAM_BASE;
    rig.cpu.runUntil(100);
    expect(rig.cpu.regs[10]).toBe(9);
  });
});

describe('determinism', () => {
  it('two runs of the same program give identical state at every checkpoint', () => {
    const prog = randomProgram(4242, 200);
    const a = newRig(prog);
    const b = newRig(prog);
    for (let t = 50; t < 2000; t += 50) {
      a.cpu.runUntil(t);
      b.cpu.runUntil(t);
      expect(chipState(a)).toEqual(chipState(b));
    }
  });
});
