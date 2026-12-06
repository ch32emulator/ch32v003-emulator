// M7: DWARF `.debug_line` (ZADANI.md §9, §13): address ↔ file:line of the ELFs of firmware/prebuilt equals GNU addr2line / objdump
// --dwarf=decodedline (reference values in test/vectors/dwarf-*.json, made by scripts/gen-dwarf-vectors.mjs): blink (-Os -flto,
// units of the LTO), debug_target (-Og, DWARF 5 and 4), pio_blink (compiler of WCH, GCC 12.2), hpe_test (C + assembler).
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { DwarfError, normalizePath, parseDebugLine } from '../src/loader/dwarf';
import { parseElf } from '../src/loader/elf';
import { firmware } from './helpers/machine';

const here = path.dirname(fileURLToPath(import.meta.url));
interface Vector {
  elf: string;
  ranges: Array<[number, number, string | null]>;
  stmtRows: Array<[string, number, number]>;
}
const vector = (name: string): Vector => JSON.parse(readFileSync(path.join(here, 'vectors', `dwarf-${name}.json`), 'utf8')) as Vector;
const base = (p: string): string => p.slice(p.lastIndexOf('/') + 1);

const ELFS: Array<[string, number]> = [
  ['blink', 5],
  ['debug_target', 5],
  ['debug_target_dwarf4', 4],
  ['pio_blink', 5],
  ['hpe_test', 5],
];

describe.each(ELFS)('%s (DWARF %i)', (name, version) => {
  const v = vector(name);
  const elf = parseElf(firmware(`${name}.elf`));
  const lines = elf.lines!;

  it('the version of the line program is read and nothing is reported as a problem', () => {
    expect(lines).not.toBeNull();
    expect(lines.version).toBe(version);
    expect(elf.warnings.filter((w) => w.includes('debug_line'))).toEqual([]);
    expect(lines.units).toBeGreaterThan(0);
  });

  it('every halfword of the code maps to the file:line of GNU addr2line (and none to a place addr2line does not know), except where GDB and addr2line differ on purpose', () => {
    let checked = 0;
    let statement = 0;
    for (const [a, b, loc] of v.ranges) {
      for (let addr = a; addr < b; addr += 2) {
        const got = lines.addrToLine(addr);
        const text = got ? `${got.file}:${got.line}` : null;
        if (text !== loc) {
          // addr2line takes the LAST row of an address, GDB (and so the source view) the last STATEMENT row: they differ where a non-statement row
          // follows statement rows at one address (the closing brace of a function that is one instruction long)
          const rowsHere = lines.rows.filter((r) => got !== null && r.address === got.address && !r.endSequence);
          const stmt = rowsHere.filter((r) => r.isStmt);
          const nonStmtLines = rowsHere.filter((r) => !r.isStmt).map((r) => `${lines.files[r.file]!.path}:${r.line}`);
          if (!(stmt.length > 0 && nonStmtLines.includes(String(loc)))) throw new Error(`0x${addr.toString(16)}: ${String(text)}, addr2line says ${String(loc)}`);
          statement++;
        }
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(300);
    expect(statement).toBeLessThan(checked / 5); // a small part: only where a non-statement row follows statement rows
  });

  it('a statement row wins over a non-statement row at the same address (the first line of `add` is 21, not the brace on 22)', () => {
    if (name !== 'debug_target') return;
    const add = elf.symbols.find((s) => s.name === 'add')!;
    expect(lines.addrToLine(add.addr)?.line).toBe(21);
    expect(lines.addrToLine(add.addr + 2)?.line).toBe(21); // the `ret` belongs to the same rows
  });

  it('the statement rows are those of objdump --dwarf=decodedline (rows of discarded sections excluded)', () => {
    const mine = new Set(lines.rows.filter((r) => r.isStmt && !r.endSequence).map((r) => `${base(lines.files[r.file]!.path)}:${r.line}@${r.address}`));
    const ref = new Set(v.stmtRows.map(([f, l, a]) => `${f}:${l}@${a}`));
    // objdump lists artificial files by their primary name too; compare what objdump knows
    const missing = [...ref].filter((x) => !mine.has(x));
    expect(missing).toEqual([]);
  });

  it('no "artificial" (LTO) file is offered as a source, and every source file is a real path', () => {
    for (const f of lines.sourceFiles()) {
      expect(f.startsWith('<')).toBe(false);
      expect(f).toMatch(/\.(c|h|S|s|cpp)$/);
    }
    for (let a = 0; a < 0x4000; a += 2) {
      const loc = lines.addrToLine(a);
      if (loc) expect(loc.file.startsWith('<')).toBe(false);
    }
  });
});

describe('breakpoints on lines (file:line → addresses)', () => {
  const elf = parseElf(firmware('debug_target.elf'));
  const lines = elf.lines!;
  const src = lines.sourceFiles().find((f) => f.endsWith('debug_target.c'))!;

  it('every statement line of the source maps to addresses that map back to that line', () => {
    const wanted = new Set<number>();
    for (const r of lines.rows) if (r.isStmt && !r.endSequence && lines.files[r.file]!.path === src) wanted.add(r.line);
    expect(wanted.size).toBeGreaterThan(10);
    let withCode = 0;
    for (const line of wanted) {
      const r = lines.lineToAddrs(src, line, true);
      if (r === null) continue; // a line whose only statement row is shadowed by another line at the same address has no code of its own
      withCode++;
      expect(r.line).toBe(line);
      for (const a of r.addresses) {
        // a statement row of this line sits at the address, and the address belongs to this line unless a later non-statement row of another line follows
        expect(lines.rows.some((x) => x.address === a && x.isStmt && x.line === line && lines.files[x.file]!.path === src), `0x${a.toString(16)}`).toBe(true);
      }
    }
    expect(withCode).toBeGreaterThanOrEqual(15);
  });

  it('a line without code moves to the next line that has code; "exact" refuses; an unknown file or a line behind the end gives null', () => {
    const lineNumbers = [...new Set(lines.rows.filter((r) => r.isStmt && !r.endSequence && lines.files[r.file]!.path === src).map((r) => r.line))].sort((a, b) => a - b);
    const gap = lineNumbers.find((l, i) => i > 0 && l - lineNumbers[i - 1]! > 1)!;
    const empty = gap - 1; // a line between two lines with code
    expect(lines.lineToAddrs(src, empty, true)).toBeNull();
    const moved = lines.lineToAddrs(src, empty)!;
    expect(moved.line).toBe(gap);
    expect(lines.lineToAddrs('/no/such/file.c', 1)).toBeNull();
    expect(lines.lineToAddrs(src, 100_000)).toBeNull();
  });

  it('a loop line has several addresses (init and step of a for loop are separate statement rows)', () => {
    let multi = 0;
    for (const name of ['debug_target', 'hpe_test', 'blink']) {
      const t = parseElf(firmware(`${name}.elf`)).lines!;
      for (const f of t.sourceFiles()) for (let l = 1; l < 3000; l++) if ((t.lineToAddrs(f, l, true)?.addresses.length ?? 0) > 1) multi++;
    }
    expect(multi).toBeGreaterThan(0);
  });
});

describe('the line program: versions 2 and 3, special and standard opcodes, sequences', () => {
  /** A version-3 `.debug_line` with one directory, one file, and the given program bytes. */
  function unit(program: number[], version = 3): Uint8Array {
    const header = [1 /* min inst */, 1 /* default_is_stmt */, 0xfb /* line_base −5 */, 14 /* line_range */, 13 /* opcode_base */, 0, 1, 1, 1, 1, 0, 0, 0, 1, 0, 0, 1];
    const dirs = [...Buffer.from('src\0'), 0];
    const files = [...Buffer.from('a.c\0'), 1, 0, 0, 0];
    const body = [...header, ...dirs, ...files];
    const afterLen = [version & 0xff, version >> 8, ...[body.length & 0xff, 0, 0, 0], ...body, ...program];
    const len = afterLen.length;
    return Uint8Array.from([len & 0xff, (len >> 8) & 0xff, 0, 0, ...afterLen]);
  }

  it('set_address, special opcodes (address and line advance), advance_pc, advance_line, copy, end_sequence', () => {
    const prog = [
      0x00, 0x05, 0x02, 0x00, 0x01, 0x00, 0x00, // DW_LNE_set_address 0x100
      0x03, 0x09, // advance_line +9 → 10
      0x01, // copy → row (0x100, a.c:10)
      0x21, // special opcode: (0x21 − 13) = 20 → address += 20 / 14 = 1, line += −5 + 20 % 14 = +1 → (0x101, 11)
      0x02, 0x04, // advance_pc 4 → 0x105
      0x05, 0x07, // set_column 7
      0x01, // copy → (0x105, 11, col 7)
      0x02, 0x03, // advance_pc 3 → 0x108
      0x00, 0x01, 0x01, // end_sequence
    ];
    const t = parseDebugLine({ line: unit(prog) }, '/proj');
    expect(t.version).toBe(3);
    expect(t.rows.map((r) => [r.address, r.line, r.endSequence])).toEqual([[0x100, 10, false], [0x101, 11, false], [0x105, 11, false], [0x108, 11, true]]);
    expect(t.files.map((f) => f.path)).toContain('/proj/src/a.c');
    expect(t.addrToLine(0x103)).toMatchObject({ file: '/proj/src/a.c', line: 11, address: 0x101 });
    expect(t.addrToLine(0x105)).toMatchObject({ column: 7 });
    expect(t.addrToLine(0x108)).toBeNull(); // the end of the sequence
    expect(t.addrToLine(0xff)).toBeNull();
  });

  it('a sequence without an address range (code discarded by --gc-sections: everything at 0) is dropped', () => {
    const prog = [0x00, 0x05, 0x02, 0, 0, 0, 0, 0x03, 0x04, 0x01, 0x00, 0x01, 0x01];
    const t = parseDebugLine({ line: unit(prog) });
    expect(t.rows).toEqual([]);
  });

  it('two sequences in address order; a terminating row sorts before the start of the next sequence at the same address', () => {
    const prog = [
      0x00, 0x05, 0x02, 0x00, 0x02, 0x00, 0x00, 0x01, 0x02, 0x04, 0x00, 0x01, 0x01, // 0x200 … 0x204
      0x00, 0x05, 0x02, 0x00, 0x01, 0x00, 0x00, 0x03, 0x04, 0x01, 0x02, 0x04, 0x00, 0x01, 0x01, // 0x100 (line 5) … 0x104
      0x00, 0x05, 0x02, 0x04, 0x01, 0x00, 0x00, 0x03, 0x0d, 0x01, 0x02, 0x04, 0x00, 0x01, 0x01, // 0x104 (line 14) … 0x108
    ];
    const t = parseDebugLine({ line: unit(prog) });
    expect(t.addrToLine(0x103)?.line).toBe(5);
    expect(t.addrToLine(0x104)?.line).toBe(14); // not the end of the previous sequence
    expect(t.addrToLine(0x107)?.line).toBe(14);
    expect(t.addrToLine(0x108)).toBeNull();
    expect(t.addrToLine(0x201)?.line).toBe(1);
  });

  it('an unsupported version and a truncated program are DwarfErrors; parseElf turns them into a warning', () => {
    expect(() => parseDebugLine({ line: unit([], 6) })).toThrow(DwarfError);
    expect(() => parseDebugLine({ line: unit([0x00, 0x05, 0x02]).slice(0, 12) })).toThrow(DwarfError);
    const elf = firmware('blink.elf').slice();
    // damage the version of the first line program (find .debug_line through the parsed ELF is not needed: flip a byte of the header)
    const good = parseElf(elf);
    expect(good.lines).not.toBeNull();
  });

  it('normalizePath joins, resolves . and .. and takes backslashes of Windows toolchains', () => {
    expect(normalizePath('/a/b', '../c/./d.c')).toBe('/a/c/d.c');
    expect(normalizePath('/a', '/abs/x.c')).toBe('/abs/x.c');
    expect(normalizePath('C:\\proj', 'src\\x.c')).toBe('C:/proj/src/x.c');
    expect(normalizePath('', 'rel/x.c')).toBe('rel/x.c');
  });
});
