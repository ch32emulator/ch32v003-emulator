// Names shared by main, preload and renderer (not part of the emulator core).

/** main → renderer: delivers the MessagePort connected to the utility process. */
export const EMU_PORT_CHANNEL = 'emu-port';
/** renderer → main: result of the headless smoke test (EMU_SMOKE=1). */
export const SMOKE_RESULT_CHANNEL = 'emu-smoke-result';
/** main → utility: first message of a freshly forked utility process. */
export interface UtilityControl {
  readonly type: 'attach-port' | 'shutdown';
}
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
/** renderer → main: open a page of the documentation (`/reference/panels#console`) in its own window (M18). */
export const DOCS_OPEN_CHANNEL = 'emu-open-docs';
/** main → renderer: the Help menu asks for the lessons panel. */
export const LESSONS_OPEN_CHANNEL = 'emu-open-lessons';
/** The documentation is served to its window under this scheme (from the files shipped with the application). */
export const DOCS_SCHEME = 'ch32docs';
export const DOCS_ORIGIN = `${DOCS_SCHEME}://app`;
