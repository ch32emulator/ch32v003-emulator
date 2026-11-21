// Random structured programs for differential / snapshot tests (test-only RNG).
import { Op } from '../../src/cpu/ops';
import { addi, ebreak, encode, li, lui } from './asm';
import { RAM_BASE } from './harness';

/** xorshift32, test-only (core code must not use ambient randomness). */
export function rng(seed: number) {
  let s = seed | 0 || 1;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return s >>> 0;
  };
}

const ALU_R = [Op.ADD, Op.SUB, Op.SLL, Op.SLT, Op.SLTU, Op.XOR, Op.SRL, Op.SRA, Op.OR, Op.AND];
const ALU_I = [Op.ADDI, Op.SLTI, Op.SLTIU, Op.XORI, Op.ORI, Op.ANDI];
const SHIFT_I = [Op.SLLI, Op.SRLI, Op.SRAI];
const BR = [Op.BEQ, Op.BNE, Op.BLT, Op.BGE, Op.BLTU, Op.BGEU];

export function randomProgram(seed: number, n: number): number[] {
  const r = rng(seed);
  const pick = <T,>(a: readonly T[]) => a[r() % a.length]!;
  const reg = () => 1 + (r() % 14); // x1..x14 (x15 is the SRAM base)
  const w: number[] = [...li(15, RAM_BASE + 0x100)];
  for (let i = 0; i < 14; i++) w.push(...li(i + 1, r() | 0));
  for (let i = 0; i < n; i++) {
    const k = r() % 12;
    if (k < 3) w.push(encode(pick(ALU_R), reg(), reg(), reg()));
    else if (k < 5) w.push(encode(pick(ALU_I), reg(), reg(), 0, (r() % 4096) - 2048));
    else if (k === 5) w.push(encode(pick(SHIFT_I), reg(), reg(), 0, r() % 32));
    else if (k === 6) w.push(lui(reg(), r() % 0x100000));
    else if (k === 7) {
      const width = pick([1, 2, 4]);
      const off = (r() % 32) * width;
      w.push(encode(pick(width === 4 ? [Op.SW] : width === 2 ? [Op.SH] : [Op.SB]), 0, 15, reg(), off));
    } else if (k === 8) {
      const [ops, width] = pick([[[Op.LW], 4], [[Op.LH, Op.LHU], 2], [[Op.LB, Op.LBU], 1]] as const);
      w.push(encode(pick(ops), reg(), 15, 0, (r() % 32) * width));
    } else if (k === 9) w.push(encode(pick(BR), 0, reg(), reg(), 4 * (1 + (r() % 3)) + 4)); // forward, may skip up to 3
    else if (k === 10) w.push(encode(r() % 2 ? Op.CSRRW : Op.CSRRS, reg(), reg(), 0, 0x340));
    else w.push(encode(Op.JAL, r() % 2 ? 0 : reg(), 0, 0, 8));
  }
  for (let i = 0; i < 4; i++) w.push(addi(0, 0, 0)); // landing pad for forward branches
  w.push(ebreak());
  return w;
}

