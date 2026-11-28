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
/** renderer → main: open or focus the window of the panel of a chip. */
export const DETACH_CHIP_CHANNEL = 'emu-detach-chip';
/** main → renderer: the chips whose panel lives in a window of its own. */
export const DETACHED_CHANNEL = 'emu-detached';
