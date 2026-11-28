// Interruptible INDR read (ZADANI.md §5.4, §6.4 pravidlo 1): while another driver of the pin's net has not yet
// executed everything with a smaller key, the read does not happen (no register written, pc unchanged, no cycles,
// no side effects) and the chip asks the board to synchronize; afterwards the instruction runs again and reads
// the right value. M4 covers it with an artificial driver "behind" (the board's lockstep scheduler: M8).
import { describe, expect, it } from 'vitest';
import { Machine } from '../src/machine';
import type { NetDriver } from '../src/nets/driver';
import { Drive, History, compareKeys } from '../src/nets/history';
import { NetSet } from '../src/nets/netset';
import { addi, ebreak, li, lw, wordsToBytes } from './helpers/asm';
import { w32 } from './helpers/machine';

class BehindDriver implements NetDriver {
  id = -1;
  readonly history = new History();
  constructor(
    readonly name: string,
    readonly source: number,
    public progress: [number, number, number],
  ) {}
  stateAt(t: number, i: number, s: number): number {
    return this.history.stateAt(t, i, s);
  }
  validAt(t: number, i: number, s: number): boolean {
    return compareKeys(this.progress[0], this.progress[1], this.progress[2], t, i, s) >= 0;
  }
  nextChangeAtOrAfter(): number {
    return Infinity;
  }
  coveredUntilNs(): number {
    return this.progress[0];
  }
  forEachChange(): void {}
  trim(): void {}
}

const GPIOD = 0x40011400;
// a0 = GPIOD; a1 = INDR; ebreak
const PROGRAM = [...li(10, GPIOD), addi(11, 0, 0x55), lw(11, 10, 8), ebreak()];

function setup(chipIndex: number, driverIndex: number) {
  const nets = new NetSet();
  const m = new Machine({ timing: { model: 'instruction' }, ramInit: { mode: 'zero' }, index: chipIndex, debuggerAttached: true }, { nets });
  m.bus.writeFlashDirect(0, wordsToBytes(PROGRAM));
  w32(m, 0x40021018, 1 << 5);
  const drv = new BehindDriver('artificial', driverIndex, [0, driverIndex, 0]);
  nets.attach(nets.pinNet(chipIndex, 'PD3'), drv);
  return { m, drv, nets };
}

describe('INDR read with a driver behind', () => {
  it('needSync: nothing is read or changed; after the driver caught up the instruction runs again with the right value', () => {
    const { m, drv, nets } = setup(0, 5);
    m.cpu.cycles = 1000;
    const r = m.runUntil(m.cpu.cycles + 100);
    expect(r.reason).toBe('needSync');
    if (r.reason !== 'needSync') throw new Error('unreachable');
    expect(r.netId).toBe(nets.pinNet(0, 'PD3').id);
    const lwPc = 4 * (PROGRAM.length - 2) + (PROGRAM.length > 4 ? 0 : 0);
    expect(m.cpu.pc).toBe(lwPc);
    expect(m.cpu.regs[11]).toBe(0x55); // rd not written
    const cyclesAtSync = m.cpu.cycles;
    expect(r.timeNs).toBe(m.time.timeOf(cyclesAtSync));
    expect(m.runUntil(m.cpu.cycles + 100).reason).toBe('needSync'); // asking again changes nothing
    expect(m.cpu.cycles).toBe(cyclesAtSync);
    expect(m.cpu.pc).toBe(lwPc);
    // the driver catches up and meanwhile pulled PD3 high strongly at a time before the read
    drv.history.append(r.timeNs - 100, 5, 0, Drive.HIGH);
    drv.progress = [r.timeNs + 1, 5, 0];
    expect(m.runUntil(m.cpu.cycles + 100)).toEqual({ reason: 'halted', haltReason: 2 });
    expect(m.cpu.regs[11] & 8).toBe(8); // PD3 reads high
  });

  it('equal time and a lower index that has not run its instruction yet also blocks the read (the equality case)', () => {
    const { m, drv } = setup(1, 0); // chip index 1, the artificial driver has index 0
    m.cpu.cycles = 500;
    const r = m.runUntil(m.cpu.cycles + 100);
    expect(r.reason).toBe('needSync');
    if (r.reason !== 'needSync') throw new Error('unreachable');
    // the driver stands at key (t, 0, 0) with the SAME time as the read at (t, 1, seq): still blocked
    drv.progress = [r.timeNs, 0, 0];
    expect(m.runUntil(m.cpu.cycles + 100).reason).toBe('needSync');
    // having executed its instruction at t, its key moves on (to a later time): the read may go on
    drv.progress = [r.timeNs + 1, 0, 0];
    expect(m.runUntil(m.cpu.cycles + 100).reason).toBe('halted');
  });

  it('a driver with a HIGHER index at the same time does not block (it is not smaller than the reader)', () => {
    const { m } = setup(0, 3);
    const nets = m.nets;
    const behind = nets.pinNet(0, 'PD3').drivers.find((d) => d.name === 'artificial') as BehindDriver;
    behind.progress = [0, 3, 0]; // far behind in time: blocks
    m.cpu.cycles = 100;
    expect(m.runUntil(m.cpu.cycles + 50).reason).toBe('needSync');
    // at time t exactly, with its key (t, 3, 0) ≥ the reader's key (t, 0, 0): valid
    behind.progress = [m.time.timeOf(m.cpu.cycles), 3, 0];
    expect(m.runUntil(m.cpu.cycles + 50).reason).toBe('halted');
  });

  it('only INDR reads check the nets: a write never needs synchronization, reads of other registers neither', () => {
    const { m } = setup(0, 5);
    m.cpu.cycles = 1000;
    expect(m.bus.read(GPIOD + 0x0c, 4)).toBe(0); // OUTDR
    expect(m.bus.status).toBe(0);
    m.bus.write(GPIOD + 0x0c, 4, 1);
    expect(m.bus.status).toBe(0);
    m.bus.read(GPIOD + 0x08, 4);
    expect(m.bus.status).toBe(2); // NEED_SYNC
  });
});
