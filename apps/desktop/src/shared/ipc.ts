import type { ToEmulator } from './guard';

// Names shared by main, preload and renderer (not part of the emulator core).

/** main → renderer: delivers the MessagePort connected to the utility process. */
export const EMU_PORT_CHANNEL = 'emu-port';
/** renderer → main: result of the headless smoke test (EMU_SMOKE=1). */
export const SMOKE_RESULT_CHANNEL = 'emu-smoke-result';
/** main → utility: a window (its id) with its port, the end of the application, or a message of the guard (M34). */
export type UtilityControl = { readonly type: 'attach-port'; readonly window: number } | { readonly type: 'shutdown' } | ToEmulator;
export interface SmokeResult {
  readonly ok: boolean;
  readonly detail: string;
}
/** renderer → main (invoke): ask the user where to save the board; the answer is the path, or null when cancelled. */
export const BOARD_SAVE_DIALOG_CHANNEL = 'emu-board-save-dialog';
/** renderer → main: open or focus the window of the panel of a chip. */
export const DETACH_CHIP_CHANNEL = 'emu-detach-chip';
/** main → renderer: the chips whose panel lives in a window of its own. */
export const DETACHED_CHANNEL = 'emu-detached';
/** renderer → main (invoke): the settings of the application (`emulator-settings.json`). */
export const SETTINGS_GET_CHANNEL = 'emu-settings-get';
/** renderer → main: merge a patch into the settings and save the file. */
export const SETTINGS_SET_CHANNEL = 'emu-settings-set';
/** main → renderer: another window has changed these settings (a patch). */
export const SETTINGS_CHANGED_CHANNEL = 'emu-settings-changed';
/** Keys of the settings that hold what is chosen in the panels of a chip (`panelView@master`): the windows share them, the file does not have them (M35). */
export const PANEL_VIEW = 'panelView@';
/** renderer → main: open a page of the documentation (`/reference/panels#console`) in its own window (M18). */
export const DOCS_OPEN_CHANNEL = 'emu-open-docs';
/** main → renderer: the Help menu asks for the lessons panel. */
export const LESSONS_OPEN_CHANNEL = 'emu-open-lessons';
/** The documentation is served to its window under this scheme (from the files shipped with the application). */
export const DOCS_SCHEME = 'ch32docs';
export const DOCS_ORIGIN = `${DOCS_SCHEME}://app`;

// --- board editor (faze/F12-editor-desky.md, M29)
/** What the editor opens: the board that runs, or a new one. */
export type EditorMode = 'edit' | 'new';
/** renderer → main: open the window of the editor. */
export const EDITOR_REQUEST_CHANNEL = 'emu-editor-request';
/** main → editor: the window is open already and shall show this board. */
export const EDITOR_OPEN_CHANNEL = 'emu-editor-open';
/** editor → main: name of the board and whether it has changes that are not saved. */
export const EDITOR_STATE_CHANNEL = 'emu-editor-state';
/** main → editor: save the board, the window is closing; `EDITOR_SAVED_CHANNEL` answers. */
export const EDITOR_SAVE_CHANNEL = 'emu-editor-save';
/** editor → main: the board was saved (true), or not. */
export const EDITOR_SAVED_CHANNEL = 'emu-editor-saved';
/** editor → main: the drawing after every step (`EditorDraft`), so that it survives a window that is loaded again (R7). Never written to disk. */
export const EDITOR_DRAFT_CHANNEL = 'emu-editor-draft';
/** editor → main (invoke): the drawing of this window before it was loaded again, or null. */
export const EDITOR_DRAFT_GET_CHANNEL = 'emu-editor-draft-get';
