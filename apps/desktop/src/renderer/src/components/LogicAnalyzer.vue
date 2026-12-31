<script setup lang="ts">
import PanelToggle from './PanelToggle.vue';
import { usePanelOpen } from '../lib/panel';
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useEmuStore } from '../stores/emu';
import { useAnalyzerStore } from '../stores/analyzer';
import { decodeUart } from '@ch32v003/core';
import { netText } from '../lib/strings';

/** Logic analyzer (ZADANI.md §12): nets of all chips on the common time axis of the board, a cursor at the stop of the board, optional UART decoder. */
const emu = useEmuStore();
const an = useAnalyzerStore();
const open = usePanelOpen('analyzer');
/** By default only nets that join something (wires, components); every pin has a net of its own. */
const allPins = ref(false);
/** Text of the `end` field: committed on Enter / leaving the field (the store changes only then, so a refresh does not overwrite what is being typed). */
const endText = ref('');
function commitEnd(): void {
  const t = endText.value.trim();
  const v = Number(t);
  an.endNs = t === '' || !Number.isFinite(v) || v < 0 ? null : Math.round(v * 1e6);
  if (an.endNs === null) endText.value = '';
}
const nets = computed(() => (allPins.value ? an.allNets : an.allNets.filter((n) => n.members.length >= 2)));

const W = 900;
const LANE = 26;
const PAD = 70;

const to = computed(() => an.range.toNs);
const from = computed(() => an.range.fromNs);
const span = computed(() => Math.max(1, to.value - from.value));
const x = (t: number): number => PAD + ((t - from.value) / span.value) * (W - PAD - 6);
const height = computed(() => 22 + an.waves.length * LANE);

/** Polyline of a lane: the level at `fromNs` and every change. */
function path(i: number): string {
  const w = an.waves[i]!;
  const y = (l: number): number => 20 + i * LANE + (l ? 4 : 18);
  let d = `M ${x(from.value)} ${y(w.initial)}`;
  let level: number = w.initial;
  for (const [t, l] of w.edges) {
    d += ` L ${x(t)} ${y(level)} L ${x(t)} ${y(l)}`;
    level = l;
  }
  return d + ` L ${x(to.value)} ${y(level)}`;
}

const frames = computed(() => {
  const w = an.waves.find((n) => n.name === an.uartNet);
  return w ? decodeUart(w, an.uartBaud) : [];
});
const uartText = computed(() => frames.value.map((f) => (f.byte >= 32 && f.byte < 127 ? String.fromCharCode(f.byte) : `\\x${f.byte.toString(16).padStart(2, '0')}`)).join(''));
const uartLane = computed(() => an.waves.findIndex((n) => n.name === an.uartNet));

const cursorX = computed(() => (an.cursor !== null && an.cursor >= from.value && an.cursor <= to.value ? x(an.cursor) : null));
const ticks = computed(() => {
  const n = 5;
  return Array.from({ length: n + 1 }, (_, k) => from.value + (span.value * k) / n);
});
const fmt = (t: number): string => (t >= 1e6 ? (t / 1e6).toFixed(3) + ' ms' : t >= 1e3 ? (t / 1e3).toFixed(2) + ' µs' : t + ' ns');

function onClick(e: MouseEvent): void {
  const r = (e.currentTarget as SVGElement).getBoundingClientRect();
  const px = ((e.clientX - r.left) / r.width) * W;
  an.cursorNs = Math.round(from.value + ((px - PAD) / (W - PAD - 6)) * span.value);
}

// refresh while the board runs and when the selection, the window or the stop changes
let timer: ReturnType<typeof setInterval> | undefined;
onMounted(() => {
  timer = setInterval(() => {
    if (open.value && emu.board?.running) void an.refresh();
  }, 250);
});
onBeforeUnmount(() => clearInterval(timer));
watch([() => an.selected, () => an.windowNs, () => an.endNs, open, () => emu.board?.running, () => emu.board?.timeNs], () => {
  if (open.value && (!emu.board?.running || an.waves.length === 0)) void an.refresh();
}, { deep: true });
</script>

<template>
  <section class="la card" data-tour="analyzer">
    <PanelToggle id="analyzer" label="the logic analyzer" />
    <div class="head row">
      <strong>Logic analyzer</strong>
      <span v-if="open" class="muted mono">window {{ fmt(from) }} … {{ fmt(to) }} (confirmed {{ fmt(an.range.confirmedNs) }})</span>
    </div>
    <div v-if="open" class="body">
      <div class="row nets" data-tour="analyzer-nets" data-testid="la-nets">
        <label v-for="n in nets" :key="n.name" class="net" :title="netText.members(n)">
          <input type="checkbox" :checked="an.selected.includes(n.name)" @change="an.toggle(n.name)" /> {{ n.name }}
        </label>
        <label class="net muted"><input v-model="allPins" type="checkbox" /> all pins</label>
        <span v-if="nets.length === 0" class="muted">no connected nets</span>
      </div>
      <div class="row">
        <label class="small">window
          <select v-model.number="an.windowNs">
            <option :value="50_000">50 µs</option>
            <option :value="200_000">200 µs</option>
            <option :value="1_000_000">1 ms</option>
            <option :value="2_000_000">2 ms</option>
            <option :value="10_000_000">10 ms</option>
            <option :value="100_000_000">100 ms</option>
          </select>
        </label>
        <label class="small">end
          <input v-model="endText" type="text" inputmode="decimal" class="baud" placeholder="follow" data-testid="la-end" title="End of the window in ms of board time (Enter); empty: the window follows the board" @change="commitEnd" @keydown.enter="commitEnd" /> ms
        </label>
        <label class="small">UART decoder
          <select v-model="an.uartNet" data-testid="la-uart-net">
            <option :value="null">off</option>
            <option v-for="n in an.selected" :key="n" :value="n">{{ n }}</option>
          </select>
        </label>
        <button type="button" class="secondary" @click="an.cursorNs = null">cursor → stop</button>
        <label v-if="an.uartNet" class="small">baud <input v-model.number="an.uartBaud" type="number" min="300" max="3000000" step="100" class="baud" /></label>
        <span v-if="an.cursor !== null" class="mono small" data-testid="la-cursor">cursor {{ fmt(an.cursor) }}</span>
      </div>
      <svg :viewBox="`0 0 ${W} ${height}`" class="wave" data-testid="la-svg" @click="onClick">
        <g class="axis">
          <template v-for="t in ticks" :key="t">
            <line :x1="x(t)" :x2="x(t)" y1="12" :y2="height" />
            <text :x="x(t)" y="9" text-anchor="middle">{{ fmt(Math.round(t)) }}</text>
          </template>
        </g>
        <g v-for="(w, i) in an.waves" :key="w.name" :data-net="w.name">
          <text x="4" :y="20 + i * LANE + 14" class="lane">{{ w.name }}</text>
          <path :d="path(i)" :class="{ anomaly: w.anomaly }" class="sig" />
        </g>
        <g v-if="uartLane >= 0">
          <template v-for="(f, k) in frames" :key="k">
            <rect :x="x(f.startNs)" :y="20 + uartLane * LANE" :width="Math.max(2, x(f.endNs) - x(f.startNs))" :height="LANE - 4" :class="['frame', { bad: !f.ok }]" />
            <text :x="x(f.startNs) + 2" :y="20 + uartLane * LANE + 13" class="frametext">{{ f.byte >= 32 && f.byte < 127 ? String.fromCharCode(f.byte) : f.byte.toString(16) }}</text>
          </template>
        </g>
        <line v-if="cursorX !== null" :x1="cursorX" :x2="cursorX" y1="12" :y2="height" class="cursor" />
      </svg>
      <div v-if="an.uartNet" class="mono small" data-testid="la-uart-text">UART {{ an.uartNet }} @ {{ an.uartBaud }} Bd: {{ uartText || '(no frame in the window)' }}</div>
    </div>
  </section>
</template>

<style scoped>
.head { padding: 6px 10px; }
.body { padding: 6px 10px; display: flex; flex-direction: column; gap: 6px; }
.nets { flex-wrap: wrap; gap: 4px 12px; }
.net { font-size: 12px; }
.small { font-size: 12px; }
.baud { width: 80px; }
.wave { width: 100%; background: var(--card); border: 1px solid var(--border); border-radius: 4px; }
.axis line { stroke: var(--border); stroke-width: 0.5; }
.axis text { fill: var(--muted); font-size: 8px; }
.lane { fill: var(--fg); font-size: 10px; font-family: monospace; }
.sig { fill: none; stroke: var(--accent); stroke-width: 1.4; }
.sig.anomaly { stroke: var(--warn); }
.cursor { stroke: var(--bad); stroke-width: 1; stroke-dasharray: 3 2; }
.frame { fill: rgba(80, 160, 255, 0.25); stroke: var(--accent); stroke-width: 0.5; }
.frame.bad { fill: rgba(255, 80, 80, 0.3); stroke: var(--bad); }
.frametext { fill: var(--fg); font-size: 9px; font-family: monospace; }
</style>
