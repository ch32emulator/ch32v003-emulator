// The process with the board and what happens when a part of the application stops working (faze/F13-ochrana-pred-zahlcenim.md, M34). The main process
// asks the emulator every second whether it is alive; the emulator says when a window does not answer (Electron's `unresponsive` does not come on its
// own, tried with Electron 45). The board survives a window that is loaded again. An emulator that is started again builds the same board (R6).
import path from 'node:path';
import { MessageChannelMain, app, dialog, utilityProcess } from 'electron';
import type { BrowserWindow, MessageBoxOptions, UtilityProcess } from 'electron';
import { ASK_AGAIN_MS, LOOK_MS, STUCK_MS, Silence } from '../shared/guard';
import type { FromEmulator, KeptBoard, PortReason } from '../shared/guard';
import { guardText as T } from '../shared/guardText';
import { EMU_PORT_CHANNEL } from '../shared/ipc';
import type { UtilityControl } from '../shared/ipc';

/** How long a process may take to end when it is asked to (ms). */
const END_MS = 2000;
/** A process that ends sooner than this after its start has not started properly (ms). */
const EARLY_MS = 5000;

const now = (): number => performance.now();
const wait = (ms: number): Promise<null> => new Promise((resolve) => setTimeout(() => resolve(null), ms));

/** A question of the system that is open; it closes by itself when what it asks about works again. */
class Question {
  private open: AbortController | null = null;
  private notBefore = 0;

  /** Ask, unless it is asked already or "Wait" was the answer a moment ago. Resolves to true when the user wants the part started again. */
  async ask(owner: BrowserWindow | null, options: Pick<MessageBoxOptions, 'message' | 'detail'>, again: string): Promise<boolean> {
    if (this.open !== null || now() < this.notBefore) return false;
    const open = new AbortController();
    this.open = open;
    const all: MessageBoxOptions = { type: 'warning', title: app.name, ...options, buttons: [T.wait, again], defaultId: 0, cancelId: 0, noLink: true, signal: open.signal };
    const { response } = await (owner !== null ? dialog.showMessageBox(owner, all) : dialog.showMessageBox(all));
    this.open = null;
    if (open.signal.aborted) return false;
    this.notBefore = now() + ASK_AGAIN_MS;
    return response === 1;
  }

  /** It works again. */
  close(): void {
    this.open?.abort();
    this.notBefore = 0;
  }
}

interface Guarded {
  readonly win: BrowserWindow;
  readonly question: Question;
  stuck: boolean;
  /** Its process is being ended by us, or the user is asked what to do after it has ended. */
  ending: boolean;
  /** What the next page of the window is told. */
  reason: PortReason;
}

export class EmulatorProcess {
  private child: UtilityProcess | null = null;
  private ended: Promise<number> = Promise.resolve(0);
  private startedAt = 0;
  private alive = false;
  /** How many times in a row the process ended right after its start. */
  private failures = 0;
  private kept: KeptBoard | null = null;
  private silence = new Silence(0);
  private question = new Question();
  private readonly windows = new Map<number, Guarded>();
  private timer: ReturnType<typeof setInterval> | null = null;

  /** `main`: the window the questions about the emulator belong to. */
  constructor(private readonly main: () => BrowserWindow | null) {}

  start(): void {
    this.fork({ ...process.env });
    this.timer = setInterval(() => this.look(), LOOK_MS);
  }

  private fork(env: NodeJS.ProcessEnv): void {
    const child = utilityProcess.fork(path.join(__dirname, 'utility.js'), [], { serviceName: 'ch32v003-board', stdio: 'inherit', env });
    this.child = child;
    this.alive = false;
    this.startedAt = now();
    this.silence = new Silence(now());
    child.on('message', (message: FromEmulator) => {
      if (child === this.child) this.onMessage(message);
    });
    this.ended = new Promise((resolve) =>
      child.once('exit', (code) => {
        resolve(code);
        if (child === this.child) this.startAgain();
      }),
    );
  }

  private send(control: UtilityControl): void {
    this.child?.postMessage(control);
  }

  /** Graceful shutdown (ZADANI.md §3.1 bod 7): ask, wait, then kill. */
  async stop(): Promise<number | null> {
    const { child, ended } = this;
    if (this.timer !== null) clearInterval(this.timer);
    this.timer = null;
    this.question.close();
    if (!child) return null;
    this.send({ type: 'shutdown' });
    this.child = null; // its end is expected
    return (await Promise.race([ended, wait(END_MS)])) ?? (await this.kill(child, ended));
  }

  /** End a process that does not listen. On Linux `kill()` is SIGTERM: enough for an endless loop, not for a process that is stopped. */
  private async kill(child: UtilityProcess, ended: Promise<number>): Promise<number> {
    const { pid } = child;
    child.kill();
    const code = await Promise.race([ended, wait(END_MS)]);
    if (code !== null) return code;
    if (pid !== undefined) process.kill(pid, 'SIGKILL');
    return ended;
  }

  // ------------------------------------------------------------ windows

  /** A window with its own MessagePort into the emulator; every page it loads gets a new one. */
  add(win: BrowserWindow): void {
    const { id } = win;
    const w: Guarded = { win, question: new Question(), stuck: false, ending: false, reason: 'new' };
    this.windows.set(id, w);
    win.webContents.on('did-finish-load', () => {
      w.stuck = false;
      this.connect(w, w.reason);
      w.reason = 'new';
    });
    win.webContents.on('render-process-gone', (_event, { reason }) => {
      if (!w.ending && reason !== 'clean-exit') void this.windowGone(w);
    });
    win.on('closed', () => {
      w.question.close();
      this.windows.delete(id);
    });
  }

  private connect(w: Guarded, reason: PortReason): void {
    if (!this.child) return;
    const { port1, port2 } = new MessageChannelMain();
    this.child.postMessage({ type: 'attach-port', window: w.win.id } satisfies UtilityControl, [port1]);
    w.win.webContents.postMessage(EMU_PORT_CHANNEL, reason, [port2]);
  }

  /** End the process of the page and load it again; `reload()` does nothing before the process has really ended. */
  private async reload(w: Guarded): Promise<void> {
    const { webContents } = w.win;
    if (!webContents.isCrashed()) {
      w.ending = true;
      const gone = new Promise((resolve) => webContents.once('render-process-gone', resolve));
      webContents.forcefullyCrashRenderer();
      await gone;
      w.ending = false;
    }
    if (w.win.isDestroyed()) return;
    w.reason = 'reloaded';
    webContents.reload();
  }

  /** The process of a page has ended by itself (a crash, no memory left): the window is empty. */
  private async windowGone(w: Guarded): Promise<void> {
    w.question.close();
    const { response } = await dialog.showMessageBox(w.win, { type: 'warning', title: app.name, message: T.windowGone, detail: T.windowGoneDetail, buttons: [T.reload, T.closeWindow], defaultId: 0, cancelId: 0, noLink: true });
    if (w.win.isDestroyed()) return;
    if (response === 0) await this.reload(w);
    else w.win.destroy();
  }

  // ------------------------------------------------------------ watching

  private onMessage(message: FromEmulator): void {
    if (message.type === 'guard-alive') {
      this.alive = true;
      this.silence.answered();
      this.question.close();
    } else if (message.type === 'guard-kept') this.kept = message.kept;
    else {
      const w = this.windows.get(message.window);
      if (w === undefined) return;
      w.stuck = message.stuck;
      if (!w.stuck) w.question.close();
    }
  }

  private look(): void {
    this.send({ type: 'guard-ping' });
    if (this.silence.look(now()) >= STUCK_MS) return void this.emulatorStuck();
    for (const w of this.windows.values()) {
      // nobody looks at a window that is hidden; it is asked about when it is shown
      if (w.stuck && !w.ending && w.win.isVisible() && !w.win.isMinimized()) void this.windowStuck(w);
    }
  }

  private async windowStuck(w: Guarded): Promise<void> {
    const yes = await w.question.ask(w.win, { message: T.windowStuck, detail: T.windowStuckDetail }, T.reload);
    if (yes && w.stuck && !w.win.isDestroyed()) await this.reload(w);
  }

  private async emulatorStuck(): Promise<void> {
    const { child } = this;
    const yes = await this.question.ask(this.main(), { message: T.emulatorStuck, detail: T.emulatorStuckDetail }, T.restart);
    if (yes && child !== null && child === this.child) await this.kill(child, this.ended); // a new one starts when it has ended
  }

  /** The process has ended and nobody wanted it to, or the user did because it was stuck: a new one with the same board (R6). */
  private startAgain(): void {
    this.child = null;
    this.question.close();
    this.question = new Question();
    this.failures = this.alive && now() - this.startedAt > EARLY_MS ? 0 : this.failures + 1;
    if (this.failures > 2) {
      dialog.showErrorBox(T.emulatorFails, T.emulatorFailsDetail);
      app.exit(1);
      return;
    }
    // it may be the board that ends it: the second time it starts without one
    if (this.failures === 2) this.kept = null;
    const { kept } = this;
    const env = { ...process.env };
    delete env['EMU_BOARD'];
    delete env['EMU_ELF'];
    delete env['EMU_SERIAL_MONITOR'];
    this.fork(env);
    if (kept !== null) this.send({ type: 'guard-restore', kept });
    for (const w of this.windows.values()) if (!w.win.webContents.isLoading() && !w.win.webContents.isCrashed()) this.connect(w, kept !== null ? 'restarted' : 'lost');
  }

  /** For the smoke test: an endless loop in the emulator. */
  hang(): void {
    this.send({ type: 'guard-hang' });
  }

  /** For the smoke test: the process id. */
  get pid(): number | undefined {
    return this.child?.pid;
  }
}
