import type { Timeline } from '@ch32v003/core';

/** Shift and an arrow: 1 ms of board time. */
export const SHIFT_STEP_NS = 1_000_000;
/** Ctrl and an arrow: 100 ms. */
export const CTRL_STEP_NS = 100_000_000;

/** What a key does with the recording: one instruction of the chip shown, or a jump to a time. */
export type TimelineMove = { readonly kind: 'back' } | { readonly kind: 'forward' } | { readonly kind: 'seek'; readonly timeNs: number };

export interface KeyFacts {
  readonly key: string;
  readonly shiftKey: boolean;
  readonly ctrlKey: boolean;
  readonly altKey: boolean;
  readonly metaKey: boolean;
}

export interface TimelineFacts {
  readonly timeline: Pick<Timeline, 'enabled' | 'startNs' | 'endNs' | 'nowNs'> | undefined;
  readonly running: boolean;
  /** The chip shown can be stepped (`chipControl`). */
  readonly canStep: boolean;
  /** The slider itself has the focus: it works while the board runs, too, and with the arrows up and down. */
  readonly onSlider: boolean;
}

/**
 * The arrow keys move the board in the recording without a click on the slider: an arrow is the smallest step there is, one instruction of the chip shown
 * (as Step back and Step), with Shift 1 ms, with Ctrl 100 ms. Forward they stay within the recording: Run and Step are for going on.
 * Null: the key is not for the recording. 'nothing': it is, but there is nowhere to go (the slider must not move by itself either).
 */
export function timelineMove(e: KeyFacts, s: TimelineFacts): TimelineMove | 'nothing' | null {
  const dir = e.key === 'ArrowLeft' || (s.onSlider && e.key === 'ArrowDown') ? -1 : e.key === 'ArrowRight' || (s.onSlider && e.key === 'ArrowUp') ? 1 : 0;
  if (dir === 0 || e.altKey || e.metaKey || (e.shiftKey && e.ctrlKey)) return null;
  const t = s.timeline;
  if (!t?.enabled) return null;
  // a board that runs is not stopped by a key pressed by mistake
  if (s.running && !s.onSlider) return null;
  if (dir < 0 ? t.nowNs <= t.startNs : s.running || t.nowNs >= t.endNs) return 'nothing';
  const step = e.shiftKey ? SHIFT_STEP_NS : e.ctrlKey ? CTRL_STEP_NS : 0;
  if (step > 0) return { kind: 'seek', timeNs: Math.max(t.startNs, Math.min(t.nowNs + dir * step, t.endNs)) };
  if (dir < 0) return { kind: 'back' };
  return s.canStep ? { kind: 'forward' } : 'nothing';
}

/** Elements that use the arrows themselves (a text, a list, another slider); a checkbox, a button and a file do not. */
export const OWN_ARROWS = 'textarea, select, [contenteditable=""], [contenteditable="true"], input:not([type="checkbox"]):not([type="button"]):not([type="file"])';
