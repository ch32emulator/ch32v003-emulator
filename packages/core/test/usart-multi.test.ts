// M16: USART between two chips, causal = lockstep (docs/CAUSAL.md): a sends a buffer by DMA and obeys CTS, which a timer of b switches at any moment; b receives by DMA
// with the idle line interrupt. No firmware: the registers are written by the test, the CPUs only loop.
import { describe, expect, it } from 'vitest';
import { Board } from '../src/board/board';
import type { Machine } from '../src/machine';
import { diffBoards } from './helpers/compare';

const RCC = 0x40021000, GPIOD = 0x40011400, USART1 = 0x40013800, TIM1 = 0x40012c00, DMA = 0x40020000, RAM = 0x20000000;
const US = 1000;
const TEXT = [0x55, 0x00, 0xff, 0x81, 0x7e, 0x0f];

function mk(scheduler: 'lockstep' | 'causal', batchNs: number, o: { ctlr1?: number; async?: boolean }): Board {
  const b = new Board({
    scheduler,
    batchNs,
    chips: [{ chipId: 'a', timing: { model: 'instruction' } }, { chipId: 'b', timing: { model: 'instruction' }, clock: { hsiHz: 24_200_000 } }],
    nets: [{ id: 'data', pins: ['a.PD5', 'b.PD6'] }, { id: 'cts', pins: ['b.PD2', 'a.PD3'] }],
  });
  const [a, r] = b.chips as [Machine, Machine];
  const w = (m: Machine, addr: number, v: number): void => m.bus.write(addr, 4, v);
  for (const m of b.chips) {
    m.bus.writeFlashDirect(0, Uint8Array.of(0x6f, 0, 0, 0)); // j .
    w(m, RCC + 4, 0); // HCLK = HSI
    w(m, RCC + 0x14, 1); // DMA1
    w(m, RCC + 0x18, (1 << 14) | (1 << 11) | (1 << 5) | 1); // USART1, TIM1, GPIOD, AFIO
  }
  const extra = o.ctlr1 ?? 0;
  // a: TX on PD5 (alternate function), CTS on PD3; DMA channel 4, circular
  w(a, GPIOD, 0x44b44444);
  TEXT.forEach((v, i) => w(a, RAM + 0x100 + 4 * i, v));
  w(a, DMA + 0x08 + 3 * 0x14 + 8, USART1 + 4);
  w(a, DMA + 0x08 + 3 * 0x14 + 12, RAM + 0x100);
  w(a, DMA + 0x08 + 3 * 0x14 + 4, TEXT.length);
  w(a, DMA + 0x08 + 3 * 0x14, 0x0ab1 | 0x10); // MSIZE, PSIZE 32 bits, MINC, CIRC, DIR, EN
  w(a, USART1 + 8, 48);
  w(a, USART1 + 0x14, 0x280 | 0x400); // DMAT, CTSE, CTSIE
  w(a, USART1 + 0x0c, 0x2008 | extra); // UE, TE
  // b: the PWM of TIM1 on PD2 (period 1 ms, 400 µs high), RX on PD6; DMA channel 5, circular
  w(r, GPIOD, 0x44444b44);
  w(r, TIM1 + 0x28, 23);
  w(r, TIM1 + 0x2c, 999);
  w(r, TIM1 + 0x34, 400);
  w(r, TIM1 + 0x18, 0x60);
  w(r, TIM1 + 0x20, 1);
  w(r, TIM1 + 0x44, 0x8000);
  w(r, TIM1 + 0x14, 1);
  w(r, TIM1, 1);
  w(r, DMA + 0x08 + 4 * 0x14 + 8, USART1 + 4);
  w(r, DMA + 0x08 + 4 * 0x14 + 12, RAM + 0x200);
  w(r, DMA + 0x08 + 4 * 0x14 + 4, 64);
  w(r, DMA + 0x08 + 4 * 0x14, 0x0aa1); // MSIZE, PSIZE 32 bits, MINC, CIRC, EN
  w(r, USART1 + 8, 48);
  w(r, USART1 + 0x14, 0x40); // DMAR
  w(r, USART1 + 0x0c, 0x2004 | extra | (o.async === false ? 0 : 0x10)); // UE, RE, IDLEIE
  return b;
}

describe('two chips: DMA, CTS from a timer, IDLE', () => {
  const run = (scheduler: 'lockstep' | 'causal', batchNs: number, o: { ctlr1?: number; async?: boolean }, ns: number): Board => {
    const b = mk(scheduler, batchNs, o);
    b.runUntilTime(ns);
    return b;
  };

  it('the bytes arrive in order, with pauses while CTS is high; IDLE and CTS are reported', () => {
    const b = run('causal', 50_000, {}, 1700 * US);
    const [a, r] = b.chips as [Machine, Machine];
    const n = 64 - r.bus.peek(DMA + 0x08 + 4 * 0x14 + 4, 4);
    const got = Array.from({ length: n }, (_, i) => r.bus.peek(RAM + 0x200 + 4 * i, 4));
    expect(got).toEqual(got.map((_, i) => TEXT[i % TEXT.length]));
    // 20 µs a byte, CTS low for 600 µs of every ms: the pauses count
    expect(b.nets.waveform(b.nets.net('data')!, 0, b.timeNs).length).toBeGreaterThan(50);
    expect(r.bus.peek(USART1, 4) & 0x10).toBe(0x10); // IDLE
    expect(a.bus.peek(USART1, 4) & 0x200).toBe(0x200); // CTS
    const falls = b.nets.waveform(b.nets.net('data')!, 0, b.timeNs).filter((e) => (e.code & 1) === 0).map((e) => e.timeNs);
    expect(falls.some((t, i) => i > 0 && t - falls[i - 1]! > 350 * US)).toBe(true);
  });

  it.each([
    ['8 bits', {}],
    ['9 bits, parity', { ctlr1: 0x1400 }],
    ['nobody reacts but the DMA', { async: false }],
  ])('causal = lockstep: %s, for several lengths of the batch', (_name, o) => {
    for (const batch of [1000, 7919, 50_000]) expect(diffBoards(run('causal', batch, o, 2200 * US), run('lockstep', batch, o, 2200 * US)), `batch ${batch}`).toBeNull();
  }, 120_000);
});
