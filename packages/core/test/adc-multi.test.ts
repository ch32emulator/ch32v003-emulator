// M16: the ADC triggered from a pin and the operational amplifier of the CH32V003 as a comparator between two chips, causal = lockstep (docs/CAUSAL.md). Chip b makes edges with a
// timer at moments that do not fit the clock of a; a converts by DMA at every rising edge on PD3 (DLYR in between) and b's other output goes through the amplifier of a to its own EXTI.
// No firmware: the registers are written by the test, the CPUs only loop.
import { describe, expect, it } from 'vitest';
import { Board } from '../src/board/board';
import type { Machine } from '../src/machine';
import { diffBoards } from './helpers/compare';

const RCC = 0x40021000, GPIOA = 0x40010800, GPIOD = 0x40011400, ADC = 0x40012400, TIM1 = 0x40012c00, TIM2 = 0x40000000, DMA = 0x40020000, AFIO = 0x40010000, EXTI = 0x40010400, EXTEN = 0x40023800, RAM = 0x20000000;
const US = 1000;
const code = (v: number): number => Math.round((v / 3.3) * 1023);

function mk(scheduler: 'lockstep' | 'causal', batchNs: number, dlyr: number): Board {
  const b = new Board({
    scheduler,
    batchNs,
    chips: [{ chipId: 'a', timing: { model: 'instruction' } }, { chipId: 'b', timing: { model: 'instruction' }, clock: { hsiHz: 24_200_000 } }],
    components: [{ id: 'v', type: 'analog', volts: 1, min: 0, max: 3.3, steps: [{ tNs: 450 * US, volts: 2 }] }],
    nets: [{ id: 'trigger', pins: ['b.PD2', 'a.PD3'] }, { id: 'in', pins: ['b.PA1', 'a.PA2'] }, { id: 'v', pins: ['v.out', 'a.PC4'] }],
  });
  const [a, r] = b.chips as [Machine, Machine];
  const w = (m: Machine, addr: number, v: number): void => m.bus.write(addr, 4, v);
  for (const m of b.chips) {
    m.bus.writeFlashDirect(0, Uint8Array.of(0x6f, 0, 0, 0)); // j .
    w(m, RCC + 4, 0); // HCLK = HSI
    w(m, RCC + 0x14, 1); // DMA1
    w(m, RCC + 0x18, (1 << 11) | (1 << 9) | (1 << 5) | (1 << 4) | (1 << 2) | 1); // TIM1, ADC1, GPIOD, GPIOC, GPIOA, AFIO
    w(m, RCC + 0x1c, 1); // TIM2
  }
  // b: PWM of TIM1, period 60 µs, CH1 on PD2 (trigger) and CH2 on PA1 (input of the amplifier)
  w(r, GPIOD, 0x44444b44);
  w(r, GPIOA, 0x444444b4);
  w(r, TIM1 + 0x28, 0);
  w(r, TIM1 + 0x2c, 1451);
  w(r, TIM1 + 0x34, 700);
  w(r, TIM1 + 0x38, 333);
  w(r, TIM1 + 0x18, 0x6060);
  w(r, TIM1 + 0x20, 0x11);
  w(r, TIM1 + 0x44, 0x8000);
  w(r, TIM1 + 0x14, 1);
  w(r, TIM1, 1);
  // a: the amplifier (+ PA2, − PA1 = 0 V), its output PD4 drives EXTI4 and TIM2 counts it (external clock from TI1)
  w(a, EXTEN, 1 << 16);
  w(a, AFIO + 8, 3 << 8);
  w(a, EXTI + 8, 1 << 4);
  w(a, EXTI, 1 << 4);
  w(a, TIM2 + 0x18, 1);
  w(a, TIM2 + 0x20, 1);
  w(a, TIM2 + 0x08, 0x57);
  w(a, TIM2, 1);
  // a: PC4 converted at every rising edge of PD3, circular DMA
  w(a, ADC + 0x34, 2);
  w(a, ADC + 0x50, dlyr);
  w(a, ADC + 8, 1);
  w(a, DMA + 8 + 8, ADC + 0x4c);
  w(a, DMA + 8 + 12, RAM + 0x100);
  w(a, DMA + 8 + 4, 32);
  w(a, DMA + 8, 0x5a1); // MSIZE, PSIZE 16 bits, MINC, CIRC, EN
  w(a, ADC + 8, 1 | (1 << 8) | (1 << 20) | (6 << 17)); // ADON, DMA, EXTTRIG, EXTSEL = pin
  return b;
}

describe('two chips: the ADC triggered from a pin, the amplifier as a comparator', () => {
  it.each([0, 25])('causal = lockstep for every batch length, DLYR = %i', (dlyr) => {
    const run = (scheduler: 'lockstep' | 'causal', batchNs: number): Board => {
      const b = mk(scheduler, batchNs, dlyr);
      b.runUntilTime(900 * US);
      return b;
    };
    const ref = run('lockstep', 1000);
    const a = ref.chips[0]!;
    const conversions = 32 - a.bus.peek(DMA + 8 + 4, 4);
    expect(conversions).toBeGreaterThanOrEqual(14);
    const data = Array.from({ length: conversions }, (_, i) => a.bus.peek(RAM + 0x100 + 2 * i, 2));
    expect(new Set(data)).toEqual(new Set([code(1), code(2)]));
    expect(a.bus.peek(TIM2 + 0x24, 4)).toBeGreaterThanOrEqual(14);
    expect(a.bus.peek(EXTI + 0x14, 4)).toBe(1 << 4);
    for (const batch of [1000, 7919, 50_000]) expect(diffBoards(run('causal', batch), run('lockstep', batch))).toBeNull();
    expect(diffBoards(run('causal', 1000), ref)).toBeNull();
  }, 120_000);
});
