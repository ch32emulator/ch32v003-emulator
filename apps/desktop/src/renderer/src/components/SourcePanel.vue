<script setup lang="ts">
import ChipBadge from './ChipBadge.vue';
import PanelToggle from './PanelToggle.vue';
import { usePanelChoice, usePanelOpen } from '../lib/panel';
import { computed, nextTick, ref, watch } from 'vue';
import { useEmuStore } from '../stores/emu';
import { useChipsStore } from '../stores/chips';
import { isStopped } from '../lib/chipControl';
import { sourceText as T } from '../lib/strings';
import { inApplication } from '../lib/host';

const props = defineProps<{ chipId: string }>();
const emu = useEmuStore();
const chips = useChipsStore();

const view = computed(() => chips.views.find((v) => v.chipId === props.chipId));
const table = computed(() => view.value?.lines ?? null);
const files = computed(() => table.value?.sourceFiles() ?? []);
const state = computed(() => view.value?.state ?? null);
/** Stopped chip: halted, or asleep while the board stands (lib/chipControl.ts). */
const stopped = computed(() => isStopped(state.value?.state, emu.board?.running === true));
const pc = computed(() => state.value?.regs[16] ?? 0);
/** Where the chip stands (only meaningful while it is stopped, ZADANI.md §12). */
const here = computed(() => (stopped.value ? (table.value?.addrToLine(pc.value) ?? null) : null));
const bps = computed(() => new Set(state.value?.breakpoints ?? []));

const file = usePanelChoice(props.chipId, 'file', null);
const text = ref<string | null>(null);
const message = ref<string | null>(null);
const resolved = ref<string | null>(null);
const follow = usePanelChoice(props.chipId, 'follow', true);
/** A window that has just been opened with a file chosen before: the first place of the chip it hears of is not a new stop. */
let chosen = file.value !== null && !view.value?.info;
/** A file of the Arduino core of an example that is not in the emulator (firmware/vendor/arduino_core_ch32/README.md). The own sketches of the user have theirs on the disk. */
const ofArduinoCore = computed(() => file.value?.startsWith('/Arduino15/packages/WCH/hardware/') === true);
const notice = ref('');
const mapFrom = ref('');
const mapTo = ref('');
/** The notice is a hint (a line moved), or a warning (nothing happened). */
const noticeWarn = ref(false);
/** A board of several chips: the same file can be built differently for each chip. */
const multiChip = computed(() => chips.views.length > 1);
/** Only the application can read files of this computer: the plain page (documentation, browser) cannot map a directory. */
const canMap = inApplication();

const lines = computed(() => (text.value === null ? [] : text.value.split(/\r?\n/)));

async function load(): Promise<void> {
  const f = file.value;
  text.value = null;
  message.value = null;
  resolved.value = null;
  if (f === null) return;
  const r = await emu.readSource(props.chipId, f);
  if (file.value !== f) return; // another file was chosen meanwhile
  text.value = r.text;
  message.value = r.message;
  resolved.value = r.resolved;
  mapFrom.value = f.slice(0, Math.max(0, f.lastIndexOf('/')));
  await nextTick();
  scrollToCurrent();
}

const codeEl = ref<HTMLElement | null>(null);

/** Scrolls the code box of THIS panel (only it, never the page: `scrollIntoView` would move the whole window to the panel). */
function scrollToCurrent(): void {
  const box = codeEl.value;
  const el = box?.querySelector<HTMLElement>('.line.current');
  if (!box || !el) return;
  const b = box.getBoundingClientRect();
  const r = el.getBoundingClientRect();
  box.scrollTop += r.top - b.top - (b.height - r.height) / 2;
}

/** The "current line" button: shows the line of the pc (also after the user scrolled away or chose another file). */
function goCurrent(): void {
  const h = here.value;
  if (h === null) return;
  if (h.file !== file.value) file.value = h.file; // `load` scrolls when the file is there
  else scrollToCurrent();
}

// default file: the first one with code; while the chip is stopped the file of its pc follows (unless the user chose another)
watch(
  files,
  (list) => {
    if (!view.value?.info) return; // nothing is known of the firmware yet
    if (file.value === null || !list.includes(file.value)) file.value = list.find((f) => f.endsWith('.ino')) ?? list.find((f) => /\.(c|cpp)$/.test(f) && !/ch32fun\.c$/.test(f)) ?? list[0] ?? null;
  },
  { immediate: true },
);
watch(here, (h) => {
  const kept = chosen;
  if (h) chosen = false;
  if (h && follow.value && !kept && h.file !== file.value) file.value = h.file;
  else void nextTick(scrollToCurrent);
});
watch(file, () => void load(), { immediate: true });
watch(() => view.value?.info?.firmware, () => void load());

/** Addresses of a line with code (statement rows), or none. */
function addressesOf(line: number): readonly number[] {
  return file.value === null ? [] : (table.value?.lineToAddrs(file.value, line, true)?.addresses ?? []);
}

const marks = computed(() => {
  // per line: has code, has a breakpoint
  const code = new Set<number>();
  const set = new Set<number>();
  if (file.value === null || table.value === null) return { code, set };
  for (let n = 1; n <= lines.value.length; n++) {
    const a = addressesOf(n);
    if (a.length > 0) code.add(n);
    if (a.some((x) => bps.value.has(x))) set.add(n);
  }
  return { code, set };
});

/** A click on the margin: a breakpoint on every address of the line (a loop line has several); no code → the next line with code. */
function toggle(line: number): void {
  if (file.value === null || table.value === null) return;
  const r = table.value.lineToAddrs(file.value, line);
  if (r === null) {
    noticeWarn.value = true;
    notice.value = T.noCode(line, props.chipId, view.value?.info?.firmware ?? 'no firmware') + (multiChip.value ? ' ' + T.noCodeHint : '');
    return;
  }
  noticeWarn.value = false;
  notice.value = r.line === line ? '' : T.movedTo(line, r.line);
  const all = r.addresses.every((a) => bps.value.has(a));
  for (const a of r.addresses) if (all || !bps.value.has(a)) emu.setBreakpoint(props.chipId, a, !all);
}

function applyMapping(): void {
  emu.setSourceRoot(mapFrom.value, mapTo.value);
  window.setTimeout(() => void load(), 50);
}
const base = (p: string): string => p.slice(p.lastIndexOf('/') + 1);
const short = (p: string): string => {
  const parts = p.split('/');
  return parts.length > 3 ? `…/${parts.slice(-3).join('/')}` : p;
};
const open = usePanelOpen('source', props.chipId);
</script>

<template>
  <section class="src card" data-tour="source">
    <PanelToggle id="source" :chip-id="chipId" label="the source" />
    <div class="head row">
      <strong>Source</strong>
      <ChipBadge :chip-id="chipId" />
      <select v-model="file" data-testid="source-file" :disabled="files.length === 0" title="Files of the firmware that have code (DWARF .debug_line)">
        <option v-for="f in files" :key="f" :value="f">{{ short(f) }}</option>
      </select>
      <label class="muted"><input v-model="follow" type="checkbox" /> follow pc</label>
      <span v-if="here" class="mono" data-testid="source-here">{{ base(here.file) }}:{{ here.line }}</span>
      <span v-else-if="stopped" class="muted">no line information at pc</span>
      <button type="button" class="secondary" data-testid="source-current" :disabled="here === null" title="Scroll to the current line (the pc of the stopped chip)" @click="goCurrent">Current line</button>
    </div>
    <div v-if="notice" v-show="open" class="notice" :class="{ warn: noticeWarn }" data-testid="source-notice">{{ notice }}</div>

    <div v-if="table === null" v-show="open" class="pad muted">The firmware has no DWARF line information (build with <code>-g</code>).</div>
    <div v-else-if="text === null && message && ofArduinoCore" v-show="open" class="pad" data-testid="source-missing">
      <p>{{ T.notShippedCore(base(file ?? '')) }}</p>
      <p class="muted">{{ T.seeDisasm }}</p>
    </div>
    <div v-else-if="text === null && message && !canMap" v-show="open" class="pad" data-testid="source-missing">
      <p>{{ T.notInBrowser(base(file ?? '')) }}</p>
      <p class="muted">{{ T.seeDisasm }}</p>
    </div>
    <div v-else-if="text === null && message" v-show="open" class="pad" data-testid="source-missing">
      <p>{{ message }}</p>
      <p class="muted">Map the directory of the build machine to this machine:</p>
      <div class="row map">
        <input v-model="mapFrom" class="mono" placeholder="directory in the firmware" data-testid="source-from" />
        <span>→</span>
        <input v-model="mapTo" class="mono" placeholder="directory on this machine" data-testid="source-to" @keyup.enter="applyMapping" />
        <button type="button" data-testid="source-map" @click="applyMapping">Map</button>
      </div>
    </div>
    <div v-else-if="text !== null" v-show="open" ref="codeEl" class="code mono" data-testid="source">
      <div class="lines">
        <div v-for="(l, i) in lines" :key="i" class="line" :class="{ current: here !== null && here.file === file && here.line === i + 1 }">
          <span class="bp" :class="{ on: marks.set.has(i + 1), 'has-code': marks.code.has(i + 1) }" :data-line="i + 1" data-tour="source-gutter" :data-tour-id="i + 1" @click="toggle(i + 1)">{{ marks.set.has(i + 1) ? '●' : marks.code.has(i + 1) ? '·' : '' }}</span>
          <span class="no muted">{{ i + 1 }}</span>
          <span class="txt">{{ l }}</span>
        </div>
      </div>
    </div>
    <div v-else v-show="open" class="pad muted">Loading…</div>

    <div v-if="emu.sourceRoots.length > 0" v-show="open" class="foot muted">
      Source roots:
      <span v-for="r in emu.sourceRoots" :key="r.from" class="mono">{{ r.from }} → {{ r.to }} <a href="#" @click.prevent="emu.setSourceRoot(r.from, '')">remove</a></span>
    </div>
  </section>
</template>

<style scoped>
.head { padding: 6px 10px; border-bottom: 1px solid var(--border); gap: 8px; align-items: center; }
.grow { flex: 1; }
.code { padding: 4px 0; max-height: 360px; overflow: auto; }
/* as wide as the longest line, so that the colour of the current line reaches to its end when the box is scrolled */
.lines { width: max-content; min-width: 100%; }
.line { display: flex; gap: 8px; padding: 0 8px; white-space: pre; }
.line.current { background: var(--current); }
.bp { flex: none; width: 14px; color: var(--bad); cursor: pointer; text-align: center; user-select: none; }
.bp.has-code:not(.on) { color: var(--muted); }
.bp:hover { background: var(--border); }
.no { flex: none; width: 5ch; text-align: right; }
.pad { padding: 8px 12px; }
.notice { padding: 4px 10px; border-bottom: 1px solid var(--border); color: var(--muted); }
.notice.warn { color: var(--warn); font-weight: 600; }
.map { gap: 6px; }
.map input { flex: 1; min-width: 0; }
.foot { padding: 4px 10px; border-top: 1px solid var(--border); display: flex; gap: 12px; flex-wrap: wrap; }
</style>
