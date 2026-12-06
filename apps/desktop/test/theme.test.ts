// The theme of the application: the choice is kept in the settings (`theme`), anything unknown there is `system`; the main process gives it to
// Chromium (shared/theme.ts, main/index.ts applyTheme).
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parseTheme, THEMES } from '../src/shared/theme';
import { useSettingsStore } from '../src/renderer/src/stores/settings';

describe('theme', () => {
  it('a stored value is a theme, anything else is system', () => {
    expect(THEMES).toEqual(['system', 'light', 'dark']);
    for (const t of THEMES) expect(parseTheme(t)).toBe(t);
    for (const bad of [undefined, null, 'Dark', 'blue', 1, {}]) expect(parseTheme(bad)).toBe('system');
  });

  describe('the settings of the application keep it', () => {
    let stored: Record<string, unknown>;
    const g = globalThis as unknown as { window?: unknown };
    beforeEach(() => {
      stored = {};
      g.window = {
        emuHost: {
          settings: {
            get: () => Promise.resolve({ ...stored }),
            set: (patch: Record<string, unknown>) => {
              stored = { ...stored, ...patch };
            },
          },
        },
      };
      setActivePinia(createPinia());
    });
    afterEach(() => {
      delete g.window;
    });

    it('system until the user picks one; the pick is saved with the other settings and read back', async () => {
      const s = useSettingsStore();
      await s.load();
      expect(s.theme).toBe('system');
      s.setTheme('dark');
      expect(stored['theme']).toBe('dark');
      s.setGuideHighlight(false);
      expect(stored['theme']).toBe('dark');

      setActivePinia(createPinia());
      const again = useSettingsStore();
      await again.load();
      expect(again.theme).toBe('dark');
    });

    it('an edited settings file with a strange theme gives system', async () => {
      stored = { theme: 'purple' };
      const s = useSettingsStore();
      await s.load();
      expect(s.theme).toBe('system');
    });
  });
});
