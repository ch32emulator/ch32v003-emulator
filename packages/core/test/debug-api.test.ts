// M3: debug API of the chip and of the board (ZADANI.md §10.1, §10.2).
import { describe, expect, it } from 'vitest';
import { Board } from '../src/board/board';
import type { BoardEvent } from '../src/board/board';
import { HaltReason } from '../src/cpu/cpu';
import { DebugError, REG_PC } from '../src/debug/chipDebug';
import { Machine } from '../src/machine';
import { firmware } from './helpers/machine';
import { wordsToBytes } from './helpers/asm';

// addi x1,x1,1 ; addi x2,x2,2 ; addi x3,x3,3 ; jal x0,-12 (loop)
const LOOP = [0x00108093, 0x00210113, 0x00318193, 0xff5ff06f];

function chipWith(words: readonly number[]): Machine {
  const m = new Machine({ timing: { model: 'instruction' } });
  m.bus.writeFlashDirect(0, wordsToBytes(words));
  return m;
}

describe('ChipDebug: registers and memory', () => {
  it('reads and writes x1–x15 and the pc; x0 stays 0; the pc is halfword aligned', () => {
    const m = chipWith(LOOP);
    m.debug.writeRegister(5, 0xdeadbeef);
    m.debug.writeRegister(0, 123);
    m.debug.writeRegister(REG_PC, 0x101);
    const r = m.debug.readRegisters();
    expect(r).toHaveLength(17);
    expect(r[5]).toBe(0xdeadbeef);
    expect(r[0]).toBe(0);
    expect(r[REG_PC]).toBe(0x100);
    expect(() => m.debug.writeRegister(17, 0)).toThrow(DebugError);
    expect(m.debug.readCsrs()['mstatus']).toBe(m.cpu.mstatus());
  });

  it('memory: SRAM and peripherals are written, peeks have no side effects, flash only while halted', () => {
    const m = chipWith(LOOP);
    m.debug.writeMemory(0x20000010, Uint8Array.of(1, 2, 3, 4, 5));
    expect([...m.debug.readMemory(0x20000010, 5)]).toEqual([1, 2, 3, 4, 5]);
    // unaligned write into a peripheral register goes through the bus at natural widths (SysTick CMP)
    m.debug.writeMemory(0xe000f010, Uint8Array.of(0x78, 0x56, 0x34, 0x12));
    expect(m.bus.peek(0xe000f010, 4)).toBe(0x12345678);
    // flash: refused while the chip runs, programmed like a programmer when halted (A-058)
    expect(() => m.debug.writeMemory(0x08000100, Uint8Array.of(0x13, 0, 0, 0))).toThrow(/halted/);
    m.debug.halt();
    const gen = m.bus.flashGeneration;
    m.debug.writeMemory(0x100, Uint8Array.of(0x13, 0, 0, 0)); // alias at 0x0
    expect(m.bus.flashGeneration).toBe(gen + 1);
    expect([...m.debug.readMemory(0x08000100, 4)]).toEqual([0x13, 0, 0, 0]);
  });

  it('journal: debugger writes are reported', () => {
    const m = chipWith(LOOP);
    const log: string[] = [];
    m.debug.journal = (e) => log.push(e.kind);
    m.debug.writeRegister(1, 1);
    m.debug.writeMemory(0x20000000, Uint8Array.of(1));
    m.debug.halt();
    m.debug.writeMemory(0, Uint8Array.of(0, 0));
    m.debug.resetChip({ halt: true });
    expect(log).toEqual(['writeRegister', 'writeMemory', 'flashWrite', 'reset']);
  });
});

describe('ChipDebug: breakpoints, step, resume', () => {
  it('a breakpoint halts before the instruction; resume skips it once and halts again on the next lap', () => {
    const m = chipWith(LOOP);
    m.debug.addBreakpoint(8);
    expect(m.runUntil(1000)).toEqual({ reason: 'halted', haltReason: HaltReason.BREAKPOINT });
    expect(m.cpu.pc).toBe(8);
    expect(m.cpu.regs[1]).toBe(1);
    expect(m.cpu.regs[3]).toBe(0); // not executed yet
    m.debug.resume();
    m.runUntil(1000);
    expect(m.cpu.pc).toBe(8);
    expect(m.cpu.regs[1]).toBe(2); // one more lap
    expect(m.cpu.regs[3]).toBe(3);
    expect(m.debug.breakpoints()).toEqual([8]);
    m.debug.removeBreakpoint(8);
    expect(m.debug.breakpoints()).toEqual([]);
    expect(m.debug.hasBreakpoint(8)).toBe(false);
  });

  it('the flash alias 0x08000000 and 0x0 are one breakpoint', () => {
    const m = chipWith(LOOP);
    m.debug.addBreakpoint(0x08000008);
    m.runUntil(1000);
    expect(m.cpu.pc).toBe(8);
  });

  it('step executes exactly one instruction and halts with reason STEP', () => {
    const m = chipWith(LOOP);
    for (let i = 1; i <= 3; i++) {
      expect(m.debug.step()).toEqual({ reason: 'halted', haltReason: HaltReason.STEP });
      expect(m.cpu.pc).toBe(4 * i);
      expect(m.cpu.regs[i]).toBe(i);
      expect(m.debug.halted).toBe(true);
    }
    m.debug.step(); // the jal back to 0
    expect(m.cpu.pc).toBe(0);
  });

  it('step over a breakpoint at the current pc, and onto one: run does not stop again at once', () => {
    const m = chipWith(LOOP);
    m.debug.addBreakpoint(0);
    m.debug.addBreakpoint(4);
    expect(m.runUntil(1000).reason).toBe('halted');
    m.debug.step(); // executes the instruction at 0 although it carries a breakpoint
    expect(m.cpu.pc).toBe(4);
    m.debug.resume(); // stands on the breakpoint at 4 after the step: it is not reported again immediately
    expect(m.runUntil(m.cpu.cycles + 100)).toEqual({ reason: 'halted', haltReason: HaltReason.BREAKPOINT });
    expect(m.cpu.regs[2]).toBe(2); // the instruction at 4 ran; the next stop is the breakpoint at 0 of the next lap
    expect(m.cpu.pc).toBe(0);
  });

  it('step takes the interrupt entry into account: pending, enabled SysTick interrupt enters the handler', () => {
    // handler at 0x40: addi x5,x5,1 ; mret
    const m = new Machine({ timing: { model: 'instruction' } });
    const main = [0x00108093, 0xffdff06f]; // addi x1,x1,1 ; j .-4
    const bytes = new Uint8Array(0x100);
    bytes.set(wordsToBytes(main), 0);
    bytes.set(wordsToBytes([0x00128293, 0x30200073]), 0x40);
    m.bus.writeFlashDirect(0, bytes);
    m.cpu.mtvec = 0x40; // direct mode (MODE0 = 0)
    m.cpu.mie = 1;
    m.debug.halt();
    m.cpu.irqPending = true;
    m.cpu.irqNumber = 12;
    m.debug.step();
    expect(m.cpu.pc).toBe(0x44); // entered the handler and executed its first instruction
    expect(m.cpu.regs[5]).toBe(1);
    expect(m.cpu.regs[1]).toBe(0); // the instruction at 0 was not executed
  });

  it('step on a sleeping chip waits for its wake-up; without any event it stays put with a warning', () => {
    const m = chipWith([0x10500073, 0x00108093]); // wfi ; addi x1,x1,1
    m.debug.step(); // executes the wfi: the chip is asleep afterwards
    expect(m.cpu.pc).toBe(4);
    m.debug.step(); // no event can wake it
    expect(m.cpu.pc).toBe(4);
    expect(m.warnings.records.some((w) => w.id === 'W-STEP-SLEEP')).toBe(true);
    m.debug.resume(); // sleeps again (A-033), no spurious wake-up
    expect(m.runUntil(m.cpu.cycles + 1000)).toEqual({ reason: 'limit' });
    expect(m.cpu.pc).toBe(4);
  });

  it('resume after an ebreak halt continues behind the ebreak (A-033)', () => {
    const m = new Machine({ timing: { model: 'instruction' }, debuggerAttached: true });
    m.bus.writeFlashDirect(0, wordsToBytes([0x00100073, 0x00108093, 0x9002 | (0x9002 << 16)])); // ebreak; addi; c.ebreak c.ebreak
    expect(m.runUntil(100)).toEqual({ reason: 'halted', haltReason: HaltReason.EBREAK });
    expect(m.cpu.pc).toBe(0);
    m.debug.resume();
    expect(m.runUntil(100)).toEqual({ reason: 'halted', haltReason: HaltReason.EBREAK });
    expect(m.cpu.pc).toBe(8);
    expect(m.cpu.regs[1]).toBe(1);
    m.debug.resume();
    m.runUntil(100);
    expect(m.cpu.pc).toBe(10); // a compressed ebreak is skipped by 2 bytes
  });

  it('reset with halt stops before the first instruction; SRAM survives, registers of the debug module too (A-020, A-027)', () => {
    const m = chipWith(LOOP);
    m.bus.write(0x20000000, 4, 0xcafef00d);
    m.runUntil(50);
    m.debugmod.dmdata0 = 0x1234;
    m.debug.resetChip({ halt: true });
    expect(m.cpu.pc).toBe(0);
    expect(m.debug.halted).toBe(true);
    expect(m.debug.haltReason).toBe(HaltReason.RESET);
    expect(m.bus.read(0x20000000, 4)).toBe(0xcafef00d);
    expect(m.debugmod.dmdata0).toBe(0x1234);
    m.debug.resume();
    m.runUntil(m.cpu.cycles + 5);
    expect(m.cpu.regs[1]).toBeGreaterThan(0);
  });

  it('snapshot of a halted chip resumes where it was', () => {
    const m = chipWith(LOOP);
    m.debug.step();
    const s = m.saveState();
    const m2 = chipWith(LOOP);
    m2.loadState(s);
    expect(m2.debug.halted).toBe(true);
    m2.debug.resume();
    m2.runUntil(m2.cpu.cycles + 10);
    m.debug.resume();
    m.runUntil(m.cpu.cycles + 10);
    expect(m2.saveState()).toEqual(m.saveState());
  });
});

function twoChipBoard(): Board {
  const b = new Board({ chips: [{ chipId: 'a', timing: { model: 'instruction' }, ramInit: { mode: 'zero' } }, { chipId: 'b', timing: { model: 'instruction' }, ramInit: { mode: 'zero' } }] });
  for (const c of b.chips) c.bus.writeFlashDirect(0, wordsToBytes(LOOP));
  return b;
}

describe('Board debug API: holds (ZADANI.md §10.2)', () => {
  it('a breakpoint hit holds the chip: the board does not run until the hold is released', () => {
    const b = twoChipBoard();
    const events: BoardEvent[] = [];
    b.onEvent((e) => events.push(e));
    b.chip('a').debug.addBreakpoint(8);
    const r = b.runBatch();
    expect(r).toMatchObject({ reason: 'halted', chipId: 'a', haltReason: HaltReason.BREAKPOINT });
    expect(b.holds()).toEqual([{ chipId: 'a', owner: 'ui' }]);
    expect(b.running).toBe(false);
    expect(b.runBatch()).toMatchObject({ reason: 'held', holds: [{ chipId: 'a', owner: 'ui' }] });
    expect(events.map((e) => e.type)).toContain('halted');
    b.chip('a').debug.removeBreakpoint(8);
    b.release('a', 'ui');
    expect(b.running).toBe(true);
    expect(events.map((e) => e.type)).toContain('resumed');
    expect(b.runBatch().reason).toBe('batch');
  });

  it('with a GDB session attached the stop is held by the session; the UI cannot release it', () => {
    const b = twoChipBoard();
    b.attachSession('a');
    b.chip('a').debug.addBreakpoint(8);
    b.runBatch();
    expect(b.holds()).toEqual([{ chipId: 'a', owner: 'gdb' }]);
    b.resumeOwner('ui');
    expect(b.running).toBe(false);
    b.release('a', 'gdb');
    expect(b.running).toBe(true);
  });

  it('halt() stops every chip between instructions; resumeOwner continues them', () => {
    const b = twoChipBoard();
    b.runUntilTime(10_000);
    b.halt();
    expect(b.holds().map((h) => h.chipId).sort()).toEqual(['a', 'b']);
    expect(b.chips.every((c) => c.debug.halted && c.debug.haltReason === HaltReason.PAUSE)).toBe(true);
    const t = b.timeNs;
    expect(b.runBatch().reason).toBe('held');
    expect(b.timeNs).toBe(t);
    b.resumeOwner('ui');
    expect(b.runBatch().reason).toBe('batch');
    expect(b.chips[0]!.debug.halted).toBe(false);
  });

  it('step(chipId) runs one instruction of that chip, moves board time and leaves a hold', () => {
    const b = twoChipBoard();
    b.halt();
    const r = b.step('a');
    expect(r).toMatchObject({ reason: 'halted', chipId: 'a', haltReason: HaltReason.STEP });
    expect(b.chip('a').cpu.regs[1]).toBe(1);
    expect(b.timeNs).toBeGreaterThan(0);
    expect(b.holds().some((h) => h.chipId === 'a')).toBe(true);
  });

  it('reset({cold}) restores power-on state and releases the holds; a warm reset keeps SRAM', () => {
    const b = twoChipBoard();
    b.chip('a').bus.write(0x20000000, 4, 77);
    b.runUntilTime(10_000);
    b.halt();
    b.reset();
    expect(b.running).toBe(true);
    expect(b.chip('a').bus.read(0x20000000, 4)).toBe(77);
    expect(b.chip('a').cpu.pc).toBe(0);
    b.reset({ cold: true });
    expect(b.chip('a').bus.read(0x20000000, 4)).toBe(0);
    expect(b.journal.some((j) => j.kind === 'coldReset')).toBe(true);
  });

  it('resetChip with halt holds that chip', () => {
    const b = twoChipBoard();
    b.resetChip('b', { halt: true });
    expect(b.holds()).toEqual([{ chipId: 'b', owner: 'ui' }]);
    expect(b.chip('b').debug.haltReason).toBe(HaltReason.RESET);
  });
});

describe('Board debug API with real firmware', () => {
  it('a breakpoint is skipped exactly once even when the first instruction waits for its fetch at the limit', () => {
    const m = new Machine({ timing: { model: 'calibrated' } });
    m.loadElf(firmware('blink.elf'));
    const main = m.symbolAddress('main')!;
    m.debug.addBreakpoint(main);
    expect(m.runUntil(10_000_000).reason).toBe('halted');
    m.debug.resume();
    // tiny slices: some of them end in the middle of the fetch stall of the instruction at the breakpoint
    for (let i = 0; i < 40; i++) expect(m.runUntil(Math.max(m.cpu.cycles, m.cpu.stallStart) + 1).reason).toBe('limit');
    expect(m.cpu.pc).not.toBe(main);
  });

  it('blink: breakpoint in main, step, run to the next breakpoint, registers change', () => {
    const b = new Board({ chips: [{ timing: { model: 'calibrated' } }] });
    const chip = b.chips[0]!;
    chip.loadElf(firmware('blink.elf'));
    const main = chip.symbolAddress('main')!;
    chip.debug.addBreakpoint(main);
    expect(b.runBatch()).toMatchObject({ reason: 'halted', haltReason: HaltReason.BREAKPOINT });
    expect(chip.cpu.pc).toBe(main);
    const before = chip.debug.readRegisters();
    b.step('chip0');
    const after = chip.debug.readRegisters();
    expect(after[REG_PC]).not.toBe(before[REG_PC]);
    expect(after[2]).not.toBe(before[2]); // main starts with an addi sp,sp,-N
    b.release('chip0', 'ui');
    expect(b.runBatch().reason).toBe('batch');
  });
});
