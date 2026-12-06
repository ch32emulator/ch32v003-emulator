/**
 * Whether the page runs in the application (Electron: GDB servers, files of this computer, windows of its own) or as a plain page (the
 * documentation site, the browser mock). A plain page hides what it cannot do instead of showing controls that do nothing.
 */
export function inApplication(): boolean {
  return typeof window !== 'undefined' && window.emuHost !== undefined;
}
