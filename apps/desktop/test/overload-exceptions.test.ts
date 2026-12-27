// M33 (faze/F13-ochrana-pred-zahlcenim.md): when a slow window is not measured, and that a pause does not change the result of the emulation.
import type { Board } from '@ch32v003/core';
import { describe, expect, it } from 'vitest';
import { generatorBoard, start } from './slowWindow';

describe('when the window is not measured', () => {
  it('the setting switches the question off (R3)', async () => {
    const t = start(generatorBoard(), 700);
    t.send({ type: 'askWhenBusy', enabled: false });
    t.send({ type: 'run' });
    await t.run(7000);
    expect(t.running()).toBe(true);
    t.send({ type: 'askWhenBusy', enabled: true });
    await t.run(1000, () => t.question() !== undefined);
    expect(t.question()).toBeDefined();
  }, 60_000);

  it('a hidden window is not measured; when it comes back it has time to catch up', async () => {
    const t = start(generatorBoard(), 1200);
    t.send({ type: 'windowVisible', visible: false });
    t.send({ type: 'run' });
    await t.run(8000);
    expect(t.running()).toBe(true);
    t.slow.ms = 5;
    t.send({ type: 'windowVisible', visible: true });
    await t.run(6000);
    expect(t.running()).toBe(true);
  }, 60_000);

  it('a board that stands (a breakpoint) and a computer that slept raise no question', async () => {
    const t = start(generatorBoard(), 700);
    const board = t.host.controller.board;
    t.send({ type: 'run' });
    await t.run(1500);
    board.chip('chip0').debug.addBreakpoint(board.chip('chip0').symbolAddress('main')!);
    t.send({ type: 'reset' });
    t.send({ type: 'run' });
    await t.run(2000);
    expect(t.host.controller.boardState().stopped).toBe('halted');
    await t.run(10_000);
    expect(t.question()).toBeUndefined();
    // the sleep: the clock is an hour further at the next look, the window fast
    t.slow.ms = 5;
    board.chip('chip0').debug.removeBreakpoint(board.chip('chip0').symbolAddress('main')!);
    t.send({ type: 'run' });
    await t.run(2000);
    t.slow.ms = 400; // the window sleeps, too: what it works on is confirmed after the wake-up
    await t.run(1000);
    t.slow.ms = 5;
    t.clock.sleep(3_600_000);
    await t.run(5000);
    expect(t.running()).toBe(true);
    expect(t.question()).toBeUndefined();
  }, 60_000);

  it('the same run with pauses and without them ends in the same state', async () => {
    const END = 300;
    const t = start(generatorBoard(), 700, 20);
    t.send({ type: 'setSpeed', mode: 'max' });
    t.send({ type: 'run' });
    const board = t.host.controller.board;
    const batches = (b: Board): number => Math.round(b.timeNs / 1e6);
    let asked = 0;
    while (batches(board) < END) {
      await t.run(5, () => batches(board) >= END);
      if (t.question() === undefined) continue;
      asked++;
      await t.run(1000);
      t.send({ type: 'run' }); // goes on like Continue, but asks again
    }
    expect(asked).toBeGreaterThan(0);
    t.host.controller.driver.pause();
    const plain = generatorBoard().board;
    while (plain.timeNs < board.timeNs) plain.runBatch();
    expect(plain.timeNs).toBe(board.timeNs);
    expect(JSON.stringify(board.journal)).toBe(JSON.stringify(plain.journal));
    const state = (b: Board): string => JSON.stringify([b.saveState(), b.nets.waveform(b.nets.net('IN')!, 0, b.timeNs)]);
    expect(state(board) === state(plain)).toBe(true); // (the text would fill the report)
  }, 60_000);
});
