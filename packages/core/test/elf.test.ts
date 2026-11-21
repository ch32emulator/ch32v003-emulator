import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { ElfError, findSymbol, parseElf } from '../src/loader/elf';

const here = path.dirname(fileURLToPath(import.meta.url));
const elfFile = (name: string) => new Uint8Array(readFileSync(path.resolve(here, '../../../firmware/prebuilt', name)));

describe('ELF loader (ZADANI.md §9)', () => {
  const blink = parseElf(elfFile('blink.elf'));

  it('reads entry, flags, segments by physical address and symbols', () => {
    expect(blink.entry).toBe(0);
    expect(blink.flags & 0x8).toBe(0x8); // RVE
    expect(blink.warnings).toEqual([]);
    expect(blink.segments.length).toBeGreaterThan(0);
    for (const s of blink.segments) expect(s.paddr).toBeLessThan(0x4000); // code and .data LMA live in flash
    const main = findSymbol(blink, 'main');
    expect(main?.type).toBe('func');
    expect(main!.addr).toBeGreaterThan(0);
    expect(findSymbol(blink, 'handle_reset')).toBeDefined();
    expect(findSymbol(blink, 'SystemInit')).toBeDefined();
    // the first word of flash is `j handle_reset` (ch32v003hw.h:51)
    const first = blink.segments.find((s) => s.paddr === 0)!;
    expect(first.data[0]! & 3).toBe(3);
  });

  it('reads Tag_RISCV_arch from .riscv.attributes', () => {
    expect(blink.arch).toMatch(/^rv32e/);
    expect(blink.arch).toMatch(/_c2p0/);
  });

  it('the calibration firmware loads, with its own vector table at address 0', () => {
    const cal = parseElf(elfFile('calibration.elf'));
    expect(findSymbol(cal, 'handle_reset')).toBeDefined();
    expect(findSymbol(cal, 'blk_alu_c32')).toBeDefined();
    expect(cal.segments.reduce((n, s) => n + s.data.length, 0)).toBeGreaterThan(10000);
  });

  it('rejects non-ELF, wrong class, endianness and machine', () => {
    expect(() => parseElf(new Uint8Array(100))).toThrow(ElfError);
    const e = elfFile('blink.elf').slice();
    const bad = (mut: (b: Uint8Array) => void, re: RegExp) => {
      const b = e.slice();
      mut(b);
      expect(() => parseElf(b)).toThrow(re);
    };
    bad((b) => (b[4] = 2), /32-bit/);
    bad((b) => (b[5] = 2), /little-endian/);
    bad((b) => (b[18] = 62), /EM_RISCV/);
  });

  it('warns when e_flags do not say RVE', () => {
    const b = elfFile('blink.elf').slice();
    b[36] = b[36]! & ~0x8;
    expect(parseElf(b).warnings.join(' ')).toMatch(/RVE/);
  });
});
