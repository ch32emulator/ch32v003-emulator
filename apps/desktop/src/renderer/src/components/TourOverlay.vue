<script setup lang="ts">
// The highlight of "Show me" (ZADANI.md §12.1): a frame around the element with the anchor `data-tour="name"` (optionally `name@id` for the one with
// `data-tour-id="id"`). Lessons name anchors, never texts or positions, so the user interface can be rearranged without breaking them (§1.2 bod 4).
import { onBeforeUnmount, ref, watch } from 'vue';
import { findAnchor } from '../lib/anchors';
import { useGuideStore } from '../stores/guide';

const guide = useGuideStore();
/** Where the frame is, in the coordinates of the viewport; null: nothing to show (no anchor, or the element is not there). */
const box = ref<{ top: number; left: number; width: number; height: number } | null>(null);
let timer: ReturnType<typeof setInterval> | null = null;

/** Bring the element into view WITHOUT scrolling the page under the fixed window: only its scrolling boxes (a code box) and, if needed, the page itself. */
function reveal(el: HTMLElement): void {
  for (let p = el.parentElement; p !== null && p !== document.body; p = p.parentElement) {
    if (p.scrollHeight > p.clientHeight + 1 && /(auto|scroll)/.test(getComputedStyle(p).overflowY)) {
      const r = el.getBoundingClientRect();
      const pr = p.getBoundingClientRect();
      if (r.top < pr.top) p.scrollTop -= pr.top - r.top + 8;
      else if (r.bottom > pr.bottom) p.scrollTop += r.bottom - pr.bottom + 8;
    }
  }
  const r = el.getBoundingClientRect();
  if (r.top < 0) window.scrollBy(0, r.top - 12);
  else if (r.bottom > window.innerHeight) window.scrollBy(0, r.bottom - window.innerHeight + 12);
}

let revealed: string | null = null;
function place(): void {
  const a = guide.highlight;
  if (a === null) {
    box.value = null;
    revealed = null;
    return;
  }
  const el = findAnchor(a);
  if (el === null) {
    box.value = null;
    return;
  }
  if (revealed !== a) {
    reveal(el);
    revealed = a;
  }
  const r = el.getBoundingClientRect();
  box.value = { top: r.top - 4, left: r.left - 4, width: r.width + 8, height: r.height + 8 };
}

watch(
  () => guide.highlight,
  (a) => {
    if (timer !== null) clearInterval(timer);
    timer = null;
    revealed = null;
    place();
    // the layout moves (panels fold, the console grows): follow the element
    if (a !== null) timer = setInterval(place, 250);
  },
  { immediate: true },
);
onBeforeUnmount(() => {
  if (timer !== null) clearInterval(timer);
});
</script>

<template>
  <div v-if="box" class="tour-frame" data-testid="tour-frame" :style="{ top: box.top + 'px', left: box.left + 'px', width: box.width + 'px', height: box.height + 'px' }" />
</template>

<style scoped>
/* the frame is on from the start of every step: a glow only, nothing dims the window or the panel of the guide */
.tour-frame { position: fixed; z-index: 40; pointer-events: none; border: 3px solid var(--accent); border-radius: 8px; box-shadow: 0 0 10px var(--accent); animation: tour-pulse 1.4s ease-in-out infinite; }
@keyframes tour-pulse { 50% { box-shadow: 0 0 22px var(--accent); } }
</style>
