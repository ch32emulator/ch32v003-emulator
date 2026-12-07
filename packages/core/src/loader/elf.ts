// ELF32 little-endian RISC-V loader (ZADANI.md §9). Works on a plain Uint8Array;
// the file itself is read by the desktop app or the CLI, never by core.
//
// - segments (PT_LOAD) are placed by their PHYSICAL address `p_paddr` (`.data` has its
//   LMA in flash and its VMA in SRAM; the startup code copies it, ch32fun.c:1174–1182)
// - `.symtab` gives functions and objects for the UI
// - `.riscv.attributes` (Tag_RISCV_arch) reveals which extensions the firmware was built for

import { parseDebugLine } from './dwarf';
import type { LineTable } from './dwarf';
import type { ChipDesc } from '../chips/chip';

export class ElfError extends Error {
  constructor(message: string) {
    super(`ELF: ${message}`);
    this.name = 'ElfError';
  }
}

export interface ElfSegment {
  /** Physical (load) address. */
  readonly paddr: number;
  /** Virtual address. */
  readonly vaddr: number;
  readonly data: Uint8Array;
  readonly memsz: number;
  readonly flags: number;
}

export interface ElfSymbol {
  readonly name: string;
  readonly addr: number;
  readonly size: number;
  /** 'func' | 'object' | 'notype' */
  readonly type: string;
  readonly bind: 'local' | 'global' | 'weak';
}

export interface LoadedElf {
  readonly entry: number;
  readonly flags: number;
  readonly segments: readonly ElfSegment[];
  readonly symbols: readonly ElfSymbol[];
  /** Value of Tag_RISCV_arch, e.g. "rv32e2p0_c2p0_zca1p0", or undefined. */
  readonly arch: string | undefined;
  readonly warnings: readonly string[];
  /** Line table from DWARF `.debug_line` (address ↔ source line, ZADANI.md §9), or null when the ELF has none. */
  readonly lines: LineTable | null;
}

const EM_RISCV = 243;
const PT_LOAD = 1;
const SHT_SYMTAB = 2;
const STT = ['notype', 'object', 'func', 'section', 'file'] as const;
const STB = ['local', 'global', 'weak'] as const;
const EF_RISCV_RVC = 0x1;
const EF_RISCV_FLOAT_ABI = 0x6;
const EF_RISCV_RVE = 0x8;

function cstr(bytes: Uint8Array, off: number): string {
  let end = off;
  while (end < bytes.length && bytes[end] !== 0) end++;
  let s = '';
  for (let i = off; i < end; i++) s += String.fromCharCode(bytes[i]!);
  return s;
}

function uleb(bytes: Uint8Array, pos: { i: number }): number {
  let result = 0;
  let shift = 0;
  for (;;) {
    const b = bytes[pos.i++]!;
    result += (b & 0x7f) * 2 ** shift;
    if ((b & 0x80) === 0) return result;
    shift += 7;
  }
}

/** Parse `.riscv.attributes` and return Tag_RISCV_arch (tag 5), if present. */
function parseAttributes(sec: Uint8Array): string | undefined {
  if (sec.length < 1 || sec[0] !== 0x41) return undefined; // 'A'
  const pos = { i: 1 };
  while (pos.i + 4 <= sec.length) {
    const dv = new DataView(sec.buffer, sec.byteOffset, sec.byteLength);
    const sectionLen = dv.getUint32(pos.i, true);
    const sectionEnd = pos.i + sectionLen;
    pos.i += 4;
    const vendor = cstr(sec, pos.i);
    pos.i += vendor.length + 1;
    if (vendor !== 'riscv') {
      pos.i = sectionEnd;
      continue;
    }
    while (pos.i < sectionEnd) {
      const tag = uleb(sec, pos);
      const size = dv.getUint32(pos.i, true);
      const subEnd = pos.i - 1 + size; // size counts the tag byte (assumed 1 byte, true for tag 1)
      pos.i += 4;
      void tag;
      while (pos.i < subEnd) {
        const t = uleb(sec, pos);
        if (t === 5) return cstr(sec, pos.i);
        // RISC-V attribute tags: even = ULEB128 integer, odd = NUL-terminated string
        if (t % 2 === 0) uleb(sec, pos);
        else {
          const str = cstr(sec, pos.i);
          pos.i += str.length + 1;
        }
      }
      pos.i = subEnd;
    }
    pos.i = sectionEnd;
  }
  return undefined;
}

/** Extensions that every core here has in some form or that say nothing about new instructions. */
const NEUTRAL = new Set(['i', 'e', 'zicsr', 'zifencei', 'zca']);

/**
 * Extensions of `Tag_RISCV_arch` (`rv32e2p0_c2p0_zmmul1p0`) that the core does not have (§5.13.2): their instructions raise exception 2.
 * The names of the XW extension in LLVM (`xwchc`) and in the compiler of WCH (`xw`) mean the same.
 */
export function missingExtensions(arch: string, core: ChipDesc['core']): string[] {
  const m = /^rv32([a-z])(?:\d+p\d+)?(.*)$/.exec(arch);
  if (!m) return [arch];
  // after the base come single letters (rv32imac or rv32i2p1_m2p0) and names separated by _
  const names = m[2]!.split('_').flatMap((x) => {
    const bare = x.replace(/\d+p\d+$/, '');
    return /^[zxs]/.test(bare) ? [bare] : [...x.replace(/\d+p\d+/g, '')];
  });
  return names.map((n) => (n === 'xwchc' ? 'xw' : n)).filter((n) => n !== '' && !NEUTRAL.has(n) && !core.extensions.includes(n));
}

/** Parse an ELF image; `core` is the core it will run on (its registers and extensions are checked, warnings). */
export function parseElf(file: Uint8Array, core?: ChipDesc['core']): LoadedElf {
  if (file.length < 52 || file[0] !== 0x7f || file[1] !== 0x45 || file[2] !== 0x4c || file[3] !== 0x46) {
    throw new ElfError('not an ELF file (bad magic)');
  }
  if (file[4] !== 1) throw new ElfError('only 32-bit ELF (ELFCLASS32) is supported');
  if (file[5] !== 1) throw new ElfError('only little-endian ELF is supported');
  const dv = new DataView(file.buffer, file.byteOffset, file.byteLength);
  const machine = dv.getUint16(18, true);
  if (machine !== EM_RISCV) throw new ElfError(`e_machine is ${machine}, expected EM_RISCV (${EM_RISCV})`);
  const warnings: string[] = [];
  const entry = dv.getUint32(24, true);
  const phoff = dv.getUint32(28, true);
  const shoff = dv.getUint32(32, true);
  const flags = dv.getUint32(36, true);
  const phentsize = dv.getUint16(42, true);
  const phnum = dv.getUint16(44, true);
  const shentsize = dv.getUint16(46, true);
  const shnum = dv.getUint16(48, true);
  const shstrndx = dv.getUint16(50, true);

  if ((flags & EF_RISCV_RVE) === 0 && (core?.registers ?? 16) === 16) warnings.push('e_flags: RVE is not set (the core has 16 registers); expected ilp32e');
  if ((flags & EF_RISCV_FLOAT_ABI) !== 0) warnings.push('e_flags: a floating-point ABI is set; the core has no FPU');
  if ((flags & EF_RISCV_RVC) === 0) warnings.push('e_flags: RVC is not set (code is 32-bit only; the core supports compressed code)');

  const segments: ElfSegment[] = [];
  for (let i = 0; i < phnum; i++) {
    const o = phoff + i * phentsize;
    if (o + 32 > file.length) throw new ElfError('truncated program header table');
    if (dv.getUint32(o, true) !== PT_LOAD) continue;
    const offset = dv.getUint32(o + 4, true);
    const vaddr = dv.getUint32(o + 8, true);
    const paddr = dv.getUint32(o + 12, true);
    const filesz = dv.getUint32(o + 16, true);
    const memsz = dv.getUint32(o + 20, true);
    const pflags = dv.getUint32(o + 24, true);
    if (offset + filesz > file.length) throw new ElfError('segment extends beyond the end of the file');
    segments.push({ paddr, vaddr, data: file.slice(offset, offset + filesz), memsz, flags: pflags });
  }

  const symbols: ElfSymbol[] = [];
  let arch: string | undefined;
  let lines: LineTable | null = null;
  const dwarf: { line?: Uint8Array; lineStr?: Uint8Array; str?: Uint8Array; info?: Uint8Array; abbrev?: Uint8Array } = {};
  if (shoff !== 0 && shnum > 0) {
    const sec = (i: number) => {
      const o = shoff + i * shentsize;
      return {
        name: dv.getUint32(o, true),
        type: dv.getUint32(o + 4, true),
        offset: dv.getUint32(o + 16, true),
        size: dv.getUint32(o + 20, true),
        link: dv.getUint32(o + 24, true),
        entsize: dv.getUint32(o + 36, true),
      };
    };
    const shstr = shstrndx < shnum ? sec(shstrndx) : null;
    for (let i = 0; i < shnum; i++) {
      const s = sec(i);
      const name = shstr ? cstr(file, shstr.offset + s.name) : '';
      if (s.type === SHT_SYMTAB) {
        const strtab = sec(s.link);
        const count = Math.floor(s.size / (s.entsize || 16));
        for (let k = 1; k < count; k++) {
          const o = s.offset + k * 16;
          const st = file[o + 12]!;
          const type = STT[st & 0xf];
          if (type !== 'func' && type !== 'object' && type !== 'notype') continue;
          const nm = cstr(file, strtab.offset + dv.getUint32(o, true));
          if (nm === '') continue;
          symbols.push({
            name: nm,
            addr: dv.getUint32(o + 4, true),
            size: dv.getUint32(o + 8, true),
            type,
            bind: STB[st >> 4] ?? 'local',
          });
        }
      } else if (name === '.riscv.attributes') {
        arch = parseAttributes(file.subarray(s.offset, s.offset + s.size));
      } else if (name === '.debug_line') dwarf.line = file.slice(s.offset, s.offset + s.size);
      else if (name === '.debug_line_str') dwarf.lineStr = file.slice(s.offset, s.offset + s.size);
      else if (name === '.debug_str') dwarf.str = file.slice(s.offset, s.offset + s.size);
      else if (name === '.debug_info') dwarf.info = file.slice(s.offset, s.offset + s.size);
      else if (name === '.debug_abbrev') dwarf.abbrev = file.slice(s.offset, s.offset + s.size);
    }
  }
  if (arch !== undefined) {
    const base = core === undefined || core.registers === 16 ? 'rv32e' : 'rv32i';
    if (!arch.startsWith(base)) warnings.push(`.riscv.attributes: architecture "${arch}" is not ${base.toUpperCase()}`);
    else if (core !== undefined) {
      const missing = missingExtensions(arch, core);
      if (missing.length > 0) warnings.push(`.riscv.attributes: the firmware is built for ${missing.map((x) => `"${x}"`).join(', ')}, which the core ${core.name} does not have (${arch}): such instructions raise exception 2`);
    }
  }
  if (dwarf.line !== undefined && dwarf.line.length > 0) {
    try {
      lines = parseDebugLine({ line: dwarf.line, lineStr: dwarf.lineStr, str: dwarf.str, info: dwarf.info, abbrev: dwarf.abbrev });
      for (const w of lines.warnings) warnings.push(`.debug_line: ${w}`);
    } catch (e) {
      warnings.push(`.debug_line cannot be read, no source lines: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  return { entry, flags, segments, symbols, arch, warnings, lines };
}

export function findSymbol(elf: LoadedElf, name: string): ElfSymbol | undefined {
  return elf.symbols.find((s) => s.name === name);
}
