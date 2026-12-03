// M14: the rest of the RCC (TRM chapter 3; ZADANI.md §8.1, §8.6, §6.8; A-047): HSE bypass, the clock security system, the clock output MCO, the LSI that the IWDG forces on,
// the variation of the HSE frequency and start-up time.
import { describe, expect, it } from 'vitest';
import { Board } from '../src/board/board';
import type { BoardConfig } from '../src/board/board';
import type { Machine } from '../src/machine';

const RCC = 0x40021000;
const GPIOC = 0x40011000;
const HSION = 1;
const HSEON = 1 << 16;
const HSERDY = 1 << 17;
const HSEBYP = 1 << 18;
const CSSON = 1 << 19;
const PLLON = 1 << 24;
const PLLRDY = 1 << 25;
const US = 1000;
const MS = 1_000_000;

function chip(o: { clock?: object; nets?: BoardConfig['nets']; components?: BoardConfig['components']; seed?: number; profile?: 'dev' | 'standalone'; variations?: BoardConfig['variations'] } = {}) {
  const board = new Board({
    chips: [{ chipId: 'c', timing: { model: 'instruction' as const }, ramInit: { mode: 'zero' as const }, clock: { hsiHz: 24_000_000, hseHz: 8_000_000, hseAvailable: true, ...(o.clock ?? {}) } }],
    nets: o.nets ?? [],
    components: o.components ?? [],
    ...(o.seed !== undefined ? { seed: o.seed } : {}),
    ...(o.profile ? { profile: o.profile } : {}),
    ...(o.variations !== undefined ? { variations: o.variations } : {}),
  });
  const m = board.chips[0]!;
  m.bus.writeFlashDirect(0, Uint8Array.of(0x6f, 0, 0, 0)); // j .
  return {
    board,
    m,
    w: (a: number, v: number) => m.bus.write(a, 4, v),
    pk: (a: number) => m.bus.peek(a, 4) >>> 0,
    run: (ns: number) => void board.runUntilTime(Math.round(board.timeNs + ns)),
  };
}
type C = ReturnType<typeof chip>;

/** HSE on, wait for HSERDY. */
function hseOn(c: C): void {
  c.w(RCC, c.pk(RCC) | HSEON);
  c.run(3 * MS);
  expect(c.pk(RCC) & HSERDY).toBe(HSERDY);
}

describe('HSE: crystal and bypass (TRM 3.3.2)', () => {
  it('a crystal is ready after its start-up time (2 ms); an external clock (HSEBYP, written with HSEON = 0) after 6 HSE cycles', () => {
    const x = chip();
    x.w(RCC, x.pk(RCC) | HSEON);
    x.run(1900 * US);
    expect(x.pk(RCC) & HSERDY).toBe(0);
    x.run(200 * US);
    expect(x.pk(RCC) & HSERDY).toBe(HSERDY);
    const b = chip();
    b.w(RCC, b.pk(RCC) | HSEBYP);
    b.w(RCC, b.pk(RCC) | HSEON);
    expect(b.pk(RCC) & HSEBYP).toBe(HSEBYP);
    b.run(2 * US); // 6 cycles of 8 MHz = 750 ns
    expect(b.pk(RCC) & HSERDY).toBe(HSERDY);
  });

  it('HSEBYP written while the HSE is on is ignored (warning); a board without an oscillator never gets HSERDY, bypass or not', () => {
    const c = chip();
    hseOn(c);
    c.w(RCC, c.pk(RCC) | HSEBYP);
    expect(c.pk(RCC) & HSEBYP).toBe(0);
    c.run(US);
    expect(c.board.warnings().some((x) => x.id === 'W-RCC-HSEBYP')).toBe(true);
    const n = chip({ clock: { hseAvailable: false } });
    n.w(RCC, n.pk(RCC) | HSEBYP);
    n.w(RCC, n.pk(RCC) | HSEON);
    n.run(5 * MS);
    expect(n.pk(RCC) & HSERDY).toBe(0);
  });
});

describe('clock security system (TRM 3.3.6)', () => {
  /** The NMI was requested: still pending, or already taken. */
  const nmi = (c: C): boolean => c.m.pfic.isPending(2) || c.m.cpu.irqEntries > 0;

  it('HSE as the system clock: its failure switches to the HSI, turns the HSE (and the PLL) off, sets CSSF and requests the NMI; CSSC clears the flag', () => {
    const c = chip();
    hseOn(c);
    c.w(RCC, c.pk(RCC) | CSSON);
    c.w(RCC + 4, 1); // SW = HSE
    expect(c.pk(RCC + 4) & 0xc).toBe(0x4);
    expect(c.m.rcc.hclkHz()).toBe(8_000_000);
    c.board.failHse('c');
    expect(c.pk(RCC + 4) & 0xf).toBe(0); // SW = SWS = HSI
    expect(c.pk(RCC) & (HSEON | HSERDY | PLLON)).toBe(0);
    expect(c.pk(RCC) & HSION).toBe(HSION);
    expect(c.m.rcc.hclkHz()).toBe(24_000_000);
    expect(c.pk(RCC + 8) & (1 << 7)).toBe(1 << 7); // CSSF
    expect(nmi(c)).toBe(true);
    c.w(RCC + 8, 1 << 23); // CSSC
    expect(c.pk(RCC + 8) & (1 << 7)).toBe(0);
    expect(c.board.journal.filter((j) => j.kind === 'hseFail').length).toBe(1);
  });

  it('HSE → PLL → system clock: the failure turns the PLL off as well and goes back to the HSI', () => {
    const c = chip();
    hseOn(c);
    c.w(RCC, c.pk(RCC) | CSSON);
    c.w(RCC + 4, 1 << 16); // PLLSRC = HSE
    c.w(RCC, c.pk(RCC) | PLLON);
    c.run(300 * US);
    expect(c.pk(RCC) & PLLRDY).toBe(PLLRDY);
    c.w(RCC + 4, (1 << 16) | 2);
    expect(c.m.rcc.hclkHz()).toBe(16_000_000);
    c.board.failHse('c');
    expect(c.pk(RCC + 4) & 0xf).toBe(0);
    expect(c.pk(RCC) & (PLLON | PLLRDY | HSEON)).toBe(0);
    expect(c.m.rcc.hclkHz()).toBe(24_000_000);
  });

  it('the HSE is not the system clock: only the HSE goes off (NMI and CSSF as well); without CSSON just HSERDY drops, with a warning', () => {
    const c = chip();
    hseOn(c);
    c.w(RCC, c.pk(RCC) | CSSON);
    c.board.failHse('c');
    expect(c.pk(RCC + 4) & 0xf).toBe(0);
    expect(c.pk(RCC) & (HSEON | HSERDY)).toBe(0);
    expect(nmi(c)).toBe(true);
    const d = chip();
    hseOn(d);
    d.board.failHse('c');
    d.run(US);
    expect(d.pk(RCC) & (HSEON | HSERDY)).toBe(0);
    expect(d.pk(RCC + 8) & (1 << 7)).toBe(0);
    expect(d.board.warnings().some((x) => x.id === 'W-RCC-HSEFAIL')).toBe(true);
    chip().board.failHse('c'); // the HSE is off: nothing happens
  });
});

describe('MCO on PC4 (TRM 3.3.5.4, A-047)', () => {
  /** The frequency on the net `n` from the edges in the window [t, t + 2 µs). */
  function hz(c: C, t: number): number {
    const w = c.board.nets.waveform(c.board.nets.net('MCO')!, t, t + 2000);
    return (w.length - 1) / 2 / 2e-6; // edges per window → Hz (two edges per period)
  }
  const mco = (c: C, sel: number): void => c.w(RCC + 4, (c.pk(RCC + 4) & ~(7 << 24)) | (sel << 24));
  const pin = (c: C): void => {
    c.w(RCC + 0x18, 1 << 4); // IOPCEN
    c.w(GPIOC, (0x44444444 & ~(0xf << 16)) | (0b1011 << 16)); // PC4: AF push-pull, 50 MHz
  };
  const setup = (): C => chip({ nets: [{ id: 'MCO', pins: ['c.PC4', 'pu.a'] }], components: [{ id: 'pu', type: 'pullup' }] });

  it('SYSCLK, HSI, HSE and the PLL output (twice its input) appear on the pin with their frequencies; MCO = 0xx is silent', () => {
    const c = setup();
    pin(c);
    c.run(10 * US);
    expect(hz(c, 5 * US)).toBe(0);
    mco(c, 4); // SYSCLK = HSI 24 MHz
    c.run(10 * US);
    expect(hz(c, c.board.timeNs - 4 * US)).toBeCloseTo(24e6, -6);
    mco(c, 5);
    c.run(10 * US);
    expect(hz(c, c.board.timeNs - 4 * US)).toBeCloseTo(24e6, -6);
    mco(c, 6); // the HSE is not running: silent
    c.run(10 * US);
    expect(hz(c, c.board.timeNs - 4 * US)).toBe(0);
    hseOn(c);
    c.run(10 * US);
    expect(hz(c, c.board.timeNs - 4 * US)).toBeCloseTo(8e6, -6);
    mco(c, 7); // the PLL is not running
    c.run(10 * US);
    expect(hz(c, c.board.timeNs - 4 * US)).toBe(0);
    c.w(RCC, c.pk(RCC) | PLLON);
    c.run(300 * US);
    expect(hz(c, c.board.timeNs - 4 * US)).toBeCloseTo(48e6, -6); // the HSI (24 MHz) doubled
    mco(c, 3); // 0xx: nothing
    c.run(10 * US);
    expect(hz(c, c.board.timeNs - 4 * US)).toBe(0);
    expect(c.board.warnings().filter((x) => x.id === 'W-GPIO-AF')).toEqual([]);
  });

  it('the pin must be an alternate-function push-pull output; the signal follows a change of the system clock, the first half period is high', () => {
    const c = setup();
    c.w(RCC + 0x18, 1 << 4);
    mco(c, 4);
    c.run(10 * US);
    expect(hz(c, c.board.timeNs - 4 * US)).toBe(0); // PC4 is still a floating input
    pin(c);
    const t0 = c.board.timeNs;
    c.run(10 * US);
    const w = c.board.nets.waveform(c.board.nets.net('MCO')!, t0, t0 + 1000);
    expect(w[1]!.code & 1).toBe(0); // the first half period is high: the first edge falls
    expect(hz(c, c.board.timeNs - 4 * US)).toBeCloseTo(24e6, -6);
    c.w(RCC + 4, c.pk(RCC + 4) | (1 << 4)); // HPRE = /2 (SYSCLK stays 24 MHz: the MCO shows SYSCLK, not HCLK)
    c.run(10 * US);
    expect(hz(c, c.board.timeNs - 4 * US)).toBeCloseTo(24e6, -6);
  });
});

describe('the LSI and the IWDG (TRM 3.3.5.3)', () => {
  it('the LSI is switched on by the IWDG start and cannot be turned off until a reset', () => {
    const c = chip();
    c.w(0x40003000, 0xcccc);
    expect(c.pk(RCC + 0x24) & 1).toBe(1);
    c.w(RCC + 0x24, 0);
    expect(c.pk(RCC + 0x24) & 1).toBe(1);
    c.run(200 * US);
    expect(c.pk(RCC + 0x24) & 2).toBe(2); // LSIRDY
    c.m.resetChip('software'); // a reset starts over: the watchdog is stopped again
    c.w(RCC + 0x24, 0);
    expect(c.pk(RCC + 0x24) & 1).toBe(0);
  });
});

describe('variations of the HSE (§6.8, A-028, A-047)', () => {
  const hseHz = (seed: number, extra: object = {}, variations: BoardConfig['variations'] = true): number =>
    chip({ seed, profile: 'standalone', variations, clock: { hseHz: 8_000_000, ...extra } }).m.rcc.clock.hseHz;

  it('the HSE of a chip is drawn once at power-on within the tolerance of the crystal (default ±50 ppm) around the nominal clock.hseHz and differs between seeds; tolerance 0 or the item off: exactly nominal', () => {
    const f = [1, 2, 3, 4, 5, 6].map((s) => hseHz(s));
    for (const x of f) expect(Math.abs(x - 8_000_000)).toBeLessThanOrEqual(400); // ±50 ppm of 8 MHz
    expect(new Set(f).size).toBeGreaterThan(3);
    expect(hseHz(1)).toBe(hseHz(1));
    for (const s of [1, 2, 3]) expect(Math.abs(hseHz(s, { hseTolerancePpm: 500 }) - 8_000_000)).toBeLessThanOrEqual(4000);
    for (const s of [1, 2, 3]) expect(hseHz(s, { hseTolerancePpm: 0 })).toBe(8_000_000);
    expect(hseHz(7, {}, { enabled: true, items: { hse: false } })).toBe(8_000_000);
    const b = chip({ seed: 1, profile: 'standalone', variations: true, clock: { hseHz: 8_000_000 } });
    expect(b.board.drawnLines()[0]).toMatch(/HSE 8 0\d\d \d\d\d Hz|HSE 7 9\d\d \d\d\d Hz/);
    expect(chip({ seed: 1 }).m.rcc.clock.hseHz).toBe(8_000_000); // the dev profile has no variations
  });

  it('the start-up time of the HSE is drawn at every switch-on between 0.5 and 2 ms (the 2 ms of the datasheet is the upper bound)', () => {
    const times = new Set<number>();
    for (const seed of [1, 2, 3, 4, 5, 6]) {
      const c = chip({ seed, profile: 'standalone', variations: { enabled: false, items: { hseStartup: true } } });
      c.w(RCC, c.pk(RCC) | HSEON);
      let t = 0;
      for (; t <= 2100; t += 50) {
        if ((c.pk(RCC) & HSERDY) !== 0) break;
        c.run(50 * US);
      }
      expect(c.pk(RCC) & HSERDY).toBe(HSERDY);
      expect(t * US).toBeGreaterThanOrEqual(500_000 - 50_000);
      expect(t * US).toBeLessThanOrEqual(2_000_000 + 50_000);
      times.add(t);
    }
    expect(times.size).toBeGreaterThan(2);
  });
});

export type { Machine };
