import { contextBridge, ipcRenderer, webUtils } from 'electron';
import { EMU_PORT_CHANNEL, SMOKE_RESULT_CHANNEL } from '../shared/ipc';
import type { SmokeResult } from '../shared/ipc';

// The preload only forwards the MessagePort to the page (contextIsolation
// forbids handing over ports through contextBridge). The renderer store wraps it.
ipcRenderer.on(EMU_PORT_CHANNEL, (event) => {
  window.postMessage(EMU_PORT_CHANNEL, '*', [...event.ports]);
});

contextBridge.exposeInMainWorld('emuHost', {
  smoke: process.argv.includes('--emu-smoke'),
  reportSmoke: (result: SmokeResult) => ipcRenderer.send(SMOKE_RESULT_CHANNEL, result),
  /** Path of a file picked in an <input type=file> (File.path is gone in current Electron). */
  pathForFile: (file: File) => webUtils.getPathForFile(file),
});
