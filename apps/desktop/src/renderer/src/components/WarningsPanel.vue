<script setup lang="ts">
import PanelToggle from './PanelToggle.vue';
import { usePanelOpen } from '../lib/panel';
import { computed, ref } from 'vue';
import { ERC_RULES, isErc } from '@ch32v003/core';
import { partText } from '../lib/strings';
import { useEmuStore } from '../stores/emu';
import { useChipsStore } from '../stores/chips';

const emu = useEmuStore();
const chips = useChipsStore();
/** Filter by chip (ZADANI.md §12): '' = all chips, '-' = warnings that belong to no chip. */
const filter = ref('');
const shown = computed(() => chips.warnings.filter((w) => filter.value === '' || (filter.value === '-' ? w.chipId === undefined : w.chipId === filter.value)));
const total = computed(() => shown.value.reduce((n, w) => n + w.count, 0));
/** What an electrical rule is about and where it comes from. */
const ruleText = (id: string): string | undefined => {
  const r = ERC_RULES.find((x) => x.id === id);
  return r ? partText.erc(r.title, r.ref) : undefined;
};
const open = usePanelOpen('warnings');
</script>

<template>
  <section class="warn card" data-tour="warnings">
    <PanelToggle id="warnings" label="the warnings" />
    <div class="head row">
      <strong>Warnings</strong>
      <select v-model="filter" data-testid="warn-filter" title="Show the warnings of one chip">
        <option value="">all chips</option>
        <option v-for="id in chips.chipIds" :key="id" :value="id">{{ id }}</option>
        <option value="-">no chip</option>
      </select>
      <span class="muted" data-testid="warn-total">{{ shown.length }} distinct, {{ total }} in total (de-duplicated by id, chip and pc or pin)</span>
      <button type="button" class="secondary" @click="emu.clearWarnings()">Clear</button>
    </div>
    <table v-show="open" class="mono" data-testid="warnings">
      <tbody>
        <tr v-for="(w, i) in shown" :key="i" :data-warning="w.id">
          <td v-if="isErc(w.id)" class="id rule" :title="ruleText(w.id)" data-tour="erc-warning" :data-tour-id="w.id">{{ w.id }}</td>
          <td v-else class="id">{{ w.id }}</td>
          <td>{{ w.chipId ?? '' }}</td>
          <td>{{ w.pc !== undefined ? (w.pc >>> 0).toString(16).padStart(8, '0') : '' }}</td>
          <td class="count">×{{ w.count }}</td>
          <td>{{ w.message }}</td>
        </tr>
      </tbody>
    </table>
    <div v-if="shown.length === 0" v-show="open" class="muted pad">No warnings.</div>
  </section>
</template>

<style scoped>
.head { padding: 6px 10px; border-bottom: 1px solid var(--border); }
table { width: 100%; border-collapse: collapse; }
td { padding: 1px 8px; vertical-align: top; }
.id { color: var(--warn); white-space: nowrap; }
/* the id of an electrical rule has a description under the pointer: it has to look like it */
.id.rule { text-decoration: underline dotted; text-underline-offset: 3px; cursor: help; }
.count { color: var(--muted); text-align: right; }
.pad { padding: 6px 10px; }
.warn { max-height: 220px; overflow: auto; }
</style>
