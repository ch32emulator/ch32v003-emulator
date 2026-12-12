import { contextBridge, ipcRenderer, webUtils } from 'electron';
import { BOARD_SAVE_DIALOG_CHANNEL, DETACHED_CHANNEL, DETACH_CHIP_CHANNEL, DOCS_OPEN_CHANNEL, EMU_PORT_CHANNEL, LESSONS_OPEN_CHANNEL, SETTINGS_GET_CHANNEL, SETTINGS_SET_CHANNEL, SMOKE_RESULT_CHANNEL } from '../shared/ipc';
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
  /** Where to save the board (`Save board…`); null when the user cancels. */
  saveBoardDialog: (title: string) => ipcRenderer.invoke(BOARD_SAVE_DIALOG_CHANNEL, title) as Promise<string | null>,
  detachChip: (chipId: string) => ipcRenderer.send(DETACH_CHIP_CHANNEL, chipId),
  onDetached: (callback: (chipIds: readonly string[]) => void) => {
    ipcRenderer.on(DETACHED_CHANNEL, (_event, ids: readonly string[]) => callback(ids));
  },
  /** A page of the documentation shipped with the application opens in a window of its own. */
  openDocs: (page: string) => ipcRenderer.send(DOCS_OPEN_CHANNEL, page),
  /** The Help menu → Lessons. */
  onOpenLessons: (callback: () => void) => {
    ipcRenderer.on(LESSONS_OPEN_CHANNEL, () => callback());
  },
  /** Settings of the application, kept by the main process in a JSON file next to the application. */
  settings: {
    get: (): Promise<Record<string, unknown>> => ipcRenderer.invoke(SETTINGS_GET_CHANNEL) as Promise<Record<string, unknown>>,
    set: (patch: Record<string, unknown>): void => ipcRenderer.send(SETTINGS_SET_CHANNEL, patch),
  },
  /** The window of a chip's panel is opened with `?chip=<id>` (see main/index.ts). */
  panelOf: new URLSearchParams(process.argv.find((a) => a.startsWith('--emu-panel='))?.replace('--emu-panel=', 'chip=') ?? '').get('chip'),
});
