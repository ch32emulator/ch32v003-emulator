// The colours of the application (light, dark, or as the system has them). The renderer keeps the choice in the settings (`theme` in
// `emulator-settings.json`); the main process gives it to Chromium (`nativeTheme.themeSource`), so that every window — the main one, the
// detached chip panels and the documentation — follows it through `prefers-color-scheme` and the native controls get the same colours.

export type Theme = 'system' | 'light' | 'dark';
export const THEMES: readonly Theme[] = ['system', 'light', 'dark'];

/** The theme of a stored value; anything else (no setting, an old or edited file) is `system`. */
export function parseTheme(value: unknown): Theme {
  return value === 'light' || value === 'dark' ? value : 'system';
}
