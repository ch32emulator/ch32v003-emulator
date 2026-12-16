// M16: the clock of one chip stops and starts again while another chip listens to it, causal = lockstep (docs/RCC.md, P12 a). Chip a starts its IWDG, switches to the PLL before it is ready,
// toggles a pin, shows the MCO and then stops its own clock with RCC_APB1PRSTR.PWRRST; the watchdog, which counts its own LSI, resets it and the program begins anew. Chip b (other HSI, other
// LSI) counts the edges, sends its PWM to a line of EXTI and to a timer of a, and runs from a crystal that fails.
import { describe, expect, it } from 'vitest';
import { Board } from '../src/board/board';
import type { Machine } from '../src/machine';
import { addi, bne, jal, li, lw, sw, wordsToBytes } from './helpers/asm';
import { diffBoards } from './helpers/compare';

const RCC = 0x40021000, EXTI = 0x40010400, GPIOC = 0x40011000, GPIOD = 0x40011400, TIM1 = 0x40012c00, TIM2 = 0x40000000, IWDG = 0x40003000, STK = 0xe000f000, AFIO = 0x40010000;
const US = 1000;

const put = (base: number, list: ReadonlyArray<readonly [number, number]>): number[] => [...li(8, base), ...list.flatMap(([o, v]) => [...li(9, v), sw(9, 8, o)])];
/** What a watches: EXTI line 4 and TIM2 on PD4. */
const watch = [
  ...put(AFIO, [[8, 3 << 8]]),
  ...put(EXTI, [[0, 1 << 4], [8, 1 << 4], [12, 1 << 4]]),
  ...put(TIM2, [[0x2c, 0xffff], [0x18, 1], [0x20, 1], [0x08, 0x57], [0, 1]]),
];
/**
 * a: watchdog of 25 · 4 cycles of the LSI (0.86 ms), clocks, SysTick; PLL and SW = PLL in one go; 150 pulses on PC0; the stop. It watches b only in its first life (SRAM is 0 then): the clock
 * stops with receivers at work, but none is switched on in the middle of a batch (the level a receiver starts with may then be an old one, a known fault of the causal scheduler).
 */
const programA = [
  ...put(IWDG, [[0, 0x5555], [8, 24], [0, 0xcccc]]),
  ...put(RCC, [[0x18, (1 << 5) | (1 << 4) | 1], [0x1c, 1]]),
  ...li(8, 0x20000000), lw(5, 8, 0), bne(5, 0, 4 + 4 * watch.length), ...watch,
  ...li(8, 0x20000000), ...li(9, 1), sw(9, 8, 0),
  ...put(RCC, [[0, 0x01000083], [4, (5 << 24) | 2]]),
  ...put(GPIOC, [[0, 0x444b4443]]),
  ...put(STK, [[0, 5]]),
  ...li(8, GPIOC), ...li(9, 1), ...li(10, 0x10000), ...li(11, 150),
  sw(9, 8, 0x10), addi(5, 5, 1), addi(5, 5, 1), sw(10, 8, 0x10), addi(11, 11, -1), bne(11, 0, -20),
  ...put(RCC, [[0x10, 1 << 28]]),
  jal(0, 0),
];

function mk(scheduler: 'lockstep' | 'causal', batchNs: number, model: 'instruction' | 'calibrated'): Board {
  const b = new Board({
    scheduler,
    batchNs,
    chips: [
      { chipId: 'a', timing: { model }, ramInit: { mode: 'zero' }, clock: { lsiHz: 116_300 } },
      { chipId: 'b', timing: { model }, clock: { hsiHz: 24_200_000, lsiHz: 121_700, hseAvailable: true, hseHz: 8_000_000, hseStartupNs: 100_000 } },
    ],
    nets: [{ id: 'x', pins: ['a.PC0', 'b.PD4'] }, { id: 'y', pins: ['b.PD2', 'a.PD4'] }],
    reverse: { intervalNs: 500 * US, budgetBytes: 1 }, // only the newest checkpoint stays
  });
  const [a, r] = b.chips as [Machine, Machine];
  const w = (addr: number, v: number): void => r.bus.write(addr, 4, v);
  a.bus.writeFlashDirect(0, wordsToBytes(programA));
  r.bus.writeFlashDirect(0, Uint8Array.of(0x6f, 0, 0, 0)); // j .
  // b: PWM of TIM1 CH1 on PD2, TIM2 counts the edges of PD4; HSE on
  w(RCC + 4, 0);
  w(RCC + 0x18, (1 << 11) | (1 << 5) | 1);
  w(RCC + 0x1c, 1);
  w(RCC, 0x00010083);
  w(GPIOD, 0x44444b44);
  for (const [o, v] of [[0x2c, 451], [0x34, 200], [0x18, 0x60], [0x20, 1], [0x44, 0x8000], [0x14, 1], [0, 1]] as const) w(TIM1 + o, v);
  for (const [o, v] of [[0x2c, 0xffff], [0x18, 1], [0x20, 1], [0x08, 0x57], [0, 1]] as const) w(TIM2 + o, v);
  return b;
}

describe('two chips, one of which stops its own clock again and again', () => {
  it.each(['instruction', 'calibrated'] as const)('causal = lockstep for every batch length (%s)', (model) => {
    const run = (scheduler: 'lockstep' | 'causal', batchNs: number): Board => {
      const b = mk(scheduler, batchNs, model);
      b.runUntilTime(3_300 * US);
      return b;
    };
    const ref = run('lockstep', 1000);
    const [a, r] = ref.chips as [Machine, Machine];
    expect(a.resetCounts['watchdog']).toBe(3); // the watchdog of 0.86 ms
    expect(a.rcc.stopped).toBe(true);
    expect(r.bus.peek(TIM2 + 0x24, 4)).toBe(4 * 150);
    for (const batch of [1000, 7919, 50_000]) expect(diffBoards(run('causal', batch), run('lockstep', batch))).toBeNull();
  }, 120_000);

  it('the crystal of b fails while it runs the chip: b stands, the edges of its PWM end, a goes on; a session replays it', () => {
    const run = (scheduler: 'lockstep' | 'causal', endUs = 4_000): Board => {
      const b = mk(scheduler, 1000, 'instruction');
      b.runUntilTime(1_500 * US);
      b.chips[1]!.bus.write(RCC + 4, 4, 1); // SW = HSE
      b.runUntilTime(2_000 * US);
      expect(b.chips[1]!.rcc.hclkHz()).toBe(8_000_000);
      b.failHse('b');
      b.runUntilTime(endUs * US);
      return b;
    };
    const x = run('causal');
    expect(x.chips[1]!.rcc.stopped).toBe(true);
    expect(x.chips[0]!.resetCounts['watchdog']).toBe(4);
    expect(diffBoards(x, run('lockstep'))).toBeNull();
    // a session that starts before the failure replays it from the journal, one that starts behind it has the stopped clock in its state
    for (const [from, to] of [[2_000, 2_300], [3_500, 3_700]] as const) {
      const y = run('causal', to);
      expect(y.timeline().startNs).toBe(from * US);
      const again = Board.fromSession(y.exportSession());
      for (const b of [y, again]) b.runUntilTime(4_000 * US);
      expect(again.chips[1]!.rcc.stopped).toBe(true);
      expect(again.chips[0]!.resetCounts['watchdog']).toBe(4);
      expect(again.chips.map((c) => c.cpu.cycles)).toEqual(y.chips.map((c) => c.cpu.cycles));
    }
  }, 60_000);
});
