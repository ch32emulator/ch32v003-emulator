// DWARF `.debug_line` (ZADANI.md §9, M7): the mapping address ↔ source file and line for the source view and for
// breakpoints on lines. Works on plain byte arrays (core has no file system).
//
// Versions 2–5 of the line number program are supported (GCC 14 of ch32fun and the compiler of PlatformIO/WCH both emit
// version 5, verified on the ELFs in firmware/prebuilt; versions 2–4 are covered by a test with `-gdwarf-4`). 32-bit DWARF only.
// Variables and types (`.debug_info`) are not parsed: GDB / VS Code show them.
//
// LTO (`-flto`, ch32fun.mk:61): the units of the final compilation have `<artificial>` as their primary file and a comp_dir of the
// build directory; the real source files are other entries of the file table. A file whose name begins with `<` is
// "artificial" and carries no source. Sequences whose code was discarded by `--gc-sections` collapse to address 0 (the linker
// resolves the relocations of a discarded section to 0): a sequence without any address range is dropped.

export class DwarfError extends Error {
  constructor(message: string) {
    super(`DWARF: ${message}`);
    this.name = 'DwarfError';
  }
}

/** The sections needed for the line table (`.debug_line` and the string sections the version-5 header refers to). */
export interface DebugLineSections {
  readonly line: Uint8Array;
  readonly lineStr?: Uint8Array | undefined;
  readonly str?: Uint8Array | undefined;
  /** `.debug_info` and `.debug_abbrev`: only the compilation directory of every unit is read from them (versions 2–4 keep it nowhere else). */
  readonly info?: Uint8Array | undefined;
  readonly abbrev?: Uint8Array | undefined;
}

export interface LineFile {
  /** Normalized path (directory + name; relative paths are joined with the compilation directory when it is known). */
  readonly path: string;
  /** Name as written in the table. */
  readonly name: string;
  /** `<artificial>`, `<built-in>`: there is no source. */
  readonly artificial: boolean;
}

export interface LineRow {
  readonly address: number;
  /** Index into `LineTable.files`. */
  readonly file: number;
  readonly line: number;
  readonly column: number;
  readonly isStmt: boolean;
  /** The row only terminates a sequence: `address` is the first byte after its code. */
  readonly endSequence: boolean;
}

export interface SourceLocation {
  readonly file: string;
  readonly line: number;
  readonly column: number;
  /** Address of the row that holds the location (the start of the line's code run). */
  readonly address: number;
}

const DW_LNS_copy = 1, DW_LNS_advance_pc = 2, DW_LNS_advance_line = 3, DW_LNS_set_file = 4, DW_LNS_set_column = 5, DW_LNS_negate_stmt = 6;
const DW_LNS_set_basic_block = 7, DW_LNS_const_add_pc = 8, DW_LNS_fixed_advance_pc = 9, DW_LNS_set_prologue_end = 10;
const DW_LNS_set_epilogue_begin = 11, DW_LNS_set_isa = 12;
const DW_LNE_end_sequence = 1, DW_LNE_set_address = 2, DW_LNE_define_file = 3, DW_LNE_set_discriminator = 4;
const DW_LNCT_path = 1, DW_LNCT_directory_index = 2;
const DW_FORM_block = 0x09, DW_FORM_data1 = 0x0b, DW_FORM_data2 = 0x05, DW_FORM_data4 = 0x06, DW_FORM_data8 = 0x07, DW_FORM_data16 = 0x1e;
const DW_FORM_string = 0x08, DW_FORM_strp = 0x0e, DW_FORM_line_strp = 0x1f, DW_FORM_udata = 0x0f;

class Reader {
  i: number;
  constructor(
    readonly b: Uint8Array,
    start = 0,
  ) {
    this.i = start;
  }
  u8(): number {
    if (this.i >= this.b.length) throw new DwarfError('unexpected end of .debug_line');
    return this.b[this.i++]!;
  }
  u16(): number {
    const v = this.u8();
    return v | (this.u8() << 8);
  }
  u32(): number {
    const v = this.u16();
    return (v | (this.u16() << 16)) >>> 0;
  }
  uleb(): number {
    let result = 0;
    let shift = 0;
    for (;;) {
      const x = this.u8();
      result += (x & 0x7f) * 2 ** shift;
      if ((x & 0x80) === 0) return result;
      shift += 7;
    }
  }
  sleb(): number {
    let result = 0;
    let shift = 0;
    for (;;) {
      const x = this.u8();
      result += (x & 0x7f) * 2 ** shift;
      shift += 7;
      if ((x & 0x80) === 0) {
        return (x & 0x40) !== 0 ? result - 2 ** shift : result;
      }
    }
  }
  cstr(): string {
    let s = '';
    for (;;) {
      const c = this.u8();
      if (c === 0) return s;
      s += String.fromCharCode(c);
    }
  }
}

function cstrAt(b: Uint8Array | undefined, off: number, what: string): string {
  if (b === undefined) throw new DwarfError(`${what} refers to a string section that is missing`);
  let s = '';
  for (let i = off; ; i++) {
    if (i >= b.length) throw new DwarfError(`${what}: string offset out of range`);
    const c = b[i]!;
    if (c === 0) break;
    s += String.fromCharCode(c);
  }
  // paths are UTF-8; ASCII is the usual case
  try {
    return decodeURIComponent(escape(s));
  } catch {
    return s;
  }
}

/** Join and normalize path pieces with `/` (backslashes of Windows toolchains become `/`). */
export function normalizePath(...parts: string[]): string {
  const joined = parts
    .filter((p) => p !== '')
    .map((p) => p.replace(/\\/g, '/'))
    .reduce((acc, p) => (p.startsWith('/') || /^[A-Za-z]:\//.test(p) ? p : acc === '' ? p : `${acc}/${p}`), '');
  const absolute = joined.startsWith('/');
  const drive = /^[A-Za-z]:/.exec(joined)?.[0] ?? '';
  const rest = (drive ? joined.slice(2) : joined).split('/');
  const out: string[] = [];
  for (const seg of rest) {
    if (seg === '' || seg === '.') continue;
    if (seg === '..' && out.length > 0 && out[out.length - 1] !== '..') out.pop();
    else out.push(seg);
  }
  return drive + (absolute || drive ? '/' : '') + out.join('/');
}

function readForm(r: Reader, form: number, secs: DebugLineSections): string | number {
  switch (form) {
    case DW_FORM_string: return r.cstr();
    case DW_FORM_line_strp: return cstrAt(secs.lineStr, r.u32(), 'DW_FORM_line_strp');
    case DW_FORM_strp: return cstrAt(secs.str, r.u32(), 'DW_FORM_strp');
    case DW_FORM_udata: return r.uleb();
    case DW_FORM_data1: return r.u8();
    case DW_FORM_data2: return r.u16();
    case DW_FORM_data4: return r.u32();
    case DW_FORM_data8: {
      r.u32();
      return r.u32();
    }
    case DW_FORM_data16: r.i += 16; return 0;
    case DW_FORM_block: r.i += r.uleb(); return 0;
    default: throw new DwarfError(`unsupported form 0x${form.toString(16)} in the line table header`);
  }
}

const DW_TAG_compile_unit = 0x11, DW_TAG_partial_unit = 0x3c;
const DW_AT_stmt_list = 0x10, DW_AT_comp_dir = 0x1b;

/**
 * The compilation directory of every unit that has a line program: map from the offset of its program in `.debug_line` to
 * `DW_AT_comp_dir` (read from the first DIE of each unit of `.debug_info`).
 */
export function readCompDirs(secs: DebugLineSections): Map<number, string> {
  const out = new Map<number, string>();
  const { info, abbrev } = secs;
  if (info === undefined || abbrev === undefined) return out;
  try {
    let pos = 0;
    while (pos + 11 <= info.length) {
      const r = new Reader(info, pos);
      const len = r.u32();
      if (len === 0xffffffff) break; // 64-bit DWARF: not supported
      const end = pos + 4 + len;
      const version = r.u16();
      let abbrevOff: number;
      if (version >= 5) {
        const unitType = r.u8();
        r.u8(); // address size
        abbrevOff = r.u32();
        if (unitType !== 1 && unitType !== 3) {
          pos = end;
          continue; // not a compile / partial unit
        }
      } else {
        abbrevOff = r.u32();
        r.u8();
      }
      // find the abbreviation of the first DIE
      const code = r.uleb();
      const ar = new Reader(abbrev, abbrevOff);
      let attrs: Array<[number, number, number]> | null = null;
      let tag = 0;
      for (;;) {
        const c = ar.uleb();
        if (c === 0) break;
        const t = ar.uleb();
        ar.u8(); // children
        const list: Array<[number, number, number]> = [];
        for (;;) {
          const name = ar.uleb();
          const form = ar.uleb();
          let implicit = 0;
          if (form === 0x21) implicit = ar.sleb(); // DW_FORM_implicit_const
          if (name === 0 && form === 0) break;
          list.push([name, form, implicit]);
        }
        if (c === code) {
          attrs = list;
          tag = t;
          break;
        }
      }
      if (attrs !== null && (tag === DW_TAG_compile_unit || tag === DW_TAG_partial_unit)) {
        let dir: string | undefined;
        let stmt: number | undefined;
        for (const [name, form, implicit] of attrs) {
          let value: string | number = 0;
          switch (form) {
            case 0x01: r.i += 4; break; // addr
            case 0x0b: case 0x0c: value = r.u8(); break;
            case 0x05: value = r.u16(); break;
            case 0x06: value = r.u32(); break;
            case 0x07: r.i += 8; break;
            case 0x0d: value = r.sleb(); break;
            case 0x0f: value = r.uleb(); break;
            case 0x08: value = r.cstr(); break;
            case 0x0e: value = cstrAt(secs.str, r.u32(), 'DW_FORM_strp'); break;
            case 0x1f: value = cstrAt(secs.lineStr, r.u32(), 'DW_FORM_line_strp'); break;
            case 0x17: value = r.u32(); break; // sec_offset
            case 0x18: case 0x09: r.i += r.uleb(); break; // exprloc, block
            case 0x0a: r.i += r.u8(); break;
            case 0x03: r.i += r.u16(); break;
            case 0x04: r.i += r.u32(); break;
            case 0x19: break; // flag_present
            case 0x11: r.i += 1; break; // ref1
            case 0x12: r.i += 2; break;
            case 0x13: r.i += 4; break;
            case 0x14: r.i += 8; break;
            case 0x15: r.uleb(); break;
            case 0x1e: r.i += 16; break;
            case 0x21: value = implicit; break;
            case 0x20: r.i += 8; break; // ref_sig8
            case 0x1a: case 0x1b: r.uleb(); break; // strx / addrx forms (DWARF 5, unused by GCC here)
            default: throw new DwarfError(`unsupported form 0x${form.toString(16)} in .debug_info`);
          }
          if (name === DW_AT_comp_dir && typeof value === 'string') dir = value;
          if (name === DW_AT_stmt_list && typeof value === 'number') stmt = value;
          if (dir !== undefined && stmt !== undefined) break;
        }
        if (dir !== undefined && stmt !== undefined) out.set(stmt, dir);
      }
      pos = end;
    }
  } catch {
    // an unreadable .debug_info only costs the directory of relative paths (versions 2–4)
  }
  return out;
}

/** The line table as plain data (messages to the UI, snapshots of a view): `LineTable.fromData` rebuilds the class. */
export interface LineTableData {
  readonly version: number;
  readonly files: readonly LineFile[];
  readonly rows: readonly LineRow[];
}

export class LineTable {
  /** Version of the first unit's line program (2 … 5), 0 when there is none. */
  version = 0;
  readonly files: LineFile[] = [];
  /** Rows sorted by address (the terminating rows of sequences first among equal addresses), dead sequences removed. */
  rows: LineRow[] = [];
  /** Number of line programs (compilation units) read. */
  units = 0;
  readonly warnings: string[] = [];
  private readonly fileIndex = new Map<string, number>();
  private byLine: Map<string, Map<number, number[]>> | null = null;

  toData(): LineTableData {
    return { version: this.version, files: this.files, rows: this.rows };
  }

  static fromData(data: LineTableData): LineTable {
    const t = new LineTable();
    t.version = data.version;
    for (const f of data.files) t.fileId(f.path, f.name);
    t.rows = data.rows.slice();
    return t;
  }

  /** The index in `files` of the file with `path` / `artificial` (added when new). */
  fileId(path: string, name: string): number {
    const key = path + '\0' + name;
    let id = this.fileIndex.get(key);
    if (id === undefined) {
      id = this.files.length;
      this.files.push({ path, name, artificial: name.startsWith('<') });
      this.fileIndex.set(key, id);
    }
    return id;
  }

  /** The source location of the instruction at `addr`, or null (no line information, or an artificial file). */
  addrToLine(addr: number): SourceLocation | null {
    const rows = this.rows;
    let lo = 0;
    let hi = rows.length - 1;
    let found = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (rows[mid]!.address <= addr) {
        found = mid;
        lo = mid + 1;
      } else hi = mid - 1;
    }
    if (found < 0) return null;
    let row = rows[found]!;
    if (row.endSequence) return null;
    // A statement row wins over a non-statement row at the SAME address, as in GDB: `add` of `debug_target` has the statement rows 19, 20, 21 and the
    // non-statement row 22 (`}`) at one address, and the source view must show the line a debugger shows (21), not the brace (GNU addr2line says 22).
    if (!row.isStmt) {
      for (let k = found - 1; k >= 0 && rows[k]!.address === row.address; k--) {
        const r = rows[k]!;
        if (r.isStmt && !r.endSequence) {
          row = r;
          break;
        }
      }
    }
    const f = this.files[row.file]!;
    if (f.artificial) return null;
    return { file: f.path, line: row.line, column: row.column, address: row.address };
  }

  /** All files that have code (without artificial ones). */
  sourceFiles(): string[] {
    const seen = new Set<string>();
    for (const r of this.rows) if (!r.endSequence && !this.files[r.file]!.artificial) seen.add(this.files[r.file]!.path);
    return [...seen].sort();
  }

  /**
   * Addresses to put a breakpoint on for `file:line` (statement rows that start the line's code; a line can have several:
   * a `for` loop, inlined code, templates). When the line has no code the next line that has code is used (as GDB does),
   * unless `exact`. Returns the line actually used.
   */
  lineToAddrs(file: string, line: number, exact = false): { line: number; addresses: number[] } | null {
    if (this.byLine === null) this.indexLines();
    const lines = this.byLine!.get(normalizePath(file));
    if (!lines) return null;
    let use = line;
    if (!lines.has(use)) {
      if (exact) return null;
      let best = Infinity;
      for (const l of lines.keys()) if (l > line && l < best) best = l;
      if (best === Infinity) return null;
      use = best;
    }
    return { line: use, addresses: [...lines.get(use)!] };
  }

  private indexLines(): void {
    const byLine = new Map<string, Map<number, number[]>>();
    // several rows at one address: the last statement row is effective (a line without an instruction cannot be stopped at;
    // a non-statement row behind a statement row does not take the address from it)
    const eff: LineRow[] = [];
    for (const r of this.rows) {
      const prev = eff[eff.length - 1];
      if (prev !== undefined && prev.address === r.address && !prev.endSequence && !r.endSequence) {
        if (r.isStmt || !prev.isStmt) eff[eff.length - 1] = r;
      } else eff.push(r);
    }
    let prevFile = -1;
    let prevLine = -1;
    for (const r of eff) {
      if (r.endSequence) {
        prevFile = -1;
        continue;
      }
      // only statement rows can carry a breakpoint; one that continues the same line of the same file is not a new start of its code
      if (!r.isStmt) continue;
      const start = r.file !== prevFile || r.line !== prevLine;
      prevFile = r.file;
      prevLine = r.line;
      if (!start) continue;
      const f = this.files[r.file]!;
      if (f.artificial) continue;
      let lines = byLine.get(f.path);
      if (!lines) byLine.set(f.path, (lines = new Map()));
      const list = lines.get(r.line);
      if (list) {
        if (!list.includes(r.address)) list.push(r.address);
      } else lines.set(r.line, [r.address]);
    }
    this.byLine = byLine;
  }

  /** Files named by the table whose paths do not start at the root (relative paths: the UI maps them to a source root). */
  relativeFiles(): string[] {
    return this.sourceFiles().filter((p) => !p.startsWith('/') && !/^[A-Za-z]:\//.test(p));
  }
}

interface UnitHeader {
  readonly version: number;
  readonly dirs: string[];
  readonly files: Array<{ name: string; dir: number }>;
}

function parseHeader(r: Reader, secs: DebugLineSections, version: number): UnitHeader & { minInst: number; defaultIsStmt: boolean; lineBase: number; lineRange: number; opcodeBase: number; opLengths: number[] } {
  const minInst = r.u8();
  if (version >= 4) r.u8(); // maximum_operations_per_instruction (VLIW only; 1 here)
  const defaultIsStmt = r.u8() !== 0;
  const lb = r.u8();
  const lineBase = lb >= 128 ? lb - 256 : lb;
  const lineRange = r.u8();
  const opcodeBase = r.u8();
  const opLengths: number[] = [0];
  for (let i = 1; i < opcodeBase; i++) opLengths.push(r.u8());
  const dirs: string[] = [];
  const files: Array<{ name: string; dir: number }> = [];
  if (version >= 5) {
    const entries = (): Array<Record<number, string | number>> => {
      const nfmt = r.u8();
      const fmts: Array<[number, number]> = [];
      for (let k = 0; k < nfmt; k++) fmts.push([r.uleb(), r.uleb()]);
      const count = r.uleb();
      const out: Array<Record<number, string | number>> = [];
      for (let n = 0; n < count; n++) {
        const e: Record<number, string | number> = {};
        for (const [type, form] of fmts) e[type] = readForm(r, form, secs);
        out.push(e);
      }
      return out;
    };
    for (const d of entries()) dirs.push(String(d[DW_LNCT_path] ?? ''));
    for (const f of entries()) files.push({ name: String(f[DW_LNCT_path] ?? ''), dir: Number(f[DW_LNCT_directory_index] ?? 0) });
  } else {
    dirs.push(''); // directory 0 = the compilation directory (not in the table before version 5)
    for (;;) {
      const d = r.cstr();
      if (d === '') break;
      dirs.push(d);
    }
    files.push({ name: '', dir: 0 }); // file numbers start at 1 before version 5
    for (;;) {
      const name = r.cstr();
      if (name === '') break;
      const dir = r.uleb();
      r.uleb();
      r.uleb();
      files.push({ name, dir });
    }
  }
  return { version, dirs, files, minInst, defaultIsStmt, lineBase, lineRange, opcodeBase, opLengths };
}

/**
 * Parse `.debug_line` of an ELF. `compDir` is the compilation directory used for relative paths of versions 2–4 (the tables
 * of version 5 carry it as directory 0); without it such paths stay relative.
 */
export function parseDebugLine(secs: DebugLineSections, compDir = ''): LineTable {
  const table = new LineTable();
  const compDirs = readCompDirs(secs);
  const data = secs.line;
  const rows: Array<LineRow & { order: number }> = [];
  let order = 0;
  let pos = 0;
  while (pos + 4 <= data.length) {
    const r = new Reader(data, pos);
    const unitLength = r.u32();
    if (unitLength === 0xffffffff) throw new DwarfError('64-bit DWARF is not supported');
    const end = pos + 4 + unitLength;
    if (end > data.length) throw new DwarfError('a line program extends beyond .debug_line');
    const version = r.u16();
    if (version < 2 || version > 5) throw new DwarfError(`unsupported line table version ${version}`);
    if (version >= 5) {
      r.u8(); // address_size
      r.u8(); // segment_selector_size
    }
    const headerLength = r.u32();
    const programStart = r.i + headerLength;
    const h = parseHeader(r, secs, version);
    if (table.version === 0) table.version = version;
    table.units++;
    r.i = programStart;

    // file table of this unit → global file ids
    const unitDir0 = version >= 5 ? (h.dirs[0] ?? '') : (compDirs.get(pos) ?? compDir);
    const fileIds: number[] = h.files.map((f) => {
      const dir = f.dir < h.dirs.length ? h.dirs[f.dir]! : '';
      const full = normalizePath(...(dir.startsWith('/') || /^[A-Za-z]:[\\/]/.test(dir) ? [dir, f.name] : [unitDir0, dir, f.name]));
      return table.fileId(f.name.startsWith('<') ? f.name : full, f.name);
    });

    // the line number state machine (DWARF 5 §6.2.2)
    const seqRows: Array<LineRow & { order: number }> = [];
    let address = 0, file = 1, line = 1, column = 0, isStmt = h.defaultIsStmt;
    const reset = (): void => {
      address = 0;
      file = 1;
      line = 1;
      column = 0;
      isStmt = h.defaultIsStmt;
    };
    const emit = (endSequence: boolean): void => {
      const id = fileIds[file];
      if (id === undefined) {
        table.warnings.push(`line program refers to file ${file} that is not in the table`);
        return;
      }
      seqRows.push({ address: address >>> 0, file: id, line, column, isStmt, endSequence, order: order++ });
    };
    const flush = (): void => {
      // a sequence without an address range (discarded section) carries no code
      const first = seqRows[0];
      const last = seqRows[seqRows.length - 1];
      if (first && last && last.address > first.address) rows.push(...seqRows);
      seqRows.length = 0;
    };
    reset();
    while (r.i < end) {
      const op = r.u8();
      if (op >= h.opcodeBase) {
        const adj = op - h.opcodeBase;
        address += Math.floor(adj / h.lineRange) * h.minInst;
        line += h.lineBase + (adj % h.lineRange);
        emit(false);
      } else if (op === 0) {
        const len = r.uleb();
        const next = r.i + len;
        const ext = r.u8();
        if (ext === DW_LNE_end_sequence) {
          emit(true);
          flush();
          reset();
        } else if (ext === DW_LNE_set_address) {
          address = len - 1 === 4 ? r.u32() : len - 1 === 2 ? r.u16() : r.u8();
        } else if (ext === DW_LNE_define_file) {
          const name = r.cstr();
          const dir = r.uleb();
          r.uleb();
          r.uleb();
          const d = dir < h.dirs.length ? h.dirs[dir]! : '';
          fileIds.push(table.fileId(normalizePath(unitDir0, d, name), name));
        } else if (ext !== DW_LNE_set_discriminator) {
          // unknown extended opcode: skipped by its length
        }
        r.i = next;
      } else {
        switch (op) {
          case DW_LNS_copy: emit(false); break;
          case DW_LNS_advance_pc: address += r.uleb() * h.minInst; break;
          case DW_LNS_advance_line: line += r.sleb(); break;
          case DW_LNS_set_file: file = r.uleb(); break;
          case DW_LNS_set_column: column = r.uleb(); break;
          case DW_LNS_negate_stmt: isStmt = !isStmt; break;
          case DW_LNS_set_basic_block: break;
          case DW_LNS_const_add_pc: address += Math.floor((255 - h.opcodeBase) / h.lineRange) * h.minInst; break;
          case DW_LNS_fixed_advance_pc: address += r.u16(); break;
          case DW_LNS_set_prologue_end:
          case DW_LNS_set_epilogue_begin: break;
          case DW_LNS_set_isa: r.uleb(); break;
          default: for (let k = 0; k < (h.opLengths[op] ?? 0); k++) r.uleb(); // an opcode of a newer standard
        }
      }
    }
    flush();
    pos = end;
  }
  // the terminating row of a sequence comes first among equal addresses, then the original order
  rows.sort((a, b) => a.address - b.address || Number(b.endSequence) - Number(a.endSequence) || a.order - b.order);
  table.rows = rows.map((r) => ({ address: r.address, file: r.file, line: r.line, column: r.column, isStmt: r.isStmt, endSequence: r.endSequence }));
  return table;
}
