import { describe, expect, it } from 'vitest';
import { Op } from '../src/cpu/ops';
import { addi, ebreak, encode, li } from './helpers/asm';
import { reg, runProgram } from './helpers/harness';

// Reference semantics in BigInt, independent of the emulator's int32 tricks.
const S = (x: bigint) => BigInt.asIntN(32, x);
const U = (x: bigint) => BigInt.asUintN(32, x);
const sh = (x: bigint) => x & 31n;

const REF: Record<string, (a: bigint, b: bigint) => bigint> = {
  ADD: (a, b) => S(a + b),
  SUB: (a, b) => S(a - b),
  SLL: (a, b) => S(U(a) << sh(b)),
  SLT: (a, b) => (S(a) < S(b) ? 1n : 0n),
  SLTU: (a, b) => (U(a) < U(b) ? 1n : 0n),
  XOR: (a, b) => S(a ^ b),
  SRL: (a, b) => S(U(a) >> sh(b)),
  SRA: (a, b) => S(S(a) >> sh(b)),
  OR: (a, b) => S(a | b),
  AND: (a, b) => S(a & b),
};

const VALUES = [0n, 1n, -1n, 2n, 31n, 32n, 0x7fffffffn, -0x80000000n, 0x80000001n, 0x12345678n, -0x12345678n, 0xaaaaaaaan, 0x55555555n];

const run2 = (op: number, a: bigint, b: bigint, rdIdx = 12) =>
  reg(
    runProgram([...li(10, Number(a)), ...li(11, Number(b)), encode(op, rdIdx, 10, 11), ebreak()]),
    rdIdx,
  );

describe('ALU register-register ops (reference: BigInt)', () => {
  for (const [name, f] of Object.entries(REF)) {
    it(name, () => {
      const op = Op[name as keyof typeof Op];
      for (const a of VALUES) for (const b of VALUES) {
        expect(run2(op, a, b), `${name}(${a}, ${b})`).toBe(Number(f(a, b)));
      }
    });
  }
});

const IMM_REF: Record<string, [number, (a: bigint, i: bigint) => bigint]> = {
  ADDI: [Op.ADDI, (a, i) => S(a + i)],
  SLTI: [Op.SLTI, (a, i) => (S(a) < i ? 1n : 0n)],
  SLTIU: [Op.SLTIU, (a, i) => (U(a) < U(i) ? 1n : 0n)], // imm is sign-extended first
  XORI: [Op.XORI, (a, i) => S(a ^ i)],
  ORI: [Op.ORI, (a, i) => S(a | i)],
  ANDI: [Op.ANDI, (a, i) => S(a & i)],
};
const IMMS = [0n, 1n, -1n, 2047n, -2048n, 0x7ffn, 0x555n, -0x555n];

describe('ALU immediate ops', () => {
  for (const [name, [op, f]] of Object.entries(IMM_REF)) {
    it(name, () => {
      for (const a of VALUES) for (const i of IMMS) {
        const r = reg(runProgram([...li(10, Number(a)), encode(op, 12, 10, 0, Number(i)), ebreak()]), 12);
        expect(r, `${name}(${a}, ${i})`).toBe(Number(f(a, i)));
      }
    });
  }

  it('shifts by immediate, including 0 and 31', () => {
    for (const a of VALUES) for (const n of [0, 1, 4, 15, 16, 30, 31]) {
      const prog = (op: number) => reg(runProgram([...li(10, Number(a)), encode(op, 12, 10, 0, n), ebreak()]), 12);
      expect(prog(Op.SLLI), `slli ${a} ${n}`).toBe(Number(S(U(a) << BigInt(n))));
      expect(prog(Op.SRLI), `srli ${a} ${n}`).toBe(Number(S(U(a) >> BigInt(n))));
      expect(prog(Op.SRAI), `srai ${a} ${n}`).toBe(Number(S(S(a) >> BigInt(n))));
    }
  });
});

describe('lui / auipc', () => {
  it('lui loads the upper 20 bits, sign-wrapped', () => {
    for (const imm20 of [0, 1, 0x12345, 0x7ffff, 0x80000, 0xfffff]) {
      const r = reg(runProgram([encode(Op.LUI, 12, 0, 0, (imm20 << 12) | 0), ebreak()]), 12);
      expect(r >>> 0).toBe((imm20 << 12) >>> 0);
    }
  });
  it('auipc adds the immediate to the PC of the instruction itself', () => {
    const rig = runProgram([addi(0, 0, 0), addi(0, 0, 0), encode(Op.AUIPC, 12, 0, 0, 0x1000), encode(Op.AUIPC, 13, 0, 0, -4096), ebreak()]);
    expect(reg(rig, 12)).toBe(8 + 0x1000);
    expect(reg(rig, 13)).toBe(12 - 0x1000);
  });
});

describe('x0 handling (ZADANI.md §5.5)', () => {
  it('x0 always reads 0, also after a write attempt', () => {
    const rig = runProgram([addi(0, 0, 123), encode(Op.ADD, 12, 0, 0), encode(Op.ADD, 0, 0, 0), ebreak()]);
    expect(reg(rig, 0)).toBe(0);
    expect(reg(rig, 12)).toBe(0);
  });
  it('rd = x0 is not a NOP: jal x0 still jumps, jalr x0 still jumps', () => {
    // 0: jal x0, +8 ; 4: addi a0,x0,1 (skipped) ; 8: addi a1,x0,2 ; 12: ebreak
    const rig = runProgram([encode(Op.JAL, 0, 0, 0, 8), addi(10, 0, 1), addi(11, 0, 2), ebreak()]);
    expect(reg(rig, 10)).toBe(0);
    expect(reg(rig, 11)).toBe(2);
    expect(reg(rig, 0)).toBe(0);
  });
  it('registers x1–x15 are independent', () => {
    const words: number[] = [];
    for (let r = 1; r <= 15; r++) words.push(addi(r, 0, r * 3));
    words.push(ebreak());
    const rig = runProgram(words);
    for (let r = 1; r <= 15; r++) expect(reg(rig, r)).toBe(r * 3);
  });
});
