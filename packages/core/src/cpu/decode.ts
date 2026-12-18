// Instruction decoder: RV32E + C + XW (ZADANI.md §5.6).
//
// Compressed and XW instructions are expanded to their 32-bit equivalent
// (`Decoded.len` keeps the real size). `rd = x0` is NOT turned into a NOP: the
// result is written to the dummy register SINK instead (ZADANI.md §5.5), so
// loads still perform their access, `jal`/`jalr` still jump and CSR
// instructions still write. Only RVC HINT encodings are NOPs.
//
// Sources: RISC-V Unprivileged ISA (RV32I, C, RVE: registers x16–x31 do not
// exist), RVC HINT table, LLVM RISCVInstrInfoXwch.td @ 3c5f929ad093 (XW),
// QingKe V2 manual (no M/A/F/D; fence.i does nothing: A-003).
import { Op, SINK } from './ops';

/** Decoder output; the instance belongs to one Cpu (no module-level state). */
export class Decoded {
  op = 0;
  rd = 0;
  rs1 = 0;
  rs2 = 0;
  imm = 0;
  /** 2 for compressed / XW, 4 for 32-bit encodings. */
  len = 4;
}

function setIllegal(out: Decoded, raw: number, len: number): void {
  out.op = Op.ILLEGAL;
  out.rd = 0;
  out.rs1 = 0;
  out.rs2 = 0;
  out.imm = raw | 0;
  out.len = len;
}

/** `rd` index with x0 redirected to the sink register. */
function rdIdx(rd: number): number {
  return rd === 0 ? SINK : rd;
}

/**
 * Decode one instruction.
 * @param lo first 16-bit parcel (bits 15:0)
 * @param hi second parcel (bits 31:16); only used when `lo & 3 === 3`
 * @param xw decode the XW compressed load/store forms (always true on CH32V003;
 *           `false` only for tests: the encodings are then illegal)
 * @param zmmul decode `mul`, `mulh`, `mulhsu`, `mulhu` (core V2C of CH32V00x, RM "RV32EmC"); without it they are illegal like the whole M
 * @param sysLoose ecall, ebreak, mret and wfi ignore their fields rd and rs1 (measured on the CH32V003, `core.measured.systemIgnoresRegs`, docs/CORE.md)
 */
export function decode(lo: number, hi: number, out: Decoded, xw: boolean, zmmul = false, sysLoose = false): void {
  if ((lo & 3) === 3) decode32(((hi << 16) | lo) | 0, out, zmmul, sysLoose);
  else decodeC(lo, out, xw);
}

// ---------------------------------------------------------------- 32-bit

function decode32(i: number, out: Decoded, zmmul: boolean, sysLoose: boolean): void {
  out.len = 4;
  const opcode = i & 0x7f;
  const rd = (i >> 7) & 31;
  const f3 = (i >> 12) & 7;
  const rs1 = (i >> 15) & 31;
  const rs2 = (i >> 20) & 31;
  const f7 = (i >>> 25) & 0x7f;
  switch (opcode) {
    case 0x37: // LUI
    case 0x17: // AUIPC
      if (rd >= 16) return setIllegal(out, i, 4);
      out.op = opcode === 0x37 ? Op.LUI : Op.AUIPC;
      out.rd = rdIdx(rd);
      out.rs1 = 0;
      out.rs2 = 0;
      out.imm = i & 0xfffff000;
      return;
    case 0x6f: { // JAL
      if (rd >= 16) return setIllegal(out, i, 4);
      out.op = Op.JAL;
      out.rd = rdIdx(rd);
      out.rs1 = 0;
      out.rs2 = 0;
      out.imm =
        ((i >> 31) << 20) | (i & 0xff000) | (((i >> 20) & 1) << 11) | (((i >> 21) & 0x3ff) << 1);
      return;
    }
    case 0x67: // JALR
      if (f3 !== 0 || rd >= 16 || rs1 >= 16) return setIllegal(out, i, 4);
      out.op = Op.JALR;
      out.rd = rdIdx(rd);
      out.rs1 = rs1;
      out.rs2 = 0;
      out.imm = i >> 20;
      return;
    case 0x63: { // branches
      if (rs1 >= 16 || rs2 >= 16) return setIllegal(out, i, 4);
      let op: number;
      switch (f3) {
        case 0: op = Op.BEQ; break;
        case 1: op = Op.BNE; break;
        case 4: op = Op.BLT; break;
        case 5: op = Op.BGE; break;
        case 6: op = Op.BLTU; break;
        case 7: op = Op.BGEU; break;
        default: return setIllegal(out, i, 4);
      }
      out.op = op;
      out.rd = 0;
      out.rs1 = rs1;
      out.rs2 = rs2;
      out.imm =
        ((i >> 31) << 12) |
        (((i >> 7) & 1) << 11) |
        (((i >> 25) & 0x3f) << 5) |
        (((i >> 8) & 0xf) << 1);
      return;
    }
    case 0x03: { // loads
      if (rd >= 16 || rs1 >= 16) return setIllegal(out, i, 4);
      let op: number;
      switch (f3) {
        case 0: op = Op.LB; break;
        case 1: op = Op.LH; break;
        case 2: op = Op.LW; break;
        case 4: op = Op.LBU; break;
        case 5: op = Op.LHU; break;
        default: return setIllegal(out, i, 4); // ld/lwu do not exist on RV32
      }
      out.op = op;
      out.rd = rdIdx(rd);
      out.rs1 = rs1;
      out.rs2 = 0;
      out.imm = i >> 20;
      return;
    }
    case 0x23: { // stores
      if (rs1 >= 16 || rs2 >= 16) return setIllegal(out, i, 4);
      let op: number;
      switch (f3) {
        case 0: op = Op.SB; break;
        case 1: op = Op.SH; break;
        case 2: op = Op.SW; break;
        default: return setIllegal(out, i, 4);
      }
      out.op = op;
      out.rd = 0;
      out.rs1 = rs1;
      out.rs2 = rs2;
      out.imm = ((i >> 25) << 5) | ((i >> 7) & 0x1f);
      return;
    }
    case 0x13: { // OP-IMM
      if (rd >= 16 || rs1 >= 16) return setIllegal(out, i, 4);
      out.rd = rdIdx(rd);
      out.rs1 = rs1;
      out.rs2 = 0;
      out.imm = i >> 20;
      switch (f3) {
        case 0: out.op = Op.ADDI; return;
        case 2: out.op = Op.SLTI; return;
        case 3: out.op = Op.SLTIU; return;
        case 4: out.op = Op.XORI; return;
        case 6: out.op = Op.ORI; return;
        case 7: out.op = Op.ANDI; return;
        case 1: // slli: shamt[5] (bit 25) must be 0 on RV32 (A-003)
          if (f7 !== 0) return setIllegal(out, i, 4);
          out.op = Op.SLLI;
          out.imm = rs2;
          return;
        default: // 5: srli / srai
          if (f7 === 0) out.op = Op.SRLI;
          else if (f7 === 0x20) out.op = Op.SRAI;
          else return setIllegal(out, i, 4);
          out.imm = rs2;
          return;
      }
    }
    case 0x33: { // OP (funct7 = 1 is the M extension: only the multiplications of Zmmul on V2C, `div*` / `rem*` never)
      if (rd >= 16 || rs1 >= 16 || rs2 >= 16) return setIllegal(out, i, 4);
      let op: number;
      if (f7 === 1) {
        // RISC-V unprivileged ISA, M extension: funct3 0 mul, 1 mulh, 2 mulhsu, 3 mulhu (4–7 divide and remainder: not in Zmmul)
        if (!zmmul || f3 > 3) return setIllegal(out, i, 4);
        op = f3 === 0 ? Op.MUL : f3 === 1 ? Op.MULH : f3 === 2 ? Op.MULHSU : Op.MULHU;
      } else if (f7 === 0) {
        switch (f3) {
          case 0: op = Op.ADD; break;
          case 1: op = Op.SLL; break;
          case 2: op = Op.SLT; break;
          case 3: op = Op.SLTU; break;
          case 4: op = Op.XOR; break;
          case 5: op = Op.SRL; break;
          case 6: op = Op.OR; break;
          default: op = Op.AND; break;
        }
      } else if (f7 === 0x20) {
        if (f3 === 0) op = Op.SUB;
        else if (f3 === 5) op = Op.SRA;
        else return setIllegal(out, i, 4);
      } else return setIllegal(out, i, 4);
      out.op = op;
      out.rd = rdIdx(rd);
      out.rs1 = rs1;
      out.rs2 = rs2;
      out.imm = 0;
      return;
    }
    case 0x0f: // MISC-MEM
      if (f3 <= 1) {
        // fence, fence.i: reserved fields are ignored, the core has no cache/reordering. The core has no Zifencei in its
        // documentation, the chip executes fence.i as a no-op all the same (A-003, HWCHECK.MISCMEM).
        out.op = Op.FENCE;
        out.rd = 0;
        out.rs1 = 0;
        out.rs2 = 0;
        out.imm = 0;
        return;
      }
      return setIllegal(out, i, 4);
    case 0x73: { // SYSTEM
      if (f3 === 0) {
        out.rd = 0;
        out.rs1 = 0;
        out.rs2 = 0;
        out.imm = 0;
        // the CH32V003 decodes these four by funct12 alone: rd and rs1 are not looked at (probe_core_a a3, b3)
        switch ((sysLoose ? i & 0xfff0707f : i) >>> 0) {
          case 0x00000073: out.op = Op.ECALL; return;
          case 0x00100073: out.op = Op.EBREAK; return;
          case 0x30200073: out.op = Op.MRET; return;
          case 0x10500073: out.op = Op.WFI; return;
          default: return setIllegal(out, i, 4); // sret, dret, sfence.vma …
        }
      }
      if (f3 === 4) return setIllegal(out, i, 4);
      const isImm = f3 >= 5;
      if (rd >= 16 || (!isImm && rs1 >= 16)) return setIllegal(out, i, 4);
      const kind = f3 & 3; // 1 = rw, 2 = rs, 3 = rc
      // CSRRW/S/C and CSRRWI/SI/CI are consecutive op codes (38–40, 41–43).
      out.op = (isImm ? Op.CSRRWI : Op.CSRRW) + (kind - 1);
      out.rd = rdIdx(rd);
      out.rs1 = rs1; // register index, or the 5-bit immediate for *I forms
      // rs2 carries access flags (ZADANI.md §5.8): bit0 = skip the read
      // (csrrw/csrrwi with rd = x0), bit1 = skip the write (csrrs/csrrc with
      // rs1 = x0, csrrsi/csrrci with uimm = 0).
      let flags = 0;
      if (kind === 1 && rd === 0) flags |= 1;
      if (kind !== 1 && rs1 === 0) flags |= 2;
      out.rs2 = flags;
      out.imm = (i >>> 20) & 0xfff; // CSR address
      return;
    }
    default:
      // 0x07/0x27 FP load/store, 0x2f AMO, 0x43… FMA, 0x53 OP-FP, 0x0b/0x2b/0x5b/0x7b custom, ≥ 48-bit …
      return setIllegal(out, i, 4);
  }
}

// ------------------------------------------------------------ compressed

const sext = (v: number, bits: number): number => (v << (32 - bits)) >> (32 - bits);

/** CJ-format offset (c.j, c.jal): imm[11|4|9:8|10|6|7|3:1|5]. */
function cjImm(i: number): number {
  return sext(
    (((i >> 12) & 1) << 11) |
      (((i >> 11) & 1) << 4) |
      (((i >> 9) & 3) << 8) |
      (((i >> 8) & 1) << 10) |
      (((i >> 7) & 1) << 6) |
      (((i >> 6) & 1) << 7) |
      (((i >> 3) & 7) << 1) |
      (((i >> 2) & 1) << 5),
    12,
  );
}

/** CB-format offset (c.beqz, c.bnez): imm[8|4:3|7:6|2:1|5]. */
function cbImm(i: number): number {
  return sext(
    (((i >> 12) & 1) << 8) |
      (((i >> 10) & 3) << 3) |
      (((i >> 5) & 3) << 6) |
      (((i >> 3) & 3) << 1) |
      (((i >> 2) & 1) << 5),
    9,
  );
}

/** CI-format signed 6-bit immediate: imm[5] = bit 12, imm[4:0] = bits 6:2. */
function ciImm(i: number): number {
  return sext((((i >> 12) & 1) << 5) | ((i >> 2) & 31), 6);
}

function set(out: Decoded, op: number, rd: number, rs1: number, rs2: number, imm: number): void {
  out.op = op;
  out.rd = rd;
  out.rs1 = rs1;
  out.rs2 = rs2;
  out.imm = imm;
}

function decodeC(i: number, out: Decoded, xw: boolean): void {
  out.len = 2;
  const f3 = (i >> 13) & 7;
  const quad = i & 3;
  if (quad === 0) {
    const rdp = 8 + ((i >> 2) & 7); // rd' / rs2'
    const rs1p = 8 + ((i >> 7) & 7);
    switch (f3) {
      case 0: { // c.addi4spn (nzuimm = 0 is reserved; i = 0 is the all-zero illegal instruction)
        const imm = ((i >> 7) & 0x30) | ((i >> 1) & 0x3c0) | ((i >> 4) & 4) | ((i >> 2) & 8);
        if (imm === 0) return setIllegal(out, i, 2);
        return set(out, Op.ADDI, rdp, 2, 0, imm);
      }
      case 2: { // c.lw
        const imm = (((i >> 10) & 7) << 3) | (((i >> 6) & 1) << 2) | (((i >> 5) & 1) << 6);
        return set(out, Op.LW, rdp, rs1p, 0, imm);
      }
      case 6: { // c.sw
        const imm = (((i >> 10) & 7) << 3) | (((i >> 6) & 1) << 2) | (((i >> 5) & 1) << 6);
        return set(out, Op.SW, 0, rs1p, rdp, imm);
      }
      case 1: // XW qk.c.lbu (slot of c.fld)
      case 5: { // XW qk.c.sb (slot of c.fsd)
        if (!xw) return setIllegal(out, i, 2);
        const imm =
          ((i >> 12) & 1) | (((i >> 5) & 1) << 1) | (((i >> 6) & 1) << 2) | (((i >> 10) & 3) << 3);
        if (f3 === 1) return set(out, Op.LBU, rdp, rs1p, 0, imm);
        return set(out, Op.SB, 0, rs1p, rdp, imm);
      }
      case 4: { // XW stack group (reserved funct3 = 100): bits 12:11 must be 00
        if (!xw || ((i >> 11) & 3) !== 0) return setIllegal(out, i, 2);
        const kind = (i >> 5) & 3; // 0 lbusp, 1 lhusp, 2 sbsp, 3 shsp
        if (kind === 0 || kind === 2) {
          const imm = (i >> 7) & 0xf;
          return kind === 0 ? set(out, Op.LBU, rdp, 2, 0, imm) : set(out, Op.SB, 0, 2, rdp, imm);
        }
        const imm = (((i >> 8) & 7) << 1) | (((i >> 7) & 1) << 4);
        return kind === 1 ? set(out, Op.LHU, rdp, 2, 0, imm) : set(out, Op.SH, 0, 2, rdp, imm);
      }
      default: // 3, 7: c.flw / c.fsw (F extension absent)
        return setIllegal(out, i, 2);
    }
  }
  if (quad === 1) {
    const rd = (i >> 7) & 31;
    switch (f3) {
      case 0: { // c.nop / c.addi / HINT
        if (rd >= 16) return setIllegal(out, i, 2);
        const imm = ciImm(i);
        if (rd === 0 || imm === 0) return set(out, Op.NOP, 0, 0, 0, 0);
        return set(out, Op.ADDI, rd, rd, 0, imm);
      }
      case 1: // c.jal (RV32)
        return set(out, Op.JAL, 1, 0, 0, cjImm(i));
      case 2: { // c.li (rd = 0 is a HINT)
        if (rd >= 16) return setIllegal(out, i, 2);
        if (rd === 0) return set(out, Op.NOP, 0, 0, 0, 0);
        return set(out, Op.ADDI, rd, 0, 0, ciImm(i));
      }
      case 3: {
        if (rd === 2) { // c.addi16sp
          const imm = sext(
            (((i >> 12) & 1) << 9) |
              (((i >> 6) & 1) << 4) |
              (((i >> 5) & 1) << 6) |
              (((i >> 3) & 3) << 7) |
              (((i >> 2) & 1) << 5),
            10,
          );
          if (imm === 0) return setIllegal(out, i, 2);
          return set(out, Op.ADDI, 2, 2, 0, imm);
        }
        const imm = ciImm(i);
        if (imm === 0) return setIllegal(out, i, 2); // c.lui with nzimm = 0 is reserved
        if (rd >= 16) return setIllegal(out, i, 2);
        if (rd === 0) return set(out, Op.NOP, 0, 0, 0, 0); // HINT
        return set(out, Op.LUI, rd, 0, 0, imm << 12);
      }
      case 4: {
        const rdp = 8 + ((i >> 7) & 7);
        const sel = (i >> 10) & 3;
        if (sel < 2) { // c.srli / c.srai: shamt[5] = 1 reserved on RV32 (A-003)
          if ((i >> 12) & 1) return setIllegal(out, i, 2);
          const shamt = (i >> 2) & 31;
          if (shamt === 0) return set(out, Op.NOP, 0, 0, 0, 0); // HINT
          return set(out, sel === 0 ? Op.SRLI : Op.SRAI, rdp, rdp, 0, shamt);
        }
        if (sel === 2) return set(out, Op.ANDI, rdp, rdp, 0, ciImm(i)); // c.andi
        if ((i >> 12) & 1) return setIllegal(out, i, 2); // c.subw / c.addw / reserved
        const rs2p = 8 + ((i >> 2) & 7);
        const op = [Op.SUB, Op.XOR, Op.OR, Op.AND][(i >> 5) & 3]!;
        return set(out, op, rdp, rdp, rs2p, 0);
      }
      case 5: // c.j
        return set(out, Op.JAL, SINK, 0, 0, cjImm(i));
      default: { // 6, 7: c.beqz / c.bnez
        const rs1p = 8 + ((i >> 7) & 7);
        return set(out, f3 === 6 ? Op.BEQ : Op.BNE, 0, rs1p, 0, cbImm(i));
      }
    }
  }
  // quad === 2
  const rd = (i >> 7) & 31;
  switch (f3) {
    case 0: { // c.slli (shamt[5] = 1 reserved; rd = 0 or shamt = 0 is a HINT)
      if ((i >> 12) & 1) return setIllegal(out, i, 2);
      if (rd >= 16) return setIllegal(out, i, 2);
      const shamt = (i >> 2) & 31;
      if (rd === 0 || shamt === 0) return set(out, Op.NOP, 0, 0, 0, 0);
      return set(out, Op.SLLI, rd, rd, 0, shamt);
    }
    case 1: { // XW qk.c.lhu (slot of c.fldsp), CL-style 3-bit registers
      if (!xw) return setIllegal(out, i, 2);
      const imm = (((i >> 10) & 7) << 3) | (((i >> 5) & 1) << 1) | (((i >> 6) & 1) << 2);
      return set(out, Op.LHU, 8 + ((i >> 2) & 7), 8 + ((i >> 7) & 7), 0, imm);
    }
    case 5: { // XW qk.c.sh (slot of c.fsdsp)
      if (!xw) return setIllegal(out, i, 2);
      const imm = (((i >> 10) & 7) << 3) | (((i >> 5) & 1) << 1) | (((i >> 6) & 1) << 2);
      return set(out, Op.SH, 0, 8 + ((i >> 7) & 7), 8 + ((i >> 2) & 7), imm);
    }
    case 2: { // c.lwsp (rd = 0 reserved)
      if (rd === 0 || rd >= 16) return setIllegal(out, i, 2);
      const imm = (((i >> 12) & 1) << 5) | (((i >> 4) & 7) << 2) | (((i >> 2) & 3) << 6);
      return set(out, Op.LW, rd, 2, 0, imm);
    }
    case 4: {
      const rs2 = (i >> 2) & 31;
      if (((i >> 12) & 1) === 0) {
        if (rs2 === 0) { // c.jr (rs1 = 0 reserved)
          if (rd === 0 || rd >= 16) return setIllegal(out, i, 2);
          return set(out, Op.JALR, SINK, rd, 0, 0);
        }
        // c.mv (rd = 0 is a HINT)
        if (rs2 >= 16 || rd >= 16) return setIllegal(out, i, 2);
        if (rd === 0) return set(out, Op.NOP, 0, 0, 0, 0);
        return set(out, Op.ADD, rd, 0, rs2, 0);
      }
      if (rs2 === 0) {
        if (rd === 0) return set(out, Op.EBREAK, 0, 0, 0, 0); // c.ebreak
        if (rd >= 16) return setIllegal(out, i, 2);
        return set(out, Op.JALR, 1, rd, 0, 0); // c.jalr
      }
      // c.add (rd = 0 is a HINT)
      if (rs2 >= 16 || rd >= 16) return setIllegal(out, i, 2);
      if (rd === 0) return set(out, Op.NOP, 0, 0, 0, 0);
      return set(out, Op.ADD, rd, rd, rs2, 0);
    }
    case 6: { // c.swsp
      const rs2 = (i >> 2) & 31;
      if (rs2 >= 16) return setIllegal(out, i, 2);
      const imm = (((i >> 9) & 0xf) << 2) | (((i >> 7) & 3) << 6);
      return set(out, Op.SW, 0, 2, rs2, imm);
    }
    default: // 3, 7: c.flwsp / c.fswsp (F extension absent)
      return setIllegal(out, i, 2);
  }
}
