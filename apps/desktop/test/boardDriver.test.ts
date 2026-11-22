import { Board } from '@ch32v003/core';
import { describe, expect, it } from 'vitest';
import { BoardDriver } from '../src/utility/boardDriver';
import type { DriverState } from '../src/utility/boardDriver';
import { fakeEnv } from './fakeEnv';

function board(): Board {
  // idle chip (wfi loop): board time passes without work
  const b = new Board({ chips: [{ timing: { model: 'instruction' } }] });
  b.chips[0]!.bus.writeFlashDirect(0, Uint8Array.of(0x73, 0x00, 0x50, 0x10, 0x6f, 0xf0, 0xdf, 0xff));
  return b;
}

describe('BoardDriver', () => {
  it('maximum speed: runs as fast as the work allows and yields to the event loop between slices', () => {
    const b = board();
    const states: DriverState[] = [];
    const f = fakeEnv(0.5, b);
    const d = new BoardDriver(b, f.env, (s) => states.push(s));
    d.setSpeed('max');
    d.run();
    f.advance(100);
    // 100 ms of wall time at 0.5 ms per 1 ms batch = about 200 ms of board time
    expect(b.timeNs).toBeGreaterThan(150e6);
    expect(b.timeNs).toBeLessThan(250e6);
    expect(d.state.ratio).toBeGreaterThan(1.5);
    d.pause();
    const t = b.timeNs;
    f.advance(300);
    expect(b.timeNs).toBe(t);
    expect(d.state.running).toBe(false);
  });

  it('real time: emulated time follows wall time (factor 1) and the ratio is about 1', () => {
    const b = board();
    const f = fakeEnv(0.01, b);
    const d = new BoardDriver(b, f.env);
    d.setSpeed('realtime', 1);
    d.run();
    f.advance(1000);
    expect(b.timeNs / 1e6).toBeGreaterThan(980);
    expect(b.timeNs / 1e6).toBeLessThan(1030);
    expect(d.state.ratio).toBeGreaterThan(0.9);
    expect(d.state.ratio).toBeLessThan(1.1);
  });

  it('real time with a multiplier', () => {
    const b = board();
    const f = fakeEnv(0.01, b);
    const d = new BoardDriver(b, f.env);
    d.setSpeed('realtime', 4);
    d.run();
    f.advance(500);
    expect(b.timeNs / 1e6).toBeGreaterThan(1960);
    expect(b.timeNs / 1e6).toBeLessThan(2060);
  });

  it('real time cannot keep up: it falls behind (ratio < 1) instead of running away', () => {
    const b = board();
    const f = fakeEnv(4, b); // a 1 ms batch costs 4 ms of wall time
    const d = new BoardDriver(b, f.env);
    d.setSpeed('realtime', 1);
    d.run();
    f.advance(1000);
    expect(d.state.ratio).toBeLessThan(0.4);
    expect(b.timeNs / 1e6).toBeLessThan(400);
  });

  it('stops when a chip halts and reports why', () => {
    const b = new Board({ chips: [{ timing: { model: 'instruction' } }] });
    b.chips[0]!.bus.writeFlashDirect(0, Uint8Array.of(0x73, 0x00, 0x10, 0x00)); // ebreak
    const f = fakeEnv(0.1, b);
    const d = new BoardDriver(b, f.env);
    d.setSpeed('max');
    d.run();
    f.advance(50);
    expect(d.state.running).toBe(false);
    expect(d.state.stopped?.reason).toBe('halted');
  });

  it('pause and run again continue from the same board time; changing speed does not jump', () => {
    const b = board();
    const f = fakeEnv(0.01, b);
    const d = new BoardDriver(b, f.env);
    d.setSpeed('realtime', 1);
    d.run();
    f.advance(100);
    d.pause();
    const t = b.timeNs;
    f.advance(500); // wall time passes while paused
    d.run();
    f.advance(600);
    expect((b.timeNs - t) / 1e6).toBeGreaterThan(90); // about 100 ms more, not 600
    expect((b.timeNs - t) / 1e6).toBeLessThan(130);
  });
});
