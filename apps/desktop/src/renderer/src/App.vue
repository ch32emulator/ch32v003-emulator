<script setup lang="ts">
import { onMounted, onUnmounted, watch } from 'vue';
import { useEmuStore } from './stores/emu';

const emu = useEmuStore();
let stop: (() => void) | undefined;

function onSpeed(mode: string): void {
  emu.setSpeed(mode === 'max' ? 'max' : 'realtime');
}

onMounted(() => {
  stop = emu.init();
});
onUnmounted(() => stop?.());

// Headless smoke test (EMU_SMOKE=1): connect, ping, wait for pong, report.
watch(
  () => emu.connected,
  (connected) => {
    if (connected && window.emuHost?.smoke) emu.ping();
  },
);
watch(
  () => emu.pongCount,
  (n) => {
    if (n > 0 && window.emuHost?.smoke) emu.run(); // the board must also run (M2)
  },
);
watch(
  () => emu.board?.timeNs ?? 0,
  (t) => {
    if (t > 5e6 && window.emuHost?.smoke) {
      emu.pause();
      window.emuHost.reportSmoke({ ok: true, detail: `pong from ${emu.lastPong?.host}, board time ${(t / 1e6).toFixed(1)} ms` });
    }
  },
);
</script>

<template>
  <main class="shell">
    <h1>CH32V003 emulator</h1>
    <p class="muted">M0 skeleton: renderer ↔ utility process over MessagePort</p>
    <section class="card">
      <div class="row">
        <button type="button" :disabled="!emu.connected" @click="emu.ping()">Ping</button>
        <span data-testid="status">{{ emu.status }}</span>
      </div>
      <div class="row">
        <button type="button" :disabled="!emu.connected || emu.board?.running" @click="emu.run()">Run</button>
        <button type="button" :disabled="!emu.connected || !emu.board?.running" @click="emu.pause()">Pause</button>
        <select :disabled="!emu.connected" @change="onSpeed(($event.target as HTMLSelectElement).value)">
          <option value="realtime">real time</option>
          <option value="max">max speed</option>
        </select>
      </div>
      <dl>
        <dt>board</dt>
        <dd data-testid="board">
          {{ emu.board ? (emu.board.running ? 'running' : emu.board.stopped ? `stopped (${emu.board.stopped})` : 'paused') : '–' }}
        </dd>
        <dt>board time</dt>
        <dd data-testid="boardtime">{{ emu.board ? (emu.board.timeNs / 1e6).toFixed(3) + ' ms' : '–' }}</dd>
        <dt>emulated / real</dt>
        <dd data-testid="ratio">{{ emu.board ? emu.board.ratio.toFixed(2) + '×' : '–' }}</dd>
        <dt>pings sent</dt>
        <dd data-testid="pings">{{ emu.pingsSent }}</dd>
        <dt>pongs received</dt>
        <dd data-testid="pongs">{{ emu.pongCount }}</dd>
        <dt>last round trip</dt>
        <dd data-testid="rtt">
          {{ emu.lastPong ? `${emu.lastPong.rttMs.toFixed(2)} ms (seq ${emu.lastPong.seq})` : '–' }}
        </dd>
      </dl>
    </section>
  </main>
</template>

<style>
:root {
  color-scheme: light dark;
  --bg: #fafafa;
  --fg: #1c1c1e;
  --muted: #6b6b70;
  --card: #ffffff;
  --border: #d8d8de;
  --accent: #2563eb;
}
@media (prefers-color-scheme: dark) {
  :root {
    --bg: #17171a;
    --fg: #ececf0;
    --muted: #9a9aa3;
    --card: #222226;
    --border: #38383f;
    --accent: #60a5fa;
  }
}
body {
  margin: 0;
  background: var(--bg);
  color: var(--fg);
  font: 14px/1.5 system-ui, sans-serif;
}
.shell {
  max-width: 640px;
  margin: 0 auto;
  padding: 24px;
}
.muted {
  color: var(--muted);
}
.card {
  background: var(--card);
  border: 1px solid var(--border);
  border-radius: 8px;
  padding: 16px;
}
.row {
  display: flex;
  gap: 12px;
  align-items: center;
}
button {
  background: var(--accent);
  color: #fff;
  border: 0;
  border-radius: 6px;
  padding: 6px 16px;
  cursor: pointer;
}
button:disabled {
  opacity: 0.5;
  cursor: default;
}
dl {
  display: grid;
  grid-template-columns: max-content 1fr;
  gap: 4px 16px;
  margin: 12px 0 0;
}
dt {
  color: var(--muted);
}
dd {
  margin: 0;
  font-variant-numeric: tabular-nums;
}
</style>
