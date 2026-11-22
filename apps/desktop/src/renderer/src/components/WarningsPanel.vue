<script setup lang="ts">
import { computed } from 'vue';
import { useEmuStore } from '../stores/emu';
import { useChipsStore } from '../stores/chips';

const emu = useEmuStore();
const chips = useChipsStore();
const total = computed(() => chips.warnings.reduce((n, w) => n + w.count, 0));
</script>

<template>
  <section class="warn card">
    <div class="head row">
      <strong>Warnings</strong>
      <span class="muted" data-testid="warn-total">{{ chips.warnings.length }} distinct, {{ total }} in total (de-duplicated by id, chip and pc)</span>
      <button type="button" class="secondary" @click="emu.clearWarnings()">Clear</button>
    </div>
    <table class="mono" data-testid="warnings">
      <tbody>
        <tr v-for="(w, i) in chips.warnings" :key="i">
          <td class="id">{{ w.id }}</td>
          <td>{{ w.chipId ?? '' }}</td>
          <td>{{ w.pc !== undefined ? (w.pc >>> 0).toString(16).padStart(8, '0') : '' }}</td>
          <td class="count">×{{ w.count }}</td>
          <td>{{ w.message }}</td>
        </tr>
      </tbody>
    </table>
    <div v-if="chips.warnings.length === 0" class="muted pad">No warnings.</div>
  </section>
</template>

<style scoped>
.head { padding: 6px 10px; border-bottom: 1px solid var(--border); }
table { width: 100%; border-collapse: collapse; }
td { padding: 1px 8px; vertical-align: top; }
.id { color: var(--warn); }
.count { color: var(--muted); text-align: right; }
.pad { padding: 6px 10px; }
.warn { max-height: 220px; overflow: auto; }
</style>
