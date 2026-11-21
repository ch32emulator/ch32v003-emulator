// Dispatch variant B: one small handler function per operation, called through
// an array indexed by the operation code (ZADANI.md §5.7). Handlers work on the
// Cpu object (`cpu.pc`, `cpu.cycles`, `cpu.regs`) instead of locals. Kept for the
// benchmark that decides between A and B (docs/BENCHMARKS.md).
import { BusStatus } from '../bus/bus';
import { FLASH_ENTRIES } from '../bus/decodeCache';
import type { DecodeCache } from '../bus/decodeCache';
import { FLASH_BASE, FLASH_SIZE, RAM_BASE, RAM_SIZE } from '../bus/memmap';
import { Cause } from './csr';
import { CpuState, HaltReason, StopReason } from './cpu';
import type { Cpu } from './cpu';
import { Op, OP_COUNT } from './ops';

type Handler = (cpu: Cpu, c: DecodeCache, ci: number) => void;

function fault(cpu: Cpu, cause: number, tval: number): void {
  cpu.raise(cause, tval);
  cpu.stopAt = cpu.calcStop();
}

function done(cpu: Cpu, c: DecodeCache, ci: number): void {
  cpu.pc += c.len[ci]!;
  cpu.cycles += c.cyc[ci]!;
}

function branch(cpu: Cpu, c: DecodeCache, ci: number, taken: boolean): void {
  if (taken) {
    cpu.pc = (cpu.pc + c.imm[ci]!) >>> 0;
    cpu.cycles += c.cyc2[ci]!;
  } else {
    cpu.pc += c.len[ci]!;
    cpu.cycles += c.cyc[ci]!;
  }
}

/** Generic load for all widths; handles RAM, flash, peripherals, misalignment and faults. */
function load(cpu: Cpu, c: DecodeCache, ci: number, width: number, signed: boolean): void {
  const bus = cpu.bus;
  const a = (cpu.regs[c.rs1[ci]!]! + c.imm[ci]!) | 0;
  if ((a & (width - 1)) !== 0) return fault(cpu, Cause.LOAD_MISALIGNED, a >>> 0);
  let v: number;
  const ro = (a - RAM_BASE) >>> 0;
  const fo = (a >>> 0) < FLASH_SIZE ? a : (a - FLASH_BASE) >>> 0;
  if (ro < RAM_SIZE && !bus.watch) {
    v = width === 4 ? bus.ram32[ro >> 2]! : width === 2 ? bus.ram16[ro >> 1]! : bus.ram8[ro]!;
  } else if (fo < FLASH_SIZE) {
    v = width === 4 ? bus.flash32[fo >> 2]! : width === 2 ? bus.flash16[fo >> 1]! : bus.flash8[fo]!;
  } else {
    v = bus.read(a >>> 0, width);
    if (bus.status !== BusStatus.OK) return fault(cpu, Cause.LOAD_ACCESS, a >>> 0);
    cpu.stopAt = cpu.calcStop();
  }
  if (signed) v = width === 4 ? v | 0 : width === 2 ? (v << 16) >> 16 : (v << 24) >> 24;
  cpu.regs[c.rd[ci]!] = v;
  done(cpu, c, ci);
}

function store(cpu: Cpu, c: DecodeCache, ci: number, width: number): void {
  const bus = cpu.bus;
  const a = (cpu.regs[c.rs1[ci]!]! + c.imm[ci]!) | 0;
  if ((a & (width - 1)) !== 0) return fault(cpu, Cause.STORE_MISALIGNED, a >>> 0);
  const v = cpu.regs[c.rs2[ci]!]!;
  const ro = (a - RAM_BASE) >>> 0;
  if (ro < RAM_SIZE && !bus.watch) {
    if (width === 4) bus.ram32[ro >> 2] = v;
    else if (width === 2) bus.ram16[ro >> 1] = v;
    else bus.ram8[ro] = v;
    const e = FLASH_ENTRIES + (ro >> 1);
    c.op[e] = 0;
    if (width === 4) c.op[e + 1] = 0;
    if (ro > 0) c.op[e - 1] = 0;
  } else {
    bus.write(a >>> 0, width, width === 4 ? v : v & (width === 2 ? 0xffff : 0xff));
    if (bus.status !== BusStatus.OK) return fault(cpu, Cause.STORE_ACCESS, a >>> 0);
    cpu.stopAt = cpu.calcStop();
  }
  done(cpu, c, ci);
}

function csr(cpu: Cpu, c: DecodeCache, ci: number, op: number, src: number): void {
  if (!cpu.execCsr(op, c.imm[ci]!, src, c.rs2[ci]!, c.rd[ci]!)) return fault(cpu, Cause.ILLEGAL, cpu.csrInsnBits(ci));
  cpu.stopAt = cpu.calcStop();
  done(cpu, c, ci);
}

const t: Handler[] = new Array<Handler>(OP_COUNT);

t[Op.LUI] = (cpu, c, ci) => { cpu.regs[c.rd[ci]!] = c.imm[ci]!; done(cpu, c, ci); };
t[Op.AUIPC] = (cpu, c, ci) => { cpu.regs[c.rd[ci]!] = (cpu.pc + c.imm[ci]!) | 0; done(cpu, c, ci); };
t[Op.JAL] = (cpu, c, ci) => {
  cpu.regs[c.rd[ci]!] = (cpu.pc + c.len[ci]!) | 0;
  cpu.pc = (cpu.pc + c.imm[ci]!) >>> 0;
  cpu.cycles += c.cyc[ci]!;
};
t[Op.JALR] = (cpu, c, ci) => {
  const target = ((cpu.regs[c.rs1[ci]!]! + c.imm[ci]!) & ~1) >>> 0;
  cpu.regs[c.rd[ci]!] = (cpu.pc + c.len[ci]!) | 0;
  cpu.pc = target;
  cpu.cycles += c.cyc[ci]!;
};
t[Op.BEQ] = (cpu, c, ci) => branch(cpu, c, ci, cpu.regs[c.rs1[ci]!]! === cpu.regs[c.rs2[ci]!]!);
t[Op.BNE] = (cpu, c, ci) => branch(cpu, c, ci, cpu.regs[c.rs1[ci]!]! !== cpu.regs[c.rs2[ci]!]!);
t[Op.BLT] = (cpu, c, ci) => branch(cpu, c, ci, cpu.regs[c.rs1[ci]!]! < cpu.regs[c.rs2[ci]!]!);
t[Op.BGE] = (cpu, c, ci) => branch(cpu, c, ci, cpu.regs[c.rs1[ci]!]! >= cpu.regs[c.rs2[ci]!]!);
t[Op.BLTU] = (cpu, c, ci) => branch(cpu, c, ci, (cpu.regs[c.rs1[ci]!]! >>> 0) < (cpu.regs[c.rs2[ci]!]! >>> 0));
t[Op.BGEU] = (cpu, c, ci) => branch(cpu, c, ci, (cpu.regs[c.rs1[ci]!]! >>> 0) >= (cpu.regs[c.rs2[ci]!]! >>> 0));
t[Op.LB] = (cpu, c, ci) => load(cpu, c, ci, 1, true);
t[Op.LH] = (cpu, c, ci) => load(cpu, c, ci, 2, true);
t[Op.LW] = (cpu, c, ci) => load(cpu, c, ci, 4, true);
t[Op.LBU] = (cpu, c, ci) => load(cpu, c, ci, 1, false);
t[Op.LHU] = (cpu, c, ci) => load(cpu, c, ci, 2, false);
t[Op.SB] = (cpu, c, ci) => store(cpu, c, ci, 1);
t[Op.SH] = (cpu, c, ci) => store(cpu, c, ci, 2);
t[Op.SW] = (cpu, c, ci) => store(cpu, c, ci, 4);
t[Op.ADDI] = (cpu, c, ci) => { cpu.regs[c.rd[ci]!] = (cpu.regs[c.rs1[ci]!]! + c.imm[ci]!) | 0; done(cpu, c, ci); };
t[Op.SLTI] = (cpu, c, ci) => { cpu.regs[c.rd[ci]!] = cpu.regs[c.rs1[ci]!]! < c.imm[ci]! ? 1 : 0; done(cpu, c, ci); };
t[Op.SLTIU] = (cpu, c, ci) => { cpu.regs[c.rd[ci]!] = (cpu.regs[c.rs1[ci]!]! >>> 0) < (c.imm[ci]! >>> 0) ? 1 : 0; done(cpu, c, ci); };
t[Op.XORI] = (cpu, c, ci) => { cpu.regs[c.rd[ci]!] = cpu.regs[c.rs1[ci]!]! ^ c.imm[ci]!; done(cpu, c, ci); };
t[Op.ORI] = (cpu, c, ci) => { cpu.regs[c.rd[ci]!] = cpu.regs[c.rs1[ci]!]! | c.imm[ci]!; done(cpu, c, ci); };
t[Op.ANDI] = (cpu, c, ci) => { cpu.regs[c.rd[ci]!] = cpu.regs[c.rs1[ci]!]! & c.imm[ci]!; done(cpu, c, ci); };
t[Op.SLLI] = (cpu, c, ci) => { cpu.regs[c.rd[ci]!] = cpu.regs[c.rs1[ci]!]! << c.imm[ci]!; done(cpu, c, ci); };
t[Op.SRLI] = (cpu, c, ci) => { cpu.regs[c.rd[ci]!] = cpu.regs[c.rs1[ci]!]! >>> c.imm[ci]!; done(cpu, c, ci); };
t[Op.SRAI] = (cpu, c, ci) => { cpu.regs[c.rd[ci]!] = cpu.regs[c.rs1[ci]!]! >> c.imm[ci]!; done(cpu, c, ci); };
t[Op.ADD] = (cpu, c, ci) => { cpu.regs[c.rd[ci]!] = (cpu.regs[c.rs1[ci]!]! + cpu.regs[c.rs2[ci]!]!) | 0; done(cpu, c, ci); };
t[Op.SUB] = (cpu, c, ci) => { cpu.regs[c.rd[ci]!] = (cpu.regs[c.rs1[ci]!]! - cpu.regs[c.rs2[ci]!]!) | 0; done(cpu, c, ci); };
t[Op.SLL] = (cpu, c, ci) => { cpu.regs[c.rd[ci]!] = cpu.regs[c.rs1[ci]!]! << (cpu.regs[c.rs2[ci]!]! & 31); done(cpu, c, ci); };
t[Op.SLT] = (cpu, c, ci) => { cpu.regs[c.rd[ci]!] = cpu.regs[c.rs1[ci]!]! < cpu.regs[c.rs2[ci]!]! ? 1 : 0; done(cpu, c, ci); };
t[Op.SLTU] = (cpu, c, ci) => { cpu.regs[c.rd[ci]!] = (cpu.regs[c.rs1[ci]!]! >>> 0) < (cpu.regs[c.rs2[ci]!]! >>> 0) ? 1 : 0; done(cpu, c, ci); };
t[Op.XOR] = (cpu, c, ci) => { cpu.regs[c.rd[ci]!] = cpu.regs[c.rs1[ci]!]! ^ cpu.regs[c.rs2[ci]!]!; done(cpu, c, ci); };
t[Op.SRL] = (cpu, c, ci) => { cpu.regs[c.rd[ci]!] = cpu.regs[c.rs1[ci]!]! >>> (cpu.regs[c.rs2[ci]!]! & 31); done(cpu, c, ci); };
t[Op.SRA] = (cpu, c, ci) => { cpu.regs[c.rd[ci]!] = cpu.regs[c.rs1[ci]!]! >> (cpu.regs[c.rs2[ci]!]! & 31); done(cpu, c, ci); };
t[Op.OR] = (cpu, c, ci) => { cpu.regs[c.rd[ci]!] = cpu.regs[c.rs1[ci]!]! | cpu.regs[c.rs2[ci]!]!; done(cpu, c, ci); };
t[Op.AND] = (cpu, c, ci) => { cpu.regs[c.rd[ci]!] = cpu.regs[c.rs1[ci]!]! & cpu.regs[c.rs2[ci]!]!; done(cpu, c, ci); };
t[Op.CSRRW] = (cpu, c, ci) => csr(cpu, c, ci, Op.CSRRW, cpu.regs[c.rs1[ci]!]!);
t[Op.CSRRS] = (cpu, c, ci) => csr(cpu, c, ci, Op.CSRRS, cpu.regs[c.rs1[ci]!]!);
t[Op.CSRRC] = (cpu, c, ci) => csr(cpu, c, ci, Op.CSRRC, cpu.regs[c.rs1[ci]!]!);
t[Op.CSRRWI] = (cpu, c, ci) => csr(cpu, c, ci, Op.CSRRWI, c.rs1[ci]!);
t[Op.CSRRSI] = (cpu, c, ci) => csr(cpu, c, ci, Op.CSRRSI, c.rs1[ci]!);
t[Op.CSRRCI] = (cpu, c, ci) => csr(cpu, c, ci, Op.CSRRCI, c.rs1[ci]!);
t[Op.ECALL] = (cpu) => fault(cpu, Cause.ECALL_M, 0);
t[Op.EBREAK] = (cpu) => {
  if (cpu.haltOnEbreak) {
    cpu.state = CpuState.HALTED;
    cpu.haltReason = HaltReason.EBREAK;
    cpu.stopAt = -1;
    return;
  }
  fault(cpu, Cause.BREAKPOINT, 0);
};
t[Op.MRET] = (cpu, c, ci) => {
  cpu.mret();
  cpu.cycles += c.cyc[ci]!;
  cpu.stopAt = cpu.calcStop();
};
t[Op.WFI] = (cpu, c, ci) => {
  done(cpu, c, ci);
  if (!cpu.wakePending && !(cpu.irqPending && cpu.mie !== 0)) cpu.state = CpuState.SLEEP;
  cpu.stopAt = -1;
};
t[Op.FENCE] = done;
t[Op.NOP] = done;
t[Op.ILLEGAL] = (cpu, c, ci) => fault(cpu, Cause.ILLEGAL, c.imm[ci]! >>> 0);

export const HANDLERS: readonly Handler[] = Object.freeze(t);

export function runB(cpu: Cpu, limit: number): number {
  const cache = cpu.bus.cache;
  const opA = cache.op;
  const handlers = HANDLERS;
  cpu.stopAt = cpu.calcStop();
  for (;;) {
    if (cpu.cycles >= cpu.stopAt) {
      if (cpu.state === CpuState.HALTED) return StopReason.HALTED;
      const rr = cpu.service(limit);
      if (rr >= 0) return rr;
    }
    const pc = cpu.pc;
    const ci = cpu.cacheIndex(pc);
    if (ci < 0) {
      cpu.raise(Cause.INSN_ACCESS, pc);
      cpu.stopAt = cpu.calcStop();
      continue;
    }
    let opv = opA[ci]!;
    if (opv === 0 || opv > 127) {
      if (opv === 0) {
        if (!cpu.decodeMiss(pc, ci)) {
          cpu.stopAt = cpu.calcStop();
          continue;
        }
        opv = opA[ci]!;
      }
      if (opv > 127) {
        if (pc !== cpu.bpSkipPc) {
          cpu.state = CpuState.HALTED;
          cpu.haltReason = HaltReason.BREAKPOINT;
          return StopReason.HALTED;
        }
        cpu.bpSkipPc = -1;
        opv &= 127;
      }
    }
    handlers[opv]!(cpu, cache, ci);
    if (cpu.state === CpuState.HALTED) return StopReason.HALTED;
  }
}
