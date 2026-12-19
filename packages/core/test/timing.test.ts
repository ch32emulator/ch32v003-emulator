import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { Op, OpClass } from '../src/cpu/ops';
import { CalibratedTimingModel, InstructionTimingModel, TIMING_PARAM_IDS, TimingTableError, defaultTimingTable, paramsOfCore, timingTableHash, validateTimingTable } from '../src/timing';
import type { TimingTable } from '../src/timing';
import raw from '../src/timing/tables/ch32v003.timing.json';
import { addi, encode } from './helpers/asm';
import { CHIP, loadWords, makeRig } from './helpers/harness';

const clone = () => JSON.parse(JSON.stringify(raw)) as Record<string, any>;

describe('timing table schema (ZADANI.md §5.11.2)', () => {
  it('the shipped table validates and covers exactly the known parameters', () => {
    const t = defaultTimingTable();
    expect(new Set(t.params.map((p) => p.id))).toEqual(new Set(paramsOfCore('V2A')));
    expect(t.header.core).toBe('V2A');
    expect(t.formatVersion).toBe(3);
  });

  it('the table of the CH32V00x (core V2C, M21) has the parameters of its core, all of them estimates', () => {
    const t = defaultTimingTable('ch32v00x');
    expect(t.header.core).toBe('V2C');
    expect(new Set(t.params.map((p) => p.id))).toEqual(new Set(paramsOfCore('V2C')));
    expect([...TIMING_PARAM_IDS].filter((id) => !paramsOfCore('V2C').has(id))).toEqual(['wake.standby']); // the standby of the CH32V003 (P18 a)
    for (const p of t.params) expect(p.source, p.id).toBe('estimate');
    expect(t.params.find((p) => p.id === 'exec.mul.c32')?.value).toBe(1);
  });

  it('a parameter of the other core is an error (mul on the V2A table, no mul on the V2C table)', () => {
    const a = clone();
    a['params'].push({ id: 'exec.mul.c32', value: 1, source: 'estimate', ref: 'not a V2A parameter' });
    expect(() => validateTimingTable(a)).toThrow(/exec\.mul\.c32/);
    const c = JSON.parse(JSON.stringify(defaultTimingTable('ch32v00x'))) as { params: Array<{ id: string }> };
    c.params = c.params.filter((p) => p.id !== 'exec.mul.c32');
    expect(() => validateTimingTable(c)).toThrow(/exec\.mul\.c32/);
  });

  it('every parameter has a source and a reference/justification', () => {
    for (const p of defaultTimingTable().params) {
      expect(['measured', 'published', 'estimate']).toContain(p.source);
      expect(p.ref.length).toBeGreaterThan(5);
    }
  });

  it('a missing parameter is an error', () => {
    const t = clone();
    t['params'] = t['params'].filter((p: any) => p.id !== 'exec.alu.c16');
    expect(() => validateTimingTable(t)).toThrow(/missing parameter "exec.alu.c16"/);
  });

  it('an unknown parameter is an error', () => {
    const t = clone();
    t['params'].push({ id: 'exec.fpu.c32', value: 1, source: 'estimate', ref: 'invented' });
    expect(() => validateTimingTable(t)).toThrow(/unknown parameter "exec.fpu.c32"/);
  });

  it.each([
    ['duplicate parameter', (t: any) => t.params.push({ ...t.params[0] }), /duplicate/],
    ['bad formatVersion', (t: any) => (t.formatVersion = 4), /formatVersion/],
    ['formatVersion 2 (the model before 2026-12-19)', (t: any) => (t.formatVersion = 2), /before 2026-12-19, measure it again/],
    ['formatVersion 1 (the model before 2026-12-13)', (t: any) => (t.formatVersion = 1), /measure it again/],
    ['negative value', (t: any) => (t.params[0].value = -1), /non-negative integer/],
    ['fractional value', (t: any) => (t.params[0].value = 1.5), /non-negative integer/],
    ['bad source', (t: any) => (t.params[0].source = 'guess'), /source/],
    ['missing ref', (t: any) => delete t.params[0].ref, /ref/],
    ['bad tolerance', (t: any) => (t.params[0].tolerance = -2), /tolerance/],
    ['missing header', (t: any) => delete t.header, /header/],
    ['params not an array', (t: any) => (t.params = {}), /array/],
  ])('%s is an error', (_name, mutate, re) => {
    const t = clone();
    mutate(t);
    expect(() => validateTimingTable(t)).toThrow(re);
    expect(() => validateTimingTable(t)).toThrow(TimingTableError);
  });

  it('the fingerprint changes with values and tolerances, not with the header', () => {
    const base = defaultTimingTable();
    const h0 = timingTableHash(base);
    const t1 = clone();
    t1['header'].date = '2030-01-01';
    expect(timingTableHash(validateTimingTable(t1))).toBe(h0);
    const t2 = clone();
    t2['params'][0].value += 1;
    expect(timingTableHash(validateTimingTable(t2))).not.toBe(h0);
    const t3 = clone();
    t3['params'][0].tolerance = 3;
    expect(timingTableHash(validateTimingTable(t3))).not.toBe(h0);
  });
});

describe('timing models', () => {
  it('instruction model: one cycle per instruction, no penalties', () => {
    const m = new InstructionTimingModel();
    for (const cls of Object.values(OpClass)) for (const len of [2, 4]) expect(m.execCycles(cls, len)).toBe(1);
    expect(m.takenPenalty).toBe(0);
  });

  it('calibrated model: every class/form returns its table value', () => {
    const t = defaultTimingTable();
    const m = new CalibratedTimingModel(t, CHIP.memory);
    const v = (id: string) => t.params.find((p) => p.id === id)!.value;
    expect(m.execCycles(OpClass.ALU, 2)).toBe(v('exec.alu.c16'));
    expect(m.execCycles(OpClass.ALU, 4)).toBe(v('exec.alu.c32'));
    expect(m.execCycles(OpClass.SHIFT, 4)).toBe(v('exec.shift.c32'));
    expect(m.execCycles(OpClass.UPPER, 4)).toBe(v('exec.upper.c32'));
    expect(m.execCycles(OpClass.BRANCH_NT, 2)).toBe(v('exec.branch.nt.c16'));
    expect(m.execCycles(OpClass.BRANCH_T, 4)).toBe(v('exec.branch.t.c32'));
    expect(m.execCycles(OpClass.JAL, 2)).toBe(v('exec.jal.c16'));
    expect(m.execCycles(OpClass.JALR, 4)).toBe(v('exec.jalr.c32'));
    expect(m.execCycles(OpClass.LOAD, 2)).toBe(v('exec.load.c16'));
    expect(m.execCycles(OpClass.STORE, 4)).toBe(v('exec.store.c32'));
    expect(m.execCycles(OpClass.CSR, 4)).toBe(v('exec.csr.c32'));
    expect(m.execCycles(OpClass.MRET, 4)).toBe(v('exec.mret.c32'));
    // ecall / ebreak cost nothing besides the entry of their exception (Q4): the class carries ctrl.trap, the hot loop does not add it
    expect(m.execCycles(OpClass.ECALL_EBREAK, 2)).toBe(v('ctrl.trap'));
    expect(m.execCycles(OpClass.FENCE, 4)).toBe(v('exec.fence.c32'));
    expect(m.execCycles(OpClass.WFI, 4)).toBe(v('exec.wfi.c32'));
    expect(m.takenPenalty).toBe(v('ctrl.flush'));
    expect(m.trapCycles).toBe(v('ctrl.trap'));
  });

  it('"data only" test: an edited copy of the table changes the cycle count without any code change', () => {
    // loop: 10 × (addi, addi, bne taken) then ebreak. Fetch and data wait states are zeroed so that only
    // the execution part of the model is visible; a second test below edits the fetch part.
    const prog = [addi(10, 0, 10), addi(11, 11, 1), addi(10, 10, -1), encode(Op.BNE, 0, 10, 0, -8), encode(Op.EBREAK)];
    const cyclesWith = (table: TimingTable) => {
      const rig = makeRig({ timing: new CalibratedTimingModel(table, CHIP.memory), haltOnEbreak: true });
      loadWords(rig.bus, 0, prog);
      rig.cpu.runUntil(1e6);
      return rig.cpu.cycles;
    };
    const edit = (changes: Record<string, number>): TimingTable => {
      const t = clone();
      for (const p of t['params']) {
        if (p.id.startsWith('fetch.flash.word') || p.id.startsWith('fetch.sram') ) p.value = 0;
        if (p.id in changes) p.value = changes[p.id]!;
      }
      return validateTimingTable(t);
    };
    const base = edit({});
    const v = (id: string) => base.params.find((p) => p.id === id)!.value;
    const exp = (alu: number, nt: number, tk: number, flush: number) => alu + 10 * 2 * alu + 9 * (tk + flush) + nt;
    const c0 = cyclesWith(base);
    expect(c0).toBe(exp(v('exec.alu.c32'), v('exec.branch.nt.c32'), v('exec.branch.t.c32'), v('ctrl.flush')));
    const c1 = cyclesWith(edit({ 'exec.alu.c32': 3, 'ctrl.flush': 7, 'exec.branch.t.c32': 2, 'exec.branch.nt.c32': 4 }));
    expect(c1).toBe(exp(3, 4, 2, 7));
    expect(c1).not.toBe(c0);
  });

  it('"data only" for the fetch model: a different word time changes the cycles of the same code', () => {
    const prog = [...Array.from({ length: 20 }, () => addi(10, 10, 1)), encode(Op.EBREAK)];
    const run = (wordCycles: number) => {
      const t = clone();
      for (const p of t['params']) if (p.id === 'fetch.flash.word.l0') p.value = wordCycles;
      const rig = makeRig({ timing: new CalibratedTimingModel(validateTimingTable(t), CHIP.memory), haltOnEbreak: true });
      loadWords(rig.bus, 0, prog);
      rig.cpu.runUntil(1e6);
      return rig.cpu.cycles;
    };
    const c1 = run(1);
    const c3 = run(3);
    expect(c3).toBeGreaterThan(c1 + 20);
  });

  it('code in timing/ contains no cycle constants (only structural 0, 1, 2, 4)', () => {
    const dir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../src/timing');
    for (const f of readdirSync(dir).filter((n) => n.endsWith('.ts'))) {
      const src = readFileSync(path.join(dir, f), 'utf8')
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/\/\/.*$/gm, '')
        .replace(/'[^']*'|"[^"]*"|`[^`]*`/g, '""')
        .replace(/^export const TIMING_TABLE_FORMAT = \d+;$/m, ''); // the version of the format, not a number of cycles
      const nums = [...src.matchAll(/(?<![\w.$])\d+(?:\.\d+)?(?![\w.])/g)].map((m) => m[0]);
      for (const n of nums) expect(['0', '1', '2', '4'], `${f}: literal ${n}`).toContain(n);
    }
  });

  it('the cycle count of a straight 32-bit ALU sequence (latency 0, one word per cycle) is one cycle per instruction', () => {
    const rig = makeRig({ timing: 'calibrated', haltOnEbreak: true });
    loadWords(rig.bus, 0, Array.from({ length: 10 }, () => addi(10, 10, 1)));
    rig.cpu.runUntil(10);
    // the first word arrives one word time after the (re)start of the stream
    const t = defaultTimingTable();
    const w = t.params.find((p) => p.id === 'fetch.flash.word.l0')!.value;
    const alu = t.params.find((p) => p.id === 'exec.alu.c32')!.value;
    expect(rig.cpu.cycles).toBeGreaterThanOrEqual(10 * alu);
    expect(rig.cpu.cycles).toBeLessThanOrEqual(10 * Math.max(alu, w) + w + alu);
  });
});
