// Dense operation codes of the decoded-instruction cache (ZADANI.md §5.6).
// Compressed (RVC) and XW forms are expanded at decode time, so the execution
// stage only knows the base operations below.
//
// IMPORTANT: the hot dispatch switch in cpuDispatchA.ts uses these numbers as
// literal `case` labels (V8 builds a jump table only for literal labels); a
// test (test/ops-literals.test.ts) checks that every label matches this table.

export const Op = {
  /** Empty cache slot (never produced by the decoder). */
  UNDECODED: 0,
  LUI: 1,
  AUIPC: 2,
  JAL: 3,
  JALR: 4,
  BEQ: 5,
  BNE: 6,
  BLT: 7,
  BGE: 8,
  BLTU: 9,
  BGEU: 10,
  LB: 11,
  LH: 12,
  LW: 13,
  LBU: 14,
  LHU: 15,
  SB: 16,
  SH: 17,
  SW: 18,
  ADDI: 19,
  SLTI: 20,
  SLTIU: 21,
  XORI: 22,
  ORI: 23,
  ANDI: 24,
  SLLI: 25,
  SRLI: 26,
  SRAI: 27,
  ADD: 28,
  SUB: 29,
  SLL: 30,
  SLT: 31,
  SLTU: 32,
  XOR: 33,
  SRL: 34,
  SRA: 35,
  OR: 36,
  AND: 37,
  CSRRW: 38,
  CSRRS: 39,
  CSRRC: 40,
  CSRRWI: 41,
  CSRRSI: 42,
  CSRRCI: 43,
  ECALL: 44,
  EBREAK: 45,
  MRET: 46,
  WFI: 47,
  FENCE: 48,
  /** RVC HINT encodings and c.nop: legal, no effect. */
  NOP: 49,
  /** Illegal / reserved encoding; `imm` holds the raw instruction bits (`faultValue`). */
  ILLEGAL: 50,
  /** Zmmul (core V2C, CH32V00x; ZADANI.md §5.6): the decoder of a core without the extension never produces these. */
  MUL: 51,
  MULH: 52,
  MULHSU: 53,
  MULHU: 54,
} as const;

export type OpCode = (typeof Op)[keyof typeof Op];

export const OP_COUNT = 55;

/** Operations that exist only with an extension of the instruction set: the hot loop of a core without it has no case for them. */
export const OP_EXTENSION: Readonly<Record<string, string>> = { MUL: 'zmmul', MULH: 'zmmul', MULHSU: 'zmmul', MULHU: 'zmmul' };

const names: string[] = [];
for (const [name, code] of Object.entries(Op)) names[code] = name;
/** Mnemonic-ish name for diagnostics. */
export function opName(op: number): string {
  return names[op] ?? `op${op}`;
}

/** Index of the dummy register that receives results when rd = x0 (ZADANI.md §5.5). */
export const SINK = 16;

/** Instruction classes of the timing model (ZADANI.md §5.11.1 bod 1). */
export const OpClass = {
  ALU: 0,
  SHIFT: 1,
  UPPER: 2,
  BRANCH_NT: 3,
  BRANCH_T: 4,
  JAL: 5,
  JALR: 6,
  LOAD: 7,
  STORE: 8,
  CSR: 9,
  MRET: 10,
  ECALL_EBREAK: 11,
  FENCE: 12,
  WFI: 13,
  /** `mul*` of Zmmul: a multiplier of its own, so its own parameter (`exec.mul.c32`). */
  MUL: 14,
} as const;

export const OPCLASS_COUNT = 15;

/** Timing class of every operation (BRANCH_* is resolved at run time). */
export const OP_CLASS: Readonly<Uint8Array> = (() => {
    const t = new Uint8Array(OP_COUNT);
    const set = (cls: number, ...ops: number[]) => ops.forEach((o) => (t[o] = cls));
    set(OpClass.ALU, Op.ADDI, Op.SLTI, Op.SLTIU, Op.XORI, Op.ORI, Op.ANDI);
    set(OpClass.ALU, Op.ADD, Op.SUB, Op.SLT, Op.SLTU, Op.XOR, Op.OR, Op.AND, Op.NOP, Op.ILLEGAL);
    set(OpClass.SHIFT, Op.SLLI, Op.SRLI, Op.SRAI, Op.SLL, Op.SRL, Op.SRA);
    set(OpClass.UPPER, Op.LUI, Op.AUIPC);
    set(OpClass.BRANCH_NT, Op.BEQ, Op.BNE, Op.BLT, Op.BGE, Op.BLTU, Op.BGEU);
    set(OpClass.JAL, Op.JAL);
    set(OpClass.JALR, Op.JALR);
    set(OpClass.LOAD, Op.LB, Op.LH, Op.LW, Op.LBU, Op.LHU);
    set(OpClass.STORE, Op.SB, Op.SH, Op.SW);
    set(OpClass.CSR, Op.CSRRW, Op.CSRRS, Op.CSRRC, Op.CSRRWI, Op.CSRRSI, Op.CSRRCI);
    set(OpClass.MRET, Op.MRET);
    set(OpClass.ECALL_EBREAK, Op.ECALL, Op.EBREAK);
    set(OpClass.FENCE, Op.FENCE);
    set(OpClass.WFI, Op.WFI);
    set(OpClass.MUL, Op.MUL, Op.MULH, Op.MULHSU, Op.MULHU);
    return t;
})();
