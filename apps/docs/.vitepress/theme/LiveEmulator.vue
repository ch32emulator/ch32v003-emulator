<script setup lang="ts">
// The live emulator on a page (ZADANI.md §12.2): the real `core` in a Web Worker (`emulator.worker.ts`) behind the same protocol as the
// application, driven by the same Pinia stores. The controls here are small; the console, the source view, the board with its LEDs and
// buttons and the logic analyzer are the components of the application. One emulator per page (the stores hold one board).
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import BoardView from '@desktop/renderer/src/components/BoardView.vue';
import ConsolePanel from '@desktop/renderer/src/components/ConsolePanel.vue';
import LogicAnalyzer from '@desktop/renderer/src/components/LogicAnalyzer.vue';
import SourcePanel from '@desktop/renderer/src/components/SourcePanel.vue';
import { useAnalyzerStore } from '@desktop/renderer/src/stores/analyzer';
import { useChipsStore } from '@desktop/renderer/src/stores/chips';
import { useEmuStore } from '@desktop/renderer/src/stores/emu';
import { useGuideStore } from '@desktop/renderer/src/stores/guide';
import { useSettingsStore } from '@desktop/renderer/src/stores/settings';
import LessonSteps from './LessonSteps.vue';
import { startEmulatorWorker } from './workerPort';
import { webAssets } from './webAssets';

const props = defineProps<{
  /** The lesson whose board is opened (its id, `01-blink-and-printf`). */
  lesson: string;
  /** Show the steps of the lesson next to the emulator (the lesson pages). */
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
let stop: (() => void) | null = null;

const running = computed(() => emu.board?.running === true);
const chipId = computed(() => chips.current?.chipId ?? null);
const timeText = computed(() => (emu.board ? `${(emu.board.timeNs / 1e6).toFixed(3)} ms` : '–'));
const canBack = computed(() => emu.board?.timeline?.enabled === true && emu.board.timeline.nowNs > emu.board.timeline.startNs && !emu.busy);

onMounted(async () => {
  const t0 = performance.now();
  try {
    await settings.load();
    const worker = await startEmulatorWorker();
    stop = worker.terminate;
    emu.attach(worker.port);
    emu.send({ type: 'refresh' });
    guide.init(webAssets);
    guide.autoAdvanceMs = 700;
    await guide.openLesson(props.lesson);
    if (guide.message !== null) throw new Error(guide.message);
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
  stop?.();
});
</script>

<template>
  <ClientOnly>
    <div class="emu-widget" data-testid="live-emulator" :data-state="state">
      <div v-if="state === 'error'" class="card pad err" data-testid="live-error">The live emulator could not start: {{ error }}</div>
      <div class="live" :class="{ guided }">
        <LessonSteps v-if="guided && state === 'ready'" />
        <div class="emu">
          <div class="card pad row bar" data-testid="live-controls">
            <button type="button" :disabled="state !== 'ready' || running" data-testid="live-run" @click="emu.run()">Run</button>
            <button type="button" :disabled="state !== 'ready' || !running" data-testid="live-pause" @click="emu.pause()">Pause</button>
            <button type="button" class="secondary" :disabled="state !== 'ready' || chipId === null" data-testid="live-step" title="Execute one instruction of the chip shown" @click="chipId && emu.step(chipId)">Step</button>
            <button type="button" class="secondary" :disabled="state !== 'ready' || chipId === null || !canBack" data-testid="live-step-back" title="Go back one instruction" @click="chipId && emu.stepBack(chipId)">◀ Step back</button>
            <button type="button" class="secondary" :disabled="state !== 'ready'" data-testid="live-reset" @click="emu.reset(false)">Reset</button>
            <select :disabled="state !== 'ready'" :value="emu.board?.mode ?? 'realtime'" title="Speed" @change="emu.setSpeed(($event.target as HTMLSelectElement).value === 'max' ? 'max' : 'realtime')">
              <option value="realtime">real time</option>
              <option value="max">max speed</option>
            </select>
            <span class="mono muted" data-testid="live-time">board time {{ timeText }}</span>
            <span v-if="emu.board?.timeline?.inPast" class="badge halted">in the past</span>
          </div>
          <BoardView v-if="state === 'ready'" />
          <div v-if="state === 'ready' && chipId" class="cols">
            <ConsolePanel :key="`c-${chipId}`" :chip-id="chipId" />
            <SourcePanel :key="`s-${chipId}`" :chip-id="chipId" />
          </div>
          <LogicAnalyzer v-if="state === 'ready'" />
          <div v-if="state === 'loading'" class="card pad muted" data-testid="live-loading">Starting the emulator…</div>
        </div>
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
.live { display: flex; flex-direction: column; gap: 12px; }
.live.guided { flex-direction: row; align-items: flex-start; }
.live.guided > :first-child { flex: 0 0 340px; max-width: 340px; }
.emu { display: flex; flex-direction: column; gap: 8px; flex: 1 1 auto; min-width: 0; container-type: inline-size; }
.cols { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1.4fr); gap: 8px; align-items: start; }
.cols > * { min-width: 0; }
/* the room a page gives to the emulator decides, not the width of the window */
@container (max-width: 640px) {
  .cols { grid-template-columns: minmax(0, 1fr); }
}
@media (max-width: 1200px) {
  .live.guided { flex-direction: column; align-items: stretch; }
  .live.guided > :first-child { flex: 1 1 auto; max-width: none; width: 100%; }
}
</style>
