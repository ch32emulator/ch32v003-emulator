import { onMounted, onUnmounted } from 'vue';
import { useChipsStore } from '../stores/chips';
import { useEmuStore } from '../stores/emu';
import { chipControl } from './chipControl';
import { OWN_ARROWS, timelineMove } from './timelineKeys';

/** The arrow keys of the recording (`timelineKeys.ts`) for the whole window, as long as the emulator is shown in it. */
export function useTimelineKeys(): void {
  const emu = useEmuStore();
  const chips = useChipsStore();
  /** The state of the board the last step forward was sent from: a key that repeats waits for the next state (a jump back has `busy`). */
  let sentFrom: unknown = null;

  function onKey(e: KeyboardEvent): void {
    // (whoever used the key has prevented its default: a knob of the board, the editor)
    if (e.defaultPrevented || !e.key.startsWith('Arrow') || emu.overload !== null) return;
    const slider = document.querySelector<HTMLElement>('[data-tour="timeline"]');
    if (slider === null || slider.offsetParent === null) return; // the page shows something else (the editor)
    const onSlider = e.target === slider;
    if (!onSlider && e.target instanceof Element && e.target.closest(OWN_ARROWS) !== null) return;
    const chipId = chips.current?.chipId;
    const running = emu.board?.running === true;
    const move = timelineMove(e, { timeline: emu.board?.timeline, running, canStep: chipControl(chips.current?.state?.state, running).canStep, onSlider });
    if (move === null) return;
    e.preventDefault();
    if (move === 'nothing' || chipId === undefined || emu.busy !== null || sentFrom === emu.board) return;
    if (move.kind === 'seek') emu.seek(move.timeNs);
    else if (move.kind === 'back') emu.stepBack(chipId);
    else {
      sentFrom = emu.board;
      emu.step(chipId);
    }
  }

  onMounted(() => window.addEventListener('keydown', onKey));
  onUnmounted(() => window.removeEventListener('keydown', onKey));
}
