// Generates packages/core/test/vectors/decoder.json: instruction encodings from
// independent assemblers (GNU as for RV32EC, llvm-mc for XW) paired with the
// expected decoded fields. Run on a machine with riscv64-unknown-elf-as and
// llvm-mc (see README); the JSON is committed, so tests need neither tool.
//   node scripts/gen-decoder-vectors.mjs
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(root, 'packages/core/test/vectors/decoder.json');
const tmp = mkdtempSync(path.join(tmpdir(), 'decvec-'));

/** Branch/jump targets are written as PC-relative offsets (". + n") so no relocation is emitted. */
function rel(asm) {
  if (!/^(beq|bne|blt|bge|bltu|bgeu|jal|c\.j|c\.jal|c\.beqz|c\.bnez)\b/.test(asm)) return asm;
  return asm.replace(/(-?)(0x[0-9a-fA-F]+|\d+)\s*$/, (_m, sign, num) => `. ${sign === '-' ? '-' : '+'} ${num}`);
}

/** Assemble one instruction with GNU as; `rvc` selects whether the assembler may compress. */
function gnu(asm, rvc) {
  asm = rel(asm);
  const s = path.join(tmp, 'a.s');
  const o = path.join(tmp, 'a.o');
  const b = path.join(tmp, 'a.bin');
  writeFileSync(s, `.option ${rvc ? 'rvc' : 'norvc'}\n.text\n${asm}\n`);
  execFileSync('riscv64-unknown-elf-as', ['-march=rv32ec_zicsr', '-mabi=ilp32e', '-o', o, s]);
  execFileSync('riscv64-unknown-elf-objcopy', ['-O', 'binary', '-j', '.text', o, b]);
  return [...readFileSync(b)];
}

/** Assemble one XW instruction with llvm-mc. */
function llvm(asm) {
  const text = execFileSync('llvm-mc', ['-triple=riscv32', '-mattr=+e,+c,+xwchc', '-show-encoding'], {
    input: asm + '\n',
    encoding: 'utf8',
  });
  const m = /encoding: \[([^\]]+)\]/.exec(text);
  if (!m) throw new Error('llvm-mc failed for: ' + asm + '\n' + text);
  return m[1].split(',').map((x) => parseInt(x.trim(), 16));
}

const hex = (bytes) => bytes.map((b) => b.toString(16).padStart(2, '0')).join('');

// ---- 32-bit instructions: asm, expected op name, rd, rs1, rs2, imm (rd = 0 means x0 → sink)
const I32 = [
  ['lui a0, 0x12345', 'LUI', 10, 0, 0, 0x12345000],
  ['lui a1, 0xfffff', 'LUI', 11, 0, 0, -4096],
  ['lui x0, 1', 'LUI', 0, 0, 0, 4096],
  ['auipc a2, 0x1', 'AUIPC', 12, 0, 0, 4096],
  ['jal ra, 0x100', 'JAL', 1, 0, 0, 0x100],
  ['jal x0, -0x100', 'JAL', 0, 0, 0, -0x100],
  ['jal ra, 0xffffe', 'JAL', 1, 0, 0, 0xffffe],
  ['jal ra, -0x100000', 'JAL', 1, 0, 0, -0x100000],
  ['jalr ra, 8(a5)', 'JALR', 1, 15, 0, 8],
  ['jalr x0, -4(ra)', 'JALR', 0, 1, 0, -4],
  ['beq a0, a1, 0x20', 'BEQ', 0, 10, 11, 0x20],
  ['bne a0, a1, -0x20', 'BNE', 0, 10, 11, -0x20],
  ['blt a2, a3, 0xffe', 'BLT', 0, 12, 13, 0xffe],
  ['bge a2, a3, -0x1000', 'BGE', 0, 12, 13, -0x1000],
  ['bltu a4, a5, 0x10', 'BLTU', 0, 14, 15, 0x10],
  ['bgeu a4, a5, -0x10', 'BGEU', 0, 14, 15, -0x10],
  ['lb a0, -1(a1)', 'LB', 10, 11, 0, -1],
  ['lh a0, 2046(a1)', 'LH', 10, 11, 0, 2046],
  ['lw a0, -2048(a1)', 'LW', 10, 11, 0, -2048],
  ['lw x0, 4(a1)', 'LW', 0, 11, 0, 4],
  ['lbu a0, 7(sp)', 'LBU', 10, 2, 0, 7],
  ['lhu a5, 30(s0)', 'LHU', 15, 8, 0, 30],
  ['sb a0, -1(a1)', 'SB', 0, 11, 10, -1],
  ['sh a0, 2046(a1)', 'SH', 0, 11, 10, 2046],
  ['sw a5, -2048(sp)', 'SW', 0, 2, 15, -2048],
  ['addi a0, a1, -2048', 'ADDI', 10, 11, 0, -2048],
  ['addi a0, a1, 2047', 'ADDI', 10, 11, 0, 2047],
  ['addi x0, x0, 0', 'ADDI', 0, 0, 0, 0],
  ['slti a0, a1, -1', 'SLTI', 10, 11, 0, -1],
  ['sltiu a0, a1, -1', 'SLTIU', 10, 11, 0, -1],
  ['xori a0, a1, -1', 'XORI', 10, 11, 0, -1],
  ['ori a0, a1, 0x7ff', 'ORI', 10, 11, 0, 0x7ff],
  ['andi a0, a1, 0xff', 'ANDI', 10, 11, 0, 0xff],
  ['slli a0, a1, 31', 'SLLI', 10, 11, 0, 31],
  ['srli a0, a1, 1', 'SRLI', 10, 11, 0, 1],
  ['srai a0, a1, 31', 'SRAI', 10, 11, 0, 31],
  ['add a0, a1, a2', 'ADD', 10, 11, 12, 0],
  ['sub a0, a1, a2', 'SUB', 10, 11, 12, 0],
  ['sll a0, a1, a2', 'SLL', 10, 11, 12, 0],
  ['slt a0, a1, a2', 'SLT', 10, 11, 12, 0],
  ['sltu a0, a1, a2', 'SLTU', 10, 11, 12, 0],
  ['xor a0, a1, a2', 'XOR', 10, 11, 12, 0],
  ['srl a0, a1, a2', 'SRL', 10, 11, 12, 0],
  ['sra a0, a1, a2', 'SRA', 10, 11, 12, 0],
  ['or a0, a1, a2', 'OR', 10, 11, 12, 0],
  ['and a0, a1, a2', 'AND', 10, 11, 12, 0],
  ['add x0, a1, a2', 'ADD', 0, 11, 12, 0],
  ['fence', 'FENCE', 0, 0, 0, 0],
  ['ecall', 'ECALL', 0, 0, 0, 0],
  ['ebreak', 'EBREAK', 0, 0, 0, 0],
  ['mret', 'MRET', 0, 0, 0, 0],
  ['wfi', 'WFI', 0, 0, 0, 0],
  // CSR: rs2 field carries the access flags (bit0 no-read, bit1 no-write), imm the CSR address
  ['csrrw a0, 0x305, a1', 'CSRRW', 10, 11, 0, 0x305],
  ['csrrw x0, 0x305, a1', 'CSRRW', 0, 11, 1, 0x305],
  ['csrrs a0, 0x300, a1', 'CSRRS', 10, 11, 0, 0x300],
  ['csrrs a0, 0x300, x0', 'CSRRS', 10, 0, 2, 0x300],
  ['csrrc a0, 0x300, a1', 'CSRRC', 10, 11, 0, 0x300],
  ['csrrc a0, 0x300, x0', 'CSRRC', 10, 0, 2, 0x300],
  ['csrrwi a0, 0x340, 31', 'CSRRWI', 10, 31, 0, 0x340],
  ['csrrwi x0, 0x340, 7', 'CSRRWI', 0, 7, 1, 0x340],
  ['csrrsi a0, 0x300, 8', 'CSRRSI', 10, 8, 0, 0x300],
  ['csrrsi a0, 0x300, 0', 'CSRRSI', 10, 0, 2, 0x300],
  ['csrrci a0, 0x300, 8', 'CSRRCI', 10, 8, 0, 0x300],
  ['csrrci a0, 0x300, 0', 'CSRRCI', 10, 0, 2, 0x300],
  ['csrr a0, 0xf12', 'CSRRS', 10, 0, 2, 0xf12],
  ['csrw 0x341, a1', 'CSRRW', 0, 11, 1, 0x341],
];

// ---- compressed (RVC) → expanded equivalent; both must decode to identical fields
const C16 = [
  ['c.addi4spn a0, sp, 1020', 'addi a0, sp, 1020'],
  ['c.addi4spn s0, sp, 4', 'addi s0, sp, 4'],
  ['c.lw a0, 124(a1)', 'lw a0, 124(a1)'],
  ['c.lw a5, 0(s0)', 'lw a5, 0(s0)'],
  ['c.sw a0, 124(a1)', 'sw a0, 124(a1)'],
  ['c.sw a5, 8(s1)', 'sw a5, 8(s1)'],
  ['c.addi a0, -32', 'addi a0, a0, -32'],
  ['c.addi a3, 31', 'addi a3, a3, 31'],
  ['c.jal 2046', 'jal ra, 2046'],
  ['c.jal -2048', 'jal ra, -2048'],
  ['c.li a0, -32', 'addi a0, x0, -32'],
  ['c.li a5, 31', 'addi a5, x0, 31'],
  ['c.addi16sp sp, 496', 'addi sp, sp, 496'],
  ['c.addi16sp sp, -512', 'addi sp, sp, -512'],
  ['c.lui a0, 1', 'lui a0, 1'],
  ['c.lui a5, 0xfffe0', 'lui a5, 0xfffe0'],
  ['c.srli a0, 1', 'srli a0, a0, 1'],
  ['c.srli a5, 31', 'srli a5, a5, 31'],
  ['c.srai a0, 31', 'srai a0, a0, 31'],
  ['c.andi a0, -1', 'andi a0, a0, -1'],
  ['c.andi s0, 31', 'andi s0, s0, 31'],
  ['c.sub a0, a1', 'sub a0, a0, a1'],
  ['c.xor a0, a1', 'xor a0, a0, a1'],
  ['c.or a0, a1', 'or a0, a0, a1'],
  ['c.and a0, a1', 'and a0, a0, a1'],
  ['c.j 2046', 'jal x0, 2046'],
  ['c.j -2048', 'jal x0, -2048'],
  ['c.beqz a0, 254', 'beq a0, x0, 254'],
  ['c.beqz a5, -256', 'beq a5, x0, -256'],
  ['c.bnez a0, 254', 'bne a0, x0, 254'],
  ['c.bnez s0, -256', 'bne s0, x0, -256'],
  ['c.slli a0, 1', 'slli a0, a0, 1'],
  ['c.slli a4, 31', 'slli a4, a4, 31'],
  ['c.lwsp a0, 252(sp)', 'lw a0, 252(sp)'],
  ['c.lwsp a4, 0(sp)', 'lw a4, 0(sp)'],
  ['c.jr a0', 'jalr x0, 0(a0)'],
  ['c.jr ra', 'jalr x0, 0(ra)'],
  ['c.mv a0, a1', 'add a0, x0, a1'],
  ['c.mv a4, a5', 'add a4, x0, a5'],
  ['c.ebreak', 'ebreak'],
  ['c.jalr a0', 'jalr ra, 0(a0)'],
  ['c.jalr a5', 'jalr ra, 0(a5)'],
  ['c.add a0, a1', 'add a0, a0, a1'],
  ['c.add a4, a5', 'add a4, a4, a5'],
  ['c.swsp a0, 252(sp)', 'sw a0, 252(sp)'],
  ['c.swsp a5, 0(sp)', 'sw a5, 0(sp)'],
  ['c.swsp a1, 4(sp)', 'sw a1, 4(sp)'],
];

// ---- RVC HINT encodings: legal, must decode as NOP
const HINTS = [
  'c.nop', // plain c.nop (the 32-bit `nop` is `addi x0, x0, 0`: a real ALU op to the sink)
  'c.nop 1', // c.nop with nonzero immediate
  'c.addi a0, 0',
  'c.li x0, 5',
  'c.lui x0, 1',
  'c.mv x0, a1',
  'c.add x0, a1',
  'c.slli x0, 5',
  'c.slli a0, 0',
  'c.srli a0, 0',
  'c.srai a0, 0',
];

// ---- XW (llvm-mc, qk.c.*) → expanded equivalent (GNU as)
const XW = [
  ['qk.c.lbu a0, 0(a1)', 'lbu a0, 0(a1)'],
  ['qk.c.lbu s0, 31(a5)', 'lbu s0, 31(a5)'],
  ['qk.c.lbu a5, 5(s1)', 'lbu a5, 5(s1)'],
  ['qk.c.sb a0, 0(a1)', 'sb a0, 0(a1)'],
  ['qk.c.sb s0, 31(a5)', 'sb s0, 31(a5)'],
  ['qk.c.sb a5, 21(s1)', 'sb a5, 21(s1)'],
  ['qk.c.lhu a0, 0(a1)', 'lhu a0, 0(a1)'],
  ['qk.c.lhu s0, 62(a5)', 'lhu s0, 62(a5)'],
  ['qk.c.lhu a5, 22(s1)', 'lhu a5, 22(s1)'],
  ['qk.c.sh a0, 0(a1)', 'sh a0, 0(a1)'],
  ['qk.c.sh s0, 62(a5)', 'sh s0, 62(a5)'],
  ['qk.c.sh a5, 42(s1)', 'sh a5, 42(s1)'],
  ['qk.c.lbusp a0, 0(sp)', 'lbu a0, 0(sp)'],
  ['qk.c.lbusp s0, 15(sp)', 'lbu s0, 15(sp)'],
  ['qk.c.lbusp a5, 9(sp)', 'lbu a5, 9(sp)'],
  ['qk.c.sbsp a0, 0(sp)', 'sb a0, 0(sp)'],
  ['qk.c.sbsp s0, 15(sp)', 'sb s0, 15(sp)'],
  ['qk.c.sbsp a5, 6(sp)', 'sb a5, 6(sp)'],
  ['qk.c.lhusp a0, 0(sp)', 'lhu a0, 0(sp)'],
  ['qk.c.lhusp s0, 30(sp)', 'lhu s0, 30(sp)'],
  ['qk.c.lhusp a5, 18(sp)', 'lhu a5, 18(sp)'],
  ['qk.c.shsp a0, 0(sp)', 'sh a0, 0(sp)'],
  ['qk.c.shsp s0, 30(sp)', 'sh s0, 30(sp)'],
  ['qk.c.shsp a5, 10(sp)', 'sh a5, 10(sp)'],
];

const vectors = {
  generatedBy: 'scripts/gen-decoder-vectors.mjs (riscv64-unknown-elf-as ' +
    execFileSync('riscv64-unknown-elf-as', ['--version'], { encoding: 'utf8' }).split('\n')[0] +
    '; ' + execFileSync('llvm-mc', ['--version'], { encoding: 'utf8' }).split('\n')[0] + ')',
  i32: I32.map(([asm, op, rd, rs1, rs2, imm]) => {
    const b = gnu(asm, false);
    if (b.length !== 4) throw new Error(`${asm}: expected 4 bytes, got ${b.length}`);
    return { asm, hex: hex(b), op, rd, rs1, rs2, imm };
  }),
  c16: C16.map(([c, e]) => {
    const cb = gnu(c, true);
    if (cb.length !== 2) throw new Error(`${c}: expected 2 bytes, got ${cb.length}`);
    const eb = gnu(e, false);
    if (eb.length !== 4) throw new Error(`${e}: expected 4 bytes`);
    return { asm: c, hex: hex(cb), expandedAsm: e, expandedHex: hex(eb) };
  }),
  hints: HINTS.map((asm) => {
    const b = gnu(asm, true);
    if (b.length !== 2) throw new Error(`${asm}: expected 2 bytes`);
    return { asm, hex: hex(b) };
  }),
  xw: XW.map(([x, e]) => {
    const xb = llvm(x);
    if (xb.length !== 2) throw new Error(`${x}: expected 2 bytes`);
    const eb = gnu(e, false);
    return { asm: x, hex: hex(xb), expandedAsm: e, expandedHex: hex(eb) };
  }),
};

writeFileSync(out, JSON.stringify(vectors, null, 1) + '\n');
rmSync(tmp, { recursive: true, force: true });
console.log(`wrote ${out}: ${vectors.i32.length} i32, ${vectors.c16.length} rvc, ${vectors.hints.length} hints, ${vectors.xw.length} xw`);
