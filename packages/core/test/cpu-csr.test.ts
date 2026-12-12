import { describe, expect, it } from 'vitest';
import { CSR } from '../src/cpu/csr';
import { Cause } from '../src/cpu/csr';
import { addi, csrrc, csrrci, csrrs, csrrsi, csrrw, csrrwi, ebreak, encode, li } from './helpers/asm';
import { Op } from '../src/cpu/ops';
import { loadWords, makeRig, reg, runProgram } from './helpers/harness';

const MISA_VALUE = 0x4080_0014; // manual chapter 7.2
const MARCHID_VALUE = 0xdc68_d841; // manual

describe('CSR access (ZADANI.md §5.8)', () => {
  it('reset values / identification registers', () => {
    const rig = runProgram([
      csrrs(1, CSR.MISA, 0),
      csrrs(2, CSR.MARCHID, 0),
      csrrs(3, CSR.MSTATUS, 0),
      csrrs(4, CSR.MIMPID, 0),
      csrrs(5, CSR.MVENDORID, 0),
      csrrs(6, CSR.MHARTID, 0),
      ebreak(),
    ]);
    expect(reg(rig, 1) >>> 0).toBe(MISA_VALUE);
    expect(reg(rig, 1) >>> 0).toBe(0x40800014);
    expect(reg(rig, 2) >>> 0).toBe(MARCHID_VALUE);
    expect(reg(rig, 2) >>> 0).toBe(0xdc68d841);
    expect(reg(rig, 3) >>> 0).toBe(0x1800); // MPP is fixed to 0b11
    expect(reg(rig, 4) >>> 0).toBe(0xdc688001); // mimpid, manual table 7-4 and HWCHECK.IDREGS (A-007)
    expect([reg(rig, 5), reg(rig, 6)]).toEqual([0, 0]);
  });

  it('mstatus: only MIE, MPIE, MPOP, MPPOP are writable; MPP stays 0b11', () => {
    const rig = runProgram([
      ...li(10, 0xffffffff | 0),
      csrrw(0, CSR.MSTATUS, 10),
      csrrs(1, CSR.MSTATUS, 0),
      csrrw(0, CSR.MSTATUS, 0),
      csrrs(2, CSR.MSTATUS, 0),
      addi(11, 0, 0x88),
      csrrw(0, CSR.MSTATUS, 11), // MIE | MPIE
      csrrs(3, CSR.MSTATUS, 0),
      ebreak(),
    ]);
    expect(reg(rig, 1) >>> 0).toBe(0x1800 | 8 | 0x80 | (1 << 23) | (1 << 24));
    expect(reg(rig, 2) >>> 0).toBe(0x1800);
    expect(reg(rig, 3) >>> 0).toBe(0x1888);
  });

  it('csrrw/csrrs/csrrc and the immediate forms on mscratch', () => {
    const rig = runProgram([
      ...li(10, 0xf0f0),
      csrrw(1, CSR.MSCRATCH, 10), // old = 0, new = 0xf0f0
      addi(11, 0, 0xff),
      csrrs(2, CSR.MSCRATCH, 11), // old = 0xf0f0, new = 0xf0ff
      csrrc(3, CSR.MSCRATCH, 11), // old = 0xf0ff, new = 0xf000
      csrrs(4, CSR.MSCRATCH, 0), // read only
      csrrwi(5, CSR.MSCRATCH, 21), // old = 0xf000, new = 21
      csrrsi(6, CSR.MSCRATCH, 10), // old = 21, new = 31
      csrrci(7, CSR.MSCRATCH, 5), // old = 31, new = 26
      csrrs(8, CSR.MSCRATCH, 0),
      ebreak(),
    ]);
    expect([1, 2, 3, 4, 5, 6, 7, 8].map((r) => reg(rig, r))).toEqual([0, 0xf0f0, 0xf0ff, 0xf000, 0xf000, 21, 31, 26]);
  });

  it('mepc: bit 0 is always 0; mcause is a plain register; mtval is hard-wired to 0 (A-002, HWCHECK.MTVAL_WRITE)', () => {
    const rig = runProgram([
      addi(10, 0, 0x7),
      csrrw(0, CSR.MEPC, 10),
      csrrs(1, CSR.MEPC, 0),
      csrrw(0, CSR.MCAUSE, 10),
      csrrs(2, CSR.MCAUSE, 0),
      csrrw(0, CSR.MTVAL, 10),
      csrrs(3, CSR.MTVAL, 0),
      ebreak(),
    ]);
    expect([reg(rig, 1), reg(rig, 2), reg(rig, 3)]).toEqual([6, 7, 0]);
  });

  it('intsyscr holds bits 2:0; bit 3, which ch32fun writes, reads 0 (A-004, HWCHECK.INTSYSCR)', () => {
    const rig = runProgram([addi(10, 0, 0x0b), csrrw(0, CSR.INTSYSCR, 10), csrrs(1, CSR.INTSYSCR, 0), addi(10, 0, -1), csrrw(0, CSR.INTSYSCR, 10), csrrs(2, CSR.INTSYSCR, 0), ebreak()]);
    expect(reg(rig, 1)).toBe(0x03);
    expect(reg(rig, 2)).toBe(0x07);
  });

  it('DBGMCU_CR is plain storage (ch32fun reads and writes it)', () => {
    const rig = runProgram([addi(10, 0, 0x7f), csrrw(0, CSR.DBGMCU_CR, 10), csrrs(1, CSR.DBGMCU_CR, 0), ebreak()]);
    expect(reg(rig, 1)).toBe(0x7f);
  });

  it('mtvec: bits 9:2 of the base do not exist; an unaligned base warns (A-021, HWCHECK.MTVEC_MASK)', () => {
    const rig = runProgram([...li(10, 0x103), csrrw(0, CSR.MTVEC, 10), csrrs(1, CSR.MTVEC, 0), ebreak()]);
    expect(reg(rig, 1)).toBe(0x003);
    for (const [write, read] of [[0xffffffff, 0xfffffc03], [0x200007ff, 0x20000403], [0x3fc, 0]] as const) {
      const r = runProgram([...li(10, write | 0), csrrw(0, CSR.MTVEC, 10), csrrs(1, CSR.MTVEC, 0), ebreak()]);
      expect(reg(r, 1) >>> 0).toBe(read);
    }
    expect(rig.warnings.records.some((w) => w.id === 'A-021')).toBe(true);
    const aligned = runProgram([...li(10, 0x403), csrrw(0, CSR.MTVEC, 10), ebreak()]);
    expect(aligned.warnings.records.some((w) => w.id === 'A-021')).toBe(false);
  });

  describe('misa is WARL: a write is legal and ignored, without exception or warning', () => {
    for (const strict of [false, true]) {
      it(strict ? 'strict' : 'tolerant', () => {
        const rig = runProgram([addi(10, 0, -1), csrrw(0, CSR.MISA, 10), csrrs(1, CSR.MISA, 0), ebreak()], { strict });
        expect(reg(rig, 1) >>> 0).toBe(MISA_VALUE);
        expect(rig.warnings.records).toHaveLength(0);
        expect(rig.cpu.mcause).toBe(0);
      });
    }
  });

  describe('read-only CSRs', () => {
    it('strict: csrr (csrrs rd, csr, x0) does not trap; csrw marchid does (exception 2)', () => {
      const rig = makeRig({ strict: true, haltOnEbreak: true });
      loadWords(rig.bus, 0, [csrrs(1, CSR.MARCHID, 0), csrrw(0, CSR.MARCHID, 10), ebreak()]);
      loadWords(rig.bus, 0x100, [ebreak()]);
      rig.cpu.runUntil(100);
      // csrr passed; csrw trapped → mepc = 4, handler at mtvec = 0 → pc loops: set mtvec first
      expect(rig.cpu.mcause).toBe(Cause.ILLEGAL);
      expect(rig.cpu.mepc).toBe(4);
      expect(reg(rig, 1) >>> 0).toBe(MARCHID_VALUE);
    });
    it('strict: csrrs/csrrc with a non-zero rs1, csrrsi/csrrci with non-zero uimm are real writes → exception 2', () => {
      for (const insn of [csrrs(1, CSR.MARCHID, 10), csrrc(1, CSR.MARCHID, 10), csrrsi(1, CSR.MARCHID, 1), csrrci(1, CSR.MARCHID, 1), csrrwi(0, CSR.MARCHID, 0)]) {
        const rig = makeRig({ strict: true, haltOnEbreak: true });
        loadWords(rig.bus, 0, [addi(10, 0, 1), insn, ebreak()]);
        rig.cpu.runUntil(100);
        expect(rig.cpu.mcause, `insn 0x${insn.toString(16)}`).toBe(Cause.ILLEGAL);
      }
    });
    it('strict: csrrsi / csrrci with uimm = 0 do not write → legal', () => {
      const rig = runProgram([csrrsi(1, CSR.MARCHID, 0), csrrci(2, CSR.MIMPID, 0), csrrs(3, CSR.MARCHID, 0), ebreak()], { strict: true });
      expect(rig.cpu.mcause).toBe(0);
    });
    it('tolerant: a real write is ignored with a warning, the CSR keeps its value', () => {
      const rig = runProgram([addi(10, 0, 1), csrrw(0, CSR.MARCHID, 10), csrrs(1, CSR.MARCHID, 0), ebreak()]);
      expect(reg(rig, 1) >>> 0).toBe(MARCHID_VALUE);
      expect(rig.warnings.records.some((w) => w.id === 'A-003')).toBe(true);
      expect(rig.cpu.mcause).toBe(0);
    });
  });

  describe('unknown CSRs (A-003)', () => {
    it('tolerant: read returns 0, write is ignored, with a warning', () => {
      const rig = runProgram([addi(10, 0, 5), csrrw(1, 0x123, 10), csrrs(2, 0x123, 0), ebreak()]);
      expect([reg(rig, 1), reg(rig, 2)]).toEqual([0, 0]);
      expect(rig.warnings.records.filter((w) => w.id === 'A-003').length).toBeGreaterThan(0);
    });
    it('strict: illegal-instruction exception; the debug API keeps the instruction bits (faultValue)', () => {
      const insn = csrrs(1, 0x123, 0);
      const rig = makeRig({ strict: true, haltOnEbreak: true });
      loadWords(rig.bus, 0, [insn, ebreak()]);
      rig.cpu.runUntil(100);
      expect(rig.cpu.mcause).toBe(Cause.ILLEGAL);
      expect(rig.cpu.faultValue).toBe(insn);
      expect(rig.cpu.mepc).toBe(0);
    });
  });

  describe('debug CSRs from M-mode (A-022)', () => {
    it('tolerant: storage + warning', () => {
      const rig = runProgram([addi(10, 0, 9), csrrw(0, CSR.DSCRATCH0, 10), csrrs(1, CSR.DSCRATCH0, 0), ebreak()]);
      expect(reg(rig, 1)).toBe(9);
      expect(rig.warnings.records.some((w) => w.id === 'A-022')).toBe(true);
    });
    it('strict: exception 2', () => {
      const rig = makeRig({ strict: true, haltOnEbreak: true });
      loadWords(rig.bus, 0, [csrrs(1, CSR.DCSR, 0), ebreak()]);
      rig.cpu.runUntil(100);
      expect(rig.cpu.mcause).toBe(Cause.ILLEGAL);
    });
  });

  it('csrrw with rd = x0 does not read the CSR (no read side effect / warning)', () => {
    // dscratch0 read would log "read of debug CSR"; a write with rd = x0 must log only the write.
    const rig = runProgram([addi(10, 0, 9), csrrw(0, CSR.DSCRATCH0, 10), ebreak()]);
    const msgs = rig.warnings.records.filter((w) => w.id === 'A-022').map((w) => w.message);
    expect(msgs).toHaveLength(1);
    expect(msgs[0]).toMatch(/write/);
  });

  it('csrrs/csrrc with rs1 = x0 do not write (no write warning on a read-only CSR in tolerant mode)', () => {
    const rig = runProgram([csrrs(1, CSR.MARCHID, 0), csrrc(2, CSR.MARCHID, 0), csrrsi(3, CSR.MARCHID, 0), ebreak()]);
    expect(rig.warnings.records).toHaveLength(0);
    // and with rs1 != x0 the same CSR instruction warns
    const rig2 = runProgram([addi(10, 0, 1), csrrs(1, CSR.MARCHID, 10), ebreak()]);
    expect(rig2.warnings.records.some((w) => w.id === 'A-003')).toBe(true);
  });

  it('a CSR instruction with rd = x0 still writes (it is not a NOP, ZADANI.md §5.5)', () => {
    const rig = runProgram([addi(10, 0, 33), encode(Op.CSRRW, 0, 10, 0, CSR.MSCRATCH), csrrs(1, CSR.MSCRATCH, 0), ebreak()]);
    expect(reg(rig, 1)).toBe(33);
  });
});
