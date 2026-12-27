// M33 (faze/F13-ochrana-pred-zahlcenim.md): the board is paused, the question names the causes, and the answers do what they say (R1, R2, R5).
import type { EmuEvent } from '@ch32v003/core';
import { describe, expect, it } from 'vitest';
import { LESS_OUTPUT } from '../src/utility/overload';
import { NOTICED_MS, generatorBoard, generatorExample, start } from './slowWindow';

describe('a board that is too busy for the window', () => {
  it('is paused within 5 s, and the question names the chip and the component; nothing is halted', async () => {
    // a millisecond of the board takes 8: 250 edges and 250 lines a second
    const t = start(generatorBoard(), 700, 8);
    t.send({ type: 'run' });
    await t.run(NOTICED_MS, () => t.question() !== undefined);
    expect(t.question()).toBeDefined();
    expect(t.running()).toBe(false);
    const causes = t.question()!;
    expect(causes.map((c) => c.kind).sort()).toEqual(['component', 'console']);
    expect(causes).toContainEqual(expect.objectContaining({ kind: 'console', chipId: 'chip0' }));
    expect(causes).toContainEqual(expect.objectContaining({ kind: 'component', id: 'gen', component: 'generator' }));
    const gen = causes.find((c) => c.kind === 'component')!;
    expect(gen.changes).toBeGreaterThan(220);
    expect(gen.changes).toBeLessThan(280);
    // R5: only the loop stands
    expect(t.host.controller.board.holds()).toEqual([]);
    expect(t.host.controller.chipState('chip0').state).not.toBe('halted');
    await t.run(2000);
    expect(t.shown()).toMatchObject({ running: false, overload: causes });
    // a window that is opened now gets the question, too
    const other: EmuEvent[] = [];
    t.host.connect((e) => other.push(e), 'other').receive({ type: 'refresh' });
    await Promise.resolve();
    expect(JSON.stringify(other)).toContain('"overload":');
  }, 60_000);

  it('Continue goes on and does not ask again until the board is built again (R1)', async () => {
    const t = start(generatorBoard(), 700);
    t.send({ type: 'run' });
    await t.run(NOTICED_MS, () => t.question() !== undefined);
    t.send({ type: 'overloadAnswer', answer: 'continue' });
    expect(t.question()).toBeUndefined();
    expect(t.running()).toBe(true);
    t.send({ type: 'overloadAnswer', answer: 'pause' }); // from another window, too late
    await t.run(8000);
    expect(t.running()).toBe(true);
    t.send({ type: 'pause' });
    t.send({ type: 'run' });
    await t.run(6000);
    expect(t.running()).toBe(true);
    t.send({ type: 'setPart', chipId: 'chip0', part: 'CH32V003F4U6' }); // builds the board again, as Apply does
    t.send({ type: 'run' });
    await t.run(NOTICED_MS, () => t.question() !== undefined);
    expect(t.question()).toBeDefined();
  }, 60_000);

  it.each(['continue', 'lessOutput'] as const)('after "%s", opening the same example asks again', async (answer) => {
    const t = start(generatorBoard(), 700);
    const { board, firmware } = generatorExample();
    for (let i = 0; i < 3; i++) {
      t.send({ type: 'openBoard', board, firmware });
      t.send({ type: 'run' });
      await t.run(NOTICED_MS, () => t.question() !== undefined);
      expect(t.question(), `opened for the ${i + 1}. time`).toBeDefined();
      t.send({ type: 'overloadAnswer', answer });
      await t.run(1000);
      expect(t.running()).toBe(true);
    }
  }, 60_000);

  it('Leave it paused is a pause like any other; the next Run asks again', async () => {
    const t = start(generatorBoard(), 700);
    t.send({ type: 'run' });
    await t.run(NOTICED_MS, () => t.question() !== undefined);
    t.send({ type: 'overloadAnswer', answer: 'pause' });
    expect(t.question()).toBeUndefined();
    expect(t.host.controller.chipState('chip0').state).toBe('halted');
    await t.run(3000);
    expect(t.running()).toBe(false);
    t.send({ type: 'run' });
    await t.run(1500);
    expect(t.running()).toBe(true); // what was measured before does not count
    await t.run(NOTICED_MS, () => t.question() !== undefined);
    expect(t.question()).toBeDefined();
  }, 60_000);

  it('with less console output the window gets little of it, the program prints as much as before', async () => {
    const t = start(generatorBoard(), 700, 8);
    t.send({ type: 'run' });
    await t.run(NOTICED_MS, () => t.question() !== undefined);
    t.send({ type: 'overloadAnswer', answer: 'lessOutput' });
    await t.run(1000);
    const from = t.clock.wallNow();
    await t.run(3000);
    expect(t.running()).toBe(true);
    const console = t.seen.flatMap(({ at, event }) => (at > from && event.type === 'console' ? [event] : []));
    const bytes = console.reduce((n, e) => n + e.bytes.length, 0);
    expect(bytes).toBeGreaterThan(0);
    expect(bytes).toBeLessThanOrEqual(4 * LESS_OUTPUT);
    expect(console.some((e) => (e.skipped?.lines ?? 0) > 100)).toBe(true);
  }, 60_000);
});
