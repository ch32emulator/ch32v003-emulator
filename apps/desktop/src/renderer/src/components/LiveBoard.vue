<script setup lang="ts">
// The drawing of the board that runs, in the Board panel (faze/F14-schema-a-web.md, M36): the drawing of the board editor with the state of the parts.
// It is operated here and drawn in the editor, so nothing can be moved. The wheel belongs to the page until the user clicks the drawing (R1, U1).
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { openBoard } from '../../../editor/layout';
import { extent } from '../../../editor/hit';
import { useChipsStore } from '../stores/chips';
import { useEmuStore } from '../stores/emu';
import { useGuideStore } from '../stores/guide';
import { useSettingsStore } from '../stores/settings';
import { findAnchor } from '../lib/anchors';
import { STEP } from '../lib/editorView';
import { largeLeds } from '../lib/ledMatrix';
import { livePart } from '../lib/liveParts';
import { wireLevels } from '../lib/netLevels';
import type { WireLevel } from '../lib/netLevels';
import { useZoomView } from '../lib/zoomView';
import { liveText as T } from '../lib/strings';
import BoardDrawing from './BoardDrawing.vue';
import DeviceValueInput from './DeviceValueInput.vue';
import LedMatrix from './LedMatrix.vue';
import LivePart from './LivePart.vue';
import OledDisplay from './OledDisplay.vue';

/** Room for the names, numbers and values around the parts (steps). */
const ROOM = { x: 6, top: 4, bottom: 5 };
/** Height at the start (pixels): as large as the board, but in a window of 1100 × 720 the buttons of the chip are still seen under it. */
const MIN_HEIGHT = 170;
const START_HEIGHT = 285;
const MAX_HEIGHT = 2000;

const chips = useChipsStore();
const emu = useEmuStore();
const guide = useGuideStore();
const settings = useSettingsStore();

/** The same document as the editor opens; the chips and components stay, what changes while the board runs is in `LivePart`. */
const doc = computed(() => (chips.spec === null || chips.spec.chips.length === 0 ? null : openBoard(chips.spec).doc));
const bounds = computed(() => (doc.value === null ? null : extent(doc.value)));
const height = computed(() => settings.boardHeight ?? Math.min(START_HEIGHT, Math.max(MIN_HEIGHT, ((bounds.value?.h ?? 0) + ROOM.top + ROOM.bottom) * STEP)));

const box = ref<HTMLElement | null>(null);
const svg = ref<SVGSVGElement | null>(null);
const { view, zoomBy, onWheel, fit: fitTo } = useZoomView(svg);
/** The user has moved the drawing: it stays so when the window changes its size. */
let moved = false;
function fit(): void {
  moved = false;
  fitTo(bounds.value, ROOM);
}
function zoom(factor: number): void {
  moved = true;
  zoomBy(factor);
}

// ------------------------------------------------------------ levels

const NO_LEVELS: ReadonlyMap<number, WireLevel> = new Map();
const standing = computed(() => emu.board !== null && !emu.board.running);
const levels = computed(() => (standing.value && doc.value !== null ? wireLevels(doc.value, chips.pins) : NO_LEVELS));
const wireClass = (k: number): Record<string, boolean> => {
  if (!standing.value) return {};
  const level = levels.value.get(k) ?? 'neutral';
  return { [level]: true };
};
/** The levels that are in the drawing, for the key under it. */
const shown = computed(() => (['high', 'low', 'floating', 'short'] as const).filter((l) => [...levels.value.values()].includes(l)));

// ------------------------------------------------------------ pointer

/** The drawing has been clicked: the wheel zooms, until the pointer leaves it or Esc. */
const active = ref(false);
const over = ref(false);
let pan: { readonly x: number; readonly y: number; readonly view: { x: number; y: number; zoom: number } } | null = null;
const panning = ref(false);

function onDown(e: PointerEvent): void {
  if (e.button > 1) return;
  if (e.button === 1) e.preventDefault();
  svg.value!.setPointerCapture(e.pointerId);
  pan = { x: e.clientX, y: e.clientY, view: view.value };
  panning.value = true;
}
function onMove(e: PointerEvent): void {
  if (pan === null) return;
  moved = true;
  view.value = { ...pan.view, x: pan.view.x + e.clientX - pan.x, y: pan.view.y + e.clientY - pan.y };
}
function onUp(): void {
  pan = null;
  panning.value = false;
}
function onLeave(e: PointerEvent): void {
  over.value = false;
  if (e.pointerType !== 'touch') active.value = false; // (a finger leaves with every touch)
}
function wheel(e: WheelEvent): void {
  if (!active.value) return;
  e.preventDefault();
  moved = true;
  onWheel(e);
}
/** A touch or a click elsewhere on the page. */
function outside(e: PointerEvent): void {
  if (active.value && !box.value!.contains(e.target as Node)) active.value = false;
}

// ------------------------------------------------------------ the small panel of a part

const openedId = ref<string | null>(null);
const panel = ref<HTMLElement | null>(null);
const opened = computed(() => {
  const c = openedId.value === null ? undefined : chips.components.find((x) => x.id === openedId.value);
  const item = openedId.value === null ? undefined : drawnBoxes.value.get(openedId.value);
  return c === undefined || item === undefined ? null : { id: c.id, live: livePart(c), box: item };
});
const drawnBoxes = computed(() => new Map(doc.value === null ? [] : [...boxesOf(doc.value)]));
/** Its place: under the part (above it when there is no room), inside the drawing. */
const place = ref({ left: 0, top: 0 });
function putPanel(): void {
  const [o, el, area] = [opened.value, panel.value, svg.value];
  if (o === null || el === null || area === null) return;
  const { x, y, zoom: z } = view.value;
  const at = { left: o.box.x * STEP * z + x, top: (o.box.y + o.box.h) * STEP * z + y + 8 };
  const above = o.box.y * STEP * z + y - el.offsetHeight - 8;
  if (at.top + el.offsetHeight > area.clientHeight && above >= 0) at.top = above;
  place.value = { left: Math.max(4, Math.min(at.left, area.clientWidth - el.offsetWidth - 4)), top: Math.max(4, Math.min(at.top, area.clientHeight - el.offsetHeight - 4)) };
}
function toggle(id: string): void {
  if (openedId.value === id) return close();
  openedId.value = id;
  void nextTick(() => {
    putPanel();
    const first = panel.value?.querySelector<HTMLElement>('input') ?? panel.value?.querySelector<HTMLElement>('button');
    first?.focus({ preventScroll: true });
  });
}
function close(): void {
  const id = openedId.value;
  openedId.value = null;
  if (id !== null) svg.value?.querySelector<SVGElement>(`[data-operate="${CSS.escape(id)}"]`)?.focus({ preventScroll: true });
}
watch([view, height], () => void nextTick(putPanel));
/** (On the document: a click on the drawing gives the keyboard to nothing in it.) */
function onEscape(e: KeyboardEvent): void {
  if (e.key !== 'Escape') return;
  if (openedId.value !== null) close();
  else active.value = false;
}

// ------------------------------------------------------------ size

let observer: ResizeObserver | null = null;
onMounted(() => {
  observer = new ResizeObserver(() => {
    if (!moved) fit();
    putPanel();
  });
  if (svg.value) observer.observe(svg.value); // the board was there before the panel (a page of the documentation)
  document.addEventListener('pointerdown', outside);
  document.addEventListener('keydown', onEscape);
});
onBeforeUnmount(() => {
  observer?.disconnect();
  document.removeEventListener('pointerdown', outside);
  document.removeEventListener('keydown', onEscape);
});
watch(svg, (el, old) => {
  if (old) observer?.unobserve(old);
  if (el) observer?.observe(el);
}, { flush: 'post' });
watch(doc, () => {
  openedId.value = null;
  void nextTick(fit);
});

let pull: { readonly y: number; readonly height: number } | null = null;
const pulled = ref<number | null>(null);
const inside = (v: number): number => Math.round(Math.min(MAX_HEIGHT, Math.max(MIN_HEIGHT, v)));
function onEdgeDown(e: PointerEvent): void {
  if (e.button !== 0) return;
  (e.currentTarget as Element).setPointerCapture(e.pointerId);
  pull = { y: e.clientY, height: height.value };
}
function onEdgeMove(e: PointerEvent): void {
  if (pull !== null) pulled.value = inside(pull.height + e.clientY - pull.y);
}
function onEdgeUp(): void {
  pull = null;
  if (pulled.value !== null) settings.setBoardHeight(pulled.value);
  pulled.value = null;
}
const onEdgeKey = (step: number): void => settings.setBoardHeight(inside(height.value + step));

// a lesson points at a part: the drawing shows it, although the user has moved it away
watch(
  () => guide.highlight,
  (a) => {
    if (a === null || !moved) return;
    void nextTick(() => {
      const el = findAnchor(a);
      if (el === null || svg.value === null || !svg.value.contains(el)) return;
      const [r, s] = [el.getBoundingClientRect(), svg.value.getBoundingClientRect()];
      if (r.left < s.left || r.right > s.right || r.top < s.top || r.bottom > s.bottom) fit();
    });
  },
);
</script>

<script lang="ts">
import { viewOf } from '../../../editor/document';
import type { EditorDoc } from '../../../editor/document';
import type { Box } from '../../../editor/geometry';

const boxesOf = (doc: EditorDoc): Array<[string, Box]> => [...viewOf(doc).items.values()].map((i) => [i.id, i.box]);
</script>

<template>
  <div class="live">
    <p v-if="doc === null" class="muted" data-testid="no-drawing">{{ chips.spec === null ? '' : T.none }}</p>
    <div v-else ref="box" class="area" :class="{ active, panning }" :style="{ height: `${pulled ?? height}px` }" @pointerdown.capture="active = true" @pointerenter="over = true" @pointerleave="onLeave">
      <svg ref="svg" class="drawing" data-tour="board-drawing" data-testid="live-board" @pointerdown="onDown" @pointermove="onMove" @pointerup="onUp" @pointercancel="onUp" @wheel="wheel">
        <g :transform="`translate(${view.x} ${view.y}) scale(${view.zoom})`">
          <BoardDrawing :doc="doc" names :wire-class="wireClass">
            <template #part="{ drawn }"><LivePart :drawn="drawn" :opened="openedId === drawn.item.id" @open="toggle(drawn.item.id)" /></template>
          </BoardDrawing>
        </g>
      </svg>
      <div class="tools">
        <span v-if="over && !active" class="muted small">{{ T.hint }}</span>
        <button type="button" class="secondary" :title="T.zoomIn" :aria-label="T.zoomIn" data-testid="live-zoom-in" @click="zoom(1.25)">+</button>
        <button type="button" class="secondary" :title="T.zoomOut" :aria-label="T.zoomOut" data-testid="live-zoom-out" @click="zoom(0.8)">−</button>
        <button type="button" class="secondary" :title="T.fitTitle" data-testid="live-fit" @click="fit">{{ T.fit }}</button>
      </div>
      <div v-if="shown.length > 0" class="key small" data-testid="live-levels">
        <span v-for="l in shown" :key="l"><i :class="l" />{{ T.levels[l] }}</span>
      </div>
      <section v-if="opened" ref="panel" class="card panel" role="dialog" :aria-label="opened.id" :style="{ left: `${place.left}px`, top: `${place.top}px` }" data-testid="part-panel">
        <div class="title"><strong>{{ opened.id }}</strong><button type="button" class="secondary close" :title="T.close" :aria-label="T.close" data-testid="part-close" @click="close">×</button></div>
        <div v-if="opened.live.slider" class="line">
          <input type="range" :min="opened.live.slider.min" :max="opened.live.slider.max" :step="opened.live.slider.step" :value="opened.live.slider.value" :aria-label="opened.id" data-testid="analog-slider" @input="opened.live.slider.set(emu, Number(($event.target as HTMLInputElement).value))" />
          <span class="mono small" data-testid="analog-volts">{{ opened.live.slider.text }}</span>
        </div>
        <DeviceValueInput v-for="v in opened.live.values ?? []" :key="v.name" :name="v.name" :value="v.value" @apply="(x: number) => v.set(emu, x)" />
        <OledDisplay v-if="opened.live.screen" v-bind="opened.live.screen" />
        <LedMatrix v-if="opened.live.leds" v-bind="{ ...opened.live.leds, ...largeLeds(opened.live.leds) }" large />
      </section>
    </div>
    <div v-if="doc !== null" class="edge" role="separator" aria-orientation="horizontal" tabindex="0" :title="T.edge" :aria-label="T.edge" :aria-valuenow="height" data-testid="live-edge" @pointerdown="onEdgeDown" @pointermove="onEdgeMove" @pointerup="onEdgeUp" @pointercancel="onEdgeUp" @dblclick="settings.setBoardHeight(null)" @keydown.up.prevent="onEdgeKey(-20)" @keydown.down.prevent="onEdgeKey(20)" />
  </div>
</template>

<style scoped>
.live { min-width: 0; }
.area { position: relative; border: 1px solid var(--border); border-radius: 6px; }
.area.active { border-color: var(--accent); box-shadow: 0 0 0 1px var(--accent); }
.drawing { display: block; width: 100%; height: 100%; border-radius: 5px; background: var(--card); cursor: grab; overflow: hidden; }
.panning .drawing { cursor: grabbing; }
.active .drawing { touch-action: none; }
.drawing :deep(.wire), .drawing :deep(.pin), .drawing :deep(.junction) { pointer-events: none; }
.tools { position: absolute; top: 4px; right: 4px; display: flex; gap: 4px; align-items: center; }
.tools button { padding: 0 8px; min-width: 24px; height: 22px; background: var(--card); }
.small { font-size: 11px; }
.key { position: absolute; left: 8px; bottom: 4px; display: flex; gap: 12px; color: var(--muted); pointer-events: none; }
.key i { display: inline-block; width: 18px; margin-right: 4px; vertical-align: middle; border-top: 2.4px solid var(--ok); }
.key i.low { border-color: var(--accent); }
.key i.floating { border-top: 2px dashed var(--muted); }
.key i.short { border-top: 3.4px dashed var(--bad); }
.panel { position: absolute; z-index: 5; padding: 6px 10px 8px; display: flex; flex-direction: column; gap: 4px; box-shadow: 0 4px 14px rgb(0 0 0 / 25%); }
.title { display: flex; justify-content: space-between; align-items: center; gap: 16px; }
.close { padding: 0 7px; height: 20px; line-height: 1; }
.line { display: flex; align-items: center; gap: 8px; }
.edge { height: 9px; margin: 1px 0 -4px; cursor: ns-resize; touch-action: none; border-radius: 4px; background: linear-gradient(var(--border), var(--border)) center / 48px 3px no-repeat; }
.edge:hover, .edge:focus-visible { background-image: linear-gradient(var(--accent), var(--accent)); outline: none; }
</style>
