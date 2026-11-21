import { describe, expect, it } from 'vitest';
import { Board } from '../src/board/board';
import { firmware } from './helpers/machine';

function oneChipBoard(batchNs?: number, model: 'instruction' | 'calibrated' = 'calibrated'): Board {
  const b = new Board({ chips: [{ timing: { model } }], batchNs });
  b.chips[0]!.loadElf(firmware('blink.elf'));
  return b;
}

describe('Board.runBatch (ZADANI.md §6.6)', () => {
  it('runs headless without a driver: 1 ms batches advance board time exactly', () => {
    const b = oneChipBoard();
    for (let i = 1; i <= 5; i++) {
      const r = b.runBatch();
      expect(r).toEqual({ reason: 'batch', timeNs: i * 1_000_000 });
    }
    expect(b.timeNs).toBe(5_000_000);
    expect(b.chips[0]!.cpu.cycles).toBeGreaterThan(0);
  });

  it('the result does not depend on the batch length (state at the same board time is identical)', () => {
    const T = 12_345_678;
    const states = [250_000, 1_000_000, 3_333_333, 12_345_678].map((batchNs) => {
      const b = oneChipBoard(batchNs);
      const r = b.runUntilTime(T);
      expect(r.reason).toBe('batch');
      expect(b.timeNs).toBe(T);
      return b.chips[0]!.saveState();
    });
    for (const s of states.slice(1)) expect(s).toEqual(states[0]);
  });

  it('batch independence also holds with the instruction model and with random SRAM patterns', () => {
    const run = (batchNs: number) => {
      const b = new Board({ chips: [{ timing: { model: 'instruction' }, ramInit: { mode: 'random' } }], batchNs, seed: 9 });
      b.chips[0]!.loadElf(firmware('blink.elf'));
      b.runUntilTime(5_000_000);
      return b.chips[0]!.saveState();
    };
    expect(run(70_001)).toEqual(run(1_000_000));
  });

  it('a chip that executes every instruction before the cut: no instruction starts at or after the board time', () => {
    const b = oneChipBoard(1_000_000, 'instruction');
    b.runBatch();
    const chip = b.chips[0]!;
    // the last executed instruction started before 1 ms, the next one starts at or after it
    expect(chip.time.timeOf(chip.cpu.cycles - 1)).toBeLessThan(1_000_000);
    expect(chip.time.timeOf(chip.cpu.cycles)).toBeGreaterThanOrEqual(1_000_000);
  });

  it('stops at a halt with the halting chip and time; resume continues', () => {
    const b = oneChipBoard();
    const chip = b.chips[0]!;
    const main = chip.symbolAddress('main')!;
    chip.cpu.addBreakpoint(main);
    const r = b.runBatch();
    expect(r.reason).toBe('halted');
    if (r.reason !== 'halted') throw new Error('unreachable');
    expect(r.chipIndex).toBe(0);
    expect(chip.cpu.pc).toBe(main);
    expect(r.timeNs).toBeLessThan(1_000_000);
    chip.cpu.removeBreakpoint(main);
    b.resume();
    expect(b.runBatch().reason).toBe('batch');
  });

  it('several chips on one board are independent and use their own clocks', () => {
    const b = new Board({ chips: [{ timing: { model: 'instruction' } }, { timing: { model: 'instruction' }, clock: { hsiHz: 24_300_000 } }] });
    for (const c of b.chips) c.loadElf(firmware('blink.elf'));
    b.runUntilTime(8_000_000);
    const [a, c] = b.chips;
    expect(a!.time.freqHz).toBe(48_000_000);
    expect(c!.time.freqHz).toBe(48_600_000); // 24.3 MHz × 2 (PLL)
    expect(c!.cpu.cycles).not.toBe(a!.cpu.cycles);
    expect(a!.config.chipId).toBe('chip0');
    expect(b.chip('chip1')).toBe(c);
  });

  it('an idle board (all chips asleep) jumps to the end of the batch', () => {
    const b = new Board({ chips: [{ timing: { model: 'instruction' } }] });
    const chip = b.chips[0]!;
    // wfi in a loop with interrupts disabled: sleeps forever
    chip.bus.writeFlashDirect(0, Uint8Array.of(0x73, 0x00, 0x50, 0x10, 0x6f, 0xf0, 0xdf, 0xff));
    const t0 = performance.now();
    b.runUntilTime(2_000_000_000);
    expect(performance.now() - t0).toBeLessThan(500); // two seconds of board time in a blink
    expect(b.timeNs).toBe(2_000_000_000);
  });

  it('reports the time range instead of failing', () => {
    const b = new Board({ chips: [{ timing: { model: 'instruction' } }], batchNs: Number.MAX_SAFE_INTEGER });
    const chip = b.chips[0]!;
    chip.bus.writeFlashDirect(0, Uint8Array.of(0x73, 0x00, 0x50, 0x10, 0x6f, 0xf0, 0xdf, 0xff));
    const r = b.runBatch();
    expect(['batch', 'timeRange']).toContain(r.reason);
  });
});
