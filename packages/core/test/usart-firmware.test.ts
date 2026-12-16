// M7 on firmware (ZADANI.md §8.2, §13): examples/uartdemo prints `Count: N` through USART1 (PD5, 115200 Bd, UART printf of ch32fun);
// the output is decoded from the history of the net PD5 by an independent decoder (helpers/uart.ts).
import { describe, expect, it } from 'vitest';
import { Board } from '../src/board/board';
import { utf8Decode } from '../src/util/utf8';
import { firmware } from './helpers/machine';
import { decodeUart } from './helpers/uart';

const MS = 1_000_000;

describe('examples/uartdemo', () => {
  it.each(['calibrated', 'instruction'] as const)('PD5 carries "Count: N\\n" at 115200 Bd, 8N1, one line per 100 ms (%s model)', (model) => {
    const b = new Board({ chips: [{ chipId: 'chip0', timing: { model } }] });
    b.chips[0]!.loadElf(firmware('uartdemo.elf'));
    b.runUntilTime(560 * MS);
    const frames = decodeUart(b, 0, 'PD5', 115200, 560 * MS);
    expect(frames.every((f) => f.ok)).toBe(true);
    const text = utf8Decode(frames.map((f) => f.byte));
    expect(text).toBe('Count: 0\nCount: 1\nCount: 2\nCount: 3\nCount: 4\n');
    // the first line leaves after SystemInit and Delay_Ms(50), then every 100 ms (two Delay_Ms(50) plus the 10 bit times of 9 bytes)
    const starts = frames.filter((_, i) => i % 9 === 0).map((f) => f.startNs);
    for (let k = 1; k < starts.length; k++) expect(starts[k]! - starts[k - 1]!).toBeGreaterThan(100 * MS);
    for (let k = 1; k < starts.length; k++) expect(starts[k]! - starts[k - 1]!).toBeLessThan(101.5 * MS);
    expect(b.warnings().map((w) => w.id)).toEqual([]);
  }, 120_000);

  it('one frame lasts BRR cycles per bit: ch32fun sets BRR = round(48 MHz / 115200) = 417 → 8687.5 ns per bit', () => {
    const b = new Board({ chips: [{ chipId: 'chip0', timing: { model: 'instruction' } }] });
    b.chips[0]!.loadElf(firmware('uartdemo.elf'));
    b.runUntilTime(120 * MS);
    expect(b.chips[0]!.bus.peek(0x40013808, 4)).toBe(417);
    const f = decodeUart(b, 0, 'PD5', 1e9 / 8687.5, 120 * MS);
    expect(f.length).toBeGreaterThan(8);
    expect(f.every((x) => x.ok)).toBe(true);
    // the program polls TC, which comes at the end of the stop bit: its next byte starts with the next bit of the generator (A-039)
    const gap = f[1]!.startNs - f[0]!.startNs - 10 * 8687.5;
    expect(Math.abs(gap - 8687.5)).toBeLessThanOrEqual(1);
  }, 60_000);
});
