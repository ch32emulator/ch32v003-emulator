<script setup lang="ts">
import ChipBadge from './ChipBadge.vue';
import PanelToggle from './PanelToggle.vue';
import { usePanelChoice, usePanelOpen } from '../lib/panel';
// Panel of the peripherals (ZADANI.md §12, M11): the registers of the selected peripheral decoded into fields. The registers are read with
// `peek` (the same path as the Memory panel, no side effects), while the chip is halted, on demand, or continuously ("live").
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { decodeReg, registerMaps } from '@ch32v003/core';
import type { PeriphDef, RegDef } from '@ch32v003/core';
import { useEmuStore } from '../stores/emu';
import { useChipsStore } from '../stores/chips';
import { isStopped } from '../lib/chipControl';
import { partOfInfo } from '../lib/part';

const props = defineProps<{ chipId: string }>();
const emu = useEmuStore();
const chips = useChipsStore();

const view = computed(() => chips.views.find((v) => v.chipId === props.chipId));
/** The peripherals of this chip (its description says which and where). */
const maps = computed(() => registerMaps(partOfInfo(view.value?.info).chip));
const selected = usePanelChoice(props.chipId, 'peripheral', maps.value[0]!.id);
const live = usePanelChoice(props.chipId, 'live', false);
const values = ref<Record<number, number>>({});
const previous = ref<Record<number, number>>({});
const periph = computed<PeriphDef>(() => maps.value.find((p) => p.id === selected.value) ?? maps.value[0]!);
/** Stopped chip: halted, or asleep while the board stands (lib/chipControl.ts). */
const stopped = computed(() => isStopped(view.value?.state?.state, emu.board?.running === true));

/** A request to the utility process is under way: the live refresh does not pile up requests when the answers are late. */
let inFlight = false;
const note = ref('');

async function refresh(): Promise<void> {
  if (inFlight) return;
  inFlight = true;
  const p = periph.value;
  const last = p.regs[p.regs.length - 1]!;
  const len = last.offset + 4;
  // an answer that does not come (the utility process is busy, the chip id is gone) must not block the next refresh for ever
  const timeout = setTimeout(() => {
    inFlight = false;
    note.value = 'no answer from the emulator yet';
  }, 2000);
  try {
    const bytes = await emu.readMemory(props.chipId, p.base, len);
    if (p !== periph.value) return; // another peripheral was selected meanwhile
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const next: Record<number, number> = {};
    for (const r of p.regs) next[r.offset] = r.bits === 16 ? dv.getUint16(r.offset, true) : dv.getUint32(r.offset, true);
    previous.value = values.value;
    values.value = next;
    note.value = '';
  } finally {
    clearTimeout(timeout);
    inFlight = false;
  }
}

// the registers are read when the panel opens, when another peripheral or chip is chosen, and at every stop of the chip
watch(selected, () => {
  values.value = {};
  previous.value = {};
  void refresh();
});
watch(() => props.chipId, () => {
  values.value = {};
  previous.value = {};
  void refresh();
});
watch(() => [view.value?.state?.cycles, stopped.value], () => {
  if (stopped.value) void refresh();
});

let timer: ReturnType<typeof setInterval> | null = null;
watch(live, (on) => {
  if (timer !== null) clearInterval(timer);
  timer = on ? setInterval(() => void refresh(), 250) : null;
  if (on) void refresh(); // shows at once, not after the first period
}, { immediate: true });
onBeforeUnmount(() => {
  if (timer !== null) clearInterval(timer);
});
onMounted(() => void refresh());

const hex = (v: number | undefined, bits: number): string => (v === undefined ? '–' : '0x' + (v >>> 0).toString(16).padStart(bits / 4, '0'));

interface Row { reg: RegDef; value: number | undefined; changed: boolean; fields: Array<{ name: string; v: number; text: string | undefined; width: number }> }

const rows = computed<Row[]>(() => periph.value.regs.map((reg) => {
  const value = values.value[reg.offset];
  const prev = previous.value[reg.offset];
  return {
    reg,
    value,
    changed: value !== undefined && prev !== undefined && value !== prev,
    fields: value === undefined ? [] : decodeReg(reg, value).filter(([, v]) => v !== 0 || false).map(([name, v, text]) => ({ name, v, text, width: reg.fields.find((f) => f.name === name)?.width ?? 1 })),
  };
}));
const open = usePanelOpen('peripherals', props.chipId);
</script>

<template>
  <section class="periph card" data-tour="peripherals" data-testid="periph-panel">
    <PanelToggle id="peripherals" :chip-id="chipId" label="the peripherals" />
    <div class="head row">
      <strong>Peripherals</strong>
      <ChipBadge :chip-id="chipId" />
      <select v-model="selected" data-testid="periph-select">
        <option v-for="p in maps" :key="p.id" :value="p.id">{{ p.name }}</option>
      </select>
      <button type="button" class="secondary" @click="refresh">Refresh</button>
      <label class="muted" title="Read the registers every 250 ms while the chip runs (no side effects)"><input v-model="live" type="checkbox" data-testid="periph-live" /> live</label>
      <span class="muted mono">0x{{ periph.base.toString(16) }} · TRM {{ periph.trm }}</span>
    </div>
    <div v-if="note" v-show="open" class="muted small" data-testid="periph-note">{{ note }}</div>
    <div v-if="Object.keys(values).length === 0" v-show="open" class="muted pad">Reading the registers… (Refresh, or tick live)</div>
    <table v-else v-show="open" class="regs mono" data-testid="periph-regs">
      <tbody>
        <tr v-for="r in rows" :key="r.reg.offset" :class="{ changed: r.changed }">
          <td class="n" :title="r.reg.note">{{ r.reg.name }}</td>
          <td class="o muted">+{{ r.reg.offset.toString(16).padStart(2, '0') }}</td>
          <td class="v" :data-testid="'reg-' + r.reg.name">{{ hex(r.value, r.reg.bits) }}</td>
          <td class="f">
            <span v-for="f in r.fields" :key="f.name" class="field"><span class="muted">{{ f.name }}</span>{{ f.width > 1 || f.text ? '=' + (f.text ?? f.v) : '' }} </span>
            <span v-if="r.value !== undefined && r.fields.length === 0" class="muted">–</span>
          </td>
        </tr>
      </tbody>
    </table>
  </section>
</template>

<style scoped>
.periph { display: flex; flex-direction: column; gap: 6px; }
.head { padding: 6px 10px; border-bottom: 1px solid var(--border); gap: 8px; flex-wrap: wrap; align-items: center; }
.regs { border-collapse: collapse; width: 100%; font-size: 12px; }
.regs td { padding: 1px 6px; vertical-align: top; }
.regs tr.changed .v { color: var(--accent, #d9822b); font-weight: 600; }
.n { white-space: nowrap; }
.field { margin-right: 4px; white-space: nowrap; }
</style>
