/// <reference types="vite/client" />

interface EmuHostApi {
  readonly smoke: boolean;
  reportSmoke(result: { ok: boolean; detail: string }): void;
  pathForFile(file: File): string;
  /** Where to save the board (`Save board…`), `file` is offered; null when the user cancels. */
  saveBoardDialog(title: string, file?: string): Promise<string | null>;
  /** The board editor (M29): what this window opens first when it is the editor, or null. */
  readonly editor: 'edit' | 'new' | null;
  /** Open the window of the editor, or bring it to the front with that board. */
  openEditor(mode: 'edit' | 'new'): void;
  /** The window of the editor: another board is asked for from the main window. */
  onEditorOpen(callback: (mode: 'edit' | 'new') => void): void;
  /** Name of the board and whether it has changes that are not saved: the title, and the question when the window closes. */
  setEditorState(state: { readonly name: string; readonly dirty: boolean }): void;
  /** The main process keeps the drawing (`EditorDraft`) and gives it back when this window was loaded again; null: it was not. */
  keepDraft(draft: unknown): void;
  draft(): Promise<unknown>;
  /** The window is closing and the user wants the changes saved; `editorSaved` answers. */
  onEditorSave(callback: () => void): void;
  editorSaved(ok: boolean): void;
  /** Open (or focus) the window of a chip's panel; the main process tells every window which panels are detached. */
  detachChip(chipId: string): void;
  /** The set of detached chip panels changed. */
  onDetached(callback: (chipIds: readonly string[]) => void): void;
  /** Settings of the application (a JSON file next to the application); `set` merges the patch (top-level keys) and saves. */
  readonly settings: {
    get(): Promise<Record<string, unknown>>;
    set(patch: Record<string, unknown>): void;
    /** Another window has changed these settings. */
    onChange?(callback: (patch: Record<string, unknown>) => void): void;
  };
  /** Open a page of the documentation (`/reference/panels#console`) in its own window (the documentation is shipped with the application). */
  openDocs(page: string): void;
  /** The Help menu asks for the lessons. */
  onOpenLessons(callback: () => void): void;
  /** The id of the chip this window is the panel of, or null in the main window. */
  readonly panelOf: string | null;
}
interface Window {
  emuHost?: EmuHostApi;
}
