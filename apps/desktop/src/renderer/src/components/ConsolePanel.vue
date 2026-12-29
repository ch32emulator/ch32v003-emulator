<script setup lang="ts">
import ChipBadge from './ChipBadge.vue';
import PanelToggle from './PanelToggle.vue';
import { usePanelChoice, usePanelOpen } from '../lib/panel';
// Console of a chip. A firmware that prints a lot (examples/input_capture: two lines per period of the PWM) must not slow the whole UI down: the cost of
// laying out a long `<pre>` at every update is what did that (M11 manual check, Q-011), so only the TAIL of the output is shown (`SHOW_CHARS`, "show all" lifts
// the limit), the text is updated at most every `REFRESH_MS` and the view scrolls only when it is already at the bottom.
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue';
import { useEmuStore } from '../stores/emu';
import { useChipsStore } from '../stores/chips';

const SHOW_CHARS = 8_000;
const REFRESH_MS = 150;

const props = defineProps<{ chipId: string }>();
const emu = useEmuStore();
const chips = useChipsStore();
const line = ref('');
const out = ref<HTMLElement | null>(null);
const showAll = usePanelChoice(props.chipId, 'showAll', false);

const full = computed(() => chips.views.find((v) => v.chipId === props.chipId)?.console ?? '');
/** The text as of the last refresh (a copy that follows `full` at a limited rate). */
const latest = ref('');
let timer: ReturnType<typeof setTimeout> | null = null;
let dirty = false;

function refresh(): void {
  timer = null;
  if (!dirty) return;
  dirty = false;
  latest.value = full.value;
  timer = setTimeout(refresh, REFRESH_MS);
}

watch(
  full,
  (v) => {
    if (v === '' || latest.value === '') {
      // a cleared console and the first text show at once
      latest.value = v;
      return;
    }
    dirty = true;
    if (timer === null) refresh();
  },
  { immediate: true },
);
onBeforeUnmount(() => {
  if (timer !== null) clearTimeout(timer);
});

const hidden = computed(() => !showAll.value && latest.value.length > SHOW_CHARS);
const shown = computed(() => {
  let t = latest.value;
  if (!showAll.value && t.length > SHOW_CHARS) {
    t = t.slice(t.length - SHOW_CHARS);
    const nl = t.indexOf('\n');
    if (nl >= 0) t = t.slice(nl + 1); // start at a line boundary
  }
  return t.replace(/\0/g, '␀');
});

function send(): void {
  // The firmware reads the console in whole lines of the terminal; a newline ends the typed text.
  emu.consoleInput(props.chipId, line.value + '\n');
  line.value = '';
}

watch(shown, async () => {
  const el = out.value;
  if (!el) return;
  const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
  await nextTick();
  if (atBottom) el.scrollTop = el.scrollHeight;
});
const open = usePanelOpen('console', props.chipId);
</script>

<template>
  <section class="console card" data-tour="console">
    <PanelToggle id="console" :chip-id="chipId" label="the console" />
    <div class="head row">
      <span><strong>Console</strong> <ChipBadge :chip-id="chipId" /></span>
      <span v-if="hidden" class="muted small" data-testid="console-trimmed" title="Only the last lines are shown (a long output slows the UI down)">older output hidden</span>
      <label class="muted small"><input v-model="showAll" type="checkbox" data-testid="console-all" /> show all</label>
      <button type="button" class="secondary" @click="chips.clearConsole(chipId)">Clear</button>
    </div>
    <pre v-show="open" ref="out" class="mono out" data-testid="console">{{ shown }}</pre>
    <form v-show="open" class="row input" @submit.prevent="send">
      <input v-model="line" type="text" class="mono grow" placeholder="text to the firmware (handle_debug_input)" data-tour="console-input" data-testid="console-input" />
      <button type="submit" :disabled="!emu.connected">Send</button>
    </form>
  </section>
</template>

<style scoped>
.console { display: flex; flex-direction: column; min-height: 0; }
.head { padding: 6px 10px; justify-content: space-between; border-bottom: 1px solid var(--border); }
.out { flex: 1; min-height: 120px; max-height: 260px; overflow: auto; contain: content; margin: 0; padding: 8px 10px; white-space: pre-wrap; word-break: break-all; }
.input { padding: 6px 10px; border-top: 1px solid var(--border); }
.grow { flex: 1; }
</style>
