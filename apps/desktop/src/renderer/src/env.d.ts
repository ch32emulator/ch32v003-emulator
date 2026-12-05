/// <reference types="vite/client" />

interface EmuHostApi {
  readonly smoke: boolean;
  reportSmoke(result: { ok: boolean; detail: string }): void;
  pathForFile(file: File): string;
  /** Open (or focus) the window of a chip's panel; the main process tells every window which panels are detached. */
  detachChip(chipId: string): void;
  /** The set of detached chip panels changed. */
  onDetached(callback: (chipIds: readonly string[]) => void): void;
  /** Settings of the application (a JSON file next to the application); `set` merges the patch (top-level keys) and saves. */
  readonly settings: {
    get(): Promise<Record<string, unknown>>;
    set(patch: Record<string, unknown>): void;
  };
  /** The id of the chip this window is the panel of, or null in the main window. */
  readonly panelOf: string | null;
}
interface Window {
  emuHost?: EmuHostApi;
}
