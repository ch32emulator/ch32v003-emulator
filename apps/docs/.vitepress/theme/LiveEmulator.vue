<script setup lang="ts">
// The live emulator on a page (ZADANI.md §12.2): the real `core` in a Web Worker (`emulator.worker.ts`) behind the same protocol as the
// application, and the SAME view as the window of the application (`EmulatorView`: the bar with the recording, the board, every panel of the chip,
// the logic analyzer), the same lessons panel and the same highlight ("Show me"). What a user learns here is what the application does.
// One emulator per page (the stores hold one board).
import { onBeforeUnmount, onMounted, provide, ref, watch } from 'vue';
import { useRouter, withBase } from 'vitepress';
import BusyQuestion from '@desktop/renderer/src/components/BusyQuestion.vue';
import EmulatorView from '@desktop/renderer/src/components/EmulatorView.vue';
import GuidePanel from '@desktop/renderer/src/components/GuidePanel.vue';
import TourOverlay from '@desktop/renderer/src/components/TourOverlay.vue';
import { BOARD_PAGE } from '@desktop/renderer/src/lib/host';
import { useAnalyzerStore } from '@desktop/renderer/src/stores/analyzer';
import { useChipsStore } from '@desktop/renderer/src/stores/chips';
import { useEmuStore } from '@desktop/renderer/src/stores/emu';
import { useGuideStore } from '@desktop/renderer/src/stores/guide';
import StuckQuestion from './StuckQuestion.vue';
import { handOver } from './handOver';
import type { HandOver } from './handOver';
import { navBottom, until, usePageEmulator } from './pageEmulator';

const props = defineProps<{
  /** The lesson whose board is opened (its id, `01-blink-and-printf`). */
  lesson: string;
  /** Start the lesson: its steps are in the lessons panel, as in the application (the lesson pages). Otherwise only its board is opened. */
  guided?: boolean;
  /** Nets the logic analyzer shows at the start. */
  nets?: string[];
  /** Start running at once. */
  autorun?: boolean;
}>();

const emu = useEmuStore();
const chips = useChipsStore();
const guide = useGuideStore();
const analyzer = useAnalyzerStore();

const state = ref<'loading' | 'ready' | 'error'>('loading');
const error = ref('');
/** Milliseconds from the mount to a board that stands ready (shown, and measured for docs/BENCHMARKS.md). */
const loadMs = ref<number | null>(null);
const page = usePageEmulator();
const { stuck } = page;

// the board editor is on the page Emulator: these buttons go there with the board of this page
const router = useRouter();
function leave(what: HandOver): void {
  handOver(what);
  void router.go(withBase('/emulator'));
}
async function edit(): Promise<void> {
  const { board, error: why } = await emu.boardGet();
  if (board === undefined) emu.lastError = why;
  else leave({ mode: 'edit', lesson: props.lesson, board });
}
provide(BOARD_PAGE, { openEditor: (mode) => (mode === 'new' ? leave({ mode }) : void edit()), openFiles: (files) => leave({ mode: 'files', files }) });

onMounted(async () => {
  const t0 = performance.now();
  try {
    await page.start();
    guide.editorPlace = (id, step) => void router.go(withBase(`/emulator?lesson=${id}&step=${step}`));
    const generation = emu.boardGeneration;
    if (props.guided) {
      await guide.openLesson(props.lesson);
      guide.visible = true;
    } else {
      guide.visible = false;
      await guide.openLessonBoard(props.lesson);
    }
    if (guide.message !== null) throw new Error(guide.message);
    // the panels come when the board of the page is there (not the empty first board of the Worker: a panel would ask it about its chip)
    await until(() => emu.boardGeneration > generation && chips.views.length > 0 && chips.current !== null, 10_000);
    if (props.autorun) emu.run();
    state.value = 'ready';
    loadMs.value = Math.round(performance.now() - t0);
    (window as unknown as { __emuLoadMs?: number }).__emuLoadMs = loadMs.value;
  } catch (e) {
    error.value = e instanceof Error ? e.message : String(e);
    state.value = 'error';
  }
});

// the nets of the board arrive from the Worker after the board is opened: show the wanted ones when they are there
const stopWatch = watch(
  () => chips.nets,
  (list) => {
    const wanted = props.nets ?? [];
    if (wanted.length === 0 || !wanted.every((n) => list.some((x) => x.name === n))) return;
    for (const n of wanted) if (!analyzer.selected.includes(n)) analyzer.toggle(n);
    stopWatch();
  },
);

onBeforeUnmount(() => {
  guide.editorPlace = null;
  stopWatch();
  guide.visible = false;
  page.stop();
});
</script>

<template>
  <ClientOnly>
    <div class="emu-widget" data-testid="live-emulator" :data-state="state">
      <div v-if="state === 'error'" class="card pad err" data-testid="live-error">The live emulator could not start: {{ error }}</div>
      <div v-if="state === 'loading'" class="card pad muted" data-testid="live-loading">Starting the emulator…</div>
      <div v-if="state === 'ready'" class="shell">
        <EmulatorView />
      </div>
      <GuidePanel />
      <TourOverlay :top-inset="navBottom" />
      <BusyQuestion />
      <StuckQuestion v-if="stuck" @wait="page.wait" @restart="page.restart" />
    </div>
    <template #fallback>
      <div class="muted">The live emulator needs JavaScript.</div>
    </template>
  </ClientOnly>
</template>

<style scoped>
.pad { padding: 8px 12px; }
.err { color: var(--bad); }
.shell { display: flex; flex-direction: column; gap: 8px; }
</style>
