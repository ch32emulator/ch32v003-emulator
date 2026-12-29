<script setup lang="ts">
import ChipBadge from './ChipBadge.vue';
import PanelToggle from './PanelToggle.vue';
import { usePanelOpen } from '../lib/panel';
import { computed, nextTick, ref, watch } from 'vue';
import { disassemble, makeSymbolizer, flashOffset } from '@ch32v003/core';
import { partOfInfo } from '../lib/part';
import type { DisasmLine } from '@ch32v003/core';
import { useEmuStore } from '../stores/emu';
import { useChipsStore } from '../stores/chips';

const props = defineProps<{ chipId: string }>();
const emu = useEmuStore();
const chips = useChipsStore();

const view = computed(() => chips.views.find((v) => v.chipId === props.chipId));
const pc = computed(() => view.value?.state?.regs[16] ?? 0);
const bps = computed(() => new Set(view.value?.state?.breakpoints ?? []));
const symbolize = computed(() => makeSymbolizer(view.value?.info?.symbols ?? []));

/** Bytes around the pc, read from the chip when it is not running (the code does not change under a halted chip). */
const code = ref<{ base: number; bytes: Uint8Array } | null>(null);
const WINDOW = 1024;

function windowBase(): number {
  const p = pc.value;
  const f = (view.value?.info?.symbols ?? []).find((s) => s.type === 'func' && p >= s.addr && p < s.addr + Math.max(s.size, 2));
  const mem = partOfInfo(view.value?.info).chip.memory;
  const base = f ? f.addr : Math.max(flashOffset(mem, p) >= 0 ? 0 : mem.sram.base, (p - 32) & ~1);
  return base;
}

async function refresh(): Promise<void> {
  const st = view.value?.state;
  if (!st || st.state === 'running') return;
  const base = windowBase();
  const bytes = await emu.readMemory(props.chipId, base, WINDOW);
  code.value = { base, bytes };
}

watch(
  () => [view.value?.state?.cycles, view.value?.state?.state, view.value?.info?.symbols.length],
  () => void refresh(),
  { immediate: true },
);

const lines = computed<DisasmLine[]>(() => {
  const c = code.value;
  if (!c) return [];
  const read16 = (a: number): number => {
    const o = a - c.base;
    return o >= 0 && o + 1 < c.bytes.length ? c.bytes[o]! | (c.bytes[o + 1]! << 8) : 0;
  };
  const out: DisasmLine[] = [];
  const zmmul = partOfInfo(view.value?.info).chip.core.extensions.includes('zmmul'); // mul* of the core V2C (M21)
  let a = c.base;
  while (a - c.base < c.bytes.length - 4 && out.length < 400) {
    const l = disassemble(a, read16, symbolize.value, zmmul);
    out.push(l);
    a += l.len;
  }
  const idx = out.findIndex((l) => l.addr >= pc.value);
  const from = Math.max(0, (idx < 0 ? 0 : idx) - 8);
  return out.slice(from, from + 40);
});

const codeEl = ref<HTMLElement | null>(null);

/** Scrolls the code box of THIS panel to the line of the pc (only the box, never the page). */
function scrollToCurrent(): void {
  const box = codeEl.value;
  const el = box?.querySelector<HTMLElement>('.line.current');
  if (!box || !el) return;
  const b = box.getBoundingClientRect();
  const r = el.getBoundingClientRect();
  box.scrollTop += r.top - b.top - (b.height - r.height) / 2;
}
const hasCurrent = computed(() => lines.value.some((l) => l.addr === pc.value));
watch(lines, () => void nextTick(scrollToCurrent));

const hex = (v: number, w = 8): string => (v >>> 0).toString(16).padStart(w, '0');
function toggle(addr: number): void {
  emu.setBreakpoint(props.chipId, addr, !bps.value.has(addr));
}
const open = usePanelOpen('disasm', props.chipId);
</script>

<template>
  <section class="dis card" data-tour="disasm">
    <PanelToggle id="disasm" :chip-id="chipId" label="the disassembly" />
    <div class="head">
      <strong>Disassembly</strong> <ChipBadge :chip-id="chipId" /> <span class="muted">click the margin to toggle a breakpoint</span>
      <button type="button" class="secondary" data-testid="disasm-current" :disabled="!hasCurrent" title="Scroll to the current instruction (the pc)" @click="scrollToCurrent">Current line</button>
    </div>
    <div v-show="open" ref="codeEl" class="code mono" data-testid="disasm">
      <div class="lines">
        <div v-for="l in lines" :key="l.addr" class="line" :class="{ current: l.addr === pc }">
          <span class="bp" :class="{ on: bps.has(l.addr) }" :data-bp="hex(l.addr)" @click="toggle(l.addr)">{{ bps.has(l.addr) ? '●' : '' }}</span>
          <span class="addr">{{ hex(l.addr) }}</span>
          <span class="raw muted">{{ hex(l.raw, l.len * 2) }}</span>
          <span class="text">{{ l.text }}</span>
          <span v-if="symbolize(l.addr) && symbolize(l.addr)!.indexOf('+') < 0" class="muted label">&lt;{{ symbolize(l.addr) }}&gt;</span>
        </div>
      </div>
      <div v-if="lines.length === 0" class="muted pad">The chip is running (or no code was read yet).</div>
    </div>
  </section>
</template>

<style scoped>
.head { padding: 6px 10px; border-bottom: 1px solid var(--border); display: flex; gap: 8px; align-items: center; }
.head button { flex: none; }
.code { padding: 4px 0; max-height: 360px; overflow: auto; }
/* as wide as the longest line, so that the colour of the current line reaches to its end when the box is scrolled */
.lines { width: max-content; min-width: 100%; }
.line { display: flex; gap: 10px; padding: 0 8px; white-space: pre; }
.line.current { background: var(--current); }
.bp { flex: none; width: 14px; color: var(--bad); cursor: pointer; text-align: center; user-select: none; }
.bp:hover { background: var(--border); }
.addr { color: var(--accent); }
.raw { min-width: 72px; }
.pad { padding: 8px 12px; }
</style>
