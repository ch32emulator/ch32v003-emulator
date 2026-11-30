// Components with behaviour evaluated on demand (Q-013, docs/CAUSAL.md): a gate with a propagation delay between chips and in a loop of
// one chip. The causal scheduler gives the result of the lockstep, the slicing does not matter, a snapshot continues identically.
import { describe, expect, it } from 'vitest';
import type { BoardConfig } from '../src/board/board';
import { diffBoards } from './helpers/compare';
import { multiBoard } from './helpers/multi';
import type { ChipDef, MultiBoard } from './helpers/multi';
import type { Board } from '../src/board/board';

/** Times of the changes of the LEVEL of a net after time 0. */
function levelEdges(b: Board, net: string, untilNs: number): number[] {
  const out: number[] = [];
  let lv = -1;
  for (const x of b.nets.waveform(b.nets.net(net)!, 0, untilNs)) {
    const v = x.code & 1;
    if (lv >= 0 && v !== lv) out.push(x.timeNs);
    lv = v;
  }
  return out;
}

const MS = 1_000_000;
const A: ChipDef = { id: 'A', elf: 'gpio_exti_handshake_a.elf' };
const B: ChipDef = { id: 'B', elf: 'gpio_exti_handshake_b.elf' };

/** A raises REQ (PD2) → gate → PD3 of B; B answers ACK (PD2) → PD3 of A directly. */
const TWO: Partial<BoardConfig> = {
  components: [{ id: 'g', type: 'gate', fn: 'buf', delayNs: 70 }],
  nets: [
    { id: 'REQ', pins: ['A.PD2', 'g.a'] },
    { id: 'REQ_D', pins: ['g.y', 'B.PD3'] },
    { id: 'ACK', pins: ['B.PD2', 'A.PD3'] },
  ],
};

/** One chip: its REQ comes back through two inverters (one cluster of two members) as its own ACK. */
const LOOP: Partial<BoardConfig> = {
  components: [
    { id: 'n1', type: 'gate', fn: 'not', delayNs: 40 },
    { id: 'n2', type: 'gate', fn: 'not', delayNs: 25 },
  ],
  nets: [
    { id: 'REQ', pins: ['A.PD2', 'n1.a'] },
    { id: 'MID', pins: ['n1.y', 'n2.a'] },
    { id: 'ACK', pins: ['n2.y', 'A.PD3'] },
  ],
};

function two(cfg: Partial<BoardConfig>): MultiBoard {
  return multiBoard([A, B], TWO.nets, { ...cfg, components: TWO.components });
}
function loop(cfg: Partial<BoardConfig>): MultiBoard {
  return multiBoard([A], LOOP.nets, { ...cfg, components: LOOP.components });
}

describe('clusters of components with behaviour (Q-013)', () => {
  it('two chips through a gate: the handshake completes, the gate delays REQ by 70 ns', () => {
    const b = two({});
    b.board.runUntilTime(6 * MS);
    expect(b.word('A', 'g_done')).toBe(1);
    expect(b.word('B', 'g_rounds')).toBe(5);
    const w1 = levelEdges(b.board, 'REQ', 6 * MS);
    const w2 = levelEdges(b.board, 'REQ_D', 6 * MS);
    expect(w1.length).toBe(10);
    expect(w2).toEqual(w1.map((t) => t + 70));
  });

  it.each([
    ['lockstep', {}],
    ['causal', {}],
    ['causal, batch 173 µs', { batchNs: 173_000 }],
    ['causal, slices ≤ 997 ns', { maxSliceNs: 997 }],
  ] as const)('two chips through a gate: %s = lockstep', (_n, extra) => {
    const ref = two({ scheduler: 'lockstep' });
    ref.board.runUntilTime(6 * MS);
    const { maxSliceNs, ...cfg } = extra as { maxSliceNs?: number; batchNs?: number };
    const b = two({ scheduler: _n.startsWith('lockstep') ? 'lockstep' : 'causal', ...cfg });
    if (maxSliceNs !== undefined) b.board.maxSliceNs = maxSliceNs;
    b.board.runUntilTime(6 * MS);
    expect(diffBoards(ref.board, b.board)).toBeNull();
    expect(b.text('A')).toBe(ref.text('A'));
    expect(b.text('B')).toBe(ref.text('B'));
  }, 120_000);

  it('one chip in a loop through two inverters (a cluster of two): the chip sees its own REQ as ACK, both schedulers agree', () => {
    const l = loop({ scheduler: 'lockstep' });
    const c = loop({ scheduler: 'causal' });
    l.board.runUntilTime(4 * MS);
    c.board.runUntilTime(4 * MS);
    expect(c.word('A', 'g_done')).toBe(1);
    expect(c.board.clusters.length).toBe(1);
    expect(c.board.clusters[0]!.members.length).toBe(2);
    expect(diffBoards(l.board, c.board)).toBeNull();
    const req = levelEdges(c.board, 'REQ', 4 * MS);
    expect(req.length).toBe(10);
    // (at power-on the inverters settle: ACK rises at 0 and falls at 25 ns)
    expect(levelEdges(c.board, 'ACK', 4 * MS)).toEqual([0, 25, ...req.map((t) => t + 65)]);
  }, 120_000);

  it('a snapshot of the board in the middle of the handshakes continues identically', () => {
    const ref = two({});
    ref.board.runUntilTime(6 * MS);
    const a = two({});
    a.board.runUntilTime(1_111_040); // REQ rose at 1 111 000, the gate has not passed it on yet (its event is pending)
    const snap = structuredClone(a.board.saveState());
    const b = two({});
    b.board.loadState(snap);
    b.board.runUntilTime(6 * MS);
    expect(diffBoards(ref.board, b.board)).toBeNull();
  }, 120_000);

  it('a breakpoint in the handler of B (causal: chips ahead are rolled back, the cluster with them) stands in the lockstep cut and continues identically', () => {
    const mk = (scheduler: 'lockstep' | 'causal'): MultiBoard => {
      const b = two({ scheduler });
      b.board.chip('B').debug.addBreakpoint(b.board.chip('B').symbolAddress('EXTI7_0_IRQHandler')!);
      return b;
    };
    const l = mk('lockstep');
    const c = mk('causal');
    for (let k = 0; k < 3; k++) {
      const rl = l.board.runUntilTime(6 * MS);
      const rc = c.board.runUntilTime(6 * MS);
      expect(rc).toEqual(rl);
      expect(rc.reason).toBe('halted');
      expect(diffBoards(l.board, c.board)).toBeNull();
      l.board.resume();
      c.board.resume();
    }
  }, 120_000);
});
