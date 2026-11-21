// Dispatch variant A: one hot function with a `switch` over dense operation
// codes (ZADANI.md §5.7). The `case` labels are LITERAL numbers on purpose: V8
// compiles a switch to a jump table only for literal labels. test/ops-literals.test.ts
// verifies that each label equals `Op.<NAME>` from ops.ts.
//
// Locals (`pc`, `cycles`, `stopAt`) are synchronized with the Cpu object around
// every call into slow paths (traps, CSRs, peripherals, scheduler).
import { BusStatus } from '../bus/bus';
import { FLASH_ENTRIES } from '../bus/decodeCache';
import { FLASH_BASE, FLASH_SIZE, RAM_BASE, RAM_SIZE } from '../bus/memmap';
import { Cause } from './csr';
import { CpuState, HaltReason, StopReason } from './cpu';
import type { Cpu } from './cpu';

export function runA(cpu: Cpu, limit: number): number {
  const bus = cpu.bus;
  const cache = bus.cache;
  const regs = cpu.regs;
  const opA = cache.op;
  const rdA = cache.rd;
  const rs1A = cache.rs1;
  const rs2A = cache.rs2;
  const immA = cache.imm;
  const lenA = cache.len;
  const cycA = cache.cyc;
  const cyc2A = cache.cyc2;
  const ram8 = bus.ram8;
  const ram16 = bus.ram16;
  const ram32 = bus.ram32;
  const fl8 = bus.flash8;
  const fl16 = bus.flash16;
  const fl32 = bus.flash32;
  // With a watch hook active all SRAM accesses use the slow path (zero fast-path span).
  const span = bus.watch ? 0 : RAM_SIZE;

  let pc = cpu.pc;
  let cycles = cpu.cycles;
  let stopAt = cpu.calcStop();

  for (;;) {
    if (cycles >= stopAt) {
      cpu.pc = pc;
      cpu.cycles = cycles;
      const r = cpu.service(limit);
      pc = cpu.pc;
      cycles = cpu.cycles;
      if (r >= 0) return r;
      stopAt = cpu.stopAt;
    }

    // --- locate the cache entry of the instruction at pc
    let ci: number;
    if (pc < FLASH_SIZE) ci = pc >> 1;
    else if (((pc - FLASH_BASE) >>> 0) < FLASH_SIZE) ci = (pc & (FLASH_SIZE - 1)) >> 1;
    else if (((pc - RAM_BASE) >>> 0) < RAM_SIZE) ci = FLASH_ENTRIES + ((pc & (RAM_SIZE - 1)) >> 1);
    else {
      // not executable (A-030)
      cpu.pc = pc;
      cpu.cycles = cycles;
      cpu.raise(Cause.INSN_ACCESS, pc);
      pc = cpu.pc;
      cycles = cpu.cycles;
      stopAt = cpu.calcStop();
      continue;
    }

    let opv = opA[ci]!;
    if (opv === 0 || opv > 127) {
      if (opv === 0) {
        cpu.pc = pc;
        cpu.cycles = cycles;
        if (!cpu.decodeMiss(pc, ci)) {
          pc = cpu.pc;
          cycles = cpu.cycles;
          stopAt = cpu.calcStop();
          continue;
        }
        opv = opA[ci]!;
      }
      if (opv > 127) {
        if (pc !== cpu.bpSkipPc) {
          cpu.pc = pc;
          cpu.cycles = cycles;
          cpu.state = CpuState.HALTED;
          cpu.haltReason = HaltReason.BREAKPOINT;
          return StopReason.HALTED;
        }
        cpu.bpSkipPc = -1;
        opv &= 127;
      }
    }

    let next = pc + lenA[ci]!;
    let cyc = cycA[ci]!;

    switch (opv) {
      case 1: // LUI
        regs[rdA[ci]!] = immA[ci]!;
        break;
      case 2: // AUIPC
        regs[rdA[ci]!] = (pc + immA[ci]!) | 0;
        break;
      case 3: // JAL
        regs[rdA[ci]!] = next | 0;
        next = (pc + immA[ci]!) >>> 0;
        break;
      case 4: { // JALR (target computed before rd is written: rd may equal rs1)
        const t = ((regs[rs1A[ci]!]! + immA[ci]!) & ~1) >>> 0;
        regs[rdA[ci]!] = next | 0;
        next = t;
        break;
      }
      case 5: // BEQ
        if (regs[rs1A[ci]!]! === regs[rs2A[ci]!]!) {
          next = (pc + immA[ci]!) >>> 0;
          cyc = cyc2A[ci]!;
        }
        break;
      case 6: // BNE
        if (regs[rs1A[ci]!]! !== regs[rs2A[ci]!]!) {
          next = (pc + immA[ci]!) >>> 0;
          cyc = cyc2A[ci]!;
        }
        break;
      case 7: // BLT
        if (regs[rs1A[ci]!]! < regs[rs2A[ci]!]!) {
          next = (pc + immA[ci]!) >>> 0;
          cyc = cyc2A[ci]!;
        }
        break;
      case 8: // BGE
        if (regs[rs1A[ci]!]! >= regs[rs2A[ci]!]!) {
          next = (pc + immA[ci]!) >>> 0;
          cyc = cyc2A[ci]!;
        }
        break;
      case 9: // BLTU
        if ((regs[rs1A[ci]!]! >>> 0) < (regs[rs2A[ci]!]! >>> 0)) {
          next = (pc + immA[ci]!) >>> 0;
          cyc = cyc2A[ci]!;
        }
        break;
      case 10: // BGEU
        if ((regs[rs1A[ci]!]! >>> 0) >= (regs[rs2A[ci]!]! >>> 0)) {
          next = (pc + immA[ci]!) >>> 0;
          cyc = cyc2A[ci]!;
        }
        break;

      // ---------------------------------------------------------- loads
      case 11: { // LB
        const a = (regs[rs1A[ci]!]! + immA[ci]!) | 0;
        const ro = (a - RAM_BASE) >>> 0;
        let v: number;
        if (ro < span) v = (ram8[ro]! << 24) >> 24;
        else if ((a >>> 0) < FLASH_SIZE) v = (fl8[a]! << 24) >> 24;
        else if (((a - FLASH_BASE) >>> 0) < FLASH_SIZE) v = (fl8[a & (FLASH_SIZE - 1)]! << 24) >> 24;
        else {
          cpu.pc = pc;
          cpu.cycles = cycles;
          v = bus.read(a >>> 0, 1);
          if (bus.status !== BusStatus.OK) {
            if (bus.status === BusStatus.NEED_SYNC) return StopReason.NEED_SYNC; // instruction not executed, pc unchanged
            cpu.raise(Cause.LOAD_ACCESS, a >>> 0);
            pc = cpu.pc;
            cycles = cpu.cycles;
            stopAt = cpu.calcStop();
            continue;
          }
          v = (v << 24) >> 24;
          stopAt = cpu.calcStop();
        }
        regs[rdA[ci]!] = v;
        break;
      }
      case 12: { // LH
        const a = (regs[rs1A[ci]!]! + immA[ci]!) | 0;
        if ((a & 1) !== 0) {
          cpu.pc = pc;
          cpu.cycles = cycles;
          cpu.raise(Cause.LOAD_MISALIGNED, a >>> 0);
          pc = cpu.pc;
          cycles = cpu.cycles;
          stopAt = cpu.calcStop();
          continue;
        }
        const ro = (a - RAM_BASE) >>> 0;
        let v: number;
        if (ro < span) v = (ram16[ro >> 1]! << 16) >> 16;
        else if ((a >>> 0) < FLASH_SIZE) v = (fl16[a >> 1]! << 16) >> 16;
        else if (((a - FLASH_BASE) >>> 0) < FLASH_SIZE) v = (fl16[(a & (FLASH_SIZE - 1)) >> 1]! << 16) >> 16;
        else {
          cpu.pc = pc;
          cpu.cycles = cycles;
          v = bus.read(a >>> 0, 2);
          if (bus.status !== BusStatus.OK) {
            if (bus.status === BusStatus.NEED_SYNC) return StopReason.NEED_SYNC; // instruction not executed, pc unchanged
            cpu.raise(Cause.LOAD_ACCESS, a >>> 0);
            pc = cpu.pc;
            cycles = cpu.cycles;
            stopAt = cpu.calcStop();
            continue;
          }
          v = (v << 16) >> 16;
          stopAt = cpu.calcStop();
        }
        regs[rdA[ci]!] = v;
        break;
      }
      case 13: { // LW
        const a = (regs[rs1A[ci]!]! + immA[ci]!) | 0;
        if ((a & 3) !== 0) {
          cpu.pc = pc;
          cpu.cycles = cycles;
          cpu.raise(Cause.LOAD_MISALIGNED, a >>> 0);
          pc = cpu.pc;
          cycles = cpu.cycles;
          stopAt = cpu.calcStop();
          continue;
        }
        const ro = (a - RAM_BASE) >>> 0;
        let v: number;
        if (ro < span) v = ram32[ro >> 2]! | 0;
        else if ((a >>> 0) < FLASH_SIZE) v = fl32[a >> 2]! | 0;
        else if (((a - FLASH_BASE) >>> 0) < FLASH_SIZE) v = fl32[(a & (FLASH_SIZE - 1)) >> 2]! | 0;
        else {
          cpu.pc = pc;
          cpu.cycles = cycles;
          v = bus.read(a >>> 0, 4);
          if (bus.status !== BusStatus.OK) {
            if (bus.status === BusStatus.NEED_SYNC) return StopReason.NEED_SYNC; // instruction not executed, pc unchanged
            cpu.raise(Cause.LOAD_ACCESS, a >>> 0);
            pc = cpu.pc;
            cycles = cpu.cycles;
            stopAt = cpu.calcStop();
            continue;
          }
          v |= 0;
          stopAt = cpu.calcStop();
        }
        regs[rdA[ci]!] = v;
        break;
      }
      case 14: { // LBU
        const a = (regs[rs1A[ci]!]! + immA[ci]!) | 0;
        const ro = (a - RAM_BASE) >>> 0;
        let v: number;
        if (ro < span) v = ram8[ro]!;
        else if ((a >>> 0) < FLASH_SIZE) v = fl8[a]!;
        else if (((a - FLASH_BASE) >>> 0) < FLASH_SIZE) v = fl8[a & (FLASH_SIZE - 1)]!;
        else {
          cpu.pc = pc;
          cpu.cycles = cycles;
          v = bus.read(a >>> 0, 1);
          if (bus.status !== BusStatus.OK) {
            if (bus.status === BusStatus.NEED_SYNC) return StopReason.NEED_SYNC; // instruction not executed, pc unchanged
            cpu.raise(Cause.LOAD_ACCESS, a >>> 0);
            pc = cpu.pc;
            cycles = cpu.cycles;
            stopAt = cpu.calcStop();
            continue;
          }
          stopAt = cpu.calcStop();
        }
        regs[rdA[ci]!] = v;
        break;
      }
      case 15: { // LHU
        const a = (regs[rs1A[ci]!]! + immA[ci]!) | 0;
        if ((a & 1) !== 0) {
          cpu.pc = pc;
          cpu.cycles = cycles;
          cpu.raise(Cause.LOAD_MISALIGNED, a >>> 0);
          pc = cpu.pc;
          cycles = cpu.cycles;
          stopAt = cpu.calcStop();
          continue;
        }
        const ro = (a - RAM_BASE) >>> 0;
        let v: number;
        if (ro < span) v = ram16[ro >> 1]!;
        else if ((a >>> 0) < FLASH_SIZE) v = fl16[a >> 1]!;
        else if (((a - FLASH_BASE) >>> 0) < FLASH_SIZE) v = fl16[(a & (FLASH_SIZE - 1)) >> 1]!;
        else {
          cpu.pc = pc;
          cpu.cycles = cycles;
          v = bus.read(a >>> 0, 2);
          if (bus.status !== BusStatus.OK) {
            if (bus.status === BusStatus.NEED_SYNC) return StopReason.NEED_SYNC; // instruction not executed, pc unchanged
            cpu.raise(Cause.LOAD_ACCESS, a >>> 0);
            pc = cpu.pc;
            cycles = cpu.cycles;
            stopAt = cpu.calcStop();
            continue;
          }
          stopAt = cpu.calcStop();
        }
        regs[rdA[ci]!] = v;
        break;
      }

      // --------------------------------------------------------- stores
      // A store into SRAM drops the decoded entries it may overlap: [off−2, off+w)
      // aligned to 2 (ZADANI.md §5.6): entries e−1 … e+(w>>1) where e = FLASH_ENTRIES + (off >> 1).
      case 16: { // SB
        const a = (regs[rs1A[ci]!]! + immA[ci]!) | 0;
        const ro = (a - RAM_BASE) >>> 0;
        if (ro < span) {
          ram8[ro] = regs[rs2A[ci]!]!;
          const e = FLASH_ENTRIES + (ro >> 1);
          opA[e] = 0;
          if (ro > 0) opA[e - 1] = 0;
        } else {
          cpu.pc = pc;
          cpu.cycles = cycles;
          bus.write(a >>> 0, 1, regs[rs2A[ci]!]! & 0xff);
          if (bus.status !== BusStatus.OK) {
            cpu.raise(Cause.STORE_ACCESS, a >>> 0);
            pc = cpu.pc;
            cycles = cpu.cycles;
            stopAt = cpu.calcStop();
            continue;
          }
          stopAt = cpu.calcStop();
        }
        break;
      }
      case 17: { // SH
        const a = (regs[rs1A[ci]!]! + immA[ci]!) | 0;
        if ((a & 1) !== 0) {
          cpu.pc = pc;
          cpu.cycles = cycles;
          cpu.raise(Cause.STORE_MISALIGNED, a >>> 0);
          pc = cpu.pc;
          cycles = cpu.cycles;
          stopAt = cpu.calcStop();
          continue;
        }
        const ro = (a - RAM_BASE) >>> 0;
        if (ro < span) {
          ram16[ro >> 1] = regs[rs2A[ci]!]!;
          const e = FLASH_ENTRIES + (ro >> 1);
          opA[e] = 0;
          if (ro > 0) opA[e - 1] = 0;
        } else {
          cpu.pc = pc;
          cpu.cycles = cycles;
          bus.write(a >>> 0, 2, regs[rs2A[ci]!]! & 0xffff);
          if (bus.status !== BusStatus.OK) {
            cpu.raise(Cause.STORE_ACCESS, a >>> 0);
            pc = cpu.pc;
            cycles = cpu.cycles;
            stopAt = cpu.calcStop();
            continue;
          }
          stopAt = cpu.calcStop();
        }
        break;
      }
      case 18: { // SW
        const a = (regs[rs1A[ci]!]! + immA[ci]!) | 0;
        if ((a & 3) !== 0) {
          cpu.pc = pc;
          cpu.cycles = cycles;
          cpu.raise(Cause.STORE_MISALIGNED, a >>> 0);
          pc = cpu.pc;
          cycles = cpu.cycles;
          stopAt = cpu.calcStop();
          continue;
        }
        const ro = (a - RAM_BASE) >>> 0;
        if (ro < span) {
          ram32[ro >> 2] = regs[rs2A[ci]!]!;
          const e = FLASH_ENTRIES + (ro >> 1);
          opA[e] = 0;
          opA[e + 1] = 0;
          if (ro > 0) opA[e - 1] = 0;
        } else {
          cpu.pc = pc;
          cpu.cycles = cycles;
          bus.write(a >>> 0, 4, regs[rs2A[ci]!]!);
          if (bus.status !== BusStatus.OK) {
            cpu.raise(Cause.STORE_ACCESS, a >>> 0);
            pc = cpu.pc;
            cycles = cpu.cycles;
            stopAt = cpu.calcStop();
            continue;
          }
          stopAt = cpu.calcStop();
        }
        break;
      }

      // ------------------------------------------------------- ALU, imm
      case 19: // ADDI
        regs[rdA[ci]!] = (regs[rs1A[ci]!]! + immA[ci]!) | 0;
        break;
      case 20: // SLTI
        regs[rdA[ci]!] = regs[rs1A[ci]!]! < immA[ci]! ? 1 : 0;
        break;
      case 21: // SLTIU (imm is sign-extended, then compared unsigned)
        regs[rdA[ci]!] = (regs[rs1A[ci]!]! >>> 0) < (immA[ci]! >>> 0) ? 1 : 0;
        break;
      case 22: // XORI
        regs[rdA[ci]!] = regs[rs1A[ci]!]! ^ immA[ci]!;
        break;
      case 23: // ORI
        regs[rdA[ci]!] = regs[rs1A[ci]!]! | immA[ci]!;
        break;
      case 24: // ANDI
        regs[rdA[ci]!] = regs[rs1A[ci]!]! & immA[ci]!;
        break;
      case 25: // SLLI
        regs[rdA[ci]!] = regs[rs1A[ci]!]! << immA[ci]!;
        break;
      case 26: // SRLI
        regs[rdA[ci]!] = regs[rs1A[ci]!]! >>> immA[ci]!;
        break;
      case 27: // SRAI
        regs[rdA[ci]!] = regs[rs1A[ci]!]! >> immA[ci]!;
        break;

      // ------------------------------------------------------- ALU, reg
      case 28: // ADD
        regs[rdA[ci]!] = (regs[rs1A[ci]!]! + regs[rs2A[ci]!]!) | 0;
        break;
      case 29: // SUB
        regs[rdA[ci]!] = (regs[rs1A[ci]!]! - regs[rs2A[ci]!]!) | 0;
        break;
      case 30: // SLL
        regs[rdA[ci]!] = regs[rs1A[ci]!]! << (regs[rs2A[ci]!]! & 31);
        break;
      case 31: // SLT
        regs[rdA[ci]!] = regs[rs1A[ci]!]! < regs[rs2A[ci]!]! ? 1 : 0;
        break;
      case 32: // SLTU
        regs[rdA[ci]!] = (regs[rs1A[ci]!]! >>> 0) < (regs[rs2A[ci]!]! >>> 0) ? 1 : 0;
        break;
      case 33: // XOR
        regs[rdA[ci]!] = regs[rs1A[ci]!]! ^ regs[rs2A[ci]!]!;
        break;
      case 34: // SRL
        regs[rdA[ci]!] = regs[rs1A[ci]!]! >>> (regs[rs2A[ci]!]! & 31);
        break;
      case 35: // SRA
        regs[rdA[ci]!] = regs[rs1A[ci]!]! >> (regs[rs2A[ci]!]! & 31);
        break;
      case 36: // OR
        regs[rdA[ci]!] = regs[rs1A[ci]!]! | regs[rs2A[ci]!]!;
        break;
      case 37: // AND
        regs[rdA[ci]!] = regs[rs1A[ci]!]! & regs[rs2A[ci]!]!;
        break;

      // ------------------------------------------------------------ CSR
      case 38: // CSRRW
      case 39: // CSRRS
      case 40: { // CSRRC
        cpu.pc = pc;
        cpu.cycles = cycles;
        if (!cpu.execCsr(opv, immA[ci]!, regs[rs1A[ci]!]!, rs2A[ci]!, rdA[ci]!)) {
          cpu.raise(Cause.ILLEGAL, cpu.csrInsnBits(ci));
          pc = cpu.pc;
          cycles = cpu.cycles;
          stopAt = cpu.calcStop();
          continue;
        }
        stopAt = cpu.calcStop();
        break;
      }
      case 41: // CSRRWI
      case 42: // CSRRSI
      case 43: { // CSRRCI
        cpu.pc = pc;
        cpu.cycles = cycles;
        if (!cpu.execCsr(opv, immA[ci]!, rs1A[ci]!, rs2A[ci]!, rdA[ci]!)) {
          cpu.raise(Cause.ILLEGAL, cpu.csrInsnBits(ci));
          pc = cpu.pc;
          cycles = cpu.cycles;
          stopAt = cpu.calcStop();
          continue;
        }
        stopAt = cpu.calcStop();
        break;
      }

      // --------------------------------------------------------- system
      case 44: // ECALL
        cpu.pc = pc;
        cpu.cycles = cycles;
        cpu.raise(Cause.ECALL_M, 0);
        pc = cpu.pc;
        cycles = cpu.cycles;
        stopAt = cpu.calcStop();
        continue;
      case 45: // EBREAK
        cpu.pc = pc;
        cpu.cycles = cycles;
        if (cpu.haltOnEbreak) {
          cpu.state = CpuState.HALTED;
          cpu.haltReason = HaltReason.EBREAK;
          return StopReason.HALTED;
        }
        cpu.raise(Cause.BREAKPOINT, 0);
        pc = cpu.pc;
        cycles = cpu.cycles;
        stopAt = cpu.calcStop();
        continue;
      case 46: // MRET
        cpu.pc = pc;
        cpu.mret();
        next = cpu.pc;
        stopAt = cpu.calcStop();
        break;
      case 47: // WFI: completes at once when a wake-up condition already exists
        pc = next;
        cycles += cyc;
        cpu.pc = pc;
        cpu.cycles = cycles;
        if (!cpu.wakePending && !(cpu.irqPending && cpu.mie !== 0)) cpu.state = CpuState.SLEEP;
        stopAt = -1; // visit service(): it handles sleep and pending interrupts
        continue;
      case 48: // FENCE
      case 49: // NOP (HINT)
        break;
      case 50: // ILLEGAL
        cpu.pc = pc;
        cpu.cycles = cycles;
        cpu.raise(Cause.ILLEGAL, immA[ci]! >>> 0);
        pc = cpu.pc;
        cycles = cpu.cycles;
        stopAt = cpu.calcStop();
        continue;
      default:
        throw new Error(`corrupt decode cache: op ${opv} at 0x${pc.toString(16)}`);
    }

    pc = next;
    cycles += cyc;
  }
}
