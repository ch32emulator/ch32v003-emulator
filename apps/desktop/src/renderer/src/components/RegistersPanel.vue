<script setup lang="ts">
import ChipBadge from './ChipBadge.vue';
import PanelToggle from './PanelToggle.vue';
import { usePanelOpen } from '../lib/panel';
import { computed } from 'vue';
import { useChipsStore } from '../stores/chips';
import { REGISTER_NAMES } from '../../../lessons/conditions';
import { REGISTER_COLUMNS, registerNumber } from '../lib/registerGroups';
import { registerText as T } from '../lib/strings';

const props = defineProps<{ chipId: string }>();
const chips = useChipsStore();

const view = computed(() => chips.views.find((v) => v.chipId === props.chipId));
const hex = (v: number): string => (v >>> 0).toString(16).padStart(8, '0');
const columns = computed(() =>
  REGISTER_COLUMNS.map((groups) =>
    groups.map((g) => ({
      id: g.id,
      regs: g.regs.map((i) => ({ number: registerNumber(i), name: REGISTER_NAMES[i]!, value: view.value?.state?.regs[i] ?? 0, changed: view.value?.changedRegs.includes(i) === true })),
    })),
  ),
);
const csrs = computed(() => Object.entries(view.value?.state?.csrs ?? {}).map(([name, value]) => ({ name, value, changed: view.value?.changedCsrs.includes(name) === true })));
const open = usePanelOpen('registers', props.chipId);
</script>

<template>
  <section class="regs card" data-tour="registers">
    <PanelToggle id="registers" :chip-id="chipId" label="the registers" />
    <div class="head"><strong>{{ T.title }}</strong> <ChipBadge :chip-id="chipId" /> <span class="muted">{{ T.hint }}</span></div>
    <div v-show="open" class="grid mono" data-testid="registers">
      <div v-for="(groups, c) in columns" :key="c">
        <div v-for="g in groups" :key="g.id" class="group" :data-group="g.id">
          <div class="title" :title="T.groups[g.id].hint">{{ T.groups[g.id].title }}</div>
          <div v-for="r in g.regs" :key="r.name" class="reg" :class="{ changed: r.changed }" :data-reg="r.name">
            <span class="n"><span class="name">{{ r.name }}</span> {{ r.number }}</span><span class="v">{{ hex(r.value) }}</span>
          </div>
        </div>
      </div>
    </div>
    <div v-show="open" class="head"><strong>{{ T.csr }}</strong></div>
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
.group + .group { margin-top: 6px; }
.title { padding: 0 4px; font-family: system-ui, sans-serif; font-size: 11px; color: var(--muted); border-bottom: 1px solid var(--border); }
.reg { display: flex; justify-content: space-between; padding: 0 4px; border-radius: 3px; }
.reg.changed { background: var(--changed); }
.n { color: var(--muted); }
.name { display: inline-block; min-width: 4ch; color: var(--fg); }
</style>
