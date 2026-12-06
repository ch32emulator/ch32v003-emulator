<script setup lang="ts">
import { onMounted, onUnmounted, watch } from 'vue';
import { useEmuStore } from './stores/emu';
import { useChipsStore } from './stores/chips';
import BoardBar from './components/BoardBar.vue';
import BoardView from './components/BoardView.vue';
import ChipPanel from './components/ChipPanel.vue';
import WarningsPanel from './components/WarningsPanel.vue';
import LogicAnalyzer from './components/LogicAnalyzer.vue';
import GuidePanel from './components/GuidePanel.vue';
import TourOverlay from './components/TourOverlay.vue';
import { useGuideStore } from './stores/guide';
import { viteAssets } from './lib/lessonAssets';
import { useSettingsStore } from './stores/settings';
import { chipControl } from './lib/chipControl';

const emu = useEmuStore();
const chips = useChipsStore();
const settings = useSettingsStore();
const guide = useGuideStore();
let stop: (() => void) | undefined;
/** The chip whose panel this window shows alone (a detached panel, ZADANI.md §12), or null for the main window. */
const panelOf = window.emuHost?.panelOf ?? new URLSearchParams(window.location.search).get('chip');
if (panelOf) chips.selected = panelOf;

/**
 * Debugging keys of VS Code: F5 continue, F6 pause, F10 step over, F11 step (into), Shift+F11 step out; and for the reverse execution F8 step back and
 * Shift+F8 continue back. They act on the chip whose panel is shown and are off while a time jump is running.
 */
function onKey(e: KeyboardEvent): void {
  if (e.ctrlKey || e.altKey || e.metaKey || emu.busy !== null) return;
  const chipId = panelOf ?? chips.current?.chipId;
  if (!chipId || !/^F\d+$/.test(e.key)) return;
  const { canStep, canHalt } = chipControl(chips.views.find((v) => v.chipId === chipId)?.state?.state, emu.board?.running === true);
  const gdbHold = emu.board?.holds.some((h) => h.owner === 'gdb') === true;
  let handled = true;
  switch (e.key + (e.shiftKey ? '+shift' : '')) {
    case 'F5':
      if (canStep && !gdbHold) emu.run();
      break;
    case 'F6':
      if (canHalt) emu.pause();
      break;
    case 'F8':
      if (emu.board?.timeline?.enabled) emu.stepBack(chipId);
      break;
    case 'F8+shift':
      if (emu.board?.timeline?.enabled) emu.reverseContinue();
      break;
    case 'F10':
      if (canStep) emu.stepOver(chipId);
      break;
    case 'F11':
      if (canStep) emu.step(chipId);
      break;
    case 'F11+shift':
      if (canStep) emu.stepOut(chipId);
      break;
    default:
      handled = false;
  }
  if (handled) e.preventDefault();
}

onMounted(() => {
  void settings.load();
  if (!panelOf) guide.init(viteAssets);
  window.addEventListener('keydown', onKey);
  const q = new URLSearchParams(window.location.search);
  if (q.has('mock') && !window.emuHost) {
    // plain browser: the board runs in the page (development aid, see mockHost.ts)
    void import('./mockHost').then((m) => m.startMock((p) => emu.attach(p), q.get('elf'), q.get('demo')));
  } else {
    stop = emu.init();
    window.emuHost?.onDetached((ids) => emu.setDetached(ids));
    window.emuHost?.onOpenLessons(() => (guide.visible = true));
  }
});
onUnmounted(() => {
  stop?.();
  window.removeEventListener('keydown', onKey);
});

// Headless smoke test (EMU_SMOKE=1): connect, ping, wait for pong, run the board, report.
watch(
  () => emu.connected,
  (connected) => {
    if (connected && window.emuHost?.smoke) emu.ping();
  },
);
watch(
  () => emu.pongCount,
  (n) => {
    if (n > 0 && window.emuHost?.smoke) {
      emu.setSpeed('max');
      emu.run(); // the board must also run (M2)
    }
  },
);
let smokeReported = false;
watch(
  () => emu.board?.timeNs ?? 0,
  (t) => {
    if (t > 5e6 && window.emuHost?.smoke && !smokeReported) {
      smokeReported = true;
      emu.pause();
      window.emuHost.reportSmoke({ ok: true, detail: `pong from ${emu.lastPong?.host}, board time ${(t / 1e6).toFixed(1)} ms` });
    }
  },
);
</script>

<template>
  <main v-if="panelOf" class="shell" data-testid="panel-window">
    <div class="card row bar">
      <strong>chip {{ panelOf }}</strong>
      <span class="mono muted">board time {{ emu.board ? (emu.board.timeNs / 1e6).toFixed(3) + ' ms' : '–' }} · {{ emu.board?.running ? 'running' : 'stopped' }}</span>
      <span v-if="emu.waitingFor.length" class="muted">waiting for {{ emu.waitingFor.join(', ') }}</span>
    </div>
    <ChipPanel v-if="chips.views.some((v) => v.chipId === panelOf)" :key="panelOf" :chip-id="panelOf" :in-window="true" />
    <p v-else class="muted">Waiting for the board…</p>
  </main>
  <main v-else class="shell">
    <BoardBar />
    <BoardView />
    <template v-if="chips.current">
      <p v-if="emu.detached.includes(chips.current.chipId)" class="muted card pad" data-testid="detached-note">
        The panel of {{ chips.current.chipId }} is in its own window (close the window to bring it back).
      </p>
      <ChipPanel v-else :key="chips.current.chipId" :chip-id="chips.current.chipId" />
    </template>
    <p v-else class="muted">Waiting for the board…</p>
    <LogicAnalyzer />
    <WarningsPanel />
    <GuidePanel />
    <TourOverlay />
  </main>
</template>

<style scoped>
.bar { padding: 6px 12px; }
.pad { padding: 8px 12px; }
.shell { max-width: 1280px; margin: 0 auto; padding: 10px; display: flex; flex-direction: column; gap: 8px; }
</style>
