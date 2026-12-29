import { contextBridge, ipcRenderer, webUtils } from 'electron';
import { BOARD_SAVE_DIALOG_CHANNEL, DETACHED_CHANNEL, DETACH_CHIP_CHANNEL, DOCS_OPEN_CHANNEL, EDITOR_DRAFT_CHANNEL, EDITOR_DRAFT_GET_CHANNEL, EDITOR_OPEN_CHANNEL, EDITOR_REQUEST_CHANNEL, EDITOR_SAVED_CHANNEL, EDITOR_SAVE_CHANNEL, EDITOR_STATE_CHANNEL, EMU_PORT_CHANNEL, LESSONS_OPEN_CHANNEL, SETTINGS_CHANGED_CHANNEL, SETTINGS_GET_CHANNEL, SETTINGS_SET_CHANNEL, SMOKE_RESULT_CHANNEL } from '../shared/ipc';
import type { EditorMode, SmokeResult } from '../shared/ipc';
import type { PortReason } from '../shared/guard';

// The preload only forwards the MessagePort to the page (contextIsolation
// forbids handing over ports through contextBridge). The renderer store wraps it.
ipcRenderer.on(EMU_PORT_CHANNEL, (event, reason: PortReason) => {
  window.postMessage(reason === 'new' ? EMU_PORT_CHANNEL : `${EMU_PORT_CHANNEL}:${reason}`, '*', [...event.ports]);
});

contextBridge.exposeInMainWorld('emuHost', {
  smoke: process.argv.includes('--emu-smoke'),
  reportSmoke: (result: SmokeResult) => ipcRenderer.send(SMOKE_RESULT_CHANNEL, result),
  /** Path of a file picked in an <input type=file> (File.path is gone in current Electron). */
  pathForFile: (file: File) => webUtils.getPathForFile(file),
  /** Where to save the board (`Save board…`); null when the user cancels. */
  saveBoardDialog: (title: string, file?: string) => ipcRenderer.invoke(BOARD_SAVE_DIALOG_CHANNEL, title, file) as Promise<string | null>,
  /** The board editor (M29): this window is it (`--emu-editor=edit|new`), or null. */
  editor: (process.argv.find((a) => a.startsWith('--emu-editor='))?.replace('--emu-editor=', '') ?? null) as EditorMode | null,
  openEditor: (mode: EditorMode) => ipcRenderer.send(EDITOR_REQUEST_CHANNEL, mode),
  onEditorOpen: (callback: (mode: EditorMode) => void) => {
    ipcRenderer.on(EDITOR_OPEN_CHANNEL, (_event, mode: EditorMode) => callback(mode));
  },
  setEditorState: (state: { readonly name: string; readonly dirty: boolean }) => ipcRenderer.send(EDITOR_STATE_CHANNEL, state),
  /** The drawing after every step, and the one of this window before it was loaded again (R7); the main process only keeps it. */
  keepDraft: (draft: unknown) => ipcRenderer.send(EDITOR_DRAFT_CHANNEL, draft),
  draft: () => ipcRenderer.invoke(EDITOR_DRAFT_GET_CHANNEL) as Promise<unknown>,
  onEditorSave: (callback: () => void) => {
    ipcRenderer.on(EDITOR_SAVE_CHANNEL, () => callback());
  },
  editorSaved: (ok: boolean) => ipcRenderer.send(EDITOR_SAVED_CHANNEL, ok),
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
    onChange: (callback: (patch: Record<string, unknown>) => void): void => {
      ipcRenderer.on(SETTINGS_CHANGED_CHANNEL, (_event, patch: Record<string, unknown>) => callback(patch));
    },
  },
  /** The window of a chip's panel is opened with `?chip=<id>` (see main/index.ts). */
  panelOf: new URLSearchParams(process.argv.find((a) => a.startsWith('--emu-panel='))?.replace('--emu-panel=', 'chip=') ?? '').get('chip'),
});
