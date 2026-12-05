<script setup lang="ts">
// The small fold / unfold arrow in the top right corner of a panel (the card must be `position: relative`, see `.card` in styles.css).
// Panels are open by default; the choice is kept in the settings of the application.
import { computed } from 'vue';
import { useSettingsStore } from '../stores/settings';

const props = defineProps<{ id: string; label?: string }>();
const settings = useSettingsStore();
const open = computed(() => settings.isOpen(props.id));
</script>

<template>
  <button
    type="button"
    class="panel-toggle"
    :data-testid="`fold-${id}`"
    :aria-expanded="open"
    :title="open ? `Fold ${label ?? id}` : `Unfold ${label ?? id}`"
    @click="settings.setOpen(id, !open)"
  >
    {{ open ? '▾' : '▸' }}
  </button>
</template>

<style scoped>
.panel-toggle {
  position: absolute;
  top: 4px;
  right: 6px;
  z-index: 1;
  width: 22px;
  height: 22px;
  padding: 0;
  line-height: 1;
  font-size: 14px;
  background: transparent;
  color: var(--muted);
  border: 1px solid transparent;
  border-radius: 4px;
}
.panel-toggle:hover { color: var(--fg); border-color: var(--border); }
</style>
