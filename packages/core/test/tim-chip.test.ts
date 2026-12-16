// M16, A-040, A-041: what TIM1 and TIM2 do, against the chip. `firmware/probe_tim_a` (counter, flags, outputs, DMA) and `probe_tim_b` (complementary
// outputs, break, capture, encoder, slave modes) run in the emulator and their lines are compared with the captures of both boards
// (calibration/2026-12-16/, two identical runs each). Most lines are traces: the value of a register in consecutive cycles.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { firmwareBoard } from './helpers/firmwareUtil';

const here = path.dirname(fileURLToPath(import.meta.url));
const MS = 1_000_000;
const BOARDS = ['e8f1abcd5331be73', 'db0dabcd454dbe73'];

/** The lines of the probe without the header (the UID of the chip). */
const lines = (text: string): string[] => text.split(/\r?\n/).filter((l) => l.startsWith('TIMPROBE') && !l.includes('uid='));
const chipLines = (probe: string, uid: string): string[] => lines(readFileSync(path.join(here, `../../../calibration/2026-12-16/probe-tim-${probe}-${uid}.log`), 'utf8'));

function runProbe(elf: string): string[] {
  const f = firmwareBoard([elf]);
  for (let ms = 20; ms <= 5000; ms += 20) {
    expect(f.board.runUntilTime(ms * MS).reason).toBe('batch');
    if (f.text().includes('TIMPROBE.END')) return lines(f.text());
  }
  throw new Error(`${elf} did not finish:\n` + f.text().slice(-400));
}

/** The lines that stay different, with the reason. Everything else has to be equal. */
const DIFFERENT: Record<string, { why: string; emulator: (chip: string) => string | null }> = {
  // the number of cycles from the overflow to the handler: the timing of the CPU (vector and handler fetched from the flash, ukoly/U2A-nalezy.md Q1, Q3), not of
  // the timer: the same code of the probe gives other numbers when the linker moves the handler. The timing model is not a subject of this survey.
  'irq.latency': { why: 'CPU timing', emulator: () => null },
  // from the request to the read by the DMA: 3 cycles on the chip, none in the model (Q7 in ukoly/U2A-nalezy.md, not decided yet)
  'dma.latency': { why: 'DMA timing', emulator: () => null },
  // z = the pin keeps the charge it got from its own output before: nobody drives it. The model has no charge, a floating pin reads 0.
  'off-pins': { why: 'charge of a floating pin', emulator: (chip) => chip.replace(/z/g, '0') },
  'off-pins.gpio': { why: 'charge of a floating pin', emulator: (chip) => chip.replace(/z/g, '0') },
};
const nameOf = (line: string): string => line.split(' ')[1]?.replace(/^t[12]\./, '') ?? '';

for (const probe of ['a', 'b']) {
  describe(`firmware/probe_tim_${probe}: the emulator against the chip`, () => {
    const chip = chipLines(probe, BOARDS[0]!);
    it('both boards print the same', () => {
      expect(chip.length).toBeGreaterThan(200);
      expect(chipLines(probe, BOARDS[1]!)).toEqual(chip);
    });
    it('the emulator prints the same, except for the lines listed with their reason', { timeout: 120_000 }, () => {
      const emu = runProbe(`probe_tim_${probe}.elf`);
      expect(emu.map(nameOf)).toEqual(chip.map(nameOf));
      const expected = chip.map((line, i) => {
        const d = DIFFERENT[nameOf(line)];
        return d === undefined ? line : d.emulator(line) ?? emu[i]!;
      });
      expect(emu).toEqual(expected);
    });
  });
}
