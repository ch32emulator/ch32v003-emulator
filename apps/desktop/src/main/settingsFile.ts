import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';

/**
 * Settings of the application (which panels are folded, the theme, …): `emulator-settings.json` in the directory of the application (the folder of the
 * executable of an installed application, the application folder in development).
 *
 * The user data directory gets the file too when the application is installed: an update on Windows removes the folder of the program with everything
 * in it, and the folder of a .deb package or an AppImage cannot be written at all. In development it is used only when the first place cannot be written.
 */
export const SETTINGS_FILE = 'emulator-settings.json';

export interface SettingsPlaces {
  readonly appDir: string;
  readonly userData: string;
  readonly installed: boolean;
}

const files = (places: SettingsPlaces): string[] => [places.appDir, places.userData].map((dir) => path.join(dir, SETTINGS_FILE));

function changed(file: string): number {
  try {
    return statSync(file).mtimeMs;
  } catch {
    return 0; // not there
  }
}

/** The newest file that can be read; of two equally old ones the one in the directory of the application. */
export function readSettings(places: SettingsPlaces): Record<string, unknown> {
  const existing = files(places).map((file) => ({ file, time: changed(file) })).filter((f) => f.time > 0).sort((a, b) => b.time - a.time);
  for (const { file } of existing) {
    try {
      const data: unknown = JSON.parse(readFileSync(file, 'utf8'));
      if (typeof data === 'object' && data !== null && !Array.isArray(data)) return data as Record<string, unknown>;
    } catch (e) {
      console.error(`settings ${file}: ${e instanceof Error ? e.message : String(e)} (ignored)`);
    }
  }
  return {};
}

/** Returns the files it wrote; none: the settings hold only until the application is closed. */
export function writeSettings(places: SettingsPlaces, settings: Readonly<Record<string, unknown>>): string[] {
  const written: string[] = [];
  for (const file of files(places)) {
    if (written.length > 0 && !places.installed) break;
    try {
      mkdirSync(path.dirname(file), { recursive: true });
      writeFileSync(file, `${JSON.stringify(settings, null, 2)}\n`);
      written.push(file);
    } catch {
      /* cannot be written: the other place */
    }
  }
  return written;
}
