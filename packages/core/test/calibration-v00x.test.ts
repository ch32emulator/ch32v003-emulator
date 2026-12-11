// M21 (faze/F10): the calibration firmware built for the CH32V00x (calibration-v00x.elf: the same sources with the MUL.C32 case and LATENCY 2 at 48 MHz) runs in the emulator on a
// CH32V006; its protocol is the prediction of the table ch32v00x.timing.json (a regression test of the model of the core V2C, ZADANI.md §5.11.3) and the importer gives the table back.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { defaultTimingTable } from '../src/timing';
// @ts-expect-error plain JavaScript module (script library)
import { deriveParameters, parseProtocol } from '../../../scripts/lib/calibration.mjs';
import { firmwareBoard } from './helpers/firmwareUtil';

const here = path.dirname(fileURLToPath(import.meta.url));
const fixture = path.join(here, 'vectors/emulator-protocol-v00x.log');
const MS = 1_000_000;

function runCalibration(): string {
  const f = firmwareBoard(['calibration-v00x.elf'], { chip: { part: 'CH32V006F8P7' } });
  let text = '';
  for (let ms = 50; ms <= 1200; ms += 50) {
    f.board.runUntilTime(ms * MS);
    text = f.text();
    if (text.includes('HWCHECK done')) return text;
  }
  throw new Error('the calibration firmware did not finish within 1.2 s of board time:\n' + text.slice(-400));
}

describe('firmware/calibration for the CH32V00x in the emulator', () => {
  const text = runCalibration();
  const proto = parseProtocol(text);
  type Case = { id: string; config: string; n: number; min: number; med: number; max: number };
  const cases = proto.cases as Case[];
  const unit = (id: string, config: string): number => {
    const a = cases.find((c) => c.id === id && c.config === config && c.n === 8)!;
    const b = cases.find((c) => c.id === id && c.config === config && c.n === 64)!;
    return (b.med - a.med) / 56;
  };

  it('prints a valid CAL v1 protocol of the target CH32V00x with the MUL.C32 case and the configurations of LATENCY 0, 1, 2', () => {
    expect(proto.problems).toEqual([]);
    expect(proto.header['fw']).toBe('1.1.0');
    expect(proto.header['target']).toBe('CH32V00x');
    expect(proto.header['flash']).toBe('62');
    expect([...new Set(cases.map((c) => c.config))].sort()).toEqual(['24M.ACTLR0.FLASH', '24M.ACTLR0.RAM', '24M.ACTLR1.FLASH', '24M.ACTLR1.RAM', '48M.ACTLR2.FLASH', '48M.ACTLR2.RAM']);
    expect(cases.some((c) => c.id === 'MUL.C32')).toBe(true);
    expect(text).toContain('CAL done');
    for (const c of cases) expect([c.id, c.config, c.n, c.min === c.med && c.med === c.max]).toEqual([c.id, c.config, c.n, true]);
  });

  it('the measured numbers are the numbers of the table (the prediction): mul as an ALU instruction, a word from flash costs 3 cycles with LATENCY 2, 2 with 1, 1 with 0', () => {
    const t = new Map(defaultTimingTable('ch32v00x').params.map((p) => [p.id, p.value]));
    expect(unit('MUL.C32', '48M.ACTLR2.RAM')).toBe(t.get('exec.mul.c32'));
    expect(unit('ALU.C32', '48M.ACTLR2.RAM')).toBe(t.get('exec.alu.c32'));
    expect(unit('ALU.C32', '48M.ACTLR2.FLASH')).toBe(t.get('fetch.flash.word.l2'));
    expect(unit('ALU.C32', '24M.ACTLR1.FLASH')).toBe(t.get('fetch.flash.word.l1'));
    expect(unit('ALU.C32', '24M.ACTLR0.FLASH')).toBe(t.get('fetch.flash.word.l0'));
    expect(unit('LOAD.FLASH.W32', '48M.ACTLR2.RAM') - unit('ALU.C32', '48M.ACTLR2.RAM')).toBe(t.get('data.flash.load.l2'));
  });

  it('(no measurement on a CH32V00x yet) matches the stored prediction of the table', () => {
    if (process.env['UPDATE_EMULATOR_PROTOCOL'] === '1') writeFileSync(fixture, text);
    expect(text).toBe(readFileSync(fixture, 'utf8'));
  });

  it('the importer derives from the emulator protocol the parameters of the table: every derived value equals the table value, the mul and latency-2 parameters included', () => {
    const base = defaultTimingTable('ch32v00x');
    const derived = deriveParameters(cases, base);
    expect(derived.mismatches).toEqual([]);
    const value = new Map(base.params.map((p) => [p.id, p.value]));
    for (const id of ['exec.mul.c32', 'fetch.flash.word.l2', 'fetch.flash.word.l1', 'fetch.flash.word.l0', 'data.flash.load.l2', 'data.flash.load.l1', 'data.flash.load.l0']) expect(derived.params[id], id).toBeDefined();
    for (const [id, d] of Object.entries(derived.params) as Array<[string, { value: number }]>) expect([id, d.value]).toEqual([id, value.get(id)]);
  });

  it('scripts/calibration-import.mjs reads the target from the header and proposes a table of the core V2C', () => {
    const out = mkdtempSync(path.join(tmpdir(), 'cal-import-v00x-'));
    execFileSync(process.execPath, [path.join(here, '../../../scripts/calibration-import.mjs'), fixture, '--out', out], { encoding: 'utf8' });
    const proposed = JSON.parse(readFileSync(path.join(out, 'emulator-protocol-v00x.timing.json'), 'utf8')) as { header: { core: string }; params: Array<{ id: string; value: number; source: string }> };
    expect(proposed.header.core).toBe('V2C');
    const base = new Map(defaultTimingTable('ch32v00x').params.map((p) => [p.id, p.value]));
    expect(proposed.params.length).toBe(base.size);
    for (const p of proposed.params) expect([p.id, p.value]).toEqual([p.id, base.get(p.id)]);
    expect(proposed.params.filter((p) => p.source === 'measured').length).toBeGreaterThan(20);
  }, 60_000);
});
