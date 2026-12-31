// The Source panel on a computer where the build paths of the firmware do not exist (another folder, Windows): every file of the boards of the
// gallery comes from the copies built into the application, whether the board is opened as an example or with Open board….
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { parseBoardJson, parseElf } from '@ch32v003/core';
import { describe, expect, it } from 'vitest';
import { BUNDLED_SOURCES } from '../src/utility/bundledSources';
import { FallbackSources, LayeredSources } from '../src/utility/layeredSources';
import type { SourceProvider, SourceResult } from '../src/utility/controller';
import { fsAssets, repoRoot } from './lessonHarness';

/** A computer that has none of the paths of the line tables. */
const nothing: SourceProvider = { read: (p) => ({ text: null, resolved: null, message: `source file not found: ${p}` }), roots: () => [], setRoot: () => {} };

/** Code of the compiler (libgcc): there is no source of it, the Disassembly panel shows it. */
const toolchain = (p: string): boolean => p.includes('/libgcc/');

/** (the boards of the Arduino sketches: `arduino-sources.test.ts`, some files of the Arduino core are left out on purpose) */
const boards = readdirSync(path.join(repoRoot, 'docs/boards')).filter((f) => f.endsWith('.json') && !f.startsWith('ci-') && !f.startsWith('arduino-'));

describe('sources built into the application', () => {
  const firmwareOf = (file: string): string[] => parseBoardJson(readFileSync(path.join(repoRoot, 'docs/boards', file), 'utf8')).chips.flatMap((c) => (c.firmware === undefined ? [] : [path.basename(c.firmware)]));
  const filesOf = (elf: string): readonly string[] => parseElf(new Uint8Array(readFileSync(path.join(repoRoot, 'firmware/prebuilt', elf)))).lines?.sourceFiles() ?? [];

  it.each(boards)('%s: every file with code has its source', async (board) => {
    const opened = new LayeredSources(new FallbackSources(nothing, BUNDLED_SOURCES));
    // the gallery hands over the library with the board; Open board… hands over nothing
    for (const overlay of [await fsAssets.library(), []]) {
      opened.setOverlay(overlay);
      for (const elf of firmwareOf(board)) {
        // an image built by PlatformIO names its own copy of ch32fun: only the gallery has a source for it
        const files = filesOf(elf).filter((f) => !toolchain(f) && !(overlay.length === 0 && f.includes('/.platformio/')));
        const missing: string[] = [];
        for (const f of files) if ((await opened.read(f)).text === null) missing.push(f);
        expect(missing, `${board} ${elf}`).toEqual([]);
      }
    }
  });

  it('a path of the build machine gets the file of the repository; a file that is on this computer wins', async () => {
    const file = '/home/someone/ch32v003/firmware/multi/uart_ping.c';
    const own = readFileSync(path.join(repoRoot, 'firmware/multi/uart_ping.c'), 'utf8');
    expect(((await new FallbackSources(nothing, BUNDLED_SOURCES).read(file)) as SourceResult).text).toBe(own);
    const onDisk: SourceProvider = { ...nothing, read: (p) => ({ text: 'edited here', resolved: p, message: null }) };
    expect(((await new FallbackSources(onDisk, BUNDLED_SOURCES).read(file)) as SourceResult).text).toBe('edited here');
    // a project of the user with a file of the same name gets no file of ours
    expect(((await new FallbackSources(nothing, BUNDLED_SOURCES).read('/home/someone/project/uart_ping.c')) as SourceResult).text).toBeNull();
  });
});
