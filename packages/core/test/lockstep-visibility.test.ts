// M8: the rule of visibility (ZADANI.md §6.2): an instruction accesses the bus at the time of its start, a read with the key
// (t, index, order) sees exactly the changes with a smaller key; in the same nanosecond the chip with the smaller index goes first.
import { describe, expect, it } from 'vitest';
import { Board } from '../src/board/board';
import { sliceLimitNs } from '../src/board/lockstep';
import { addi, jal, li, lw, nop, sw, wordsToBytes } from './helpers/asm';

const GPIOD = 0x40011400;

/** Writer: PD0 becomes an output and goes high with the store at instruction `target`. */
function writerProgram(target: number): number[] {
  const w = [...li(10, GPIOD), ...li(11, 0x4444_4441), sw(11, 10, 0), addi(12, 0, 1)];
  while (w.length < target) w.push(nop());
  w.push(sw(12, 10, 0x10)); // BSHR: PD0 high
  w.push(jal(0, 0));
  return w;
}

/** Reader: INDR is read at instruction `target`, the value goes to SRAM 0x2000_0000. */
function readerProgram(target: number): number[] {
  const w = [...li(10, GPIOD), ...li(11, 0x2000_0000)];
  while (w.length < target) w.push(nop());
  w.push(lw(13, 10, 8)); // INDR
  w.push(sw(13, 11, 0));
  w.push(jal(0, 0));
  return w;
}

function run(writerFirst: boolean, writerHsi: number, readerHsi: number, writerTarget: number, readerTarget: number): number {
  const writer = { chipId: 'W', timing: { model: 'instruction' as const }, clock: { hsiHz: writerHsi } };
  const reader = { chipId: 'R', timing: { model: 'instruction' as const }, clock: { hsiHz: readerHsi } };
  const b = new Board({ chips: writerFirst ? [writer, reader] : [reader, writer], nets: [{ id: 'N', pins: ['W.PD0', 'R.PD0'] }] });
  b.chip('W').bus.writeFlashDirect(0, wordsToBytes(writerProgram(writerTarget)));
  b.chip('R').bus.writeFlashDirect(0, wordsToBytes(readerProgram(readerTarget)));
  for (const c of b.chips) c.bus.write(0x40021018, 4, 1 << 5); // the clock of port D
  b.runUntilTime(8_000);
  return b.chip('R').bus.peek(0x2000_0000, 4) & 1;
}

describe('visibility of a write and a read in the same nanosecond', () => {
  // both access the bus at 1500 ns: the writer's 12th instruction at 8 MHz (125 ns per cycle), the reader's 24th at 16 MHz (62.5 ns)
  it('the writer has the smaller index: the reader sees the write', () => {
    expect(run(true, 24_000_000, 48_000_000, 12, 24)).toBe(1);
  });

  it('the writer has the larger index: the reader does not see the write', () => {
    expect(run(false, 24_000_000, 48_000_000, 12, 24)).toBe(0);
  });

  it('the same holds with the clocks exchanged (the reader is the slower chip)', () => {
    // writer 16 MHz: instruction 24 at 1500 ns; reader 8 MHz: instruction 12
    expect(run(true, 48_000_000, 24_000_000, 24, 12)).toBe(1);
    expect(run(false, 48_000_000, 24_000_000, 24, 12)).toBe(0);
  });

  it('one nanosecond later the write is visible to everybody, one earlier to nobody', () => {
    expect(run(false, 24_000_000, 48_000_000, 12, 25)).toBe(1); // reader at 1562 ns
    expect(run(true, 24_000_000, 48_000_000, 12, 23)).toBe(0); // reader at 1437 ns
  });
});

describe('slice limit (shared rule of the schedulers)', () => {
  it('the chip with the smaller index also runs what starts exactly at the other key', () => {
    expect(sliceLimitNs(1000, 1, 0)).toBe(1001);
    expect(sliceLimitNs(1000, 1, 2)).toBe(1000);
  });
});
