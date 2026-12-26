<script setup lang="ts">
// The area of the board editor (faze/F12-editor-desky.md, M29), drawn in SVG by the application itself (why not Vue Flow: docs/UI.md). It turns the
// pointer into edits of the store; what is under the pointer is found from the geometry (`src/editor/hit.ts`).
import { computed, nextTick, onMounted, onUnmounted, ref, shallowRef, watch } from 'vue';
import { DEFAULT_PART } from '@ch32v003/core';
import { useEditorStore } from '../../stores/editor';
import type { NewPart } from '../../stores/editor';
import { isAutoName, joinsOf, netAt, viewOf } from '../../../../editor/document';
import type { PlacedItem } from '../../../../editor/document';
import { joinedWith } from '../../../../editor/edits';
import { NOTHING_SELECTED, insideArea, toggled } from '../../../../editor/groups';
import type { Selection } from '../../../../editor/groups';
import { extent, groupAt, hitAt } from '../../../../editor/hit';
import type { Hit } from '../../../../editor/hit';
import { OUTWARD, wirePath } from '../../../../editor/geometry';
import type { Point, Side, WireEnd } from '../../../../editor/geometry';
import { STEP, colorOf, isComponent, linePath, terminalMarks, valueLines } from '../../lib/editorView';
import PartSymbol from './PartSymbol.vue';

const emit = defineEmits<{ menu: [at: { x: number; y: number }] }>();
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
/** The area that is being drawn, and what it would select. */
const area = shallowRef<{ readonly from: Point; readonly to: Point; readonly add: boolean } | null>(null);
const chosen = computed((): Selection => {
  const a = area.value;
  if (a === null) return editor.selection;
  const s = insideArea(doc.value, a.from, a.to);
  return a.add ? { parts: [...new Set([...editor.selection.parts, ...s.parts])], wires: [...new Set([...editor.selection.wires, ...s.wires])] } : s;
});
const selectedParts = computed(() => new Set(chosen.value.parts));
const selectedWires = computed(() => new Set(chosen.value.wires));

/** Marks of the problems: at the pins they are about; the chosen one is ringed. */
const troubled = computed(() => {
  const out = new Map<string, { bad: boolean; text: string; on: boolean }>();
  for (const p of editor.problems) {
    for (const key of p.refs) {
      const old = out.get(key);
      out.set(key, { bad: old?.bad === true || p.severity === 'error', text: old === undefined ? p.message : `${old.text}\n${p.message}`, on: old?.on === true || editor.shownProblem === p.key });
    }
  }
  return [...out].flatMap(([key, t]) => {
    const p = placed.value.pins.get(key);
    // the mark stands beside the pin, outside of the part, so that it covers neither the wire nor the number of the pin
    return p === undefined ? [] : [{ key, ...t, x: p.x, y: p.y, side: p.shape.side }];
  });
});
const markAt = (m: { x: number; y: number; side: Side }): string => {
  const o = OUTWARD[m.side];
  return `translate(${(m.x + o.x * 1.1 + (o.x === 0 ? -1.1 : 0)) * STEP} ${(m.y + o.y * 1.1 + (o.y === 0 ? 1 : 0)) * STEP})`;
};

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
  | { readonly kind: 'part'; readonly id: string; readonly x: number; readonly y: number; readonly from: Point; moved: boolean }
  | { readonly kind: 'area'; readonly x: number; readonly y: number; readonly from: Point; readonly add: boolean }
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
    const add = e.shiftKey || e.ctrlKey || e.metaKey;
    if (editor.draft !== null) press = { kind: 'wire', x: e.clientX, y: e.clientY, first: false };
    else if (h?.kind === 'pin') {
      editor.startWire({ pin: h.key });
      press = { kind: 'wire', x: e.clientX, y: e.clientY, first: true };
    } else if (h?.kind === 'part') {
      // a part of the selection keeps it, for the whole group may be dragged; a click without a move selects the part alone (`onUp`)
      if (add) editor.selection = toggled(editor.selection, { parts: [h.id], wires: [] });
      else if (!editor.selection.parts.includes(h.id)) editor.selectPart(h.id);
      if (editor.selection.parts.includes(h.id)) press = { kind: 'part', id: h.id, x: e.clientX, y: e.clientY, from: p, moved: false };
    } else if (h?.kind === 'wire') {
      const wire = { parts: [], wires: [h.index] };
      editor.selection = add ? toggled(editor.selection, wire) : wire;
    } else press = { kind: 'area', x: e.clientX, y: e.clientY, from: p, add };
  }
  if (press !== null) svg.value!.setPointerCapture(e.pointerId);
}

function onMove(e: PointerEvent): void {
  const p = toBoard(e);
  cursor.value = onGrid(p);
  if (press?.kind === 'pan') view.value = { ...press.view, x: press.view.x + e.clientX - press.x, y: press.view.y + e.clientY - press.y };
  else if (press?.kind === 'part') {
    if (!press.moved && Math.hypot(e.clientX - press.x, e.clientY - press.y) < SLACK) return;
    if (press.moved && editor.preview === null) return void (press = null); // Esc has cancelled the move
    press.moved = true;
    editor.drag(onGrid({ x: p.x - press.from.x, y: p.y - press.from.y }));
  } else if (press?.kind === 'area') {
    if (area.value !== null || Math.hypot(e.clientX - press.x, e.clientY - press.y) >= SLACK) area.value = { from: press.from, to: p, add: press.add };
  } else hover.value = hitUnder(p);
}

function onUp(e: PointerEvent): void {
  const was = press;
  press = null;
  panning.value = false;
  if (was?.kind === 'part') {
    const p = toBoard(e);
    if (!was.moved) {
      if (!(e.shiftKey || e.ctrlKey || e.metaKey)) editor.selectPart(was.id);
    } else if (editor.preview !== null) editor.drop(onGrid({ x: p.x - was.from.x, y: p.y - was.from.y })); // (Esc has cancelled the move)
  }
  if (was?.kind === 'area') {
    if (area.value !== null) editor.selection = chosen.value;
    else if (!was.add) editor.selection = NOTHING_SELECTED;
    area.value = null;
  }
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
  area.value = null;
  editor.cancelDrag();
}

/** The menu of the right button is about what is under the pointer, or about the selection when that belongs to it. */
function onMenu(e: MouseEvent): void {
  if (editor.draft !== null) return editor.cancelWire();
  const h = hitUnder(toBoard(e));
  if (h?.kind === 'part' && !editor.selection.parts.includes(h.id)) editor.selectPart(h.id);
  if (h?.kind === 'wire' && !editor.selection.wires.includes(h.index)) editor.selection = { parts: [], wires: [h.index] };
  emit('menu', { x: e.clientX, y: e.clientY });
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

/** Bring pins into view: nothing moves when they are seen already. */
function show(refs: readonly string[]): void {
  const el = svg.value;
  const list = refs.map((r) => placed.value.pins.get(r)).filter((p) => p !== undefined);
  if (el === null || list.length === 0) return;
  const { x, y, zoom } = view.value;
  const edge = 40;
  const seen = list.every((p) => {
    const [px, py] = [p.x * STEP * zoom + x, p.y * STEP * zoom + y];
    return px > edge && py > edge && px < el.clientWidth - edge && py < el.clientHeight - edge;
  });
  if (seen) return;
  const c = { x: list.reduce((s, p) => s + p.x, 0) / list.length, y: list.reduce((s, p) => s + p.y, 0) / list.length };
  view.value = { zoom, x: el.clientWidth / 2 - c.x * STEP * zoom, y: el.clientHeight / 2 - c.y * STEP * zoom };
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
/** Where the dragged parts were. */
const ghosts = computed(() => (editor.preview === null ? [] : editor.selection.parts.flatMap((id) => viewOf(editor.doc).items.get(id)?.box ?? [])));
/** Where the pointer is over the board, or null: it is somewhere else. */
const inside = ref(false);
const pointer = (): Point | null => (inside.value ? cursor.value : null);

defineExpose({ fit, zoomBy, center, pointer, show });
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
    @pointerenter="inside = true"
    @pointerleave="hover = null; inside = false"
    @wheel.prevent="onWheel"
    @dragover.prevent
    @drop.prevent="onDrop"
    @contextmenu.prevent="onMenu"
  >
    <defs>
      <pattern id="editor-grid" :width="2 * STEP" :height="2 * STEP" patternUnits="userSpaceOnUse" :patternTransform="`translate(${view.x} ${view.y}) scale(${view.zoom})`">
        <circle cx="0" cy="0" r="0.8" class="grid" /><circle :cx="2 * STEP" cy="0" r="0.8" class="grid" /><circle cx="0" :cy="2 * STEP" r="0.8" class="grid" /><circle :cx="2 * STEP" :cy="2 * STEP" r="0.8" class="grid" />
      </pattern>
    </defs>
    <rect v-if="view.zoom > 0.45" width="100%" height="100%" fill="url(#editor-grid)" />
    <g :transform="`translate(${view.x} ${view.y}) scale(${view.zoom})`">
      <rect v-for="(g, k) in ghosts" :key="k" class="ghost" :x="g.x * STEP" :y="g.y * STEP" :width="g.w * STEP" :height="g.h * STEP" />
      <g v-for="d in parts" :key="d.item.id" class="part" :data-part="d.item.id" :transform="`translate(${d.item.box.x * STEP} ${d.item.box.y * STEP})`">
        <rect v-if="selectedParts.has(d.item.id)" class="selected" x="-4" y="-4" :width="d.item.box.w * STEP + 8" :height="d.item.box.h * STEP + 8" rx="5" />
        <PartSymbol :shape="d.item.shape" :rotate="d.rotate" :name="d.item.shape.kind === 'gnd' || d.item.shape.kind === 'vdd' ? '' : d.item.id" :lines="d.lines" :color="d.color" :marks="d.marks" />
      </g>
      <path v-for="(p, k) in placed.paths" :key="k" class="wire" :class="{ hot: hot.wires.has(k), sel: selectedWires.has(k) }" :data-wire="k" :d="linePath(p)" />
      <circle v-for="(j, name) in doc.junctions" :key="name" class="junction" :cx="j.x * STEP" :cy="j.y * STEP" r="3" />
      <template v-for="d in parts" :key="d.item.id">
        <circle v-for="p in d.item.pins" :key="p.shape.number ?? p.key" class="pin" :class="pinClass(p.key)" :cx="p.x * STEP" :cy="p.y * STEP" r="2.6" :data-pin="p.key" :data-tour="p.shape.twin ? undefined : 'editor-pin'" :data-tour-id="p.key" />
      </template>
      <g v-for="m in troubled" :key="m.key" class="trouble" :class="{ bad: m.bad }" :data-trouble="m.key">
        <circle v-if="m.on" class="ring" :cx="m.x * STEP" :cy="m.y * STEP" r="7" />
        <g :transform="markAt(m)"><title>{{ m.text }}</title><path d="M0 -4.5L5 4H-5Z" /><text y="3" text-anchor="middle">!</text></g>
      </g>
      <text v-for="n in netLabels" :key="n.id" class="net" :class="{ alone: n.alone }" :x="n.x * STEP" :y="n.y * STEP" :text-anchor="n.anchor">{{ n.id }}</text>
      <path v-if="draftPath" class="wire draft" :d="draftPath" data-testid="editor-draft" />
      <rect v-if="area" class="area" :x="Math.min(area.from.x, area.to.x) * STEP" :y="Math.min(area.from.y, area.to.y) * STEP" :width="Math.abs(area.from.x - area.to.x) * STEP" :height="Math.abs(area.from.y - area.to.y) * STEP" data-testid="editor-area" />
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
.trouble path { fill: var(--warn); }
.trouble.bad path { fill: var(--bad); }
.trouble text { fill: var(--card); font: bold 7px var(--mono); pointer-events: none; }
.ring { fill: none; stroke: var(--warn); stroke-width: 2; }
.bad .ring { stroke: var(--bad); }
.area { fill: var(--accent); fill-opacity: 0.12; stroke: var(--accent); vector-effect: non-scaling-stroke; }
.net { font-family: var(--mono); font-size: 9px; fill: var(--ok); user-select: none; pointer-events: none; }
.net.alone { fill: var(--muted); }
</style>
