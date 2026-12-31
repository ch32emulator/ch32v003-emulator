<script setup lang="ts">
// One part in the drawing of the board that runs (M36): the picture of the editor with the state of the part, and what the user can do with it. It
// reads its own state, so a change of one part does not draw the others again.
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { useChipsStore } from '../stores/chips';
import { useEmuStore } from '../stores/emu';
import { isBoxed } from '../../../editor/geometry';
import { BuzzerSound } from '../lib/buzzerSound';
import { STEP, isComponent } from '../lib/editorView';
import type { DrawnPart } from '../lib/editorView';
import { ledRoom } from '../lib/ledMatrix';
import { isOperable, livePart, opensPanel, pixelPath } from '../lib/liveParts';
import { liveText as T } from '../lib/strings';
import LedMatrix from './LedMatrix.vue';
import PartSymbol from './editor/PartSymbol.vue';

const props = defineProps<{ drawn: DrawnPart; opened: boolean }>();
const emit = defineEmits<{ open: [] }>();
const emu = useEmuStore();
const chips = useChipsStore();

const id = computed(() => props.drawn.item.id);
const isChip = computed(() => !isComponent(props.drawn.owner));
const w = computed(() => props.drawn.item.shape.w * STEP);
const h = computed(() => props.drawn.item.shape.h * STEP);
const upright = computed(() => !isBoxed(props.drawn.item.shape) && h.value > w.value);

const live = computed(() => {
  const c = isChip.value ? undefined : chips.components.find((x) => x.id === id.value);
  return c === undefined ? {} : livePart(c);
});
const chipLines = computed(() => {
  const info = chips.views.find((v) => v.chipId === id.value)?.info;
  return [info?.part ?? props.drawn.lines[0]!, ...(info?.firmware ? [info.firmware] : [])].join('\n');
});
const lines = computed(() => (isChip.value ? chipLines.value.split('\n') : [...(live.value.own === true ? [] : props.drawn.lines), ...(live.value.lines ?? [])]));
const selected = computed(() => isChip.value && chips.current?.chipId === id.value);
const operable = computed(() => isChip.value || isOperable(live.value));
const label = computed(() => (isChip.value ? T.chip : live.value.press ? T.press : live.value.screen ? T.screen : live.value.leds ? T.leds : live.value.sound ? T.soundTitle : T.open)(id.value));
const picture = computed(() => (live.value.screen?.on === true ? pixelPath(live.value.screen.pixels, live.value.screen.width, live.value.screen.height) : ''));
/** The picture of a display in its box, beside the names of the terminals. */
const screen = computed(() => {
  const s = live.value.screen;
  if (s === undefined) return null;
  const left = 26;
  const scale = Math.min((w.value - left - 4) / s.width, (h.value - 8) / s.height);
  return { x: left + (w.value - left - 4 - s.width * scale) / 2, y: (h.value - s.height * scale) / 2, scale, width: s.width, height: s.height };
});
/** Where the LEDs of a strip are in its box: between the names of the terminals. */
const ledArea = computed(() => ledRoom(w.value, h.value, props.drawn.rotate));
const holdAt = computed(() => (upright.value ? { x: w.value + 5, y: h.value / 2 + 4 } : { x: w.value / 2 - 14, y: h.value + 4 + lines.value.length * 11 }));

/** Height of what a lesson points at: with the hold mark under it. */
const spotHeight = computed(() => ((live.value.press || live.value.sound) && !upright.value ? holdAt.value.y + 21 : h.value + 10));

/** Pressed from here: by the mouse button or the key that is being held. */
const held = ref(false);
function press(on: boolean): void {
  if (held.value === on) return;
  held.value = on;
  live.value.press?.set(emu, on);
}
function onDown(e: PointerEvent): void {
  if (e.button !== 0) return;
  if (live.value.press) {
    // the pointer may leave the part while it is held: its release comes here all the same
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
    press(true);
  }
}
// a buzzer: silent until the user wants to hear it, and whenever the board stands (the past included)
const sound = new BuzzerSound();
const heard = ref(false);
const tone = (): void => (emu.board?.running === true && live.value.sound ? sound.play(live.value.sound.hz, live.value.sound.loud) : sound.play(0, 0));
function hear(): void {
  heard.value = !heard.value;
  if (!heard.value) return sound.stop();
  sound.start();
  tone();
}
// (every publication brings new components: the tone goes on only while they come)
watch([() => chips.components, () => emu.board?.running], () => heard.value && tone());
onBeforeUnmount(() => sound.stop());

function act(): void {
  if (isChip.value) chips.selected = id.value;
  else if (live.value.sound) hear();
  else if (opensPanel(live.value)) emit('open');
}
// a knob: a click is a detent, holding the arrow goes on turning
const HOLD_MS = 400;
const REPEAT_MS = 90;
let repeat: ReturnType<typeof setTimeout> | null = null;
function turn(detents: number, wait = HOLD_MS): void {
  live.value.turn?.set(emu, detents);
  repeat = setTimeout(() => turn(detents, REPEAT_MS), wait);
}
function release(): void {
  if (repeat !== null) clearTimeout(repeat);
  repeat = null;
}
function onTurn(e: PointerEvent, detents: number): void {
  if (e.button !== 0) return;
  (e.currentTarget as Element).setPointerCapture(e.pointerId);
  release();
  turn(detents);
}
onBeforeUnmount(release);

function onKey(e: KeyboardEvent): void {
  if (live.value.turn && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
    e.preventDefault();
    if (e.type === 'keydown') live.value.turn.set(emu, e.key === 'ArrowRight' ? 1 : -1);
    return;
  }
  if (e.key !== ' ' && e.key !== 'Enter') return;
  e.preventDefault();
  if (e.repeat) return;
  if (live.value.press) press(e.type === 'keydown');
  else if (e.type === 'keydown') act();
}
const hold = (): void => live.value.press?.set(emu, !live.value.press.on);
</script>

<template>
  <g :data-component="isChip ? undefined : id">
    <!-- what the lessons point at: the part itself, without the texts around it -->
    <rect v-if="!isChip" class="spot" x="-4" y="-6" :width="w + 8" :height="spotHeight" data-tour="component" :data-tour-id="id" />
    <rect v-if="live.press" class="spot" x="-4" y="-6" :width="w + 8" :height="spotHeight" data-tour="push-button" :data-tour-id="id" />
    <circle v-if="live.lit !== undefined" class="glow" :cx="w / 2" :cy="h / 2" r="15" :style="{ fill: drawn.color, opacity: 0.45 * live.lit }" data-testid="led" :data-duty="live.lit.toFixed(2)" />
    <g
      :class="{ operable, selected, heard }"
      v-bind="operable ? { role: 'button', tabindex: 0, 'aria-label': label, 'aria-pressed': live.press ? live.press.on : live.sound ? heard : isChip ? selected : undefined, 'aria-expanded': opensPanel(live) ? opened : undefined } : {}"
      :data-operate="operable ? id : undefined"
      @pointerdown="operable && ($event.stopPropagation(), onDown($event))"
      @pointerup="press(false)"
      @pointercancel="press(false)"
      @lostpointercapture="press(false)"
      @blur="press(false)"
      @click="act"
      @keydown="operable && onKey($event)"
      @keyup="operable && onKey($event)"
    >
      <title v-if="operable">{{ label }}</title>
      <rect class="ring" x="-4" y="-4" :width="w + 8" :height="h + 8" rx="6" />
      <PartSymbol :shape="drawn.item.shape" :rotate="drawn.rotate" :name="drawn.name" :lines="lines" :color="drawn.color" :marks="drawn.marks" :lit="live.lit" :pressed="live.press?.on ?? false" :segments="live.segments" :sounding="(live.sound?.hz ?? 0) > 0" :angle="live.turn?.angle" />
      <g v-if="screen" class="screen" :transform="`translate(${screen.x} ${screen.y}) scale(${screen.scale})`">
        <rect :width="screen.width" :height="screen.height" />
        <path :d="picture" data-testid="live-screen" />
      </g>
      <LedMatrix v-if="live.leds" v-bind="live.leds" :width="ledArea.width" :height="ledArea.height" :transform="`translate(${ledArea.x} ${ledArea.y})`" />
      <rect v-if="operable" class="hit" x="-3" :y="drawn.item.shape.kind === 'button' && !upright ? -6 : -3" :width="w + 6" :height="h + (drawn.item.shape.kind === 'button' && !upright ? 9 : 6)" />
    </g>
    <g v-if="live.sound" class="hold hear" :class="{ on: heard }" :transform="`translate(${holdAt.x} ${holdAt.y})`" role="checkbox" tabindex="0" :aria-checked="heard" :aria-label="T.soundTitle(id)" :data-hear="id" @pointerdown.stop @click="hear" @keydown.space.prevent="hear" @keydown.enter.prevent="hear">
      <title>{{ T.soundTitle(id) }}</title>
      <rect class="mark" width="28" height="11" rx="3" /><text x="14" y="8" text-anchor="middle">{{ T.sound }}</text>
    </g>
    <template v-if="live.turn">
      <g v-for="right in [false, true]" :key="String(right)" class="hold turn" :transform="`translate(${holdAt.x + (right ? 32 : -22)} ${holdAt.y})`" role="button" tabindex="0" :aria-label="T.turnTitle(id, right)" :data-turn="right ? 'right' : 'left'" @pointerdown.stop="onTurn($event, right ? 1 : -1)" @pointerup="release" @pointercancel="release" @lostpointercapture="release" @keydown.space.prevent="live.turn.set(emu, right ? 1 : -1)" @keydown.enter.prevent="live.turn.set(emu, right ? 1 : -1)">
        <title>{{ T.turnTitle(id, right) }}</title>
        <rect class="mark" width="18" height="11" rx="3" /><path :d="right ? 'M6.5 2.5L12 5.5L6.5 8.5z' : 'M11.5 2.5L6 5.5L11.5 8.5z'" />
      </g>
    </template>
    <g v-if="live.press" class="hold" :class="{ on: live.press.on && !held }" :transform="`translate(${holdAt.x} ${holdAt.y})`" role="checkbox" tabindex="0" :aria-checked="live.press.on" :aria-label="T.holdTitle(id)" :data-hold="id" @pointerdown.stop @click="hold" @keydown.space.prevent="hold" @keydown.enter.prevent="hold">
      <title>{{ T.holdTitle(id) }}</title>
      <rect class="mark" width="28" height="11" rx="3" /><text x="14" y="8" text-anchor="middle">{{ T.hold }}</text>
    </g>
  </g>
</template>

<style scoped>
.glow, .spot { pointer-events: none; }
.spot { fill: none; }
.operable { cursor: pointer; outline: none; }
.ring { fill: none; stroke: none; stroke-width: 1.5; }
.operable:not(.selected):hover > .ring { stroke: var(--border); }
.selected > .ring { stroke: var(--accent); stroke-width: 2; }
.operable:focus-visible > .ring { stroke: var(--accent); stroke-dasharray: 4 2; }
.operable[aria-pressed='true']:not(.selected) > .ring { stroke: var(--bad); }
.operable.heard[aria-pressed='true'] > .ring { stroke: var(--accent); }
.hear.on .mark { fill: var(--accent); stroke: var(--accent); }
.hit { fill: transparent; }
.screen rect { fill: #080a0e; }
.screen path { fill: #8cd2ff; }
.hold { cursor: pointer; outline: none; }
.mark { fill: var(--card); stroke: var(--muted); }
.hold text { font-family: var(--mono); font-size: 8px; fill: var(--muted); user-select: none; }
.turn path { fill: var(--muted); }
.turn:active .mark { fill: var(--accent); }
.turn:active path { fill: #fff; }
.hold:hover .mark, .hold:focus-visible .mark { stroke: var(--accent); }
.hold.on:not(.hear) .mark { fill: var(--bad); stroke: var(--bad); }
.hold.on text { fill: #fff; }
</style>
