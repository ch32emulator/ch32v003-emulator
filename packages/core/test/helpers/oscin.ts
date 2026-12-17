// A clock at OSC_IN for the probes of the RCC (firmware/probe_rcc_b): on the boards TIM1 CH2 of the chip itself makes it on PA1 (P10 a in docs/PRUZKUM-PERIFERII.md). The emulator takes the HSE
// from the configuration of the board, not from the pin, so this bench looks at the registers of TIM1 and PA1 in short steps and tells the RCC what the pin carries.
import type { Board } from '../../src/board/board';
import type { Machine } from '../../src/machine';

const GPIOA = 0x40010800, TIM1 = 0x40012c00, RCC = 0x40021000;

/** The frequency on PA1 in Hz, 0: no clock. */
export function oscIn(m: Machine): number {
  const r = (a: number): number => m.bus.peek(a, 4);
  // with SYSCLK from the HSE the timer would count the clock it makes: the clock stops (measured, hse.sys)
  const sws = (r(RCC + 4) >>> 2) & 3;
  if (sws === 1 || (sws === 2 && (r(RCC + 4) & (1 << 16)) !== 0)) return 0;
  if (((r(GPIOA) >>> 4) & 0xb) !== 0xb || (r(TIM1) & 1) === 0 || (r(TIM1 + 0x20) & 0x10) === 0 || (r(TIM1 + 0x44) & 0x8000) === 0) return 0;
  return Math.round(m.rcc.hclkHz() / (((r(TIM1 + 0x28) & 0xffff) + 1) * ((r(TIM1 + 0x2c) & 0xffff) + 1)));
}

/** Run the board to `ns`; while the pin or the HSE is in use the bench looks each microsecond, otherwise each 50 µs, and each 5 ms while the chip stands. */
export function runWithOscIn(board: Board, m: Machine, ns: number): string {
  while (board.timeNs < ns) {
    const busy = !m.rcc.stopped && ((m.bus.peek(RCC, 4) & (1 << 16)) !== 0 || oscIn(m) !== 0);
    const r = board.runUntilTime(Math.min(ns, board.timeNs + (busy ? 1000 : m.rcc.stopped ? 5_000_000 : 50_000)));
    if (r.reason !== 'batch') return r.reason;
    m.rcc.setHseInput(oscIn(m));
  }
  return 'batch';
}
