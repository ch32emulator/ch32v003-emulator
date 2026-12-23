import { existsSync } from 'node:fs';
import path from 'node:path';
import { app, dialog, shell } from 'electron';
import type { BrowserWindow } from 'electron';

const PROJECT = 'https://github.com/ch32emulator/ch32v003-emulator';

/** `CH32V003 emulator 1.1.0`: the title of the main window. */
export const appTitle = (): string => `CH32V003 emulator ${app.getVersion()}`;

/** Help → About: the version, what this program is and is not, and the licenses. */
export async function showAbout(owner: BrowserWindow | null): Promise<void> {
  // joined by scripts/copy-docs.mjs in a build; not there in development
  const licenses = path.join(app.getAppPath(), 'out/third-party-licenses.txt');
  const shipped = path.join(process.resourcesPath, 'third-party-licenses.txt');
  const file = [shipped, licenses].find((f) => existsSync(f));
  const buttons = ['Close', 'Project page', ...(file === undefined ? [] : ['Licenses of the libraries'])];
  const options = {
    type: 'info' as const,
    title: 'About',
    message: appTitle(),
    detail: `An unofficial emulator of the CH32V003 microcontroller. It is not made, endorsed or supported by WCH, the maker of the chip.

Created with the AI Claude, directed and checked by a human. Test your firmware on real hardware before you rely on it.

MIT License, Copyright © 2026 ch32emulator
Electron ${process.versions.electron}, Chromium ${process.versions.chrome}`,
    buttons,
    defaultId: 0,
    cancelId: 0,
    noLink: true,
  };
  const { response } = owner ? await dialog.showMessageBox(owner, options) : await dialog.showMessageBox(options);
  if (response === 1) void shell.openExternal(PROJECT);
  if (response === 2 && file !== undefined) void shell.openPath(file);
}
