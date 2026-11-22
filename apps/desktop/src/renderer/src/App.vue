<script setup lang="ts">
import { onMounted, onUnmounted, watch } from 'vue';
import { useEmuStore } from './stores/emu';
import { useChipsStore } from './stores/chips';
import BoardBar from './components/BoardBar.vue';
import BoardView from './components/BoardView.vue';
import ChipPanel from './components/ChipPanel.vue';
import WarningsPanel from './components/WarningsPanel.vue';

const emu = useEmuStore();
const chips = useChipsStore();
let stop: (() => void) | undefined;

onMounted(() => {
  const q = new URLSearchParams(window.location.search);
  if (q.has('mock') && !window.emuHost) {
    // plain browser: the board runs in the page (development aid, see mockHost.ts)
    void import('./mockHost').then((m) => m.startMock((p) => emu.attach(p), q.get('elf'), q.get('demo')));
  } else {
    stop = emu.init();
  }
});
onUnmounted(() => stop?.());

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
  <main class="shell">
    <BoardBar />
    <BoardView />
    <ChipPanel v-if="chips.current" :key="chips.current.chipId" :chip-id="chips.current.chipId" />
    <p v-else class="muted">Waiting for the board…</p>
    <WarningsPanel />
  </main>
</template>

<style scoped>
.shell { max-width: 1280px; margin: 0 auto; padding: 10px; display: flex; flex-direction: column; gap: 8px; }
</style>
