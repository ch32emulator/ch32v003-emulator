// What the emulator finds out while it loads a firmware is shown at once: the board has not run, so no time of the board is confirmed yet (§6.5 is about
// outputs of the run).
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { Board } from '../src';

const prebuilt = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../firmware/prebuilt');
const elf = (name: string): Uint8Array => new Uint8Array(readFileSync(path.join(prebuilt, name)));
const ids = (b: Board): string[] => b.warnings().filter((w) => w.id === 'W-ELF').map((w) => w.message);

describe('warnings of loading', () => {
  it('a firmware for another core warns before the board has run', () => {
    const board = new Board({ chips: [{ chipId: 'B', part: 'CH32V003F4P6' }] });
    board.loadElf('B', elf('uart_ping_v006_b.elf'));
    expect(ids(board)).toHaveLength(1);
    expect(ids(board)[0]).toMatch(/zmmul/);
  });

  it('a later image with another finding is not hidden behind the earlier message', () => {
    const board = new Board({ chips: [{ chipId: 'B', part: 'CH32V003F4P6' }] });
    board.loadElf('B', elf('uart_ping_v006_b.elf'));
    board.loadFirmware('B', new TextEncoder().encode(':0440000001020304B2\n:00000001FF\n'), 'out-of-flash.hex');
    expect(ids(board)).toHaveLength(2);
    expect(ids(board)[1]).toMatch(/not in flash/);
  });
});
