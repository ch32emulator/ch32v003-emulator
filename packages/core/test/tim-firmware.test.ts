// M11: the timer examples of ch32fun on the emulated chip (ZADANI.md §8.3, faze/F5): tim1_pwm, tim2_pwm, tim2_pwm_remap,
// tim1_pwm_complementary_outputs (dead time), tim1_phase_shifted_pwm (the CH3 part; the DMA part comes with M12),
// tim1_tim2_cascade, input_capture (the chip's own square wave looped back), tim2_encoder (generators on the inputs).
import { describe, expect, it } from 'vitest';
import { Board } from '../src/board/board';
import type { BoardConfig } from '../src/board/board';
import type { ComponentSpec } from '../src/components/component';
import { utf8Decode } from '../src/util/utf8';
import { firmware } from './helpers/machine';
import { edges, pwm } from './helpers/waves';

const TIM1 = 0x40012c00;
const TIM2 = 0x40000000;
const MS = 1_000_000;

function fw(elf: string, o: { components?: ComponentSpec[]; nets?: BoardConfig['nets'] } = {}): { board: Board; text(): string } {
  const board = new Board({ chips: [{ chipId: 'chip0', timing: { model: 'calibrated' } }], components: o.components ?? [], nets: o.nets ?? [] });
  board.chips[0]!.loadElf(firmware(elf));
  const out: number[] = [];
  return {
    board,
    text: () => {
      for (const c of board.takeConfirmedOutput()) out.push(...c.bytes);
      return utf8Decode(out);
    },
  };
}

const reg = (b: Board, base: number, off: number): number => b.chips[0]!.bus.peek(base + off, 4);

/**
 * Check the PWM on `pin`: the period is (ARR + 1)(PSC + 1) cycles of HCLK and the high time follows CCR and the polarity, measured in a
 * window in which the compare value does not change.
 */
/** Run until `value()` changes (the firmware has just set a new value), so that the following window starts at the beginning of a constant stretch. */
function untilChange(b: Board, value: () => number, maxNs = 40 * MS): void {
  const v0 = value();
  const end = b.timeNs + maxNs;
  while (value() === v0 && b.timeNs < end) b.runUntilTime(b.timeNs + 20_000);
  expect(value(), 'the value changes').not.toBe(v0);
}

function checkPwm(b: Board, base: number, ch: number, pin: string, o: { inverted: boolean; windowNs?: number; comp?: boolean }): void {
  untilChange(b, () => reg(b, base, 0x34 + 4 * ch));
  const t0 = b.timeNs;
  const ccr = reg(b, base, 0x34 + 4 * ch);
  const arr = reg(b, base, 0x2c);
  const psc = reg(b, base, 0x28);
  b.runUntilTime(t0 + (o.windowNs ?? 250_000));
  expect(reg(b, base, 0x34 + 4 * ch), 'CCR changed in the window').toBe(ccr);
  const hclk = b.chips[0]!.time.freqHz;
  const periodNs = ((arr + 1) * (psc + 1) * 1e9) / hclk;
  const m = pwm(b, 0, pin, t0 + 20_000, b.timeNs);
  expect(m.rises.length, `${pin}: edges in the window`).toBeGreaterThanOrEqual(3);
  expect(m.periodNs).toBeGreaterThan(periodNs - 2);
  expect(m.periodNs).toBeLessThan(periodNs + 2);
  const frac = Math.min(ccr, arr + 1) / (arr + 1);
  const expected = o.inverted ? 1 - frac : frac;
  expect(m.duty).toBeGreaterThan(expected - 0.01);
  expect(m.duty).toBeLessThan(expected + 0.01);
}

describe('examples/tim1_pwm', () => {
  it('CH1N (PD0, active low) and CH4 (PC4, active low) at 187.5 kHz with the duty of CH1CVR / CH4CVR', () => {
    const { board } = fw('tim1_pwm.elf');
    board.runUntilTime(160 * MS);
    expect(reg(board, TIM1, 0x00) & 1).toBe(1);
    checkPwm(board, TIM1, 0, 'PD0', { inverted: true });
    checkPwm(board, TIM1, 3, 'PC4', { inverted: true });
    // the pulse width is changed by the main loop: the duty follows over the run
    const seen = new Set<number>();
    for (let i = 0; i < 6; i++) { board.runUntilTime(board.timeNs + 5 * MS); seen.add(reg(board, TIM1, 0x34)); }
    expect(seen.size).toBeGreaterThan(1);
  }, 120_000);
});

describe('examples/tim2_pwm', () => {
  it('CH1 (PD4), CH2 (PD3) and CH4 (PD7) at 187.5 kHz, polarity from CCER', () => {
    const { board } = fw('tim2_pwm.elf');
    board.runUntilTime(160 * MS);
    expect(reg(board, TIM2, 0x00) & 1).toBe(1);
    const ccer = reg(board, TIM2, 0x20);
    checkPwm(board, TIM2, 0, 'PD4', { inverted: (ccer & 2) !== 0 });
    checkPwm(board, TIM2, 1, 'PD3', { inverted: (ccer & 0x20) !== 0 });
    checkPwm(board, TIM2, 3, 'PD7', { inverted: (ccer & 0x2000) !== 0 });
  }, 120_000);
});

describe('examples/tim2_pwm_remap', () => {
  it('the PWM moves between the default pins (PD4, PD3) and the remapped ones (PC1, PC7) when the firmware toggles AFIO_PCFR1', () => {
    const { board, text } = fw('tim2_pwm_remap.elf');
    const active = (pin: string, t0: number, t1: number): boolean => edges(board, 0, pin, t0, t1).length > 3;
    board.runUntilTime(700 * MS); // the first sweep (255 · 5 ms) is on the default pins
    expect((reg(board, 0x40010000, 4) >> 8) & 3).toBe(0);
    expect(active('PD4', board.timeNs - 2 * MS, board.timeNs)).toBe(true);
    expect(active('PD3', board.timeNs - 2 * MS, board.timeNs)).toBe(true);
    expect(active('PC1', board.timeNs - 2 * MS, board.timeNs)).toBe(false);
    board.runUntilTime(1900 * MS); // after the toggle, in the middle of the second sweep
    expect((reg(board, 0x40010000, 4) >> 8) & 3).toBe(3);
    expect(active('PC1', board.timeNs - 2 * MS, board.timeNs)).toBe(true);
    expect(active('PC7', board.timeNs - 2 * MS, board.timeNs)).toBe(true);
    expect(active('PD4', board.timeNs - 2 * MS, board.timeNs)).toBe(false);
    expect(text()).toContain('Full Remapping');
  }, 300_000);
});

describe('examples/tim1_pwm_complementary_outputs', () => {
  it('CH1 (PC6) and CH1N (PC3) with partial remap 1: period 10 · 10001 cycles; the gap between them is the dead time DTG', () => {
    const { board } = fw('tim1_pwm_complementary_outputs.elf');
    board.runUntilTime(160 * MS);
    expect(reg(board, 0x40010000, 4) >> 6 & 3).toBe(1);
    untilChange(board, () => reg(board, TIM1, 0x44) & 0xff, 60 * MS);
    const dtg = reg(board, TIM1, 0x44) & 0xff;
    const t0 = board.timeNs;
    board.runUntilTime(t0 + 8 * MS);
    expect(reg(board, TIM1, 0x44) & 0xff, 'dead time constant in the window').toBe(dtg);
    const hclk = board.chips[0]!.time.freqHz;
    // both pins are active low (CC1P = CC1NP = 1): the gap is the time during which both are high
    const a = edges(board, 0, 'PC6', t0 + 1 * MS, board.timeNs);
    const b = edges(board, 0, 'PC3', t0 + 1 * MS, board.timeNs);
    const periodNs = (10 * 10001 * 1e9) / hclk;
    const rises = a.filter((e, i) => i > 0 && e.level === 1).map((e) => e.t);
    expect(rises.length).toBeGreaterThanOrEqual(3);
    expect((rises[2]! - rises[0]!) / 2).toBeGreaterThan(periodNs - 5);
    expect((rises[2]! - rises[0]!) / 2).toBeLessThan(periodNs + 5);
    const level = (e: ReadonlyArray<{ t: number; level: number }>, t: number): number => e.filter((x) => x.t <= t).pop()?.level ?? 0;
    let both = 0;
    const from = rises[0]!;
    const to = rises[2]!;
    // sum the time both pins are high over two periods (two gaps per period) with a resolution of 1/4 cycle
    const step = 1e9 / hclk / 4;
    for (let t = from; t < to; t += step) if (level(a, t) === 1 && level(b, t) === 1) both += step;
    // DTG < 128: DT = DTG · Tdts
    const dtNs = ((dtg & 0x80) === 0 ? dtg : 0) * 1e9 / hclk;
    expect(both / 4).toBeGreaterThan(dtNs - 1e9 / hclk);
    expect(both / 4).toBeLessThan(dtNs + 1e9 / hclk);
  }, 120_000);
});

describe('examples/tim1_phase_shifted_pwm', () => {
  it('CH3 on PC3: a PWM of period (ATRLR + 1) cycles (the DMA-driven PC6 comes with M12)', () => {
    const { board } = fw('tim1_phase_shifted_pwm.elf');
    board.runUntilTime(200 * MS);
    expect(reg(board, TIM1, 0x00) & 1).toBe(1);
    const arr = reg(board, TIM1, 0x2c);
    const psc = reg(board, TIM1, 0x28);
    const hclk = board.chips[0]!.time.freqHz;
    const t0 = board.timeNs;
    board.runUntilTime(t0 + 6 * MS);
    const m = pwm(board, 0, 'PC3', t0, board.timeNs);
    expect(m.rises.length).toBeGreaterThanOrEqual(3);
    const periodNs = ((arr + 1) * (psc + 1) * 1e9) / hclk;
    expect(Math.abs(m.periodNs - periodNs)).toBeLessThan(2);
  }, 120_000);
});

describe('examples/tim1_tim2_cascade', () => {
  it('TIM1 divides HCLK to 1 kHz and its update clocks TIM2: the printed time is s.ms', () => {
    const { board, text } = fw('tim1_tim2_cascade.elf');
    board.runUntilTime(1300 * MS);
    const lines = text().split(/\r?\n/).filter((l) => /^\d+\.\d{3} s$/.test(l));
    expect(lines.length).toBeGreaterThanOrEqual(3);
    const seconds = lines.map((l) => {
      const [s, ms] = l.split(' ')[0]!.split('.');
      return Number(s) * 1000 + Number(ms);
    });
    // the lines are 500 ms apart (Delay_Ms(500) + the time of printf); the first one is printed right after the start of the timers
    for (let i = 1; i < seconds.length; i++) {
      expect(seconds[i]! - seconds[i - 1]!).toBeGreaterThanOrEqual(499);
      expect(seconds[i]! - seconds[i - 1]!).toBeLessThanOrEqual(504);
    }
    expect(seconds[0]!).toBeLessThan(5);
  }, 240_000);
});

describe('examples/input_capture', () => {
  it('the square wave of PD0 looped back to the CH1 pin PD2: rising edges 2 ms apart, falling edges 1 ms after them (µs counter)', () => {
    const { board, text } = fw('input_capture.elf', { nets: [{ id: 'loop', pins: ['chip0.PD0', 'chip0.PD2'] }] });
    board.runUntilTime(120 * MS);
    const lines = text().split(/\r?\n/).filter((l) => /^capture [01] \d+$/.test(l)).map((l) => l.split(' ').slice(1).map(Number) as [number, number]);
    expect(lines.length).toBeGreaterThanOrEqual(6);
    const rising = lines.filter(([c]) => c === 1).map(([, v]) => v);
    const falling = lines.filter(([c]) => c === 0).map(([, v]) => v);
    const diff = (a: number, b: number): number => (a - b + 65536) % 65536;
    // each half period is Delay_Ms(1) (SysTick, exactly 1000 µs) plus the time the loop needs for printf; the first two captures are start-up
    expect(rising.length).toBeGreaterThanOrEqual(3);
    for (let i = 1; i < Math.min(falling.length, rising.length); i++) {
      const high = diff(falling[i]!, rising[i]!);
      expect(high).toBeGreaterThanOrEqual(1000);
      expect(high).toBeLessThan(1200);
    }
    for (let i = 2; i < rising.length; i++) {
      const low = diff(rising[i]!, falling[i - 1]!);
      expect(low).toBeGreaterThanOrEqual(1000);
      expect(low).toBeLessThan(1200);
    }
  }, 120_000);
});

describe('examples/tim2_encoder', () => {
  it('a quadrature encoder on PC5 (CH1) and PC2 (CH2): the position follows every edge, up and down', () => {
    // 12 steps up (A leads B), then 5 steps down; 100 µs per phase from 300 ms on
    const steps: Array<[number, number]> = []; // [a, b] states of a Gray sequence
    const seq: Array<[number, number]> = [[0, 0], [1, 0], [1, 1], [0, 1]];
    let idx = 0;
    const a: Array<{ tNs: number; level: number }> = [];
    const b: Array<{ tNs: number; level: number }> = [];
    let t = 300 * MS;
    const move = (dirUp: boolean): void => {
      idx = (idx + (dirUp ? 1 : 3)) % 4;
      const [sa, sb] = seq[idx]!;
      const la = a.length ? a[a.length - 1]!.level : 0;
      const lb = b.length ? b[b.length - 1]!.level : 0;
      if (sa !== la) a.push({ tNs: t, level: sa });
      if (sb !== lb) b.push({ tNs: t, level: sb });
      t += 100_000;
      steps.push([sa, sb]);
    };
    for (let i = 0; i < 12; i++) move(true);
    for (let i = 0; i < 5; i++) move(false);
    const components: ComponentSpec[] = [
      { id: 'ga', type: 'generator', waveform: { kind: 'edges', initial: 0, edges: a } },
      { id: 'gb', type: 'generator', waveform: { kind: 'edges', initial: 0, edges: b } },
    ];
    const { board, text } = fw('tim2_encoder.elf', { components, nets: [{ id: 'A', pins: ['chip0.PC5', 'ga.out'] }, { id: 'B', pins: ['chip0.PC2', 'gb.out'] }] });
    board.runUntilTime(400 * MS);
    expect(reg(board, 0x40000000, 0x08) & 7).toBe(3);
    // 12 up and 5 down: 7 steps net (every phase change is one count in encoder mode 3)
    const lines = text().split(/\r?\n/).filter((l) => l.startsWith('Position'));
    expect(lines.length).toBeGreaterThan(1);
    const last = lines[lines.length - 1]!;
    expect(last).toMatch(/relative=7 /);
  }, 120_000);
});
