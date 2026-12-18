// M6: interrupts in full (QingKe V2 manual chapter 3, TRM 6.3–6.5; ZADANI.md §5.9, §5.10): entry modes and VTF,
// priorities, threshold, nesting (2 levels), HPE frame, SLEEPONEXIT, WFE, the PFIC registers, snapshots in the middle
// of a handler. Programs are assembled by hand (helpers/asm.ts); the firmware tests are in interrupts-firmware.test.ts.
import { describe, expect, it } from 'vitest';
import { CpuState } from '../src/cpu/cpu';
import { Machine } from '../src/machine';
import { defaultTimingTable } from '../src/timing';
import { addi, csrrs, csrrsi, csrrw, ebreak, ecall, jal, li, lw, mret, nop, sw, wfi, wordsToBytes } from './helpers/asm';
import { firmware, r32, w32 } from './helpers/machine';

const PFIC = 0xe000e000;
const SYSTICK = 0xe000f000;
const IENR = PFIC + 0x100;
const IPSR = PFIC + 0x200;
const SCTLR = PFIC + 0xd10;
const MTVEC = 0x305;
const MSTATUS = 0x300;
const INTSYSCR = 0x804;
const LOG = 0x20000100; // log of the handlers in SRAM

function chip(model: 'instruction' | 'calibrated' = 'instruction', cfg: Record<string, unknown> = {}): Machine {
  return new Machine({ timing: { model }, ramInit: { mode: 'zero' }, debuggerAttached: true, ...cfg });
}
function put(m: Machine, addr: number, words: readonly number[]): void {
  m.bus.writeFlashDirect(addr, wordsToBytes(words));
}
/** mem[LOG + 4 * slot] = value (clobbers t0 = x5 and t1 = x6). */
const store = (slot: number, value: number): number[] => [...li(5, LOG + 4 * slot), ...li(6, value), sw(6, 5, 0)];
/** x7 = mem[LOG] + 1; mem[LOG] = x7, a counter of handler entries (clobbers t0, t2). */
const count = (): number[] => [...li(5, LOG), lw(7, 5, 0), addi(7, 7, 1), sw(7, 5, 0)];
const word = (m: Machine, slot: number): number => m.bus.peek(LOG + 4 * slot, 4);
const pendSw = [...li(10, IPSR), ...li(11, 1 << 14), sw(11, 10, 0)];

describe('entry: mtvec modes and VTF (manual 2.2, 3.5; ZADANI.md §5.9 bod 6)', () => {
  // handler at 0x400 stores its identity at LOG; every program enables IRQ 14 (software interrupt) and pends it
  const enable = [...li(10, IENR), ...li(11, 1 << 14), sw(11, 10, 0), csrrsi(0, MSTATUS, 8)];

  it('MODE0 = 0: unified entry at the base; mcause = 0x8000000e, mepc = the instruction after the one that was interrupted', () => {
    const m = chip();
    const head = [...li(10, 0x400), csrrw(0, MTVEC, 10), ...enable, ...li(10, IPSR), ...li(11, 1 << 14)];
    put(m, 0, [...head, sw(11, 10, 0), nop(), nop(), nop(), ebreak()]);
    put(m, 0x400, [...store(0, 0xaa), csrrs(8, 0x342, 0), csrrs(9, 0x341, 0), ebreak()]);
    expect(m.runUntil(500).reason).toBe('halted');
    expect(word(m, 0)).toBe(0xaa);
    expect(m.cpu.regs[8]! >>> 0).toBe(0x8000000e);
    expect(m.cpu.regs[9]).toBe(4 * (head.length + 1)); // the first nop behind the store that pended the interrupt
  });

  it('MODE0 = 1, MODE1 = 0: vector table of instructions (entry n at base + 4n holds a jump)', () => {
    const m = chip();
    put(m, 0, [...li(10, 0x800 | 1), csrrw(0, MTVEC, 10), ...enable, ...pendSw, nop(), ebreak()]);
    put(m, 0x800 + 4 * 14, [jal(0, 0xc00 - (0x800 + 4 * 14))]);
    put(m, 0xc00, [...store(0, 0xbb), ebreak()]);
    expect(m.runUntil(500).reason).toBe('halted');
    expect(word(m, 0)).toBe(0xbb);
  });

  it('MODE0 = 1, MODE1 = 1: vector table of absolute addresses (the core reads the word and jumps)', () => {
    const m = chip();
    put(m, 0, [...li(10, 0x800 | 3), csrrw(0, MTVEC, 10), ...enable, ...pendSw, nop(), ebreak()]);
    put(m, 0x800 + 4 * 14, [0x1001]); // bit 0 is ignored
    put(m, 0x1000, [...store(0, 0xcc), ebreak()]);
    expect(m.runUntil(500).reason).toBe('halted');
    expect(word(m, 0)).toBe(0xcc);
  });

  it('a synchronous exception uses entry 3 (EXC) of the table; an interrupt its own number', () => {
    const m = chip();
    put(m, 0, [...li(10, 0x800 | 3), csrrw(0, MTVEC, 10), 0x00100073 + 0 /* ebreak */]);
    put(m, 0x800 + 4 * 3, [0x1000]);
    m.setDebuggerAttached(false); // ebreak raises exception 3 instead of halting
    put(m, 0x1000, [...store(0, 0xdd), 0x0000006f /* j . */]);
    m.runUntil(300);
    expect(word(m, 0)).toBe(0xdd);
  });

  it('VTF: a channel with the number of the interrupt jumps straight to its address, whatever mtvec says', () => {
    const m = chip();
    put(m, 0, [...li(10, 0x800 | 3), csrrw(0, MTVEC, 10), ...li(10, PFIC + 0x50), ...li(11, 14), sw(11, 10, 0), // VTFIDR: channel 0 = IRQ 14
      ...li(10, PFIC + 0x60), ...li(11, 0x1200 | 1), sw(11, 10, 0), ...enable, ...pendSw, nop(), ebreak()]);
    put(m, 0x800 + 4 * 14, [0x1000]);
    put(m, 0x1000, [...store(0, 0x11), ebreak()]);
    put(m, 0x1200, [...store(0, 0x22), ebreak()]);
    expect(m.runUntil(800).reason).toBe('halted');
    expect(word(m, 0)).toBe(0x22);
    expect(m.pfic.vtfTarget(14)).toBe(0x1200);
    expect(m.pfic.vtfTarget(15)).toBe(-1);
  });

  it('VTF channel 1 and a disabled channel (bit 0 = 0): the table is used', () => {
    const m = chip();
    put(m, 0, [...li(10, 0x800 | 3), csrrw(0, MTVEC, 10), ...li(10, PFIC + 0x50), ...li(11, 14 << 8), sw(11, 10, 0), // channel 1 = IRQ 14
      ...li(10, PFIC + 0x64), ...li(11, 0x1200), sw(11, 10, 0), // address without the enable bit
      ...enable, ...pendSw, nop(), ebreak()]);
    put(m, 0x800 + 4 * 14, [0x1000]);
    put(m, 0x1000, [...store(0, 0x11), ebreak()]);
    put(m, 0x1200, [...store(0, 0x22), ebreak()]);
    m.runUntil(800);
    expect(word(m, 0)).toBe(0x11);
    w32(m, PFIC + 0x64, 0x1200 | 1);
    expect(m.pfic.vtfTarget(14)).toBe(0x1200);
  });

  it('the entry costs irq.entry.* cycles from the table (data only): another table gives another latency', () => {
    const run = (table: unknown): number => {
      const m = chip('calibrated', table === undefined ? {} : { timing: { model: 'calibrated', table } });
      put(m, 0, [...li(10, 0x400), csrrw(0, MTVEC, 10), ...enable, ...pendSw, nop(), ebreak()]);
      put(m, 0x400, [ebreak()]);
      m.runUntil(1000);
      return m.cpu.cycles;
    };
    const base = run(undefined);
    const t = JSON.parse(JSON.stringify(defaultTimingTable())) as { params: Array<{ id: string; value: number }> };
    t.params.find((p) => p.id === 'irq.entry.base')!.value += 5;
    expect(run(t)).toBe(base + 5);
  });
});

describe('MIE, MPIE and nesting (manual 2.2 bod 3, 3.3)', () => {
  it('without INESTEN the entry clears MIE; mret restores it; MPIE reads 1 afterwards (A-029)', () => {
    const m = chip();
    put(m, 0, [...li(10, 0x400), csrrw(0, MTVEC, 10), ...li(10, IENR), ...li(11, 1 << 14), sw(11, 10, 0), csrrsi(0, MSTATUS, 8), ...pendSw, nop(), nop(), csrrs(9, MSTATUS, 0), ebreak()]);
    put(m, 0x400, [csrrs(8, MSTATUS, 0), mret()]);
    m.runUntil(500);
    expect(m.cpu.regs[8]! & 8).toBe(0); // MIE = 0 inside the handler
    expect(m.cpu.regs[8]! & 0x80).toBe(0x80); // MPIE = the old MIE
    expect(m.cpu.regs[9]! & 8).toBe(8);
    expect(m.cpu.mie).toBe(1);
  });

  /**
   * IRQ 14 (software) is the outer handler: it stamps its start (slot 1), pends IRQ 12 (SysTick), stamps its end (slot 3).
   * IRQ 12 stamps slot 2. A stamp is the number of the stamping in time order, so `order` lists who ran when.
   */
  const stamp = (slot: number): number[] => [...li(5, LOG), lw(6, 5, 0), addi(6, 6, 1), sw(6, 5, 0), sw(6, 5, 4 * slot)];
  const setPrio = (irq: number, prio: number): number[] => [...li(10, PFIC + 0x400 + irq), ...li(11, prio), 0x00b50023 /* sb a1, 0(a0) */];
  function nested(intsyscr: number, prioOuter: number, prioInner: number, enableMieInOuter = false): Machine {
    const m = chip();
    put(m, 0, [...li(10, 0x800 | 3), csrrw(0, MTVEC, 10), ...li(11, intsyscr), csrrw(0, INTSYSCR, 11), ...setPrio(12, prioInner), ...setPrio(14, prioOuter),
      ...li(10, IENR), ...li(11, (1 << 12) | (1 << 14)), sw(11, 10, 0), csrrsi(0, MSTATUS, 8), ...pendSw, nop(), nop(), nop(), ebreak()]);
    put(m, 0x800 + 4 * 14, [0x1000]);
    put(m, 0x800 + 4 * 12, [0x1100]);
    // no handler saves mepc: the core keeps it across a nested entry, with HPE or without (A-034)
    put(m, 0x1000, [...stamp(1), ...(enableMieInOuter ? [csrrsi(0, MSTATUS, 8)] : []), ...li(10, IPSR), ...li(11, 1 << 12), sw(11, 10, 0), nop(), ...stamp(3), mret()]);
    put(m, 0x1100, [...stamp(2), mret()]);
    return m;
  }
  /** Handler ids (1 outer start, 2 inner, 3 outer end) in the order they happened. */
  const order = (m: Machine): number[] => [1, 2, 3].sort((x, y) => word(m, x) - word(m, y));

  it('INESTEN = 1: an interrupt with a smaller preemption bit (bit 7) preempts the running one: outer start, inner, outer end', () => {
    const m = nested(2, 0x80, 0x00);
    expect(m.runUntil(3000).reason).toBe('halted');
    expect(order(m)).toEqual([1, 2, 3]);
    expect(m.cpu.trapStack).toEqual([]);
  });

  it('INESTEN = 1: the same preemption bit does not preempt, even with a smaller priority value in bit 6; the pending one runs after mret', () => {
    const m = nested(2, 0xc0, 0x80); // both have bit 7 set; 0x80 would win on value, but it does not preempt
    expect(m.runUntil(3000).reason).toBe('halted');
    expect(order(m)).toEqual([1, 3, 2]);
  });

  it('INESTEN = 0: nothing preempts, even a higher priority with MIE enabled by the handler (A-035)', () => {
    const m = nested(0, 0x80, 0x00, true);
    expect(m.runUntil(3000).reason).toBe('halted');
    expect(order(m)).toEqual([1, 3, 2]);
  });

  it('a third level never happens: two levels at most (manual 3.3)', () => {
    // IRQ 14 (prio 0x80) > IRQ 12 (prio 0x00) → level 2; inside it IRQ 20 with the smallest value pends but must wait
    const m = chip();
    put(m, 0, [...li(10, 0x800 | 3), csrrw(0, MTVEC, 10), ...li(11, 2), csrrw(0, INTSYSCR, 11), ...setPrio(14, 0x80), ...setPrio(12, 0x00), ...setPrio(20, 0x00),
      ...li(10, IENR), ...li(11, (1 << 12) | (1 << 14) | (1 << 20)), sw(11, 10, 0), csrrsi(0, MSTATUS, 8), ...pendSw, nop(), nop(), nop(), nop(), ebreak()]);
    put(m, 0x800 + 4 * 14, [0x1000]);
    put(m, 0x800 + 4 * 12, [0x1100]);
    put(m, 0x800 + 4 * 20, [0x1200]);
    put(m, 0x1000, [csrrs(8, 0x341, 0), ...stamp(1), ...li(10, IPSR), ...li(11, 1 << 12), sw(11, 10, 0), nop(), ...stamp(3), csrrw(0, 0x341, 8), mret()]);
    put(m, 0x1100, [csrrs(9, 0x341, 0), ...stamp(2), ...li(10, IPSR), ...li(11, 1 << 20), sw(11, 10, 0), nop(), nop(), ...stamp(4), csrrw(0, 0x341, 9), mret()]);
    put(m, 0x1200, [...stamp(5), mret()]);
    expect(m.runUntil(4000).reason).toBe('halted');
    // IRQ 20 (stamp 5) is pended inside level 2 and cannot preempt it: it runs after the level-2 handler finishes (stamp 4), then outer end (3)
    expect(word(m, 4)).toBeLessThan(word(m, 5));
    expect(word(m, 2)).toBeLessThan(word(m, 4));
  });

  it('INESTEN = 1: MIE stays set on the first level and is cleared on the second (the last) level', () => {
    const m = chip();
    put(m, 0, [...li(10, 0x800 | 3), csrrw(0, MTVEC, 10), ...li(11, 2), csrrw(0, INTSYSCR, 11), ...setPrio(12, 0), ...setPrio(14, 0x80),
      ...li(10, IENR), ...li(11, (1 << 12) | (1 << 14)), sw(11, 10, 0), csrrsi(0, MSTATUS, 8), ...pendSw, nop(), nop(), ebreak()]);
    put(m, 0x800 + 4 * 14, [0x1000]);
    put(m, 0x800 + 4 * 12, [0x1100]);
    put(m, 0x1000, [csrrs(12, 0x341, 0), csrrs(8, MSTATUS, 0), ...li(10, IPSR), ...li(11, 1 << 12), sw(11, 10, 0), nop(), csrrw(0, 0x341, 12), mret()]);
    put(m, 0x1100, [csrrs(9, MSTATUS, 0), mret()]);
    m.runUntil(2000);
    expect(m.cpu.regs[8]! & 8).toBe(8); // level 1: MIE not cleared
    expect(m.cpu.regs[9]! & 8).toBe(0); // level 2 (the last)
    expect(m.cpu.trapStack).toEqual([]);
    expect(m.cpu.mie).toBe(1);
  });

  it('the threshold masks interrupts with a priority value ≥ ITHRESDR (0 = no threshold)', () => {
    const m = chip();
    w32(m, IENR, 1 << 12);
    m.bus.write(PFIC + 0x400 + 12, 1, 0x80);
    w32(m, IPSR, 1 << 12);
    expect(m.cpu.irqPending).toBe(true);
    w32(m, PFIC + 0x40, 0x80); // priority 2 ≥ threshold 2
    expect(m.cpu.irqPending).toBe(false);
    w32(m, PFIC + 0x40, 0xc0); // threshold 3 > priority 2
    expect(m.cpu.irqPending).toBe(true);
    w32(m, PFIC + 0x40, 0);
    expect(m.cpu.irqPending).toBe(true);
  });

  it('NMI (2) and EXC (3) are enabled at reset, cannot be disabled and come before every other interrupt', () => {
    const m = chip();
    expect(r32(m, PFIC) & 0xc).toBe(0xc);
    w32(m, PFIC + 0x180, 0xc); // IRER
    expect(r32(m, PFIC) & 0xc).toBe(0xc);
    w32(m, IENR, 1 << 12);
    m.bus.write(PFIC + 0x400 + 12, 1, 0x00);
    w32(m, IPSR, (1 << 12) | (1 << 3));
    expect(m.cpu.irqNumber).toBe(3);
    w32(m, IPSR, 1 << 2);
    expect(m.cpu.irqNumber).toBe(2);
  });
});

describe('mepc and mcause across nested traps: one hidden copy in the core (A-034, HWCHECK.NEST_MEPC)', () => {
  const MEPC = 0x341;
  const MCAUSE = 0x342;
  /** [...] mem[LOG + 4 * slot] = csr (clobbers t0, t1). */
  const keep = (slot: number, csr: number): number[] => [...li(5, LOG + 4 * slot), csrrs(6, csr, 0), sw(6, 5, 0)];
  const skipEcall = [csrrs(6, MEPC, 0), addi(6, 6, 4), csrrw(0, MEPC, 6), mret()];
  const start = (m: Machine, intsyscr: number): void => {
    put(m, 0, [...li(2, 0x200007f0), ...li(10, 0x800 | 3), csrrw(0, MTVEC, 10), ...li(11, intsyscr), csrrw(0, INTSYSCR, 11), ...li(10, PFIC + 0x400 + 14), ...li(11, 0x80), 0x00b50023 /* sb a1, 0(a0) */,
      ...li(10, IENR), ...li(11, (1 << 12) | (1 << 14)), sw(11, 10, 0), csrrsi(0, MSTATUS, 8), ...pendSw, nop(), nop(), ebreak()]);
    put(m, 0x800 + 4 * 3, [0x1300]);
    put(m, 0x800 + 4 * 12, [0x1100]);
    put(m, 0x800 + 4 * 14, [0x1000]);
    put(m, 0x1300, skipEcall);
  };

  it.each([['HPE and INESTEN', 3], ['INESTEN only', 2]])('%s: a nested interrupt leaves them as they were', (_name, intsyscr) => {
    const m = chip();
    start(m, intsyscr);
    put(m, 0x1000, [...keep(0, MEPC), ...keep(1, MCAUSE), ...li(10, IPSR), ...li(11, 1 << 12), sw(11, 10, 0), nop(), ...keep(2, MEPC), ...keep(3, MCAUSE), mret()]);
    put(m, 0x1100, [...keep(4, MCAUSE), mret()]);
    expect(m.runUntil(2000).reason).toBe('halted');
    expect(word(m, 4)).toBe(0x8000000c);
    expect(word(m, 2)).toBe(word(m, 0));
    expect([word(m, 1), word(m, 3)]).toEqual([0x8000000e, 0x8000000e]);
  });

  it.each([0, 1, 3])('INTSYSCR = %i: an ecall inside a handler leaves them as they were', (intsyscr) => {
    const m = chip();
    start(m, intsyscr);
    put(m, 0x1000, [...keep(0, MEPC), ecall(), ...keep(2, MEPC), ...keep(3, MCAUSE), mret()]);
    expect(m.runUntil(2000).reason).toBe('halted');
    expect(word(m, 2)).toBe(word(m, 0));
    expect(word(m, 3)).toBe(0x8000000e);
  });

  it('the third level overwrites the copy: the second level keeps its values, the first gets those of the second', () => {
    const m = chip();
    start(m, 2);
    put(m, 0x1000, [csrrs(8, MEPC, 0), ...li(10, IPSR), ...li(11, 1 << 12), sw(11, 10, 0), nop(), ...keep(2, MEPC), ...keep(3, MCAUSE), csrrw(0, MEPC, 8), mret()]);
    put(m, 0x1100, [...keep(4, MEPC), ecall(), ...keep(5, MEPC), ...keep(6, MCAUSE), mret()]);
    expect(m.runUntil(2000).reason).toBe('halted');
    expect(word(m, 5)).toBe(word(m, 4));
    expect(word(m, 6)).toBe(0x8000000c);
    expect(word(m, 2)).toBe(word(m, 4));
    expect(word(m, 3)).toBe(0x8000000c);
  });

  it('after the return to the main program they keep the values of the last trap', () => {
    const m = chip();
    put(m, 0, [...li(10, 0x400), csrrw(0, MTVEC, 10), ...li(10, 0x1230), csrrw(0, MEPC, 10), addi(10, 0, 7), csrrw(0, MCAUSE, 10), ecall(), csrrs(8, MEPC, 0), csrrs(9, MCAUSE, 0), ebreak()]);
    put(m, 0x400, skipEcall);
    expect(m.runUntil(500).reason).toBe('halted');
    expect(m.cpu.regs[8]).toBe(m.cpu.pc - 8);
    expect(m.cpu.regs[9]).toBe(11);
  });
});

describe('HPE (manual 3.4, table 3-3)', () => {
  it('stacks x1, x5–x7, x10–x15 at N−4 … N−40 and SP becomes N−48; mret restores them and SP', () => {
    const m = chip();
    const sp0 = 0x200007f0;
    put(m, 0, [...li(2, sp0), ...li(8, 0x400), csrrw(0, MTVEC, 8), ...li(8, 1), csrrw(0, INTSYSCR, 8), ...li(1, 0x111), ...li(5, 0x555), ...li(6, 0x666), ...li(7, 0x777),
      ...li(8, IENR), ...li(9, 1 << 14), sw(9, 8, 0), ...li(10, 0xa0a), ...li(11, 0xb0b), ...li(12, 0xc0c), ...li(13, 0xd0d), ...li(14, 0xe0e), ...li(15, 0xf0f),
      csrrsi(0, MSTATUS, 8), ...li(8, IPSR), sw(9, 8, 0), nop(), ebreak()]);
    put(m, 0x400, [...li(8, LOG), sw(2, 8, 0), ...li(1, 0), ...li(5, 0), ...li(6, 0), ...li(7, 0), ...li(10, 0), ...li(11, 0), ...li(12, 0), ...li(13, 0), ...li(14, 0), ...li(15, 0), mret()]);
    // stop inside the handler to look at the frame
    m.cpu.addBreakpoint(0x400 + 4 * (li(8, LOG).length + 1));
    expect(m.runUntil(2000).reason).toBe('halted');
    expect(m.cpu.regs[2]! >>> 0).toBe(sp0 - 48);
    const n = sp0;
    const frame = [0x111, 0x555, 0x666, 0x777, 0xa0a, 0xb0b, 0xc0c, 0xd0d, 0xe0e, 0xf0f];
    frame.forEach((v, k) => expect(m.bus.peek(n - 4 - 4 * k, 4), `N-${4 + 4 * k}`).toBe(v));
    m.cpu.removeBreakpoint(0x400 + 4 * (li(8, LOG).length + 1));
    m.cpu.resume();
    expect(m.runUntil(m.cpu.cycles + 2000).reason).toBe('halted'); // the final ebreak
    expect(m.cpu.regs[2]! >>> 0).toBe(sp0);
    [1, 5, 6, 7, 10, 11, 12, 13, 14, 15].forEach((r, k) => expect(m.cpu.regs[r], `x${r}`).toBe(frame[k]));
    expect(word(m, 0)).toBe(sp0 - 48); // the handler saw SP − 48
  });

  it('a synchronous exception is stacked like an interrupt; the words at N−44 and N−48 are not written (A-034, HWCHECK.ECALL_HPE)', () => {
    const m = chip();
    const sp0 = 0x200007f0;
    put(m, 0, [...li(2, sp0), ...li(8, 0x5a5a), sw(8, 2, -44), sw(8, 2, -48), ...li(8, 0x400), csrrw(0, MTVEC, 8), ...li(8, 1), csrrw(0, INTSYSCR, 8), ...li(5, 0x555), ecall(), ebreak()]);
    put(m, 0x400, [addi(8, 2, 0), lw(9, 2, 0), lw(10, 2, 4), ...li(5, LOG), sw(9, 5, 0), sw(10, 5, 4), csrrs(7, 0x341, 0), addi(7, 7, 4), csrrw(0, 0x341, 7), mret()]);
    expect(m.runUntil(1000).reason).toBe('halted');
    expect(m.cpu.regs[8]! >>> 0).toBe(sp0 - 48);
    expect([word(m, 0), word(m, 1)]).toEqual([0x5a5a, 0x5a5a]);
    expect(m.cpu.regs[2]! >>> 0).toBe(sp0);
    expect(m.cpu.regs[5]).toBe(0x555);
  });

  it('without HWSTKEN nothing is stacked and SP is untouched', () => {
    const m = chip();
    put(m, 0, [...li(2, 0x200007f0), ...li(8, 0x400), csrrw(0, MTVEC, 8), ...li(8, IENR), ...li(9, 1 << 14), sw(9, 8, 0), csrrsi(0, MSTATUS, 8), ...li(8, IPSR), sw(9, 8, 0), nop(), ebreak()]);
    put(m, 0x400, [addi(10, 2, 0), mret()]);
    m.runUntil(500);
    expect(m.cpu.regs[10]! >>> 0).toBe(0x200007f0);
  });
});

describe('sleep: SLEEPONEXIT, WFI, WFE (manual chapter 5; ZADANI.md §5.10)', () => {
  // SysTick on HCLK (8 MHz after reset, A-031) with auto-reload: an interrupt every 1000 µs
  const systickMs = [...li(10, SYSTICK), ...li(11, 7_999), sw(11, 10, 0x10), ...li(11, 1 | 2 | 4 | 8), sw(11, 10, 0)];
  const enableTick = [...li(10, IENR), ...li(11, 1 << 12), sw(11, 10, 0)];

  it('SLEEPONEXIT: mret from the last level puts the core to sleep; the next interrupt wakes it', () => {
    const m = chip('calibrated');
    put(m, 0, [...li(10, 0x400), csrrw(0, MTVEC, 10), ...enableTick, ...li(10, SCTLR), ...li(11, 2), sw(11, 10, 0), csrrsi(0, MSTATUS, 8), ...systickMs, ...li(9, 0), addi(9, 9, 1), 0x0000006f]);
    put(m, 0x400, [...count(), ...li(10, SYSTICK), sw(0, 10, 4), mret()]);
    m.runUntilNs(2_500_000);
    expect(m.cpu.state).toBe(CpuState.SLEEP);
    expect(word(m, 0)).toBeGreaterThanOrEqual(2);
    expect(m.cpu.regs[9]).toBe(1); // the main loop (addi x9; j .) never ran again after the first return
    const seen = word(m, 0);
    m.runUntilNs(5_500_000);
    expect(word(m, 0)).toBeGreaterThan(seen); // woken by every tick
    expect(m.cpu.state).toBe(CpuState.SLEEP);
  });

  it('a request while the core falls asleep hangs the chip until a reset (A-037); a little later it ends the sleep early; the instruction model knows neither', () => {
    const run = (model: 'calibrated' | 'instruction', after: number): Machine => {
      const m = chip(model);
      put(m, 0, [...li(10, 0x400), csrrw(0, MTVEC, 10), ...li(10, IENR), ...li(11, 1 << 14), sw(11, 10, 0), csrrsi(0, MSTATUS, 8), wfi(), addi(9, 0, 7), 0x0000006f]);
      put(m, 0x400, [addi(8, 8, 1), mret()]);
      expect(m.runUntil(Infinity).reason).toBe('sleepingForever');
      m.cpu.cycles = m.cpu.sleepSince + after;
      w32(m, IPSR, 1 << 14);
      m.runUntil(m.cpu.cycles + 20_000);
      return m;
    };
    // the request becomes takeable irq.pend.delay (3) cycles after it arrives (docs/ANALYZA-Q024.md J4): one at +1 hangs the core, one at +2 no longer
    const hung = run('calibrated', 1);
    expect([hung.cpu.state, hung.cpu.hung, hung.cpu.regs[8], hung.pfic.isPending(14)]).toEqual([CpuState.SLEEP, true, 0, true]);
    expect(hung.warnings.records.some((w) => w.id === 'W-SLEEP-HANG')).toBe(true);
    hung.resetChip('software');
    expect([hung.cpu.state, hung.cpu.hung]).toEqual([CpuState.RUNNING, false]);
    for (const m of [run('calibrated', 2), run('calibrated', 5), run('instruction', 1)]) expect([m.cpu.hung, m.cpu.regs[8], m.cpu.regs[9]]).toEqual([false, 1, 7]);
  });

  it('SLEEPONEXIT with an interrupt already pending at the mret hangs the chip (A-037); the instruction model serves it first', () => {
    for (const model of ['calibrated', 'instruction'] as const) {
      const m = chip(model);
      put(m, 0, [...li(10, 0x400), csrrw(0, MTVEC, 10), ...li(10, SCTLR), ...li(11, 2), sw(11, 10, 0), ...li(10, IENR), ...li(11, 1 << 14), sw(11, 10, 0), ...li(12, IPSR), csrrsi(0, MSTATUS, 8), sw(11, 12, 0), 0x0000006f]);
      // the first run of the handler requests the interrupt again
      put(m, 0x400, [addi(8, 8, 1), addi(13, 0, 2), 0x00d45463 /* bge x8, x13, +8 */, sw(11, 12, 0), mret()]);
      m.runUntil(20_000);
      expect([model, m.cpu.state, m.cpu.hung, m.cpu.regs[8]]).toEqual([model, CpuState.SLEEP, model === 'calibrated', model === 'calibrated' ? 1 : 2]);
    }
  });

  it('nothing wakes a wfi with MIE = 0 (measured, A-037): `__disable_irq(); __WFI();` is a trap; a WFE with SEVONPEND wakes and goes on behind it', () => {
    const m = chip();
    put(m, 0, [...li(10, IENR), ...li(11, 1 << 14), sw(11, 10, 0), wfi(), addi(9, 0, 7), ebreak()]);
    expect(m.runUntil(Infinity).reason).toBe('sleepingForever');
    expect(m.cpu.state).toBe(CpuState.SLEEP);
    w32(m, IPSR, 1 << 14);
    expect(m.runUntil(Infinity).reason).toBe('sleepingForever');
    expect(m.cpu.regs[9]).not.toBe(7);
    const w = chip();
    put(w, 0, [...li(10, IENR), ...li(11, 1 << 14), sw(11, 10, 0), ...li(10, SCTLR), ...li(11, (1 << 4) | (1 << 3)), sw(11, 10, 0), wfi(), addi(9, 0, 7), ebreak()]);
    expect(w.runUntil(Infinity).reason).toBe('sleepingForever');
    w32(w, IPSR, 1 << 14);
    expect(w.runUntil(Infinity).reason).toBe('halted');
    expect(w.cpu.regs[9]).toBe(7); // the interrupt was not taken (MIE = 0)
    expect(w.pfic.isPending(14)).toBe(true);
  });

  it('a disabled interrupt does not wake a wfi (SEVONPEND = 0)', () => {
    const m = chip();
    put(m, 0, [wfi(), addi(9, 0, 7), ebreak()]);
    m.runUntil(Infinity);
    w32(m, IPSR, 1 << 14);
    expect(m.runUntil(Infinity).reason).toBe('sleepingForever');
    expect(m.cpu.regs[9]).toBe(0);
  });

  it('WFE (ch32fun __WFE): SETEVENT + WFITOWFE makes the first wfi return at once, the second sleeps; an event wakes it', () => {
    const m = chip();
    put(m, 0, [...li(10, SCTLR), ...li(11, (1 << 3) | (1 << 5)), sw(11, 10, 0), wfi(), addi(8, 0, 1), wfi(), addi(9, 0, 2), ebreak()]);
    expect(m.runUntil(Infinity).reason).toBe('sleepingForever');
    expect(m.cpu.regs[8]).toBe(1); // the first wfi consumed the event without sleeping
    expect(m.cpu.regs[9]).toBe(0);
    expect(m.cpu.state).toBe(CpuState.SLEEP);
    expect(r32(m, SCTLR) & (1 << 5)).toBe(0); // SETEVENT is write-only
    m.pfic.signalEvent();
    expect(m.runUntil(400).reason).toBe('halted');
    expect(m.cpu.regs[9]).toBe(2);
  });

  it('WFE with SEVONPEND: a NEW pending signal of a disabled interrupt wakes it, an old one does not', () => {
    const m = chip();
    w32(m, IPSR, 1 << 14); // pending before the sleep: not a new signal later
    put(m, 0, [...li(10, SCTLR), ...li(11, (1 << 3) | (1 << 4)), sw(11, 10, 0), wfi(), addi(9, 0, 2), ebreak()]);
    expect(m.runUntil(Infinity).reason).toBe('sleepingForever');
    expect(m.cpu.regs[9]).toBe(0);
    w32(m, PFIC + 0x280, 1 << 14); // clear
    w32(m, IPSR, 1 << 14); // a new pending signal
    expect(m.runUntil(400).reason).toBe('halted');
    expect(m.cpu.regs[9]).toBe(2);
  });
});

describe('PFIC registers (manual 3.1)', () => {
  it('IACTR shows the interrupts being served, GISR the nesting state (0x01 / 0x03), pending and active flags', () => {
    const m = chip();
    put(m, 0, [...li(10, 0x800 | 3), csrrw(0, MTVEC, 10), ...li(11, 2), csrrw(0, INTSYSCR, 11), ...li(10, PFIC + 0x400 + 14), ...li(11, 0x80), 0x00b50023,
      ...li(10, IENR), ...li(11, (1 << 12) | (1 << 14)), sw(11, 10, 0), csrrsi(0, MSTATUS, 8), ...pendSw, nop(), nop(), ebreak()]);
    put(m, 0x800 + 4 * 14, [0x1000]);
    put(m, 0x800 + 4 * 12, [0x1100]);
    put(m, 0x1000, [...li(10, PFIC), lw(8, 10, 0x300), lw(9, 10, 0x4c), ...li(11, 1 << 12), sw(11, 10, 0x200), nop(), mret()]);
    put(m, 0x1100, [...li(10, PFIC), lw(12, 10, 0x300), lw(13, 10, 0x4c), mret()]);
    m.runUntil(2000);
    expect(m.cpu.regs[8]! >>> 0).toBe(1 << 14);
    expect(m.cpu.regs[9]! & 0x3ff).toBe(0x100 | 1); // GACTSTA, NESTSTA = 1
    expect(m.cpu.regs[12]! >>> 0).toBe((1 << 14) | (1 << 12));
    expect(m.cpu.regs[13]! & 0x3ff).toBe(0x100 | 3);
    expect(r32(m, PFIC + 0x300)).toBe(0); // all returned
  });

  it('ISR / IPR are read-only mirrors of the enable and pending bits; IENR / IRER / IPSR / IPRR read 0 and work on bytes and halfwords', () => {
    const m = chip();
    m.bus.write(PFIC + 0x100, 1, 0x10); // IRQ 4 does not exist on the CH32V003 (probe_core_a c1, docs/CORE.md): the bit stays 0
    m.bus.write(PFIC + 0x101, 1, 0x40); // byte write to IENR: IRQ 14
    m.bus.write(PFIC + 0x101 + 1, 2, 0x0100); // halfword at +0x102: IRQ 24
    expect(r32(m, PFIC)).toBe(0xc | (1 << 14) | (1 << 24));
    expect(r32(m, PFIC + 0x100)).toBe(0);
    m.bus.write(PFIC + 0x184, 1, 0x00); // IRER byte writes of 0 change nothing
    w32(m, PFIC + 0x180, 1 << 24);
    expect(r32(m, PFIC) & (1 << 24)).toBe(0);
    w32(m, IPSR + 4, 1 << 5); // IRQ 37
    expect(r32(m, PFIC + 0x24)).toBe(1 << 5);
    w32(m, PFIC + 0x284, 1 << 5);
    expect(r32(m, PFIC + 0x24)).toBe(0);
    w32(m, PFIC, 0xffffffff); // ISR is read-only
    expect(r32(m, PFIC)).toBe(0xc | (1 << 14));
  });

  it('SCTLR keeps SLEEPONEXIT, SLEEPDEEP, WFITOWFE, SEVONPEND; SYSRESET (bit 31) resets the chip', () => {
    const m = chip();
    w32(m, SCTLR, 0x3e);
    expect(r32(m, SCTLR)).toBe(0x1e);
    m.cpu.pc = 0x1234;
    w32(m, SCTLR, 0x8000_0000);
    m.sched.runDue(m.cpu.cycles);
    expect(m.cpu.pc).toBe(0); // reset
    expect(r32(m, SCTLR)).toBe(0);
  });

  it('saveState / loadState keep the pending, enable and priority state and the nesting levels', () => {
    const m = chip();
    w32(m, IENR, (1 << 12) | (1 << 14));
    m.bus.write(PFIC + 0x400 + 12, 1, 0x40);
    w32(m, IPSR, 1 << 12);
    w32(m, PFIC + 0x40, 0xc0);
    const snap = structuredClone(m.pfic.saveState());
    const n = chip();
    n.pfic.loadState(snap);
    expect(n.pfic.saveState()).toEqual(snap);
    expect(n.cpu.irqPending).toBe(true);
  });
});

describe('a snapshot in the middle of a handler gives the same continuation (ZADANI.md §5.2 bod 7)', () => {
  it('hpe_test: snapshot inside the nested SysTick handler (two levels, HPE) → restore → identical rest of the run', () => {
    const make = (): Machine => {
      const m = new Machine({ timing: { model: 'calibrated' }, ramInit: { mode: 'zero' } });
      m.loadElf(firmware('hpe_test.elf'));
      return m;
    };
    const a = make();
    const inner = a.symbolAddress('SysTick_Handler')!;
    a.cpu.addBreakpoint(inner);
    expect(a.runUntil(100_000_000).reason).toBe('halted');
    expect(a.cpu.trapStack).toEqual([14, 12]); // both levels active
    a.cpu.removeBreakpoint(inner);
    a.cpu.resume();
    const snap = structuredClone(a.saveState());
    expect(snap.cpu.trapStack).toEqual([14, 12]);

    const b = make();
    b.loadState(snap);
    a.runUntil(a.cpu.cycles + 30_000_000);
    b.runUntil(b.cpu.cycles + 30_000_000);
    expect(b.saveState()).toEqual(a.saveState());
    expect(b.cpu.trapStack).toEqual([]);
  }, 60_000);
});
