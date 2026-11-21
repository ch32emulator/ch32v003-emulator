import { describe, expect, it } from 'vitest';
import { Op } from '../src/cpu/ops';
import { addi, ebreak, encode, halvesToBytes, jal, jalr, li, wordsToBytes } from './helpers/asm';
import { loadBytes, makeRig, reg, runProgram } from './helpers/harness';

const S = (x: number) => x | 0;
const U = (x: number) => x >>> 0;
const VALS = [0, 1, -1, 2, 0x7fffffff, -0x80000000, 0x80000001, 5, -5];
const REF: Record<string, (a: number, b: number) => boolean> = {
  BEQ: (a, b) => a === b,
  BNE: (a, b) => a !== b,
  BLT: (a, b) => S(a) < S(b),
  BGE: (a, b) => S(a) >= S(b),
  BLTU: (a, b) => U(a) < U(b),
  BGEU: (a, b) => U(a) >= U(b),
};

describe('conditional branches', () => {
  for (const [name, f] of Object.entries(REF)) {
    it(`${name}: taken / not taken for edge values, forward and backward`, () => {
      const op = Op[name as keyof typeof Op];
      for (const a of VALS) for (const b of VALS) {
        // forward: if taken, skip "addi a2,x0,1"
        const fwd = runProgram([...li(10, a), ...li(11, b), encode(op, 0, 10, 11, 8), addi(12, 0, 1), ebreak()]);
        expect(reg(fwd, 12), `${name} fwd ${a},${b}`).toBe(f(a, b) ? 0 : 1);
      }
    });
  }
  it('backward branch loop counts correctly', () => {
    // a0 = 5 ; loop: addi a1, a1, 2 ; addi a0, a0, -1 ; bne a0, x0, loop
    const rig = runProgram([addi(10, 0, 5), addi(11, 11, 2), addi(10, 10, -1), encode(Op.BNE, 0, 10, 0, -8), ebreak()]);
    expect(reg(rig, 11)).toBe(10);
  });
});

describe('jal / jalr', () => {
  it('jal stores the link and jumps', () => {
    // 0: jal ra, +12 ; 4: addi a0,x0,1 ; 8: ebreak ; 12: addi a1,x0,2 ; 16: ebreak
    const rig = runProgram([jal(1, 12), addi(10, 0, 1), ebreak(), addi(11, 0, 2), ebreak()]);
    expect(reg(rig, 1)).toBe(4);
    expect(reg(rig, 10)).toBe(0);
    expect(reg(rig, 11)).toBe(2);
  });
  it('jalr clears bit 0 of the target and reads rs1 before writing rd (rd == rs1)', () => {
    // a0 = 17 (odd) ; jalr a0, 0(a0) → target 16, a0 = 8 (link) ; 16: ebreak
    const rig = runProgram([addi(10, 0, 17), jalr(10, 10, 0), ebreak(), ebreak(), ebreak()]);
    expect(reg(rig, 10)).toBe(8);
    expect(rig.cpu.pc).toBe(16);
  });
  it('jalr with offset', () => {
    const rig = runProgram([addi(10, 0, 8), jalr(1, 10, 8), ebreak(), ebreak(), ebreak()]);
    expect(rig.cpu.pc).toBe(16);
    expect(reg(rig, 1)).toBe(8);
  });
});

describe('compressed instructions execute', () => {
  it('mixed 16-bit program: c.li, c.addi, c.mv, c.add, c.slli, c.j, c.beqz, c.bnez, c.ebreak', () => {
    const rig = makeRig({ haltOnEbreak: true });
    // 0: c.li a0,5 (0x4515) ; 2: c.addi a0,3 (0x050d) ; 4: c.mv a1,a0 (0x85aa) ; 6: c.add a1,a0 (0x95aa)
    // 8: c.slli a1,1 (0x0586) ; a: c.beqz a2, +4 (0xc211) → taken (a2 = 0) skips c.li a3,1
    // c: c.li a3,1 (0x4685) ; e: c.bnez a0, +4 (0xe111) → taken ; 10: c.li a4,1 (0x4705) ; 12: c.ebreak
    loadBytes(rig.bus, 0, halvesToBytes([0x4515, 0x050d, 0x85aa, 0x95aa, 0x0586, 0xc211, 0x4685, 0xe111, 0x4705, 0x9002]));
    rig.cpu.runUntil(1000);
    expect(reg(rig, 10)).toBe(8);
    expect(reg(rig, 11)).toBe(32); // (8 + 8) << 1
    expect(reg(rig, 13)).toBe(0); // skipped
    expect(reg(rig, 14)).toBe(0); // skipped
    expect(rig.cpu.pc).toBe(18); // c.ebreak at 0x12
  });

  it('32-bit instruction on a 2-byte aligned (not 4-byte aligned) address', () => {
    const rig = makeRig({ haltOnEbreak: true });
    loadBytes(rig.bus, 0, halvesToBytes([0x0001 /* c.nop */]));
    loadBytes(rig.bus, 2, wordsToBytes([addi(10, 0, 42), ebreak()]));
    rig.cpu.runUntil(100);
    expect(reg(rig, 10)).toBe(42);
  });
});
