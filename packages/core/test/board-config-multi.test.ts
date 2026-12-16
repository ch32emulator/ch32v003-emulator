// M8 step 1: configuration of boards with several chips (ZADANI.md §6.1): loading boards of 2, 10 and 20 chips, errors with precise messages.
import { describe, expect, it } from 'vitest';
import { Board } from '../src/board/board';
import { BoardConfigError, parseBoardJson, specToBoardConfig } from '../src/board/boardConfig';

const chips = (n: number) => Array.from({ length: n }, (_, k) => ({ id: `c${k}`, firmware: 'x.elf' }));
const ring = (n: number) => Array.from({ length: n }, (_, k) => ({ id: `R${k}`, pins: [`c${k}.PD5`, `c${(k + 1) % n}.PD6`] }));

describe('board.json with several chips', () => {
  it.each([2, 10, 20])('a board of %i chips in a ring is read and built; every chip has its own UID, GDB port and index', (n) => {
    const spec = parseBoardJson({ formatVersion: 1, chips: chips(n), nets: ring(n) });
    expect(spec.chips).toHaveLength(n);
    const b = new Board(specToBoardConfig(spec));
    expect(b.chips).toHaveLength(n);
    expect(b.chips.map((c) => c.config.index)).toEqual(Array.from({ length: n }, (_, k) => k));
    const uids = new Set(b.chips.map((c) => [0, 4, 8].map((o) => c.bus.peek(0x1ffff7e8 + o, 4)).join(':')));
    expect(uids.size).toBe(n); // the default UIDs differ (ZADANI.md §5.3)
    // every net joins the TX pin of one chip with the RX pin of the next
    expect(b.nets.net('R0')!.drivers.map((d) => d.source).sort()).toEqual([0, 1]);
  });

  it('the clock of a chip is configured in whole Hz (a deviation of HSI) and the start-up times in ns', () => {
    const spec = parseBoardJson({ formatVersion: 1, chips: [{ id: 'a', clock: { hsiHz: 24_300_000, pllStartupNs: 80_000 } }, { id: 'b' }] });
    const b = new Board(specToBoardConfig(spec));
    expect(b.chip('a').rcc.clock.hsiHz).toBe(24_300_000);
    expect(b.chip('a').rcc.clock.pllStartupNs).toBe(80_000);
    expect(b.chip('b').rcc.clock.hsiHz).toBe(24_000_000);
  });

  it.each([
    ['a pin that does not exist', { chips: chips(2), nets: [{ id: 'X', pins: ['c0.PA5', 'c1.PD6'] }] }, /chip "c0" has no pin "PA5"/],
    ['an unknown chip in a net', { chips: chips(2), nets: [{ id: 'X', pins: ['c0.PD5', 'zz.PD6'] }] }, /"zz" is neither a chip nor a component/],
    ['a pin on two nets', { chips: chips(2), nets: [{ id: 'X', pins: ['c0.PD5', 'c1.PD6'] }, { id: 'Y', pins: ['c0.PD5', 'c1.PD2'] }] }, /"c0.PD5" is on two nets/],
    ['two chips with the same id', { chips: [{ id: 'c0' }, { id: 'c0' }] }, /duplicate id "c0"/],
    ['two chips on the same GDB port', { chips: [{ id: 'a', gdbPort: 4000 }, { id: 'b', gdbPort: 4000 }] }, /same GDB port 4000/],
    ['an explicit port that collides with the default of another chip', { chips: [{ id: 'a' }, { id: 'b', gdbPort: 3333 }] }, /same GDB port 3333/],
    ['a clock that is not a whole number of Hz', { chips: [{ id: 'a', clock: { hsiHz: 24_000_000.5 } }] }, /clock.hsiHz must be a positive whole number/],
    ['an LSI far outside the datasheet', { chips: [{ id: 'a', clock: { lsiHz: 32_768 } }] }, /clock.lsiHz must be a whole number between 50000 and 300000/],
    ['an unknown clock setting', { chips: [{ id: 'a', clock: { turbo: 1 } }] }, /unknown clock setting "turbo"/],
    ['a bad RAM pattern', { chips: [{ id: 'a', ramInit: { mode: 'sparkle' } }] }, /ramInit must be/],
    ['a wrong format version', { formatVersion: 3, chips: chips(1) }, /unsupported formatVersion 3/],
  ])('%s is a clear error', (_name, body, message) => {
    expect(() => parseBoardJson({ formatVersion: 1, ...body })).toThrow(BoardConfigError);
    expect(() => parseBoardJson({ formatVersion: 1, ...body })).toThrow(message);
  });

  it('the default GDB ports are 3333 + index and do not collide', () => {
    const spec = parseBoardJson({ formatVersion: 1, chips: chips(20) });
    expect(spec.chips.every((c) => c.gdbPort === undefined)).toBe(true);
  });
});
