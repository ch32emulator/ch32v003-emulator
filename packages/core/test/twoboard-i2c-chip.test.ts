// M16, docs/PRUZKUM-PERIFERII.md 9 group B, A-042: I2C1 between two chips against the two wired boards. `firmware/probe_i2c` (parts 1 and 2) runs on a board of
// two chips wired like the boards (helpers/twoboard.ts) and every line of each chip is compared with the captures of its board
// (calibration/2026-12-18/probe-i2c-<UID>.log: part 1, part 2, part 1, part 2). Lines that may differ are listed with the reason and a rule.
import { describe, it } from 'vitest';
import { type Allowed, UID, cases, chipRuns, compare, runTwo } from './helpers/twoboard';

const ALLOWED: Array<[RegExp, Allowed]> = [
  [/^hsi$/, { why: 'the real clocks of the boards drift with the temperature; the emulator has a fixed ratio', rule: 'near:3000' }],
  [/\.rise$/, { why: 'the rise of a line through the 5.1 kOhm pull-up: the nets of the emulator are ideal (ZADANI.md §6.3)', rule: 'any' }],
  [/\.fm\.ccr0\./, { why: 'CCR 0 = 4096: a byte lasts longer than the timeouts of the probe, the times between its writes follow its loops (timing of the CPU)', rule: 'any' }],
  [/\.fm\.duty1\.[12]$/, { why: 'a low period of 16 cycles: the write of the probe and the rise of SCL change their order by the rise through the pull-up', rule: 'any' }],
  [/\.sm\.ccr4\./, { why: 'below the minimum CCR the data hold (11 cycles) is longer than the low period: the chip clocks the byte without visible data edges', rule: 'any' }],
  [/\.(sm|fm)[.a-z0-9]*\.[12p]$/, { why: 'the rise of SCL and SDA through the pull-up (2 to 4 cycles) and the periods that count from the rise seen', rule: 'rise' }],
  [/\.stretched\.[sf]$/, { why: 'the rise of SCL through the pull-up', rule: 'rise' }],
  [/\.swrst\.[01]$/, { why: 'the rise of SCL and SDA through the pull-up', rule: 'rise' }],
  [/\.slave\.release\.f/, { why: 'the rise of SCL and the release on the chip that varies by ±4 cycles', rule: 'near:10' }],
  [/\.slave\.react$/, { why: 'the rise of a released SDA and the phase of the clocks of the two chips (±1 cycle)', rule: 'near:4' }],
  [/\.sample\./, { why: 'the rise of SCL and SDA through the pull-up moves the limits by 2 to 4 cycles', rule: 'any' }],
  [/\.nostretch\./, { why: 'underrun of NOSTRETCH: the chip sends other bytes in each run', rule: 'any' }],
  [/\.txn\.read2\./, { why: 'two bytes read without POS: the chip stays in a state the emulator does not model (the slave keeps BUSY)', rule: 'any' }],
  [/\.busy\.[34]$/, { why: 'the last value is the time of the STOP of the other board, which depends on its program', rule: 'any' }],
  [/\.pec\.[34]$/, { why: 'the PEC of a slave transmitter: the chip sends another byte (Q-038)', rule: 'any' }],
  [/\.filter\.sda$/, { why: 'a short START and STOP in one high period: the chip does not set BERR (Q-038)', rule: 'any' }],
  [/\.remap\.slave$/, { why: 'the lines float behind the pulls of the other board: the emulator reads 0 (A-015), the chip keeps the charge', rule: 'any' }],
  [/\.arlo\.[123]$/, { why: 'the START of the other master in the high period: BERR depends on the polling of STAR1 against the lazy bus monitor', rule: 'any' }],
];

for (const part of [1, 2] as const) {
  describe(`firmware/probe_i2c part ${part} on two chips against the boards`, () => {
    it('both chips print what their boards printed, except the lines listed with their reason', { timeout: 3_600_000 }, () => {
      const r = runTwo(`probe_i2c${part}.elf`, 'I2CPROBE');
      for (const side of ['A', 'B'] as const) {
        const runs = chipRuns(`probe-i2c-${UID[side]}.log`, 'I2CPROBE');
        compare(cases(r[side], 'I2CPROBE'), [runs[part - 1]!, runs[part + 1]!], ALLOWED, side);
      }
    });
  });
}
