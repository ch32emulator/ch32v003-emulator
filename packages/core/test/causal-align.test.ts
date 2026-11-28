// M9 step 6: stops of a board run by the causal scheduler, alignment with rollback (ZADANI.md §7.2, §10.4, §13): the stopped board equals the lockstep
// reference in the same cut, the earliest stop wins, steps and changes while stopped are the same as in the lockstep.
import { describe, expect, it } from 'vitest';
import { Board } from '../src/board/board';
import type { BoardConfig } from '../src/board/board';
import { HaltReason } from '../src/cpu/cpu';
import { diffBoards } from './helpers/compare';
import { jal, nop, wordsToBytes } from './helpers/asm';
import { PING_NETS, multiBoard, ringChips, ringNets } from './helpers/multi';

const MS = 1_000_000;
const spin = (n: number): number[] => [...Array.from({ length: n }, () => nop()), jal(0, -4 * n)];

function independent(scheduler: 'lockstep' | 'causal', bps: ReadonlyArray<readonly [string, number]>, clocks = [24_000_000, 24_000_000, 24_000_000]): Board {
  const b = new Board({ scheduler, chips: clocks.map((hsiHz, i) => ({ chipId: `S${i}`, timing: { model: 'instruction' as const }, clock: { hsiHz } })) });
  for (const c of b.chips) c.bus.writeFlashDirect(0, wordsToBytes(spin(300)));
  for (const [id, at] of bps) b.chip(id).debug.addBreakpoint(at * 4);
  return b;
}

describe('breakpoint on one chip: all chips stand in the lockstep cut', () => {
  it.each([['S0'], ['S1'], ['S2']] as const)('independent chips, breakpoint on %s', (id) => {
    const l = independent('lockstep', [[id, 200]]);
    const c = independent('causal', [[id, 200]]);
    const rl = l.runBatch();
    const rc = c.runBatch();
    expect(rc).toEqual(rl);
    expect(rc).toMatchObject({ reason: 'halted', chipId: id });
    expect(diffBoards(l, c)).toBeNull();
    expect(c.stats.rollbacks).toBeGreaterThanOrEqual(0);
  });

  it('uart_ring: a breakpoint in the handler of a node, the other chips are behind or ahead and are aligned', () => {
    const mk = (scheduler: 'lockstep' | 'causal') => {
      const mb = multiBoard(ringChips(4), ringNets(4), { scheduler });
      mb.board.chip('c2').debug.addBreakpoint(mb.board.chip('c2').symbolAddress('USART1_IRQHandler')!);
      return mb;
    };
    const l = mk('lockstep');
    const c = mk('causal');
    const rl = l.board.runUntilTime(8 * MS);
    const rc = c.board.runUntilTime(8 * MS);
    expect(rc).toEqual(rl);
    expect(rc.reason).toBe('halted');
    expect(diffBoards(l.board, c.board)).toBeNull();
  });
});

describe('the earliest stop wins', () => {
  it('chip A (index 0) runs far ahead and halts later in time than chip B, which is behind: B wins, A is restored and replayed to the cut of B', () => {
    const l = independent('lockstep', [['S0', 250], ['S1', 20]]);
    const c = independent('causal', [['S0', 250], ['S1', 20]]);
    const rl = l.runBatch();
    const rc = c.runBatch();
    expect(rc).toMatchObject({ reason: 'halted', chipId: 'S1', timeNs: 2500 });
    expect(rc).toEqual(rl);
    expect(diffBoards(l, c)).toBeNull();
    expect(c.stats.rollbacks).toBeGreaterThan(0); // the causal scheduler really had to roll chips back
    expect(c.chip('S0').cpu.pc).toBe(84); // chip 0 has the smaller index: its instruction at 2500 ns (the 21st) is done
  });

  it('at the same time the smaller index wins the nanosecond: its instruction is done, the other has not started', () => {
    const l = independent('lockstep', [['S2', 40], ['S1', 40]]);
    const c = independent('causal', [['S2', 40], ['S1', 40]]);
    expect(c.runBatch()).toEqual(l.runBatch());
    expect(diffBoards(l, c)).toBeNull();
    expect(c.chip('S0').cpu.cycles).toBe(41);
  });
});

describe('step of a chip with the causal scheduler', () => {
  it('a breakpoint of B inside the interval of the step of A: the same as in the lockstep', () => {
    const mk = (scheduler: 'lockstep' | 'causal'): Board => {
      const b = independent(scheduler, [['S1', 3]], [24_000_000, 144_000_000, 24_000_000]);
      b.chip('S0').debug.halt(HaltReason.PAUSE);
      b.holdChip('S0', 'ui');
      return b;
    };
    const l = mk('lockstep');
    const c = mk('causal');
    const rl = l.step('S0');
    const rc = c.step('S0');
    expect(rc).toEqual(rl);
    expect(rc).toMatchObject({ reason: 'halted', chipId: 'S1', haltReason: HaltReason.BREAKPOINT });
    expect(diffBoards(l, c)).toBeNull();
  });

  it('many steps in a row of a chip of a communicating board equal the lockstep', () => {
    const mk = (scheduler: 'lockstep' | 'causal') => {
      const mb = multiBoard([{ id: 'A', elf: 'uart_ping_a.elf' }, { id: 'B', elf: 'uart_ping_b.elf' }], PING_NETS, { scheduler });
      mb.board.runUntilTime(2_100_000);
      mb.board.halt();
      return mb;
    };
    const l = mk('lockstep');
    const c = mk('causal');
    for (let k = 0; k < 120; k++) {
      const id = k % 3 === 0 ? 'B' : 'A';
      expect(c.board.step(id)).toEqual(l.board.step(id));
    }
    expect(diffBoards(l.board, c.board)).toBeNull();
  }, 120_000);
});

describe('changes made while the board is stopped', () => {
  it('a write into the memory of B at the cut of a breakpoint of A: the continuation is the lockstep with the same change at the same cut', () => {
    const play = (scheduler: 'lockstep' | 'causal'): MultiBoardLike => {
      const mb = multiBoard([{ id: 'A', elf: 'uart_ping_a.elf' }, { id: 'B', elf: 'uart_ping_b.elf' }], PING_NETS, { scheduler });
      const b = mb.board;
      b.chip('A').debug.addBreakpoint(b.chip('A').symbolAddress('USART1_IRQHandler')!);
      expect(b.runUntilTime(10 * MS).reason).toBe('halted');
      b.chip('B').debug.writeMemory(b.chip('B').symbolAddress('g_ok')!, new Uint8Array([77, 0, 0, 0]));
      b.chip('A').debug.removeBreakpoint(b.chip('A').symbolAddress('USART1_IRQHandler')!);
      b.release('A', 'ui');
      b.runUntilTime(10 * MS);
      return mb;
    };
    const l = play('lockstep');
    const c = play('causal');
    expect(diffBoards(l.board, c.board)).toBeNull();
    expect(c.word('B', 'g_ok')).toBe(l.word('B', 'g_ok'));
    expect(c.board.journal.find((j) => j.kind === 'writeMemory')?.timeNs).toBe(l.board.journal.find((j) => j.kind === 'writeMemory')?.timeNs);
  }, 120_000);
});

interface MultiBoardLike {
  readonly board: Board;
  word(chip: string, symbol: string): number;
}

describe('independence of the scheduling (§13)', () => {
  /** A small seeded generator, only in the test (never in core). */
  const rng = (seed: number) => {
    let x = seed >>> 0;
    return () => {
      x = (Math.imul(x, 1664525) + 1013904223) >>> 0;
      return x / 4294967296;
    };
  };

  const cases: Array<{ name: string; cfg: () => ReturnType<typeof multiBoard>; ms: number }> = [
    { name: 'uart_ping', cfg: () => multiBoard([{ id: 'A', elf: 'uart_ping_a.elf' }, { id: 'B', elf: 'uart_ping_b.elf' }], PING_NETS), ms: 8 },
    { name: 'uart_ring 3', cfg: () => multiBoard(ringChips(3), ringNets(3)), ms: 9 },
    { name: 'handshake', cfg: () => multiBoard([{ id: 'A', elf: 'gpio_exti_handshake_a.elf' }, { id: 'B', elf: 'gpio_exti_handshake_b.elf' }], [{ id: 'REQ', pins: ['A.PD2', 'B.PD3'] }, { id: 'ACK', pins: ['B.PD2', 'A.PD3'] }]), ms: 3 },
  ];

  it.each(cases)('$name: batches of other lengths and permissible random choices of the scheduler give the same result', ({ cfg, ms }) => {
    const ref = cfg();
    ref.board.runUntilTime(ms * MS);
    for (const seed of [1, 2, 3, 4]) {
      const r = rng(seed);
      const mb = (() => {
        const m = cfg();
        m.board.batchNs = 40_000 + Math.floor(r() * 900_000);
        m.board.schedulerHooks = {
          pick: (cands) => Math.floor(r() * cands.length),
          sliceCap: () => 1 + Math.floor(r() * (r() < 0.5 ? 200 : 30_000)),
        };
        return m;
      })();
      try {
        mb.board.runUntilTime(ms * MS);
        expect(diffBoards(ref.board, mb.board), `seed ${seed}`).toBeNull();
      } catch (e) {
        throw new Error(`independence of the scheduling failed for the seed ${seed} of the test: ${String(e)}`, { cause: e });
      }
    }
  }, 300_000);
});

describe('performance threshold of the causal scheduler (§13)', () => {
  it('uart_ping with 2 chips: the causal scheduler is at least 5 times faster than the lockstep', () => {
    const time = (scheduler: 'lockstep' | 'causal'): number => {
      const mb = multiBoard([{ id: 'A', elf: 'uart_ping_a.elf' }, { id: 'B', elf: 'uart_ping_b.elf' }], PING_NETS, { scheduler });
      const t0 = performance.now();
      mb.board.runUntilTime(20 * MS);
      return performance.now() - t0;
    };
    time('causal');
    const lock = time('lockstep');
    const causal = Math.max(time('causal'), 1);
    expect(lock / causal).toBeGreaterThan(5);
  }, 120_000);
});

export type { BoardConfig };
