// A ZIP file read and written without a library (faze/F14-schema-a-web.md, M37): what the site needs for a board with its programs. APPNOTE.TXT of
// PKWARE, 4.3 (records), 4.4.5 (methods). Written files are stored, so every browser can open them again; read are the methods "stored" and "deflate",
// which Windows, Linux and macOS use. A ZIP is a foreign file: the sizes are limited before and after unpacking, and names are only compared, never
// used as a path.

/** The whole file, and everything that is unpacked from it (bytes); a board with its programs has hundreds of KB. */
export const MAX_ZIP = 32 * 1024 * 1024;
export const MAX_UNPACKED = 64 * 1024 * 1024;
const MAX_ENTRIES = 5000;

const LOCAL = 0x04034b50;
const CENTRAL = 0x02014b50;
const END = 0x06054b50;
const UTF8 = 0x0800;
const ENCRYPTED = 0x0001;

export type ZipProblem = 'tooLarge' | 'damaged' | 'encrypted' | 'unsupported' | 'notZip';
export class ZipError extends Error {
  constructor(readonly problem: ZipProblem) {
    super(`ZIP: ${problem}`);
  }
}

export interface ZipFile {
  readonly name: string;
  readonly bytes: Uint8Array;
}

let table: Uint32Array | null = null;
/** CRC-32 of ZIP (the polynomial 0xEDB88320). */
export function crc32(bytes: Uint8Array): number {
  table ??= Uint32Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  let c = 0xffffffff;
  for (const b of bytes) c = table[(c ^ b) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** Date and time of MS-DOS, local (4.4.6). */
function dosTime(d: Date): { time: number; date: number } {
  return { time: (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1), date: ((Math.max(1980, d.getFullYear()) - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate() };
}

export function writeZip(files: readonly ZipFile[], now: Date): Uint8Array {
  const { time, date } = dosTime(now);
  const chunks: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let at = 0;
  for (const f of files) {
    const name = new TextEncoder().encode(f.name);
    // what both records have: version, flags, method, time, date, CRC, sizes, length of the name
    const common = (v: DataView, o: number): void => {
      v.setUint16(o, 20, true);
      v.setUint16(o + 2, UTF8, true);
      v.setUint16(o + 6, time, true);
      v.setUint16(o + 8, date, true);
      v.setUint32(o + 10, crc32(f.bytes), true);
      v.setUint32(o + 14, f.bytes.length, true);
      v.setUint32(o + 18, f.bytes.length, true);
      v.setUint16(o + 22, name.length, true);
    };
    const local = new Uint8Array(30 + name.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, LOCAL, true);
    common(lv, 4);
    local.set(name, 30);
    const entry = new Uint8Array(46 + name.length);
    const cv = new DataView(entry.buffer);
    cv.setUint32(0, CENTRAL, true);
    cv.setUint16(4, 20, true);
    common(cv, 6);
    cv.setUint32(42, at, true);
    entry.set(name, 46);
    chunks.push(local, f.bytes);
    central.push(entry);
    at += local.length + f.bytes.length;
  }
  const size = central.reduce((n, c) => n + c.length, 0);
  const end = new Uint8Array(22);
  const ev = new DataView(end.buffer);
  ev.setUint32(0, END, true);
  ev.setUint16(8, files.length, true);
  ev.setUint16(10, files.length, true);
  ev.setUint32(12, size, true);
  ev.setUint32(16, at, true);
  const out = new Uint8Array(at + size + end.length);
  let o = 0;
  for (const c of [...chunks, ...central, end]) {
    out.set(c, o);
    o += c.length;
  }
  return out;
}

/** Unpack at most `size` bytes; anything else than exactly that is a damaged file. */
async function inflate(packed: Uint8Array, size: number): Promise<Uint8Array> {
  let stream: ReadableStream<Uint8Array>;
  try {
    stream = new Blob([packed as Uint8Array<ArrayBuffer>]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  } catch {
    throw new ZipError('unsupported'); // an old browser
  }
  const out = new Uint8Array(size);
  let n = 0;
  const reader = stream.getReader();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (n + value.length > size) throw new ZipError('damaged'); // more than it says: not unpacked any further
      out.set(value, n);
      n += value.length;
    }
  } catch (e) {
    void reader.cancel().catch(() => undefined);
    throw e instanceof ZipError ? e : new ZipError('damaged');
  }
  if (n !== size) throw new ZipError('damaged');
  return out;
}

export interface ZipReader {
  /** Names of the files, with `/` between the folders. */
  readonly names: readonly string[];
  read(name: string): Promise<Uint8Array>;
}

/** The list of the files; a file is unpacked when it is read. */
export function openZip(zip: Uint8Array): ZipReader {
  if (zip.length > MAX_ZIP) throw new ZipError('tooLarge');
  const v = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  if (zip.length < 22 || (v.getUint32(0, true) !== LOCAL && v.getUint32(0, true) !== END)) throw new ZipError('notZip');
  // the end record is the last thing in the file, before a comment of at most 64 KB
  let end = zip.length - 22;
  while (end >= 0 && end > zip.length - 22 - 0x10000 && v.getUint32(end, true) !== END) end--;
  if (end < 0 || v.getUint32(end, true) !== END) throw new ZipError('damaged');
  const count = v.getUint16(end + 10, true);
  let at = v.getUint32(end + 16, true);
  if (count === 0xffff || at === 0xffffffff) throw new ZipError('unsupported'); // ZIP64, for files far over the limit
  if (count > MAX_ENTRIES) throw new ZipError('tooLarge');
  const entries = new Map<string, { method: number; crc: number; packed: number; size: number; at: number }>();
  for (let k = 0; k < count; k++) {
    if (at + 46 > zip.length || v.getUint32(at, true) !== CENTRAL) throw new ZipError('damaged');
    const nameLength = v.getUint16(at + 28, true);
    if (at + 46 + nameLength > zip.length) throw new ZipError('damaged');
    // (some programs on Windows write `\\`)
    const name = new TextDecoder().decode(zip.subarray(at + 46, at + 46 + nameLength)).replaceAll('\\', '/');
    if (!name.endsWith('/')) {
      if ((v.getUint16(at + 8, true) & ENCRYPTED) !== 0) throw new ZipError('encrypted');
      entries.set(name, { method: v.getUint16(at + 10, true), crc: v.getUint32(at + 16, true), packed: v.getUint32(at + 20, true), size: v.getUint32(at + 24, true), at: v.getUint32(at + 42, true) });
    }
    at += 46 + nameLength + v.getUint16(at + 30, true) + v.getUint16(at + 32, true);
  }
  let unpacked = 0;
  return {
    names: [...entries.keys()],
    async read(name) {
      const e = entries.get(name);
      if (e === undefined) throw new ZipError('damaged');
      unpacked += e.size;
      if (unpacked > MAX_UNPACKED) throw new ZipError('tooLarge');
      if (e.at + 30 > zip.length || v.getUint32(e.at, true) !== LOCAL) throw new ZipError('damaged');
      const from = e.at + 30 + v.getUint16(e.at + 26, true) + v.getUint16(e.at + 28, true);
      if (from + e.packed > zip.length) throw new ZipError('damaged');
      const packed = zip.subarray(from, from + e.packed);
      if (e.method !== 0 && e.method !== 8) throw new ZipError('unsupported');
      if (e.method === 0 && e.packed !== e.size) throw new ZipError('damaged');
      const bytes = e.method === 0 ? packed.slice() : await inflate(packed, e.size);
      if (crc32(bytes) !== e.crc) throw new ZipError('damaged');
      return bytes;
    },
  };
}
