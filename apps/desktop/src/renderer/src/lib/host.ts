import type { InjectionKey } from 'vue';

/**
 * Whether the page runs in the application (Electron: GDB servers, files of this computer, windows of its own) or as a plain page (the
 * documentation site, the browser mock). A plain page hides what it cannot do instead of showing controls that do nothing.
 */
export function inApplication(): boolean {
  return typeof window !== 'undefined' && window.emuHost !== undefined;
}

/** The page of the site that has the emulator and the board editor (M37); the pages of the lessons do not have it, so they do not offer the editor. */
export interface BoardPage {
  openEditor(mode: 'edit' | 'new'): void;
  /** A board the user has chosen: a ZIP, or a `board.json` with its ELF files. */
  openFiles(files: readonly File[]): void;
}
export const BOARD_PAGE: InjectionKey<BoardPage> = Symbol('board page');
