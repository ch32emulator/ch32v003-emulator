// M8 step 3: halting of a board in lockstep (ZADANI.md §7.2, §10.2, §10.4): a stop is a CUT in the key of the stopping chip, a step
// of a chip is followed by a run to the cut of its next instruction.
import { describe, expect, it } from 'vitest';
import { Board } from '../src/board/board';
import { HaltReason } from '../src/cpu/cpu';
import { jal, nop, wordsToBytes } from './helpers/asm';
import { PING_NETS, fingerprint, multiBoard, ringChips, ringNets } from './helpers/multi';

describe.each(['lockstep', 'causal'] as const)('halting of a board, scheduler %s', (scheduler) => {
  const MS = 1_000_000;

  /** `n` nops and a jump back to the start: every instruction takes one cycle in the instruction model. */
  const spin = (n: number): number[] => [...Array.from({ length: n }, () => nop()), jal(0, -4 * n)];

  function spinBoard(clocks: readonly number[], scheduler: 'lockstep' | 'causal', bpIndex?: number): Board {
    const b = new Board({ scheduler, chips: clocks.map((hsiHz, i) => ({ chipId: `S${i}`, timing: { model: 'instruction' as const }, clock: { hsiHz } })) });
    for (const c of b.chips) c.bus.writeFlashDirect(0, wordsToBytes(spin(40)));
    if (bpIndex !== undefined) b.chip('S1').debug.addBreakpoint(bpIndex * 4);
    return b;
  }

  describe('a breakpoint stops the whole board in the cut of its key', () => {
    it('chip A hits a breakpoint: every chip stands exactly where a run to that time leaves it', () => {
      // A = chip 0 (8 MHz: 125 ns per instruction), B = chip 1 (16 MHz: 62.5 ns); the breakpoint of A is its 13th instruction at 1500 ns
      const make = (): Board => spinBoard([24_000_000, 48_000_000], scheduler);
      const halted = make();
      halted.chip('S0').debug.addBreakpoint(12 * 4);
      const r = halted.runUntilTime(5 * MS);
      expect(r).toMatchObject({ reason: 'halted', chipId: 'S0', timeNs: 1500 });
      const ref = make();
      ref.runUntilTime(1500); // the cut (1500 ns, −∞): everything that starts before 1500 ns has executed
      for (let i = 0; i < 2; i++) {
        const a = halted.chips[i]!;
        const b = ref.chips[i]!;
        expect([a.cpu.pc, a.cpu.cycles, ...Array.from(a.cpu.regs)]).toEqual([b.cpu.pc, b.cpu.cycles, ...Array.from(b.cpu.regs)]);
      }
      expect(halted.chip('S0').cpu.pc).toBe(12 * 4);
    });

    it('chip B (the larger index) halts at the same time as A would: A has already executed its instruction of that nanosecond', () => {
      // both at 8 MHz; B's breakpoint is its 13th instruction at 1500 ns; A (smaller index) has executed the instruction at 1500 ns, B has not
      const b = spinBoard([24_000_000, 24_000_000], scheduler, 12);
      const r = b.runUntilTime(5 * MS);
      expect(r).toMatchObject({ reason: 'halted', chipId: 'S1', timeNs: 1500 });
      expect(b.chip('S1').cpu.cycles).toBe(12);
      expect(b.chip('S0').cpu.cycles).toBe(13); // its instruction at 1500 ns has a smaller key
    });
  });

  describe('step of a chip (§10.4)', () => {
    it('the instruction of A runs, then the board runs to the cut of A\'s next instruction; the other chips advance meanwhile', () => {
      const b = spinBoard([24_000_000, 48_000_000], scheduler); // A 8 MHz, B 16 MHz
      b.chip('S0').debug.halt(HaltReason.PAUSE);
      b.chip('S1').debug.halt(HaltReason.PAUSE);
      b.holdChip('S0', 'ui');
      b.holdChip('S1', 'ui');
      const r = b.step('S0');
      expect(r).toMatchObject({ reason: 'halted', chipId: 'S0', haltReason: HaltReason.STEP, timeNs: 125 });
      expect(b.chip('S0').cpu.pc).toBe(4);
      // B has executed everything that starts before 125 ns: instructions at 0, 62 (the one at 125 has the larger index)
      expect(b.chip('S1').cpu.cycles).toBe(2);
    });

    it('a breakpoint of another chip inside the interval stops the board first; the step of A is done and A stands behind its instruction', () => {
      // A: 8 MHz, B: 48 MHz (20.8 ns per instruction), B's breakpoint is its 4th instruction at 62 ns, inside A's step (0 … 125 ns)
      const b = spinBoard([24_000_000, 144_000_000], scheduler, 3);
      const events: string[] = [];
      b.onEvent((e) => e.type === 'halted' && events.push(`${e.chipId}:${e.reason}`));
      b.chip('S0').debug.halt(HaltReason.PAUSE);
      b.holdChip('S0', 'ui');
      const r = b.step('S0');
      expect(r).toMatchObject({ reason: 'halted', chipId: 'S1', haltReason: HaltReason.BREAKPOINT, timeNs: 62 });
      expect(b.chip('S0').cpu.pc).toBe(4); // A's step is complete
      expect(b.chip('S1').cpu.pc).toBe(12);
      expect(events).toEqual([`S0:${HaltReason.STEP}`, `S1:${HaltReason.BREAKPOINT}`]); // two stop replies
      expect(b.holds().map((h) => h.chipId).sort()).toEqual(['S0', 'S1']);
    });

    it('a step waits while another chip is held by a GDB session', () => {
      const b = spinBoard([24_000_000, 24_000_000], scheduler);
      b.attachSession('S1');
      b.halt();
      const r = b.step('S0');
      expect(r.reason).toBe('held');
      expect(b.chip('S0').cpu.pc).toBe(0);
    });
  });

  describe('repeated stops', () => {
    it('stopping at every hop of the token and continuing gives the result of a run without stops', () => {
      const reference = multiBoard(ringChips(3), ringNets(3), { scheduler });
      reference.board.runUntilTime(12 * MS);
      const mb = multiBoard(ringChips(3), ringNets(3), { scheduler });
      const handler = mb.board.chip('c1').symbolAddress('USART1_IRQHandler')!;
      mb.board.chip('c1').debug.addBreakpoint(handler);
      let stops = 0;
      while (mb.board.timeNs < 12 * MS) {
        const r = mb.board.runUntilTime(12 * MS);
        if (r.reason === 'halted') {
          stops++;
          expect(r.chipId).toBe('c1');
          mb.board.release('c1', 'ui');
        }
      }
      expect(stops).toBeGreaterThanOrEqual(3);
      expect(fingerprint(mb.board)).toBe(fingerprint(reference.board));
    }, 120_000);

    it('hundreds of pause / continue cycles give the same final state', () => {
      const mk = (): Board => multiBoard([{ id: 'A', elf: 'uart_ping_a.elf' }, { id: 'B', elf: 'uart_ping_b.elf' }], PING_NETS, { batchNs: 50_000, scheduler }).board;
      const ref = mk();
      ref.runUntilTime(8 * MS);
      const b = mk();
      let t = 0;
      for (let k = 0; k < 400; k++) {
        t += 20_000;
        b.runUntilTime(t);
        b.halt();
        b.resumeOwner('ui');
      }
      expect(b.timeNs).toBe(8 * MS);
      expect(fingerprint(b)).toBe(fingerprint(ref));
    }, 120_000);
  });

  describe('a change made while the board is stopped', () => {
    it('a write into the memory of chip B is journaled with the cut and replays deterministically', () => {
      const play = (): { b: Board; fp: string } => {
        const mb = multiBoard([{ id: 'A', elf: 'uart_ping_a.elf' }, { id: 'B', elf: 'uart_ping_b.elf' }], PING_NETS, { scheduler });
        const b = mb.board;
        b.chip('B').debug.addBreakpoint(b.chip('B').symbolAddress('USART1_IRQHandler')!);
        const r = b.runUntilTime(10 * MS);
        expect(r.reason).toBe('halted');
        // B counts the bytes it has echoed in g_ok; the debugger changes it while everything is stopped
        b.chip('B').debug.writeMemory(b.chip('B').symbolAddress('g_ok')!, new Uint8Array([100, 0, 0, 0]));
        b.chip('B').debug.removeBreakpoint(b.chip('B').symbolAddress('USART1_IRQHandler')!);
        b.release('B', 'ui');
        b.runUntilTime(10 * MS);
        return { b, fp: fingerprint(b) };
      };
      const first = play();
      const entry = first.b.journal.find((j) => j.kind === 'writeMemory');
      expect(entry).toMatchObject({ kind: 'writeMemory', chipId: 'B' });
      expect(entry!.timeNs).toBeGreaterThan(0);
      expect(play().fp).toBe(first.fp);
    }, 120_000);
  });

});
