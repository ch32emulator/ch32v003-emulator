// UART decoder for the logic analyzer (ZADANI.md §12): 8N1 (or 8E1 / 8O1) frames from the changes of a net. Independent of the emulated USART.
import type { WaveformInfo } from '@ch32v003/core';

export interface UartFrame {
  readonly startNs: number;
  readonly endNs: number;
  readonly byte: number;
  /** Stop bit read as 1 (and parity right, when parity is on). */
  readonly ok: boolean;
}

/** Level of the waveform at time `t` (a change at `t` is seen). */
export function levelAt(w: Pick<WaveformInfo, 'initial' | 'edges'>, t: number): 0 | 1 {
  let lv = w.initial;
  for (const [te, l] of w.edges) {
    if (te > t) break;
    lv = l;
  }
  return lv;
}

/** Frames of `data` bits (8) with optional parity, the middle of every bit sampled by TIME (`baud` in bit/s). */
export function decodeUart(w: Pick<WaveformInfo, 'initial' | 'edges'>, baud: number, opts: { parity?: 'none' | 'even' | 'odd'; bits?: number } = {}): UartFrame[] {
  const bits = opts.bits ?? 8;
  const parity = opts.parity ?? 'none';
  const bit = 1e9 / baud;
  const out: UartFrame[] = [];
  let until = -Infinity;
  for (const [te, l] of w.edges) {
    if (l !== 0 || te < until) continue; // a falling edge outside a frame is a start bit
    let value = 0;
    let ones = 0;
    for (let i = 0; i < bits; i++) {
      const b = levelAt(w, te + (1.5 + i) * bit);
      value |= b << i;
      ones += b;
    }
    let k = 1 + bits;
    let ok = true;
    if (parity !== 'none') {
      const p = levelAt(w, te + (k + 0.5) * bit);
      ok = ((ones + p) & 1) === (parity === 'even' ? 0 : 1);
      k++;
    }
    ok = ok && levelAt(w, te + (k + 0.5) * bit) === 1;
    out.push({ startNs: te, endNs: te + (k + 1) * bit, byte: value, ok });
    until = te + (k + 0.5) * bit;
  }
  return out;
}
