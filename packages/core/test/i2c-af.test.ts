// I2C1 behind an address nobody acknowledged, when the program leaves AF set (Q-055, faze/F16-arduino.md M41): the flag of an earlier transfer stops nothing.
// `firmware/probe_i2c_af` line by line against the two boards (calibration/2026-12-31/probe-i2c-af-<UID>.log, two runs), and `firmware/i2c_scan`, which looks
// for devices like the Wire library of the Arduino core. There the own changes of a chip do not cut its slices to single instructions (docs/CAUSAL.md).
import { describe, expect, it } from 'vitest';
import type { BoardConfig } from '../src/board/board';
import { diffBoards } from './helpers/compare';
import { multiBoard } from './helpers/multi';
import type { MultiBoard } from './helpers/multi';
import { UID, cases, chipRuns, compare, runTwo } from './helpers/twoboard';

const MS = 1_000_000;
const PULLS = [{ id: 'r1', type: 'pullup', ohms: 4700 }, { id: 'r2', type: 'pullup', ohms: 4700 }];
const EEPROM = { id: 'ee', type: 'eeprom-24c02', address: 0x50, writeCycleNs: 5 * MS };

function scan(cfg: Partial<BoardConfig> = {}, slave = false): MultiBoard {
  const more = (pin: string): string[] => (slave ? [`S.${pin}`] : []);
  return multiBoard(
    [{ id: 'A', elf: 'i2c_scan.elf' }, ...(slave ? [{ id: 'S', elf: 'i2c_slave.elf' }] : [])],
    [
      { id: 'SDA', pins: ['A.PC1', 'ee.sda', 'r1.a', ...more('PC1')] },
      { id: 'SCL', pins: ['A.PC2', 'ee.scl', 'r2.a', ...more('PC2')] },
    ],
    { ...cfg, components: [EEPROM, ...PULLS] } as Partial<BoardConfig>,
  );
}

describe('I2C1 with an AF left over from an earlier transfer (Q-055)', () => {
  it('firmware/probe_i2c_af prints on both chips what the boards printed, every line', { timeout: 120_000 }, () => {
    const r = runTwo('probe_i2c_af.elf', 'I2CAF');
    for (const side of ['A', 'B'] as const) {
      const runs = chipRuns(`probe-i2c-af-${UID[side]}.log`, 'I2CAF', '2026-12-31');
      expect(runs.length).toBe(2);
      compare(cases(r[side], 'I2CAF'), runs, [], side);
    }
  });

  it('a scan of addresses finds the EEPROM, and the byte written behind it reads back', () => {
    const b = scan();
    b.board.runUntilTime(24 * MS);
    expect(b.text('A')).toBe('found 50\nread 5a errors 0\n');
    expect([b.word('A', 'g_count'), b.word('A', 'g_found'), b.word('A', 'g_done')]).toEqual([1, 0x50, 1]);
  });

  it('the chip that waits for the bus runs in long slices', () => {
    const b = scan();
    b.board.runUntilTime(24 * MS);
    // about one slice for every edge the chip makes; it was one for every few instructions (over 100 000)
    expect(b.board.stats.slices).toBeLessThan(2000);
  });
});

describe('own changes of a chip in the causal scheduler: causal = lockstep', () => {
  it.each([
    ['one chip and the EEPROM', false, {}],
    ['one chip, slices of 700 ns', false, { maxSliceNs: 700 }],
    ['one chip, batches of 13 us', false, { batchNs: 13_000 }],
    ['with a slave chip on the same bus', true, {}],
  ] as const)('%s', { timeout: 120_000 }, (_n, slave, cfg) => {
    const l = scan({ scheduler: 'lockstep' }, slave);
    const c = scan(cfg as Partial<BoardConfig>, slave);
    // (two chips on one bus are slow in the lockstep; 5 ms reach the address of the EEPROM)
    for (const t of slave ? [2 * MS, 5 * MS] : [3 * MS, 9 * MS, 20 * MS]) {
      l.board.runUntilTime(t);
      c.board.runUntilTime(t);
      expect(diffBoards(l.board, c.board, slave)).toBeNull();
    }
    expect(c.text('A')).toBe(l.text('A'));
  });
});
