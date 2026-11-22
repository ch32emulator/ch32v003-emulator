// Minimal RV32E assembler for tests: encodes fields → 32-bit instruction words.
// Cross-checked against GNU as vectors (test/decoder.test.ts), so a mistake here
// cannot silently agree with a wrong decoder.
import { Op } from '../../src/cpu/ops';

const R_F: Record<number, [number, number]> = {
  [Op.ADD]: [0, 0], [Op.SUB]: [0, 0x20], [Op.SLL]: [1, 0], [Op.SLT]: [2, 0], [Op.SLTU]: [3, 0],
  [Op.XOR]: [4, 0], [Op.SRL]: [5, 0], [Op.SRA]: [5, 0x20], [Op.OR]: [6, 0], [Op.AND]: [7, 0],
};
const I_F: Record<number, number> = {
  [Op.ADDI]: 0, [Op.SLTI]: 2, [Op.SLTIU]: 3, [Op.XORI]: 4, [Op.ORI]: 6, [Op.ANDI]: 7,
};
const LOAD_F: Record<number, number> = { [Op.LB]: 0, [Op.LH]: 1, [Op.LW]: 2, [Op.LBU]: 4, [Op.LHU]: 5 };
const STORE_F: Record<number, number> = { [Op.SB]: 0, [Op.SH]: 1, [Op.SW]: 2 };
const BR_F: Record<number, number> = {
  [Op.BEQ]: 0, [Op.BNE]: 1, [Op.BLT]: 4, [Op.BGE]: 5, [Op.BLTU]: 6, [Op.BGEU]: 7,
};

const u = (x: number) => x >>> 0;

export function encodeR(opcode: number, rd: number, f3: number, rs1: number, rs2: number, f7: number): number {
  return u((f7 << 25) | (rs2 << 20) | (rs1 << 15) | (f3 << 12) | (rd << 7) | opcode);
}
export function encodeI(opcode: number, rd: number, f3: number, rs1: number, imm: number): number {
  return u(((imm & 0xfff) << 20) | (rs1 << 15) | (f3 << 12) | (rd << 7) | opcode);
}
export function encodeS(opcode: number, f3: number, rs1: number, rs2: number, imm: number): number {
  return u((((imm >> 5) & 0x7f) << 25) | (rs2 << 20) | (rs1 << 15) | (f3 << 12) | ((imm & 0x1f) << 7) | opcode);
}
export function encodeB(f3: number, rs1: number, rs2: number, imm: number): number {
  return u(
    (((imm >> 12) & 1) << 31) | (((imm >> 5) & 0x3f) << 25) | (rs2 << 20) | (rs1 << 15) | (f3 << 12) |
      (((imm >> 1) & 0xf) << 8) | (((imm >> 11) & 1) << 7) | 0x63,
  );
}
export function encodeJ(rd: number, imm: number): number {
  return u(
    (((imm >> 20) & 1) << 31) | (((imm >> 1) & 0x3ff) << 21) | (((imm >> 11) & 1) << 20) |
      (((imm >> 12) & 0xff) << 12) | (rd << 7) | 0x6f,
  );
}

/**
 * Encode a decoded-form instruction. `rd`/`rs1`/`rs2` are 0–15 (0 = x0, never the sink);
 * for CSR forms `imm` is the CSR address, `rs1` the register or the 5-bit immediate.
 */
export function encode(op: number, rd = 0, rs1 = 0, rs2 = 0, imm = 0): number {
  if (op in R_F) {
    const [f3, f7] = R_F[op]!;
    return encodeR(0x33, rd, f3, rs1, rs2, f7);
  }
  if (op in I_F) return encodeI(0x13, rd, I_F[op]!, rs1, imm);
  if (op === Op.SLLI) return encodeR(0x13, rd, 1, rs1, imm, 0);
  if (op === Op.SRLI) return encodeR(0x13, rd, 5, rs1, imm, 0);
  if (op === Op.SRAI) return encodeR(0x13, rd, 5, rs1, imm, 0x20);
  if (op in LOAD_F) return encodeI(0x03, rd, LOAD_F[op]!, rs1, imm);
  if (op in STORE_F) return encodeS(0x23, STORE_F[op]!, rs1, rs2, imm);
  if (op in BR_F) return encodeB(BR_F[op]!, rs1, rs2, imm);
  switch (op) {
    case Op.LUI: return u((imm & 0xfffff000) | (rd << 7) | 0x37);
    case Op.AUIPC: return u((imm & 0xfffff000) | (rd << 7) | 0x17);
    case Op.JAL: return encodeJ(rd, imm);
    case Op.JALR: return encodeI(0x67, rd, 0, rs1, imm);
    case Op.CSRRW: return encodeI(0x73, rd, 1, rs1, imm);
    case Op.CSRRS: return encodeI(0x73, rd, 2, rs1, imm);
    case Op.CSRRC: return encodeI(0x73, rd, 3, rs1, imm);
    case Op.CSRRWI: return encodeI(0x73, rd, 5, rs1, imm);
    case Op.CSRRSI: return encodeI(0x73, rd, 6, rs1, imm);
    case Op.CSRRCI: return encodeI(0x73, rd, 7, rs1, imm);
    case Op.FENCE: return 0x0ff0000f;
    case Op.ECALL: return 0x00000073;
    case Op.EBREAK: return 0x00100073;
    case Op.MRET: return 0x30200073;
    case Op.WFI: return 0x10500073;
    default: throw new Error(`encode: unsupported op ${op}`);
  }
}

// Convenience wrappers (registers are numbers: x0 = 0, ra = 1, sp = 2, a0 = 10 …)
export const addi = (rd: number, rs1: number, imm: number) => encode(Op.ADDI, rd, rs1, 0, imm);
export const andi = (rd: number, rs1: number, imm: number) => encode(Op.ANDI, rd, rs1, 0, imm);
export const add = (rd: number, rs1: number, rs2: number) => encode(Op.ADD, rd, rs1, rs2);
export const sub = (rd: number, rs1: number, rs2: number) => encode(Op.SUB, rd, rs1, rs2);
export const lui = (rd: number, imm20: number) => encode(Op.LUI, rd, 0, 0, imm20 << 12);
export const lw = (rd: number, rs1: number, imm: number) => encode(Op.LW, rd, rs1, 0, imm);
export const sw = (rs2: number, rs1: number, imm: number) => encode(Op.SW, 0, rs1, rs2, imm);
export const beq = (rs1: number, rs2: number, imm: number) => encode(Op.BEQ, 0, rs1, rs2, imm);
export const bne = (rs1: number, rs2: number, imm: number) => encode(Op.BNE, 0, rs1, rs2, imm);
export const jal = (rd: number, imm: number) => encode(Op.JAL, rd, 0, 0, imm);
export const jalr = (rd: number, rs1: number, imm: number) => encode(Op.JALR, rd, rs1, 0, imm);
export const csrrw = (rd: number, csr: number, rs1: number) => encode(Op.CSRRW, rd, rs1, 0, csr);
export const csrrs = (rd: number, csr: number, rs1: number) => encode(Op.CSRRS, rd, rs1, 0, csr);
export const csrrc = (rd: number, csr: number, rs1: number) => encode(Op.CSRRC, rd, rs1, 0, csr);
export const csrrwi = (rd: number, csr: number, uimm: number) => encode(Op.CSRRWI, rd, uimm, 0, csr);
export const csrrsi = (rd: number, csr: number, uimm: number) => encode(Op.CSRRSI, rd, uimm, 0, csr);
export const csrrci = (rd: number, csr: number, uimm: number) => encode(Op.CSRRCI, rd, uimm, 0, csr);
export const nop = () => addi(0, 0, 0);
export const ecall = () => encode(Op.ECALL);
export const ebreak = () => encode(Op.EBREAK);
export const mret = () => encode(Op.MRET);
export const wfi = () => encode(Op.WFI);

/** Load a constant into rd with lui+addi (handles the sign carry of the low 12 bits). */
export function li(rd: number, value: number): number[] {
  const v = value | 0;
  const lo = (v << 20) >> 20;
  const hi = (v - lo) >>> 12;
  return hi === 0 ? [addi(rd, 0, lo)] : [encode(Op.LUI, rd, 0, 0, (hi << 12) | 0), ...(lo !== 0 ? [addi(rd, rd, lo)] : [])];
}

/** 32-bit words → little-endian bytes. */
export function wordsToBytes(words: readonly number[]): Uint8Array {
  const out = new Uint8Array(words.length * 4);
  const dv = new DataView(out.buffer);
  words.forEach((w, i) => dv.setUint32(i * 4, w >>> 0, true));
  return out;
}

/** 16-bit halfwords → little-endian bytes. */
export function halvesToBytes(halves: readonly number[]): Uint8Array {
  const out = new Uint8Array(halves.length * 2);
  const dv = new DataView(out.buffer);
  halves.forEach((h, i) => dv.setUint16(i * 2, h & 0xffff, true));
  return out;
}

export function hexToBytes(hex: string): Uint8Array {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}
