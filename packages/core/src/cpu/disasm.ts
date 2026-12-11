// Disassembler for the UI (ZADANI.md §12): RV32E + C + XW (+ Zmmul of V2C), built on the same decoder as the CPU, so the
// text always agrees with what the emulator executes. Compressed forms are shown as `c.<base mnemonic>`
// (the decoder expands them); the XW forms get their LLVM names (`c.lbu`, `c.sbsp`, …; RISCVInstrInfoXwch.td).
import { Decoded, decode } from './decode';
import { Op, SINK } from './ops';

export interface DisasmLine {
  readonly addr: number;
  /** 2 or 4. */
  readonly len: number;
  /** Raw encoding (16 or 32 bits, unsigned). */
  readonly raw: number;
  readonly text: string;
  /** Destination of a direct branch / jal, when there is one. */
  readonly target: number | undefined;
}

const REGS = ['zero', 'ra', 'sp', 'gp', 'tp', 't0', 't1', 't2', 's0', 's1', 'a0', 'a1', 'a2', 'a3', 'a4', 'a5'];
const reg = (n: number): string => (n === SINK ? 'zero' : (REGS[n] ?? `x${n}`));

const NAMES: Record<number, string> = {
  [Op.LUI]: 'lui', [Op.AUIPC]: 'auipc', [Op.JAL]: 'jal', [Op.JALR]: 'jalr',
  [Op.BEQ]: 'beq', [Op.BNE]: 'bne', [Op.BLT]: 'blt', [Op.BGE]: 'bge', [Op.BLTU]: 'bltu', [Op.BGEU]: 'bgeu',
  [Op.LB]: 'lb', [Op.LH]: 'lh', [Op.LW]: 'lw', [Op.LBU]: 'lbu', [Op.LHU]: 'lhu', [Op.SB]: 'sb', [Op.SH]: 'sh', [Op.SW]: 'sw',
  [Op.ADDI]: 'addi', [Op.SLTI]: 'slti', [Op.SLTIU]: 'sltiu', [Op.XORI]: 'xori', [Op.ORI]: 'ori', [Op.ANDI]: 'andi',
  [Op.SLLI]: 'slli', [Op.SRLI]: 'srli', [Op.SRAI]: 'srai',
  [Op.ADD]: 'add', [Op.SUB]: 'sub', [Op.SLL]: 'sll', [Op.SLT]: 'slt', [Op.SLTU]: 'sltu', [Op.XOR]: 'xor', [Op.SRL]: 'srl', [Op.SRA]: 'sra', [Op.OR]: 'or', [Op.AND]: 'and',
  [Op.CSRRW]: 'csrrw', [Op.CSRRS]: 'csrrs', [Op.CSRRC]: 'csrrc', [Op.CSRRWI]: 'csrrwi', [Op.CSRRSI]: 'csrrsi', [Op.CSRRCI]: 'csrrci',
  [Op.MUL]: 'mul', [Op.MULH]: 'mulh', [Op.MULHSU]: 'mulhsu', [Op.MULHU]: 'mulhu',
  [Op.ECALL]: 'ecall', [Op.EBREAK]: 'ebreak', [Op.MRET]: 'mret', [Op.WFI]: 'wfi', [Op.FENCE]: 'fence',
};

const CSR_NAMES: Record<number, string> = {
  0x300: 'mstatus', 0x301: 'misa', 0x305: 'mtvec', 0x340: 'mscratch', 0x341: 'mepc', 0x342: 'mcause', 0x343: 'mtval',
  0x7b0: 'dcsr', 0x7b1: 'dpc', 0x7b2: 'dscratch0', 0x7b3: 'dscratch1', 0x7c0: 'dbgmcu_cr', 0x804: 'intsyscr',
  0xf11: 'mvendorid', 0xf12: 'marchid', 0xf13: 'mimpid', 0xf14: 'mhartid',
};
const csrName = (a: number): string => CSR_NAMES[a] ?? `0x${a.toString(16)}`;
const hex = (v: number): string => `0x${(v >>> 0).toString(16)}`;
const dec = (v: number): string => String(v | 0);

/**
 * Disassemble the instruction at `addr`. `read16(a)` returns the halfword at `a` (unsigned); `symbolize(a)`
 * may return a label such as `main+8` for branch targets. `zmmul`: the core multiplies (V2C), `mul*` are instructions, not data.
 */
export function disassemble(addr: number, read16: (a: number) => number, symbolize?: (a: number) => string | undefined, zmmul = false): DisasmLine {
  const lo = read16(addr);
  const wide = (lo & 3) === 3;
  const hi = wide ? read16(addr + 2) : 0;
  const d = new Decoded();
  decode(lo, hi, d, true, zmmul);
  const len = d.len;
  const raw = wide ? ((hi << 16) | lo) >>> 0 : lo;
  const c = len === 2 ? 'c.' : '';
  const line = (text: string, target?: number): DisasmLine => ({ addr, len, raw, text, target });
  const label = (t: number): string => {
    const s = symbolize?.(t);
    return s ? `${hex(t)} <${s}>` : hex(t);
  };

  if (d.op === Op.ILLEGAL) return line(raw === 0 ? 'unimp' : len === 2 ? `.2byte ${hex(raw)}` : `.4byte ${hex(raw)}`);
  const rd = reg(d.rd);
  const rs1 = reg(d.rs1);
  const rs2 = reg(d.rs2);
  const imm = d.imm;
  const name = NAMES[d.op];
  switch (d.op) {
    case Op.NOP:
      return line(`${c}nop`);
    case Op.LUI:
      return line(`${c}lui ${rd}, ${hex(imm >>> 12)}`);
    case Op.AUIPC:
      return line(`auipc ${rd}, ${hex(imm >>> 12)}`);
    case Op.JAL: {
      const t = (addr + imm) >>> 0;
      if (d.rd === SINK) return line(`${c}j ${label(t)}`, t);
      return line(d.rd === 1 ? `${c}jal ${label(t)}` : `${c}jal ${rd}, ${label(t)}`, t);
    }
    case Op.JALR:
      if (d.rd === SINK && d.rs1 === 1 && imm === 0) return line(`${c}ret`);
      if (d.rd === SINK) return line(imm === 0 ? `${c}jr ${rs1}` : `${c}jr ${dec(imm)}(${rs1})`);
      if (d.rd === 1) return line(imm === 0 ? `${c}jalr ${rs1}` : `${c}jalr ${dec(imm)}(${rs1})`);
      return line(`${c}jalr ${rd}, ${dec(imm)}(${rs1})`);
    case Op.BEQ: case Op.BNE: case Op.BLT: case Op.BGE: case Op.BLTU: case Op.BGEU: {
      const t = (addr + imm) >>> 0;
      if (len === 2) return line(`c.${d.op === Op.BEQ ? 'beqz' : 'bnez'} ${rs1}, ${label(t)}`, t);
      if (d.rs2 === 0 && (d.op === Op.BEQ || d.op === Op.BNE || d.op === Op.BLT || d.op === Op.BGE)) {
        const z = d.op === Op.BEQ ? 'beqz' : d.op === Op.BNE ? 'bnez' : d.op === Op.BLT ? 'bltz' : 'bgez';
        return line(`${z} ${rs1}, ${label(t)}`, t);
      }
      if (d.rs1 === 0 && (d.op === Op.BLT || d.op === Op.BGE)) return line(`${d.op === Op.BLT ? 'bgtz' : 'blez'} ${rs2}, ${label(t)}`, t);
      return line(`${name} ${rs1}, ${rs2}, ${label(t)}`, t);
    }
    case Op.LB: case Op.LH: case Op.LW: case Op.LBU: case Op.LHU: {
      let n = name!;
      if (len === 2) n = d.op === Op.LW ? (d.rs1 === 2 ? 'c.lwsp' : 'c.lw') : d.rs1 === 2 ? `c.${n}sp` : `c.${n}`;
      return line(`${n} ${rd}, ${dec(imm)}(${rs1})`);
    }
    case Op.SB: case Op.SH: case Op.SW: {
      let n = name!;
      if (len === 2) n = d.op === Op.SW ? (d.rs1 === 2 ? 'c.swsp' : 'c.sw') : d.rs1 === 2 ? `c.${n}sp` : `c.${n}`;
      return line(`${n} ${rs2}, ${dec(imm)}(${rs1})`);
    }
    case Op.ADDI:
      if (d.rd === SINK && d.rs1 === 0 && imm === 0) return line(`${c}nop`);
      if (d.rs1 === 0) return line(`${c}li ${rd}, ${dec(imm)}`);
      if (imm === 0) return line(`${c}mv ${rd}, ${rs1}`);
      return line(`${c}addi ${rd}, ${rs1}, ${dec(imm)}`);
    case Op.SLTIU:
      if (imm === 1) return line(`seqz ${rd}, ${rs1}`);
      return line(`${c}sltiu ${rd}, ${rs1}, ${dec(imm)}`);
    case Op.XORI:
      if (imm === -1) return line(`not ${rd}, ${rs1}`);
      return line(`xori ${rd}, ${rs1}, ${dec(imm)}`);
    case Op.ANDI:
      if (imm === 255 && len === 4) return line(`zext.b ${rd}, ${rs1}`);
      return line(`${c}andi ${rd}, ${rs1}, ${dec(imm)}`);
    case Op.SLTI: case Op.ORI:
      return line(`${c}${name} ${rd}, ${rs1}, ${dec(imm)}`);
    case Op.SLLI: case Op.SRLI: case Op.SRAI:
      return line(`${c}${name} ${rd}, ${rs1}, ${imm}`);
    case Op.ADD:
      if (len === 2 && d.rs1 === 0) return line(`c.mv ${rd}, ${rs2}`);
      return line(`${c}add ${rd}, ${rs1}, ${rs2}`);
    case Op.SUB:
      if (d.rs1 === 0) return line(`${c}neg ${rd}, ${rs2}`);
      return line(`${c}sub ${rd}, ${rs1}, ${rs2}`);
    case Op.SLTU:
      if (d.rs1 === 0) return line(`snez ${rd}, ${rs2}`);
      return line(`sltu ${rd}, ${rs1}, ${rs2}`);
    case Op.SLL: case Op.SLT: case Op.XOR: case Op.SRL: case Op.SRA: case Op.OR: case Op.AND:
    case Op.MUL: case Op.MULH: case Op.MULHSU: case Op.MULHU:
      return line(`${c}${name} ${rd}, ${rs1}, ${rs2}`);
    case Op.CSRRW: case Op.CSRRS: case Op.CSRRC: {
      const skipRead = (d.rs2 & 1) !== 0;
      const skipWrite = (d.rs2 & 2) !== 0;
      if (d.op === Op.CSRRS && skipWrite) return line(`csrr ${rd}, ${csrName(imm)}`);
      if (d.op === Op.CSRRW && skipRead) return line(`csrw ${csrName(imm)}, ${rs1}`);
      return line(`${name} ${rd}, ${csrName(imm)}, ${rs1}`);
    }
    case Op.CSRRWI: case Op.CSRRSI: case Op.CSRRCI:
      return line(`${name} ${rd}, ${csrName(imm)}, ${d.rs1}`);
    case Op.ECALL: case Op.MRET: case Op.WFI:
      return line(name!);
    case Op.EBREAK:
      return line(`${c}ebreak`);
    case Op.FENCE:
      return line('fence');
    default:
      return line(`.4byte ${hex(raw)}`);
  }
}

/** Disassemble `count` consecutive instructions from `addr`. */
export function disassembleRange(addr: number, count: number, read16: (a: number) => number, symbolize?: (a: number) => string | undefined, zmmul = false): DisasmLine[] {
  const out: DisasmLine[] = [];
  let a = addr;
  for (let i = 0; i < count; i++) {
    const l = disassemble(a, read16, symbolize, zmmul);
    out.push(l);
    a = (a + l.len) >>> 0;
  }
  return out;
}

/** Symbol lookup helper: the function/object symbol that contains `addr`, formatted `name` or `name+off`. */
export function makeSymbolizer(symbols: ReadonlyArray<{ name: string; addr: number; size: number; type: string }>): (a: number) => string | undefined {
  const sorted = symbols.filter((s) => s.type === 'func' || (s.type === 'notype' && s.name !== '' && !s.name.startsWith('$'))).sort((x, y) => x.addr - y.addr);
  return (a: number): string | undefined => {
    // binary search for the last symbol with addr <= a
    let lo = 0;
    let hi = sorted.length - 1;
    let best = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (sorted[mid]!.addr <= a) {
        best = mid;
        lo = mid + 1;
      } else hi = mid - 1;
    }
    if (best < 0) return undefined;
    const s = sorted[best]!;
    const off = a - s.addr;
    if (s.size > 0 && off >= s.size) return undefined;
    if (s.size === 0 && off > 0x100) return undefined;
    return off === 0 ? s.name : `${s.name}+${off}`;
  };
}
