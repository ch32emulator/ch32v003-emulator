// M11: a timer capture on one chip driven by the PWM of another chip: the causal scheduler gives bit for bit the result of the lockstep
// (ZADANI.md §6.4, §6.7, §13), also with variations and another length of the batch, and after a stop in the capture interrupt, which
// needs the rollback of the other chip (§7.2).
import { describe, expect, it } from 'vitest';
import type { BoardConfig } from '../src/board/board';
import { diffBoards } from './helpers/compare';
import { multiBoard } from './helpers/multi';

const MS = 1_000_000;
const chips = [{ id: 'A', elf: 'tim1_pwm_complementary_outputs.elf' }, { id: 'B', elf: 'input_capture.elf' }];
// the PWM of A (CH1 on PC6 with the remap of the example) drives the capture input TI1 (PD2) of B
const nets: BoardConfig['nets'] = [{ id: 'pwm', pins: ['A.PC6', 'B.PD2'] }];

describe('causal = lockstep: TIM capture on B driven by the PWM of A', () => {
  it('dev profile; B captures the edges of A (period 2.08 ms, high time = CCR1)', () => {
    const l = multiBoard(chips, nets, { scheduler: 'lockstep' });
    const c = multiBoard(chips, nets, { scheduler: 'causal' });
    l.board.runUntilTime(135 * MS);
    c.board.runUntilTime(135 * MS);
    expect(diffBoards(l.board, c.board)).toBeNull();
    expect(c.text('B')).toBe(l.text('B'));
    const lines = c.text('B').split('\n').filter((x) => /^capture [01] \d+$/.test(x)).map((x) => Number(x.split(' ')[2]));
    expect(lines.length).toBeGreaterThanOrEqual(8);
    // rising → falling = CCR1 (5000) · 10 cycles = 50000 cycles at 48 MHz; the capture counter ticks at 1 MHz (PSC 47)
    const diff = (a: number, b: number): number => (a - b + 65536) % 65536;
    expect(Math.abs(diff(lines[4]!, lines[3]!) - 1042)).toBeLessThanOrEqual(2); // 50000 / 48
  }, 300_000);

  it('standalone profile with variations, seed 5', () => {
    const l = multiBoard(chips, nets, { scheduler: 'lockstep', profile: 'standalone', seed: 5 });
    const c = multiBoard(chips, nets, { scheduler: 'causal', profile: 'standalone', seed: 5 });
    l.board.runUntilTime(125 * MS);
    c.board.runUntilTime(125 * MS);
    expect(diffBoards(l.board, c.board)).toBeNull();
  }, 300_000);

  it('another length of the batch gives the same result', () => {
    const l = multiBoard(chips, nets, { scheduler: 'lockstep' });
    const c = multiBoard(chips, nets, { scheduler: 'causal', batchNs: 173_000 });
    l.board.runUntilTime(125 * MS);
    c.board.runUntilTime(125 * MS);
    expect(diffBoards(l.board, c.board)).toBeNull();
  }, 300_000);

  it('a breakpoint in the capture interrupt of B: all chips stand in the lockstep cut, timers included', () => {
    const mk = (scheduler: 'lockstep' | 'causal') => {
      const mb = multiBoard(chips, nets, { scheduler });
      const b = mb.board.chip('B');
      b.debug.addBreakpoint(b.symbolAddress('TIM1_CC_IRQHandler')!);
      return mb;
    };
    const l = mk('lockstep');
    const c = mk('causal');
    const rl = l.board.runUntilTime(135 * MS);
    const rc = c.board.runUntilTime(135 * MS);
    expect(rc).toEqual(rl);
    expect(rc.reason).toBe('halted');
    expect(diffBoards(l.board, c.board)).toBeNull();
  }, 300_000);
});
