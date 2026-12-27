// The documentation inside the application (M18, ZADANI.md §12.2): the built site (`apps/docs`) is shipped with the application and shown in a window of its
// own, from the files, offline. Links to the outside go to the system browser.
import { existsSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { app, BrowserWindow, dialog, net, protocol, shell } from 'electron';
import { DOCS_ORIGIN, DOCS_SCHEME } from '../shared/ipc';
import { docsFileFor, isDocsUrl, sanitizeDocsPage } from './docsPath';

/** Before the application is ready: the scheme must be standard and secure for a Worker (the live emulator) and `fetch` (the firmware images) to work in the pages. */
export function registerDocsScheme(): void {
  protocol.registerSchemesAsPrivileged([{ scheme: DOCS_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } }]);
}

/**
 * The directory of the built site. The installed application has it in `out/docs` (copied by `scripts/copy-docs.mjs`). In development the output of `apps/docs`
 * comes first: `pnpm dev` does not renew the copy, and an old one lacks the sections the application refers to.
 */
function docsRoot(): string | null {
  const shipped = path.join(__dirname, '../docs');
  const candidates = app.isPackaged ? [shipped] : [path.join(app.getAppPath(), '../docs/.vitepress/dist'), shipped];
  return candidates.find((c) => existsSync(path.join(c, 'index.html'))) ?? null;
}

let handlerInstalled = false;
let docsWindow: BrowserWindow | null = null;

function installHandler(root: string): void {
  if (handlerInstalled) return;
  handlerInstalled = true;
  protocol.handle(DOCS_SCHEME, (request) => {
    const file = docsFileFor(root, new URL(request.url).pathname, existsSync);
    if (file === null) return new Response('not found', { status: 404 });
    return net.fetch(pathToFileURL(file).toString());
  });
}

/** Open (or bring forward) the window of the documentation at `page`. */
export function openDocs(page: unknown): void {
  const root = docsRoot();
  if (root === null) {
    void dialog.showMessageBox({ type: 'info', message: 'The documentation has not been built.', detail: 'Run "pnpm --filter @ch32v003/docs build" and start the application again.' });
    return;
  }
  installHandler(root);
  const url = DOCS_ORIGIN + sanitizeDocsPage(page);
  if (docsWindow !== null && !docsWindow.isDestroyed()) {
    void docsWindow.loadURL(url);
    docsWindow.focus();
    return;
  }
  const win = new BrowserWindow({ width: 1360, height: 900, title: 'CH32V003 emulator: documentation', webPreferences: { contextIsolation: true, sandbox: true } });
  docsWindow = win;
  win.setMenuBarVisibility(false);
  // a link to the outside opens in the system browser, never in this window
  const external = (target: string): void => {
    if (/^https?:\/\//.test(target)) void shell.openExternal(target);
  };
  win.webContents.setWindowOpenHandler(({ url: target }) => {
    if (isDocsUrl(target, DOCS_ORIGIN)) return { action: 'allow' };
    external(target);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (event, target) => {
    if (isDocsUrl(target, DOCS_ORIGIN)) return;
    event.preventDefault();
    external(target);
  });
  win.on('closed', () => {
    docsWindow = null;
  });
  void win.loadURL(url);
}

/**
 * Smoke test of the documentation in the application (`EMU_SMOKE_DOCS=1`, scripts/smoke.mjs): a lesson page is loaded from the files through the scheme of the
 * window, its live emulator (a Web Worker from the same scheme) comes up, runs, and the console shows what the firmware printed.
 */
export async function smokeDocs(): Promise<{ ok: boolean; detail: string }> {
  const root = docsRoot();
  if (root === null) return { ok: false, detail: 'the documentation is not built (pnpm --filter @ch32v003/docs build)' };
  installHandler(root);
  const win = new BrowserWindow({ show: false, webPreferences: { contextIsolation: true, sandbox: true } });
  const js = <T>(code: string): Promise<T> => win.webContents.executeJavaScript(code) as Promise<T>;
  const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
  try {
    await win.loadURL(`${DOCS_ORIGIN}/lessons/01-blink-and-printf`);
    const t0 = Date.now();
    for (;;) {
      const state = await js<string | null>(`document.querySelector('[data-testid="live-emulator"]')?.dataset.state ?? null`);
      if (state === 'ready') break;
      if (state === 'error') return { ok: false, detail: await js<string>(`document.querySelector('[data-testid="live-error"]')?.textContent ?? 'error'`) };
      if (Date.now() - t0 > 30_000) return { ok: false, detail: `the live emulator did not come up (state ${String(state)})` };
      await sleep(200);
    }
    const loadMs = await js<number>('window.__emuLoadMs');
    await js(`document.querySelector('[data-testid="run"]').click()`);
    const t1 = Date.now();
    for (;;) {
      const text = await js<string>(`document.querySelector('[data-testid="console"]')?.textContent ?? ''`);
      if (text.includes('blink 0')) return { ok: true, detail: `lesson page from ${DOCS_SCHEME}: the live emulator came up in ${loadMs} ms and printed "${text.split('\n')[0]}"` };
      if (Date.now() - t1 > 30_000) return { ok: false, detail: `the emulator printed nothing: "${text}"` };
      await sleep(200);
    }
  } finally {
    win.destroy();
  }
}
