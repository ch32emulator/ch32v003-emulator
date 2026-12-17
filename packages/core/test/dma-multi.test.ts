// The DMA of a chip that has run ahead of its neighbour reads the pins (GPIOx_INDR), causal = lockstep (docs/CAUSAL.md rule 1, A-026). Chip a watches nothing, so it has no horizon: its timer
// requests a transfer of INDR into a circular buffer while the CPU runs instructions of several cycles (a store to the GPIO, a taken branch) or sleeps. Chip b makes edges with a timer at
// moments that do not fit the clock of a. The value is that of the time of the transfer, not of the instruction or the interrupt entry under way.
import { describe, expect, it } from 'vitest';
import { Board } from '../src/board/board';
import type { Machine } from '../src/machine';
import { addi, csrrsi, csrrw, csrrwi, jal, li, mret, sw, wfi, wordsToBytes } from './helpers/asm';
import { diffBoards } from './helpers/compare';

const RCC = 0x40021000, GPIOC = 0x40011000, GPIOD = 0x40011400, TIM1 = 0x40012c00, TIM2 = 0x40000000, DMA = 0x40020000, RAM = 0x20000000;
const US = 1000;
const HANDLER = 0x400;
const N = 64;
const END = 400 * US;
type Model = 'instruction' | 'calibrated';

type Cpu = 'runs' | 'sleeps' | 'interrupts';

function mk(part: string, cpu: Cpu, scheduler: 'lockstep' | 'causal', batchNs: number, model: Model, shift: number): Board {
  const b = new Board({
    scheduler,
    batchNs,
    chips: [{ chipId: 'a', part, timing: { model } }, { chipId: 'b', timing: { model }, clock: { hsiHz: 24_200_000 } }],
    nets: [{ id: 'x', pins: ['b.PD2', 'a.PD4'] }],
  });
  const [a, r] = b.chips as [Machine, Machine];
  const w = (m: Machine, addr: number, v: number): void => m.bus.write(addr, 4, v);
  const loop = cpu === 'sleeps' ? [wfi(), jal(0, -4)] : [sw(9, 8, 0x10), addi(5, 5, 1), sw(10, 8, 0x10), jal(0, -12)];
  a.bus.writeFlashDirect(0, wordsToBytes([...li(7, HANDLER), csrrw(0, 0x305, 7), csrrwi(0, 0x804, 1), csrrsi(0, 0x300, 8), ...li(8, GPIOC), ...li(9, 1), ...li(10, 0x10000), ...loop]));
  a.bus.writeFlashDirect(HANDLER, wordsToBytes([...li(14, TIM2), sw(0, 14, 0x10), addi(12, 12, 1), mret()]));
  r.bus.writeFlashDirect(0, Uint8Array.of(0x6f, 0, 0, 0)); // j .
  for (const m of b.chips) {
    w(m, RCC + 4, 0); // HCLK = HSI
    w(m, RCC + 0x14, 5); // DMA1, SRAM
    w(m, RCC + 0x18, (1 << 11) | (1 << 5) | (1 << 4) | 1); // TIM1, GPIOD, GPIOC, AFIO
    w(m, RCC + 0x1c, 1); // TIM2
  }
  // a: PC0 is an output; TIM2 (period 97 cycles) requests channel 5 at its compare event, `shift` cycles behind its update (the interrupt): INDR → RAM, circular
  w(a, GPIOC, 0x44444443);
  w(a, DMA + 8 + 4 * 0x14 + 8, GPIOD + 8);
  w(a, DMA + 8 + 4 * 0x14 + 12, RAM + 0x100);
  w(a, DMA + 8 + 4 * 0x14 + 4, N);
  w(a, DMA + 8 + 4 * 0x14, 0x0aa1); // 32 bits, MINC, CIRC, EN
  w(a, TIM2 + 0x2c, 96);
  w(a, TIM2 + 0x34, shift);
  w(a, TIM2 + 0x0c, (1 << 9) | (cpu === 'interrupts' ? 1 : 0)); // CC1DE, UIE: the transfer falls into the entry of the interrupt (with the registers stacked by hardware)
  w(a, 0xe000e104, 1 << 6); // TIM2 (38)
  w(a, TIM2, 1);
  // b: PWM of TIM1 CH1 on PD2, period 18.6 µs
  w(r, GPIOD, 0x44444b44);
  for (const [o, v] of [[0x2c, 451], [0x34, 200], [0x18, 0x60], [0x20, 1], [0x44, 0x8000], [0x14, 1], [0, 1]] as const) w(r, TIM1 + o, v);
  b.runUntilTime(END);
  return b;
}

const samples = (b: Board): number[] => Array.from({ length: N }, (_, i) => (b.chips[0]!.bus.peek(RAM + 0x100 + 4 * i, 4) >>> 4) & 1);

describe('the DMA reads pins that another chip drives, causal = lockstep', () => {
  it.each([
    ['CH32V003, the CPU runs', 'CH32V003F4P6', 'runs'],
    ['CH32V003, interrupts', 'CH32V003F4P6', 'interrupts'],
    ['CH32V006, the CPU runs', 'CH32V006F8P7', 'runs'],
    ['CH32V006, the CPU sleeps', 'CH32V006F8P7', 'sleeps'],
  ] as const)('%s', (_name, part, cpu) => {
    for (const model of ['instruction', 'calibrated'] as const) {
      for (const [batch, shift] of [[1000, 4], [3001, 8], [7919, 12], [7919, 16], [50_000, 20], [1000 * US, 24]] as const) {
        const l = mk(part, cpu, 'lockstep', batch, model, shift);
        // the buffer holds the samples of the last 64 transfers, the PWM is high for 200 of 452 cycles
        const high = samples(l).reduce((x, y) => x + y, 0);
        expect(high).toBeGreaterThan(20);
        expect(high).toBeLessThan(36);
        if (cpu === 'interrupts') expect(l.chips[0]!.cpu.irqEntries).toBeGreaterThan(90);
        expect(diffBoards(mk(part, cpu, 'causal', batch, model, shift), l), `${model}, batch ${batch} ns`).toBeNull();
      }
    }
  }, 60_000);
});
