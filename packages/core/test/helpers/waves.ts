// Measurements of waveforms on nets (periods, duty cycles, phases) for the timer tests.
import type { Board } from '../../src/board/board';

export interface Edge { t: number; level: number }

/** Level changes of pin `pin` of chip `chip` in [t0, t1) (the level before t0 is the first element with t = t0). */
export function edges(board: Board, chip: number, pin: string, t0: number, t1: number): Edge[] {
  const net = board.nets.pinNet(chip, pin);
  const w = board.nets.waveform(net, t0, t1);
  const out: Edge[] = [];
  for (const e of w) {
    const level = e.code & 1;
    if (out.length === 0 || out[out.length - 1]!.level !== level) out.push({ t: e.timeNs, level });
  }
  return out;
}

export interface PwmMeasure { periodNs: number; highNs: number; duty: number; rises: number[]; falls: number[] }

/** Period and duty measured from the rising / falling edges in [t0, t1). */
export function pwm(board: Board, chip: number, pin: string, t0: number, t1: number): PwmMeasure {
  const e = edges(board, chip, pin, t0, t1).slice(1);
  const rises = e.filter((x) => x.level === 1).map((x) => x.t);
  const falls = e.filter((x) => x.level === 0).map((x) => x.t);
  const periods: number[] = [];
  for (let i = 1; i < rises.length; i++) periods.push(rises[i]! - rises[i - 1]!);
  const periodNs = periods.length ? periods.reduce((a, b) => a + b, 0) / periods.length : NaN;
  const highs: number[] = [];
  for (const r of rises) {
    const f = falls.find((x) => x > r);
    if (f !== undefined) highs.push(f - r);
  }
  const highNs = highs.length ? highs.reduce((a, b) => a + b, 0) / highs.length : NaN;
  return { periodNs, highNs, duty: highNs / periodNs, rises, falls };
}
