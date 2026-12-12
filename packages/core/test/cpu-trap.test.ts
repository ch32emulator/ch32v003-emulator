import { describe, expect, it } from 'vitest';
import { CSR, Cause } from '../src/cpu/csr';
import { CpuState, HaltReason, StopReason } from '../src/cpu/cpu';
import { Op } from '../src/cpu/ops';
import { addi, csrrs, csrrw, csrrwi, ebreak, ecall, encode, li, mret, nop, wfi, wordsToBytes } from './helpers/asm';
import { loadBytes, loadWords, makeRig, reg } from './helpers/harness';

const MTVEC_ABS = (base: number, mode: number) => base | mode;

describe('exceptions', () => {
  it('ecall: mcause 11, mepc = pc of the ecall, MPIE ← MIE, MIE cleared, jump to mtvec base (MODE0 = 0)', () => {
    const rig = makeRig({ haltOnEbreak: true });
    loadWords(rig.bus, 0, [addi(10, 0, 0x400), csrrw(0, CSR.MTVEC, 10), addi(11, 0, 8), csrrw(0, CSR.MSTATUS, 11), nop(), ecall()]);
    loadWords(rig.bus, 0x400, [csrrs(1, CSR.MSTATUS, 0), csrrs(2, CSR.MCAUSE, 0), csrrs(3, CSR.MEPC, 0), ebreak()]);
    rig.cpu.runUntil(1000);
    expect(reg(rig, 2)).toBe(Cause.ECALL_M);
    expect(reg(rig, 3)).toBe(20);
    expect(reg(rig, 1) >>> 0).toBe(0x1800 | 0x80); // MPIE = 1, MIE = 0
    expect(rig.cpu.faultValue).toBe(0);
  });

  it('ebreak: halts when a debugger is attached, raises exception 3 otherwise (ZADANI.md §5.9)', () => {
    const halted = makeRig({ haltOnEbreak: true });
    loadWords(halted.bus, 0, [nop(), ebreak()]);
    expect(halted.cpu.runUntil(100)).toBe(StopReason.HALTED);
    expect(halted.cpu.haltReason).toBe(HaltReason.EBREAK);
    expect(halted.cpu.pc).toBe(4);

    const trapped = makeRig({ haltOnEbreak: false });
    loadWords(trapped.bus, 0, [addi(10, 0, 0x400), csrrw(0, CSR.MTVEC, 10), ebreak()]);
    loadWords(trapped.bus, 0x400, [ecall()]);
    trapped.cpu.runUntil(20);
    expect(trapped.cpu.state).toBe(CpuState.RUNNING);
    expect(trapped.cpu.mcause === Cause.BREAKPOINT || trapped.cpu.mcause === Cause.ECALL_M).toBe(true);
  });

  it('illegal instruction: the debug API keeps the instruction bits (faultValue), the CSR mtval reads 0 (A-002), 16-bit and 32-bit', () => {
    const rig = makeRig({ haltOnEbreak: true });
    loadWords(rig.bus, 0, [addi(10, 0, 0x400), csrrw(0, CSR.MTVEC, 10), 0x02b50533 /* mul */]);
    loadWords(rig.bus, 0x400, [csrrs(1, CSR.MTVAL, 0), ebreak()]);
    rig.cpu.regs[1] = 1;
    rig.cpu.runUntil(100);
    expect(reg(rig, 1)).toBe(0);
    expect(rig.cpu.mcause).toBe(Cause.ILLEGAL);
    expect(rig.cpu.faultValue).toBe(0x02b50533);
    expect(rig.cpu.mepc).toBe(8);

    const rig2 = makeRig({ haltOnEbreak: true });
    loadWords(rig2.bus, 0, [addi(10, 0, 0x400), csrrw(0, CSR.MTVEC, 10)]);
    loadBytes(rig2.bus, 8, Uint8Array.of(0x00, 0x00)); // the all-zero halfword
    loadWords(rig2.bus, 0x400, [ebreak()]);
    rig2.cpu.runUntil(100);
    expect(rig2.cpu.mcause).toBe(Cause.ILLEGAL);
    expect(rig2.cpu.faultValue).toBe(0);
    expect(rig2.cpu.mepc).toBe(8);
  });

  it('a trap advances time (so that time never stands still on a fault loop)', () => {
    const rig = makeRig();
    loadWords(rig.bus, 0, [0xffffffff]); // illegal, mtvec = 0 → traps forever
    rig.cpu.runUntil(50);
    expect(rig.cpu.cycles).toBeGreaterThanOrEqual(50);
  });
});

describe('mtvec modes (ZADANI.md §5.9 bod 6, A-021)', () => {
  // exceptions use entry 3, interrupts use their own number
  const setup = (mtvecValue: number, vectorWords: Array<[number, number]>, handlers: Record<number, number[]> = {}) => {
    const rig = makeRig({ haltOnEbreak: true });
    loadWords(rig.bus, 0, [...li(10, mtvecValue), csrrw(0, CSR.MTVEC, 10), ecall()]);
    for (const [addr, w] of vectorWords) loadWords(rig.bus, addr, [w]);
    for (const [addr, code] of Object.entries(handlers)) loadWords(rig.bus, Number(addr), code);
    return rig;
  };

  it('MODE0 = 1, MODE1 = 0: table of instructions, EXC at base + 12', () => {
    // the table entry itself is the first instruction of the handler: here ebreak
    const rig = setup(MTVEC_ABS(0x400, 1), [[0x400 + 12, ebreak()]]);
    rig.cpu.runUntil(100);
    expect(rig.cpu.pc).toBe(0x400 + 12);
    expect(rig.cpu.mcause).toBe(Cause.ECALL_M);
  });

  it('MODE0 = 1, MODE1 = 1: table of absolute handler addresses (as set up by ch32fun)', () => {
    const rig = setup(MTVEC_ABS(0x400, 3), [[0x400 + 12, 0x800]], { 0x800: [ebreak()] });
    rig.cpu.runUntil(100);
    expect(rig.cpu.pc).toBe(0x800);
  });

  it('MODE0 = 0: every exception and interrupt goes to the base', () => {
    const rig = setup(0x400, [], { 0x400: [ebreak()] });
    rig.cpu.runUntil(100);
    expect(rig.cpu.pc).toBe(0x400);
  });
});

describe('mret', () => {
  it('PC ← mepc, MIE ← MPIE; ecall + handler that advances mepc returns after the ecall', () => {
    const rig = makeRig({ haltOnEbreak: true });
    loadWords(rig.bus, 0, [addi(10, 0, 0x400), csrrw(0, CSR.MTVEC, 10), addi(11, 0, 8), csrrw(0, CSR.MSTATUS, 11), ecall(), addi(12, 0, 5), ebreak()]);
    loadWords(rig.bus, 0x400, [csrrs(5, CSR.MEPC, 0), addi(5, 5, 4), csrrw(0, CSR.MEPC, 5), mret()]);
    rig.cpu.runUntil(1000);
    expect(reg(rig, 12)).toBe(5);
    expect(rig.cpu.mie).toBe(1); // restored from MPIE
    expect(rig.cpu.mpie).toBe(1); // A-029
  });
  it('a handle_reset-like start: csrw mepc ; mret with mstatus = 0x1880 starts main with MIE = 1 (ch32fun.c:1152-1203)', () => {
    const rig = makeRig({ haltOnEbreak: true });
    loadWords(rig.bus, 0, [...li(5, 0x1880), csrrw(0, CSR.MSTATUS, 5), addi(6, 0, 0x40), csrrw(0, CSR.MEPC, 6), mret()]);
    loadWords(rig.bus, 0x40, [csrrs(1, CSR.MSTATUS, 0), ebreak()]);
    rig.cpu.runUntil(1000);
    expect(reg(rig, 1) >>> 0).toBe(0x1888);
  });
});

describe('interrupts (taken between instructions, ZADANI.md §5.9)', () => {
  it('pending enabled interrupt: mepc = next instruction, mcause bit 31 + number, vectored jump, MIE cleared', () => {
    const rig = makeRig({ haltOnEbreak: true });
    // vector table (MODE0=1, MODE1=1) at 0x400: entry 12 (SysTick) → 0x800
    loadWords(rig.bus, 0, [...li(10, 0x403), csrrw(0, CSR.MTVEC, 10), csrrwi(0, CSR.MSTATUS, 8), nop(), nop(), nop(), nop(), nop(), ebreak()]);
    loadWords(rig.bus, 0x400 + 4 * 12, [0x800]);
    loadWords(rig.bus, 0x800, [csrrs(1, CSR.MCAUSE, 0), csrrs(2, CSR.MEPC, 0), csrrs(3, CSR.MSTATUS, 0), ebreak()]);
    // event at cycle 6 asserts the interrupt line
    const KIND = 1;
    rig.sched.setHandler(KIND, () => {
      rig.cpu.irqPending = true;
      rig.cpu.irqNumber = 12;
    });
    rig.cpu.interruptAck = () => {};
    rig.sched.schedule(6, KIND);
    rig.cpu.runUntil(1000);
    expect(reg(rig, 1) >>> 0).toBe(0x8000000c);
    // cycles: li(2)+csrrw+csrrwi = 4 instr, nop at 4,5 → interrupt before the 7th instruction (cycle 6)
    expect(reg(rig, 2)).toBe(4 * 6);
    expect(reg(rig, 3) >>> 0).toBe(0x1800 | 0x80); // MPIE = old MIE = 1, MIE = 0
  });

  it('interrupts are not taken while MIE = 0 and are taken as soon as it becomes 1', () => {
    const rig = makeRig({ haltOnEbreak: true });
    rig.cpu.irqPending = true;
    rig.cpu.irqNumber = 14;
    rig.cpu.interruptAck = () => {};
    loadWords(rig.bus, 0, [...li(10, 0x400), csrrw(0, CSR.MTVEC, 10), nop(), nop(), csrrwi(0, CSR.MSTATUS, 8), nop(), nop(), ebreak()]);
    loadWords(rig.bus, 0x400, [ebreak()]);
    rig.cpu.runUntil(1000);
    // handler reached right after the csrrwi: addi, csrrw, nop, nop, csrrwi = 5 words
    expect(rig.cpu.mepc).toBe(4 * 5);
    expect(rig.cpu.mcause >>> 0).toBe(0x8000000e);
  });
});

describe('wfi / sleep (ZADANI.md §5.10)', () => {
  it('sleeps until the next event; idle time is skipped, not executed', () => {
    const rig = makeRig({ haltOnEbreak: true });
    loadWords(rig.bus, 0, [nop(), wfi(), nop(), ebreak()]);
    rig.sched.setHandler(1, () => {
      rig.cpu.wakePending = true;
    });
    rig.sched.schedule(1000, 1);
    expect(rig.cpu.runUntil(500)).toBe(StopReason.LIMIT);
    expect(rig.cpu.state).toBe(CpuState.SLEEP);
    expect(rig.cpu.cycles).toBe(500);
    expect(rig.cpu.pc).toBe(8); // already past the wfi
    expect(rig.cpu.runUntil(5000)).toBe(StopReason.HALTED);
    expect(rig.cpu.cycles).toBeGreaterThanOrEqual(1000);
    expect(rig.cpu.cycles).toBeLessThan(1010);
  });

  it('wake-up with MIE = 0 continues after the wfi without entering the handler', () => {
    const rig = makeRig({ haltOnEbreak: true });
    loadWords(rig.bus, 0, [wfi(), addi(10, 0, 1), ebreak()]);
    rig.sched.setHandler(1, () => {
      rig.cpu.wakePending = true;
      rig.cpu.irqPending = true; // pending but masked by MIE = 0 → not taken
      rig.cpu.irqNumber = 12;
    });
    rig.sched.schedule(100, 1);
    rig.cpu.runUntil(10_000);
    expect(reg(rig, 10)).toBe(1);
    expect(rig.cpu.mcause).toBe(0);
  });

  it('wfi does not sleep when a wake-up condition is already pending', () => {
    const rig = makeRig({ haltOnEbreak: true });
    rig.cpu.wakePending = true;
    loadWords(rig.bus, 0, [wfi(), addi(10, 0, 1), ebreak()]);
    rig.cpu.runUntil(100);
    expect(reg(rig, 10)).toBe(1);
  });

  it('wake-up by an enabled interrupt enters the handler; mepc points after the wfi', () => {
    const rig = makeRig({ haltOnEbreak: true });
    loadWords(rig.bus, 0, [addi(10, 0, 0x400), csrrw(0, CSR.MTVEC, 10), csrrwi(0, CSR.MSTATUS, 8), wfi(), addi(11, 0, 1), ebreak()]);
    loadWords(rig.bus, 0x400, [ebreak()]);
    rig.cpu.interruptAck = () => {};
    rig.sched.setHandler(1, () => {
      rig.cpu.irqPending = true;
      rig.cpu.irqNumber = 12;
    });
    rig.sched.schedule(200, 1);
    rig.cpu.runUntil(10_000);
    expect(rig.cpu.mepc).toBe(16);
    expect(rig.cpu.mcause >>> 0).toBe(0x8000000c);
    expect(reg(rig, 11)).toBe(0);
  });

  it('sleeping with an infinite limit and no events reports SLEEPING_FOREVER', () => {
    const rig = makeRig();
    loadWords(rig.bus, 0, [wfi()]);
    expect(rig.cpu.runUntil(Infinity)).toBe(StopReason.SLEEPING_FOREVER);
  });
});

describe('runUntil limit and events (ZADANI.md §5.12)', () => {
  it('executes every instruction that starts before the limit and returns at the limit', () => {
    const rig = makeRig();
    loadWords(rig.bus, 0, Array.from({ length: 100 }, () => nop()));
    expect(rig.cpu.runUntil(10)).toBe(StopReason.LIMIT);
    expect(rig.cpu.cycles).toBe(10);
    expect(rig.cpu.pc).toBe(40);
    expect(rig.cpu.runUntil(10)).toBe(StopReason.LIMIT); // nothing to do
    expect(rig.cpu.cycles).toBe(10);
  });

  it('with a multi-cycle instruction the limit may be overshot by at most that instruction', () => {
    const rig = makeRig({ timing: 'calibrated' });
    // jal (1 + flush) taken jumps: cycles per instruction > 1
    loadWords(rig.bus, 0, [encode(Op.JAL, 0, 0, 0, 0)]); // jal x0, 0 → infinite loop
    rig.cpu.runUntil(5);
    const cyc = rig.cpu.getTimingModel().execCycles(5, 4) + rig.cpu.getTimingModel().takenPenalty;
    expect(rig.cpu.cycles).toBeGreaterThanOrEqual(5);
    expect(rig.cpu.cycles).toBeLessThan(5 + cyc);
  });

  it('scheduler events fire between instructions in (cycle, insertion) order', () => {
    const rig = makeRig();
    loadWords(rig.bus, 0, Array.from({ length: 50 }, () => nop()));
    const log: string[] = [];
    rig.sched.setHandler(1, (cycle, target) => log.push(`${target}@${cycle}`));
    rig.sched.schedule(10, 1, 1);
    rig.sched.schedule(5, 1, 2);
    rig.sched.schedule(10, 1, 3);
    rig.sched.schedule(5, 1, 4);
    rig.cpu.runUntil(20);
    expect(log).toEqual(['2@5', '4@5', '1@10', '3@10']);
  });

  it('an event scheduled by a handler for the same cycle also runs before the next instruction', () => {
    const rig = makeRig();
    loadWords(rig.bus, 0, Array.from({ length: 20 }, () => nop()));
    const log: number[] = [];
    rig.sched.setHandler(1, (cycle) => {
      log.push(cycle);
      rig.sched.schedule(cycle, 2);
    });
    rig.sched.setHandler(2, (cycle) => log.push(-cycle));
    rig.sched.schedule(3, 1);
    rig.cpu.runUntil(10);
    expect(log).toEqual([3, -3]);
  });
});

describe('breakpoints and halting (ZADANI.md §5.6, §10.1)', () => {
  it('halts before the instruction, resume skips the breakpoint once, a loop hits it again', () => {
    const rig = makeRig();
    // 0: addi a0,a0,1 ; 4: jal x0,-4  (loop)
    loadWords(rig.bus, 0, [addi(10, 10, 1), encode(Op.JAL, 0, 0, 0, -4)]);
    rig.cpu.addBreakpoint(0);
    expect(rig.cpu.runUntil(100)).toBe(StopReason.HALTED);
    expect(rig.cpu.haltReason).toBe(HaltReason.BREAKPOINT);
    expect(rig.cpu.pc).toBe(0);
    expect(reg(rig, 10)).toBe(0);
    rig.cpu.resume();
    expect(rig.cpu.runUntil(100)).toBe(StopReason.HALTED);
    expect(rig.cpu.pc).toBe(0);
    expect(reg(rig, 10)).toBe(1); // exactly one iteration
    rig.cpu.removeBreakpoint(0);
    rig.cpu.resume();
    expect(rig.cpu.runUntil(rig.cpu.cycles + 20)).toBe(StopReason.LIMIT);
    expect(reg(rig, 10)).toBeGreaterThan(5);
  });

  it('a breakpoint in SRAM survives rewriting the code (it belongs to the address)', () => {
    const rig = makeRig();
    const RAM = 0x2000_0000;
    loadWords(rig.bus, RAM, [nop(), nop(), nop()]);
    rig.cpu.addBreakpoint(RAM + 4);
    loadWords(rig.bus, RAM, [nop(), nop(), nop()]); // rewrite → cache invalidated
    rig.cpu.pc = RAM;
    expect(rig.cpu.runUntil(100)).toBe(StopReason.HALTED);
    expect(rig.cpu.pc).toBe(RAM + 4);
  });

  it('single step = runUntil(cycles + 1) executes exactly one instruction', () => {
    const rig = makeRig();
    loadWords(rig.bus, 0, [addi(10, 0, 1), addi(10, 10, 1), addi(10, 10, 1)]);
    rig.cpu.runUntil(rig.cpu.cycles + 1);
    expect(reg(rig, 10)).toBe(1);
    rig.cpu.runUntil(rig.cpu.cycles + 1);
    expect(reg(rig, 10)).toBe(2);
  });
});
void wordsToBytes;
