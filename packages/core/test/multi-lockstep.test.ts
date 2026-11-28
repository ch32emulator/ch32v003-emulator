// M8: boards with several chips in lockstep (ZADANI.md §6.7, §13): the firmwares of firmware/multi run to the expected results.
import { describe, expect, it } from 'vitest';
import { PING_NETS, multiBoard, ringChips, ringNets } from './helpers/multi';

const MS = 1_000_000;

describe('uart_ping (two chips, lockstep)', () => {
  it('A sends five bytes, B echoes them; both print through their own debug console', () => {
    const t0 = Date.now();
    const mb = multiBoard([{ id: 'A', elf: 'uart_ping_a.elf' }, { id: 'B', elf: 'uart_ping_b.elf' }], PING_NETS);
    const r = mb.board.runUntilTime(20 * MS);
    expect(r.reason).toBe('batch');
    expect(mb.word('A', 'g_done')).toBe(1);
    expect(mb.word('A', 'g_ok')).toBe(5);
    expect(mb.word('A', 'g_err')).toBe(0);
    expect(mb.word('B', 'g_ok')).toBe(5);
    expect(mb.text('A')).toContain('A: done ok=5 err=0');
    expect(mb.text('B')).toContain('B: echo 5');
    expect(mb.board.warnings().map((w) => w.id)).toEqual([]);
    console.log(`uart_ping lockstep 20 ms: ${Date.now() - t0} ms real`);
  }, 120_000);
});

describe('uart_ring (lockstep)', () => {
  it.each([2, 5])('a token goes round a ring of %i chips', (n) => {
    const mb = multiBoard(ringChips(n), ringNets(n));
    mb.board.runUntilTime(40 * MS);
    expect(mb.word('c0', 'g_done')).toBe(1);
    expect(mb.word('c0', 'g_chips')).toBe(n);
    expect(mb.word('c0', 'g_rounds')).toBe(3);
    expect(mb.word('c0', 'g_err')).toBe(0);
    expect(mb.word('c1', 'g_forwarded')).toBe(3);
  }, 120_000);
});
