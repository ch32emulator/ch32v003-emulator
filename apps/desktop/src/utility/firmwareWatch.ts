// Has the file of a program changed since it was loaded (faze/F16-arduino.md, R7; M43)? The window then offers to load it again; nothing is loaded by itself,
// because that would end what the user is looking at. Asked once a second instead of `fs.watch`: a compiler removes the file and writes a new one, often into
// a folder of its own, and what the systems report about that differs.
import type { FirmwareFile } from './boardData';

export interface FileLook {
  /** Null: there is no such file now. */
  stat(path: string): { readonly mtimeMs: number; readonly size: number } | null;
  read(path: string): Uint8Array;
}

interface Seen {
  /** The program as it was loaded; another object: it was loaded again. */
  readonly loaded: FirmwareFile;
  mtimeMs: number;
  size: number;
  /** The file was the same at two looks in a row and has been compared. */
  compared: boolean;
  newer: number | null;
}

const isElf = (b: Uint8Array): boolean => b.length > 52 && b[0] === 0x7f && b[1] === 0x45 && b[2] === 0x4c && b[3] === 0x46;

export class FirmwareWatch {
  private readonly seen = new Map<string, Seen>();

  constructor(private readonly fs: FileLook) {}

  /** For every chip whose program has a file: when the file was written, if it holds another program than the chip; else null. */
  look(files: ReadonlyMap<string, FirmwareFile>): ReadonlyMap<string, number | null> {
    const out = new Map<string, number | null>();
    for (const id of this.seen.keys()) if (!files.has(id)) this.seen.delete(id);
    for (const [id, file] of files) {
      const now = this.fs.stat(file.path);
      let s = this.seen.get(id);
      if (s === undefined || s.loaded !== file) this.seen.set(id, (s = { loaded: file, mtimeMs: -1, size: -1, compared: false, newer: null }));
      if (now === null) {
        // (the compiler is at work, or the file is gone: nothing to load)
        Object.assign(s, { mtimeMs: -1, size: -1, compared: false, newer: null });
      } else if (now.mtimeMs !== s.mtimeMs || now.size !== s.size) {
        Object.assign(s, { mtimeMs: now.mtimeMs, size: now.size, compared: false });
      } else if (!s.compared) {
        // it was not written to since the last look
        s.compared = true;
        s.newer = this.differs(file) ? now.mtimeMs : null;
      }
      out.set(id, s.newer);
    }
    return out;
  }

  private differs(file: FirmwareFile): boolean {
    let bytes: Uint8Array;
    try {
      bytes = this.fs.read(file.path);
    } catch {
      return false;
    }
    if (/\.elf$/i.test(file.path) && !isElf(bytes)) return false;
    return file.bytes === null || bytes.length !== file.bytes.length || bytes.some((b, i) => b !== file.bytes![i]);
  }
}
