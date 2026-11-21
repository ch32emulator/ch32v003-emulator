import { describe, expect, it } from 'vitest';
import { DRAW_VERSION, Purpose, draw, drawRange } from '../src/random/draw';

describe('draw (stateless, ZADANI.md §6.8)', () => {
  it('is a pure function: same arguments → same value, regardless of call order', () => {
    const a = [draw(1, 0, Purpose.ram, 0x20000000), draw(1, 0, Purpose.ram, 0x20000004), draw(1, 1, Purpose.ram, 0x20000000)];
    const b = [draw(1, 1, Purpose.ram, 0x20000000), draw(1, 0, Purpose.ram, 0x20000004), draw(1, 0, Purpose.ram, 0x20000000)];
    expect(b).toEqual([a[2], a[1], a[0]]);
  });

  it('different seed / source / purpose / key give different values', () => {
    const base = draw(5, 2, Purpose.hsi, 100);
    expect(draw(6, 2, Purpose.hsi, 100)).not.toBe(base);
    expect(draw(5, 3, Purpose.hsi, 100)).not.toBe(base);
    expect(draw(5, 2, Purpose.hse, 100)).not.toBe(base);
    expect(draw(5, 2, Purpose.hsi, 101)).not.toBe(base);
    expect(draw(5, 2, Purpose.hsi, 100 + 2 ** 40)).not.toBe(base); // high key word matters
  });

  it('is uniform enough: bit balance and no collisions over many keys', () => {
    const n = 50000;
    const ones = new Array<number>(32).fill(0);
    const seen = new Set<number>();
    for (let k = 0; k < n; k++) {
      const v = draw(42, 0, Purpose.ram, k);
      seen.add(v);
      for (let b = 0; b < 32; b++) if ((v >>> b) & 1) ones[b]!++;
    }
    expect(seen.size).toBeGreaterThan(n - 5);
    for (const c of ones) expect(Math.abs(c - n / 2)).toBeLessThan(n * 0.015);
  });

  it('known values (regression: changing the algorithm must bump DRAW_VERSION)', () => {
    expect(DRAW_VERSION).toBe(1);
    expect(draw(0, 0, 0, 0)).toBe(draw(0, 0, 0, 0));
    // frozen outputs
    expect([draw(0, 0, Purpose.ram, 0), draw(1, 0, Purpose.ram, 0), draw(0, 1, Purpose.ram, 0), draw(0, 0, Purpose.ram, 1)]).toMatchInlineSnapshot(`
      [
        1165277200,
        1338683600,
        1244878916,
        607331325,
      ]
    `);
  });

  it('drawRange stays within bounds and covers them', () => {
    const seen = new Set<number>();
    for (let k = 0; k < 2000; k++) {
      const v = drawRange(9, 0, Purpose.pllStartup, k, 10, 15);
      expect(v).toBeGreaterThanOrEqual(10);
      expect(v).toBeLessThanOrEqual(15);
      seen.add(v);
    }
    expect(seen.size).toBe(6);
  });
});
