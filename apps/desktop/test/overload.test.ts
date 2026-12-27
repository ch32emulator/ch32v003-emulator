// M33 (faze/F13-ochrana-pred-zahlcenim.md): a window that does not keep up pauses the board and the user is asked. The metric and the
// limited console output alone; boards with a slow window: overload-board.test.ts, overload-exceptions.test.ts. All times are of a fake clock.
import type { EmuEvent } from '@ch32v003/core';
import { describe, expect, it } from 'vitest';
import { ConfirmTimes, GAP_MS, LATE_MS, LESS_OUTPUT, SETTLE_MS, WATCH_MS } from '../src/utility/overload';
import { WindowFeed } from '../src/utility/windowFeed';

type Console = Extract<EmuEvent, { type: 'console' }>;
type BoardState = Extract<EmuEvent, { type: 'boardState' }>;

describe('ConfirmTimes', () => {
  /** The emulator looks every 33 ms, the window confirms after `ms(sent)`; returns when it is called overloaded, or null. */
  function measure(ms: (sent: number) => number, until = 20_000, step = 33): number | null {
    const c = new ConfirmTimes(0);
    c.published(0);
    let due = ms(0);
    for (let t = step; t <= until; t += step) {
      if (due <= t) {
        c.confirmed();
        c.published(t);
        due = t + ms(t);
      }
      if (c.overloaded(t)) return t;
    }
    return null;
  }

  it('a window that is late all the time is noticed within 5 s, however late it is', () => {
    for (const ms of [LATE_MS + 100, 700, 1500, 3500, Infinity]) {
      const at = measure(() => ms);
      expect(at, `${ms} ms`).not.toBeNull();
      expect(at!, `${ms} ms`).toBeGreaterThan(SETTLE_MS);
      expect(at!, `${ms} ms`).toBeLessThan(5000);
    }
  });

  it('a window that is only slow, and one that is late once or now and then, are left alone', () => {
    expect(measure(() => 5)).toBeNull();
    expect(measure(() => LATE_MS - 50)).toBeNull();
    let once = false;
    expect(measure((sent) => (sent > 5000 && !once ? ((once = true), WATCH_MS - 200) : 5))).toBeNull();
    expect(measure((sent) => (sent % 2500 < 40 ? 900 : 5))).toBeNull();
  });

  it('the time a slow board computes is not the time of the window (R4)', () => {
    // every batch takes 700 ms, the window confirms at once: the emulator reads that only after the next batch
    const c = new ConfirmTimes(0);
    for (let t = 700; t < 30_000; t += 700) {
      expect(c.overloaded(t)).toBe(false);
      c.confirmed();
      c.published(t);
    }
  });

  it('after a jump of the clock (the computer slept) and after a restart it begins anew', () => {
    const c = new ConfirmTimes(0);
    c.published(0);
    let t = 0;
    const look = (ms: number): boolean[] => Array.from({ length: Math.floor(ms / 33) }, () => c.overloaded((t += 33)));
    expect(look(3500)).not.toContain(true);
    t += GAP_MS + 60_000;
    expect(look(3500)).not.toContain(true);
    c.restart(t);
    expect(look(3500)).not.toContain(true);
    expect(look(1000)).toContain(true);
  });
});

describe('less console output (R2)', () => {
  const output = (text: string, chipId = 'chip0', timeNs = 0): Console => ({ type: 'console', chipId, timeNs, bytes: new TextEncoder().encode(text) });
  const state = (running: boolean): EmuEvent => ({ type: 'boardState', running }) as BoardState;

  it('at most LESS_OUTPUT a second for all chips together, a quiet chip is not silenced, and a board that stops shows its last lines', async () => {
    let now = 0;
    const got: Array<{ at: number; e: Console }> = [];
    const f = new WindowFeed((e) => {
      if (e.type !== 'publication') return;
      for (const x of e.events) if (x.type === 'console') got.push({ at: now, e: x });
      seq = e.seq;
    }, () => now);
    let seq = 0;
    f.setLessOutput(true);
    let n = 0;
    for (now = 0; now < 5000; now += 33) {
      f.send(state(true));
      f.send(output(Array.from({ length: 100 }, () => `loud ${n++}\n`).join('')));
      if (n % 1000 === 0) f.send(output('quiet\n', 'b'));
      await Promise.resolve();
      f.confirm(seq);
    }
    const last = n - 1;
    f.send(state(false));
    await Promise.resolve();
    const text = (e: Console): string => new TextDecoder().decode(e.bytes);
    for (let s = 0; s < 5; s++) expect(got.filter((g) => g.at >= s * 1000 && g.at < (s + 1) * 1000).reduce((k, g) => k + g.e.bytes.length, 0)).toBeLessThanOrEqual(LESS_OUTPUT);
    // nothing is lost without a word: the lines shown and the lines skipped are all of them
    const loud = got.filter((g) => g.e.chipId === 'chip0');
    expect(loud.reduce((k, { e }) => k + (e.skipped?.lines ?? 0) + text(e).split('\n').length - 1, 0)).toBe(n);
    expect(text(loud.at(-1)!.e).endsWith(`loud ${last}\n`)).toBe(true);
    const quiet = got.filter((g) => g.e.chipId === 'b').map((g) => text(g.e)).join('');
    expect(quiet).toBe('quiet\n'.repeat(Math.floor(n / 1000)));
    expect(got.every((g) => g.e.chipId === 'chip0' || g.e.skipped === undefined)).toBe(true);
  });
});
