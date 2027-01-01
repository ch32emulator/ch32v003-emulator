// The arrow keys of the recording (lib/timelineKeys.ts): the smallest step is one instruction, they work without a click on the slider and never leave the recording.
import { describe, expect, it } from 'vitest';
import type { KeyFacts, TimelineFacts } from '../src/renderer/src/lib/timelineKeys';
import { CTRL_STEP_NS, SHIFT_STEP_NS, timelineMove } from '../src/renderer/src/lib/timelineKeys';

const key = (k: string, mod: Partial<KeyFacts> = {}): KeyFacts => ({ key: k, shiftKey: false, ctrlKey: false, altKey: false, metaKey: false, ...mod });
const at = (nowNs: number, over: Partial<TimelineFacts> = {}): TimelineFacts => ({ timeline: { enabled: true, startNs: 1e6, endNs: 1e9, nowNs }, running: false, canStep: true, onSlider: false, ...over });
const [left, right] = [key('ArrowLeft'), key('ArrowRight')];

describe('the arrow keys of the recording', () => {
  it('an arrow is one instruction, with Shift 1 ms, with Ctrl 100 ms', () => {
    expect(timelineMove(left, at(5e8))).toEqual({ kind: 'back' });
    expect(timelineMove(right, at(5e8))).toEqual({ kind: 'forward' });
    expect(timelineMove(key('ArrowLeft', { shiftKey: true }), at(5e8))).toEqual({ kind: 'seek', timeNs: 5e8 - SHIFT_STEP_NS });
    expect(timelineMove(key('ArrowRight', { ctrlKey: true }), at(5e8))).toEqual({ kind: 'seek', timeNs: 5e8 + CTRL_STEP_NS });
  });

  it('they stay within the recording', () => {
    expect(timelineMove(key('ArrowLeft', { ctrlKey: true }), at(2e6))).toEqual({ kind: 'seek', timeNs: 1e6 });
    expect(timelineMove(key('ArrowRight', { ctrlKey: true }), at(1e9 - 5))).toEqual({ kind: 'seek', timeNs: 1e9 });
    expect(timelineMove(left, at(1e6))).toBe('nothing');
    for (const k of [right, key('ArrowRight', { shiftKey: true })]) expect(timelineMove(k, at(1e9))).toBe('nothing');
  });

  it('a board that runs is not stopped by a key, only from the slider itself', () => {
    expect(timelineMove(left, at(5e8, { running: true }))).toBeNull();
    expect(timelineMove(left, at(5e8, { running: true, onSlider: true }))).toEqual({ kind: 'back' });
    expect(timelineMove(right, at(5e8, { running: true, onSlider: true }))).toBe('nothing');
  });

  it('up and down belong to the page, and to the slider when it has the focus', () => {
    expect(timelineMove(key('ArrowDown'), at(5e8))).toBeNull();
    expect(timelineMove(key('ArrowDown'), at(5e8, { onSlider: true }))).toEqual({ kind: 'back' });
    expect(timelineMove(key('ArrowUp'), at(5e8, { onSlider: true }))).toEqual({ kind: 'forward' });
  });

  it('other keys, Alt (back in a browser) and a board without a recording are left alone', () => {
    for (const k of [key('a'), key('Home'), key('ArrowLeft', { altKey: true }), key('ArrowLeft', { metaKey: true }), key('ArrowLeft', { shiftKey: true, ctrlKey: true })]) expect(timelineMove(k, at(5e8))).toBeNull();
    expect(timelineMove(left, at(5e8, { timeline: undefined }))).toBeNull();
    expect(timelineMove(left, at(0, { timeline: { enabled: false, startNs: 0, endNs: 0, nowNs: 0 } }))).toBeNull();
  });

  it('a chip that cannot be stepped does not go forward', () => {
    expect(timelineMove(right, at(5e8, { canStep: false }))).toBe('nothing');
  });
});
