// M14: PWR (TRM chapter 2; ZADANI.md §8.6, A-046, docs/PWR.md): sleep and standby, the auto-wakeup, the programmable voltage detector, the low-power management reset. What the chip does
// with all the settings is in pwr-chip.test.ts (M16).
import { describe, expect, it } from 'vitest';
import { Board } from '../src/board/board';
import { CpuState } from '../src/cpu/cpu';
import type { Machine } from '../src/machine';
import { addi, encodeB, jal, wordsToBytes } from './helpers/asm';
import { diffBoards } from './helpers/compare';

const RCC = 0x40021000;
const PWR = 0x40007000;
const EXTI = 0x40010400;
const SCTLR = 0xe000ed10;
const PFIC_IPSR = 0xe000e100 + 0x100; // interrupt pending set (IPSR1)
const US = 1000;
const MS = 1_000_000;
const SLEEPDEEP = 1 << 2;
const PDDS = 1 << 1;
const WFITOWFE = 1 << 3;

/**
 * One chip at 20 MHz (a cycle is 50 ns). Program: a delay loop of about `delayUs` µs (2000 iterations of `n + 2` instructions), then `wfi`; after every wake-up x5 is
 * incremented and the chip goes to sleep again (with SLEEPDEEP and PDDS set: into standby again).
 */
function rig(o: { delayUs?: number; optionBytes?: { user?: number }; vdd?: number } = {}): { board: Board; m: Machine; w(a: number, v: number): void; pk(a: number): number; run(ns: number): void } {
  const board = new Board({
    chips: [{ chipId: 'c', timing: { model: 'instruction' as const }, ramInit: { mode: 'zero' as const }, clock: { hsiHz: 20_000_000 }, ...(o.optionBytes ? { optionBytes: o.optionBytes } : {}), ...(o.vdd ? { vdd: o.vdd } : {}) }],
  });
  const m = board.chips[0]!;
  const us = o.delayUs ?? 0;
  const iterations = us === 0 ? 1 : 2000;
  const nops = us === 0 ? 0 : Math.max(0, Math.round(us / 100) - 2);
  const prog = [addi(6, 0, iterations), ...Array.from({ length: nops }, () => addi(0, 0, 0)), addi(6, 6, -1), encodeB(1, 6, 0, -4 * (nops + 1)), 0x10500073, addi(5, 5, 1), jal(0, -8)];
  m.bus.writeFlashDirect(0, wordsToBytes(prog));
  m.bus.write(RCC + 4, 4, 0); // HCLK = HSI = 20 MHz
  m.bus.write(RCC + 0x1c, 4, 1 << 28); // PWREN
  return {
    board,
    m,
    w: (a, v) => m.bus.write(a, 4, v),
    pk: (a) => m.bus.peek(a, 4),
    run: (ns) => void board.runUntilTime(Math.round(board.timeNs + ns)),
  };
}

/** Standby configuration: LSI on, SLEEPDEEP, PDDS; the `wfi` of the program waits for an event. */
function standby(r: ReturnType<typeof rig>): void {
  r.w(RCC + 0x24, 1); // LSION
  r.w(SCTLR, SLEEPDEEP | WFITOWFE);
  r.w(PWR, PDDS);
}

describe('standby (TRM 2.3.3)', () => {
  it('SLEEPDEEP with PDDS: the chip stops in standby, the HSE and the PLL are off, the system clock is the HSI; an EXTI event wakes it and it goes on (no reset)', () => {
    const r = rig({ delayUs: 2000 }); // 2 ms of delay before the wfi
    standby(r);
    // PLL as the system clock: HSI 20 MHz × 2
    r.w(RCC, r.pk(RCC) | (1 << 24)); // PLLON
    r.run(200 * US);
    r.w(RCC + 4, 2);
    r.run(1000); // SWS follows two cycles later
    expect(r.pk(RCC + 4) & 0xc).toBe(0x8); // SWS = PLL
    expect(r.m.rcc.hclkHz()).toBe(40_000_000);
    r.w(EXTI + 4, 1 << 3); // EVENR line 3
    r.w(EXTI + 8, 1 << 3); // RTENR line 3
    r.run(3 * MS);
    expect(r.m.cpu.state).toBe(CpuState.SLEEP);
    expect(r.m.standing).toBe(true);
    expect(r.pk(RCC) & ((1 << 24) | (1 << 25) | (1 << 16))).toBe(0); // PLLON, PLLRDY, HSEON cleared by hardware
    expect(r.pk(RCC + 4) & 0xf).toBe(0); // SW = SWS = HSI
    expect(r.m.rcc.hclkHz()).toBe(20_000_000);
    expect(r.m.cpu.regs[5]).toBe(0);
    // the software event: SWIEVR 0 → 1 is an edge of the line
    r.w(EXTI + 0x10, 1 << 3);
    r.run(10 * US);
    expect(r.m.cpu.regs[5]).toBe(1); // went on after the wfi (and the program sleeps again: standby once more)
    expect(r.m.resetCounts['software']).toBe(0);
    expect(r.m.cpu.state).toBe(CpuState.SLEEP);
  });

  it('a pending interrupt of another peripheral does not wake the standby (only the EXTI and the AWU do), plain sleep wakes at once', () => {
    const r = rig();
    standby(r);
    r.run(500 * US);
    expect(r.m.standing).toBe(true);
    r.w(0xe000e100 + 4, 1 << 6); // enable IRQ 38 (TIM2) in the PFIC (IENR2)
    r.m.pfic.setPending(38);
    r.m.cpu.mie = 1;
    r.run(50 * US);
    expect(r.m.standing).toBe(true);
    expect(r.m.cpu.regs[5]).toBe(0);
    expect(r.m.cpu.irqEntries).toBe(0);
    // the same pending interrupt wakes a plain sleep
    const s = rig();
    s.w(SCTLR, 0);
    s.run(500 * US);
    expect(s.m.cpu.state).toBe(CpuState.SLEEP);
    expect(s.m.standing).toBe(false);
    s.w(0xe000e100 + 4, 1 << 6);
    s.m.pfic.setPending(38);
    s.m.cpu.mie = 1;
    s.run(50 * US);
    expect(s.m.cpu.irqEntries).toBeGreaterThan(0); // the interrupt was taken: the plain sleep ended
  });

  it('SLEEPDEEP without PDDS: the factory option bytes (USER bit 1 = 0) make the wfi a reset without a flag (PWRPROBE half.2 to half.4); with bit 1 = 1 plain sleep and a warning', () => {
    const r = rig();
    r.w(SCTLR, SLEEPDEEP);
    r.run(500 * US);
    expect(r.m.resetCounts['lowpower']).toBe(1); // (SCTLR is 0 behind it: the program only sleeps then)
    expect(r.pk(RCC + 0x24) >>> 28).toBe(1); // the flag of the start, none of this reset
    expect(r.board.warnings().some((x) => x.id === 'W-PWR-RESET')).toBe(true);
    const s = rig({ optionBytes: { user: 0xf7 } });
    s.w(SCTLR, SLEEPDEEP);
    s.run(500 * US);
    expect(s.m.cpu.state).toBe(CpuState.SLEEP);
    expect(s.m.standing).toBe(false);
    expect(s.m.resetCounts['lowpower']).toBe(0);
    expect(s.board.warnings().some((x) => x.id === 'W-PWR-STOP')).toBe(true);
  });

  it('PDDS written without PWREN is lost, and the wfi is such a reset (PWRPROBE half.4)', () => {
    const r = rig();
    r.w(RCC + 0x1c, 0);
    standby(r);
    expect(r.pk(PWR)).toBe(0);
    r.run(500 * US);
    expect(r.m.resetCounts['lowpower']).toBe(1);
    expect(r.board.warnings().some((x) => x.id === 'W-CLK')).toBe(true);
  });

  it('a flag of the EXTI that is set already keeps the clocks running (PWRPROBE before.1)', () => {
    const r = rig();
    standby(r);
    r.w(EXTI, 1 << 3);
    r.w(EXTI + 0x10, 1 << 3);
    r.run(500 * US);
    expect(r.m.cpu.state).toBe(CpuState.SLEEP);
    expect(r.m.standing).toBe(false);
    expect(r.board.warnings().some((x) => x.id === 'W-PWR-PENDING')).toBe(true);
  });

  it('the option byte STANDBY_RST (USER bit 2 = 0): entering standby is a system reset that leaves no flag (measured, standby.user-f1); the default does not reset', () => {
    const r = rig({ optionBytes: { user: 0x1b } });
    standby(r);
    r.run(500 * US);
    expect(r.m.resetCounts['lowpower']).toBeGreaterThanOrEqual(1);
    expect(r.pk(RCC + 0x24) >>> 31).toBe(0); // no LPWRRSTF
    expect(r.m.standing).toBe(false);
    const d = rig();
    standby(d);
    d.run(500 * US);
    expect(d.m.resetCounts['lowpower']).toBe(0);
    expect(d.pk(RCC + 0x24) >>> 31).toBe(0);
  });

  it('a snapshot of the board in standby continues identically', () => {
    const mk = (): ReturnType<typeof rig> => {
      const r = rig({ delayUs: 100 });
      standby(r);
      return r;
    };
    const ref = mk();
    ref.run(300 * US);
    ref.board.runUntilTime(2 * MS);
    const a = mk();
    a.run(300 * US);
    expect(a.m.standing).toBe(true);
    const snap = structuredClone(a.board.saveState());
    const b = mk();
    b.board.loadState(snap);
    b.board.runUntilTime(2 * MS);
    expect(diffBoards(ref.board, b.board)).toBeNull();
  });
});

describe('auto-wakeup (TRM 2.3.4, 2.4.3–2.4.5, A-046)', () => {
  const LSI = 1e9 / 128_000;
  /** AWU with the prescaler code 7 (÷ 64: a count is 0.5 ms) and the window 3: 4 counts = 2 ms, from the edge of the LSI behind AWUEN on. */
  function awu(): ReturnType<typeof rig> {
    const r = rig({ delayUs: 400 }); // 8000 cycles = 400 µs of delay before the wfi
    standby(r);
    r.w(PWR + 0x10, 7);
    r.w(PWR + 0x0c, 3);
    r.w(EXTI + 4, 1 << 9); // event line 9
    r.w(EXTI + 8, 1 << 9); // rising edge
    return r;
  }

  it('the counter starts with AWUEN (LSI on): the standby wakes at the window, again and again; the AWU is an edge of EXTI line 9', () => {
    const r = awu();
    r.run(100 * US); // the LSI is ready after 20 µs
    r.w(PWR + 8, 1 << 1); // AWUEN
    const t0 = r.board.timeNs;
    r.run(400 * US);
    expect(r.m.standing).toBe(true); // asleep at 400 µs
    for (let k = 1; k <= 3; k++) {
      r.board.runUntilTime(Math.round(t0 + k * 2 * MS - 1000));
      expect(r.m.cpu.regs[5]).toBe(k - 1);
      r.board.runUntilTime(Math.round(t0 + k * 2 * MS + LSI + 1000));
      expect(r.m.cpu.regs[5]).toBe(k);
    }
  });

  it('the AWU waits for the LSI (warning); the prescaler codes 0xE and 0xF divide by 0x2800 and 0xF000', () => {
    const r = rig();
    r.w(PWR + 8, 1 << 1);
    r.run(10 * US);
    expect(r.board.warnings().some((x) => x.id === 'W-PWR-AWU')).toBe(true);
    for (const [code, div] of [[0xe, 0x2800], [0xf, 0xf000]] as const) {
      const s = awu();
      s.w(PWR + 0x10, code);
      s.w(PWR + 0x0c, 0);
      s.run(100 * US);
      s.w(PWR + 8, 1 << 1);
      const t0 = s.board.timeNs;
      // window 0: one count = 80 or 480 ms
      s.board.runUntilTime(Math.round(t0 + div * LSI - 1000));
      expect(s.m.cpu.regs[5]).toBe(0);
      s.board.runUntilTime(Math.round(t0 + (div + 1) * LSI + 1000));
      expect(s.m.cpu.regs[5]).toBe(1);
    }
  });

  it('the AWU interrupt: line 9 with INTENR gives IRQ 21 and the flag EXTI_INTFR.9; without the PFIC it starts the clocks and the core sleeps on (PWRPROBE wake.clock.2)', () => {
    const r = rig({ delayUs: 400 });
    standby(r);
    r.w(PWR + 0x10, 7);
    r.w(PWR + 0x0c, 0);
    r.w(EXTI, 1 << 9);
    r.w(EXTI + 0x0c, 1 << 9); // the falling edge, a period of the LSI later
    r.run(100 * US);
    r.w(PWR + 8, 1 << 1);
    r.run(390 * US);
    expect(r.m.standing).toBe(true);
    r.run(200 * US);
    expect(r.m.standing).toBe(false);
    expect(r.m.cpu.state).toBe(CpuState.SLEEP);
    expect(r.m.cpu.regs[5]).toBe(0);
    expect(r.pk(EXTI + 0x14) & (1 << 9)).toBe(1 << 9);
    expect(r.pk(PFIC_IPSR) & (1 << 21)).toBe(0); // (not enabled: shown in the other register)
    expect(r.m.pfic.isPending(21)).toBe(true);
  });
});

describe('PVD (TRM 2.2.2, 2.4.1, 2.4.2)', () => {
  const PLS = (n: number): number => (n << 5) | (1 << 4); // PLS and PVDE
  const CSR_PVD0 = 1 << 2;

  it('PVD0 = 1 while VDD is below the selected threshold; the rising edge of the output is an edge of EXTI line 8', () => {
    const r = rig({ vdd: 3.3 });
    r.w(EXTI, 1 << 8);
    r.w(EXTI + 8, 1 << 8); // rising edge of line 8: VDD fell below
    r.w(EXTI + 0x0c, 1 << 8);
    r.w(PWR, PLS(0)); // 2.85 V rising / 2.7 V falling: 3.3 V is above
    expect(r.pk(PWR + 4) & CSR_PVD0).toBe(0);
    expect(r.pk(EXTI + 0x14) & (1 << 8)).toBe(0);
    r.w(PWR, PLS(4)); // 3.7 V rising / 3.5 V falling: 3.3 V is below
    expect(r.pk(PWR + 4) & CSR_PVD0).toBe(CSR_PVD0);
    expect(r.pk(EXTI + 0x14) & (1 << 8)).toBe(1 << 8);
    r.w(PWR, 0); // the detector is off: PVD0 reads 0
    expect(r.pk(PWR + 4) & CSR_PVD0).toBe(0);
  });

  it('a change of VDD follows the hysteresis: below the falling threshold sets PVD0, PVD0 clears at the rising threshold; both edges reach EXTI', () => {
    const r = rig({ vdd: 3.3 });
    r.w(EXTI, 1 << 8);
    r.w(EXTI + 8, 1 << 8);
    r.w(EXTI + 0x0c, 1 << 8);
    r.w(PWR, PLS(0)); // 2.85 / 2.7
    r.board.setChipVdd('c', 2.8); // between the thresholds: unchanged
    expect(r.pk(PWR + 4) & CSR_PVD0).toBe(0);
    r.board.setChipVdd('c', 2.6);
    expect(r.pk(PWR + 4) & CSR_PVD0).toBe(CSR_PVD0);
    expect(r.pk(EXTI + 0x14) & (1 << 8)).toBe(1 << 8);
    r.w(EXTI + 0x14, 1 << 8); // clear the flag
    r.board.setChipVdd('c', 2.8); // between again: PVD0 stays
    expect(r.pk(PWR + 4) & CSR_PVD0).toBe(CSR_PVD0);
    r.board.setChipVdd('c', 2.9); // above the rising threshold
    expect(r.pk(PWR + 4) & CSR_PVD0).toBe(0);
    expect(r.pk(EXTI + 0x14) & (1 << 8)).toBe(1 << 8); // the falling edge (FTENR) as well
    expect(r.board.journal.filter((j) => j.kind === 'vdd').length).toBe(4);
  });

  it('a PVD event wakes the standby', () => {
    const r = rig({ vdd: 3.3, delayUs: 400 });
    standby(r);
    r.w(EXTI + 4, 1 << 8);
    r.w(EXTI + 8, 1 << 8);
    r.w(PWR, PLS(0) | PDDS);
    r.run(600 * US);
    expect(r.m.standing).toBe(true);
    r.board.setChipVdd('c', 2.5);
    r.run(20 * US);
    expect(r.m.cpu.regs[5]).toBe(1);
  });
});
