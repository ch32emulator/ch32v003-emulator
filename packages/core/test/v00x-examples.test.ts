// M21 (faze/F10): the examples of ch32fun for the CH32V00x family (examples_x00x) on the emulated CH32V002 and CH32V006: blink (pin waveforms) and adc_polled (output, 12 bit codes).
import { describe, expect, it } from 'vitest';
import { Machine } from '../src/machine';
import { MS, fw } from './helpers/fw';
import { firmware } from './helpers/machine';
import { edges } from './helpers/waves';

const PARTS = [
  ['CH32V002F4P6', 'ch32v002'],
  ['CH32V006F8P7', 'ch32v006'],
] as const;
const analog = (id: string, volts: number): { id: string; type: string; volts: number } => ({ id, type: 'analog', volts });
const code12 = (v: number, vdd = 3.3): number => Math.round((v / vdd) * 4095);

describe.each(PARTS)('examples_x00x/blink on the %s', (part, suffix) => {
  it('PD0, PD4, PD6 and PC0 toggle together every 250 ms', () => {
    const { board } = fw(`x00x_blink_${suffix}.elf`, { chip: { part } });
    board.runUntilTime(1300 * MS);
    for (const pin of ['PD0', 'PD4', 'PD6', 'PC0']) {
      const e = edges(board, 0, pin, 0, 1300 * MS).filter((x) => x.t > 0);
      expect(e.length, pin).toBeGreaterThanOrEqual(4);
      for (let i = 1; i < e.length; i++) expect((e[i]!.t - e[i - 1]!.t) / MS, `${pin} edge ${i}`).toBeGreaterThan(245);
      for (let i = 1; i < e.length; i++) expect((e[i]!.t - e[i - 1]!.t) / MS, `${pin} edge ${i}`).toBeLessThan(260);
      expect(e[0]!.level, pin).toBe(1);
    }
    const a = edges(board, 0, 'PD0', 0, 1300 * MS).map((x) => x.t);
    const b = edges(board, 0, 'PC0', 0, 1300 * MS).map((x) => x.t);
    for (let i = 0; i < Math.min(a.length, b.length); i++) expect(Math.abs(a[i]! - b[i]!)).toBeLessThan(MS / 100);
  }, 120_000);
});

describe.each(PARTS)('examples_x00x/adc_polled on the %s', (part, suffix) => {
  it('prints the 12 bit code of the voltage on PD4 (channel 7); a changed voltage shows in the next lines', () => {
    const { board, text } = fw(`x00x_adc_polled_${suffix}.elf`, { chip: { part }, components: [analog('v', 1)], nets: [{ id: 'a7', pins: ['chip0.PD4', 'v.out'] }] });
    board.runUntilTime(700 * MS);
    const lines = text().split(/[\r\n]+/).filter((l) => l.startsWith('Count:'));
    expect(lines.length).toBeGreaterThanOrEqual(3);
    for (const l of lines) expect(l).toMatch(new RegExp(`adc: ${code12(1)}$`));
    board.setAnalog('v', 2.5);
    board.runUntilTime(1100 * MS);
    const later = text().split(/[\r\n]+/).filter((l) => l.startsWith('Count:')).slice(-1)[0]!;
    expect(later).toMatch(new RegExp(`adc: ${code12(2.5)}$`));
  }, 240_000);
});

describe('the architecture tag of an ELF against the core (§5.13.2)', () => {
  it('a firmware built for zmmul loads on the CH32V00x without a warning and on the CH32V003 with one', () => {
    const v00x = new Machine({ part: 'CH32V006F8P7' });
    v00x.loadElf(firmware('x00x_blink_ch32v006.elf'));
    expect(v00x.warnings.saveState().filter((w) => w.id === 'W-ELF')).toEqual([]);
    const v003 = new Machine({ part: 'CH32V003F4P6' });
    v003.loadElf(firmware('x00x_blink_ch32v002.elf'));
    const w = v003.warnings.saveState().filter((x) => x.id === 'W-ELF').map((x) => x.message);
    expect(w.some((m) => m.includes('"zmmul"') && m.includes('V2A'))).toBe(true);
  });
});

describe.each(PARTS)('examples_x00x/pvd_voltage_detector on the %s (PLS of two bits: 1.86 / 2.22 / 2.42 / 2.64 V, RM 2.4.1)', (part, suffix) => {
  it('PVD_init(1): "Status: Normal" at 3.3 V, "BELOW THRESHOLD!" when VDD falls under 2.21 V, "Normal" again above 2.22 V', () => {
    const { board, text } = fw(`x00x_pvd_voltage_detector_${suffix}.elf`, { chip: { part } });
    board.runUntilTime(1500 * MS);
    expect(text()).toContain('~PVD Voltage Detector Example~');
    const status = (): string => text().trim().split(/\n/).filter((l) => l.startsWith('Status:')).slice(-1)[0]!;
    expect(status()).toBe('Status: Normal');
    expect(text()).toContain('Threshold: 2.3VV'); // (sic: the example prints V twice) PLS = 1
    board.setChipVdd('chip0', 2.0);
    board.runUntilTime(3000 * MS);
    expect(status()).toBe('Status: BELOW THRESHOLD!');
    board.setChipVdd('chip0', 2.215); // between the falling (2.21) and the rising (2.22) threshold: the hysteresis keeps it low
    board.runUntilTime(4500 * MS);
    expect(status()).toBe('Status: BELOW THRESHOLD!');
    board.setChipVdd('chip0', 3.3);
    board.runUntilTime(6000 * MS);
    expect(status()).toBe('Status: Normal');
  }, 240_000);
});

describe.each(PARTS)('examples_x00x/standby_autowake_fast on the %s (standby, AWU event on EXTI line 9)', (part, suffix) => {
  it('the chip sleeps in standby and wakes every 32.8 ms (prescaler 64, window 63) with "awake, n"', () => {
    const { board, text } = fw(`x00x_standby_autowake_fast_${suffix}.elf`, { chip: { part, clock: { hseAvailable: false } } });
    board.runUntilTime(100 * MS);
    expect(text()).toContain('entering sleep loop');
    expect((text().match(/awake, \d+/g) ?? []).length).toBe(2);
    board.runUntilTime(400 * MS);
    const t = text();
    expect((t.match(/awake, \d+/g) ?? []).length).toBeGreaterThanOrEqual(10);
    expect(t).toMatch(/awake, 0[\s\S]*awake, 1[\s\S]*awake, 2/);
    expect(board.warnings().filter((w) => w.id !== 'W-PWR-STANDBY').map((w) => w.id)).toEqual([]);
  }, 240_000);
});
