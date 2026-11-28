// Reading of source files for the source view (ZADANI.md §9, §12). The paths come from the line table of the ELF: they are
// the paths of the machine that built the firmware, so they often do not exist here. A source root maps a prefix of them to
// a directory on this machine (e.g. `/home/otik/ch32v003` → `C:\work\ch32v003`); a path that exists as it is is used as it is.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { SourceRoot } from '@ch32v003/core';
import type { SourceProvider, SourceResult } from './controller';

const MAX_BYTES = 2_000_000;

export class FileSources implements SourceProvider {
  private readonly mappings: SourceRoot[] = [];

  roots(): readonly SourceRoot[] {
    return this.mappings;
  }

  setRoot(from: string, to: string): void {
    const f = norm(from);
    const i = this.mappings.findIndex((m) => m.from === f);
    if (i >= 0) this.mappings.splice(i, 1);
    if (to.trim() !== '' && f !== '') this.mappings.push({ from: f, to: to.trim() });
    // longest prefix first
    this.mappings.sort((a, b) => b.from.length - a.from.length);
  }

  read(file: string): SourceResult {
    const candidates: string[] = [];
    const n = norm(file);
    for (const m of this.mappings) if (n === m.from || n.startsWith(m.from + '/')) candidates.push(path.join(m.to, ...n.slice(m.from.length).split('/')));
    candidates.push(path.normalize(file));
    let last = '';
    for (const c of candidates) {
      try {
        const buf = readFileSync(c);
        if (buf.length > MAX_BYTES) return { text: null, resolved: c, message: `${c} is larger than ${MAX_BYTES} bytes` };
        return { text: buf.toString('utf8'), resolved: c, message: null };
      } catch (e) {
        last = e instanceof Error ? e.message : String(e);
      }
    }
    return { text: null, resolved: null, message: `source file not found: ${file} (${last}); map its directory with a source root` };
  }
}

/** Forward slashes, no trailing slash (the paths of the line table use `/`). */
function norm(p: string): string {
  const s = p.replace(/\\/g, '/').trim();
  return s.length > 1 && s.endsWith('/') ? s.slice(0, -1) : s;
}
