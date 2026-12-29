// A board as files: `board.json` and the folder `board.firmware` with the programs beside it. The names are the same in the application, which writes
// them to the disk (utility/saveBoard.ts), and on the site, which packs them into a ZIP (faze/F14-schema-a-web.md, M37).
import { parseBoardJson } from '@ch32v003/core';
import type { BoardPayload, BoardProgram, BoardSpec } from '@ch32v003/core';
import { MAX_UNPACKED, MAX_ZIP, ZipError, openZip, writeZip } from './zip';
import type { ZipFile } from './zip';
import { webBoardText as T } from './webBoardText';

/** The name of a file without its folders. */
const baseName = (file: string): string => file.slice(Math.max(file.lastIndexOf('/'), file.lastIndexOf('\\')) + 1);
const folderOf = (file: string): string => file.slice(0, file.lastIndexOf('/') + 1);

/** The folder for the programs of the board file `name` (without its extension). */
const firmwareFolder = (name: string): string => `${name}.firmware`;

/** Where a program without a file of its own is written, relative to the board file. */
export const imagePath = (board: string, chipId: string, name: string): string => `${firmwareFolder(board)}/${`${chipId}-${baseName(name)}`.replace(/[<>:"/\\|?*]/g, '_')}`;

/** The text of the board file with the place of the program of every chip. */
export function boardText(spec: BoardSpec, firmware: ReadonlyMap<string, string>): string {
  const chips = spec.chips.map((c) => (firmware.has(c.id) ? { ...c, firmware: firmware.get(c.id)! } : c));
  return JSON.stringify({ ...spec, chips }, null, 2) + '\n';
}

/** The board of the editor or of the emulator as a ZIP. */
export function boardToZip(board: BoardPayload, now: Date): Uint8Array {
  const images = board.programs.flatMap((p) => (p.bytes === null ? [] : [{ chipId: p.chipId, name: imagePath('board', p.chipId, p.name), bytes: p.bytes }]));
  const text = boardText(parseBoardJson(board.text), new Map(images.map((i) => [i.chipId, i.name])));
  return writeZip([{ name: 'board.json', bytes: new TextEncoder().encode(text) }, ...images], now);
}

/** The name of the ZIP: that of the board, as far as every system takes it. */
export function zipName(board: string | undefined): string {
  const name = (board ?? '').normalize('NFKD').replace(/[^\w-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
  return `${name || 'board'}.zip`;
}

export interface OpenedFiles {
  readonly spec: BoardSpec;
  readonly programs: readonly BoardProgram[];
  /** Programs the board names and the files do not have: the board opens without them. */
  readonly problems: readonly string[];
}
export class BoardFilesError extends Error {}

/** Files by name and how to read them: one ZIP, or a `board.json` with its programs chosen together. */
interface Source {
  readonly names: readonly string[];
  read(name: string): Promise<Uint8Array>;
}

const isZip = (f: ZipFile): boolean => /\.zip$/i.test(f.name) || (f.bytes[0] === 0x50 && f.bytes[1] === 0x4b);

function sourceOf(files: readonly ZipFile[]): Source {
  const zip = files.find(isZip);
  if (zip !== undefined) return openZip(zip.bytes);
  const byName = new Map(files.map((f) => [f.name, f.bytes]));
  return { names: [...byName.keys()], read: (name) => Promise.resolve(byName.get(name)!) };
}

/** `a/./b/../c` without its dots; it is only compared with the names in the ZIP. */
function normal(path: string): string {
  const out: string[] = [];
  for (const part of path.replaceAll('\\', '/').split('/')) {
    if (part === '..' && out.length > 0 && out.at(-1) !== '..') out.pop();
    else if (part !== '.' && part !== '') out.push(part);
  }
  return out.join('/');
}

/** Open what the user has chosen or dropped. Every failure is a `BoardFilesError` with a text for the user. */
export async function openBoardFiles(files: readonly ZipFile[]): Promise<OpenedFiles> {
  try {
    return await open(files);
  } catch (e) {
    if (e instanceof BoardFilesError) throw e;
    if (e instanceof ZipError) throw new BoardFilesError(T.zip[e.problem]);
    throw new BoardFilesError(T.badBoard(e instanceof Error ? e.message : String(e)));
  }
}

async function open(files: readonly ZipFile[]): Promise<OpenedFiles> {
  if (files.reduce((n, f) => n + f.bytes.length, 0) > (files.some(isZip) ? MAX_ZIP : MAX_UNPACKED)) throw new BoardFilesError(T.zip.tooLarge);
  const source = sourceOf(files);
  const text = async (name: string): Promise<string> => new TextDecoder().decode(await source.read(name));
  // `board.json` first, then the file that lies highest; a Mac adds files of its own
  const boards = source.names.filter((n) => /\.json$/i.test(n) && !/(^|\/)(__MACOSX\/|\._)/.test(n));
  const depth = (n: string): number => n.split('/').length;
  const top = boards.filter((n) => depth(n) === Math.min(...boards.map(depth)));
  const file = top.find((n) => baseName(n).toLowerCase() === 'board.json') ?? (top.length === 1 ? top[0] : undefined);
  if (file === undefined) throw new BoardFilesError(top.length === 0 ? T.noBoard : T.moreBoards(top));

  /** The file a path of the board file means: at its place, or the only one with its name (files that were chosen one by one have no folders). */
  const find = (path: string): string | undefined => {
    const exact = normal(folderOf(file) + path);
    if (source.names.includes(exact)) return exact;
    const same = source.names.filter((n) => baseName(n) === baseName(normal(path)));
    return same.length === 1 ? same[0] : undefined;
  };
  // a timing table in a file of its own becomes a part of the board, as in the application (`resolveTimingTables` in core would bring its own tables
  // into every page of the site); what is not a file is the name of a table the emulator has
  const raw = JSON.parse(await text(file)) as { chips?: Array<{ id?: unknown; timing?: { table?: unknown } }> };
  for (const c of Array.isArray(raw?.chips) ? raw.chips : []) {
    const table = c?.timing?.table;
    if (typeof table !== 'string') continue;
    const found = find(table);
    if (found !== undefined) c.timing!.table = JSON.parse(await text(found)) as unknown;
    else if (/\.json$/i.test(table)) throw new BoardFilesError(T.noTable(String(c.id), table));
  }
  const spec = parseBoardJson(raw);

  const programs: BoardProgram[] = [];
  const problems: string[] = [];
  const read = new Map<string, Uint8Array>();
  for (const c of spec.chips) {
    if (c.firmware === undefined) continue;
    const found = find(c.firmware);
    if (found === undefined) {
      problems.push(T.noProgram(c.id, c.firmware));
      continue;
    }
    let bytes = read.get(found);
    if (bytes === undefined) read.set(found, (bytes = await source.read(found)));
    // `chip0-blink.elf` in the folder of the programs is `blink.elf` of chip0: the name does not grow with every saving
    const name = baseName(found);
    const own = folderOf(found).endsWith('.firmware/') && name.startsWith(`${c.id}-`) ? name.slice(c.id.length + 1) : name;
    programs.push({ chipId: c.id, name: own, path: null, bytes });
  }
  return { spec: { ...spec, chips: spec.chips.map(({ firmware: _file, ...chip }) => chip) }, programs, problems };
}
