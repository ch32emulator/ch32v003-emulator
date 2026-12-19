// M12: calibration stage 3 (DMA, ZADANI.md §5.11.3) in the emulator, checked against the prediction of the timing table: the per-transfer time (the
// slope between N = 8 and N = 64) and the delay of the CPU loop beside a running transfer. 3.1.0 (M16) adds loops in SRAM and loops that access SRAM
// or a GPIO register (docs/ANALYZA-Q024.md J5); the chip does not delay any of them (calibration/2026-12-13, docs/ukoly/U2A-nalezy.md).
import { describe, expect, it } from 'vitest';
import { fw, MS } from './helpers/fw';
import { defaultTimingTable } from '../src/timing';

function run(model: 'instruction' | 'calibrated'): Map<string, number> {
  const { board, text } = fw('calibration3.elf', { chip: { timing: { model } } });
  board.runUntilTime(60 * MS);
  const t = text();
  expect(t).toContain('CAL.END stage3');
  expect(t).toMatch(/^CAL v1 uid=[0-9a-f]{24} flash=16 fw=3\.1\.0 ch32fun=[0-9a-f]{40}$/m);
  const out = new Map<string, number>();
  for (const m of t.matchAll(/^CAL (\S+) 48M\.ACTLR1 n=1 min=(\d+) med=(\d+) max=(\d+)$/gm)) out.set(m[1]!, Number(m[3]));
  return out;
}

const ADDED = ['DMA.STALL.SRAM.ALU', 'DMA.STALL.SRAM.LOAD', 'DMA.STALL.SRAM.STORE', 'DMA.STALL.APB.LOAD'];

describe('calibration3.elf (DMA)', () => {
  it('instruction model: one cycle per transfer, the CPU is not delayed (A-026)', () => {
    const r = run('instruction');
    expect((r.get('DMA.M2M.B.N64')! - r.get('DMA.M2M.B.N8')!) / 56).toBeCloseTo(1, 1);
    expect(r.get('DMA.STALL.ON')).toBe(r.get('DMA.STALL.OFF'));
    for (const id of ADDED) expect([id, r.get(`${id}.ON`)]).toEqual([id, r.get(`${id}.OFF`)]);
  });

  it('calibrated model: dma.transfer cycles per transfer (measured 6 on the chip); a CPU loop in flash is not delayed beside a SRAM-to-SRAM transfer (J5)', () => {
    const r = run('calibrated');
    const tm = new Map(defaultTimingTable().params.map((p) => [p.id, p.value]));
    for (const u of ['B', 'H', 'W']) expect((r.get(`DMA.M2M.${u}.N64`)! - r.get(`DMA.M2M.${u}.N8`)!) / 56).toBe(tm.get('dma.transfer'));
    expect(r.get('DMA.M2M.B.N32')).toBe(r.get('DMA.M2M.W.N32'));
    // the chip: DMA.STALL.ON 1201, OFF 1202 (calibration/2026-12-12); the delay only applies to a CPU that runs from SRAM
    expect(Math.abs(r.get('DMA.STALL.ON')! - r.get('DMA.STALL.OFF')!)).toBeLessThanOrEqual(1);
    // 3.1.0: the model could delay only the loop that runs from SRAM, by dma.cpu.stall per transfer; the chip does not delay it at all (Q6, 2026-12-19: 1000 and 1000)
    expect(tm.get('dma.cpu.stall')).toBe(0);
    expect([r.get('DMA.STALL.SRAM.ALU.OFF'), r.get('DMA.STALL.SRAM.ALU.ON')]).toEqual([1000, 1000]);
    for (const id of ADDED.slice(1)) expect([id, r.get(`${id}.OFF`), r.get(`${id}.ON`)]).toEqual([id, 1600, 1600]);
  });
});
