// M9: the causal scheduler gives bit for bit the result of the lockstep (ZADANI.md §6.4, §6.7, §13): identical histories of all nets, outputs and
// final states of chips, for every firmware of firmware/multi, with variations and seeds, for any length of the batch and any permissible
// choice of the scheduler.
import { describe, expect, it } from 'vitest';
import type { BoardConfig } from '../src/board/board';
import { diffBoards } from './helpers/compare';
import { PING_NETS, multiBoard, ringChips, ringNets } from './helpers/multi';
import type { ChipDef, MultiBoard } from './helpers/multi';

const MS = 1_000_000;

interface Scenario {
  readonly name: string;
  readonly chips: ChipDef[];
  readonly nets: BoardConfig['nets'];
  readonly ms: number;
}

const SCENARIOS: Scenario[] = [
  { name: 'uart_ping', chips: [{ id: 'A', elf: 'uart_ping_a.elf' }, { id: 'B', elf: 'uart_ping_b.elf' }], nets: PING_NETS, ms: 12 },
  { name: 'uart_ping_idle', chips: [{ id: 'A', elf: 'uart_ping_idle_a.elf' }, { id: 'B', elf: 'uart_ping_idle_b.elf' }], nets: PING_NETS, ms: 20 },
  { name: 'uart_ping_idle with DMA (M12)', chips: [{ id: 'A', elf: 'uart_ping_idle_dma_a.elf' }, { id: 'B', elf: 'uart_ping_idle_dma_b.elf' }], nets: PING_NETS, ms: 20 },
  { name: 'uart_ring 5', chips: ringChips(5), nets: ringNets(5), ms: 14 },
  { name: 'gpio_exti_handshake', chips: [{ id: 'A', elf: 'gpio_exti_handshake_a.elf' }, { id: 'B', elf: 'gpio_exti_handshake_b.elf' }], nets: [{ id: 'REQ', pins: ['A.PD2', 'B.PD3'] }, { id: 'ACK', pins: ['B.PD2', 'A.PD3'] }], ms: 6 },
  { name: 'bitbang_uart', chips: [{ id: 'A', elf: 'bitbang_uart_a.elf' }, { id: 'B', elf: 'bitbang_uart_b.elf' }], nets: [{ id: 'LINE', pins: ['A.PD0', 'B.PD6'] }], ms: 14 },
];

function make(s: Scenario, cfg: Partial<BoardConfig>): MultiBoard {
  return multiBoard(s.chips, s.nets, cfg);
}

function same(a: MultiBoard, b: MultiBoard, s: Scenario): void {
  expect(diffBoards(a.board, b.board)).toBeNull();
  for (const c of s.chips) expect(a.text(c.id)).toBe(b.text(c.id));
}

describe.each(SCENARIOS)('causal = lockstep: $name', (s) => {
  it('dev profile', () => {
    const l = make(s, { scheduler: 'lockstep' });
    const c = make(s, { scheduler: 'causal' });
    l.board.runUntilTime(s.ms * MS);
    c.board.runUntilTime(s.ms * MS);
    same(l, c, s);
  }, 180_000);

  it.each([3, 11])('standalone profile with variations, seed %i', (seed) => {
    const l = make(s, { scheduler: 'lockstep', profile: 'standalone', seed });
    const c = make(s, { scheduler: 'causal', profile: 'standalone', seed });
    l.board.runUntilTime(s.ms * MS);
    c.board.runUntilTime(s.ms * MS);
    same(l, c, s);
  }, 180_000);

  it('another length of the batch gives the same result', () => {
    const l = make(s, { scheduler: 'lockstep' });
    const c = make(s, { scheduler: 'causal', batchNs: 173_000 });
    l.board.runUntilTime(s.ms * MS);
    c.board.runUntilTime(s.ms * MS);
    same(l, c, s);
  }, 180_000);
});

describe('a batch longer than the run up to the first frame (Q-016): the receiver is switched on by a chip that is far ahead', () => {
  it.each([3, 10])('uart_ping, batch %i ms', (ms) => {
    const s = SCENARIOS[0]!;
    const run = (scheduler: 'lockstep' | 'causal'): MultiBoard => {
      const mb = make(s, { scheduler, batchNs: ms * MS });
      mb.board.runUntilTime(8_347_104);
      return mb;
    };
    same(run('lockstep'), run('causal'), s);
  }, 60_000);
});

describe('the scheduler can be switched between two runs of the same board (the UI does it while the board stands)', () => {
  const s = SCENARIOS[0]!;
  it.each([
    ['causal', 'lockstep'],
    ['lockstep', 'causal'],
  ] as const)('%s → %s at 3.3 ms gives the result of an uninterrupted run', (first, second) => {
    const ref = make(s, { scheduler: 'lockstep', profile: 'standalone', seed: 5 });
    ref.board.runUntilTime(s.ms * MS);
    const sw = make(s, { scheduler: first, profile: 'standalone', seed: 5 });
    sw.board.runUntilTime(3_300_000);
    sw.board.scheduler = second;
    sw.board.runUntilTime(s.ms * MS);
    same(ref, sw, s);
  }, 180_000);
});

describe('boards of one chip (F2, F3) run the same with both schedulers', () => {
  const single = [
    { name: 'blink', elf: 'blink.elf', ms: 120 },
    { name: 'systick_irq', elf: 'systick_irq.elf', ms: 60 },
    { name: 'uartdemo', elf: 'uartdemo.elf', ms: 130 },
    { name: 'debugprintfdemo', elf: 'debugprintfdemo.elf', ms: 30 },
  ];
  it.each(single)('$name', ({ elf, ms }) => {
    const run = (scheduler: 'lockstep' | 'causal'): MultiBoard => {
      const mb = multiBoard([{ id: 'chip0', elf }], [], { scheduler });
      mb.board.runUntilTime(ms * MS);
      return mb;
    };
    const l = run('lockstep');
    const c = run('causal');
    expect(diffBoards(l.board, c.board)).toBeNull();
    expect(c.text('chip0')).toBe(l.text('chip0'));
  }, 120_000);

  it('exti_pin_change_isr with a generator on PD3 (docs/boards/exti-generator.json)', () => {
    const run = (scheduler: 'lockstep' | 'causal'): MultiBoard => {
      const mb = multiBoard([{ id: 'chip0', elf: 'exti_pin_change_isr.elf' }], [{ id: 'IN', pins: ['chip0.PD3', 'gen.out'] }], {
        scheduler,
        components: [{ id: 'gen', type: 'generator', waveform: { kind: 'square', periodNs: 200_000, duty: 50 } }],
      });
      mb.board.runUntilTime(2 * MS);
      return mb;
    };
    const l = run('lockstep');
    const c = run('causal');
    expect(diffBoards(l.board, c.board)).toBeNull();
    expect(c.board.chips[0]!.cpu.irqEntries).toBeGreaterThan(5);
  }, 60_000);
});
