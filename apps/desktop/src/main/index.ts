import { spawn } from 'node:child_process';
import path from 'node:path';
import { app, BrowserWindow, dialog, ipcMain, Menu, nativeTheme, screen, shell } from 'electron';
import { BOARD_SAVE_DIALOG_CHANNEL, DETACHED_CHANNEL, DETACH_CHIP_CHANNEL, DOCS_OPEN_CHANNEL, LESSONS_OPEN_CHANNEL, PANEL_VIEW, SETTINGS_CHANGED_CHANNEL, SETTINGS_GET_CHANNEL, SETTINGS_SET_CHANNEL, SMOKE_RESULT_CHANNEL } from '../shared/ipc';
import type { EditorMode, SmokeResult } from '../shared/ipc';
import { parseTheme } from '../shared/theme';
import { appTitle, showAbout } from './about';
import { openDocs, registerDocsScheme, smokeDocs } from './docs';
import { EditorWindow } from './editorWindow';
import { EmulatorProcess } from './emulatorProcess';
import { smokeDrawing } from './smokeDrawing';
import { smokeEditor } from './smokeEditor';
import { smokeGuard } from './smokeGuard';
import { readSettings, writeSettings } from './settingsFile';
import type { SettingsPlaces } from './settingsFile';
import { smokePanels } from './smokePanels';
import { fitPlace, placeOf, placePatch } from './windowPlaces';

/**
 * `ch32v003-emulator --board <board.json>` (the task of VS Code) and `--elf <program>` (Upload of the Arduino IDE): the installed application as a command. The work is done by the same script the
 * repository uses (scripts/emulator.mjs, `resources/cli`), run by this executable as Node.js; no window opens in this process.
 * (Windows has `ch32v003-emulator.cmd` for a terminal, where a program with a window has no output. The Arduino IDE reads the output from a pipe, which works,
 * and a .cmd in a folder with a space would not.)
 */
const isCommand = app.isPackaged && process.argv.some((a) => a === '--board' || a === '--elf');
if (isCommand) {
  const args = process.argv.slice(1).filter((a) => a !== '--no-sandbox');
  if (process.argv.includes('--no-sandbox')) args.push('--no-sandbox=true');
  const child = spawn(process.execPath, [path.join(process.resourcesPath, 'cli', 'emulator.mjs'), ...args], { env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout.on('data', (d) => process.stdout.write(d));
  child.stderr.on('data', (d) => process.stderr.write(d));
  child.once('error', (e) => {
    console.error(`emulator: ${e.message}`);
    app.exit(1);
  });
  // (the end of both pipes, and what was written has left this process)
  child.once('close', (code) => process.stdout.write('', () => process.stderr.write('', () => app.exit(code ?? 1))));
}

const smoke = process.env['EMU_SMOKE'] === '1';

registerDocsScheme();

// Chromium's sandbox needs unprivileged user namespaces; recent Ubuntu releases
// restrict them via AppArmor. Opt out explicitly (dev / CI only).
if (process.env['EMU_NO_SANDBOX'] === '1') app.commandLine.appendSwitch('no-sandbox');

let shuttingDown = false;
/** The whole board runs in ONE utility process (ZADANI.md §4). */
const emulator = new EmulatorProcess(() => mainWindow);

let settings: Record<string, unknown> = {};
/** What is chosen in the panels of the chips (`PANEL_VIEW`): shared by the windows, not saved. */
let panelViews: Record<string, unknown> = {};

/** `EMU_SETTINGS_DIR`: the smoke tests keep their settings apart from those of the user. */
const settingsPlaces = (): SettingsPlaces => {
  const own = process.env['EMU_SETTINGS_DIR'];
  if (own) return { appDir: own, userData: own, installed: false };
  return { appDir: app.isPackaged ? path.dirname(process.execPath) : app.getAppPath(), userData: app.getPath('userData'), installed: app.isPackaged };
};

function saveSettings(patch: Readonly<Record<string, unknown>>): void {
  settings = { ...settings, ...patch };
  if (writeSettings(settingsPlaces(), settings).length === 0) console.error('settings could not be saved');
}

/** The theme the user chose (`theme` in the settings) for every window of the application (shared/theme.ts). */
function applyTheme(): void {
  nativeTheme.themeSource = parseTheme(settings['theme']);
}

/** Windows of detached chip panels (ZADANI.md §4, §12): one `BrowserWindow` per chip, its own MessagePort into the utility process. */
const panelWindows = new Map<string, BrowserWindow>();
let mainWindow: BrowserWindow | null = null;

function broadcastDetached(): void {
  const ids = [...panelWindows.keys()];
  for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed()) w.webContents.send(DETACHED_CHANNEL, ids);
}

function openPanelWindow(chipId: string): void {
  const existing = panelWindows.get(chipId);
  if (existing && !existing.isDestroyed()) {
    existing.focus();
    return;
  }
  const win = createWindow({ panelOf: chipId });
  panelWindows.set(chipId, win);
  rememberPlace(win, chipId);
  // closing the window gives the panel back to the main window
  win.on('closed', () => {
    panelWindows.delete(chipId);
    broadcastDetached();
  });
  win.webContents.on('did-finish-load', broadcastDetached);
}

/** Keep where the window of a chip is (M35): a moment after it was moved, so that a crash does not lose it, and when it closes. */
function rememberPlace(win: BrowserWindow, chipId: string): void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const save = (): void => {
    clearTimeout(timer);
    if (win.isDestroyed() || win.isMinimized()) return;
    const patch = placePatch(settings, chipId, { ...win.getNormalBounds(), maximized: win.isMaximized() });
    if (patch !== null) saveSettings(patch);
  };
  const later = (): void => {
    clearTimeout(timer);
    timer = setTimeout(save, 500);
  };
  win.on('move', later);
  win.on('resize', later);
  win.on('close', save);
  win.on('closed', () => clearTimeout(timer));
}

/** The board editor (M29). */
const editor = new EditorWindow((mode) => createWindow({ editor: mode }));

function createWindow({ panelOf, editor: editorMode }: { readonly panelOf?: string; readonly editor?: EditorMode } = {}): BrowserWindow {
  const place = panelOf ? placeOf(settings, panelOf) : null;
  const win = new BrowserWindow({
    width: panelOf ? 900 : editorMode ? 1280 : 1100,
    height: editorMode ? 800 : 720,
    ...(place ? fitPlace(place, screen.getAllDisplays().map((d) => d.workArea), screen.getPrimaryDisplay().workArea) : {}),
    title: panelOf ? `chip ${panelOf} – CH32V003 emulator` : appTitle(),
    // Windows takes the icon from the program, Linux from the window (an AppImage has no menu entry to take it from)
    ...(process.platform === 'linux' && app.isPackaged ? { icon: path.join(process.resourcesPath, 'icon.png') } : {}),
    show: !smoke,
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      sandbox: true,
      additionalArguments: [...(smoke ? ['--emu-smoke'] : []), ...(panelOf ? [`--emu-panel=${panelOf}`] : []), ...(editorMode ? [`--emu-editor=${editorMode}`] : [])],
    },
  });
  if (place?.maximized) win.maximize();
  win.on('page-title-updated', (event) => event.preventDefault()); // the page has one title for every window
  if (!panelOf && !editorMode) {
    mainWindow = win;
    // the editor closes with the main window, after a question about its changes
    win.on('close', (event) => {
      if (!editor.hasChanges) return;
      event.preventDefault();
      void editor.mayClose().then((yes) => {
        if (yes && !win.isDestroyed()) win.close();
      });
    });
    // every other window (panels, the documentation) lives and dies with the main window: one that stayed would keep the application running without
    // a board to show, and its GDB servers would hold the ports of the application that is started next
    win.on('closed', () => {
      mainWindow = null;
      editor.close();
      for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed()) w.close();
    });
  }
  emulator.add(win);
  win.webContents.on('did-finish-load', broadcastDetached);
  // links of the lessons and of the documentation open in the system browser, never in the window of the emulator (ZADANI.md §12.2)
  const external = (url: string): void => {
    if (/^https?:\/\//.test(url)) void shell.openExternal(url);
  };
  win.webContents.setWindowOpenHandler(({ url }) => {
    external(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (event, url) => {
    if (new URL(url).origin === new URL(win.webContents.getURL()).origin && url.split('#')[0] === win.webContents.getURL().split('#')[0]) return;
    event.preventDefault();
    external(url);
  });
  const devUrl = process.env['ELECTRON_RENDERER_URL'];
  if (devUrl) void win.loadURL(devUrl);
  else void win.loadFile(path.join(__dirname, '../renderer/index.html'));
  return win;
}

/** The menu: the standard menus of the platform and Help (the lessons and the documentation shipped with the application, M17, M18). */
function buildMenu(): Menu {
  return Menu.buildFromTemplate([
    { role: 'fileMenu' },
    { role: 'editMenu' },
    { role: 'viewMenu' },
    { role: 'windowMenu' },
    {
      role: 'help',
      submenu: [
        { label: 'Lessons', click: () => mainWindow?.webContents.send(LESSONS_OPEN_CHANNEL) },
        { label: 'Documentation', accelerator: 'F1', click: () => openDocs('/') },
        { type: 'separator' },
        { label: 'About', click: () => void showAbout(mainWindow) },
      ],
    },
  ]);
}

app.on('before-quit', (event) => {
  if (shuttingDown) return;
  event.preventDefault();
  // the question about the changes in the editor comes first: saving needs the utility process
  void editor.mayClose().then((yes) => {
    if (!yes || shuttingDown) return;
    shuttingDown = true;
    void emulator.stop().then(() => {
      app.quit();
      // a page that does not answer does not let its window close either
      setTimeout(() => app.exit(Number(process.exitCode ?? 0)), 2000);
    });
  });
});
app.on('window-all-closed', () => app.quit());

void app.whenReady().then(() => {
  if (isCommand) return;
  if (process.env['EMU_SMOKE_DOCS'] === '1') {
    // smoke test of the documentation in the application: no board, no utility process
    void smokeDocs().then((r) => {
      console.log(`SMOKE DOCS ${r.ok ? 'OK' : 'FAIL'}: ${r.detail}`);
      shuttingDown = true;
      app.exit(r.ok ? 0 : 1);
    });
    return;
  }
  emulator.start();
  ipcMain.on(SMOKE_RESULT_CHANNEL, (_event, result: SmokeResult) => {
    void emulator.stop().then((code) => {
      const ok = result.ok && code === 0;
      console.log(`SMOKE ${ok ? 'OK' : 'FAIL'}: ${result.detail}; utility exit code ${code}`);
      process.exitCode = ok ? 0 : 1;
      shuttingDown = true;
      app.quit();
    });
  });
  settings = readSettings(settingsPlaces());
  applyTheme();
  ipcMain.handle(SETTINGS_GET_CHANNEL, () => ({ ...settings, ...panelViews }));
  ipcMain.on(SETTINGS_SET_CHANNEL, (event, patch: unknown) => {
    if (typeof patch !== 'object' || patch === null || Array.isArray(patch)) return;
    const entries = Object.entries(patch);
    const saved = entries.filter(([key]) => !key.startsWith(PANEL_VIEW));
    panelViews = { ...panelViews, ...Object.fromEntries(entries.filter(([key]) => key.startsWith(PANEL_VIEW))) };
    if (saved.length > 0) saveSettings(Object.fromEntries(saved));
    applyTheme();
    const news = Object.fromEntries(entries.filter(([, value]) => value !== null)); // null: every window forgets for itself (stores/settings.ts)
    for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed() && w.webContents !== event.sender) w.webContents.send(SETTINGS_CHANGED_CHANNEL, news);
  });
  ipcMain.on(DOCS_OPEN_CHANNEL, (_event, page: unknown) => openDocs(page));
  ipcMain.handle(BOARD_SAVE_DIALOG_CHANNEL, async (event, title: unknown, file: unknown) => {
    const options = { title: typeof title === 'string' ? title : undefined, defaultPath: typeof file === 'string' && file !== '' ? file : 'board.json', filters: [{ name: 'board.json', extensions: ['json'] }] };
    const owner = BrowserWindow.fromWebContents(event.sender);
    const r = owner ? await dialog.showSaveDialog(owner, options) : await dialog.showSaveDialog(options);
    return r.canceled || !r.filePath ? null : r.filePath;
  });
  Menu.setApplicationMenu(buildMenu());
  ipcMain.on(DETACH_CHIP_CHANNEL, (_event, chipId: unknown) => {
    if (typeof chipId === 'string' && chipId.length > 0 && mainWindow) openPanelWindow(chipId);
  });
  editor.listen();
  const main = createWindow();
  if (process.env['EMU_SMOKE_GUARD'] === '1') {
    // smoke test of what happens when a window or the emulator stops working (M34)
    void smokeGuard(main, emulator, () => editor.window).then((r) => {
      console.log(`SMOKE GUARD ${r.ok ? 'OK' : 'FAIL'}: ${r.detail}`);
      process.exitCode = r.ok ? 0 : 1;
      editor.close();
      // the last check is the caller's: the application ends although its window does not answer
      void main.webContents.executeJavaScript('for (;;);').catch(() => undefined);
      setTimeout(() => app.quit(), 200);
    });
  }
  const panelsSmoke = process.env['EMU_SMOKE_PANELS'];
  if (panelsSmoke) {
    // smoke test of the panels of a chip and of its own window (M35)
    void smokePanels(main, panelsSmoke, (chipId) => panelWindows.get(chipId) ?? null).then((r) => {
      console.log(`SMOKE PANELS ${r.ok ? 'OK' : 'FAIL'}: ${r.detail}`);
      process.exitCode = r.ok ? 0 : 1;
      app.quit();
    });
  }
  if (process.env['EMU_SMOKE_DRAWING'] === '1') {
    // smoke test of the drawing in the Board panel (M36)
    void smokeDrawing(main, 'sw1', 'green').then((r) => {
      console.log(`SMOKE DRAWING ${r.ok ? 'OK' : 'FAIL'}: ${r.detail}`);
      process.exitCode = r.ok ? 0 : 1;
      app.quit();
    });
  }
  const editorSmoke = process.env['EMU_SMOKE_EDITOR'];
  if (editorSmoke) {
    // smoke test of the board editor with this firmware
    void smokeEditor(main, editorSmoke, () => editor.window).then((r) => {
      console.log(`SMOKE EDITOR ${r.ok ? 'OK' : 'FAIL'}: ${r.detail}`);
      process.exitCode = r.ok ? 0 : 1;
      editor.close();
      app.quit();
    });
  }
});
