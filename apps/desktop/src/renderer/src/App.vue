<script setup lang="ts">
import { onMounted, onUnmounted, watch } from 'vue';
import { useEmuStore } from './stores/emu';

const emu = useEmuStore();
let stop: (() => void) | undefined;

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
    if (n > 0 && window.emuHost?.smoke) {
      window.emuHost.reportSmoke({ ok: true, detail: `pong from ${emu.lastPong?.host}` });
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
      <dl>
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
