import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { app, BrowserWindow, dialog, ipcMain, Menu, MessageChannelMain, nativeTheme, shell, utilityProcess } from 'electron';
import type { UtilityProcess } from 'electron';
import { BOARD_SAVE_DIALOG_CHANNEL, DETACHED_CHANNEL, DETACH_CHIP_CHANNEL, DOCS_OPEN_CHANNEL, EMU_PORT_CHANNEL, LESSONS_OPEN_CHANNEL, SETTINGS_GET_CHANNEL, SETTINGS_SET_CHANNEL, SMOKE_RESULT_CHANNEL } from '../shared/ipc';
import type { SmokeResult, UtilityControl } from '../shared/ipc';
import { parseTheme } from '../shared/theme';
import { openDocs, registerDocsScheme, smokeDocs } from './docs';

/**
 * `ch32v003-emulator --board <board.json>`: the installed application as a command for the task of VS Code. The work is done by the same script the
 * repository uses (scripts/emulator.mjs, `resources/cli`), run by this executable as Node.js; no window opens in this process.
 * (Windows has `ch32v003-emulator.cmd` for it: a program with a window has no output in a terminal there.)
 */
const isCommand = app.isPackaged && process.argv.includes('--board');
if (isCommand) {
  const args = process.argv.slice(1).filter((a) => a !== '--no-sandbox');
  if (process.argv.includes('--no-sandbox')) args.push('--no-sandbox=true');
  const child = spawn(process.execPath, [path.join(process.resourcesPath, 'cli', 'emulator.mjs'), ...args], { env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, stdio: 'inherit' });
  child.once('error', (e) => {
    console.error(`emulator: ${e.message}`);
    app.exit(1);
  });
  child.once('exit', (code) => app.exit(code ?? 1));
}

const smoke = process.env['EMU_SMOKE'] === '1';

registerDocsScheme();

// Chromium's sandbox needs unprivileged user namespaces; recent Ubuntu releases
// restrict them via AppArmor. Opt out explicitly (dev / CI only).
if (process.env['EMU_NO_SANDBOX'] === '1') app.commandLine.appendSwitch('no-sandbox');

let utility: UtilityProcess | null = null;
let utilityExit: Promise<number> | null = null;
let shuttingDown = false;

/** The whole board runs in ONE utility process (ZADANI.md §4). */
function startUtility(): UtilityProcess {
  const child = utilityProcess.fork(path.join(__dirname, 'utility.js'), [], {
    serviceName: 'ch32v003-board',
    stdio: 'inherit',
  });
  utilityExit = new Promise((resolve) => child.once('exit', (code) => resolve(code)));
  return child;
}

/** Graceful shutdown (ZADANI.md §3.1 bod 7): ask, wait, then kill. */
async function stopUtility(): Promise<number | null> {
  const child = utility;
  if (!child || !utilityExit) return null;
  utility = null;
  const control: UtilityControl = { type: 'shutdown' };
  child.postMessage(control);
  const timeout = new Promise<null>((resolve) => setTimeout(() => resolve(null), 2000));
  const code = await Promise.race([utilityExit, timeout]);
  if (code === null) {
    child.kill();
    return await utilityExit;
  }
  return code;
}

// Settings of the application (which panels are folded, …): `emulator-settings.json` in the directory of the application (the folder of the
// executable of an installed application, the application folder in development). When that directory cannot be written (an AppImage is read
// only) the file lives in the user data directory of the application instead.
const SETTINGS_FILE = 'emulator-settings.json';
let settings: Record<string, unknown> = {};
let settingsFile: string | null = null;

function settingsCandidates(): string[] {
  const appDir = app.isPackaged ? path.dirname(process.execPath) : app.getAppPath();
  return [path.join(appDir, SETTINGS_FILE), path.join(app.getPath('userData'), SETTINGS_FILE)];
}

function loadSettings(): void {
  const [primary, fallback] = settingsCandidates() as [string, string];
  const file = [primary, fallback].find((f) => existsSync(f));
  settingsFile = file ?? null;
  if (file === undefined) return;
  try {
    const data: unknown = JSON.parse(readFileSync(file, 'utf8'));
    if (typeof data === 'object' && data !== null && !Array.isArray(data)) settings = data as Record<string, unknown>;
  } catch (e) {
    console.error(`settings ${file}: ${e instanceof Error ? e.message : String(e)} (ignored)`);
  }
}

/** The theme the user chose (`theme` in the settings) for every window of the application (shared/theme.ts). */
function applyTheme(): void {
  nativeTheme.themeSource = parseTheme(settings['theme']);
}

function saveSettings(): void {
  const text = JSON.stringify(settings, null, 2) + '\n';
  const order = settingsFile === null ? settingsCandidates() : [settingsFile, ...settingsCandidates().filter((f) => f !== settingsFile)];
  for (const f of order) {
    try {
      mkdirSync(path.dirname(f), { recursive: true });
      writeFileSync(f, text);
      settingsFile = f;
      return;
    } catch {
      /* the next place */
    }
  }
  console.error('settings could not be saved');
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
  const win = createWindow(chipId);
  panelWindows.set(chipId, win);
  // closing the window gives the panel back to the main window
  win.on('closed', () => {
    panelWindows.delete(chipId);
    broadcastDetached();
  });
  win.webContents.on('did-finish-load', broadcastDetached);
}

function createWindow(panelOf?: string): BrowserWindow {
  const win = new BrowserWindow({
    width: panelOf ? 900 : 1100,
    height: 720,
    title: panelOf ? `chip ${panelOf} – CH32V003 emulator` : 'CH32V003 emulator',
    show: !smoke,
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      sandbox: true,
      additionalArguments: [...(smoke ? ['--emu-smoke'] : []), ...(panelOf ? [`--emu-panel=${panelOf}`] : [])],
    },
  });
  if (!panelOf) {
    mainWindow = win;
    // the panels live and die with the main window
    win.on('closed', () => {
      mainWindow = null;
      for (const w of panelWindows.values()) if (!w.isDestroyed()) w.close();
    });
  }
  // Every window gets its own MessagePort into the utility process.
  win.webContents.on('did-finish-load', () => {
    if (!utility) return;
    const { port1, port2 } = new MessageChannelMain();
    const control: UtilityControl = { type: 'attach-port' };
    utility.postMessage(control, [port1]);
    win.webContents.postMessage(EMU_PORT_CHANNEL, null, [port2]);
  });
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
      ],
    },
  ]);
}

app.on('before-quit', (event) => {
  if (shuttingDown) return;
  shuttingDown = true;
  event.preventDefault();
  void stopUtility().then(() => app.quit());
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
  utility = startUtility();
  ipcMain.on(SMOKE_RESULT_CHANNEL, (_event, result: SmokeResult) => {
    void stopUtility().then((code) => {
      const ok = result.ok && code === 0;
      console.log(`SMOKE ${ok ? 'OK' : 'FAIL'}: ${result.detail}; utility exit code ${code}`);
      process.exitCode = ok ? 0 : 1;
      shuttingDown = true;
      app.quit();
    });
  });
  loadSettings();
  applyTheme();
  ipcMain.handle(SETTINGS_GET_CHANNEL, () => settings);
  ipcMain.on(SETTINGS_SET_CHANNEL, (_event, patch: unknown) => {
    if (typeof patch !== 'object' || patch === null || Array.isArray(patch)) return;
    settings = { ...settings, ...(patch as Record<string, unknown>) };
    applyTheme();
    saveSettings();
  });
  ipcMain.on(DOCS_OPEN_CHANNEL, (_event, page: unknown) => openDocs(page));
  ipcMain.handle(BOARD_SAVE_DIALOG_CHANNEL, async (event, title: unknown) => {
    const options = { title: typeof title === 'string' ? title : undefined, defaultPath: 'board.json', filters: [{ name: 'board.json', extensions: ['json'] }] };
    const owner = BrowserWindow.fromWebContents(event.sender);
    const r = owner ? await dialog.showSaveDialog(owner, options) : await dialog.showSaveDialog(options);
    return r.canceled || !r.filePath ? null : r.filePath;
  });
  Menu.setApplicationMenu(buildMenu());
  ipcMain.on(DETACH_CHIP_CHANNEL, (_event, chipId: unknown) => {
    if (typeof chipId === 'string' && chipId.length > 0 && mainWindow) openPanelWindow(chipId);
  });
  createWindow();
});
