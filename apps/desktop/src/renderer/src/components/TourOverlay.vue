<script setup lang="ts">
// The highlight of "Show me" (ZADANI.md §12.1): a frame around the element with the anchor `data-tour="name"` (optionally `name@id` for the one with
// `data-tour-id="id"`). Lessons name anchors, never texts or positions, so the user interface can be rearranged without breaking them (§1.2 bod 4).
import { onBeforeUnmount, ref, watch } from 'vue';
import { findAnchor } from '../lib/anchors';
import { useGuideStore } from '../stores/guide';

/**
 * `topInset`: how much of the top of the viewport a bar of the page covers (the navigation of the documentation site, which stays on top while the
 * page scrolls). The frame is never drawn over it, and an element under it is scrolled out first. The application has no such bar.
 */
const props = defineProps<{ topInset?: () => number }>();
const guide = useGuideStore();
const inset = (): number => Math.max(0, props.topInset?.() ?? 0);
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
  const top = inset();
  if (r.top < top) window.scrollBy(0, r.top - top - 12);
  else if (r.bottom > window.innerHeight) window.scrollBy(0, r.bottom - window.innerHeight + 12);
}

/**
 * The frame around the element, cut to what can be seen of it: a line of the source that has scrolled out of its box, a panel folded away, an element
 * behind the edge of the window are NOT framed (the frame is drawn over the window, so it would show where nothing is). Null: nothing of it is visible.
 */
function visibleBox(el: HTMLElement): { top: number; left: number; width: number; height: number } | null {
  const r = el.getBoundingClientRect();
  if (r.width === 0 && r.height === 0) return null;
  let top = r.top - 4;
  let left = r.left - 4;
  let right = r.right + 4;
  let bottom = r.bottom + 4;
  const clip = (c: DOMRect): void => {
    top = Math.max(top, c.top);
    left = Math.max(left, c.left);
    right = Math.min(right, c.right);
    bottom = Math.min(bottom, c.bottom);
  };
  for (let p = el.parentElement; p !== null && p !== document.documentElement; p = p.parentElement) {
    const o = getComputedStyle(p);
    if (/(hidden|auto|scroll|clip)/.test(o.overflowX + o.overflowY)) clip(p.getBoundingClientRect());
  }
  const covered = inset();
  clip(new DOMRect(0, covered, window.innerWidth, Math.max(0, window.innerHeight - covered)));
  // the element itself must be (at least partly) inside what remains, not only its frame
  if (right - left <= 8 || bottom - top <= 8 || r.bottom <= top || r.top >= bottom || r.right <= left || r.left >= right) return null;
  return { top, left, width: right - left, height: bottom - top };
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
  box.value = visibleBox(el);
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
