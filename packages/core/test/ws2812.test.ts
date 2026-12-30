// M38: strips of WS2812 LEDs (faze/F15-soucastky.md, A-061). The two examples of ch32fun show the colours their programs compute; the lengths of the pulses
// and of the pauses at their limits; two strips behind each other; the causal scheduler gives the lockstep result, a snapshot continues identically.
import { describe, expect, it } from 'vitest';
import type { Board, BoardConfig } from '../src/board/board';
import type { ComponentSpec } from '../src/components/component';
import { WS2812_MAX_LEDS, ws2812Bit } from '../src/components/ws2812';
import type { Ws2812 } from '../src/components/ws2812';
import { componentDesc } from '../src/components/catalog';
import { diffBoards } from './helpers/compare';
import { multiBoard } from './helpers/multi';
import type { MultiBoard } from './helpers/multi';

const MS = 1_000_000;
type Edge = { tNs: number; level: number };

/** The signal of `frames` (R, G, B of every LED), every one followed by a pause; the first bit starts at 1 µs. */
function signal(frames: ReadonlyArray<{ readonly leds: ReadonlyArray<readonly [number, number, number]>; readonly pauseNs: number; readonly high?: readonly [number, number] }>): { edges: Edge[]; endNs: number } {
  const edges: Edge[] = [];
  let t = 1000;
  for (const f of frames) {
    const [zero, one] = f.high ?? [400, 800];
    for (const [r, g, b] of f.leds) {
      for (const v of [g, r, b]) for (let k = 7; k >= 0; k--) {
        const w = (v >> k) & 1 ? one : zero;
        edges.push({ tNs: t, level: 1 }, { tNs: t + w, level: 0 });
        t += 1250;
      }
    }
    t = edges[edges.length - 1]!.tNs + f.pauseNs;
  }
  return { edges, endNs: t };
}
/** Strips behind each other at a generator; the chip only sleeps in a loop of another net. */
function rig(edges: Edge[], strips: Array<Partial<ComponentSpec>>, cfg: Partial<BoardConfig> = {}): MultiBoard {
  const nets = strips.map((_, k) => ({ id: `D${k}`, pins: [k === 0 ? 'gen.out' : `s${k - 1}.dout`, `s${k}.din`] }));
  return multiBoard([{ id: 'A', elf: 'blink.elf' }], nets, {
    ...cfg,
    components: [{ id: 'gen', type: 'generator', waveform: { kind: 'edges', initial: 0, edges } }, ...strips.map((s, k) => ({ ...s, id: `s${k}`, type: 'ws2812' }))],
  });
}
const strip = (b: Board, id = 's0'): Ws2812 => b.component(id) as Ws2812;
const colours = (b: Board, id = 's0'): number[][] => Array.from({ length: strip(b, id).count }, (_, k) => Array.from(strip(b, id).shown.subarray(3 * k, 3 * k + 3)));
const ids = (b: Board): string[] => b.warnings().map((w) => w.id);

describe('WS2812: bits and frames', () => {
  it('the length of the high level decides about the bit; what no datasheet allows is doubtful', () => {
    expect([100, 219, 220, 400, 550, 551, 564, 566, 579, 580, 800, 1000, 5000].map((w) => [w, ws2812Bit(w).bit, ws2812Bit(w).doubtful])).toEqual([
      [100, 0, true], [219, 0, true], [220, 0, false], [400, 0, false], [550, 0, false], [551, 0, true], [564, 0, true],
      [566, 1, true], [579, 1, true], [580, 1, false], [800, 1, false], [1000, 1, false], [5000, 1, false],
    ]);
  });

  it('the limits of the catalog are those of the model', () => {
    const count = componentDesc('ws2812')!.params.find((p) => p.name === 'count')!;
    expect('max' in count && count.max).toBe(WS2812_MAX_LEDS);
  });

  it('green, red and blue come with the highest bit first, and all the LEDs change together after the pause', () => {
    const s = signal([{ leds: [[1, 2, 3], [255, 0, 128]], pauseNs: 300_000 }, { leds: [[9, 8, 7]], pauseNs: 300_000 }]);
    const b = rig(s.edges, [{ count: 3 }]);
    const last = s.edges[2 * 48 - 1]!.tNs;
    b.board.runUntilTime(last + 49_000);
    expect(colours(b.board)).toEqual([[0, 0, 0], [0, 0, 0], [0, 0, 0]]);
    b.board.runUntilTime(last + 51_000);
    expect(colours(b.board)).toEqual([[1, 2, 3], [255, 0, 128], [0, 0, 0]]);
    // an LED the data do not reach keeps its colour
    b.board.runUntilTime(s.endNs);
    expect(colours(b.board)).toEqual([[9, 8, 7], [255, 0, 128], [0, 0, 0]]);
    expect(strip(b.board).view().props).toEqual({ count: 3, columns: 3, serpentine: false, pixels: '090807ff0080000000' });
    expect(ids(b.board)).toEqual([]);
  });

  it('RGB order, and an LED that gets less than 24 bits keeps its colour', () => {
    const s = signal([{ leds: [[1, 2, 3], [4, 5, 6]], pauseNs: 300_000 }]);
    const b = rig(s.edges.slice(0, 2 * 40), [{ count: 2, order: 'RGB' }]);
    b.board.runUntilTime(s.endNs);
    expect(colours(b.board)).toEqual([[2, 1, 3], [0, 0, 0]]);
  });

  // [pause, reset time, are the colours of the first frame shown before the second one comes, warning]
  it.each([
    [49_000, 50_000, false, []],
    [51_000, 50_000, true, ['W-WS2812-GAP']],
    [279_000, 50_000, true, ['W-WS2812-GAP']],
    [281_000, 50_000, true, []],
    [129_000, 280_000, false, ['W-WS2812-GAP']],
    [281_000, 280_000, true, []],
  ])('a pause of %i ns with the reset time %i ns: shown %s, warnings %j', (pauseNs, resetNs, shown, warnings) => {
    const s = signal([{ leds: [[1, 1, 1]], pauseNs }, { leds: [[2, 2, 2]], pauseNs: 400_000 }]);
    const b = rig(s.edges, [{ count: 2, resetNs }]);
    b.board.runUntilTime(s.edges[2 * 24]!.tNs - 1);
    expect(colours(b.board)[0]).toEqual(shown ? [1, 1, 1] : [0, 0, 0]);
    b.board.runUntilTime(s.endNs);
    // without a reset the second frame is the colour of the second LED
    expect(colours(b.board)).toEqual(shown ? [[2, 2, 2], [0, 0, 0]] : [[1, 1, 1], [2, 2, 2]]);
    expect(ids(b.board)).toEqual(warnings);
  });

  it.each([
    [[400, 800], []],
    [[250, 1000], []],
    [[200, 800], ['W-WS2812-BIT']],
    [[400, 570], ['W-WS2812-BIT']],
  ] as Array<[[number, number], string[]]>)('pulses of %j ns: warnings %j', (high, warnings) => {
    const s = signal([{ leds: [[0xa5, 0x0f, 0xf0]], pauseNs: 400_000, high }]);
    const b = rig(s.edges, [{ count: 1 }, { count: 1 }]);
    b.board.runUntilTime(s.endNs);
    expect(colours(b.board)).toEqual([[0xa5, 0x0f, 0xf0]]);
    expect(ids(b.board)).toEqual(warnings);
  });

  it('every strip has a warning of its own', () => {
    const s = signal([{ leds: [[1, 1, 1], [2, 2, 2]], pauseNs: 100_000 }, { leds: [[1, 1, 1], [2, 2, 2]], pauseNs: 400_000 }]);
    const b = rig(s.edges, [{ count: 1 }, { count: 1 }]);
    b.board.runUntilTime(s.endNs);
    expect(b.board.warnings().map((w) => [w.id, w.message.split(':')[0]])).toEqual([['W-WS2812-GAP', 's0'], ['W-WS2812-GAP', 's1']]);
  });
});

describe('WS2812: strips behind each other', () => {
  const leds = Array.from({ length: 12 }, (_, k) => [k * 20, 255 - k, k] as const);
  const s = signal([{ leds, pauseNs: 300_000 }, { leds: [...leds].reverse(), pauseNs: 300_000 }]);

  it('two of six LEDs show what one of twelve shows', () => {
    const one = rig(s.edges, [{ count: 12 }]);
    const two = rig(s.edges, [{ count: 6 }, { count: 6 }]);
    for (const b of [one, two]) b.board.runUntilTime(s.endNs);
    expect(colours(one.board)).toEqual([...leds].reverse().map((x) => [...x]));
    expect([...colours(two.board, 's0'), ...colours(two.board, 's1')]).toEqual(colours(one.board));
  });

  it('nothing is computed for DOUT when it is not wired', () => {
    const b = rig(s.edges, [{ count: 6 }]);
    b.board.runUntilTime(s.endNs);
    expect(b.board.clusters).toHaveLength(1);
    expect(b.board.clusters[0]!.saveState({ histories: true }).histories).toEqual([]);
  });

  it('a supply wired to both does not join them with other devices', () => {
    const b = multiBoard([{ id: 'A', elf: 'blink.elf' }], [{ id: 'V', pins: ['v.p', 'x.vdd', 'y.vdd'] }, { id: 'X', pins: ['A.PC1', 'x.din'] }, { id: 'Y', pins: ['A.PC2', 'y.din'] }], {
      components: [{ id: 'v', type: 'vdd', volts: 5 }, { id: 'x', type: 'ws2812' }, { id: 'y', type: 'ws2812' }],
    });
    expect(b.board.clusters.map((k) => k.members.map((m) => m.id))).toEqual([['x'], ['y']]);
  });

  it('a chip that listens to DOUT: causal = lockstep, and a snapshot in the middle of a frame continues identically', () => {
    // the chip B wakes by EXTI on every edge of its PD3, which is DOUT of the strip
    const mk = (cfg: Partial<BoardConfig>): MultiBoard => multiBoard([{ id: 'A', elf: 'ws2812bdemo.elf' }, { id: 'B', elf: 'exti_pin_change_isr.elf' }], [{ id: 'D', pins: ['A.PC6', 's.din'] }, { id: 'Q', pins: ['s.dout', 'B.PD3'] }], {
      ...cfg,
      components: [{ id: 's', type: 'ws2812', count: 188 }],
    });
    const end = 20 * MS;
    const lock = mk({ scheduler: 'lockstep' });
    lock.board.runUntilTime(end);
    expect(strip(lock.board, 's').frames).toBeGreaterThan(0);
    const w = lock.board.nets.waveform(lock.board.nets.net('Q')!, 0, end);
    expect(w.length).toBeGreaterThan(40);
    for (const cfg of [{}, { batchNs: 173_000 }]) {
      const c = mk(cfg);
      c.board.runUntilTime(end);
      expect(diffBoards(lock.board, c.board)).toBeNull();
    }
    const half = mk({});
    half.board.runUntilTime(w[20]!.timeNs + 77);
    const rest = mk({});
    rest.board.loadState(structuredClone(half.board.saveState()));
    rest.board.runUntilTime(end);
    expect(diffBoards(lock.board, rest.board)).toBeNull();
  }, 120_000);
});

describe('WS2812: the examples of ch32fun', () => {
  /** Run until the strip has taken over `frames` frames (looked at every 20 µs, so the program has not begun the next one). */
  function untilFrame(b: Board, frames: number, limitNs: number): void {
    while (strip(b, 's').frames < frames) {
      if (b.timeNs > limitNs) throw new Error(`only ${strip(b, 's').frames} frames`);
      b.runUntilTime(b.timeNs + 20_000);
    }
  }
  const bytes = (b: Board, symbol: string, n: number): number[] => Array.from({ length: n }, (_, k) => b.chip('A').bus.peek(b.chip('A').symbolAddress(symbol)! + k, 1));
  const phase = (b: Board, led: number): number => b.chip('A').bus.peek(b.chip('A').symbolAddress('phases')! + 2 * led, 2);

  // The driver takes the DMA out of its circular mode while the half of the buffer with the last LEDs waits for its turn, so that half is never sent (its
  // interrupt fills the first half with `tce` = 1). On real chips the last LEDs of 7 to 9 stay dark, too: https://github.com/cnlohr/ch32fun/issues/236
  it('ws2812bdemo (SPI and DMA, PC6): 190 of its 191 LEDs show what WS2812BLEDCallback computes, the last one gets no data', () => {
    const b = multiBoard([{ id: 'A', elf: 'ws2812bdemo.elf' }], [{ id: 'D', pins: ['A.PC6', 's.din'] }], { components: [{ id: 's', type: 'ws2812', count: 191 }] }).board;
    const [sin, hue] = [bytes(b, 'sintable', 256), bytes(b, 'huetable', 256)];
    for (const frame of [1, 2]) {
      untilFrame(b, frame, 60 * MS);
      // the callback gives 0xBBGGRR (WSGRB sends bits 15…8, 7…0, 23…16); `tween` is −191 in the first 1024 frames: only "fire"
      const expected = Array.from({ length: 191 }, (_, led) => {
        const rs = sin[phase(b, led) >> 8]! >> 3;
        return led === 190 ? [0, 0, 0] : [hue[(rs + 30) & 0xff]!, hue[rs]! >> 1, hue[(rs + 190) & 0xff]! >> 1];
      });
      expect(colours(b, 's')).toEqual(expected);
    }
    expect(ids(b)).toEqual([]);
  }, 60_000);

  it('dma_gpio_ws2812 (DMA to BSHR, PD0): all 160 LEDs show what ComputeLED computes; its pause is too short for the newer LEDs', () => {
    const b = multiBoard([{ id: 'A', elf: 'dma_gpio_ws2812.elf' }], [{ id: 'D', pins: ['A.PD0', 's.din'] }], { components: [{ id: 's', type: 'ws2812', count: 160 }] }).board;
    const [sin, hue] = [bytes(b, 'sintable.2', 256), bytes(b, 'huetable.1', 256)];
    for (const frame of [1, 2]) {
      untilFrame(b, frame, 30 * MS);
      // `(ledno + frame) & 0xfff` is below 0x800: only "fire", 0xGGRRBB
      const expected = Array.from({ length: 160 }, (_, led) => {
        const rs = sin[phase(b, led) >> 8]! >> 3;
        return [hue[(rs + 30) & 0xff]!, hue[rs]! >> 1, hue[(rs + 190) & 0xff]! >> 1];
      });
      expect(colours(b, 's')).toEqual(expected);
    }
    b.runUntilTime(b.timeNs + MS);
    expect(b.warnings().map((w) => [w.id, /after a pause of (\d+) µs/.exec(w.message)?.[1]])).toEqual([['W-WS2812-GAP', '129']]);
  }, 60_000);
});

it('the brightness of the window is worked out for LEDs only: a data line has too many edges', () => {
  const b = multiBoard([{ id: 'A', elf: 'blink.elf' }], [{ id: 'D', pins: ['gen.out', 's.din', 'led.a'] }], {
    components: [{ id: 'gen', type: 'generator', waveform: { kind: 'square', periodNs: 1000, duty: 40, startLevel: 1 } }, { id: 's', type: 'ws2812' }, { id: 'led', type: 'led' }],
  }).board;
  b.runUntilTime(2 * MS);
  expect(b.pinsView().components.map((c) => [c.id, Math.round(100 * c.duty)])).toEqual([['gen', 0], ['s', 0], ['led', 40]]);
});
