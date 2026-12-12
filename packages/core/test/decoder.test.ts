import { describe, expect, it } from 'vitest';
import { Decoded, decode } from '../src/cpu/decode';
import { Op, SINK, opName } from '../src/cpu/ops';
import vectors from './vectors/decoder.json';
import { encode, hexToBytes } from './helpers/asm';

function dec(bytes: Uint8Array, xw = true): Decoded {
  const out = new Decoded();
  const lo = bytes[0]! | (bytes[1]! << 8);
  const hi = bytes.length >= 4 ? bytes[2]! | (bytes[3]! << 8) : 0;
  decode(lo, hi, out, xw);
  return out;
}

const fields = (d: Decoded) => ({ op: opName(d.op), rd: d.rd, rs1: d.rs1, rs2: d.rs2, imm: d.imm, len: d.len });

describe('decoder vs GNU as / llvm-mc vectors', () => {
  it.each(vectors.i32)('32-bit: $asm', (v) => {
    const d = dec(hexToBytes(v.hex));
    expect(d.len).toBe(4);
    expect(opName(d.op)).toBe(v.op);
    // x0 as destination is redirected to the sink register, never turned into a NOP (ZADANI.md §5.5)
    const hasRd = !['BEQ', 'BNE', 'BLT', 'BGE', 'BLTU', 'BGEU', 'SB', 'SH', 'SW', 'FENCE', 'ECALL', 'EBREAK', 'MRET', 'WFI'].includes(v.op);
    if (hasRd) expect(d.rd).toBe(v.rd === 0 ? SINK : v.rd);
    expect(d.rs1).toBe(v.rs1);
    expect(d.rs2).toBe(v.rs2);
    expect(d.imm).toBe(v.imm);
  });

  it.each(vectors.i32.filter((v) => v.op in Op))('test assembler reproduces GNU as: $asm', (v) => {
    const opCode = Op[v.op as keyof typeof Op];
    const word = encode(opCode, v.rd, v.rs1, v.op.startsWith('CSR') ? 0 : v.rs2, v.imm);
    const expected = hexToBytes(v.hex);
    const got = new Uint8Array(4);
    new DataView(got.buffer).setUint32(0, word, true);
    // fence/ecall/... have fixed forms; CSR flags in rs2 are decoder-internal, not encoding fields
    if (v.op === 'FENCE') return;
    expect(Array.from(got)).toEqual(Array.from(expected));
  });

  it.each(vectors.c16)('RVC expands like its 32-bit form: $asm', (v) => {
    const c = dec(hexToBytes(v.hex));
    const e = dec(hexToBytes(v.expandedHex));
    expect(c.len).toBe(2);
    expect(e.len).toBe(4);
    const { len: _a, ...cf } = fields(c);
    const { len: _b, ...ef } = fields(e);
    expect(cf).toEqual(ef);
  });

  it.each(vectors.hints)('RVC HINT is a legal NOP: $asm', (v) => {
    const d = dec(hexToBytes(v.hex));
    expect(d.len).toBe(2);
    expect(d.op).toBe(Op.NOP);
  });

  it.each(vectors.xw)('XW expands like its 32-bit form: $asm', (v) => {
    const x = dec(hexToBytes(v.hex));
    const e = dec(hexToBytes(v.expandedHex));
    expect(x.len).toBe(2);
    const { len: _a, ...xf } = fields(x);
    const { len: _b, ...ef } = fields(e);
    expect(xf).toEqual(ef);
  });

  it.each(vectors.xw)('XW is illegal when disabled (test switch): $asm', (v) => {
    expect(dec(hexToBytes(v.hex), false).op).toBe(Op.ILLEGAL);
  });
});

describe('decoder: illegal and reserved encodings (ZADANI.md §5.6)', () => {
  const illegal32 = (word: number) => {
    const b = new Uint8Array(4);
    new DataView(b.buffer).setUint32(0, word >>> 0, true);
    return dec(b);
  };
  const illegal16 = (h: number) => dec(Uint8Array.of(h & 0xff, h >> 8));

  it('all-zero halfword is illegal (reserved c.addi4spn)', () => {
    const d = illegal16(0);
    expect(d.op).toBe(Op.ILLEGAL);
    expect(d.imm).toBe(0);
    expect(d.len).toBe(2);
  });

  it('keeps the raw bits in imm (faultValue)', () => {
    const d = illegal32(0xffffffff);
    expect(d.op).toBe(Op.ILLEGAL);
    expect(d.imm >>> 0).toBe(0xffffffff);
    expect(d.len).toBe(4);
  });

  it('registers x16–x31 are illegal in RV32E (all formats)', () => {
    expect(illegal32(encode(Op.ADD, 0, 0, 0) | (16 << 7)).op).toBe(Op.ILLEGAL); // rd = 16
    expect(illegal32(encode(Op.ADD, 1, 0, 0) | (16 << 15)).op).toBe(Op.ILLEGAL); // rs1 = 16
    expect(illegal32(encode(Op.ADD, 1, 1, 0) | (16 << 20)).op).toBe(Op.ILLEGAL); // rs2 = 16
    expect(illegal32(encode(Op.ADDI, 1, 0, 0, 0) | (31 << 15)).op).toBe(Op.ILLEGAL);
    expect(illegal32(encode(Op.SW, 0, 1, 1, 0) | (20 << 20)).op).toBe(Op.ILLEGAL);
    expect(illegal32(encode(Op.BEQ, 0, 1, 1, 0) | (17 << 15)).op).toBe(Op.ILLEGAL);
    expect(illegal32(encode(Op.LUI, 1, 0, 0, 0) | (20 << 7)).op).toBe(Op.ILLEGAL);
    expect(illegal32(encode(Op.JAL, 1, 0, 0, 0) | (31 << 7)).op).toBe(Op.ILLEGAL);
    expect(illegal32(encode(Op.CSRRW, 1, 1, 0, 0x300) | (16 << 15)).op).toBe(Op.ILLEGAL);
    // csrrwi: the rs1 field is an immediate, 16..31 are legal
    expect(illegal32(encode(Op.CSRRWI, 1, 0, 0, 0x340) | (31 << 15)).op).toBe(Op.CSRRWI);
  });

  it('RV32E 5-bit register fields of compressed forms (c.addi, c.mv, c.add, c.lwsp, c.swsp, c.jr)', () => {
    expect(illegal16(0x0001 | (16 << 7) | (1 << 2)).op).toBe(Op.ILLEGAL); // c.addi x16, 1
    expect(illegal16(0x8002 | (16 << 7) | (1 << 2)).op).toBe(Op.ILLEGAL); // c.mv x16, x1
    expect(illegal16(0x8002 | (1 << 7) | (17 << 2)).op).toBe(Op.ILLEGAL); // c.mv x1, x17
    expect(illegal16(0x9002 | (1 << 7) | (17 << 2)).op).toBe(Op.ILLEGAL); // c.add x1, x17
    expect(illegal16(0x4002 | (17 << 7)).op).toBe(Op.ILLEGAL); // c.lwsp x17
    expect(illegal16(0xc002 | (17 << 2)).op).toBe(Op.ILLEGAL); // c.swsp x17
    expect(illegal16(0x8002 | (17 << 7)).op).toBe(Op.ILLEGAL); // c.jr x17
  });

  it('M extension (funct7 = 1), A, F/D and custom opcodes are illegal', () => {
    expect(illegal32(0x02b50533).op).toBe(Op.ILLEGAL); // mul a0, a0, a1
    expect(illegal32(0x02b54533).op).toBe(Op.ILLEGAL); // div
    expect(illegal32(0x1005252f).op).toBe(Op.ILLEGAL); // lr.w
    expect(illegal32(0x00052507).op).toBe(Op.ILLEGAL); // flw
    expect(illegal32(0x0000000b).op).toBe(Op.ILLEGAL); // custom-0
    expect(illegal32(0x0000007f).op).toBe(Op.ILLEGAL); // 64-bit+ encoding space
  });

  it('fence.i does nothing, whatever its reserved fields hold; the other funct3 of MISC-MEM are illegal (A-003, HWCHECK.MISCMEM)', () => {
    expect(illegal32(0x0000100f).op).toBe(Op.FENCE);
    expect(illegal32(0x0015950f)).toMatchObject({ op: Op.FENCE, rd: 0, rs1: 0 });
    for (let f3 = 2; f3 < 8; f3++) expect(illegal32(0x0f | (f3 << 12)).op).toBe(Op.ILLEGAL);
  });

  it('shifts with shamt[5] = 1 are illegal on RV32 (A-003)', () => {
    expect(illegal32(0x02051513).op).toBe(Op.ILLEGAL); // slli a0, a0, 32
    expect(illegal32(0x02055513).op).toBe(Op.ILLEGAL); // srli a0, a0, 32
    expect(illegal32(0x42055513).op).toBe(Op.ILLEGAL); // srai a0, a0, 32
    expect(illegal16(0x1002 | (10 << 7) | (1 << 2)).op).toBe(Op.ILLEGAL); // c.slli a0, 33 (shamt[5]=1)
    expect(illegal16(0x9001 | (1 << 2)).op).toBe(Op.ILLEGAL); // c.srli a0, 33 (bit12 = 1)
    expect(illegal16(0x9401 | (1 << 2)).op).toBe(Op.ILLEGAL); // c.srai a0, 33
  });

  it('reserved RVC encodings', () => {
    expect(illegal16(0x6101).op).toBe(Op.ILLEGAL); // c.addi16sp with imm = 0
    expect(illegal16(0x6081).op).toBe(Op.ILLEGAL); // c.lui x1, 0
    expect(illegal16(0x6001).op).toBe(Op.ILLEGAL); // c.lui x0, 0 (nzimm = 0 reserved, not a HINT)
    expect(illegal16(0x4002).op).toBe(Op.ILLEGAL); // c.lwsp x0
    expect(illegal16(0x8002).op).toBe(Op.ILLEGAL); // c.jr x0
    expect(illegal16(0x8c01 | 0x1000).op).toBe(Op.ILLEGAL); // c.subw-like (RV64) funct6 = 100111
    expect(illegal16(0x6000).op).toBe(Op.ILLEGAL); // c.flw
    expect(illegal16(0xe000).op).toBe(Op.ILLEGAL); // c.fsw
    expect(illegal16(0x6002).op).toBe(Op.ILLEGAL); // c.flwsp
    expect(illegal16(0xe002).op).toBe(Op.ILLEGAL); // c.fswsp
  });

  it('XW stack group with bits 12:11 != 00 is reserved', () => {
    expect(illegal16(0x8800).op).toBe(Op.ILLEGAL);
    expect(illegal16(0x9000).op).toBe(Op.ILLEGAL);
  });

  it('SYSTEM: only exact ecall/ebreak/mret/wfi are legal; sret, dret, sfence.vma are not', () => {
    expect(illegal32(0x10200073).op).toBe(Op.ILLEGAL); // sret
    expect(illegal32(0x7b200073).op).toBe(Op.ILLEGAL); // dret
    expect(illegal32(0x12000073).op).toBe(Op.ILLEGAL); // sfence.vma
    expect(illegal32(0x00000073 | (1 << 7)).op).toBe(Op.ILLEGAL); // ecall with rd != 0
    expect(illegal32(0x00004073).op).toBe(Op.ILLEGAL); // funct3 = 4
  });

  it('invalid load/store/branch funct3', () => {
    expect(illegal32(0x00003003).op).toBe(Op.ILLEGAL); // ld
    expect(illegal32(0x00006003).op).toBe(Op.ILLEGAL); // lwu
    expect(illegal32(0x00003023).op).toBe(Op.ILLEGAL); // sd
    expect(illegal32(0x00002063).op).toBe(Op.ILLEGAL); // branch funct3 = 2
    expect(illegal32(0x00001067).op).toBe(Op.ILLEGAL); // jalr funct3 = 1
  });
});
