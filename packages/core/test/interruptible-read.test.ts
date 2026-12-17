// Interruptible peripheral reads (ZADANI.md §5.4 last bullet, §5.12): a peripheral may ask
// the board to synchronize BEFORE any side effect of a read; the instruction is then not
// completed (no rd write, no PC advance, no cycles, no read side effect) and `runUntil`
// returns `needSync`. After the board has caught up, the instruction runs again. A store to a register that depends
// on the input nets waits in the same way (`touchesInputs`, docs/CAUSAL.md rule 5).
import { describe, expect, it } from 'vitest';
import type { Bus } from '../src/bus/bus';
import { Op } from '../src/cpu/ops';
import { Machine } from '../src/machine';
import { addi, ebreak, encode, li, sw } from './helpers/asm';
import { wordsToBytes } from './helpers/asm';
import { TestPeripheral } from './helpers/periph';

class SyncPeripheral extends TestPeripheral {
  needSync = false;
  syncChecks = 0;
  syncCheck(_off: number, _width: number, bus: Bus): boolean {
    this.syncChecks++;
    if (!this.needSync) return false;
    bus.syncNetId = 7;
    bus.syncTimeNs = 1234;
    return true;
  }
}

function setup(readOp: number) {
  const m = new Machine({ timing: { model: 'instruction' } });
  const p = new SyncPeripheral();
  m.bus.addPeripheral(p);
  p.regs[0] = 0xa1b2c3d4;
  m.bus.writeFlashDirect(0, wordsToBytes([...li(15, 0x4000_9000), addi(11, 0, 55), encode(readOp, 11, 15, 0, 0), addi(12, 0, 9), ebreak()]));
  return { m, p };
}

describe('interruptible reads', () => {
  it.each([[Op.LW], [Op.LHU], [Op.LBU], [Op.LH], [Op.LB]])('op %i: the instruction is not executed while a sync is needed', (op) => {
    const { m, p } = setup(op);
    p.needSync = true;
    const r = m.runUntil(1000);
    expect(r).toEqual({ reason: 'needSync', netId: 7, timeNs: 1234 });
    // the load is the 3rd instruction (lui, addi, load): pc at the load, rd unchanged, no read, no cycles
    const loadPc = 8;
    expect(m.cpu.pc).toBe(loadPc);
    expect(m.cpu.regs[11]).toBe(55);
    expect(p.reads).toBe(0);
    expect(m.cpu.cycles).toBe(2);
    // repeated attempts change nothing
    expect(m.runUntil(1000).reason).toBe('needSync');
    expect(m.cpu.cycles).toBe(2);
    expect(p.reads).toBe(0);
    // resolved: the instruction now runs, once
    p.needSync = false;
    const r2 = m.runUntil(1000);
    expect(r2.reason).toBe('halted');
    expect(p.reads).toBe(1);
    expect(m.cpu.regs[12]).toBe(9);
  });

  it('the final state equals a run in which no synchronization was ever needed', () => {
    const a = setup(Op.LW);
    a.m.runUntil(1000);
    const b = setup(Op.LW);
    b.p.needSync = true;
    for (let i = 0; i < 5; i++) b.m.runUntil(1000);
    b.p.needSync = false;
    b.m.runUntil(1000);
    expect(b.m.cpu.saveState()).toEqual(a.m.cpu.saveState());
    expect(Array.from(b.m.bus.ram8)).toEqual(Array.from(a.m.bus.ram8));
  });

  it('writes and flash/SRAM reads never consult the peripheral', () => {
    const m = new Machine({ timing: { model: 'instruction' } });
    const p = new SyncPeripheral();
    p.needSync = true;
    m.bus.addPeripheral(p);
    m.bus.writeFlashDirect(0, wordsToBytes([...li(15, 0x4000_9000), addi(10, 0, 7), sw(10, 15, 0), encode(Op.LW, 11, 0, 0, 0x40), ebreak()]));
    expect(m.runUntil(1000).reason).toBe('halted');
    expect(p.syncChecks).toBe(0);
    expect(p.writes).toBe(1);
  });

  it('a peripheral without the hook reads as before', () => {
    const m = new Machine({ timing: { model: 'instruction' } });
    const p = new TestPeripheral();
    p.regs[0] = 5;
    m.bus.addPeripheral(p);
    m.bus.writeFlashDirect(0, wordsToBytes([...li(15, 0x4000_9000), encode(Op.LW, 11, 15, 0, 0), ebreak()]));
    m.runUntil(100);
    expect(m.cpu.regs[11]).toBe(5);
  });
});

describe('interruptible stores', () => {
  class InputPeripheral extends TestPeripheral {
    touchesInputs(off: number): boolean {
      return off < 4;
    }
  }
  const board = (op: number, offset: number, model: 'instruction' | 'calibrated') => {
    const m = new Machine({ timing: { model } });
    const p = new InputPeripheral();
    const state = { behind: false, changed: 0 };
    m.bus.addPeripheral(p);
    m.bus.inputs = { behind: () => state.behind, changed: () => state.changed++ };
    m.bus.writeFlashDirect(0, wordsToBytes([...li(15, 0x4000_9000), addi(10, 0, 7), encode(op, 0, 15, 10, offset), addi(12, 0, 9), ebreak()]));
    return { m, p, state };
  };

  it.each([[Op.SW], [Op.SH], [Op.SB]])('op %i: nothing is written while another driver is behind, then once; the time is that of a run without a wait', (op) => {
    for (const model of ['instruction', 'calibrated'] as const) {
      const { m, p, state } = board(op, 0, model);
      state.behind = true;
      for (let i = 0; i < 3; i++) expect(m.runUntil(1000).reason).toBe('needSync');
      expect([m.cpu.pc, p.writes, state.changed]).toEqual([8, 0, 0]); // (lui, addi, store)
      state.behind = false;
      expect(m.runUntil(1000).reason).toBe('halted');
      expect([p.writes, p.regs[0], state.changed]).toEqual([1, 7, 1]);
      const free = board(op, 0, model);
      free.m.runUntil(1000);
      expect(m.cpu.saveState()).toEqual(free.m.cpu.saveState());
    }
  });

  it('a register that does not depend on the inputs, and a write from outside, never wait', () => {
    const { m, p, state } = board(Op.SW, 8, 'instruction');
    state.behind = true;
    expect(m.runUntil(1000).reason).toBe('halted');
    m.bus.write(0x4000_9000, 4, 3);
    expect([p.regs[2], p.regs[0], state.changed]).toEqual([7, 3, 0]);
  });

  it('a watchpoint sees a store that waits once', () => {
    const { m, state } = board(Op.SW, 0, 'instruction');
    let hits = 0;
    m.bus.watch = (_addr, _width, write) => { if (write) hits++; };
    state.behind = true;
    m.runUntil(1000);
    expect(hits).toBe(0);
    state.behind = false;
    m.runUntil(1000);
    expect(hits).toBe(1);
  });
});
