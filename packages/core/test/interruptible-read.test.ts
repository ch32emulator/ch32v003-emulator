// Interruptible peripheral reads (ZADANI.md §5.4 last bullet, §5.12): a peripheral may ask
// the board to synchronize BEFORE any side effect of a read; the instruction is then not
// completed (no rd write, no PC advance, no cycles, no read side effect) and `runUntil`
// returns `needSync`. After the board has caught up, the instruction runs again.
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
  m.bus.writeFlashDirect(0, wordsToBytes([...li(15, 0x4000_0000), addi(11, 0, 55), encode(readOp, 11, 15, 0, 0), addi(12, 0, 9), ebreak()]));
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
    m.bus.writeFlashDirect(0, wordsToBytes([...li(15, 0x4000_0000), addi(10, 0, 7), sw(10, 15, 0), encode(Op.LW, 11, 0, 0, 0x40), ebreak()]));
    expect(m.runUntil(1000).reason).toBe('halted');
    expect(p.syncChecks).toBe(0);
    expect(p.writes).toBe(1);
  });

  it('a peripheral without the hook reads as before', () => {
    const m = new Machine({ timing: { model: 'instruction' } });
    const p = new TestPeripheral();
    p.regs[0] = 5;
    m.bus.addPeripheral(p);
    m.bus.writeFlashDirect(0, wordsToBytes([...li(15, 0x4000_0000), encode(Op.LW, 11, 15, 0, 0), ebreak()]));
    m.runUntil(100);
    expect(m.cpu.regs[11]).toBe(5);
  });
});
