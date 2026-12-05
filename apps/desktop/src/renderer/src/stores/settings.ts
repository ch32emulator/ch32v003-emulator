import { ref } from 'vue';
import { defineStore } from 'pinia';

const LOCAL_KEY = 'ch32v003-emulator-settings';

/**
 * Settings of the user's interface. The Electron app keeps them in `emulator-settings.json` next to the application (main process); in a plain
 * browser (the mock) they live in `localStorage`. Every panel is open until the user folds it.
 */
export const useSettingsStore = defineStore('settings', () => {
  /** Ids of the folded panels. */
  const folded = ref<readonly string[]>([]);
  const loaded = ref(false);

  async function load(): Promise<void> {
    let data: Record<string, unknown> = {};
    try {
      const host = window.emuHost?.settings;
      if (host) data = await host.get();
      else data = JSON.parse(localStorage.getItem(LOCAL_KEY) ?? '{}') as Record<string, unknown>;
    } catch {
      /* no stored settings: the defaults */
    }
    const f = data['foldedPanels'];
    if (Array.isArray(f)) folded.value = f.filter((x): x is string => typeof x === 'string');
    loaded.value = true;
  }

  function persist(): void {
    const patch = { foldedPanels: [...folded.value] };
    try {
      const host = window.emuHost?.settings;
      if (host) host.set(patch);
      else localStorage.setItem(LOCAL_KEY, JSON.stringify(patch));
    } catch {
      /* the setting is kept for this session only */
    }
  }

  const isOpen = (id: string): boolean => !folded.value.includes(id);

  function setOpen(id: string, open: boolean): void {
    const rest = folded.value.filter((x) => x !== id);
    folded.value = open ? rest : [...rest, id];
    persist();
  }

  return { folded, loaded, load, isOpen, setOpen };
});
