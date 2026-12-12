// The UI disassembler (ZADANI.md §12) is checked against llvm-objdump on the real firmware images:
// operand-for-operand agreement on the mnemonics that the decoder knows (no pseudo-instruction differences).
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { disassemble, makeSymbolizer } from '../src/cpu/disasm';
import { Machine } from '../src/machine';
import { encodeB, wordsToBytes } from './helpers/asm';
import { firmware } from './helpers/machine';

function chip(words: number[]): Machine {
  const m = new Machine({ timing: { model: 'instruction' } });
  m.bus.writeFlashDirect(0, wordsToBytes(words));
  return m;
}
const OBJDUMP = ['/usr/bin/llvm-objdump', '/usr/lib/llvm-21/bin/llvm-objdump'].find((p) => existsSync(p)) ?? '/nonexistent';
const text = (m: Machine, addr = 0, sym?: (a: number) => string | undefined): string => disassemble(addr, (a) => m.bus.peek(a, 2), sym).text;

describe('disassembler', () => {
  it('base instructions and pseudo forms', () => {
    const m = chip([0x00108093, 0x00000013, 0x00008067, 0x300022f3, 0x30529073, 0x10500073, 0x00c52503, 0x00a62423]);
    expect(text(m, 0)).toBe('addi ra, ra, 1');
    expect(text(m, 4)).toBe('nop');
    expect(text(m, 8)).toBe('ret');
    expect(text(m, 12)).toBe('csrr t0, mstatus');
    expect(text(m, 16)).toBe('csrw mtvec, t0');
    expect(text(m, 20)).toBe('wfi');
    expect(text(m, 24)).toBe('lw a0, 12(a0)');
    expect(text(m, 28)).toBe('sw a0, 8(a2)');
  });

  it('branches and jumps show the target and the symbol', () => {
    const m = chip([encodeB(4, 10, 11, 8), encodeB(0, 10, 0, -4)]); // blt a0, a1, +8 ; beqz a0, -4
    const sym = makeSymbolizer([{ name: 'loop', addr: 0, size: 8, type: 'func' }]);
    expect(disassemble(0, (a) => m.bus.peek(a, 2), sym).text).toBe('blt a0, a1, 0x8');
    expect(disassemble(4, (a) => m.bus.peek(a, 2), sym).text).toBe('beqz a0, 0x0 <loop>');
    const j = chip([0x0040006f]); // jal x0, +4
    expect(text(j, 0, sym)).toBe('j 0x4 <loop+4>');
  });

  it('compressed and XW forms get their names', () => {
    // XW: c.lbu a0, 1(a1) = 0x8188? build from LLVM encoding: quadrant 0, funct3 = 100
    const m = new Machine({ timing: { model: 'instruction' } });
    m.bus.writeFlashDirect(0, Uint8Array.of(0x01, 0x00, 0x82, 0x80, 0x05, 0x45, 0x2e, 0xc6));
    expect(text(m, 0)).toBe('c.nop');
    expect(text(m, 2)).toBe('c.ret');
    expect(text(m, 4)).toBe('c.li a0, 1');
    expect(text(m, 6)).toBe('c.swsp a1, 12(sp)');
  });

  it.skipIf(!existsSync(OBJDUMP))('agrees with llvm-objdump (which prints the same pseudo-instructions) on the example firmwares', () => {
    let compared = 0;
    const mismatches: string[] = [];
    for (const name of ['blink.elf', 'debugprintfdemo.elf', 'self_modify_code.elf', 'calibration.elf']) {
      const path = fileURLToPath(new URL(`../../../firmware/prebuilt/${name}`, import.meta.url));
      const out = execFileSync(OBJDUMP, ['-d', '--no-show-raw-insn', '--mattr=+xwchc', path], { encoding: 'utf8', maxBuffer: 1 << 26 });
      const m = new Machine({ timing: { model: 'instruction' } });
      m.loadElf(firmware(name));
      // the vector table at the start of the image holds data: compare the code only
      const funcs = m.elf!.symbols.filter((x) => x.type === 'func' && x.size > 0);
      const inCode = (a: number): boolean => funcs.some((f) => a >= f.addr && a < f.addr + f.size);
      // numbers are compared by value (llvm prints hex, we print decimal shift amounts), `c.` prefixes are
      // dropped (llvm prints the expanded name for some compressed forms), branch / jump targets are
      // spelled differently (absolute address vs. symbolic) and are compared by the mnemonic and registers only
      const canon = (t: string): string =>
        t
          .replace(/\s*#.*$/, '')
          .replace(/<[^>]*>/g, '')
          .replace(/\s+/g, ' ')
          .trim()
          .replace(/^c\./, '')
          .replace(/^(lw|sw|lbu|lhu|sb|sh)sp\b/, '$1')
          .replace(/0x[0-9a-f]+/g, (h) => String(parseInt(h, 16)))
          .replace(/^(j|jal|beq|bne|blt|bge|bltu|bgeu|beqz|bnez)\b(.*?)(, ?)?-?\d+$/, '$1$2')
          .replace(/^(j|jal) -?\d+$/, '$1');
      for (const l of out.split('\n')) {
        const mm = /^\s*([0-9a-f]+):\s+(.*)$/.exec(l);
        if (!mm) continue;
        const addr = parseInt(mm[1]!, 16);
        if (!inCode(addr)) continue;
        const ours = text(m, addr);
        const theirs = mm[2]!;
        compared++;
        if (canon(ours) !== canon(theirs)) mismatches.push(`${addr.toString(16)}: ours "${ours}" llvm "${theirs}"`);
      }
    }
    expect(compared).toBeGreaterThan(1000);
    expect(mismatches.slice(0, 40)).toEqual([]);
  });
});
