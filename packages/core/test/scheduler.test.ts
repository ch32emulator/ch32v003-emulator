import { describe, expect, it } from 'vitest';
import { Scheduler } from '../src/scheduler/scheduler';

describe('Scheduler', () => {
  it('runs events ordered by (cycle, insertion order)', () => {
    const s = new Scheduler();
    const log: string[] = [];
    s.setHandler(1, (c, t, p) => log.push(`${c}:${t}:${p}`));
    s.schedule(30, 1, 1, 100);
    s.schedule(10, 1, 2, 200);
    s.schedule(10, 1, 3, 300);
    s.schedule(20, 1, 4, 400);
    expect(s.nextCycle).toBe(10);
    s.runDue(25);
    expect(log).toEqual(['10:2:200', '10:3:300', '20:4:400']);
    expect(s.nextCycle).toBe(30);
    s.runDue(30);
    expect(log).toHaveLength(4);
    expect(s.nextCycle).toBe(Infinity);
  });

  it('grows beyond the initial capacity and keeps heap order for many events', () => {
    const s = new Scheduler();
    const seen: number[] = [];
    s.setHandler(1, (c) => seen.push(c));
    const cycles: number[] = [];
    let x = 12345;
    for (let i = 0; i < 1000; i++) {
      x = (Math.imul(x, 1103515245) + 12345) >>> 0;
      cycles.push(x % 10000);
      s.schedule(cycles[i]!, 1);
    }
    s.runDue(1e9);
    expect(seen).toEqual([...cycles].sort((a, b) => a - b));
  });

  it('cancel removes events by kind (and target)', () => {
    const s = new Scheduler();
    const log: number[] = [];
    s.setHandler(1, (_c, t) => log.push(t));
    s.setHandler(2, (_c, t) => log.push(100 + t));
    s.schedule(5, 1, 1);
    s.schedule(6, 1, 2);
    s.schedule(7, 2, 1);
    expect(s.cancel(1, 2)).toBe(1);
    s.runDue(10);
    expect(log).toEqual([1, 101]);
    s.schedule(1, 1, 7);
    s.schedule(2, 1, 8);
    expect(s.cancel(1)).toBe(2);
    expect(s.size).toBe(0);
    expect(s.nextCycle).toBe(Infinity);
  });

  it('handlers may schedule events (also for the same cycle)', () => {
    const s = new Scheduler();
    const log: string[] = [];
    s.setHandler(1, (c) => {
      log.push(`a${c}`);
      s.schedule(c, 2);
      s.schedule(c + 5, 2);
    });
    s.setHandler(2, (c) => log.push(`b${c}`));
    s.schedule(3, 1);
    s.runDue(3);
    expect(log).toEqual(['a3', 'b3']);
    s.runDue(10);
    expect(log).toEqual(['a3', 'b3', 'b8']);
  });

  it('save/load: a restored queue behaves identically (events are plain data)', () => {
    const make = () => {
      const s = new Scheduler();
      const log: string[] = [];
      s.setHandler(1, (c, t, p) => log.push(`${c}:${t}:${p}`));
      return { s, log };
    };
    const a = make();
    for (let i = 0; i < 100; i++) a.s.schedule((i * 37) % 50, 1, i, i * 2);
    a.s.runDue(20);
    const state = JSON.parse(JSON.stringify(a.s.saveState())); // survives a JSON round trip
    const b = make();
    b.s.loadState(state);
    a.log.length = 0;
    a.s.schedule(33, 1, 999, 0); // insertion numbers continue identically
    b.s.schedule(33, 1, 999, 0);
    a.s.runDue(1000);
    b.s.runDue(1000);
    expect(b.log).toEqual(a.log);
    expect(b.s.nextCycle).toBe(Infinity);
  });

  it('a missing handler is an error, not silent', () => {
    const s = new Scheduler();
    s.schedule(1, 9);
    expect(() => s.runDue(1)).toThrow(/no handler/);
  });

  it('nextCycle is the next event that has not run while one runDue goes through several events (Q-028)', () => {
    const s = new Scheduler();
    const seen: Array<[number, number]> = [];
    s.setHandler(1, () => {});
    s.setHandler(2, () => {});
    // the sync check runs before the handler of its event and asks for the progress of the chip, which uses `nextCycle`
    s.setSyncCheck(2, (c) => {
      seen.push([c, s.nextCycle]);
      return false;
    });
    s.schedule(4, 1);
    s.schedule(5, 2);
    s.schedule(9, 1);
    s.runDue(10);
    expect(seen).toEqual([[5, 5]]);
    expect(s.nextCycle).toBe(Infinity);
  });
});
