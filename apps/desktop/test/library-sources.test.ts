// The Source panel shows the code of every file of a lesson firmware on any computer (web, packaged application): the lesson hands over its own
// sources, the guide adds the library (`firmware/vendor/ch32fun`, LessonAssets.library). Only the toolchain (libgcc `div.S`) has no source.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { Board, LineTable } from '@ch32v003/core';
import { describe, expect, it } from 'vitest';
import { LIBRARY_SOURCES } from '../src/lessons/assets';
import { BoardController } from '../src/utility/controller';
import { LayeredSources } from '../src/utility/layeredSources';
import { fakeEnv } from './fakeEnv';
import { fsAssets, repoRoot } from './lessonHarness';

const lessonsDir = path.join(repoRoot, 'apps/desktop/lessons');
const lessons = readdirSync(lessonsDir, { withFileTypes: true })
  .filter((d) => d.isDirectory())
  .map((d) => JSON.parse(readFileSync(path.join(lessonsDir, d.name, 'lesson.json'), 'utf8')) as { id: string; sources?: string[]; board: { chips: Array<{ id: string; firmware: string }> } });

/** Files of the toolchain: there is no source of them in the repository, the Disassembly panel shows their code. */
const toolchain = (p: string): boolean => /\/libgcc\/|\.\.\/gcc\/|^<|\/div\.S$/.test(p);

describe('sources of the library (firmware/vendor/ch32fun)', () => {
  const deps = path.join(repoRoot, 'firmware/.deps/ch32fun/ch32fun');
  it.skipIf(!existsSync(deps))('are the files of the commit the firmware is built with', () => {
    const vendor = path.join(repoRoot, 'firmware/vendor/ch32fun');
    const files = readdirSync(vendor, { recursive: true, encoding: 'utf8' }).filter((f) => /\.[ch]$/.test(f));
    expect(files.length).toBeGreaterThan(LIBRARY_SOURCES.length);
    for (const f of files) {
      // ch32fun.c and ch32fun.h lie in the folder `ch32fun` of their repository, the examples and the libraries next to it
      const original = f.includes(path.sep) ? path.join(deps, '..', f) : path.join(deps, f);
      expect(readFileSync(path.join(vendor, f), 'utf8'), f).toBe(readFileSync(original, 'utf8'));
    }
  });

  for (const lesson of lessons) {
    it(`lesson ${lesson.id}: every file with code has its source`, async () => {
      const overlay = new LayeredSources(null);
      overlay.setOverlay([...(await Promise.all((lesson.sources ?? []).map(async (name) => ({ name, text: await fsAssets.source(name) })))), ...(await fsAssets.library())]);
      for (const chip of lesson.board.chips) {
        const board = new Board({ chips: [{ chipId: chip.id }] });
        const c = new BoardController(board, fakeEnv(5, board).env, () => {});
        c.loadElf(chip.id, new Uint8Array(await fsAssets.firmware(chip.firmware)), chip.firmware);
        const lines = LineTable.fromData(c.chipInfo(chip.id).lines!);
        const missing = lines.sourceFiles().filter((f) => !toolchain(f) && (overlay.read(f) as { text: string | null }).text === null);
        expect(missing, `${lesson.id} ${chip.firmware}`).toEqual([]);
      }
    });
  }
});
