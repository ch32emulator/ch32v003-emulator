// M16, A-026: what DMA1 and the DMA requests of TIM1, TIM2 and the ADC do, against the chip. `firmware/dma_probe` runs in the emulator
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
  // Known differences outside DMA (docs/ukoly/U2A-nalezy.md): a compare event made by software (SWEVGR CC1G) requests no DMA on the chip,
  // in the emulator it does like a compare match; and a write of CTLR2 that changes a bit beside ADON starts no conversion on the chip
  // (as TRM 9 says), in the emulator it does, so there is a request in one more case.
  const known = (l: string): boolean => l.startsWith('DMAPROBE tim2-cc1g ') || l.startsWith('DMAPROBE adc conversion-before-dma-bit ');

  it('prints the same lines as the chip', () => {
    expect(chip.length).toBeGreaterThan(90);
    expect(emu.length).toBe(chip.length);
    expect(emu.filter((l) => !known(l))).toEqual(chip.filter((l) => !known(l)));
  });

  it('still differs in the known cases (remove the filter once they are fixed)', () => {
    const differing = emu.filter((l, i) => l !== chip[i]);
    expect(differing.every(known)).toBe(true);
    expect(differing.some((l) => l.startsWith('DMAPROBE tim2-cc1g '))).toBe(true);
    expect(differing).toContain('DMAPROBE adc conversion-before-dma-bit cntr=7');
  });
});
