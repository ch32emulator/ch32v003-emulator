import path from 'node:path';
import { app, BrowserWindow, ipcMain, MessageChannelMain, utilityProcess } from 'electron';
import type { UtilityProcess } from 'electron';
import { EMU_PORT_CHANNEL, SMOKE_RESULT_CHANNEL } from '../shared/ipc';
import type { SmokeResult, UtilityControl } from '../shared/ipc';

const smoke = process.env['EMU_SMOKE'] === '1';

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

function createWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 1100,
    height: 720,
    title: 'CH32V003 emulator',
    show: !smoke,
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      sandbox: true,
      additionalArguments: smoke ? ['--emu-smoke'] : [],
    },
  });
  // Every window gets its own MessagePort into the utility process.
  win.webContents.on('did-finish-load', () => {
    if (!utility) return;
    const { port1, port2 } = new MessageChannelMain();
    const control: UtilityControl = { type: 'attach-port' };
    utility.postMessage(control, [port1]);
    win.webContents.postMessage(EMU_PORT_CHANNEL, null, [port2]);
  });
  const devUrl = process.env['ELECTRON_RENDERER_URL'];
  if (devUrl) void win.loadURL(devUrl);
  else void win.loadFile(path.join(__dirname, '../renderer/index.html'));
  return win;
}

app.on('before-quit', (event) => {
  if (shuttingDown) return;
  shuttingDown = true;
  event.preventDefault();
  void stopUtility().then(() => app.quit());
});
app.on('window-all-closed', () => app.quit());

void app.whenReady().then(() => {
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
  createWindow();
});
