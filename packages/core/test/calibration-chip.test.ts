// M16: the calibrated model against the final measurement (calibration/2026-12-19-<UID>-run<k>.log: two CH32V003F4P6, two runs each, the four
// calibration stages, 2054 measurements per log with the same median in all four; docs/ukoly/U3-nalezy.md). The model after the decisions Q1 to
// Q8 of 2026-12-19 (docs/TIMING.md "Rozšíření modelu", docs/ukoly/U4-nalezy.md) reproduces most of them; the rest is listed EXACTLY in
// vectors/calibration-residuals.json (case, configuration, N, chip, emulator, reason), so that any change of the model that moves one shows up
// here. A residual that disappears, or a new one, fails the test: look at it, then rewrite the list (UPDATE_CALIBRATION_RESIDUALS=1).
import { readFileSync, writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { RESIDUALS_PATH, compareWithChip, emulatorStages, finalLogs } from './helpers/calibrationChip';
import type { Residual } from './helpers/calibrationChip';

const key = (r: Residual): string => `${r.id}|${r.config}|${r.n}`;

describe('the calibrated model against the chip (final measurement 2026-12-19)', () => {
  const logs = finalLogs();
  const emu = emulatorStages();

  it('has the four final logs and the emulator protocols of the same firmware versions', () => {
    expect(logs.length).toBe(4);
    expect([...emu.keys()].sort()).toEqual(['1.0.2', '2.1.0', '3.1.0', '4.0.0']);
  });

  it('every measurement agrees with the chip (exactly, or within the spread of the chip), except the listed residuals, which are exactly what they are', () => {
    const r = compareWithChip(logs, emu);
    expect(r.missing).toEqual([]);
    expect(r.compared).toBe(4 * 2054);
    const got = [...r.residuals].sort((a, b) => (key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0));
    if (process.env['UPDATE_CALIBRATION_RESIDUALS'] === '1') writeFileSync(RESIDUALS_PATH, JSON.stringify(got, null, 1) + '\n');
    const listed = JSON.parse(readFileSync(RESIDUALS_PATH, 'utf8')) as Residual[];
    expect(got).toEqual(listed);
    // every residual has a reason of docs/ukoly/U4-nalezy.md
    expect(got.filter((x) => x.reason === 'unexplained')).toEqual([]);
  });
});
