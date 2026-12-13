// Import of calibration protocols (ZADANI.md §5.11.3, M2): a hand-built protocol must lead to the
// expected parameters; inconsistent measurements are reported as a structure mismatch (§5.11.4).
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { defaultTimingTable, validateTimingTable } from '../src/timing';
// @ts-expect-error plain JavaScript module (script library)
import { deriveParameters, parseProtocol, proposeTable } from '../../../scripts/lib/calibration.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const sample = readFileSync(path.join(here, 'vectors/sample-protocol.log'), 'utf8');

describe('calibration protocol import', () => {
  const proto = parseProtocol(sample);
  const derived = deriveParameters(proto.cases);

  it('parses the header, measurements and HWCHECK lines', () => {
    expect(proto.header['uid']).toBe('0123456789abcdef01234567');
    expect(proto.header['fw']).toBe('1.0.0');
    expect(proto.cases.length).toBeGreaterThan(60);
    expect(proto.hwchecks).toHaveLength(2);
    expect(proto.problems).toEqual([]);
  });

  it('derives the expected parameters from the ground truth used to build the protocol', () => {
    const v = (id: string) => derived.params[id]?.value;
    expect(v('exec.alu.c16')).toBe(1);
    expect(v('exec.alu.c32')).toBe(1);
    expect(v('exec.csr.c32')).toBe(2);
    expect(v('exec.branch.nt.c32')).toBe(1);
    expect(v('ctrl.flush')).toBe(1); // BRANCH.T 3 − BRANCH.NT 1 − the first word of the target (every taken jump restarts the fetch, J1)
    expect(v('exec.jal.c32')).toBe(1);
    expect(v('exec.jalr.c32')).toBe(1); // 4 − 1 (upper) − 1 (flush) − 1 (first word of the target)
    expect(v('data.sram.load')).toBe(1);
    expect(v('data.sram.store')).toBe(0);
    expect(v('data.flash.load.l1')).toBe(2);
    expect(v('data.flash.load.l0')).toBe(1);
    expect(v('data.apb.load')).toBe(2);
    expect(v('data.apb.store')).toBe(1);
    expect(v('data.core.load')).toBe(1);
    expect(v('fetch.flash.word.l1')).toBe(2);
    expect(v('fetch.flash.word.l0')).toBe(1);
    expect(derived.mismatches).toEqual([]);
  });

  it('proposes a table that validates, marks derived parameters as measured and keeps the others', () => {
    const base = defaultTimingTable();
    const t = proposeTable(base, derived, proto.header, 'sample-protocol.log', '2026-01-01');
    const table = validateTimingTable(t);
    expect(table.header.chipUid).toBe('0123456789abcdef01234567');
    const p = (id: string) => table.params.find((x) => x.id === id)!;
    expect(p('ctrl.flush').source).toBe('measured');
    expect(p('ctrl.flush').ref).toMatch(/sample-protocol\.log/);
    expect(p('fetch.depth').source).not.toBe('measured');
    expect(table.params).toHaveLength(base.params.length);
  });

  it('a case that contradicts the others is reported as a structure mismatch', () => {
    const bad = proto.cases.map((c: { id: string; config: string; n: number; med: number }) =>
      c.id === 'JAL.C32' && c.config === '48M.ACTLR1.RAM' && c.n === 64 ? { ...c, med: c.med + 56 * 3 } : c,
    );
    const d = deriveParameters(bad);
    expect(d.mismatches.join('\n')).toMatch(/ctrl\.flush from JAL\.C32/);
  });

  it('non-linear measurements are reported', () => {
    const bad = proto.cases.map((c: { id: string; config: string; n: number; med: number }) =>
      c.id === 'ALU.C32' && c.config === '48M.ACTLR1.RAM' && c.n === 1 ? { ...c, med: c.med + 20 } : c,
    );
    expect(deriveParameters(bad).mismatches.join('\n')).toMatch(/not linear/);
  });

  it('rejects unknown protocol versions and files without a header', () => {
    expect(() => parseProtocol('CAL v2 uid=1 fw=1\n')).toThrow(/unsupported protocol version/);
    expect(() => parseProtocol('hello\nCAL ALU.C32 x n=1 min=1 med=1 max=1\n')).toThrow(/header/);
  });
});
