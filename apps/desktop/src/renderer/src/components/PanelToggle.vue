<script setup lang="ts">
// The small fold / unfold arrow in the top right corner of a panel (the card must be `position: relative`, see `.card` in styles.css).
// Panels are open by default; the choice is kept in the settings of the application. A bar that does not fold (`:fold="false"`, the top bar) has
// only the **?**.
import { computed } from 'vue';
import { HELP_PAGES, openHelp } from '../lib/help';
import { useSettingsStore } from '../stores/settings';

const props = withDefaults(defineProps<{ id: string; label?: string; fold?: boolean; chipId?: string | null }>(), { label: undefined, chipId: null, fold: true });
const settings = useSettingsStore();
const open = computed(() => settings.isOpen(props.id, props.chipId));
const helpPage = computed(() => HELP_PAGES[props.id] ?? null);
</script>

<template>
  <button
    v-if="helpPage"
    type="button"
    class="panel-toggle panel-help"
    :class="{ alone: !fold }"
    :data-testid="`help-${id}`"
    :title="`Help: ${label ?? id}`"
    @click="openHelp(helpPage)"
  >
    ?
  </button>
  <button
    v-if="fold"
    type="button"
    class="panel-toggle"
    :data-testid="`fold-${id}`"
    :aria-expanded="open"
    :title="open ? `Fold ${label ?? id}` : `Unfold ${label ?? id}`"
    @click="settings.setOpen(id, !open, chipId)"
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
.panel-help { right: 32px; font-size: 12px; font-weight: 600; }
.panel-help.alone { right: 6px; }
</style>
