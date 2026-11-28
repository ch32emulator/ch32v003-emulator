// A reference UART decoder over the history of a net (independent of the emulated USART): finds start bits, samples every bit in
// its middle by TIME, so that a wrong bit duration of the emulated transmitter would show up.
import type { Board } from '../../src/board/board';

export interface DecodedFrame {
  readonly startNs: number;
  readonly byte: number;
  readonly ok: boolean;
  /** Time of the rising edge that ends the stop bit (or the end of the nominal stop bit). */
  readonly endNs: number;
}

/** Level of `net` at time `t` from its waveform (list of changes). */
export function levelAt(wf: Array<{ timeNs: number; code: number }>, t: number): number {
  let lv = wf[0]!.code & 1;
  for (const e of wf) {
    if (e.timeNs > t) break;
    lv = e.code & 1;
  }
  return lv;
}

export function decodeUart(board: Board, chip: number, pin: string, baud: number, untilNs: number, bits = 8): DecodedFrame[] {
  const wf = board.nets.waveform(board.nets.pinNet(chip, pin), 0, untilNs).filter((e) => (e.code >> 1) === 0);
  const bit = 1e9 / baud;
  const out: DecodedFrame[] = [];
  let t = 0;
  for (let k = 1; k < wf.length; k++) {
    const e = wf[k]!;
    if (e.timeNs < t || (e.code & 1) !== 0) continue; // a falling edge outside a frame
    let byte = 0;
    for (let i = 0; i < bits; i++) byte |= levelAt(wf, e.timeNs + (1.5 + i) * bit) << i;
    const stop = levelAt(wf, e.timeNs + (1.5 + bits) * bit);
    out.push({ startNs: e.timeNs, byte, ok: stop === 1, endNs: e.timeNs + (1 + bits + 1) * bit });
    t = e.timeNs + (1 + bits + 0.5) * bit;
  }
  return out;
}
