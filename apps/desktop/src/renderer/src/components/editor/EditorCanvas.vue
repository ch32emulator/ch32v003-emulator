<script setup lang="ts">
// The area of the board editor (faze/F12-editor-desky.md, M29), drawn in SVG by the application itself (why not Vue Flow: docs/UI.md). It turns the
// pointer into edits of the store; what is under the pointer is found from the geometry (`src/editor/hit.ts`).
import { computed, nextTick, onMounted, onUnmounted, ref, shallowRef, watch } from 'vue';
import { DEFAULT_PART } from '@ch32v003/core';
import { useEditorStore } from '../../stores/editor';
import type { NewPart } from '../../stores/editor';
import { isAutoName, joinsOf, netAt, placeItem, viewOf } from '../../../../editor/document';
import type { PlacedItem } from '../../../../editor/document';
import { joinedWith } from '../../../../editor/edits';
import { extent, groupAt, hitAt } from '../../../../editor/hit';
import type { Hit } from '../../../../editor/hit';
import { OUTWARD, wirePath } from '../../../../editor/geometry';
import type { Point, WireEnd } from '../../../../editor/geometry';
import { STEP, colorOf, isComponent, linePath, terminalMarks, valueLines } from '../../lib/editorView';
import PartSymbol from './PartSymbol.vue';

const editor = useEditorStore();
const svg = ref<SVGSVGElement | null>(null);
/** The view: a point of the board (steps) `p` is drawn at `p * STEP * zoom + (x, y)`. */
const view = shallowRef({ x: 40, y: 40, zoom: 1 });
const MIN_ZOOM = 0.2;
const MAX_ZOOM = 5;
/** Movement in pixels after which a press is a drag and not a click. */
const SLACK = 4;

const doc = computed(() => editor.shown);
const placed = computed(() => viewOf(doc.value));
const hover = shallowRef<Hit | null>(null);
const cursor = shallowRef<Point>({ x: 0, y: 0 });
const space = ref(false);

const toBoard = (e: { clientX: number; clientY: number }): Point => {
  const r = svg.value!.getBoundingClientRect();
  return { x: (e.clientX - r.left - view.value.x) / (STEP * view.value.zoom), y: (e.clientY - r.top - view.value.y) / (STEP * view.value.zoom) };
};
const onGrid = (p: Point): Point => ({ x: Math.round(p.x), y: Math.round(p.y) });
const hitUnder = (p: Point): Hit | null => hitAt(doc.value, p, Math.max(0.9, 7 / (STEP * view.value.zoom)), editor.draft !== null);

// ------------------------------------------------------------ what is drawn

interface Drawn {
  readonly item: PlacedItem;
  readonly rotate: 0 | 90 | 180 | 270;
  readonly lines: readonly string[];
  readonly color: string | undefined;
  readonly marks: Record<string, string>;
}
const parts = computed(() =>
  [...doc.value.chips, ...doc.value.components].flatMap((o): Drawn[] => {
    const item = placed.value.items.get(o.id);
    if (item === undefined) return [];
    const rotate = doc.value.items[o.id]!.rotate ?? 0;
    if (isComponent(o)) return [{ item, rotate, lines: valueLines(o), color: colorOf(o), marks: terminalMarks(o) }];
    const program = editor.imageOf(o.id)?.name;
    return [{ item, rotate, lines: [o.part ?? DEFAULT_PART, ...(program !== undefined ? [program] : [])], color: undefined, marks: {} }];
  }),
);
const hot = computed(() => groupAt(doc.value, editor.draft !== null && 'pin' in editor.draft.from ? { kind: 'pin', key: editor.draft.from.pin } : hover.value));
/** While a wire is drawn: the pins it cannot end at, because they are joined with its beginning. */
const taken = computed(() => (editor.draft === null ? null : joinedWith(doc.value, editor.draft.from)));
const selectedPart = computed(() => (editor.selection?.kind === 'part' ? editor.selection.id : null));
const selectedWire = computed(() => (editor.selection?.kind === 'wire' ? editor.selection.index : null));

/** Names of nets the user gave: at the longest part of a wire, or at the pin of a net without wires. */
const netLabels = computed(() =>
  doc.value.nets.flatMap((n) => {
    if (isAutoName(n.id)) return [];
    const { wires, pin } = joinsOf(doc.value, n);
    if (wires.length === 0) {
      const p = pin === null ? undefined : placed.value.pins.get(pin);
      if (p === undefined) return [];
      const o = OUTWARD[p.shape.side];
      return [{ id: n.id, x: p.x + o.x * 2.4 + (o.x === 0 ? 0.6 : 0), y: p.y + o.y * 2.4, anchor: o.x < 0 ? 'end' : 'start', alone: true }];
    }
    let best = { x: 0, y: 0, length: -1, flat: true };
    for (const k of wires) {
      const path = placed.value.paths[k]!;
      for (let i = 1; i < path.length; i++) {
        const [a, b] = [path[i - 1]!, path[i]!];
        const flat = a.y === b.y;
        const length = Math.hypot(a.x - b.x, a.y - b.y) * (flat ? 2 : 1); // a name fits better on a horizontal line
        if (length > best.length) best = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, length, flat };
      }
    }
    return [{ id: n.id, x: best.x + (best.flat ? 0 : 0.5), y: best.y - (best.flat ? 0.4 : 0), anchor: best.flat ? 'middle' : 'start', alone: false }];
  }),
);

/** The wire that is being drawn, up to the pointer or to what it would be joined to. */
const draftPath = computed(() => {
  const d = editor.draft;
  if (d === null) return null;
  const pinEnd = (key: string): WireEnd | null => {
    const p = placed.value.pins.get(key);
    return p === undefined ? null : { x: p.x, y: p.y, side: p.shape.side, box: placed.value.items.get(p.owner)!.box };
  };
  const from = 'pin' in d.from ? pinEnd(d.from.pin) : d.from.at;
  if (from === null) return null;
  const h = hover.value;
  const to = h?.kind === 'pin' && taken.value?.has(h.key) !== true ? (pinEnd(h.key) ?? cursor.value) : h?.kind === 'wire' ? h.at : cursor.value;
  const lines = placed.value.paths.filter((p, k) => p.length > 0 && !hot.value.wires.has(k));
  return linePath(wirePath(from, d.bends, to, { boxes: [...placed.value.items.values()].map((i) => i.box), lines }));
});

// ------------------------------------------------------------ pointer

type Press =
  | { readonly kind: 'pan'; readonly x: number; readonly y: number; readonly view: { x: number; y: number; zoom: number } }
  | { readonly kind: 'part'; readonly id: string; readonly x: number; readonly y: number; readonly grab: Point; moved: boolean }
  | { readonly kind: 'wire'; readonly x: number; readonly y: number; readonly first: boolean };
let press: Press | null = null;
const panning = ref(false);

function onDown(e: PointerEvent): void {
  if (press !== null) return;
  svg.value!.focus({ preventScroll: true });
  if (e.button === 1 || (e.button === 0 && space.value)) {
    e.preventDefault();
    press = { kind: 'pan', x: e.clientX, y: e.clientY, view: view.value };
    panning.value = true;
  } else if (e.button === 0) {
    const p = toBoard(e);
    const h = hitUnder(p);
    if (editor.draft !== null) press = { kind: 'wire', x: e.clientX, y: e.clientY, first: false };
    else if (h?.kind === 'pin') {
      editor.startWire({ pin: h.key });
      press = { kind: 'wire', x: e.clientX, y: e.clientY, first: true };
    } else if (h?.kind === 'part') {
      editor.selection = { kind: 'part', id: h.id };
      const { box } = placed.value.items.get(h.id)!;
      press = { kind: 'part', id: h.id, x: e.clientX, y: e.clientY, grab: { x: p.x - box.x, y: p.y - box.y }, moved: false };
    } else editor.selection = h === null ? null : { kind: 'wire', index: h.index };
  }
  if (press !== null) svg.value!.setPointerCapture(e.pointerId);
}

function onMove(e: PointerEvent): void {
  const p = toBoard(e);
  cursor.value = onGrid(p);
  if (press?.kind === 'pan') view.value = { ...press.view, x: press.view.x + e.clientX - press.x, y: press.view.y + e.clientY - press.y };
  else if (press?.kind === 'part') {
    if (!press.moved && Math.hypot(e.clientX - press.x, e.clientY - press.y) < SLACK) return;
    press.moved = true;
    editor.drag(press.id, onGrid({ x: p.x - press.grab.x, y: p.y - press.grab.y }));
  } else hover.value = hitUnder(p);
}

function onUp(e: PointerEvent): void {
  const was = press;
  press = null;
  panning.value = false;
  if (was?.kind === 'part' && was.moved) editor.drop(was.id);
  if (was?.kind !== 'wire') return;
  // the press that started the wire ends it only when it was a drag; every other click ends the wire or bends it
  if (was.first && Math.hypot(e.clientX - was.x, e.clientY - was.y) < SLACK) return;
  const p = toBoard(e);
  const h = hitUnder(p);
  if (h?.kind === 'pin') editor.endWire({ pin: h.key });
  else if (h?.kind === 'wire') editor.endWire({ wire: h.index, at: h.at });
  else editor.bend(onGrid(p));
  hover.value = hitUnder(p);
}

function onCancel(): void {
  press = null;
  panning.value = false;
  editor.cancelDrag();
}

function onWheel(e: WheelEvent): void {
  const r = svg.value!.getBoundingClientRect();
  zoomBy(Math.exp(-e.deltaY * (e.deltaMode === 1 ? 0.04 : 0.0015)), { x: e.clientX - r.left, y: e.clientY - r.top });
}

/** Zoom about a point of the window (its middle when none is given). */
function zoomBy(factor: number, at?: Point): void {
  const { x, y, zoom } = view.value;
  const c = at ?? { x: svg.value!.clientWidth / 2, y: svg.value!.clientHeight / 2 };
  const next = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom * factor));
  view.value = { zoom: next, x: c.x - ((c.x - x) * next) / zoom, y: c.y - ((c.y - y) * next) / zoom };
}

function fit(): void {
  const el = svg.value;
  const b = extent(doc.value);
  if (el === null || b === null || el.clientWidth === 0) return;
  const pad = 6; // room for the names and numbers around the parts
  const zoom = Math.min(2, Math.max(MIN_ZOOM, Math.min(el.clientWidth / ((b.w + 2 * pad) * STEP), el.clientHeight / ((b.h + 2 * pad) * STEP))));
  view.value = { zoom, x: el.clientWidth / 2 - (b.x + b.w / 2) * STEP * zoom, y: el.clientHeight / 2 - (b.y + b.h / 2) * STEP * zoom };
}

/** The point of the board in the middle of what is seen. */
const center = (): Point => {
  const r = svg.value!.getBoundingClientRect();
  return toBoard({ clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 });
};

function onDrop(e: DragEvent): void {
  const data = e.dataTransfer?.getData('text/plain') ?? '';
  let what: unknown;
  try {
    what = JSON.parse(data);
  } catch {
    return; // something else was dropped here
  }
  if (typeof what === 'object' && what !== null && ('part' in what || 'type' in what)) editor.add(what as NewPart, toBoard(e), true);
}

const onSpace = (e: KeyboardEvent): void => {
  if (e.code !== 'Space') return;
  if (e.type === 'keydown' && document.activeElement !== svg.value) return;
  space.value = e.type === 'keydown';
  if (space.value) e.preventDefault();
};

onMounted(() => {
  window.addEventListener('keydown', onSpace);
  window.addEventListener('keyup', onSpace);
});
onUnmounted(() => {
  window.removeEventListener('keydown', onSpace);
  window.removeEventListener('keyup', onSpace);
});
watch(() => editor.opened, () => void nextTick(fit), { immediate: true });

/** A pin for the tests and the highlight of the lessons: `chip0.PD6`. */
const pinClass = (key: string): Record<string, boolean> => ({ hot: hot.value.keys.has(key), target: taken.value !== null && !taken.value.has(key), wired: netAt(doc.value, key) !== undefined });
const ghost = computed(() => (editor.preview !== null && selectedPart.value !== null && editor.doc.items[selectedPart.value] !== undefined ? placeItem([...editor.doc.chips, ...editor.doc.components].find((o) => o.id === selectedPart.value)!, editor.doc.items[selectedPart.value]!).box : null));

defineExpose({ fit, zoomBy, center });
</script>

<template>
  <svg
    ref="svg"
    class="canvas"
    :class="{ wiring: editor.draft !== null, space, panning, 'over-pin': hover?.kind === 'pin', 'over-part': hover?.kind === 'part' }"
    tabindex="0"
    data-tour="editor-canvas"
    data-testid="editor-canvas"
    @pointerdown="onDown"
    @pointermove="onMove"
    @pointerup="onUp"
    @pointercancel="onCancel"
    @pointerleave="hover = null"
    @wheel.prevent="onWheel"
    @dragover.prevent
    @drop.prevent="onDrop"
    @contextmenu.prevent
  >
    <defs>
      <pattern id="editor-grid" :width="2 * STEP" :height="2 * STEP" patternUnits="userSpaceOnUse" :patternTransform="`translate(${view.x} ${view.y}) scale(${view.zoom})`">
        <circle cx="0" cy="0" r="0.8" class="grid" /><circle :cx="2 * STEP" cy="0" r="0.8" class="grid" /><circle cx="0" :cy="2 * STEP" r="0.8" class="grid" /><circle :cx="2 * STEP" :cy="2 * STEP" r="0.8" class="grid" />
      </pattern>
    </defs>
    <rect v-if="view.zoom > 0.45" width="100%" height="100%" fill="url(#editor-grid)" />
    <g :transform="`translate(${view.x} ${view.y}) scale(${view.zoom})`">
      <rect v-if="ghost" class="ghost" :x="ghost.x * STEP" :y="ghost.y * STEP" :width="ghost.w * STEP" :height="ghost.h * STEP" />
      <g v-for="d in parts" :key="d.item.id" class="part" :data-part="d.item.id" :transform="`translate(${d.item.box.x * STEP} ${d.item.box.y * STEP})`">
        <rect v-if="selectedPart === d.item.id" class="selected" x="-4" y="-4" :width="d.item.box.w * STEP + 8" :height="d.item.box.h * STEP + 8" rx="5" />
        <PartSymbol :shape="d.item.shape" :rotate="d.rotate" :name="d.item.shape.kind === 'gnd' || d.item.shape.kind === 'vdd' ? '' : d.item.id" :lines="d.lines" :color="d.color" :marks="d.marks" />
      </g>
      <path v-for="(p, k) in placed.paths" :key="k" class="wire" :class="{ hot: hot.wires.has(k), sel: selectedWire === k }" :data-wire="k" :d="linePath(p)" />
      <circle v-for="(j, name) in doc.junctions" :key="name" class="junction" :cx="j.x * STEP" :cy="j.y * STEP" r="3" />
      <template v-for="d in parts" :key="d.item.id">
        <circle v-for="p in d.item.pins" :key="p.shape.number ?? p.key" class="pin" :class="pinClass(p.key)" :cx="p.x * STEP" :cy="p.y * STEP" r="2.6" :data-pin="p.key" :data-tour="p.shape.twin ? undefined : 'editor-pin'" :data-tour-id="p.key" />
      </template>
      <text v-for="n in netLabels" :key="n.id" class="net" :class="{ alone: n.alone }" :x="n.x * STEP" :y="n.y * STEP" :text-anchor="n.anchor">{{ n.id }}</text>
      <path v-if="draftPath" class="wire draft" :d="draftPath" data-testid="editor-draft" />
    </g>
  </svg>
</template>

<style scoped>
.canvas { display: block; width: 100%; height: 100%; min-width: 0; background: var(--card); outline: none; touch-action: none; cursor: default; }
.canvas.over-part { cursor: move; }
.canvas.over-pin, .canvas.wiring { cursor: crosshair; }
.canvas.space { cursor: grab; }
.canvas.panning { cursor: grabbing; }
.grid { fill: var(--border); }
.wire { fill: none; stroke: var(--ok); stroke-width: 1.6; stroke-linejoin: round; }
.wire.hot { stroke: var(--accent); stroke-width: 2.6; }
.wire.sel { stroke: var(--warn); stroke-width: 3; }
.wire.draft { stroke: var(--accent); stroke-dasharray: 5 3; pointer-events: none; }
.junction { fill: var(--ok); }
.pin { fill: var(--card); stroke: var(--fg); stroke-width: 1.2; }
.pin.wired { fill: var(--ok); stroke: var(--ok); }
.pin.target { stroke: var(--accent); stroke-width: 2; }
.pin.hot { fill: var(--accent); stroke: var(--accent); }
.selected { fill: none; stroke: var(--warn); stroke-width: 1.5; stroke-dasharray: 4 3; }
.ghost { fill: none; stroke: var(--muted); stroke-dasharray: 3 3; opacity: 0.5; }
.net { font-family: var(--mono); font-size: 9px; fill: var(--ok); user-select: none; pointer-events: none; }
.net.alone { fill: var(--muted); }
</style>
