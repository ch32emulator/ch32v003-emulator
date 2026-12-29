<script setup lang="ts">
// The drawing of an example board (`docs/boards/<board>.json`) as the board editor shows it when the example is opened there: the same places, wires
// and symbols, made from the board file when the site is built. It cannot be clicked.
import { computed } from 'vue';
import { openBoard } from '@desktop/editor/layout';
import { extent } from '@desktop/editor/hit';
import { boardFirmware } from '@desktop/lessons/format';
import { allExamples } from '@desktop/lessons/registry';
import BoardDrawing from '@desktop/renderer/src/components/BoardDrawing.vue';
import { STEP } from '@desktop/renderer/src/lib/editorView';

const props = defineProps<{ board: string; label: string }>();
const picture = computed(() => {
  const example = allExamples().find((e) => e.id === props.board);
  if (example === undefined) throw new Error(`no example board "${props.board}"`);
  const programs = Object.fromEntries(boardFirmware(example.board).map((f) => [f.chipId, f.name]));
  const { doc } = openBoard(example.board, programs);
  const wired = new Set(doc.nets.flatMap((n) => n.pins));
  const box = extent(doc)!;
  // room for the names and values around the parts
  const [left, top, right, bottom] = [box.x - 6, box.y - 4, box.x + box.w + 6, box.y + box.h + 5];
  return { doc, programs, pinClass: (key: string) => ({ wired: wired.has(key) }), frame: `${left * STEP} ${top * STEP} ${(right - left) * STEP} ${(bottom - top) * STEP}`, width: (right - left) * STEP * 1.25 };
});
</script>

<template>
  <svg class="board-picture" :viewBox="picture.frame" :style="{ width: `${picture.width}px` }" role="img" :aria-label="label">
    <BoardDrawing :doc="picture.doc" :programs="picture.programs" :pin-class="picture.pinClass" />
  </svg>
</template>

<style scoped>
.board-picture { --bg: var(--vp-c-bg-alt); --fg: var(--vp-c-text-1); --muted: var(--vp-c-text-2); --card: var(--vp-c-bg); --mono: var(--vp-font-family-mono); --ok: var(--vp-c-green-1); display: block; max-width: 100%; height: auto; }
</style>
