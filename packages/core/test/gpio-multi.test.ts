// M16: the inputs of a chip between two chips, causal = lockstep (docs/CAUSAL.md). Chip b makes edges with a timer at moments that do not fit the clock of a. The program of a switches the pin
// between the analog mode and a floating input, the line of EXTI between two ports and the LSI onto TIM1 CH1, all the time: every change may make an edge of its own (docs/GPIO.md).
import { describe, expect, it } from 'vitest';
import { Board } from '../src/board/board';
import type { Machine } from '../src/machine';
import { addi, bne, jal, li, lw, sw, wordsToBytes } from './helpers/asm';
import { diffBoards } from './helpers/compare';
import { Drive } from '../src/nets/history';
import type { Net } from '../src/nets/netset';

const RCC = 0x40021000, AFIO = 0x40010000, EXTI = 0x40010400, GPIOC = 0x40011000, GPIOD = 0x40011400, TIM1 = 0x40012c00, TIM2 = 0x40000000;
const US = 1000;

/** a: for ever { PD4 analog; wait; PD4 floating; EXTICR line 4: PC4, then PD4; PCFR1: the LSI, then the pin; read INDR into x15 }. */
const program = [
  ...li(8, GPIOD), ...li(9, AFIO), ...li(10, 0x44404444), ...li(11, 0x44444444), ...li(12, 2 << 8), ...li(13, 3 << 8), ...li(14, 1 << 23),
];
const loop = [
  sw(10, 8, 0), addi(5, 5, 1), addi(5, 5, 1), addi(5, 5, 1), sw(11, 8, 0), addi(5, 5, 1), addi(5, 5, 1),
  sw(12, 9, 8), addi(5, 5, 1), sw(13, 9, 8), addi(5, 5, 1), sw(14, 9, 4), addi(5, 5, 1), addi(5, 5, 1), sw(0, 9, 4), lw(15, 8, 8),
];

function mk(scheduler: 'lockstep' | 'causal', batchNs: number, model: 'instruction' | 'calibrated'): Board {
  const b = new Board({
    scheduler,
    batchNs,
    chips: [{ chipId: 'a', timing: { model } }, { chipId: 'b', timing: { model }, clock: { hsiHz: 24_200_000 } }],
    nets: [{ id: 'x', pins: ['b.PD2', 'a.PD4'] }, { id: 'y', pins: ['b.PD0', 'a.PC4'] }, { id: 'z', pins: ['b.PA1', 'a.PD2'] }],
  });
  const [a, r] = b.chips as [Machine, Machine];
  const w = (m: Machine, addr: number, v: number): void => m.bus.write(addr, 4, v);
  a.bus.writeFlashDirect(0, wordsToBytes([...program, ...loop, jal(0, -4 * loop.length)]));
  r.bus.writeFlashDirect(0, Uint8Array.of(0x6f, 0, 0, 0)); // j .
  for (const m of b.chips) {
    w(m, RCC + 4, 0); // HCLK = HSI
    w(m, RCC + 0x18, (1 << 11) | (1 << 5) | (1 << 4) | (1 << 2) | 1); // TIM1, GPIOD, GPIOC, GPIOA, AFIO
    w(m, RCC + 0x1c, 1); // TIM2
  }
  // b: PWM of TIM1: CH1 on PD2, CH1N on PD0 (the other level), CH2 on PA1
  w(r, GPIOD, 0x44444b4b);
  w(r, 0x40010800, 0x444444b4);
  w(r, TIM1 + 0x2c, 451);
  w(r, TIM1 + 0x34, 200);
  w(r, TIM1 + 0x38, 133);
  w(r, TIM1 + 0x18, 0x6060);
  w(r, TIM1 + 0x20, 0x15);
  w(r, TIM1 + 0x44, 0x8000);
  w(r, TIM1 + 0x14, 1);
  w(r, TIM1, 1);
  // a: line 4 with both edges, TIM2 counts the edges of PD4 (TI1), TIM1 those of PD2 or of the LSI
  w(a, RCC + 0x24, 1); // LSI
  w(a, EXTI + 8, 1 << 4);
  w(a, EXTI + 12, 1 << 4);
  w(a, EXTI, 1 << 4);
  for (const t of [TIM1, TIM2]) {
    w(a, t + 0x18, 1);
    w(a, t + 0x20, 1);
    w(a, t + 0x08, 0x57);
    w(a, t, 1);
  }
  expect(a.bus.peek(GPIOC, 4)).toBe(0x44444444);
  return b;
}

describe('two chips: inputs that are cut off and switched while the other chip makes edges', () => {
  it.each(['instruction', 'calibrated'] as const)('causal = lockstep for every batch length (%s)', (model) => {
    const run = (scheduler: 'lockstep' | 'causal', batchNs: number): Board => {
      const b = mk(scheduler, batchNs, model);
      b.runUntilTime(600 * US);
      return b;
    };
    const ref = run('lockstep', 1000);
    const a = ref.chips[0]!;
    // many more edges than the 60 of b: the switching makes them
    expect(a.bus.peek(TIM2 + 0x24, 4)).toBeGreaterThan(100);
    expect(a.bus.peek(TIM1 + 0x24, 4)).toBeGreaterThan(100);
    expect(a.bus.peek(EXTI + 0x14, 4)).toBe(1 << 4);
    for (const batch of [1000, 7919, 50_000]) expect(diffBoards(run('causal', batch), run('lockstep', batch))).toBeNull();
    expect(diffBoards(run('causal', 1000), ref)).toBeNull();
  }, 120_000);

  it('a session that starts while a pin is in the analog mode replays the same edges (the gate of its input is in the file)', () => {
    // the pin is analog for 14 ms (2 · 56 000 cycles of 8 MHz), then a floating input with the pull-up of the board for 14 ms, and again
    const wait = [...li(7, 56_000), addi(7, 7, -1), bne(7, 0, -4)];
    // and TIM2 counts the edges of the input
    const tim2 = ([[0x18, 1], [0x20, 1], [0x08, 0x57], [0, 1]] as const).flatMap(([o, v]) => [...li(6, v), sw(6, 5, o)]);
    const setup = [...li(5, RCC + 0x18), ...li(6, 1 | (1 << 5)), sw(6, 5, 0), addi(6, 0, 1), sw(6, 5, 4), ...li(5, TIM2), ...tim2, ...li(8, GPIOD), ...li(10, 0x44404444), ...li(11, 0x44444444), sw(10, 8, 0)];
    const body = [...wait, sw(11, 8, 0), ...wait, sw(10, 8, 0)];
    const b = new Board({ chips: [{ chipId: 'a', timing: { model: 'instruction' } }], components: [{ id: 'pu', type: 'pullup' }], nets: [{ id: 'n', pins: ['a.PD4', 'pu.a'] }], reverse: { intervalNs: 2000 * US, budgetBytes: 1 } });
    b.loadFirmware('a', wordsToBytes([...setup, ...body, jal(0, -4 * body.length)]), 'a.bin');
    const input = (x: Board): Net => x.chips[0]!.gpio.D.inputNet(4);
    const starts: number[] = [];
    for (let from = 40_000 * US; from <= 120_000 * US; from += 40_000 * US) {
      b.runUntilTime(from); // (with this budget only the newest checkpoint stays: the session starts here)
      expect(b.timeline().startNs).toBe(from);
      starts.push(input(b).gate!.stateAt(from, -1, -1));
      const again = Board.fromSession(b.exportSession());
      const end = from + 30_000 * US;
      for (const x of [b, again]) x.runUntilTime(end);
      const count = (x: Board): number => x.chips[0]!.bus.peek(TIM2 + 0x24, 4);
      expect(count(b)).toBe(Math.floor((end - 14_100 * US) / (28_000 * US)) + 1); // when the analog mode ends, 14 ms, 42 ms, …
      expect(again.chips[0]!.saveState().peripherals['tim2']).toEqual(b.chips[0]!.saveState().peripherals['tim2']);
      expect(count(again)).toBe(count(b));
    }
    expect(new Set(starts)).toEqual(new Set([Drive.LOW, Drive.Z])); // cut off at one start, open at another
  }, 60_000);
});
