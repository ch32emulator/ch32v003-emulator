// M37: a board as a ZIP. What the site saves opens in the application and runs the same to the last bit, what the application saves opens on the site;
// a ZIP is a foreign file, so a damaged, foreign or huge one ends with a message.
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { deflateRawSync } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { BoardPayload } from '@ch32v003/core';
import { BoardFilesError, boardToZip, openBoardFiles, zipName } from '../src/shared/boardFiles';
import { webBoardText as T } from '../src/shared/webBoardText';
import { MAX_ZIP, openZip, writeZip } from '../src/shared/zip';
import type { ZipFile } from '../src/shared/zip';
import { loadBoardPayload } from '../src/utility/boardData';
import { loadBoardFile } from '../src/utility/loadBoard';
import { saveBoardFile } from '../src/utility/saveBoard';
import { repoRoot } from './lessonHarness';

const bytesOf = (file: string): Uint8Array => new Uint8Array(readFileSync(file));
const elf = (name: string): Uint8Array => bytesOf(path.join(repoRoot, 'firmware/prebuilt', name));
const utf8 = (text: string): Uint8Array => new TextEncoder().encode(text);
const NOW = new Date(2026, 11, 29, 14, 30, 8);

/** The ZIP as other programs write it: deflated, with folders as entries. The headers of `writeZip` with another method and size. */
function deflated(files: readonly ZipFile[]): Uint8Array {
  const zip = writeZip(files.map((f) => ({ name: f.name, bytes: new Uint8Array(deflateRawSync(f.bytes)) })), NOW);
  const real = writeZip(files, NOW);
  const v = new DataView(zip.buffer);
  const r = new DataView(real.buffer);
  const end = zip.length - 22;
  let at = v.getUint32(end + 16, true);
  let from = r.getUint32(real.length - 22 + 16, true);
  for (const f of files) {
    const local = v.getUint32(at + 42, true);
    for (const [o, d] of [[at + 10, 0], [local + 8, 0]] as const) v.setUint16(o + d, 8, true);
    for (const o of [at + 16, local + 14]) v.setUint32(o, r.getUint32(from + 16, true), true); // the CRC is that of the content
    for (const o of [at + 24, local + 22]) v.setUint32(o, f.bytes.length, true);
    at += 46 + utf8(f.name).length;
    from += 46 + utf8(f.name).length;
  }
  return zip;
}
const board = (extra: object = {}): BoardPayload => ({
  text: readFileSync(path.join(repoRoot, 'docs/boards/mixed-ping.json'), 'utf8').replace(/"firmware": "[^"]*"/g, '"name": "x"'),
  file: null,
  unsaved: true,
  programs: [{ chipId: 'A', name: 'uart_ping_a.elf', path: null, bytes: elf('uart_ping_a.elf') }, { chipId: 'B', name: 'uart_ping_v006_b.elf', path: null, bytes: elf('uart_ping_v006_b.elf') }],
  ...extra,
});
const error = async (files: readonly ZipFile[]): Promise<string> => {
  try {
    await openBoardFiles(files);
  } catch (e) {
    expect(e).toBeInstanceOf(BoardFilesError);
    return (e as Error).message;
  }
  throw new Error('it was opened');
};
const zip = (bytes: Uint8Array, name = 'x.zip'): ZipFile[] => [{ name, bytes }];

let dir: string;
beforeEach(() => void (dir = mkdtempSync(path.join(tmpdir(), 'ch32-zip-'))));
afterEach(() => rmSync(dir, { recursive: true, force: true }));
async function unpack(bytes: Uint8Array, to: string): Promise<void> {
  const z = openZip(bytes);
  for (const name of z.names) {
    mkdirSync(path.dirname(path.join(to, name)), { recursive: true });
    writeFileSync(path.join(to, name), await z.read(name));
  }
}
function allFiles(from: string, base = from): ZipFile[] {
  return readdirSync(from, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? allFiles(path.join(from, e.name), base) : [{ name: path.relative(base, path.join(from, e.name)).split(path.sep).join('/'), bytes: bytesOf(path.join(from, e.name)) }]));
}

describe('a board as a ZIP', () => {
  it('saved on the site and unpacked it is the board of the application, and runs the same to the last bit', async () => {
    const payload = board();
    await unpack(boardToZip(payload, NOW), dir);
    expect(allFiles(dir).map((f) => f.name).sort()).toEqual(['board.firmware/A-uart_ping_a.elf', 'board.firmware/B-uart_ping_v006_b.elf', 'board.json']);
    const app = loadBoardFile(path.join(dir, 'board.json'));
    expect(app.problems).toEqual([]);
    const site = loadBoardPayload(payload);
    for (const b of [app.board, site.board]) b.runUntilTime(8_000_000);
    expect(app.board.timeNs).toBe(site.board.timeNs);
    expect(app.board.saveState()).toEqual(site.board.saveState());
  });

  it('saved by the application and packed it opens on the site; the same places and names', async () => {
    const { spec } = loadBoardPayload(board());
    saveBoardFile(path.join(dir, 'board.json'), { spec, firmware: board().programs.map((p) => ({ chipId: p.chipId, name: p.name, bytes: p.bytes! })) });
    const files = allFiles(dir);
    expect(openZip(boardToZip(board(), NOW)).names.slice().sort()).toEqual(files.map((f) => f.name).sort());
    for (const pack of [deflated(files), deflated(files.map((f) => ({ ...f, name: `my board/${f.name}` }))), writeZip(files.map((f) => ({ ...f, name: f.name.replaceAll('/', '\\') })), NOW)]) {
      const opened = await openBoardFiles(zip(pack));
      expect(opened.problems).toEqual([]);
      expect(opened.spec).toEqual(spec);
      expect(opened.programs).toEqual(board().programs);
    }
    // the files chosen one by one, without their folder
    const chosen = await openBoardFiles(files.map((f) => ({ ...f, name: path.basename(f.name) })));
    expect(chosen.programs.map((p) => p.name)).toEqual(['A-uart_ping_a.elf', 'B-uart_ping_v006_b.elf']);
  });

  it('saved again and again it does not change', async () => {
    const first = boardToZip(board(), NOW);
    const { spec, programs } = await openBoardFiles(zip(first));
    expect(boardToZip({ text: JSON.stringify(spec), file: null, unsaved: true, programs }, NOW)).toEqual(first);
  });

  it('without a program it opens and says which one is missing', async () => {
    const files = openZip(boardToZip(board(), NOW));
    const { programs, problems } = await openBoardFiles([{ name: 'board.json', bytes: await files.read('board.json') }]);
    expect(programs).toEqual([]);
    expect(problems).toEqual([T.noProgram('A', 'board.firmware/A-uart_ping_a.elf'), T.noProgram('B', 'board.firmware/B-uart_ping_v006_b.elf')]);
  });

  it('takes a timing table from its file, and says when it is not there', async () => {
    const table = readFileSync(path.join(repoRoot, 'packages/core/src/timing/tables/ch32v003.timing.json'), 'utf8');
    const text = utf8(JSON.stringify({ formatVersion: 2, chips: [{ id: 'c', timing: { model: 'calibrated', table: 'my/own.timing.json' } }], nets: [] }));
    const opened = await openBoardFiles(zip(writeZip([{ name: 'board.json', bytes: text }, { name: 'my/own.timing.json', bytes: utf8(table) }], NOW)));
    expect((opened.spec.chips[0]!.timing as { table: unknown }).table).toEqual(JSON.parse(table));
    expect(await error([{ name: 'board.json', bytes: text }])).toBe(T.noTable('c', 'my/own.timing.json'));
  });

  it('has a name every system takes', () => {
    expect(['blink', 'Můj přijímač: 2/3', '', undefined, '../..', 'x'.repeat(90)].map(zipName)).toEqual(['blink.zip', 'Mu-j-pr-iji-mac-2-3.zip', 'board.zip', 'board.zip', 'board.zip', `${'x'.repeat(40)}.zip`]);
  });
});

describe('a foreign ZIP', () => {
  const files: ZipFile[] = [{ name: 'board.json', bytes: utf8('{"formatVersion":1,"chips":[{"id":"a"}],"nets":[]}') }, { name: 'big.txt', bytes: new Uint8Array(100_000) }];

  it('that is damaged, in any place, never opens another board', async () => {
    const good = deflated(files);
    expect((await openBoardFiles(zip(good))).spec.chips).toHaveLength(1);
    for (let k = 1; k < 40; k++) await openBoardFiles(zip(good.slice(0, Math.floor((good.length * k) / 40)))).then(() => expect.unreachable(), (e: unknown) => expect(e).toBeInstanceOf(BoardFilesError));
    for (let at = 0; at < good.length; at++) {
      const bad = good.slice();
      bad[at]! ^= 0xff;
      const r = await openBoardFiles(zip(bad)).catch((e: unknown) => e);
      if (r instanceof Error) expect(r, `byte ${at}: ${r.message}`).toBeInstanceOf(BoardFilesError);
      else expect((r as { spec: { chips: unknown[] } }).spec.chips).toEqual([{ id: 'a' }]); // the time of a file, or the file that is not read
    }
  });

  it('that unpacks to more than it says, or is too large, is stopped', async () => {
    const bomb = deflated([{ name: 'board.json', bytes: new Uint8Array(20_000_000) }]);
    const v = new DataView(bomb.buffer);
    const central = v.getUint32(bomb.length - 6, true);
    v.setUint32(central + 24, 100, true);
    expect(await error(zip(bomb))).toBe(T.zip.damaged);
    v.setUint32(central + 24, 0x7fffffff, true);
    expect(await error(zip(bomb))).toBe(T.zip.tooLarge);
    const large = new Uint8Array(MAX_ZIP + 1);
    large.set([0x50, 0x4b, 3, 4]);
    expect(await error(zip(large))).toBe(T.zip.tooLarge);
  });

  it('with a password, of another kind, without a board or with several says so', async () => {
    const locked = deflated(files);
    new DataView(locked.buffer).setUint16(new DataView(locked.buffer).getUint32(locked.length - 6, true) + 8, 1, true);
    expect(await error(zip(locked))).toBe(T.zip.encrypted);
    const other = deflated(files);
    new DataView(other.buffer).setUint16(new DataView(other.buffer).getUint32(other.length - 6, true) + 10, 12, true);
    expect(await error(zip(other))).toBe(T.zip.unsupported);
    expect(await error(zip(utf8('this is only a text, longer than the end record')))).toBe(T.zip.notZip);
    expect(await error(zip(writeZip([{ name: 'readme.txt', bytes: utf8('x') }], NOW)))).toBe(T.noBoard);
    expect(await error(zip(writeZip([{ name: 'a.json', bytes: files[0]!.bytes }, { name: 'b.json', bytes: files[0]!.bytes }], NOW)))).toBe(T.moreBoards(['a.json', 'b.json']));
    expect(await error([{ name: 'board.json', bytes: utf8('{"formatVersion":1,"chips":[]}') }])).toMatch(/^The board cannot be opened: .*"chips"/);
    expect(await error([{ name: 'board.json', bytes: utf8('{') }])).toMatch(/^The board cannot be opened/);
  });

  it('with the additions of a Mac opens', async () => {
    const mac = [...files, { name: '__MACOSX/._board.json', bytes: utf8('x') }, { name: '._board.json', bytes: utf8('x') }];
    expect((await openBoardFiles(zip(deflated(mac)))).spec.chips).toHaveLength(1);
  });
});
