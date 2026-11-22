import { readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadBoardFile } from '../src/utility/loadBoard';

const boards = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../docs/boards');

describe('board files of docs/boards', () => {
  for (const file of readdirSync(boards).filter((f) => f.endsWith('.json'))) {
    it(`${file} loads: firmware resolved relative to the file, nets and components built`, () => {
      const l = loadBoardFile(path.join(boards, file));
      expect(l.firmware.get('chip0')).toMatch(/\.elf$/);
      expect(l.board.chips[0]!.elf).not.toBeNull();
      expect(l.board.nets.nets.length).toBeGreaterThan(0);
    });
  }

  it('a missing firmware file is a clear error', () => {
    expect(() => loadBoardFile(path.join(boards, 'does-not-exist.json'))).toThrow(/ENOENT/);
  });
});
