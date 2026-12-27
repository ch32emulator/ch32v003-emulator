// Source files of a lesson or an example (M17): the application hands them over with the board (`openBoard`), because the line table of
// the ELF names the paths of the machine that built it. A file of the overlay is found by the END of the path (`debug_target/debug_target.c`
// matches `/home/builder/firmware/debug_target/debug_target.c` and its Windows form); everything else goes to the provider below.
import type { SourceRoot } from '@ch32v003/core';
import type { SourceProvider, SourceResult } from './controller';

const norm = (p: string): string => p.replace(/\\/g, '/');

export class LayeredSources implements SourceProvider {
  private overlay: Array<{ name: string; text: string }> = [];

  constructor(private readonly base: SourceProvider | null) {}

  /** Replace the files of the overlay (an empty list removes them). */
  setOverlay(files: ReadonlyArray<{ readonly name: string; readonly text: string }>): void {
    this.overlay = files.map((f) => ({ name: norm(f.name), text: f.text }));
  }

  /** The files of the overlay (for a new emulator process, M34). */
  files(): ReadonlyArray<{ readonly name: string; readonly text: string }> {
    return this.overlay;
  }

  read(path: string): SourceResult | Promise<SourceResult> {
    const p = norm(path);
    let best: { name: string; text: string } | null = null;
    for (const f of this.overlay) {
      if ((p === f.name || p.endsWith('/' + f.name)) && (best === null || f.name.length > best.name.length)) best = f;
    }
    if (best !== null) return { text: best.text, resolved: best.name, message: null };
    return this.base ? this.base.read(path) : { text: null, resolved: null, message: `source file not found: ${path}` };
  }

  roots(): readonly SourceRoot[] {
    return this.base?.roots() ?? [];
  }

  setRoot(from: string, to: string): void {
    this.base?.setRoot(from, to);
  }
}

/** The provider below, and for a file it does not find the copies of `files`, matched like the overlay. A file that exists on this computer wins. */
export class FallbackSources implements SourceProvider {
  private readonly copies = new LayeredSources(null);

  constructor(
    private readonly base: SourceProvider,
    files: ReadonlyArray<{ readonly name: string; readonly text: string }>,
  ) {
    this.copies.setOverlay(files);
  }

  read(path: string): SourceResult | Promise<SourceResult> {
    const orCopy = (found: SourceResult): SourceResult | Promise<SourceResult> => {
      if (found.resolved !== null) return found;
      const copy = this.copies.read(path) as SourceResult;
      return copy.text !== null ? copy : found;
    };
    const found = this.base.read(path);
    return found instanceof Promise ? found.then(orCopy) : orCopy(found);
  }

  roots(): readonly SourceRoot[] {
    return this.base.roots();
  }

  setRoot(from: string, to: string): void {
    this.base.setRoot(from, to);
  }
}
