// M16, docs/PRUZKUM-PERIFERII.md 9 groups D and E, A-017, A-039: USART1 between two chips and the ADC trigger from PC2 (part 1) against the two wired boards
// (calibration/2026-12-18/probe-link-<UID>.log). See twoboard-i2c-chip.test.ts.
import { describe, expect, it } from 'vitest';
import { type Allowed, UID, cases, chipRuns, compare, runTwo } from './helpers/twoboard';

const ALLOWED: Array<[RegExp, Allowed]> = [
  [/^hsi$/, { why: 'the real clocks of the boards drift with the temperature; the emulator has a fixed ratio', rule: 'near:3000' }],
  [/\.rate\.(55|00)$/, { why: 'the limits of the tolerance move by 1 or 2 steps of BRR from run to run on the chip', rule: 'any' }],
  [/\.rts$/, { why: 'the polling loop sees RTS and RXNE every 40 to 50 cycles', rule: 'near:60' }],
  [/^A\.sync\.#8$/, { why: 'the chip itself: one run of board A set NE in case 7 (35/e4), its other run and both runs of board B did not (35/e0, as the emulator)', rule: 'any' }],
  // adc.pd3 (from the own pin to STRT) agreed with the model of 2026-12-19 (docs/ukoly/U4-nalezy.md); since fetch.sram.enter 1 (table 2.0.1, decided 2026-12-20,
  // Q-039) both are a cycle short again, adc.pc2 too
  [/^[AB]\.adc\.(pd3|pc2)$/, { why: 'the routines that start the edge and poll STRT run in SRAM, called from flash: with fetch.sram.enter 1 (decided 2026-12-20) the emulator gives 79 and 69, both boards 80 and 70; the calls into SRAM are the known residual Q8 (vectors/calibration-residuals.json)', rule: 'near:1' }],
];

describe('firmware/probe_link part 1 on two chips against the boards', () => {
  it('both chips print what their boards printed, except the lines listed with their reason', { timeout: 3_600_000 }, () => {
    const r = runTwo('probe_link1.elf', 'LINKPROBE');
    for (const side of ['A', 'B'] as const) compare(cases(r[side], 'LINKPROBE'), chipRuns(`probe-link-${UID[side]}.log`, 'LINKPROBE'), ALLOWED, side);
    expect(cases(r.A, 'LINKPROBE').get('A.sync.#8'), 'the line listed for the runs of the chip is the one of its other run').toBe('7 35/e0');
  });
});

// Part 4 (E6, CSS with SYSCLK from the HSE of board B fed by the MCO of board A over wire 9) is not run here: the emulator has no HSE fed by a pin (its HSE
// is an oscillator of the chip; a failure is the input `failHse`, rcc tests). The capture stays as the reference: probe-link-e6-<UID>.log.
