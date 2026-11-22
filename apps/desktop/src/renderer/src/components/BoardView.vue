<script setup lang="ts">
import { computed } from 'vue';
import { useChipsStore } from '../stores/chips';

const chips = useChipsStore();
const list = computed(() => chips.views);
</script>

<template>
  <section class="board card">
    <strong>Board</strong>
    <div class="row">
      <button v-for="v in list" :key="v.chipId" type="button" class="chip" :class="{ sel: chips.current?.chipId === v.chipId }" @click="chips.selected = v.chipId">
        <span class="name">{{ v.chipId }}</span>
        <span class="mono small">CH32V003</span>
        <span class="badge" :class="v.state?.state">{{ v.state?.state ?? '–' }}</span>
      </button>
    </div>
  </section>
</template>

<style scoped>
.board { padding: 8px 12px; display: flex; flex-direction: column; gap: 6px; }
.chip { display: flex; flex-direction: column; align-items: flex-start; gap: 2px; background: var(--card); color: var(--fg); border: 2px solid var(--border); border-radius: 6px; padding: 6px 12px; min-width: 120px; }
.chip.sel { border-color: var(--accent); }
.name { font-weight: 600; }
.small { font-size: 11px; color: var(--muted); }
</style>
