<script setup lang="ts">
import ChipBadge from './ChipBadge.vue';
import PanelToggle from './PanelToggle.vue';
import { usePanelChoice, usePanelOpen } from '../lib/panel';
import { computed, ref, watch } from 'vue';
import { useEmuStore } from '../stores/emu';
import { useChipsStore } from '../stores/chips';
import { isStopped } from '../lib/chipControl';
import { partOfInfo } from '../lib/part';

const props = defineProps<{ chipId: string }>();
const emu = useEmuStore();
const chips = useChipsStore();

const view = computed(() => chips.views.find((v) => v.chipId === props.chipId));
const chip = computed(() => partOfInfo(view.value?.info).chip);
const hexAddr = (a: number): string => `0x${a.toString(16)}`;
/** Address of a peripheral of this chip. */
const baseOf = (name: string): string => hexAddr(chip.value.peripherals.find((p) => p.name === name)?.base ?? 0);
/** What was shown last; `target` is the field, which may hold something unfinished. */
const last = usePanelChoice(props.chipId, 'memory', hexAddr(chip.value.memory.sram.base));
const target = ref(last.value);
const addr = ref(chip.value.memory.sram.base);
const bytes = ref<Uint8Array>(new Uint8Array(0));
const error = ref('');
const SIZE = 256;

/** `0x…` / decimal address, or the name of a symbol of the loaded firmware. */
function resolve(text: string): number | null {
  const t = text.trim();
  if (/^0x[0-9a-f]+$/i.test(t)) return parseInt(t, 16);
  if (/^\d+$/.test(t)) return parseInt(t, 10);
  const s = view.value?.info?.symbols.find((x) => x.name === t);
  return s ? s.addr : null;
}

async function load(): Promise<void> {
  const a = resolve(target.value);
  if (a === null) {
    error.value = `unknown address or symbol "${target.value}"`;
    return;
  }
  error.value = '';
  last.value = target.value;
  addr.value = a & ~0xf;
  bytes.value = await emu.readMemory(props.chipId, addr.value, SIZE);
}

/** Stopped chip: halted, or asleep while the board stands (lib/chipControl.ts). */
const stopped = computed(() => isStopped(view.value?.state?.state, emu.board?.running === true));
// also when the panel appears over a chip that already stands (a chip chosen after the board stopped)
watch(() => [view.value?.state?.cycles, stopped.value], () => {
  if (stopped.value) void load();
}, { immediate: true });

const rows = computed(() => {
  const out: Array<{ addr: number; hex: string[]; ascii: string }> = [];
  for (let o = 0; o < bytes.value.length; o += 16) {
    const chunk = bytes.value.subarray(o, o + 16);
    out.push({
      addr: addr.value + o,
      hex: Array.from(chunk, (b) => b.toString(16).padStart(2, '0')),
      ascii: Array.from(chunk, (b) => (b >= 32 && b < 127 ? String.fromCharCode(b) : '.')).join(''),
    });
  }
  return out;
});

function jump(a: string): void {
  target.value = a;
  void load();
}
const open = usePanelOpen('memory', props.chipId);
</script>

<template>
  <section class="mem card" data-tour="memory">
    <PanelToggle id="memory" :chip-id="chipId" label="the memory" />
    <div class="head row">
      <strong>Memory</strong>
      <ChipBadge :chip-id="chipId" />
      <input v-model="target" type="text" class="mono" size="14" placeholder="0x… or symbol" data-testid="mem-addr" @keydown.enter="load" />
      <button type="button" class="secondary" @click="load">Go</button>
      <button type="button" class="secondary" @click="jump(hexAddr(chip.memory.sram.base))">SRAM</button>
      <button type="button" class="secondary" @click="jump('0x0')">Flash</button>
      <button type="button" class="secondary" @click="jump(baseOf('RCC'))">RCC</button>
      <button type="button" class="secondary" @click="jump(baseOf('SysTick'))">SysTick</button>
      <span v-if="error" style="color: var(--bad)">{{ error }}</span>
    </div>
    <div v-show="open" class="dump mono" data-testid="memory">
      <div v-for="r in rows" :key="r.addr">
        <span class="a">{{ (r.addr >>> 0).toString(16).padStart(8, '0') }}</span>  {{ r.hex.join(' ') }}  <span class="muted">{{ r.ascii }}</span>
      </div>
      <div v-if="rows.length === 0" class="muted pad">Choose an address (shown while the chip is halted).</div>
    </div>
  </section>
</template>

<style scoped>
.head { padding: 6px 10px; border-bottom: 1px solid var(--border); }
.dump { padding: 4px 10px; max-height: 300px; overflow: auto; white-space: pre; }
.a { color: var(--accent); }
.pad { padding: 4px 0; }
</style>
