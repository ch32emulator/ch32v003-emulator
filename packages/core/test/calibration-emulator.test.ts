// M3, M16: the calibration firmware (stage 1 + hwcheck, ZADANI.md §5.11.3) runs in the emulator, prints a protocol in the CAL v1 format and
// its results match (a) the final measurement on the requester's chips (calibration/2026-12-19-<UID>-run<k>.log, M16): every measurement
// exactly, or within the spread of the chip, except the residuals listed in vectors/calibration-residuals.json (docs/ukoly/U4-nalezy.md),
// otherwise (b) the stored prediction of the timing table (a regression test of the model); (c) importing the emulator's own protocol must
// give back the table it was made from (round trip of scripts/calibration-import.mjs).
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { defaultTimingTable, validateTimingTable } from '../src/timing';
// @ts-expect-error plain JavaScript module (script library)
import { deriveParameters, parseProtocol, proposeTable } from '../../../scripts/lib/calibration.mjs';
import { firmwareBoard } from './helpers/firmwareUtil';
import { RESIDUALS_PATH, compareWithChip, finalLogs } from './helpers/calibrationChip';
import type { Residual } from './helpers/calibrationChip';

const here = path.dirname(fileURLToPath(import.meta.url));
const fixturePath = path.join(here, 'vectors/emulator-protocol.log');
const MS = 1_000_000;

/** Run calibration.elf in the emulator (calibrated model, the shipped table) and return its console output. */
function runCalibration(): string {
  const f = firmwareBoard(['calibration.elf']);
  let text = '';
  for (let ms = 50; ms <= 1000; ms += 50) {
    const r = f.board.runUntilTime(ms * MS);
    expect(r.reason).toBe('batch');
    text = f.text();
    if (text.includes('HWCHECK done')) return text;
  }
  throw new Error('the calibration firmware did not finish within 1 s of board time:\n' + text.slice(-400));
}

describe('firmware/calibration in the emulator', () => {
  const text = runCalibration();
  const proto = parseProtocol(text);
  // the prediction of the table (also when measured protocols exist and the comparison below is skipped): UPDATE_EMULATOR_PROTOCOL=1 rewrites it
  if (process.env['UPDATE_EMULATOR_PROTOCOL'] === '1') writeFileSync(fixturePath, text);

  it('prints a valid CAL v1 protocol: header, 6 configurations × 36 cases × 3 N (minus the unmeasured ones), HWCHECK lines, "CAL done"', () => {
    expect(proto.problems).toEqual([]);
    expect(proto.header['fw']).toBe('1.0.2');
    expect(proto.header['ch32fun']).toBe('6fb28a82eaa47915455ba239a20692c90d2bb26d');
    expect(proto.header['flash']).toBe('16');
    // JALR.PAIR does not fit into the SRAM buffer for N = 64 (printed as 0xffff, skipped by the parser): 3 RAM configurations
    expect(proto.cases).toHaveLength(6 * 36 * 3 - 3);
    expect(text).toContain('CAL done');
    expect(proto.hwchecks.length).toBeGreaterThan(50);
    const configs = new Set(proto.cases.map((c: { config: string }) => c.config));
    expect([...configs].sort()).toEqual(['24M.ACTLR0.FLASH', '24M.ACTLR0.RAM', '24M.ACTLR1.FLASH', '24M.ACTLR1.RAM', '48M.ACTLR1.FLASH', '48M.ACTLR1.RAM']);
  });

  it('the emulator is deterministic in the measurements: min = med = max everywhere', () => {
    for (const c of proto.cases as Array<{ id: string; config: string; n: number; min: number; med: number; max: number }>) {
      expect([c.id, c.config, c.n, c.min === c.med && c.med === c.max]).toEqual([c.id, c.config, c.n, true]);
    }
  });

  const measured = finalLogs();
  it.skipIf(measured.length > 0)('(no measured protocol yet) matches the stored prediction of the timing table', () => {
    expect(text).toBe(readFileSync(fixturePath, 'utf8'));
  });
  it.skipIf(measured.length === 0)('validation test: matches the final protocols of the chip (deterministic cases exactly, the others within the spread of the chip), except the listed residuals', () => {
    const r = compareWithChip(measured, new Map([[proto.header['fw'] as string, proto.cases]]), (fw) => fw === proto.header['fw']);
    expect(r.missing).toEqual([]);
    expect(r.compared).toBe(measured.length * proto.cases.length);
    const listed = new Map((JSON.parse(readFileSync(RESIDUALS_PATH, 'utf8')) as Residual[]).map((x) => [`${x.id}|${x.config}|${x.n}`, x.emulator]));
    for (const x of r.residuals) expect([x.id, x.config, x.n, x.chip, x.emulator]).toEqual([x.id, x.config, x.n, x.chip, listed.get(`${x.id}|${x.config}|${x.n}`)]);
  });

  it('round trip: the table derived by the importer from the emulator protocol agrees with the table the protocol came from', () => {
    const derived = deriveParameters(proto.cases);
    expect(derived.mismatches).toEqual([]);
    const base = defaultTimingTable();
    const proposed = validateTimingTable(proposeTable(base, derived, proto.header, 'emulator-protocol.log', '2026-01-01'));
    const baseValue = new Map(base.params.map((p) => [p.id, p.value]));
    expect(Object.keys(derived.params).length).toBeGreaterThan(20);
    for (const [id, d] of Object.entries(derived.params) as Array<[string, { value: number }]>) {
      expect([id, d.value]).toEqual([id, baseValue.get(id)]);
    }
    // every parameter keeps its value, so the proposal differs from the table only in provenance
    for (const p of proposed.params) expect([p.id, p.value]).toEqual([p.id, baseValue.get(p.id)]);
  });

  it('scripts/calibration-import.mjs processes the emulator protocol; the proposed table equals the shipped one value for value', () => {
    const out = mkdtempSync(path.join(tmpdir(), 'cal-import-'));
    const script = path.join(here, '../../../scripts/calibration-import.mjs');
    execFileSync(process.execPath, [script, fixturePath, '--out', out], { encoding: 'utf8' });
    const proposed = JSON.parse(readFileSync(path.join(out, 'emulator-protocol.timing.json'), 'utf8')) as { params: Array<{ id: string; value: number; source: string }> };
    const base = defaultTimingTable();
    const baseValue = new Map(base.params.map((p) => [p.id, p.value]));
    expect(proposed.params.length).toBe(base.params.length);
    for (const p of proposed.params) expect([p.id, p.value]).toEqual([p.id, baseValue.get(p.id)]);
    expect(proposed.params.filter((p) => p.source === 'measured').length).toBeGreaterThan(20);
  }, 60_000);
});
