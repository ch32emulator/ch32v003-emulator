<script setup lang="ts">
// The live emulator on a page (ZADANI.md §12.2): the real `core` in a Web Worker (`emulator.worker.ts`) behind the same protocol as the
// application, and the SAME view as the window of the application (`EmulatorView`: the bar with the recording, the board, every panel of the chip,
// the logic analyzer), the same lessons panel and the same highlight ("Show me"). What a user learns here is what the application does.
// One emulator per page (the stores hold one board).
import { onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { withBase } from 'vitepress';
import BusyQuestion from '@desktop/renderer/src/components/BusyQuestion.vue';
import EmulatorView from '@desktop/renderer/src/components/EmulatorView.vue';
import GuidePanel from '@desktop/renderer/src/components/GuidePanel.vue';
import TourOverlay from '@desktop/renderer/src/components/TourOverlay.vue';
import { setHelpBase } from '@desktop/renderer/src/lib/help';
import { useAnalyzerStore } from '@desktop/renderer/src/stores/analyzer';
import { useChipsStore } from '@desktop/renderer/src/stores/chips';
import { useEmuStore } from '@desktop/renderer/src/stores/emu';
import { useGuideStore } from '@desktop/renderer/src/stores/guide';
import { useSettingsStore } from '@desktop/renderer/src/stores/settings';
import { guardText } from '@desktop/shared/guardText';
import { EmulatorWorkerPort } from './workerPort';
import type { WorkerLike } from './workerPort';
import { webAssets } from './webAssets';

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
const settings = useSettingsStore();

const state = ref<'loading' | 'ready' | 'error'>('loading');
const error = ref('');
/** Milliseconds from the mount to a board that stands ready (shown, and measured for docs/BENCHMARKS.md). */
const loadMs = ref<number | null>(null);
/** The Worker does not answer: the user is asked (M34). */
const stuck = ref(false);
let worker: EmulatorWorkerPort | null = null;
function restart(): void {
  emu.attach(worker!.restart(), 'restarted');
  emu.send({ type: 'refresh' });
}

/** How much of the top of the window the bars of the site cover that stay there while the page scrolls (the navigation, on a narrow window also the local one). */
function navBottom(): number {
  let bottom = 0;
  for (const el of document.querySelectorAll('.VPNav, .VPLocalNav')) {
    const r = el.getBoundingClientRect();
    if (r.height > 0 && /fixed|sticky/.test(getComputedStyle(el).position) && r.top <= bottom + 1) bottom = Math.max(bottom, r.bottom);
  }
  return bottom;
}

/** Wait until `ok()` holds (the answers of the Worker change the stores). */
function until(ok: () => boolean, timeoutMs: number): Promise<void> {
  return new Promise((resolve, reject) => {
    if (ok()) return resolve();
    const timer = setTimeout(() => {
      stopIt();
      reject(new Error('the board did not open in time'));
    }, timeoutMs);
    const stopIt = watch(ok, (v) => {
      if (!v) return;
      clearTimeout(timer);
      stopIt();
      resolve();
    });
  });
}

onMounted(async () => {
  const t0 = performance.now();
  try {
    setHelpBase(window.location.origin + withBase('/'));
    await settings.load();
    // browser only: never during the build of the page
    const { default: EmulatorWorker } = await import('./emulator.worker?worker');
    worker = new EmulatorWorkerPort(
      () => new EmulatorWorker() as WorkerLike,
      (now) => (stuck.value = now),
    );
    emu.attach(worker.port());
    emu.send({ type: 'refresh' });
    guide.init(webAssets);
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
  stopWatch();
  guide.visible = false;
  worker?.terminate();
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
      <div v-if="stuck" class="busy-veil">
        <section class="card question" role="alertdialog" aria-modal="true" :aria-label="guardText.emulatorStuck" data-tour="stuck-question" data-testid="stuck-question">
          <strong>{{ guardText.emulatorStuck }}</strong>
          <p>{{ guardText.emulatorStuckDetail }}</p>
          <div class="row">
            <button type="button" data-tour="stuck-wait" data-testid="stuck-wait" @click="worker?.wait()">{{ guardText.wait }}</button>
            <button type="button" class="secondary" data-tour="stuck-restart" data-testid="stuck-restart" @click="restart()">{{ guardText.restart }}</button>
          </div>
        </section>
      </div>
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
/* as BusyQuestion.vue */
.busy-veil { position: fixed; inset: 0; z-index: 60; background: rgba(0, 0, 0, 0.35); display: grid; place-items: center; padding: 12px; }
.question { padding: 14px 18px; max-width: 660px; }
.question p { margin: 8px 0; }
</style>
