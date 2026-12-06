<script setup lang="ts">
import PanelToggle from './PanelToggle.vue';
import { usePanelOpen } from '../lib/panel';
import { computed } from 'vue';
import { useChipsStore } from '../stores/chips';

const props = defineProps<{ chipId: string }>();
const chips = useChipsStore();

const NAMES = ['zero', 'ra', 'sp', 'gp', 'tp', 't0', 't1', 't2', 's0', 's1', 'a0', 'a1', 'a2', 'a3', 'a4', 'a5', 'pc'];
const view = computed(() => chips.views.find((v) => v.chipId === props.chipId));
const hex = (v: number): string => (v >>> 0).toString(16).padStart(8, '0');
const regs = computed(() => NAMES.map((name, i) => ({ i, name, value: view.value?.state?.regs[i] ?? 0, changed: view.value?.changedRegs.includes(i) === true })));
const csrs = computed(() => Object.entries(view.value?.state?.csrs ?? {}).map(([name, value]) => ({ name, value, changed: view.value?.changedCsrs.includes(name) === true })));
const open = usePanelOpen('registers');
</script>

<template>
  <section class="regs card" data-tour="registers">
    <PanelToggle id="registers" label="the registers" />
    <div class="head"><strong>Registers</strong> <span class="muted">(highlighted: changed since the last stop)</span></div>
    <div v-show="open" class="grid mono" data-testid="registers">
      <div v-for="r in regs" :key="r.name" class="reg" :class="{ changed: r.changed }" :data-reg="r.name">
        <span class="n">x{{ r.i }} {{ r.name }}</span><span class="v">{{ hex(r.value) }}</span>
      </div>
    </div>
    <div v-show="open" class="head"><strong>CSR</strong></div>
    <div v-show="open" class="grid mono">
      <div v-for="c in csrs" :key="c.name" class="reg" :class="{ changed: c.changed }">
        <span class="n">{{ c.name }}</span><span class="v">{{ hex(c.value) }}</span>
      </div>
    </div>
  </section>
</template>

<style scoped>
.head { padding: 6px 10px; border-bottom: 1px solid var(--border); }
.grid { display: grid; grid-template-columns: repeat(2, 1fr); gap: 0 12px; padding: 6px 10px; }
.reg { display: flex; justify-content: space-between; padding: 0 4px; border-radius: 3px; }
.reg.changed { background: var(--changed); }
.n { color: var(--muted); }
</style>
