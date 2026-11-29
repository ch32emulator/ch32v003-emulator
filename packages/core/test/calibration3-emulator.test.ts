// M12: calibration stage 3 (DMA, ZADANI.md §5.11.3) in the emulator: until a protocol measured on the chip exists (Q-012) the output is checked against the
// prediction of the timing table: the per-transfer time (the slope between N = 8 and N = 64) and the delay of the CPU loop beside a running transfer.
import { describe, expect, it } from 'vitest';
import { fw, MS } from './helpers/fw';

function run(model: 'instruction' | 'calibrated'): Map<string, number> {
  const { board, text } = fw('calibration3.elf', { chip: { timing: { model } } });
  board.runUntilTime(60 * MS);
  const t = text();
  expect(t).toContain('CAL.END stage3');
  expect(t).toMatch(/^CAL v1 uid=[0-9a-f]{24} flash=16 fw=3\.0\.0 ch32fun=[0-9a-f]{40}$/m);
  const out = new Map<string, number>();
  for (const m of t.matchAll(/^CAL (\S+) 48M\.ACTLR1 n=1 min=(\d+) med=(\d+) max=(\d+)$/gm)) out.set(m[1]!, Number(m[3]));
  return out;
}

describe('calibration3.elf (DMA)', () => {
  it('instruction model: one cycle per transfer, the CPU is not delayed (A-026)', () => {
    const r = run('instruction');
    expect((r.get('DMA.M2M.B.N64')! - r.get('DMA.M2M.B.N8')!) / 56).toBeCloseTo(1, 1);
    expect(r.get('DMA.STALL.ON')).toBe(r.get('DMA.STALL.OFF'));
  });

  it('calibrated model: dma.transfer cycles per transfer (+ what the polling CPU loses to the stall); the CPU loop is slower beside a running transfer', () => {
    const r = run('calibrated');
    const slope = (r.get('DMA.M2M.W.N64')! - r.get('DMA.M2M.W.N8')!) / 56;
    expect(slope).toBeGreaterThanOrEqual(2);
    expect(slope).toBeLessThanOrEqual(3);
    expect(r.get('DMA.STALL.ON')! / r.get('DMA.STALL.OFF')!).toBeGreaterThan(1.4);
    // the size of the unit does not matter in the model
    expect(r.get('DMA.M2M.B.N32')).toBe(r.get('DMA.M2M.W.N32'));
  });
});
