<script setup lang="ts">
// The drawing of an example board (`docs/boards/<board>.json`) as the board editor shows it when the example is opened there: the same places, wires
// and symbols, made from the board file when the site is built. It cannot be clicked.
import { computed } from 'vue';
import { DEFAULT_PART } from '@ch32v003/core';
import { openBoard } from '@desktop/editor/layout';
import { viewOf } from '@desktop/editor/document';
import { extent } from '@desktop/editor/hit';
import { boardFirmware } from '@desktop/lessons/format';
import { allExamples } from '@desktop/lessons/registry';
import PartSymbol from '@desktop/renderer/src/components/editor/PartSymbol.vue';
import { STEP, colorOf, isComponent, linePath, terminalMarks, valueLines } from '@desktop/renderer/src/lib/editorView';

const props = defineProps<{ board: string; label: string }>();
const picture = computed(() => {
  const example = allExamples().find((e) => e.id === props.board);
  if (example === undefined) throw new Error(`no example board "${props.board}"`);
  const programs = Object.fromEntries(boardFirmware(example.board).map((f) => [f.chipId, f.name]));
  const { doc } = openBoard(example.board, programs);
  const { items, pins, paths } = viewOf(doc);
  const parts = [...doc.chips, ...doc.components].map((o) => {
    const item = items.get(o.id)!;
    const rotate = doc.items[o.id]!.rotate ?? 0;
    return isComponent(o)
      ? { item, rotate, lines: valueLines(o), color: colorOf(o), marks: terminalMarks(o) }
      : { item, rotate, lines: [o.part ?? DEFAULT_PART, ...(programs[o.id] !== undefined ? [programs[o.id]!] : [])], color: undefined, marks: {} };
  });
  const wired = new Set(doc.nets.flatMap((n) => n.pins));
  const box = extent(doc)!;
  // room for the names and values around the parts
  const [left, top, right, bottom] = [box.x - 6, box.y - 4, box.x + box.w + 6, box.y + box.h + 5];
  return { parts, paths, pins: [...pins.values()].map((p) => ({ ...p, wired: wired.has(p.key) })), junctions: Object.values(doc.junctions), frame: `${left * STEP} ${top * STEP} ${(right - left) * STEP} ${(bottom - top) * STEP}`, width: (right - left) * STEP * 1.25 };
});
</script>

<template>
  <svg class="board-picture" :viewBox="picture.frame" :style="{ width: `${picture.width}px` }" role="img" :aria-label="label">
    <g v-for="d in picture.parts" :key="d.item.id" :transform="`translate(${d.item.box.x * STEP} ${d.item.box.y * STEP})`">
      <PartSymbol :shape="d.item.shape" :rotate="d.rotate" :name="d.item.shape.kind === 'gnd' || d.item.shape.kind === 'vdd' ? '' : d.item.id" :lines="d.lines" :color="d.color" :marks="d.marks" />
    </g>
    <path v-for="(p, k) in picture.paths" :key="k" class="wire" :d="linePath(p)" />
    <circle v-for="(j, k) in picture.junctions" :key="k" class="junction" :cx="j.x * STEP" :cy="j.y * STEP" r="3" />
    <circle v-for="p in picture.pins" :key="p.key" class="pin" :class="{ wired: p.wired }" :cx="p.x * STEP" :cy="p.y * STEP" r="2.6" />
  </svg>
</template>

<style scoped>
.board-picture { --bg: var(--vp-c-bg-alt); --fg: var(--vp-c-text-1); --muted: var(--vp-c-text-2); --card: var(--vp-c-bg); --mono: var(--vp-font-family-mono); display: block; max-width: 100%; height: auto; }
.wire { fill: none; stroke: var(--vp-c-green-1); stroke-width: 1.6; stroke-linejoin: round; }
.junction { fill: var(--vp-c-green-1); }
.pin { fill: var(--vp-c-bg); stroke: var(--vp-c-text-1); stroke-width: 1.2; }
.pin.wired { fill: var(--vp-c-green-1); stroke: var(--vp-c-green-1); }
</style>
