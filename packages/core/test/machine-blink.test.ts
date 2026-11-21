import { describe, expect, it } from 'vitest';
import { Decoded, decode } from '../src/cpu/decode';
import { Op } from '../src/cpu/ops';
import { Machine } from '../src/machine';
import type { MachineConfig } from '../src/machine';
import { firmware } from './helpers/machine';

function blink(cfg: MachineConfig = {}): Machine {
  const m = new Machine({ timing: { model: 'calibrated' }, ...cfg });
  m.loadElf(firmware('blink.elf'));
  return m;
}

/** Run until a breakpoint at `addr` halts the machine; returns cycles. */
function runToBreakpoint(m: Machine, addr: number, limit = 5_000_000): void {
  m.cpu.addBreakpoint(addr);
  const r = m.runUntil(m.cpu.cycles + limit);
  m.cpu.removeBreakpoint(addr);
  if (r.reason !== 'halted' || m.cpu.pc !== addr) throw new Error(`did not reach 0x${addr.toString(16)}: ${JSON.stringify(r)} pc=0x${m.cpu.pc.toString(16)}`);
  m.cpu.resume();
}

/** Address of the instruction after `c.jal`/`jal ra` to `SystemInit` inside main. */
function returnFromSystemInit(m: Machine): number {
  const main = m.elf!.symbols.find((s) => s.name === 'main')!;
  const sysinit = m.symbolAddress('SystemInit')!;
  const d = new Decoded();
  for (let a = main.addr; a < main.addr + main.size; ) {
    const lo = m.bus.peek(a, 2);
    const hi = (lo & 3) === 3 ? m.bus.peek(a + 2, 2) : 0;
    decode(lo, hi, d, true);
    if (d.op === Op.JAL && d.rd === 1 && ((a + d.imm) >>> 0) === sysinit) return a + d.len;
    a += d.len;
  }
  throw new Error('call to SystemInit not found in main');
}

/** Loop head of main's final while(1): target of the last backward `jal x0`. */
function whileLoopHead(m: Machine): number {
  const main = m.elf!.symbols.find((s) => s.name === 'main')!;
  const d = new Decoded();
  let head = -1;
  for (let a = main.addr; a < main.addr + main.size; ) {
    const lo = m.bus.peek(a, 2);
    const hi = (lo & 3) === 3 ? m.bus.peek(a + 2, 2) : 0;
    decode(lo, hi, d, true);
    if (d.op === Op.JAL && d.rd === 16 && d.imm < 0) head = (a + d.imm) >>> 0;
    a += d.len;
  }
  if (head < 0) throw new Error('while(1) loop not found');
  return head;
}

describe.each(['instruction', 'calibrated'] as const)('examples/blink starts and runs (%s model)', (model) => {
  it('handle_reset → main → SystemInit → back in main → while(1) loop', () => {
    const m = blink({ timing: { model } });
    const handleReset = m.symbolAddress('handle_reset')!;
    const main = m.symbolAddress('main')!;
    const sysInit = m.symbolAddress('SystemInit')!;
    const ret = returnFromSystemInit(m);
    const loop = whileLoopHead(m);
    expect(m.cpu.pc).toBe(0); // reset vector: j handle_reset
    runToBreakpoint(m, handleReset);
    const t1 = m.cpu.cycles;
    runToBreakpoint(m, main);
    const t2 = m.cpu.cycles;
    runToBreakpoint(m, sysInit);
    const t3 = m.cpu.cycles;
    runToBreakpoint(m, ret);
    const t4 = m.cpu.cycles;
    expect(m.cpu.pc).toBe(ret); // PC on the instruction after the call
    runToBreakpoint(m, loop);
    expect(t1).toBeLessThan(t2);
    expect(t2).toBeLessThan(t3);
    expect(t3).toBeLessThan(t4);
    // mstatus was set by handle_reset and main starts with MIE = 1 (ch32fun.c:1152–1203)
    expect(m.cpu.mie).toBe(1);
    expect(m.warnings.records.filter((w) => w.id !== 'A-008' && w.id !== 'W-ELF')).toEqual([]);
  });

  it('HCLK: 8 MHz after reset, 48 MHz after SystemInit; the time conversion is continuous and monotonic', () => {
    const m = blink({ timing: { model } });
    expect(m.rcc.hclkHz()).toBe(8_000_000);
    expect(m.time.freqHz).toBe(8_000_000);
    const ret = returnFromSystemInit(m);
    runToBreakpoint(m, ret);
    expect(m.rcc.hclkHz()).toBe(48_000_000);
    expect(m.time.freqHz).toBe(48_000_000);
    const freqs = m.time.segments.map((s) => s.freqHz);
    expect(freqs).toEqual([8_000_000, 24_000_000, 48_000_000]); // reset → HSI (HPRE /1) → PLL
    const segs = m.time.segments;
    let prev = -1;
    for (let c = 0; c <= m.cpu.cycles; c += Math.max(1, Math.floor(m.cpu.cycles / 997))) {
      const t = m.time.timeOf(c);
      expect(t).toBeGreaterThanOrEqual(prev);
      prev = t;
    }
    // continuity at every segment boundary
    for (let i = 1; i < segs.length; i++) {
      const s = segs[i]!;
      expect(s.startTimeNs).toBe(m.time.timeOf(s.startCycle));
      expect(m.time.timeOf(s.startCycle - 1)).toBeLessThan(s.startTimeNs + 1);
    }
  });

  it('reaches the while(1) loop and the SysTick-timed delays work (CNT advances at HCLK/8 = 6 MHz)', () => {
    const m = blink({ timing: { model } });
    runToBreakpoint(m, whileLoopHead(m));
    const t0 = m.timeNs;
    const cnt0 = m.systick.peek32(8);
    const target = m.cpu.cycles + 48_000; // 1 ms at 48 MHz
    m.runUntil(target);
    const dt = m.timeNs - t0;
    const dcnt = (m.systick.peek32(8) - cnt0) >>> 0;
    expect(dt).toBeGreaterThan(900_000);
    // 6 ticks per µs
    expect(Math.abs(dcnt - (dt / 1000) * 6)).toBeLessThan(8);
  });
});

describe('blink: SystemInit waits for PLLRDY for the start-up time of the clock configuration', () => {
  const duration = (pllStartupNs: number): number => {
    const m = blink({ timing: { model: 'instruction' }, clock: { pllStartupNs } });
    const sysInit = m.symbolAddress('SystemInit')!;
    const ret = returnFromSystemInit(m);
    runToBreakpoint(m, sysInit);
    const t0 = m.timeNs;
    runToBreakpoint(m, ret);
    return m.timeNs - t0;
  };
  it('a longer PLL start-up makes SystemInit take correspondingly longer', () => {
    const fast = duration(20_000);
    const slow = duration(220_000);
    expect(fast).toBeGreaterThanOrEqual(20_000);
    expect(slow).toBeGreaterThanOrEqual(220_000);
    expect(slow - fast).toBeGreaterThan(190_000);
    expect(slow - fast).toBeLessThan(215_000);
  });
});

describe('determinism, snapshots, isolation', () => {
  it('two runs of blink give identical chip state after the same number of cycles', () => {
    const a = blink();
    const b = blink();
    a.runUntil(2_000_000);
    b.runUntil(2_000_000);
    expect(b.saveState()).toEqual(a.saveState());
  });

  it('snapshot at a random point → continue X cycles = restore → continue X cycles (CPU, SRAM, peripherals, scheduler queue)', () => {
    for (const cut of [1234, 77_777, 301_001, 1_000_003]) {
      const a = blink();
      a.runUntil(cut);
      const snap = a.saveState();
      a.runUntil(cut + 500_000);
      const b = blink();
      b.runUntil(10); // a different state before the restore
      b.loadState(snap);
      b.runUntil(cut + 500_000);
      expect(b.saveState(), `cut ${cut}`).toEqual(a.saveState());
    }
  });

  it('two Machine instances with different firmware in one process do not influence each other', () => {
    const solo1 = blink();
    solo1.runUntil(900_000);
    const solo2 = new Machine({ timing: { model: 'calibrated' }, chipId: 'B' });
    solo2.loadElf(firmware('calibration.elf'));
    solo2.runUntil(900_000);

    const a = blink();
    const b = new Machine({ timing: { model: 'calibrated' }, chipId: 'B' });
    b.loadElf(firmware('calibration.elf'));
    for (let t = 37_000; t <= 900_000; t += 37_000) {
      a.runUntil(t);
      b.runUntil(t + 11);
    }
    a.runUntil(900_000);
    b.runUntil(900_000);
    expect(a.saveState()).toEqual(solo1.saveState());
    expect(b.saveState()).toEqual(solo2.saveState());
    expect(solo1.saveState().cpu.regs).not.toEqual(solo2.saveState().cpu.regs);
  });
});

describe('SRAM pattern after power-on (ZADANI.md §6.8)', () => {
  it('random: same seed → identical SRAM, other seed → different; fill and zero', () => {
    const mk = (seed: number, mode: MachineConfig['ramInit']) => new Machine({ seed, ramInit: mode });
    const a = mk(1, { mode: 'random' });
    const b = mk(1, { mode: 'random' });
    const c = mk(2, { mode: 'random' });
    expect(Array.from(a.bus.ram8)).toEqual(Array.from(b.bus.ram8));
    expect(Array.from(a.bus.ram8)).not.toEqual(Array.from(c.bus.ram8));
    expect(Array.from(mk(0, { mode: 'zero' }).bus.ram8).every((x) => x === 0)).toBe(true);
    const f = mk(0, { mode: 'fill', byte: 0xa5 });
    expect(Array.from(f.bus.ram8).every((x) => x === 0xa5)).toBe(true);
    expect(f.cpu.regs[7]).toBe(0xa5a5a5a5 | 0);
    // the registers x1..x15 follow the same pattern (random from the draw)
    expect(a.cpu.regs[3]).toBe(b.cpu.regs[3]);
    expect(a.cpu.regs[3]).not.toBe(c.cpu.regs[3]);
    expect(a.cpu.regs[0]).toBe(0);
  });

  it('different chips (index) on the same board get different SRAM contents', () => {
    const a = new Machine({ seed: 5, index: 0, ramInit: { mode: 'random' } });
    const b = new Machine({ seed: 5, index: 1, ramInit: { mode: 'random' } });
    expect(Array.from(a.bus.ram8)).not.toEqual(Array.from(b.bus.ram8));
  });

  it.each([{ mode: 'zero' }, { mode: 'fill', byte: 0xff }, { mode: 'random' }] as const)('blink runs with ramInit %o', (ramInit) => {
    const m = blink({ ramInit, seed: 3 });
    runToBreakpoint(m, whileLoopHead(m));
    expect(m.cpu.mie).toBe(1);
  });

  it('SYSRESET keeps SRAM (A-027) and the debug module registers (A-020); power-on re-initialises them', () => {
    const m = new Machine({ ramInit: { mode: 'fill', byte: 0 } });
    m.bus.ram8[100] = 0x5a;
    m.debugmod.dmdata0 = 0x1234;
    m.cpu.regs[5] = 77;
    m.resetChip();
    expect(m.bus.ram8[100]).toBe(0x5a);
    expect(m.debugmod.dmdata0).toBe(0x1234);
    expect(m.cpu.pc).toBe(0);
    m.powerOn();
    expect(m.bus.ram8[100]).toBe(0);
    expect(m.debugmod.dmdata0).toBe(0);
  });
});
