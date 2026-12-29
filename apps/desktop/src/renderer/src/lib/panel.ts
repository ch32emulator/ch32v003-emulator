import { computed } from 'vue';
import type { ComputedRef, WritableComputedRef } from 'vue';
import { useSettingsStore } from '../stores/settings';
import type { PanelView } from '../stores/settings';

/**
 * Is the panel `id` open? (Panels are open until the user folds them with the arrow in their corner; the choice is saved, for a panel of a chip with
 * the name of the chip.)
 */
export function usePanelOpen(id: string, chipId: string | null = null): ComputedRef<boolean> {
  const settings = useSettingsStore();
  return computed(() => settings.isOpen(id, chipId));
}

/** What the user has chosen in a panel of the chip; it stays with the chip when the panel goes into a window of its own and back (M35). */
export function usePanelChoice<K extends keyof PanelView>(chipId: string, key: K, initial: NonNullable<PanelView[K]> | Extract<PanelView[K], null>): WritableComputedRef<Exclude<PanelView[K], undefined>> {
  const settings = useSettingsStore();
  return computed({
    get: () => (settings.panelViews[chipId]?.[key] ?? initial) as Exclude<PanelView[K], undefined>,
    set: (value) => {
      if (settings.panelViews[chipId]?.[key] !== value) settings.setPanelView(chipId, { [key]: value });
    },
  });
}
