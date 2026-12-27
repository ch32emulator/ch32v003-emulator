// The window of the board editor (faze/F12-editor-desky.md, M29): there is one, it closes with the main window, and changes that are not saved are
// asked about before it closes. The page tells its name and whether it has changes; saving is done by the page.
import { dialog, ipcMain } from 'electron';
import type { BrowserWindow } from 'electron';
import { EDITOR_DRAFT_CHANNEL, EDITOR_DRAFT_GET_CHANNEL, EDITOR_OPEN_CHANNEL, EDITOR_REQUEST_CHANNEL, EDITOR_SAVED_CHANNEL, EDITOR_SAVE_CHANNEL, EDITOR_STATE_CHANNEL } from '../shared/ipc';
import type { EditorMode } from '../shared/ipc';
import { editorText as T } from '../shared/editorText';

export class EditorWindow {
  private win: BrowserWindow | null = null;
  private state = { name: '', dirty: false };
  /** The drawing as the page has sent it last: a page that is loaded again gets it back (R7). */
  private draft: unknown = null;
  /** The question that is open (or the saving after it): a second attempt to close waits for the same answer. */
  private asking: Promise<boolean> | null = null;
  /** The user has answered: the window closes without another question. */
  private closing = false;

  constructor(private readonly create: (mode: EditorMode) => BrowserWindow) {}

  /** Answer the messages of the windows. */
  listen(): void {
    this.listenForDraft();
    ipcMain.on(EDITOR_REQUEST_CHANNEL, (_event, mode: unknown) => {
      if (mode === 'edit' || mode === 'new') this.open(mode);
    });
    ipcMain.on(EDITOR_STATE_CHANNEL, (event, state: unknown) => {
      if (this.win === null || event.sender !== this.win.webContents || typeof state !== 'object' || state === null) return;
      const { name, dirty } = state as { name?: unknown; dirty?: unknown };
      this.state = { name: typeof name === 'string' ? name : '', dirty: dirty === true };
      this.win.setTitle(T.title(this.state.name, this.state.dirty));
    });
  }

  private listenForDraft(): void {
    ipcMain.on(EDITOR_DRAFT_CHANNEL, (event, draft: unknown) => {
      if (event.sender === this.win?.webContents) this.draft = draft;
    });
    ipcMain.handle(EDITOR_DRAFT_GET_CHANNEL, (event) => (event.sender === this.win?.webContents ? this.draft : null));
  }

  open(mode: EditorMode): void {
    if (this.win !== null && !this.win.isDestroyed()) {
      if (this.win.isMinimized()) this.win.restore();
      this.win.focus();
      this.win.webContents.send(EDITOR_OPEN_CHANNEL, mode);
      return;
    }
    const win = this.create(mode);
    this.win = win;
    this.draft = null;
    this.closing = false;
    this.state = { name: '', dirty: false };
    win.on('close', (event) => {
      if (this.closing || !this.state.dirty) return;
      event.preventDefault();
      void this.mayClose().then((yes) => {
        if (yes && !win.isDestroyed()) win.close();
      });
    });
    // the page keeps itself from being unloaded while it has changes (View → Reload would lose them); an answered question lets it go
    win.webContents.on('will-prevent-unload', (event) => {
      if (this.closing) event.preventDefault();
    });
    win.on('closed', () => {
      this.win = null;
      this.draft = null;
      this.state = { name: '', dirty: false };
    });
  }

  get window(): BrowserWindow | null {
    return this.win;
  }

  get hasChanges(): boolean {
    return this.win !== null && !this.closing && this.state.dirty;
  }

  /** May the window close? Asks about changes and saves them when the user wants it. */
  mayClose(): Promise<boolean> {
    if (!this.hasChanges) return Promise.resolve(true);
    this.asking ??= this.ask().finally(() => (this.asking = null));
    return this.asking;
  }

  private async ask(): Promise<boolean> {
    const win = this.win!;
    win.show();
    const { response } = await dialog.showMessageBox(win, { type: 'question', title: this.state.name, message: T.discard, buttons: [T.save, T.dontSave, T.cancel], defaultId: 0, cancelId: 2, noLink: true });
    if (response === 2) return false;
    if (response === 0 && !(await this.save(win))) return false;
    this.closing = true;
    return true;
  }

  /** The page saves the board (and asks where, when it has no file yet); false when the user gave up or it failed. */
  private save(win: BrowserWindow): Promise<boolean> {
    return new Promise((resolve) => {
      const done = (ok: boolean): void => {
        ipcMain.off(EDITOR_SAVED_CHANNEL, answer);
        win.off('closed', gone);
        resolve(ok);
      };
      const answer = (event: Electron.IpcMainEvent, ok: unknown): void => {
        if (event.sender === win.webContents) done(ok === true);
      };
      const gone = (): void => done(true);
      ipcMain.on(EDITOR_SAVED_CHANNEL, answer);
      win.once('closed', gone);
      win.webContents.send(EDITOR_SAVE_CHANNEL);
    });
  }

  /** The main window is gone: so is the editor. */
  close(): void {
    this.closing = true;
    if (this.win !== null && !this.win.isDestroyed()) this.win.close();
  }
}
