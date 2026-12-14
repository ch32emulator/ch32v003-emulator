// M16, A-026, A-041, A-024: what DMA1 and the DMA requests of TIM1, TIM2 and the ADC do, the software events of the timers and the start
// of an ADC conversion by ADON, against the chip. `firmware/dma_probe` runs in the emulator
// and its lines are compared with the capture of board A (calibration/2026-12-13/). Behaviour only: the probe waits long after every step.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { firmwareBoard } from './helpers/firmwareUtil';

const here = path.dirname(fileURLToPath(import.meta.url));
const chipLog = path.join(here, '../../../calibration/2026-12-13/dma-probe-e8f1abcd5331be73.log');
const MS = 1_000_000;

/** The lines of the probe without the header (the UID of the chip). */
const lines = (text: string): string[] => text.split(/\r?\n/).filter((l) => l.startsWith('DMAPROBE') && !l.includes('uid='));

function runProbe(): string[] {
  const f = firmwareBoard(['dma_probe.elf']);
  for (let ms = 20; ms <= 500; ms += 20) {
    expect(f.board.runUntilTime(ms * MS).reason).toBe('batch');
    if (f.text().includes('DMAPROBE.END')) return lines(f.text());
  }
  throw new Error('dma_probe did not finish:\n' + f.text().slice(-400));
}

describe('firmware/dma_probe: the emulator against the chip', () => {
  const chip = lines(readFileSync(chipLog, 'utf8'));
  const emu = runProbe();
  it('prints the same lines as the chip', () => {
    expect(chip.length).toBeGreaterThan(90);
    expect(emu).toEqual(chip);
  });
});
