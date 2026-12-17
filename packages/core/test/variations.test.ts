// M8 step 4: variation mode and profiles (ZADANI.md §6.8, §13): the same seed is the same run, different seeds change only the items
// of the table and only within their ranges, the draws do not depend on how the run is sliced.
import { describe, expect, it } from 'vitest';
import { Board } from '../src/board/board';
import type { BoardConfig } from '../src/board/board';
import { HSI_DEVIATION_PPM, LSI_RANGE_HZ, PLL_STARTUP_RANGE_NS, PLL_STARTUP_RANGE_V003_NS, drawHsiHz, drawLsiHz, resolveVariations } from '../src/board/variations';
import { Machine } from '../src/machine';
import { PING_NETS, fingerprint, multiBoard } from './helpers/multi';
import { firmware } from './helpers/machine';

const MS = 1_000_000;
const pingChips = [{ id: 'A', elf: 'uart_ping_a.elf' }, { id: 'B', elf: 'uart_ping_b.elf' }];

function pingBoard(seed: number, extra: Partial<BoardConfig> = {}): ReturnType<typeof multiBoard> {
  return multiBoard(pingChips, PING_NETS, { profile: 'standalone', seed, ...extra });
}

describe('profiles (§6.8)', () => {
  it('dev: no variations, RAM pattern of seed 0; standalone: variations on, RAM pattern of the board seed', () => {
    expect(resolveVariations(false).items).toEqual({ hsi: false, hse: false, lsi: false, pllStartup: false, hseStartup: false, irqLatency: false, inputSync: false, debugHost: false, ram: false, flash: false });
    expect(Object.values(resolveVariations(true).items).every(Boolean)).toBe(true);
    const dev = new Board({ chips: [{}, {}], seed: 77 });
    expect(dev.drawn.map((d) => d.hsiHz)).toEqual([24_000_000, 24_000_000]);
    expect(dev.drawn.every((d) => d.ramSeed === 0)).toBe(true);
    const sa = new Board({ chips: [{}, {}], seed: 77, profile: 'standalone' });
    expect(sa.drawn.every((d) => d.ramSeed === 77)).toBe(true);
    expect(sa.drawn[0]!.hsiHz).not.toBe(sa.drawn[1]!.hsiHz);
  });

  it('single items can be switched off and the dev profile can switch them on', () => {
    expect(resolveVariations(true, { items: { hsi: false } }).items.hsi).toBe(false);
    expect(resolveVariations(true, { items: { hsi: false } }).items.pllStartup).toBe(true);
    expect(resolveVariations(false, { items: { hsi: true } }).items).toMatchObject({ hsi: true, pllStartup: false });
    expect(resolveVariations(false, true).items.irqLatency).toBe(true);
    const b = new Board({ chips: [{}], seed: 5, variations: { items: { hsi: true } } });
    expect(b.drawn[0]!.hsiHz).not.toBe(24_000_000);
    const c = new Board({ chips: [{ clock: { hsiHz: 23_000_000 } }], seed: 5, profile: 'standalone' });
    expect(c.drawn[0]!.hsiHz).toBe(23_000_000); // an explicit setting wins
  });
});

describe('the drawn values stay in the documented ranges', () => {
  it('HSI over 2000 seeds: −1.2 … +1.6 % (0…70 °C) or ±2.2 % (full range), both ends are approached', () => {
    for (const range of ['room', 'full'] as const) {
      const [lo, hi] = HSI_DEVIATION_PPM[range];
      let min = Infinity;
      let max = -Infinity;
      for (let seed = 0; seed < 2000; seed++) {
        const hz = drawHsiHz(seed, 0, range, 24_000_000);
        const ppm = ((hz - 24_000_000) * 1e6) / 24_000_000;
        expect(ppm).toBeGreaterThanOrEqual(lo - 1);
        expect(ppm).toBeLessThanOrEqual(hi + 1);
        min = Math.min(min, ppm);
        max = Math.max(max, ppm);
      }
      expect(min).toBeLessThan(lo * 0.95);
      expect(max).toBeGreaterThan(hi * 0.95);
    }
  });

  it('LSI over 2000 seeds: 100 … 150 kHz (datasheet table 3-12), one value per chip; clock.lsiHz fixes it, the dev profile has 128 kHz (P11 a)', () => {
    let min = Infinity;
    let max = -Infinity;
    for (let seed = 0; seed < 2000; seed++) {
      const hz = drawLsiHz(seed, 0);
      min = Math.min(min, hz);
      max = Math.max(max, hz);
    }
    expect(min).toBeGreaterThanOrEqual(LSI_RANGE_HZ[0]);
    expect(max).toBeLessThanOrEqual(LSI_RANGE_HZ[1]);
    expect(max - min).toBeGreaterThan(48_000);
    const b = new Board({ chips: [{}, {}, { clock: { lsiHz: 116_000 } }], seed: 4, profile: 'standalone' });
    expect(b.chips.map((c) => c.rcc.clock.lsiHz)).toEqual([drawLsiHz(4, 0), drawLsiHz(4, 1), 116_000]);
    expect(b.drawn.map((d) => d.lsiHz)).toEqual(b.chips.map((c) => c.rcc.clock.lsiHz));
    expect(new Board({ chips: [{}], seed: 4 }).chips[0]!.rcc.clock.lsiHz).toBe(128_000);
    expect(new Board({ chips: [{}], seed: 4, profile: 'standalone', variations: { items: { lsi: false } } }).chips[0]!.rcc.clock.lsiHz).toBe(128_000);
  });

  it('PLL start-up time: CH32V00x 20 … 200 µs (estimate), CH32V003 the measured 0.2 µs, drawn per switch-on from the key of the PLLON write', () => {
    const m = new Machine({ chipId: 'x', seed: 9, variations: { pllStartup: true } });
    const seen = new Set<number>();
    for (let t = 0; t < 400; t++) {
      const v003 = m.vary.pllStartupNs(t * 1000, 200);
      expect(v003).toBeGreaterThanOrEqual(PLL_STARTUP_RANGE_V003_NS[0]);
      expect(v003).toBeLessThanOrEqual(PLL_STARTUP_RANGE_V003_NS[1]);
      const ns = m.vary.pllStartupNs(t * 1000, 100_000, true);
      expect(ns).toBeGreaterThanOrEqual(PLL_STARTUP_RANGE_NS[0]);
      expect(ns).toBeLessThanOrEqual(PLL_STARTUP_RANGE_NS[1]);
      seen.add(ns);
      expect(m.vary.pllStartupNs(t * 1000, 100_000, true)).toBe(ns); // stateless: the same question, the same answer
    }
    expect(seen.size).toBeGreaterThan(300);
    expect(new Machine({ seed: 9 }).vary.pllStartupNs(5, 100_000)).toBe(100_000); // off: nominal
  });

  it('interrupt latency and synchronizer: within ± the tolerance of the timing table', () => {
    const m = new Machine({ seed: 3, variations: { irqLatency: true, inputSync: true } });
    expect(m.timing.kind).toBe('calibrated');
    const values = new Set<number>();
    for (let k = 0; k < 300; k++) {
      const a = m.vary.irqExtraCycles(k * 977);
      const b = m.vary.inputSyncExtraCycles(k * 977, 3);
      expect(Math.abs(a)).toBeLessThanOrEqual(1);
      expect(Math.abs(b)).toBeLessThanOrEqual(1);
      values.add(a);
    }
    expect([...values].sort()).toEqual([-1, 0, 1]);
  });
});

describe('the same seed is the same run, different seeds differ only in the drawn items', () => {
  it('uart_ping in standalone: same seed → identical histories, outputs and final states', () => {
    const run = (seed: number): string => {
      const mb = pingBoard(seed);
      mb.board.runUntilTime(12 * MS);
      expect(mb.word('A', 'g_done')).toBe(1);
      return fingerprint(mb.board);
    };
    expect(run(7)).toBe(run(7));
    expect(run(7)).not.toBe(run(8));
  }, 120_000);

  it('the drawn values are listed for the log, and the chips really run at the drawn HSI', () => {
    const mb = pingBoard(11);
    const d = mb.board.drawn;
    expect(d).toHaveLength(2);
    for (const x of d) {
      expect(mb.board.chip(x.chipId).rcc.clock.hsiHz).toBe(x.hsiHz);
      expect(x.hsiDeviationPpm).toBeGreaterThanOrEqual(-12_000);
      expect(x.hsiDeviationPpm).toBeLessThanOrEqual(16_000);
    }
    mb.board.runUntilTime(0.5 * MS);
    expect(mb.board.chip('A').time.freqHz).toBeGreaterThan(0);
  });

  it('a snapshot with variations: run → snapshot → continue equals restore → continue (the draws have no state)', () => {
    const cfg = { chipId: 'x', seed: 21, variations: { pllStartup: true, irqLatency: true, inputSync: true, debugHost: true }, clock: { hsiHz: 23_900_000 } };
    const make = (): Machine => {
      const m = new Machine(cfg);
      m.loadElf(firmware('systick_irq.elf'));
      m.powerOn();
      return m;
    };
    const a = make();
    a.runUntilNs(600_000);
    const snap = a.saveState();
    a.runUntilNs(4 * MS);
    const b = make();
    b.loadState(snap);
    b.runUntilNs(4 * MS);
    expect(JSON.stringify(b.saveState())).toBe(JSON.stringify(a.saveState()));
    expect(a.cpu.cycles).toBeGreaterThan(100_000);
  }, 60_000);
});

describe('the draws do not depend on how the run is sliced (preparation for M9)', () => {
  it('the length of the batch of the board does not change draws or result', () => {
    const run = (batchNs: number): string => {
      const mb = pingBoard(5, { batchNs });
      mb.board.runUntilTime(8 * MS);
      return fingerprint(mb.board);
    };
    expect(run(1 * MS)).toBe(run(91_000));
  }, 120_000);

  it('a chip run in pieces of random length (runUntil with many limits) ends in the same state as one long run', () => {
    const make = (): Machine => {
      const m = new Machine({ chipId: 'x', seed: 31, timing: { model: 'calibrated' }, variations: { pllStartup: true, irqLatency: true }, clock: { hsiHz: 24_100_000 } });
      m.loadElf(firmware('systick_irq.elf'));
      m.powerOn();
      return m;
    };
    const whole = make();
    whole.runUntilNs(5 * MS);
    const parts = make();
    let t = 0;
    let x = 12345;
    while (t < 5 * MS) {
      x = (Math.imul(x, 1103515245) + 12345) >>> 0;
      t = Math.min(5 * MS, t + 1 + (x % 40_000));
      parts.runUntilNs(t);
    }
    expect(JSON.stringify(parts.saveState())).toBe(JSON.stringify(whole.saveState()));
  }, 60_000);
});

describe('slicing of the chips by the scheduler (preparation for M9)', () => {
  it.each([1, 137, 5000])('slices cut to %i ns give the same histories, drawn values and final state (board with variations, 2 chips)', (cap) => {
    const run = (maxSlice: number | undefined): string => {
      const mb = pingBoard(23);
      mb.board.maxSliceNs = maxSlice;
      mb.board.runUntilTime(2 * MS);
      return fingerprint(mb.board);
    };
    expect(run(cap)).toBe(run(undefined));
  }, 180_000);
});

describe('times of the FLASH (P16 a)', () => {
  const FLASH = 0x40022000, FTER = 1 << 17;
  /** Board time of a page erase, to 10 µs. */
  const eraseNs = (cfg: ConstructorParameters<typeof Board>[0]): number => {
    const b = new Board(cfg);
    const m = b.chips[0]!;
    m.bus.writeFlashDirect(0, Uint8Array.of(0x6f, 0, 0, 0)); // j .
    for (const [o, v] of [[4, 0x45670123], [4, 0xcdef89ab], [0x24, 0x45670123], [0x24, 0xcdef89ab], [0x10, FTER], [0x14, 0x08003f00], [0x10, FTER | 0x40]] as const) m.bus.write(FLASH + o, 4, v);
    const t0 = b.timeNs;
    while ((m.bus.peek(FLASH + 0x0c, 4) & 1) !== 0) b.runUntilTime(b.timeNs + 10_000);
    return b.timeNs - t0;
  };

  it('without variations an erase takes the measured 3.125 ms, with them what the chip has drawn between 2.4 and 3.13 ms', () => {
    expect(Math.abs(eraseNs({ chips: [{}] }) - 3_125_000)).toBeLessThan(20_000);
    const seen = new Set<number>();
    for (const seed of [1, 2, 3, 4]) {
      const cfg = { chips: [{}], seed, variations: { enabled: false, items: { flash: true } } };
      const [erase] = new Board(cfg).drawn[0]!.flashMs!;
      expect(erase).toBeGreaterThanOrEqual(2.4);
      expect(erase).toBeLessThanOrEqual(3.13);
      expect(Math.abs(eraseNs(cfg) - erase * 1e6)).toBeLessThan(20_000);
      seen.add(erase);
    }
    expect(seen.size).toBe(4);
  });
});
