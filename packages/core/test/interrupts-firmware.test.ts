// M6 on real firmware (ZADANI.md §13): examples/systick_irq, examples/exti_pin_change_isr (with a generator on PD3),
// examples/vector_free_table_irq (direct mtvec) and its VTF variant, firmware/hpe_test, and the pin-to-pin latency of the
// published measurement (examples/exti_pin_change_isr/README.md, ZADANI.md §5.11.2).
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { Board } from '../src/board/board';
import type { ComponentSpec } from '../src/components/component';
import { firmwareBoard } from './helpers/firmwareUtil';
import { firmware } from './helpers/machine';
import { defaultTimingTable } from '../src/timing';

const MS = 1_000_000;
const US = 1000;
const gen = (periodNs: number, offsetNs: number): ComponentSpec => ({ id: 'gen', type: 'generator', waveform: { kind: 'square', periodNs, duty: 50, offsetNs } });

/** Board with one chip running `elf`, a generator on PD3 and an optional second terminal. */
function extiBoard(elf: string, model: 'calibrated' | 'instruction' = 'calibrated', periodNs = 100_370): Board {
  const b = new Board({ chips: [{ chipId: 'chip0', timing: { model } }], components: [gen(periodNs, MS)], nets: [{ id: 'IN', pins: ['chip0.PD3', 'gen.out'] }] });
  b.chips[0]!.loadElf(firmware(elf));
  return b;
}
const levelEdges = (b: Board, pin: string, t1: number, level: 0 | 1): number[] =>
  b.nets.waveform(b.nets.pinNet(0, pin), 0, t1).filter((e) => e.code >> 1 === 0 && (e.code & 1) === level).map((e) => e.timeNs);

/** Pin-to-pin latencies (PD3 rising → PC1 rising) in cycles of 48 MHz. */
function latencies(b: Board, until: number): number[] {
  b.runUntilTime(until);
  const pd3 = levelEdges(b, 'PD3', until, 1).filter((t) => t >= MS);
  const pc1 = levelEdges(b, 'PC1', until, 1);
  return pd3.map((t) => ((pc1.find((x) => x >= t) ?? NaN) - t) * 0.048);
}
const mean = (a: number[]): number => a.reduce((x, y) => x + y, 0) / a.length;

describe('examples/systick_irq', () => {
  it.each(['calibrated', 'instruction'] as const)('SysTick interrupt every millisecond: 500 ms per loop, millis() advances 1 ms per ms (%s)', (model) => {
    const fb = firmwareBoard(['systick_irq.elf'], { chip: { timing: { model } } });
    fb.board.runUntilTime(1_100 * MS);
    const text = fb.text();
    expect(text).toContain('systick_irq example');
    expect(text).toMatch(/Milliseconds taken:\t500\n/);
    expect(text).toMatch(/Current Milliseconds:\t500\n/);
    // systick_init runs after Delay_Ms(100) and the printf traffic; from then on millis() counts the interrupts, one per ms
    const m = fb.board.chips[0]!;
    const millis = m.bus.peek(m.symbolAddress('systick_millis')!, 4);
    expect(millis).toBeGreaterThan(990);
    expect(millis).toBeLessThanOrEqual(1_000);
    expect(m.cpu.irqEntries).toBe(millis); // one entry per millisecond, none lost
    expect(fb.board.warnings().map((w) => w.id)).toEqual([]);
  }, 180_000);
});

describe('firmware/hpe_test: HPE and nesting (ZADANI.md §5.9)', () => {
  it('registers come back, two levels nest by preemption bit, the threshold masks, order of service', () => {
    const fb = firmwareBoard(['hpe_test.elf']);
    fb.board.runUntilTime(60 * MS);
    const text = fb.text();
    expect(text).toContain('hpe_test intsyscr=3\n'); // ch32fun with FUNCONF_ENABLE_HPE writes 0x0b; bit 3 does not exist (A-004)
    expect(text).toContain('regs bad=0\n'); // x1, x5–x7, x10–x15 restored through two nested levels
    // the software interrupt is taken an instruction after the triggering store, as on the chip (irq.pend.delay, docs/ANALYZA-Q024.md J4,
    // docs/MERENI-2026-12-12.md): the program reads hpe_log_n before it, so the marker " | " comes first; the order of service is the chip's
    expect(text).toContain('A: | 1 2 3\n'); // SysTick (prio 0) preempts SW (0x80): inner runs between start and end of the outer
    expect(text).toContain('B: | 1 3 2\n'); // same preemption bit: no preemption
    expect(text).toContain('C: | 1 3 2\n'); // the pending interrupt is less urgent
    expect(text).toContain('D: | 1 3 2\n'); // masked by ITHRESDR while the other one runs, served when it is lifted
    expect(text).toContain('done\n');
    expect(fb.board.warnings().map((w) => w.id)).toEqual([]);
    expect(fb.board.chips[0]!.cpu.trapStack).toEqual([]);
  }, 60_000);
});

describe('examples/exti_pin_change_isr with a generator on PD3 (docs/boards/exti-generator.json)', () => {
  it('PC1 pulses once after every rising edge of PD3 (the handler of a compiler-generated interrupt)', () => {
    const b = extiBoard('exti_pin_change_isr.elf');
    b.runUntilTime(3 * MS);
    const rises = levelEdges(b, 'PD3', 3 * MS, 1).filter((t) => t >= MS);
    const pulses = levelEdges(b, 'PC1', 3 * MS, 1);
    expect(rises.length).toBeGreaterThan(15);
    expect(pulses.length).toBe(rises.length);
    for (let k = 0; k < rises.length; k++) {
      const dt = pulses[k]! - rises[k]!;
      expect(dt, `edge ${k}`).toBeGreaterThan(0);
      expect(dt, `edge ${k}`).toBeLessThan(2 * US);
    }
    // each pulse is short: PC1 goes back to 0 within a few cycles
    const falls = levelEdges(b, 'PC1', 3 * MS, 0).filter((t) => t > MS);
    expect(falls.length).toBe(pulses.length);
    expect(b.warnings().filter((w) => w.id !== 'A-015')).toEqual([]);
  }, 60_000);
});

describe('pin-to-pin latency of EXTI → handler, 48 MHz (examples/exti_pin_change_isr; ZADANI.md §5.11.2)', () => {
  // The README of the example publishes 21 / 23 (flash) and 16 / 15 (SRAM) cycles for the naked handler, HPE off / on, measured by an
  // unknown method. The measurement on the requester's chip (2026-12-12, CAL IRQ.*) supersedes them: the entry does not depend on where
  // the handler is, the HPE stacking overlaps the read of the vector table, a handler in SRAM waits for the end of the stacking
  // (docs/ANALYZA-Q024.md J3). The entry itself is compared with the chip in calibration-chip.test.ts (IRQ.EXTI.*); here the relations
  // between the variants that follow from it.
  const tm = defaultTimingTable();
  const param = (id: string): number => tm.params.find((p) => p.id === id)!.value;
  const variants = ['exti_lat_flash_naked.elf', 'exti_lat_flash_naked_hpe.elf', 'exti_lat_ram_naked.elf', 'exti_lat_ram_naked_hpe.elf'];
  const lat = new Map<string, number>();

  it.each(variants)('%s: a steady latency; the spread comes from the phase of the edge in the loop of the main program', (elf) => {
    const l = latencies(extiBoard(elf), 2_300_000);
    expect(l.length).toBeGreaterThan(8);
    // a jump to itself: the interrupt waits for the end of the instruction; the fetch of a jump target starts when the jump ended, an
    // event during the wait does not delay it (test 'independence of the scheduling')
    expect(Math.max(...l) - Math.min(...l)).toBeLessThan(3);
    lat.set(elf, mean(l));
  }, 60_000);

  it('HPE adds what the stacking needs beyond the table read; a naked handler in SRAM adds the wait for the end of the stacking', () => {
    const [flash, flashHpe, ram, ramHpe] = variants.map((v) => lat.get(v) ?? mean(latencies(extiBoard(v), 2_300_000)));
    // ch32fun enters through the table of absolute addresses (mtvec MODE1 = 1). Without HPE the second word of the handler is read only after the
    // entry, with HPE during the stacking (Q3, docs/TIMING.md 2026-12-19): the difference is the stacking beyond the table read, less up to a word time
    const hpeExtra = Math.max(param('irq.entry.vector.abs'), param('irq.hpe.push')) - param('irq.entry.vector.abs');
    expect(flashHpe! - flash!).toBeLessThanOrEqual(hpeExtra + 1);
    expect(flashHpe! - flash!).toBeGreaterThanOrEqual(hpeExtra - param('fetch.flash.word.l1') - 1);
    expect(ramHpe! - flashHpe!).toBeGreaterThanOrEqual(0);
    expect(ramHpe! - flashHpe!).toBeLessThanOrEqual(2);
    // without HPE the place of the handler hardly matters (the naked body runs a little faster from SRAM)
    expect(Math.abs(ram! - flash!)).toBeLessThanOrEqual(2);
  }, 120_000);

  it('a compiler-generated handler (GCC prologue) takes longer than a naked one; in SRAM its stack stores compete with the fetch (J2)', () => {
    const flash = mean(latencies(extiBoard('exti_lat_flash_irq.elf'), 2_300_000));
    const ram = mean(latencies(extiBoard('exti_lat_ram_irq.elf'), 2_300_000));
    const nakedFlash = mean(latencies(extiBoard('exti_lat_flash_naked.elf'), 2_300_000));
    expect(flash).toBeGreaterThan(nakedFlash + 2);
    expect(Math.abs(ram - flash)).toBeLessThanOrEqual(3);
    // The published 28 / 23 cycles come from the WCH compiler whose prologue differs from GCC's (docs/TIMING.md).
    expect(flash).toBeGreaterThan(18);
    expect(flash).toBeLessThan(32);
  }, 60_000);

  it('the instruction model does not model the entry latency: a few cycles only', () => {
    const l = latencies(extiBoard('exti_lat_flash_naked.elf', 'instruction'), 2_300_000);
    expect(mean(l)).toBeLessThan(10);
  }, 60_000);
});

describe('examples/vector_free_table_irq: direct mtvec, and VTF (firmware/variants, TEST_VTF 1)', () => {
  const run = (elf: string): { entries: number; board: Board } => {
    const b = new Board({ chips: [{ chipId: 'chip0', timing: { model: 'calibrated' } }] });
    b.chips[0]!.loadElf(firmware(elf));
    b.runUntilTime(2 * MS);
    return { entries: b.chips[0]!.cpu.irqEntries, board: b };
  };

  it('the unchanged example (FUNCONF_TINYVECTOR, mtvec = the handler): its own output on PD3 raises EXTI3 again and again', () => {
    const { entries, board } = run('vector_free_table_irq.elf');
    const m = board.chips[0]!;
    expect(m.cpu.mtvec & 3).toBe(0); // MODE0 = 0: a unified entry at the handler address
    expect(m.cpu.mtvec).toBe(m.symbolAddress('EXTI7_0_IRQHandler'));
    expect(m.pfic.vtfTarget(20)).toBe(-1);
    expect(entries).toBeGreaterThan(400);
    // PD3 shows pulses of the handler (two per entry besides the main loop's own pulses)
    expect(board.nets.waveform(board.nets.pinNet(0, 'PD3'), 0, 2 * MS).length).toBeGreaterThan(1000);
    expect(board.warnings().map((w) => w.id)).toEqual([]);
  }, 60_000);

  it('the VTF variant: channel 0 holds IRQ 20 and the handler address; mtvec stays 0; it runs the same loop with less latency (no table)', () => {
    const direct = run('vector_free_table_irq.elf');
    const vtf = run('vector_free_table_irq_vtf.elf');
    const m = vtf.board.chips[0]!;
    expect(m.cpu.mtvec).toBe(0);
    expect(m.pfic.vtfTarget(20)).toBe(m.symbolAddress('EXTI7_0_IRQHandler'));
    expect(vtf.entries).toBeGreaterThan(400);
    expect(vtf.board.warnings().map((w) => w.id)).toEqual([]);
    // both keep up with the main loop; neither one starves it
    expect(Math.abs(vtf.entries - direct.entries)).toBeLessThan(direct.entries * 0.2);
  }, 60_000);

  it('the variant file is exactly the original with TEST_VTF = 1 (generated by firmware/build.sh)', () => {
    const here = path.dirname(fileURLToPath(import.meta.url));
    const script = readFileSync(path.resolve(here, '../../../firmware/build.sh'), 'utf8');
    expect(script).toContain("build_variant vector_free_table_irq vector_free_table_irq_vtf 's/^#define TEST_VTF 0/#define TEST_VTF 1/'");
  });
});
