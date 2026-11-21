// Verifies the measured sequences of firmware/prebuilt/calibration.elf by disassembly
// (faze/F1 M1): every block has 64 identical units of the intended instruction and
// size, starts on the intended alignment, and the compiler did not touch anything.
//   node scripts/check-calibration-disasm.mjs [path/to/calibration.elf]
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const elf = process.argv[2] ?? path.join(root, 'firmware/prebuilt/calibration.elf');
const objdump = process.env.OBJDUMP ?? 'riscv64-unknown-elf-objdump';

// block symbol → [expected mnemonic text of one unit (objdump, no aliases), unit bytes, first-unit offset in block]
const BLOCKS = {
  blk_alu_c16: ['c.addi a0,1', 2, 0],
  blk_alu_c32: ['addi a0,a0,1', 4, 0],
  blk_alu_c32m: ['addi a0,a0,1', 4, 2],
  blk_shift_c32: ['slli a0,a0,0x1', 4, 0],
  blk_upper_c32: ['lui a0,0x1', 4, 0],
  blk_csr_c32: ['csrrs a0,marchid,zero', 4, 0],
  blk_fence_c32: ['fence', 4, 0],
  blk_br_nt_c32: ['bne zero,zero,', 4, 0],
  blk_br_t_c32: ['beq zero,zero,', 4, 0],
  blk_br_t_c16: ['c.beqz a2,', 2, 0],
  blk_jal_c32: ['jal zero,', 4, 0],
  blk_jal_c16: ['c.j ', 2, 0],
  blk_ld_sram_w8: ['lbu a0,0(a3)', 4, 0],
  blk_ld_sram_w16: ['lhu a0,0(a3)', 4, 0],
  blk_ld_sram_w32: ['lw a0,0(a3)', 4, 0],
  blk_ld_sram_w32c: ['c.lw a0,0(a3)', 2, 0],
  blk_st_sram_w8: ['sb a0,0(a3)', 4, 0],
  blk_st_sram_w16: ['sh a0,0(a3)', 4, 0],
  blk_st_sram_w32: ['sw a0,0(a3)', 4, 0],
  blk_st_sram_w32c: ['c.sw a0,0(a3)', 2, 0],
  blk_ld_flash_w8: ['lbu a0,0(a4)', 4, 0],
  blk_ld_flash_w16: ['lhu a0,0(a4)', 4, 0],
  blk_ld_flash_w32: ['lw a0,0(a4)', 4, 0],
  blk_ld_flash_w32c: ['c.lw a0,0(a4)', 2, 0],
  blk_ld_gpio_w32: ['lw a0,8(a5)', 4, 0],
  blk_st_gpio_w32: ['sw a0,16(a5)', 4, 0],
  blk_st_gpio_w32c: ['c.sw a0,16(a5)', 2, 0],
  blk_st_gpio_w8: ['sb a0,16(a5)', 4, 0],
  blk_ld_systick_w32: ['lw a0,8(t0)', 4, 0],
  blk_ld_systick_w16: ['lhu a0,8(t0)', 4, 0],
  blk_ld_systick_w8: ['lbu a0,8(t0)', 4, 0],
  blk_st_systick_w32: ['sw zero,4(t0)', 4, 0],
};
const UNITS = 64;

const sh = (cmd, args) => execFileSync(cmd, args, { encoding: 'utf8', maxBuffer: 1 << 26 });
const syms = new Map();
for (const line of sh('riscv64-unknown-elf-nm', ['-n', elf]).split('\n')) {
  const m = /^([0-9a-f]+) \w (\S+)$/.exec(line);
  if (m) syms.set(m[2], parseInt(m[1], 16));
}
const dis = sh(objdump, ['-d', '-M', 'no-aliases,numeric', '--no-show-raw-insn', elf]);
// objdump: "  10d4:\tc.addi\ta0,1" (numeric register names off: use abi names)
const insns = new Map();
for (const line of sh(objdump, ['-d', '-M', 'no-aliases', elf]).split('\n')) {
  const m = /^\s*([0-9a-f]+):\t([0-9a-f ]+)\t(.*)$/.exec(line);
  if (m) insns.set(parseInt(m[1], 16), { size: m[2].replace(/ /g, '').length / 2, text: m[3].trim().replace(/\s+/g, ' ').replace(/\t/g, ' ') });
}
void dis;

let failures = 0;
const fail = (msg) => {
  failures++;
  console.error('FAIL', msg);
};
const norm = (t) => t.replace(/\s*#.*$/, '').replace(/ /g, '').replace(/^(\S+?)(?=[a-z0-9])/, '$1');

for (const [name, [unitText, unitBytes, first]] of Object.entries(BLOCKS)) {
  const base = syms.get(name);
  if (base === undefined) {
    fail(`${name}: symbol missing`);
    continue;
  }
  if (base % 4 !== 0) fail(`${name}: block start 0x${base.toString(16)} is not 4-byte aligned`);
  let addr = base + first;
  if (first) {
    const pad = insns.get(base);
    if (!pad || pad.size !== 2) fail(`${name}: expected a 2-byte padding instruction at the block start`);
  }
  for (let i = 0; i < UNITS; i++) {
    const ins = insns.get(addr);
    if (!ins) {
      fail(`${name}: no instruction at unit ${i} (0x${addr.toString(16)})`);
      break;
    }
    if (ins.size !== unitBytes) fail(`${name}: unit ${i} is ${ins.size} bytes, expected ${unitBytes}`);
    if (!ins.text.replace(/ /g, '').startsWith(unitText.replace(/ /g, ''))) {
      fail(`${name}: unit ${i} is "${ins.text}", expected "${unitText}…"`);
      break;
    }
    addr += unitBytes;
  }
  const ret = insns.get(addr);
  if (!ret || !/^(c\.jr ra|jalr zero,0\(ra\)|c\.jr\s+ra)/.test(ret.text.replace(/\s+/g, ' ').replace('jalr\tzero', 'jalr zero'))) {
    fail(`${name}: block does not end with ret (got "${ret?.text}")`);
  }
  // entry points for N = 1, 8, 64 keep the intended alignment
  for (const n of [1, 8, 64]) {
    const entry = base + first + (UNITS - n) * unitBytes;
    const want = unitBytes === 4 ? (first === 2 ? 2 : 0) : null;
    if (want !== null && entry % 4 !== want) fail(`${name}: N=${n} entry 0x${entry.toString(16)} alignment ${entry % 4}, expected ${want}`);
  }
}
// jalr pair: auipc + jalr x 64
{
  const base = syms.get('blk_jalr_pair');
  for (let i = 0; i < UNITS; i++) {
    const a = insns.get(base + i * 8);
    const j = insns.get(base + i * 8 + 4);
    if (!a || !/^auipc a0,0x0/.test(a.text.replace(/\s+/g, ' ')) || !j || !/^jalr zero,8\(a0\)/.test(j.text.replace(/\s+/g, ' '))) {
      fail(`blk_jalr_pair: unit ${i} wrong (${a?.text} / ${j?.text})`);
      break;
    }
  }
}
if (insns.get(syms.get('blk_empty'))?.text.replace(/\s+/g, ' ') !== 'c.jr ra') fail('blk_empty is not a bare ret');
// capture area must not overlap RAM used by the program
const ebss = syms.get('_ebss');
if (ebss > 0x20000780 - 0x200) fail(`.bss ends at 0x${ebss.toString(16)}, too close to the stack/capture area`);
if (failures) {
  console.error(`${failures} problem(s)`);
  process.exit(1);
}
console.log(`calibration.elf: ${Object.keys(BLOCKS).length + 1} blocks verified (64 units each, alignment, ret), .bss ends at 0x${ebss.toString(16)}`);
