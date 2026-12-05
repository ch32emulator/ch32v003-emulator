import { computed } from 'vue';
import type { ComputedRef } from 'vue';
import { useSettingsStore } from '../stores/settings';

/** Is the panel `id` open? (Panels are open until the user folds them with the arrow in their corner; the choice is saved.) */
export function usePanelOpen(id: string): ComputedRef<boolean> {
  const settings = useSettingsStore();
  return computed(() => settings.isOpen(id));
}
