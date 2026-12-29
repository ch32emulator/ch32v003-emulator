<script setup lang="ts">
// The chip a panel belongs to, in the header of every panel of a chip (M35). A board of one chip does not need it; the panels of the board (Board,
// Logic analyzer, Warnings) do not have it.
import { computed } from 'vue';
import { useChipsStore } from '../stores/chips';
import { sourceText as T } from '../lib/strings';

defineProps<{ chipId: string }>();
const chips = useChipsStore();
const several = computed(() => chips.views.length > 1);
</script>

<template>
  <span v-if="several" class="badge chip-badge" data-testid="chip-badge" :title="T.chipTitle">{{ T.chip(chipId) }}</span>
</template>

<style scoped>
/* on one line, also in a narrow panel and with a long name */
.chip-badge { flex: none; max-width: 14em; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; vertical-align: middle; }
</style>
