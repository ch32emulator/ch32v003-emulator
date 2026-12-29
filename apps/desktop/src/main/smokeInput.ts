// What the smoke tests of the windows share: the real pointer of Electron and waiting for the page.
import type { BrowserWindow } from 'electron';

export const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/** Wait until the expression is true in the page (or the function here), at most 20 s. */
export async function until(what: string, test: () => Promise<unknown> | unknown): Promise<void> {
  for (let k = 0; k < 200; k++) {
    if (await test()) return;
    await wait(100);
  }
  throw new Error(`timeout: ${what}`);
}
export const js = (win: BrowserWindow, code: string): Promise<unknown> => win.webContents.executeJavaScript(code) as Promise<unknown>;

/** The middle of an element in the window. */
export async function at(win: BrowserWindow, selector: string): Promise<{ x: number; y: number }> {
  const r = (await js(win, `(() => { const e = document.querySelector(${JSON.stringify(selector)}); if (!e) return null; e.scrollIntoView({ block: 'nearest' }); const b = e.getBoundingClientRect(); return { x: Math.round(b.x + b.width / 2), y: Math.round(b.y + b.height / 2) }; })()`)) as { x: number; y: number } | null;
  if (r === null) throw new Error(`${selector} is not in the window`);
  return r;
}
export async function click(win: BrowserWindow, selector: string): Promise<void> {
  const p = await at(win, selector);
  win.webContents.sendInputEvent({ type: 'mouseMove', ...p });
  win.webContents.sendInputEvent({ type: 'mouseDown', ...p, button: 'left', clickCount: 1 });
  win.webContents.sendInputEvent({ type: 'mouseUp', ...p, button: 'left', clickCount: 1 });
  await wait(60);
}
export async function drag(win: BrowserWindow, selector: string, to: { x: number; y: number }): Promise<void> {
  const p = await at(win, selector);
  win.webContents.sendInputEvent({ type: 'mouseMove', ...p });
  win.webContents.sendInputEvent({ type: 'mouseDown', ...p, button: 'left', clickCount: 1 });
  for (let k = 1; k <= 5; k++) win.webContents.sendInputEvent({ type: 'mouseMove', x: Math.round(p.x + ((to.x - p.x) * k) / 5), y: Math.round(p.y + ((to.y - p.y) * k) / 5), button: 'left' });
  win.webContents.sendInputEvent({ type: 'mouseUp', ...to, button: 'left', clickCount: 1 });
  await wait(60);
}
