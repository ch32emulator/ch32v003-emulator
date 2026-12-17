// M16, P17 (a), P18 (a): the standby stops the clocks of a chip (docs/PWR.md): on a board with another chip causal = lockstep, a session that starts in the middle of a standby, steps forwards and
// backwards over it, what a debugger sees meanwhile, the instruction model, and the older model of the CH32V00x.
import { describe, expect, it } from 'vitest';
import { Board } from '../src/board/board';
import { CpuState } from '../src/cpu/cpu';
import type { Machine } from '../src/machine';
import { addi, jal, li, lw, sw, wordsToBytes } from './helpers/asm';
import { describeBoard, diffBoards } from './helpers/compare';

const RCC = 0x40021000, EXTI = 0x40010400, AFIO = 0x40010000, GPIOC = 0x40011000, GPIOD = 0x40011400, TIM1 = 0x40012c00, TIM2 = 0x40000000, STK = 0xe000f000, PWR = 0x40007000, SCTLR = 0xe000ed10;
const US = 1000, MS = 1_000_000;
const WFI = 0x10500073;

const put = (base: number, list: ReadonlyArray<readonly [number, number]>): number[] => [...li(8, base), ...list.flatMap(([o, v]) => [...li(9, v), sw(9, 8, o)])];
const DEEP_WFE = (1 << 3) | (1 << 2);

/**
 * a: TIM1 makes a PWM of 20 µs on PD2, TIM2 counts the edges of PD4 (the PWM of b), the SysTick runs, lines 4 (PD4, falling) and 9 (AWU, each 0.85 ms) are events; then for ever: work, a
 * pulse on PC0, the event that is registered already away, standby. x13 counts the wake-ups, x15 holds the SysTick behind each.
 */
const setupA = [
  ...put(RCC, [[4, 0], [0x18, (1 << 11) | (1 << 5) | (1 << 4) | 1], [0x1c, (1 << 28) | 1], [0x24, 1]]),
  ...put(GPIOC, [[0, 0x44444443]]), ...put(GPIOD, [[0, 0x44444b44]]),
  ...put(TIM1, [[0x2c, 479], [0x34, 100], [0x18, 0x60], [0x20, 1], [0x44, 0x8000], [0x14, 1], [0, 1]]),
  ...put(TIM2, [[0x2c, 0xffff], [0x18, 1], [0x20, 1], [0x08, 0x57], [0, 1]]),
  ...put(STK, [[0, 5]]),
  ...put(AFIO, [[8, 3 << 8]]), ...put(EXTI, [[4, 0x210], [8, 0x200], [12, 0x10]]),
  ...put(PWR, [[0, 2], [0x10, 2], [0x0c, 49], [8, 2]]),
  ...li(13, 0), ...li(10, SCTLR), ...li(11, DEEP_WFE | (1 << 5)), ...li(12, DEEP_WFE), ...li(14, STK),
];
const bodyA = [...put(GPIOC, [[0x10, 1]]), ...new Array<number>(40).fill(addi(5, 5, 1)), ...put(GPIOC, [[0x10, 0x10000]]), sw(11, 10, 0), sw(12, 10, 0), WFI, WFI, addi(13, 13, 1), lw(15, 14, 8)];
const programA = [...setupA, ...bodyA, jal(0, -4 * bodyA.length)];
const SLEEP_PC = 4 * (setupA.length + bodyA.length - 3); // the second wfi

/** b: a PWM of `period` cycles on PD2, TIM2 counts the PWM of a, line 4 of EXTI sees its pulses. */
const programB = (period: number): number[] => [
  ...put(RCC, [[4, 0], [0x18, (1 << 11) | (1 << 5) | 1], [0x1c, 1]]),
  ...put(GPIOD, [[0, 0x44444b44]]),
  ...put(TIM1, [[0x28, 7], [0x2c, period / 8 - 1], [0x34, period / 16], [0x18, 0x60], [0x20, 1], [0x44, 0x8000], [0x14, 1], [0, 1]]),
  ...put(TIM2, [[0x2c, 0xffff], [0x18, 1], [0x20, 1], [0x08, 0x57], [0, 1]]),
  ...put(AFIO, [[8, 2 << 8]]), ...put(EXTI, [[4, 0x10], [8, 0x10]]),
  jal(0, 0),
];

function mk(scheduler: 'lockstep' | 'causal', batchNs: number, model: 'instruction' | 'calibrated', o: { budgetBytes?: number; period?: number } = {}): Board {
  const b = new Board({
    scheduler,
    batchNs,
    chips: [
      { chipId: 'a', timing: { model }, ramInit: { mode: 'zero' }, clock: { lsiHz: 117_000 } },
      { chipId: 'b', timing: { model }, clock: { hsiHz: 24_200_000 } },
    ],
    nets: [{ id: 'w', pins: ['a.PD2', 'b.PD4'] }, { id: 'x', pins: ['a.PC0', 'b.PC4'] }, { id: 'y', pins: ['b.PD2', 'a.PD4'] }],
    reverse: { intervalNs: 300 * US, budgetBytes: o.budgetBytes ?? 1e8 },
  });
  const [a, r] = b.chips as [Machine, Machine];
  a.bus.writeFlashDirect(0, wordsToBytes(programA));
  r.bus.writeFlashDirect(0, wordsToBytes(programB(o.period ?? 120_000)));
  return b;
}
const pk = (m: Machine, a: number): number => m.bus.peek(a, 4) >>> 0;
/** The other chip keeps the state of the stop it was held at when the board goes back (as in reverse.test.ts). */
const noState = (v: string): string => v.replace(/"state":\d/, '"state":_');

describe('a chip that goes into the standby again and again beside another one', () => {
  it.each(['instruction', 'calibrated'] as const)('causal = lockstep for every batch length; the timers of the sleeper stand, for its neighbour and for itself (%s)', (model) => {
    const run = (scheduler: 'lockstep' | 'causal', batchNs: number): Board => {
      const b = mk(scheduler, batchNs, model);
      b.runUntilTime(12 * MS);
      return b;
    };
    const ref = run('lockstep', 1000);
    const [a, r] = ref.chips as [Machine, Machine];
    expect(a.warnings.records.some((w) => w.id === 'W-PWR-STANDBY')).toBe(true);
    // 13 events of the AWU and 2 edges of b (each 5 ms) in 12 ms
    const wakes = a.cpu.regs[13]!;
    expect(wakes).toBeGreaterThanOrEqual(13);
    expect(wakes).toBeLessThanOrEqual(16);
    // b sees the PWM of a only while the clocks of a run: 0.28 ms of each 0.85 ms with the times of the chip, hardly at all when it wakes at once
    const pulses = pk(r, TIM2 + 0x24);
    if (model === 'calibrated') {
      expect(pulses).toBeGreaterThan(wakes * 12);
      expect(pulses).toBeLessThan(wakes * 16 + 20);
    } else expect(pulses).toBeLessThan(20);
    // its own SysTick counted the same time, its board time went on
    expect(Math.abs(pk(a, STK + 8) / 480 - pulses)).toBeLessThan(6);
    for (const batch of [1000, 7919, 50_000]) expect(diffBoards(run('causal', batch), run('lockstep', batch)), `${batch} ns`).toBeNull();
  }, 240_000);

  it('causal = lockstep when the edges of the neighbour come all the time, also around the moment at which the clocks stop', () => {
    for (const period of [800, 1568, 4000]) {
      const run = (scheduler: 'lockstep' | 'causal', batchNs: number): Board => {
        const b = mk(scheduler, batchNs, 'calibrated', { period });
        b.runUntilTime(4 * MS);
        return b;
      };
      expect(diffBoards(run('causal', 5003), run('lockstep', 5003)), `${period} cycles`).toBeNull();
    }
  }, 240_000);

  it('a session that starts in the middle of a standby ends like the original', () => {
    const b = mk('causal', 1000, 'calibrated', { budgetBytes: 1 }); // only the newest checkpoint stays
    const a = b.chips[0]!;
    b.runUntilTime(3 * MS);
    while (!a.standing) b.runUntilTime(b.timeNs + 50 * US);
    b.runUntilTime(b.timeNs + 150 * US);
    expect(a.standing).toBe(true);
    const start = b.timeline().startNs;
    const again = Board.fromSession(b.exportSession());
    expect(again.timeNs).toBe(start);
    expect(again.chips[0]!.standing).toBe(true);
    for (const x of [b, again]) x.runUntilTime(8 * MS);
    expect(a.cpu.regs[13]).toBeGreaterThan(6);
    const state = (x: Board): Record<string, string> => Object.fromEntries(Object.entries(describeBoard(x)).filter(([k]) => !k.startsWith('net'))); // the histories begin with the session
    expect(state(again)).toEqual(state(b));
  }, 60_000);

  it('a snapshot taken in the standby goes on identically', () => {
    const a = mk('causal', 1000, 'calibrated');
    a.runUntilTime(2 * MS);
    while (!a.chips[0]!.standing) a.runUntilTime(a.timeNs + 50 * US);
    const snap = structuredClone(a.saveState());
    const b = mk('causal', 1000, 'calibrated');
    b.loadState(snap);
    expect(b.chips[0]!.standing).toBe(true);
    for (const x of [a, b]) x.runUntilTime(6 * MS);
    const state = (x: Board): Record<string, string> => Object.fromEntries(Object.entries(describeBoard(x)).map(([k, v]) => [k, v.replace(/"delayed":\[[^\]]*\]/g, '')])); // what the PFIC has passed on already
    expect(state(b)).toEqual(state(a));
  }, 60_000);

  it.each(['causal', 'lockstep'] as const)('steps over the standby and back again give the same states (%s)', (scheduler) => {
    const b = mk(scheduler, 2 * MS, 'calibrated'); // a step over a sleep ends with the batch
    const a = b.chips[0]!;
    a.debug.addBreakpoint(SLEEP_PC);
    for (let k = 0; k < 2; k++) {
      expect(b.runUntilTime(20 * MS).reason).toBe('halted');
      expect(a.cpu.pc).toBe(SLEEP_PC);
      if (k === 0) b.resume();
    }
    a.debug.removeBreakpoint(SLEEP_PC);
    const t0 = b.timeNs, c0 = a.cpu.cycles;
    const seen: Array<Record<string, string>> = [describeBoard(b)];
    const pcs = [a.cpu.pc];
    const times = [b.timeNs];
    for (let k = 0; k < 6; k++) {
      expect(b.step('a').reason).toBe('halted');
      pcs.push(a.cpu.pc);
      times.push(b.timeNs);
      seen.push(describeBoard(b));
    }
    // the wfi, then the instruction behind it: about 0.8 ms later, of which the chip counted 0.28 ms
    expect(pcs[2]).toBe(SLEEP_PC + 8);
    expect(b.timeNs - t0).toBeGreaterThan(700 * US);
    expect((a.cpu.cycles - c0) / 24).toBeLessThan(300);
    for (let k = 5; k >= 0; k--) {
      expect(b.reverseStep('a').kind).toBe('stopped');
      expect([a.cpu.pc, b.timeNs], `step ${k}`).toEqual([pcs[k], times[k]]);
      for (const [name, v] of Object.entries(describeBoard(b))) expect(noState(v), `state ${k}, ${name}`).toBe(noState(seen[k]![name]!));
    }
    for (let k = 1; k <= 6; k++) b.step('a');
    for (const [name, v] of Object.entries(describeBoard(b))) expect(noState(v), name).toBe(noState(seen[6]![name]!));
  }, 120_000);

  it('a jump back to the middle of a standby and forward again', () => {
    const b = mk('causal', 1000, 'calibrated');
    const a = b.chips[0]!;
    b.runUntilTime(3 * MS);
    while (!a.standing) b.runUntilTime(b.timeNs + 50 * US);
    const at = b.timeNs;
    const there = describeBoard(b);
    b.runUntilTime(9 * MS);
    const end = describeBoard(b);
    b.seek(at);
    expect(a.standing).toBe(true);
    for (const [name, v] of Object.entries(describeBoard(b))) expect(noState(v), name).toBe(noState(there[name]!));
    b.resume();
    b.runUntilTime(9 * MS);
    for (const [name, v] of Object.entries(describeBoard(b))) expect(noState(v), name).toBe(noState(end[name]!));
  }, 60_000);
});

describe('one chip', () => {
  function lone(program: readonly number[], model: 'instruction' | 'calibrated' = 'calibrated', part?: string): { b: Board; m: Machine } {
    const b = new Board({ chips: [{ timing: { model }, ramInit: { mode: 'zero' }, ...(part ? { part } : {}) }] });
    const m = b.chips[0]!;
    m.bus.writeFlashDirect(0, wordsToBytes(program));
    return { b, m };
  }
  const alone = [...setupA, sw(11, 10, 0), sw(12, 10, 0), WFI, WFI, lw(15, 14, 8), addi(13, 13, 1), jal(0, 0)];

  it('a debugger sees the counters stand and can change them; the watchdog and the AWU go on', () => {
    const { b, m } = lone(alone);
    b.runUntilTime(300 * US);
    expect(m.standing).toBe(true);
    const [cnt, stk] = [pk(m, TIM1 + 0x24), pk(m, STK + 8)];
    b.runUntilTime(700 * US);
    expect(m.standing).toBe(true);
    expect([pk(m, TIM1 + 0x24), pk(m, STK + 8)]).toEqual([cnt, stk]);
    m.bus.write(STK + 8, 4, 1_000_000);
    expect(pk(m, STK + 8)).toBe(1_000_000);
    b.runUntilTime(800 * US);
    expect(pk(m, STK + 8)).toBe(1_000_000);
    b.runUntilTime(1_500 * US);
    expect(m.cpu.regs[13]).toBe(1);
    // counted on from there: 5930 cycles of the HSI until the core read it
    expect(m.cpu.regs[15]! - 1_000_000).toBeGreaterThan(5920);
    expect(m.cpu.regs[15]! - 1_000_000).toBeLessThan(5960);
  });

  it('a pause in the standby and on: nothing is lost', () => {
    const { b, m } = lone(alone);
    b.runUntilTime(700 * US);
    b.halt();
    expect(m.cpu.state).toBe(CpuState.HALTED);
    b.resume();
    b.runUntilTime(3 * MS);
    const ref = lone(alone);
    ref.b.runUntilTime(3 * MS);
    expect(diffBoards(b, ref.b)).toBeNull();
  });

  it('a reset in the standby: the clocks run again', () => {
    const { b, m } = lone(alone);
    b.runUntilTime(700 * US);
    expect(m.standing).toBe(true);
    m.resetChip();
    expect(m.standing).toBe(false);
    expect(m.cpu.state).toBe(CpuState.RUNNING);
    b.runUntilTime(1_400 * US);
    expect(m.cpu.regs[13]).toBe(0); // it sleeps again
    b.runUntilTime(3 * MS);
    expect(m.cpu.regs[13]).toBe(1);
  });

  it('the instruction model stops the clocks at the wfi and wakes at once (P18 a)', () => {
    const { b, m } = lone(alone, 'instruction');
    b.runUntilTime(700 * US);
    expect(m.standing).toBe(true);
    const stk = pk(m, STK + 8);
    b.runUntilTime(3 * MS);
    expect(m.cpu.regs[13]).toBe(1);
    expect(m.cpu.regs[15]! - stk).toBeLessThan(10);
  });

  it('CH32V00x: the older model, not measured: the timers run on through the standby', () => {
    const { b, m } = lone(alone, 'instruction', 'CH32V006F8P7');
    b.runUntilTime(700 * US);
    expect(m.cpu.standby).toBe(true);
    expect(m.standing).toBe(false);
    const stk = pk(m, STK + 8);
    b.runUntilTime(800 * US);
    expect(pk(m, STK + 8) - stk).toBe(2400);
  });
});
