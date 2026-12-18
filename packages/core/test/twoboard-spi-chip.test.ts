// M16, docs/PRUZKUM-PERIFERII.md 9 groups A2 and C, A-044: SPI1 between two chips against the two wired boards (`firmware/probe_spi` parts 1 and 2,
// calibration/2026-12-18/probe-spi-<UID>.log: part 1, part 2, part 1, part 2). See twoboard-i2c-chip.test.ts.
import { describe, it } from 'vitest';
import { type Allowed, UID, cases, chipRuns, compare, runTwo } from './helpers/twoboard';

const ALLOWED: Array<[RegExp, Allowed]> = [
  [/^hsi$/, { why: 'the real clocks of the boards drift with the temperature; the emulator has a fixed ratio', rule: 'near:3000' }],
  [/\.t\.(rxonly|bidirx)$/, { why: 'MOSI floats and shows the crosstalk of SCK on the chip; the emulator reads the pull-down', rule: 'any' }],
  [/\.slave\.words/, { why: 'the phase of the clocks of the two chips: MISO 0 to 1 cycle behind SCK on the chip, one cycle in the emulator', rule: 'near:2' }],
  [/\.speed\./, { why: 'DMA in both directions doubles and drops bytes on the chip and in the emulator, each in its own way (Q-038)', rule: 'any' }],
  [/\.underrun0\./, { why: 'a slave that was never written sends its shift register, which outlives the reset of the peripheral (history of the board)', rule: 'any' }],
  [/\.nss-mid\.m$/, { why: 'what MISO sends behind NSS = 1 in a word (Q-038)', rule: 'any' }],
  [/\.modf$/, { why: 'MOSI floats behind MODF: the chip keeps the charge, the emulator reads 0 (A-015)', rule: 'any' }],
  [/\.flags$/, { why: 'the place of the polling loop against the edges of the master by program', rule: 'any' }],
  [/\.crc\.2\.m$/, { why: 'TXE against the first poll for RXNE, one cycle (the phase of the polling loop)', rule: 'any' }],
  [/\.rx\.0\.s$/, { why: 'how many words the master clocks before its program writes SPE = 0 (the polling of the DMA counter)', rule: 'near:1' }],
  [/\.dmamap\.tx$/, { why: 'eight reads of DATAR by the TX request against the words of the CPU: OVR on the chip (Q-038)', rule: 'any' }],
  [/\.analog\.1\.m$/, { why: 'NSS in the analog mode selects the slave without TXE on the chip (not explained)', rule: 'any' }],
];

for (const part of [1, 2] as const) {
  describe(`firmware/probe_spi part ${part} on two chips against the boards`, () => {
    it('both chips print what their boards printed, except the lines listed with their reason', { timeout: 3_600_000 }, () => {
      const r = runTwo(`probe_spi${part}.elf`, 'SPIPROBE');
      for (const side of ['A', 'B'] as const) {
        const runs = chipRuns(`probe-spi-${UID[side]}.log`, 'SPIPROBE');
        compare(cases(r[side], 'SPIPROBE'), [runs[part - 1]!, runs[part + 1]!], ALLOWED, side);
      }
    });
  });
}
