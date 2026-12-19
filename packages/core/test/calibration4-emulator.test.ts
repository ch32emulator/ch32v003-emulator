// M16: the calibration firmware STAGE 4 (docs/ukoly/U2A-etapa4-casovani.md) runs in the emulator. It measures the timing parameters that
// have no measurement and the cases that decide the structure of the model (docs/ANALYZA-Q024.md). The output is a regression test of the
// model against the stored prediction; the chip differs in places (docs/ukoly/U2A-nalezy.md), its protocols are in calibration/2026-12-13/.
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { defaultTimingTable } from '../src/timing';
// @ts-expect-error plain JavaScript module (script library)
import { parseProtocol } from '../../../scripts/lib/calibration.mjs';
import { firmwareBoard } from './helpers/firmwareUtil';

const here = path.dirname(fileURLToPath(import.meta.url));
const fixturePath = path.join(here, 'vectors/emulator-protocol4.log');
const MS = 1_000_000;

interface Case { id: string; config: string; n: number; min: number; med: number; max: number }

function runCalibration4(): string {
  const f = firmwareBoard(['calibration4.elf']);
  let text = '';
  // `emu calibrate` validates a table with at most 3 s of board time (docs/ukoly/U1-nalezy.md): stay well inside it
  for (let ms = 50; ms <= 2000; ms += 50) {
    const r = f.board.runUntilTime(ms * MS);
    expect(r.reason).toBe('batch');
    text = f.text();
    if (text.includes('CAL.END stage4')) return text;
  }
  throw new Error('calibration stage 4 did not finish within 2 s of board time:\n' + text.slice(-400));
}

describe('firmware/calibration4 (stage 4) in the emulator', () => {
  const text = runCalibration4();
  const proto = parseProtocol(text);
  const cases = proto.cases as Case[];
  const find = (id: string, config: string, n: number): number => {
    const c = cases.find((x) => x.id === id && x.config === config && x.n === n);
    if (!c) throw new Error(`no case ${id} ${config} n=${n}`);
    return c.med;
  };
  /** Cycles per unit (or per loop iteration) in the configuration `config`. */
  const u = (id: string, config = '48M.ACTLR1.RAM'): number => (find(id, config, 64) - find(id, config, 8)) / 56;
  const p = new Map(defaultTimingTable().params.map((x) => [x.id, x.value]));
  const t = (id: string): number => p.get(id)!;

  it('prints a valid CAL v1 protocol: header (fw 4.0.0), the six clock configurations, the interrupt cases, "CAL.END stage4"', () => {
    expect(proto.problems).toEqual([]);
    expect(proto.header['fw']).toBe('4.0.0');
    expect(proto.header['ch32fun']).toBe('6fb28a82eaa47915455ba239a20692c90d2bb26d');
    expect(text).toContain('CAL.END stage4');
    expect(new Set(cases.map((c) => c.config))).toEqual(new Set(['48M.ACTLR1.FLASH', '48M.ACTLR1.RAM', '24M.ACTLR0.FLASH', '24M.ACTLR0.RAM', '24M.ACTLR1.FLASH', '24M.ACTLR1.RAM', '48M.ACTLR1']));
    for (const id of ['SHIFT.C16', 'JALR.CJALR.C16', 'LOAD.AHB.FLASHIF.W32', 'LOAD.DEBUG.W32', 'MRET.LOOP', 'J1.LOOP.C16.K3', 'J1.JUMP.MIS', 'J2.LWF.C16.K4', 'J2.JUMP.LWF', 'C1.SW.SRAM.OUT', 'C2.CALL.ALU.MIS.IN', 'C3.CLW.FLASH', 'EXC.ILLEGAL.DIRECT.RAM.E', 'J3.TABLE.RAM.HPE.E', 'C4.RT.LWSW.RAM.HPE.T', 'J4.EXTI.CNOP.RAM.CNT', 'C5.M2M.TC.K', 'C5.TS.P2M.LAT']) {
      expect(cases.some((c) => c.id === id), id).toBe(true);
    }
    // the registers after a transfer and the request of an earlier update of the timer (both differ from the chip, docs/ukoly/U2A-nalezy.md)
    expect(text).toContain('HWCHECK HWCHECK.DMA_DONE m2m-normal');
    expect(text).toContain('HWCHECK HWCHECK.DMA_TIMREQ update-before-UDE');
    // the IDs do not collide with the stages 1 to 3: the importer picks its cases by ID
    expect(cases.some((c) => c.id === 'EMPTY' || c.id === 'ALU.C32')).toBe(false);
  });

  it('the emulator is deterministic in the measurements: min = med = max, except for the interrupt that meets the CPU at any place of its loop', () => {
    // C5.TS.P2M.TCIRQ: 17 to 18 here, 23 to 25 on the chip (calibration/2026-12-13)
    for (const c of cases.filter((x) => x.id !== 'C5.TS.P2M.TCIRQ')) expect([c.id, c.config, c.n, c.min === c.med && c.med === c.max]).toEqual([c.id, c.config, c.n, true]);
  });

  it('matches the stored prediction of the timing table', () => {
    if (process.env['UPDATE_EMULATOR_PROTOCOL'] === '1') writeFileSync(fixturePath, text);
    expect(text).toBe(readFileSync(fixturePath, 'utf8'));
  });

  it('the formulas of docs/TIMING.md for the parameters without a measurement give back the table from this protocol', () => {
    const f = t('ctrl.flush');
    const w = t('fetch.sram.word');
    expect(u('SHIFT.C16')).toBe(t('exec.shift.c16'));
    expect(u('UPPER.C16')).toBe(t('exec.upper.c16'));
    expect(u('BRANCH.NT.C16')).toBe(t('exec.branch.nt.c16'));
    expect(u('JALR.CJR.C16') - t('exec.alu.c16') - f - w).toBe(t('exec.jalr.c16'));
    expect(u('JALR.CJALR.C16') - t('exec.alu.c16') - f - w).toBe(t('exec.jalr.c16'));
    expect(u('LOAD.AHB.W32') - t('exec.load.c32')).toBe(t('data.ahb.load'));
    expect(u('LOAD.AHB.FLASHIF.W32') - t('exec.load.c32')).toBe(t('data.ahb.load'));
    expect(u('STORE.AHB.W32') - t('exec.store.c32')).toBe(t('data.ahb.store'));
    expect(u('LOAD.DEBUG.W32') - t('exec.load.c32')).toBe(t('data.debug.load'));
    expect((u('MRET.LOOP') - u('MRET.REF')) / 4 + t('exec.alu.c32') - f - w).toBe(t('exec.mret.c32'));
    // exceptions (Q4): pre = the CNT read of the sequence; the entry is ctrl.trap, the first word of the handler comes meanwhile; ecall costs nothing more;
    // the vector table adds the table read as for an interrupt
    const pre = t('exec.load.c32') + t('data.core.load');
    const E = (kind: string): number => find(`EXC.${kind}.DIRECT.RAM.E`, '48M.ACTLR1', 1);
    expect(E('ILLEGAL') - pre).toBe(t('ctrl.trap'));
    expect(E('ECALL') - E('ILLEGAL')).toBe(0);
    for (const kind of ['ECALL', 'ILLEGAL']) expect(find(`EXC.${kind}.TABLE.FLASH.E`, '48M.ACTLR1', 1) - E(kind)).toBe(t('irq.entry.vector.abs'));
  });

  it('the series of 32-bit instructions from flash: nothing is buffered right behind a jump, fetch.depth of them behind a slow prefix', () => {
    const f1 = '48M.ACTLR1.FLASH';
    const step = (id: string, k: number): number => find(id, f1, k) - find(id, f1, k - 1);
    for (let k = 1; k <= 8; k++) expect([k, step('FETCH.AFTERJUMP', k)]).toEqual([k, t('fetch.flash.word.l1')]);
    for (let k = 1; k <= 8; k++) expect([k, step('FETCH.AFTERSLOW', k)]).toEqual([k, k <= t('fetch.depth') ? t('exec.alu.c32') : t('fetch.flash.word.l1')]);
  });
});
