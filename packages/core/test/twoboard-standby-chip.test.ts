// M16, docs/PRUZKUM-PERIFERII.md 9 group E, A-046: standby of one of two wired chips (`firmware/probe_link` parts 3: E4, E5 and 5: E3; SLEEPER 0 = board A,
// 1 = board B). The board that sleeps loses its terminal on the chip, the other one prints everything: only its lines are compared
// (calibration/2026-12-18/probe-link-e45-sleeper<n>-<UID>.log, probe-link-e3-sleeper<n>-<UID>.log). See twoboard-i2c-chip.test.ts.
import { describe, it } from 'vitest';
import { type Allowed, UID, cases, chipRuns, compare, runTwo } from './helpers/twoboard';

const ALLOWED: Array<[RegExp, Allowed]> = [
  [/^hsi$/, { why: 'the real clocks of the boards drift with the temperature; the emulator has a fixed ratio', rule: 'near:3000' }],
  [/\.e4\.spi(\.miso)?$/, { why: 'the SPI slave of the chip goes on shifting in standby (on SCK); the emulator stops it with the clocks (A-046)', rule: 'any' }],
  [/\.e3\.(coarse|fine1|fine2)$/, { why: 'the wake from the sleep grid and from standby to a few cycles (the model of the wake, docs/TIMING.md, is calibrated to 15 cycles)', rule: 'any' }],
  // the chip wakes either some 11900 cycles of the other chip (48 MHz) after the edge or about 200 later, alternating with the phase of the edge every 2 cycles of its HSI
  // (fine2); the emulator has the shorter one only (wake.standby, docs/PWR.md): not modelled
  [/\.e3\.wake$/, { why: 'the wake from standby, 247 us, or some 200 cycles later on the chip depending on the phase of the edge (not modelled)', rule: 'near:220' }],
];

for (const part of [3, 5] as const) {
  for (const sleeper of [0, 1] as const) {
    const observer = sleeper === 0 ? 'B' : 'A';
    describe(`firmware/probe_link part ${part}, board ${sleeper === 0 ? 'A' : 'B'} sleeps`, () => {
      it(`board ${observer} prints what it printed, except the lines listed with their reason`, { timeout: 7_200_000 }, () => {
        const r = runTwo(`probe_link${part}s${sleeper}.elf`, 'LINKPROBE');
        const file = `probe-link-${part === 3 ? 'e45' : 'e3'}-sleeper${sleeper}-${UID[observer]}.log`;
        compare(cases(r[observer], 'LINKPROBE'), chipRuns(file, 'LINKPROBE'), ALLOWED, observer);
      });
    });
  }
}
