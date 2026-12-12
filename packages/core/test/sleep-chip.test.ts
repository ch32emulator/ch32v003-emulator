// The emulator runs the firmware that measured the sleep on a CH32V003F4P6 and must print what the chip printed (A-037, A-045,
// docs/PROGRAMATOR.md): which settings wake the core, when it wakes, and the reset flags.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { firmwareBoard } from './helpers/firmwareUtil';

const chipLog = (name: string): string[] => readFileSync(new URL(`../../../calibration/2026-12-12/${name}`, import.meta.url), 'utf8').split('\n');

function emulate(elf: string, ms: number): string[] {
  const f = firmwareBoard([elf]);
  f.board.runUntilTime(ms * 1_000_000);
  return f.text().split('\n');
}

/**
 * Cycles by which the model may differ. A sleep that ends in a handler fits within a few; a WFE without one is up to 14 cycles short,
 * because the model charges the whole interrupt entry after the wake-up and the chip does most of it meanwhile (Q-024).
 */
const TOLERANCE = 15;

describe('firmware/wake_edge: the emulator against the chip', () => {
  const chip = chipLog('wake_edge-db0dabcd.log');
  const emu = emulate('wake_edge.elf', 2500);

  it('the same settings wake the core (MIE, the interrupt enabled, WFE, SEVONPEND), at the same time', () => {
    const cases = (lines: string[]): Map<string, string> => new Map(lines.filter((l) => l.startsWith('wake ')).map((l) => l.split(': ') as [string, string]));
    const c = cases(chip);
    const e = cases(emu);
    expect([...e.keys()]).toEqual([...c.keys()]);
    expect(c.size).toBe(15);
    for (const [name, v] of c) {
      if (v === 'never') expect(e.get(name), name).toBe('never');
      else expect(Math.abs(Number(e.get(name)) - Number(v)), name).toBeLessThanOrEqual(TOLERANCE);
    }
  });

  it('the reset flags add up in the same way', () => {
    const flags = (lines: string[]): string => lines.find((l) => l.startsWith('flags:'))!.replace(/start=\w+ /, ''); // (what was there before the measurement)
    expect(flags(emu)).toBe(flags(chip));
  });

  it('the last request served by the first moment, and its latency, at 48, 24, 8 and 3 MHz', () => {
    for (const clk of ['48MHz', '24MHz', '8MHz', '3MHz']) {
      const first = (lines: string[]): number[] => /last=(\d+) latency=(\d+)/.exec(lines.find((l) => l.startsWith(`edge wfi ${clk}`))!)!.slice(1).map(Number);
      const [c, e] = [first(chip), first(emu)];
      expect(Math.abs(c[0]! - e[0]!), clk).toBeLessThanOrEqual(TOLERANCE);
      expect(Math.abs(c[1]! - e[1]!), clk).toBeLessThanOrEqual(TOLERANCE);
    }
  });
});

describe('firmware/wake_window: an interrupt at every cycle around the moment of falling asleep', () => {
  const rows = (lines: string[]): Array<[string, string]> => lines.filter((l) => l.includes(' wfi=')).map((l) => [l.slice(0, 24).trim(), l.trim().split(' ').at(-1)!]);

  it('hangs the core in the same few cycles as on the chip, for good; a request right behind ends the sleep early', () => {
    const chip = rows(chipLog('wake_window-e8f1abcd.log'));
    const f = firmwareBoard(['wake_window.elf']);
    f.board.runUntilTime(8_500 * 1_000_000);
    const emu = rows(f.text().split('\n')).slice(0, chip.length);
    expect(emu.map((r) => r[0])).toEqual(chip.map((r) => r[0]));
    expect(chip.length).toBe(11);
    chip.forEach(([name, c], i) => {
      const e = emu[i]![1];
      const exit = name.startsWith('sleeponexit');
      // the window itself (on the chip the WFE has one hole in it; the mret of the sleep on exit comes a few cycles later in the model, Q-024)
      expect(e.includes('N'), name).toBe(c.includes('N'));
      if (c.includes('N')) {
        expect(Math.abs(e.indexOf('N') - c.indexOf('N')), name).toBeLessThanOrEqual(4);
        if (!exit) {
          expect(Math.abs(e.lastIndexOf('N') - c.lastIndexOf('N')), name).toBeLessThanOrEqual(4);
          expect(e.split('N').length - 1, name).toBe(5);
        }
      }
      // from where on the core really sleeps
      if (c.includes('.')) expect(Math.abs(e.indexOf('.') - c.indexOf('.')), name).toBeLessThanOrEqual(5);
      // before the window: served (the race of `check; wfi`), woken by the second interrupt, or an event
      expect(e.slice(0, 18), name).toBe(c.slice(0, 18));
    });
    expect(f.board.warnings().some((w) => w.id === 'W-SLEEP-HANG')).toBe(true);
  }, 120_000);

  it('both boards gave the same positions in wake_race', () => {
    expect(chipLog('wake_race-e8f1abcd.log').slice(0, 7)).toEqual(chipLog('wake_race-db0dabcd.log').slice(0, 7));
  });
});

describe('firmware/wake_sweep: the latency against the length of the sleep', () => {
  it('follows the chip within a few cycles: 48, 24 and 8 MHz, SysTick and TIM2, PLL off, HSITRIM', () => {
    const rows = (lines: string[]): Array<[string, number[]]> => lines.filter((l) => /: \d/.test(l)).map((l) => [l.split(': ')[0]!, l.split(': ')[1]!.trim().split(' ').map(Number)]);
    const chip = rows(chipLog('wake_sweep-db0dabcd.log'));
    const emu = rows(emulate('wake_sweep.elf', 400));
    expect(emu.map((r) => r[0])).toEqual(chip.map((r) => r[0]));
    let n = 0;
    chip.forEach(([name, values], i) => values.forEach((v, k) => {
      expect(Math.abs(emu[i]![1][k]! - v), `${name} [${k}]`).toBeLessThanOrEqual(TOLERANCE);
      n++;
    }));
    expect(n).toBeGreaterThan(250);
  }, 60_000);
});
