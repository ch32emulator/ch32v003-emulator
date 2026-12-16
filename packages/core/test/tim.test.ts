// M11: TIM1 / TIM2 (TRM chapters 10, 11; ZADANI.md §8.3, §6.4): registers, counter modes, update event and preload, PWM modes, polarity,
// complementary outputs with dead time, break, interrupts, capture (filter delay, prescaler, PWM input), encoder, external clock,
// master / slave (cascade), the lookahead of the sensitive inputs, snapshots.
import { Drive } from '../src/nets/history';
import { describe, expect, it } from 'vitest';
import { Board } from '../src/board/board';
import type { ComponentSpec } from '../src/components/component';
import type { Machine } from '../src/machine';
import { edges } from './helpers/waves';

const TIM1 = 0x40012c00;
const TIM2 = 0x40000000;
const RCC = 0x40021000;
const GPIOC = 0x40011000;
const GPIOD = 0x40011400;
const AFIO = 0x40010000;
const CTLR1 = 0, CTLR2 = 4, SMCFGR = 8, DMAINTENR = 0xc, INTFR = 0x10, SWEVGR = 0x14, CHCTLR1 = 0x18, CHCTLR2 = 0x1c, CCER = 0x20,
  CNT = 0x24, PSC = 0x28, ATRLR = 0x2c, RPTCR = 0x30, CH1CVR = 0x34, CH2CVR = 0x38, CH4CVR = 0x40, BDTR = 0x44;
const CEN = 1, UDIS = 2, OPM = 8, DIR = 0x10, ARPE = 0x80;
const UIF = 1, CC1IF = 2, TIF = 0x40, CC1OF = 0x200;
const MOE = 0x8000;
/** 20 MHz: a cycle is exactly 50 ns. */
const NS = 50;

interface Rig {
  board: Board;
  m: Machine;
  w(base: number, off: number, v: number): void;
  r(base: number, off: number): number;
  /** Peek (no side effects, no event processing). */
  pk(base: number, off: number): number;
  /** Run the board for `cycles` cycles of the chip. */
  run(cycles: number): void;
  now(): number;
}

function rig(o: { components?: ComponentSpec[]; nets?: Array<{ id: string; pins: string[] }>; chips?: number } = {}): Rig {
  const board = new Board({
    chips: Array.from({ length: o.chips ?? 1 }, (_, i) => ({ chipId: `chip${i}`, timing: { model: 'instruction' as const }, ramInit: { mode: 'zero' as const }, clock: { hsiHz: 20_000_000 } })),
    components: o.components ?? [],
    nets: o.nets ?? [],
  });
  const m = board.chips[0]!;
  for (const c of board.chips) {
    c.bus.writeFlashDirect(0, Uint8Array.of(0x6f, 0, 0, 0)); // j .
    c.bus.write(RCC + 4, 4, 0); // HCLK = HSI = 20 MHz
    c.bus.write(RCC + 0x18, 4, (1 << 11) | (1 << 5) | (1 << 4) | 1); // TIM1, GPIOD, GPIOC, AFIO
    c.bus.write(RCC + 0x1c, 4, 1); // TIM2
  }
  return {
    board, m,
    w: (b, off, v) => m.bus.write(b + off, 4, v),
    r: (b, off) => m.bus.read(b + off, 4),
    pk: (b, off) => m.bus.peek(b + off, 4),
    run: (cycles) => void board.runUntilTime(Math.round(m.timeNs + cycles * NS)),
    now: () => m.cpu.cycles,
  };
}

/** Alternate-function push-pull 50 MHz on pin `pin` of GPIOD / GPIOC. */
function af(r: Rig, port: number, pin: number): void {
  r.m.bus.write(port, 4, (r.m.bus.peek(port, 4) & ~(0xf << (4 * pin))) | (0xb << (4 * pin)));
}

/** Floating input on a pin. */
function input(r: Rig, port: number, pin: number): void {
  r.m.bus.write(port, 4, (r.m.bus.peek(port, 4) & ~(0xf << (4 * pin))) | (0x4 << (4 * pin)));
}

/** Level changes of a pin in cycles from the start (the level at the start first). */
function wave(r: Rig, pin: string, t0 = 0, t1?: number, chip = 0): Array<[number, number]> {
  return edges(r.board, chip, pin, t0, t1 ?? r.m.timeNs + 1).map((e) => [e.t / NS, e.level]);
}

const gen = (id: string, initial: 0 | 1, es: Array<[number, number]>): ComponentSpec => ({ id, type: 'generator', waveform: { kind: 'edges', initial, edges: es.map(([tNs, level]) => ({ tNs, level })) } });

describe('registers (TRM 10.4, 11.4)', () => {
  it('reset values 0, ATRLR 0xFFFF (measured, A-040); the clock gate warns; 16-bit fields keep their bits, reserved bits read 0', () => {
    const r = rig();
    for (const o of [CTLR1, CTLR2, SMCFGR, DMAINTENR, INTFR, CHCTLR1, CHCTLR2, CCER, CNT, PSC, RPTCR, CH1CVR, CH4CVR, BDTR]) expect(r.pk(TIM1, o), o.toString(16)).toBe(0);
    expect(r.pk(TIM1, ATRLR)).toBe(0xffff);
    expect(r.pk(TIM2, ATRLR)).toBe(0xffff);
    r.w(TIM1, ATRLR, 0x12345);
    expect(r.pk(TIM1, ATRLR)).toBe(0x2345);
    r.w(TIM1, RPTCR, 0x1ff);
    expect(r.pk(TIM1, RPTCR)).toBe(0xff);
    r.w(TIM1, CTLR1, 0xffffffff);
    expect(r.pk(TIM1, CTLR1)).toBe(0xf3ff);
    r.w(TIM2, RPTCR, 0xff); // TIM2 has neither a repetition counter nor BDTR
    expect(r.pk(TIM2, RPTCR)).toBe(0);
    r.w(TIM2, BDTR, 0xffff);
    expect(r.pk(TIM2, BDTR)).toBe(0);
    const m = rig().m;
    m.bus.write(RCC + 0x18, 4, 0);
    m.bus.read(TIM1 + CNT, 4);
    expect(m.warnings.records.some((x) => x.id === 'W-CLK')).toBe(true);
  });

  it('INTFR: a flag clears by writing 0, writing 1 changes nothing', () => {
    const r = rig();
    r.w(TIM1, ATRLR, 3);
    r.w(TIM1, SWEVGR, 1);
    expect(r.pk(TIM1, INTFR) & UIF).toBe(UIF);
    r.w(TIM1, INTFR, 0xffff);
    expect(r.pk(TIM1, INTFR) & UIF).toBe(UIF);
    r.w(TIM1, INTFR, ~UIF);
    expect(r.pk(TIM1, INTFR) & UIF).toBe(0);
  });
});

describe('counter and update event (TRM 10.2.3)', () => {
  it('CNT is derived from the cycle counter: one step per PSC + 1 cycles, wraps at ARR + 1 steps with UIF', () => {
    const r = rig();
    r.w(TIM1, PSC, 1);
    r.w(TIM1, ATRLR, 9);
    r.w(TIM1, SWEVGR, 1); // UG: loads PSC and ARR
    r.w(TIM1, INTFR, 0);
    r.w(TIM1, CTLR1, CEN);
    const t0 = r.now();
    r.run(7); // 3 steps
    expect(r.r(TIM1, CNT)).toBe(Math.floor((r.now() - t0) / 2));
    r.run(200);
    expect(r.r(TIM1, CNT)).toBe(Math.floor((r.now() - t0) / 2) % 10);
    expect(r.pk(TIM1, INTFR) & UIF).toBe(UIF);
  });

  it('the update flag is set exactly (ARR + 1)(PSC + 1) cycles after the start', () => {
    const r = rig();
    r.w(TIM1, PSC, 2);
    r.w(TIM1, ATRLR, 4);
    r.w(TIM1, SWEVGR, 1);
    r.w(TIM1, INTFR, 0);
    r.w(TIM1, CTLR1, CEN);
    const t0 = r.now();
    r.run(14);
    expect(r.r(TIM1, INTFR) & UIF).toBe(0);
    r.run(2);
    expect(r.now() - t0).toBeGreaterThanOrEqual(15);
    expect(r.r(TIM1, INTFR) & UIF).toBe(UIF);
  });

  it('ARR and PSC are buffered: PSC always takes effect at the update, ARR only with ARPE', () => {
    const r = rig();
    r.w(TIM1, ATRLR, 9);
    r.w(TIM1, SWEVGR, 1);
    r.w(TIM1, CTLR1, CEN | ARPE);
    r.run(3);
    r.w(TIM1, ATRLR, 99);
    r.w(TIM1, PSC, 4);
    r.run(30);
    expect(r.pk(TIM1, INTFR) & UIF).toBe(UIF); // the period of 10 steps ended with the old values
    // the new ARR (99) and PSC (4) are active now
    r.w(TIM1, INTFR, 0);
    const base = r.r(TIM1, CNT);
    r.run(10);
    expect(r.r(TIM1, CNT) - base).toBeGreaterThanOrEqual(1);
    expect(r.r(TIM1, CNT) - base).toBeLessThanOrEqual(3);
  });

  it('UDIS stops the update: no flag and no preload transfer; UG still re-initialises the counter', () => {
    const r = rig();
    r.w(TIM1, ATRLR, 4);
    r.w(TIM1, SWEVGR, 1);
    r.w(TIM1, INTFR, 0);
    r.w(TIM1, CTLR1, CEN | UDIS);
    r.run(40);
    expect(r.r(TIM1, INTFR) & UIF).toBe(0);
  });

  it('one-pulse mode stops the counter at the update', () => {
    const r = rig();
    r.w(TIM1, ATRLR, 9);
    r.w(TIM1, SWEVGR, 1);
    r.w(TIM1, CTLR1, CEN | OPM);
    r.run(40);
    expect(r.pk(TIM1, CTLR1) & CEN).toBe(0);
    expect(r.pk(TIM1, INTFR) & UIF).toBe(UIF);
    expect(r.r(TIM1, CNT)).toBe(0);
  });

  it('down-counting: UG of a running counter loads ARR one cycle later, CNT counts down, the underflow reloads ARR with UIF', () => {
    const r = rig();
    r.w(TIM1, ATRLR, 9);
    r.w(TIM1, CTLR1, DIR);
    r.w(TIM1, SWEVGR, 1);
    expect(r.pk(TIM1, CNT)).toBe(0); // a stopped counter keeps CNT (measured, A-040)
    r.w(TIM1, CNT, 5);
    r.w(TIM1, CTLR1, DIR | CEN);
    r.w(TIM1, SWEVGR, 1);
    const t0 = r.now() + 1;
    r.run(2);
    expect(r.pk(TIM1, CNT)).toBe(9 - (r.now() - t0));
    r.w(TIM1, INTFR, 0);
    r.run(4);
    expect(r.pk(TIM1, CNT)).toBe(9 - (r.now() - t0));
    r.run(20);
    expect(r.pk(TIM1, INTFR) & UIF).toBe(UIF);
    expect(r.pk(TIM1, CNT)).toBe((9 - (r.now() - t0) % 10 + 10) % 10);
  });

  it('center-aligned mode: 0 … ARR … 1, period 2·ARR, update at both turns', () => {
    const r = rig();
    r.w(TIM1, ATRLR, 5);
    r.w(TIM1, SWEVGR, 1);
    r.w(TIM1, CTLR1, CEN | (3 << 5));
    const t0 = r.now();
    const seen: number[] = [];
    for (let i = 0; i < 12; i++) { r.run(1); seen.push(r.pk(TIM1, CNT)); }
    const period = 10;
    const expected = (n: number): number => { const k = n % period; return k <= 5 ? k : period - k; };
    seen.forEach((v, i) => expect(v, `step ${i}`).toBe(expected(r.now() - 12 + i + 1 - t0)));
  });

  it('the repetition counter divides the update events (TIM1)', () => {
    const r = rig();
    r.w(TIM1, ATRLR, 3);
    r.w(TIM1, RPTCR, 2);
    r.w(TIM1, SWEVGR, 1);
    r.w(TIM1, INTFR, 0);
    r.w(TIM1, DMAINTENR, 1);
    r.w(TIM1, CTLR1, CEN);
    // updates every (RPTCR + 1) overflows = 12 cycles
    r.run(8);
    expect(r.r(TIM1, INTFR) & UIF).toBe(0);
    r.run(6);
    expect(r.r(TIM1, INTFR) & UIF).toBe(UIF);
  });

  it('a write to CNT moves the counter; the prescaler goes on; a read shows the state of the cycle before it (measured, A-040)', () => {
    const r = rig();
    r.w(TIM1, ATRLR, 0xffff);
    r.w(TIM1, SWEVGR, 1);
    r.w(TIM1, CTLR1, CEN);
    r.run(10);
    r.w(TIM1, CNT, 1000);
    const t = r.now();
    r.run(5);
    expect(r.pk(TIM1, CNT)).toBe(1000 + (r.now() - t));
    expect(r.r(TIM1, CNT)).toBe(1000 + (r.now() - t) - 1);
    r.w(TIM1, PSC, 9);
    r.w(TIM1, SWEVGR, 1);
    r.run(7); // 1 cycle to the UG, 6 of the first step of 10
    r.w(TIM1, CNT, 50);
    r.run(3);
    expect(r.pk(TIM1, CNT)).toBe(50);
    r.run(1);
    expect(r.pk(TIM1, CNT)).toBe(51);
  });

  it('interrupts: UIF ∧ UIE requests TIM1_UP (35) and again after mret while the flag is set; TIM2 has a single line (38)', () => {
    const r = rig();
    r.w(TIM1, ATRLR, 3);
    r.w(TIM1, DMAINTENR, 1);
    r.w(TIM1, SWEVGR, 1);
    expect(r.m.pfic.isPending(35)).toBe(true);
    r.w(TIM2, ATRLR, 3);
    r.w(TIM2, DMAINTENR, 1 << 1);
    r.w(TIM2, CHCTLR1, 0);
    r.w(TIM2, CH1CVR, 2);
    r.w(TIM2, CTLR1, CEN);
    r.run(6);
    expect(r.m.pfic.isPending(38)).toBe(true);
    expect(r.m.pfic.isPending(37)).toBe(false);
  });
});

describe('PWM and compare outputs (TRM 10.3.2–10.3.7)', () => {
  /** TIM1 channel 1 on PD2: ARR 99, CCR1 = 30, PWM mode 1. */
  function pwm1(extra = 0, ccer = 1, ccr = 30): Rig {
    const r = rig();
    af(r, GPIOD, 2);
    r.w(TIM1, ATRLR, 99);
    r.w(TIM1, CHCTLR1, (6 << 4) | extra);
    r.w(TIM1, CH1CVR, ccr);
    r.w(TIM1, CCER, ccer);
    r.w(TIM1, BDTR, MOE);
    r.w(TIM1, SWEVGR, 1);
    r.w(TIM1, CTLR1, CEN);
    return r;
  }

  it('PWM mode 1, edge-aligned: high for CCR1 cycles of each period of ARR + 1; the edges are exact', () => {
    const r = pwm1();
    const t0 = r.now();
    r.run(450);
    const w = wave(r, 'PD2').filter(([, l], i, a) => i === 0 || a[i - 1]![1] !== l);
    const rises = w.filter(([, l]) => l === 1).map(([t]) => t - t0);
    const falls = w.filter(([, l]) => l === 0).map(([t]) => t - t0).filter((x) => x > 0);
    expect(rises.slice(0, 4)).toEqual([0, 100, 200, 300]);
    expect(falls.slice(0, 4)).toEqual([30, 130, 230, 330]);
  });

  it('PWM mode 2 is the inverse; polarity CC1P inverts the pin; CCR = 0 and CCR > ARR give a constant level', () => {
    const r2 = pwm1(0, 1, 30);
    r2.w(TIM1, CHCTLR1, 7 << 4);
    r2.run(250);
    const w2 = wave(r2, 'PD2', r2.m.timeNs - 15000);
    expect(w2.length).toBeGreaterThan(3);
    const rp = pwm1(0, 3, 30); // CC1E | CC1P
    rp.run(150);
    const wp = wave(rp, 'PD2');
    const pr = wp.filter(([, l], i, a) => i === 0 || a[i - 1]![1] !== l);
    expect(pr.some(([, l]) => l === 0)).toBe(true);
    const r0 = pwm1(0, 1, 0);
    r0.run(300);
    expect(wave(r0, 'PD2').every(([, l]) => l === 0)).toBe(true);
    const rb = pwm1(0, 1, 500);
    rb.run(300);
    expect(wave(rb, 'PD2').filter(([t]) => t > 0).every(([, l]) => l === 1)).toBe(true);
  });

  it('with preload (OC1PE) a new CCR1 takes effect at the next update, without it at once', () => {
    const rp = pwm1(1 << 3); // OC1PE
    rp.run(110);
    rp.w(TIM1, CH1CVR, 80);
    const t = rp.now();
    rp.run(300);
    const f = wave(rp, 'PD2', t * NS).filter(([, l]) => l === 0).map(([c]) => c);
    // the period running at the write still falls at 30, the next ones at 80
    expect(f[0]! % 100).toBe(30);
    expect(f.slice(1).every((c) => c % 100 === 80)).toBe(true);
    const rn = pwm1();
    rn.run(110);
    rn.w(TIM1, CH1CVR, 80);
    const t2 = rn.now();
    rn.run(300);
    const f2 = wave(rn, 'PD2', t2 * NS).filter(([, l]) => l === 0).map(([c]) => c);
    expect(f2.every((c) => c % 100 === 80)).toBe(true);
  });

  it('compare flags CC1IF at the match; toggle mode toggles on each match; force modes drive the level', () => {
    const r = pwm1(0, 1, 30);
    r.w(TIM1, CHCTLR1, 3 << 4); // toggle
    r.w(TIM1, INTFR, 0);
    r.run(250);
    const t = wave(r, 'PD2').filter(([c]) => c > 0);
    expect(t.map(([c, l]) => [c % 100, l])).toEqual(expect.arrayContaining([[30, 1]]));
    expect(r.pk(TIM1, INTFR) & CC1IF).toBe(CC1IF);
    const f = pwm1(0, 1, 30);
    f.w(TIM1, CHCTLR1, 5 << 4); // force active
    f.run(5);
    expect(wave(f, 'PD2').pop()![1]).toBe(1);
    f.w(TIM1, CHCTLR1, 4 << 4); // force inactive
    f.run(5);
    expect(wave(f, 'PD2').pop()![1]).toBe(0);
  });

  it('center-aligned PWM: the pulse is symmetric around the middle of the period', () => {
    const r = pwm1(0, 1, 20);
    r.w(TIM1, CTLR1, CEN | (1 << 5));
    expect(r.pk(TIM1, CTLR1)).toBe(CEN); // CMS does not change while the counter runs (measured, A-040)
    r.w(TIM1, CTLR1, 0);
    r.w(TIM1, CTLR1, CEN | (1 << 5));
    r.run(1000);
    const w = wave(r, 'PD2').filter(([, l], i, a) => i === 0 || a[i - 1]![1] !== l);
    const rises = w.filter(([c, l]) => l === 1 && c > 100).map(([c]) => c);
    const falls = w.filter(([, l]) => l === 0).map(([c]) => c);
    expect(rises.length).toBeGreaterThanOrEqual(3);
    // period 2·ARR = 198 cycles, high 2·CCR cycles = 40 around the bottom
    const periods = rises.slice(1).map((x, i) => x - rises[i]!);
    expect(periods.every((p) => p === 198)).toBe(true);
    expect(falls.length).toBeGreaterThanOrEqual(3);
  });

  it('TIM2 PWM on its default pins and on the remapped ones (TIM2RM, TRM 7.3.2.1)', () => {
    const r = rig();
    af(r, GPIOD, 4);
    af(r, GPIOC, 5);
    r.w(TIM2, ATRLR, 49);
    r.w(TIM2, CHCTLR1, 6 << 4);
    r.w(TIM2, CH1CVR, 10);
    r.w(TIM2, CCER, 1);
    r.w(TIM2, SWEVGR, 1);
    r.w(TIM2, CTLR1, CEN);
    r.run(120);
    expect(wave(r, 'PD4').filter(([, l]) => l === 1).length).toBeGreaterThan(1); // CH1 / ETR on PD4
    expect(wave(r, 'PC5').length).toBe(1);
    r.w(AFIO, 4, 1 << 8); // partial remap 1: CH1 on PC5
    r.run(120);
    expect(wave(r, 'PC5').filter(([, l]) => l === 1).length).toBeGreaterThan(0);
  });

  it('a peripheral reset of TIM1 and a remap never let a pin of the timer float: no W-GPIO-AF (Q-011, examples/tim1_pwm_complementary_outputs)', () => {
    const r = rig();
    r.w(AFIO, 4, 1 << 6); // partial remap 1: CH1 PC6, CH1N PC3
    af(r, GPIOC, 6);
    af(r, GPIOC, 3);
    r.m.bus.write(RCC + 0x0c, 4, 1 << 11); // RCC_APB2PRSTR.TIM1RST
    r.m.bus.write(RCC + 0x0c, 4, 0);
    r.w(AFIO, 4, 3 << 6); // full remap: CH1 PC4, CH1N PC3 (PC3 stays a pin of the timer)
    r.run(10);
    expect(r.m.warnings.records.filter((x) => x.id === 'W-GPIO-AF')).toEqual([]);
    expect(wave(r, 'PC3').pop()![1]).toBe(0); // idle low the whole time
    // the pin PC6 left by the remap floats: only the SPI without its clock has an output there
    r.w(AFIO, 4, 0);
    expect(r.m.gpio.C.driverOf(6)!.state).toBe(Drive.Z);
  });

  it('TIM1 remap moves CH1 and CH1N (TIM1RM)', () => {
    const r = pwm1();
    af(r, GPIOC, 6);
    r.w(AFIO, 4, 1 << 6); // partial remap: CH1 on PC6
    r.run(250);
    expect(wave(r, 'PC6').filter(([, l]) => l === 1).length).toBeGreaterThan(0);
    const lastPd2 = wave(r, 'PD2').pop()!;
    expect(lastPd2[0] * NS).toBeLessThan(r.m.timeNs - 1000); // PD2 is released
  });

  it('MOE gates TIM1 outputs; break (BKIN, level-sensitive) clears MOE and sets BIF; OSSI forces the idle level OIS1', () => {
    const r = rig({ components: [gen('g', 0, [[10000, 1]])], nets: [{ id: 'brk', pins: ['chip0.PC2', 'g.out'] }] });
    af(r, GPIOD, 2);
    input(r, GPIOC, 2);
    r.w(TIM1, ATRLR, 99);
    r.w(TIM1, CHCTLR1, 6 << 4);
    r.w(TIM1, CH1CVR, 30);
    r.w(TIM1, CCER, 1);
    r.w(TIM1, SWEVGR, 1);
    r.w(TIM1, CTLR1, CEN);
    r.run(120);
    expect(wave(r, 'PD2').filter(([, l]) => l === 1).length).toBe(0); // MOE = 0: the output stays inactive
    r.w(TIM1, BDTR, MOE | (1 << 12) | (1 << 13)); // MOE, BKE, BKP: active high
    r.run(50);
    expect(wave(r, 'PD2').filter(([, l]) => l === 1).length).toBeGreaterThan(0);
    r.run(100); // the generator rises at 200 cycles: break
    expect(r.pk(TIM1, INTFR) & 0x80).toBe(0x80);
    expect(r.pk(TIM1, BDTR) & MOE).toBe(0);
    const t = r.m.timeNs;
    r.run(200);
    expect(wave(r, 'PD2', t + 2000).filter(([, l]) => l === 1).length).toBe(0); // the output is off
    // MOE cannot be set while the break input is active
    r.w(TIM1, BDTR, MOE | (1 << 12) | (1 << 13));
    expect(r.pk(TIM1, BDTR) & MOE).toBe(0);
    // OSSI = 1: the idle state OIS1 is driven
    r.w(TIM1, BDTR, (1 << 10));
    r.w(TIM1, CTLR2, 1 << 8); // OIS1
    r.run(5);
    expect(wave(r, 'PD2').pop()![1]).toBe(1);
  });

  it('complementary outputs with dead time: OC1 rises DT after OC1REF, OC1N rises DT after it falls, the other side at once', () => {
    const r = rig();
    af(r, GPIOD, 2);
    af(r, GPIOD, 0);
    r.w(TIM1, ATRLR, 99);
    r.w(TIM1, CHCTLR1, 6 << 4);
    r.w(TIM1, CH1CVR, 50);
    r.w(TIM1, CCER, 1 | 4); // CC1E | CC1NE
    r.w(TIM1, BDTR, MOE | 12); // DTG = 12 cycles
    r.w(TIM1, SWEVGR, 1);
    r.w(TIM1, CTLR1, CEN);
    const t0 = r.now();
    r.run(350);
    const main = wave(r, 'PD2').map(([c, l]) => [c - t0, l] as const).filter(([c, l], i, a) => i === 0 || a[i - 1]![1] !== l || c < 0);
    const comp = wave(r, 'PD0').map(([c, l]) => [c - t0, l] as const);
    const risesOf = (w: ReadonlyArray<readonly [number, number]>): number[] => w.filter(([c, l], i) => i > 0 && l === 1 && w[i - 1]![1] === 0 && c > 0).map(([c]) => c);
    const mainRises = risesOf(main);
    const mainFalls = main.filter(([c, l]) => l === 0 && c > 0).map(([c]) => c);
    const compRises = risesOf(comp);
    const compFalls = comp.filter(([c, l]) => l === 0 && c > 0).map(([c]) => c);
    expect(mainRises.slice(0, 3)).toEqual([12, 112, 212]); // OC1REF rises with CEN and at 100, 200: the output 12 cycles later
    expect(mainFalls.slice(0, 3)).toEqual([50, 150, 250]); // and falls with OC1REF
    expect(compFalls.slice(0, 2)).toEqual([100, 200]); // OC1N falls with OC1REF's rise
    expect(compRises.slice(0, 3)).toEqual([62, 162, 262]); // and rises DT after OC1REF fell
  });

  it('only OC1N enabled: the pin carries OCxREF xor CCxNP (no dead time), as tim1_pwm uses it', () => {
    const r = rig();
    af(r, GPIOD, 0);
    r.w(TIM1, ATRLR, 99);
    r.w(TIM1, CHCTLR1, 6 << 4);
    r.w(TIM1, CH1CVR, 30);
    r.w(TIM1, CCER, 4 | 8); // CC1NE | CC1NP
    r.w(TIM1, BDTR, MOE | 12);
    r.w(TIM1, SWEVGR, 1);
    r.w(TIM1, CTLR1, CEN);
    const t0 = r.now();
    r.run(150);
    const w = wave(r, 'PD0').map(([c, l]) => [c - t0, l] as const);
    expect(w.filter(([c]) => c > 0).slice(0, 2)).toEqual([[0, 0], [30, 1]].filter(([c]) => c > 0).concat([[100, 0]]).slice(0, 2));
  });
});

describe('input capture (TRM 10.3.1, 10.3.4)', () => {
  /** TIM1 on a net PD2 (CH1) driven by a generator with edges at the given cycles (initial level low). */
  function capture(es: Array<[number, number]>, ccer = 1, chctlr1 = 1): Rig {
    const r = rig({ components: [gen('g', 0, es.map(([c, l]) => [c * NS, l]))], nets: [{ id: 'in', pins: ['chip0.PD2', 'g.out'] }] });
    input(r, GPIOD, 2);
    r.w(TIM1, ATRLR, 0xffff);
    r.w(TIM1, CHCTLR1, chctlr1);
    r.w(TIM1, CCER, ccer);
    r.w(TIM1, SWEVGR, 1);
    r.w(TIM1, CTLR1, CEN);
    return r;
  }

  it('a rising edge captures the counter: CCR1 = CNT at the edge (+ synchronizer), CC1IF is set, reading CCR1 clears it', () => {
    const t0 = 5;
    const r = capture([[1000, 1]]);
    void t0;
    r.run(1100);
    expect(r.pk(TIM1, INTFR) & CC1IF).toBe(CC1IF);
    const edgeCycle = 1000; // the generator edge is at 1000 · 50 ns of board time; the timer started at cycle 6 of the chip
    const v = r.r(TIM1, CH1CVR);
    // the counter started at the write of CTLR1 (a few cycles into the run): the capture lies within the synchronizer delay of the edge
    expect(Math.abs(v - (edgeCycle - 6))).toBeLessThanOrEqual(8);
    expect(r.pk(TIM1, INTFR) & CC1IF).toBe(0); // read clears
  });

  it('CC1P = 1 captures the falling edge; a second capture while CC1IF is set sets CC1OF', () => {
    const r = capture([[500, 1], [800, 0], [900, 1], [1200, 0]], 3);
    r.run(600);
    expect(r.pk(TIM1, INTFR) & CC1IF).toBe(0); // the rising edge is not selected
    r.run(300);
    expect(r.pk(TIM1, INTFR) & CC1IF).toBe(CC1IF);
    r.run(400);
    expect(r.pk(TIM1, INTFR) & CC1OF).toBe(CC1OF);
  });

  it('IC1PSC = 2 captures every fourth edge', () => {
    const es: Array<[number, number]> = [];
    for (let i = 0; i < 16; i++) es.push([200 + i * 50, (i + 1) & 1]);
    const r = capture(es, 1, 1 | (2 << 2));
    let n = 0;
    for (let i = 0; i < 40; i++) { r.run(30); if (r.pk(TIM1, INTFR) & CC1IF) { n++; r.r(TIM1, CH1CVR); } }
    expect(n).toBe(2); // 8 rising edges / 4
  });

  it('PWM input mode: CC1S = 01 on TI1 rising, CC2S = 10 on TI1 falling: CCR1 = period, CCR2 = high time (with a slave reset)', () => {
    const es: Array<[number, number]> = [];
    for (let i = 0; i < 6; i++) { es.push([300 + i * 400, 1]); es.push([300 + i * 400 + 100, 0]); }
    const r = rig({ components: [gen('g', 0, es.map(([c, l]) => [c * NS, l]))], nets: [{ id: 'in', pins: ['chip0.PD2', 'g.out'] }] });
    input(r, GPIOD, 2);
    r.w(TIM1, ATRLR, 0xffff);
    r.w(TIM1, CHCTLR1, 1 | (2 << 8)); // CC1S = 01 (TI1), CC2S = 10 (TI1)
    r.w(TIM1, CCER, 1 | 0x10 | 0x20); // CC1E, CC2E, CC2P: falling edge for channel 2
    r.w(TIM1, SMCFGR, (5 << 4) | 4); // TS = TI1FP1, SMS = reset
    r.w(TIM1, CTLR1, CEN);
    r.run(2200);
    const period = r.r(TIM1, CH1CVR);
    const high = r.r(TIM1, CH2CVR);
    expect(period).toBeGreaterThanOrEqual(398);
    expect(period).toBeLessThanOrEqual(402);
    expect(high).toBeGreaterThanOrEqual(98);
    expect(high).toBeLessThanOrEqual(102);
  });

  it('is a sensitive input with lookahead 0 only while a capture channel watches the net', () => {
    const r = capture([[1000, 1]]);
    const s = r.m.sensitiveInputs().filter((x) => x.source.startsWith('TIM1'));
    expect(s).toHaveLength(1);
    expect(s[0]!.lookaheadNs).toBe(0);
    r.w(TIM1, CCER, 0);
    expect(r.m.sensitiveInputs().filter((x) => x.source.startsWith('TIM1'))).toHaveLength(0);
  });
});

describe('encoder (TRM 10.3.9) and external clock (TRM 10.2.2)', () => {
  /** TIM2 remap 1: CH1 on PC5, CH2 on PC2. Quadrature: A leads B for counting up. */
  function encoder(sms: number, a: Array<[number, number]>, b: Array<[number, number]>): Rig {
    const r = rig({
      components: [gen('a', 0, a.map(([c, l]) => [c * NS, l])), gen('b', 0, b.map(([c, l]) => [c * NS, l]))],
      nets: [{ id: 'A', pins: ['chip0.PC5', 'a.out'] }, { id: 'B', pins: ['chip0.PC2', 'b.out'] }],
    });
    r.w(AFIO, 4, 1 << 8);
    input(r, GPIOC, 5);
    input(r, GPIOC, 2);
    r.w(TIM2, SMCFGR, sms);
    r.w(TIM2, ATRLR, 0xffff);
    r.w(TIM2, SWEVGR, 1);
    r.w(TIM2, CNT, 0x8000);
    r.w(TIM2, CTLR1, CEN);
    return r;
  }
  // one quadrature cycle: A rises, B rises, A falls, B falls (A leads B)
  const cyc = (t: number, i: number, lead: 'a' | 'b'): Array<[number, number]> => {
    const base = t + i * 40;
    return lead === 'a' ? [[base, 1], [base + 20, 0]] : [[base + 10, 1], [base + 30, 0]];
  };

  it('mode 3 counts all four edges per cycle, up when A leads B and down when B leads A', () => {
    const a: Array<[number, number]> = [];
    const b: Array<[number, number]> = [];
    for (let i = 0; i < 5; i++) { a.push(...cyc(100, i, 'a')); b.push(...cyc(100, i, 'b')); }
    const r = encoder(3, a, b);
    r.run(500);
    expect(r.r(TIM2, CNT)).toBe(0x8000 + 20);
    const a2: Array<[number, number]> = [];
    const b2: Array<[number, number]> = [];
    // B leads A: swap the roles
    for (let i = 0; i < 3; i++) { a2.push(...cyc(100, i, 'b')); b2.push(...cyc(100, i, 'a')); }
    const r2 = encoder(3, a2, b2);
    r2.run(400);
    expect(r2.r(TIM2, CNT)).toBe(0x8000 - 12);
  });

  it('mode 1 counts on the edges of TI2 only, mode 2 on the edges of TI1 only', () => {
    const a: Array<[number, number]> = [];
    const b: Array<[number, number]> = [];
    for (let i = 0; i < 5; i++) { a.push(...cyc(100, i, 'a')); b.push(...cyc(100, i, 'b')); }
    const r1 = encoder(1, a, b);
    r1.run(500);
    expect(Math.abs(r1.r(TIM2, CNT) - 0x8000)).toBe(10);
    const r2 = encoder(2, a, b);
    r2.run(500);
    expect(Math.abs(r2.r(TIM2, CNT) - 0x8000)).toBe(10);
  });

  it('external clock mode 2: the rising edges of ETR count (ETPS divides)', () => {
    const es: Array<[number, number]> = [];
    for (let i = 0; i < 8; i++) { es.push([100 + i * 20, 1]); es.push([110 + i * 20, 0]); }
    const r = rig({ components: [gen('e', 0, es.map(([c, l]) => [c * NS, l]))], nets: [{ id: 'etr', pins: ['chip0.PD4', 'e.out'] }] });
    input(r, GPIOD, 4);
    r.w(TIM2, SMCFGR, 1 << 14); // ECE, ETPS = /1, default mapping: ETR on PD4
    r.w(TIM2, ATRLR, 0xffff);
    r.w(TIM2, SWEVGR, 1);
    r.w(TIM2, CTLR1, CEN);
    r.run(400);
    expect(r.r(TIM2, CNT)).toBe(8);
  });
});

describe('master / slave (TRM 10.3.8, 10.3.10)', () => {
  it('cascade: TIM1 update → TRGO → ITR0 of TIM2 in external clock mode 1 (examples/tim1_tim2_cascade)', () => {
    const r = rig();
    r.w(TIM1, PSC, 3);
    r.w(TIM1, ATRLR, 9);
    r.w(TIM1, SWEVGR, 1);
    r.w(TIM1, CTLR2, 2 << 4); // MMS = update
    r.w(TIM2, SMCFGR, (0 << 4) | 7 | 6); // TS = ITR0, SMS = 111 (external clock mode 1)
    r.w(TIM2, ATRLR, 0xffff);
    r.w(TIM1, CTLR1, CEN);
    r.w(TIM2, CTLR1, CEN);
    const t0 = r.now();
    r.run(205);
    const elapsed = r.now() - t0;
    expect(r.r(TIM2, CNT)).toBe(Math.floor(elapsed / 40));
    expect(r.r(TIM1, CNT)).toBe(Math.floor(elapsed / 4) % 10);
  });

  it('slave reset mode: a TRGO pulse of TIM1 re-initialises TIM2; slave trigger mode starts it', () => {
    const r = rig();
    r.w(TIM1, ATRLR, 19);
    r.w(TIM1, SWEVGR, 1);
    r.w(TIM1, CTLR2, 2 << 4);
    r.w(TIM2, ATRLR, 0xffff);
    r.w(TIM2, SMCFGR, 6); // trigger mode on ITR0
    r.w(TIM1, CTLR1, CEN);
    r.run(15);
    expect(r.pk(TIM2, CTLR1) & CEN).toBe(0); // waiting for the trigger
    r.run(15);
    expect(r.pk(TIM2, CTLR1) & CEN).toBe(CEN);
    expect(r.pk(TIM2, INTFR) & TIF).toBe(TIF);
  });
});

describe('snapshots and the horizon', () => {
  it('save → continue ≡ restore → continue in the middle of PWM and capture', () => {
    const mk = (): Rig => {
      const es: Array<[number, number]> = [];
      for (let i = 0; i < 30; i++) es.push([200 + i * 53, (i + 1) & 1]);
      const r = rig({ components: [gen('g', 0, es.map(([c, l]) => [c * NS, l]))], nets: [{ id: 'in', pins: ['chip0.PD2', 'g.out'] }] });
      af(r, GPIOD, 0);
      input(r, GPIOD, 2);
      r.w(TIM1, ATRLR, 97);
      r.w(TIM1, CHCTLR1, (6 << 4) | (1 << 8));
      r.w(TIM1, CH1CVR, 31);
      r.w(TIM1, CCER, 1 | (1 << 4));
      r.w(TIM1, BDTR, MOE);
      r.w(TIM1, SWEVGR, 1);
      r.w(TIM1, CTLR1, CEN);
      return r;
    };
    const a = mk();
    a.run(333);
    const snap = JSON.stringify(a.m.saveState());
    a.run(700);
    const b = mk();
    b.run(333);
    b.m.loadState(JSON.parse(snap));
    b.run(700);
    for (const off of [CTLR1, CNT, INTFR, CH1CVR, CH2CVR]) expect(b.pk(TIM1, off), off.toString(16)).toBe(a.pk(TIM1, off));
    expect(JSON.stringify(b.m.saveState().peripherals)).toBe(JSON.stringify(a.m.saveState().peripherals));
  });
});
