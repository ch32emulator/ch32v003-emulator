// Smoke test of the window of the board editor (EMU_SMOKE_EDITOR=1, scripts/smoke.mjs; faze/F12-editor-desky.md, M29): the real windows and the real
// pointer of Electron. A board is drawn from nothing, applied and run; then the window is closed with changes and saves them.
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { dialog } from 'electron';
import type { BrowserWindow } from 'electron';
import type { SmokeResult } from '../shared/ipc';

const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/** Wait until the expression is true in the page (or the function here), at most 20 s. */
async function until(what: string, test: () => Promise<unknown> | unknown): Promise<void> {
  for (let k = 0; k < 200; k++) {
    if (await test()) return;
    await wait(100);
  }
  throw new Error(`timeout: ${what}`);
}
const js = (win: BrowserWindow, code: string): Promise<unknown> => win.webContents.executeJavaScript(code) as Promise<unknown>;

/** The middle of an element in the window. */
async function at(win: BrowserWindow, selector: string): Promise<{ x: number; y: number }> {
  const r = (await js(win, `(() => { const e = document.querySelector(${JSON.stringify(selector)}); if (!e) return null; e.scrollIntoView({ block: 'nearest' }); const b = e.getBoundingClientRect(); return { x: Math.round(b.x + b.width / 2), y: Math.round(b.y + b.height / 2) }; })()`)) as { x: number; y: number } | null;
  if (r === null) throw new Error(`${selector} is not in the window`);
  return r;
}
async function click(win: BrowserWindow, selector: string): Promise<void> {
  const p = await at(win, selector);
  win.webContents.sendInputEvent({ type: 'mouseMove', ...p });
  win.webContents.sendInputEvent({ type: 'mouseDown', ...p, button: 'left', clickCount: 1 });
  win.webContents.sendInputEvent({ type: 'mouseUp', ...p, button: 'left', clickCount: 1 });
  await wait(60);
}
async function drag(win: BrowserWindow, selector: string, to: { x: number; y: number }): Promise<void> {
  const p = await at(win, selector);
  win.webContents.sendInputEvent({ type: 'mouseMove', ...p });
  win.webContents.sendInputEvent({ type: 'mouseDown', ...p, button: 'left', clickCount: 1 });
  for (let k = 1; k <= 5; k++) win.webContents.sendInputEvent({ type: 'mouseMove', x: Math.round(p.x + ((to.x - p.x) * k) / 5), y: Math.round(p.y + ((to.y - p.y) * k) / 5), button: 'left' });
  win.webContents.sendInputEvent({ type: 'mouseUp', ...to, button: 'left', clickCount: 1 });
  await wait(60);
}

/** `firmware`: an ELF that blinks an LED on PD6; `editorOf` gives the window of the editor while it is open. */
export async function smokeEditor(main: BrowserWindow, firmware: string, editorOf: () => BrowserWindow | null): Promise<SmokeResult> {
  const dir = mkdtempSync(path.join(tmpdir(), 'ch32-smoke-'));
  const file = path.join(dir, 'drawn.json');
  const real = { save: dialog.showSaveDialog, ask: dialog.showMessageBox };
  let questions = 0;
  /** The button the user presses in the question about the changes: 0 Save, 1 Don't save, 2 Cancel. */
  let answer = 0;
  try {
    // the dialogs of the system cannot be clicked from here: they answer as a user would
    dialog.showSaveDialog = (() => Promise.resolve({ canceled: false, filePath: file })) as typeof dialog.showSaveDialog;
    dialog.showMessageBox = (() => (questions++, Promise.resolve({ response: answer, checkboxChecked: false }))) as unknown as typeof dialog.showMessageBox;
    await until('the board in the main window', () => js(main, `document.querySelector('[data-testid=new-board]')?.disabled === false`));
    await click(main, '[data-testid=new-board]');
    await until('the window of the editor', () => editorOf() !== null);
    const win = editorOf()!;
    await until('the drawing', () => js(win, `document.querySelector('[data-pin="chip0.PD6"]') !== null`));
    if ((await js(win, `typeof require + typeof process`)) !== 'undefinedundefined') throw new Error('the page of the editor has access to Node.js');
    for (const [type, id, x, y] of [['resistor', 'r1', 400, 150], ['led', 'led1', 400, 300], ['gnd', 'gnd1', 300, 450]] as const) {
      await click(win, `[data-part-type=${type}]`);
      await until(id, () => js(win, `document.querySelector('[data-part=${id}]') !== null`));
      await drag(win, `[data-part=${id}] .lines`, { x, y });
    }
    for (const [a, b] of [['chip0.PD6', 'r1.b'], ['r1.a', 'led1.a'], ['led1.k', 'gnd1.p']] as const) {
      await click(win, `[data-pin="${a}"]`);
      await click(win, `[data-pin="${b}"]`);
    }
    await until('three wires', async () => (await js(win, `document.querySelectorAll('[data-wire]').length`)) === 3);
    await click(win, '[data-part=chip0] .body');
    const elf = readFileSync(firmware).toString('base64');
    await js(win, `(() => { const t = new DataTransfer(); t.items.add(new File([Uint8Array.from(atob('${elf}'), (c) => c.charCodeAt(0))], 'blink.elf')); const i = document.querySelector('[data-testid=editor-elf-input]'); i.files = t.files; i.dispatchEvent(new Event('change', { bubbles: true })); })()`);
    await until('the program', () => js(win, `document.querySelector('[data-testid=editor-program]')?.textContent === 'blink.elf'`));
    await click(win, '[data-testid=editor-apply]');
    await until('the LED in the main window', () => js(main, `document.querySelector('[data-component=led1]') !== null`));
    await js(main, `document.querySelector('[data-testid=run]').click()`);
    const duty = `Number(document.querySelector('[data-component=led1] [data-testid=led]')?.dataset.duty)`;
    await until('the LED is lit', () => js(main, `${duty} > 0.9`));
    await until('the LED is dark', () => js(main, `${duty} < 0.1`));
    if (!win.getTitle().startsWith('●')) throw new Error(`the title does not show the changes: ${win.getTitle()}`);
    // closing asks (the answer is Save), writes the file and closes
    win.close();
    await until('the editor is closed', () => editorOf() === null);
    if (questions !== 1 || !existsSync(file)) throw new Error(`closing with changes: ${questions} questions, file ${existsSync(file) ? 'written' : 'missing'}`);
    const board = JSON.parse(readFileSync(file, 'utf8')) as { nets: unknown[]; chips: Array<{ firmware?: string }> };
    if (board.nets.length !== 3 || board.chips[0]?.firmware === undefined || !existsSync(path.join(dir, board.chips[0].firmware))) throw new Error(`the saved board is not whole: ${JSON.stringify(board)}`);
    // and the board that runs opens again, now with its file and without changes
    await click(main, '[data-testid=edit-board]');
    await until('the editor again', () => editorOf() !== null);
    const again = editorOf()!;
    await until('the same drawing', async () => (await js(again, `document.querySelectorAll('[data-wire]').length`)) === 3);
    await until('its title', () => again.getTitle().startsWith('drawn.json'));
    // closing the main window with changes in the editor: Cancel keeps both windows, Don't save lets the editor go
    await click(again, '[data-part-type=gnd]');
    await until('the change', () => again.getTitle().startsWith('●'));
    answer = 2;
    main.close();
    await until('the question of the main window', () => questions === 2);
    await wait(300);
    if (main.isDestroyed() || editorOf() === null) throw new Error('Cancel closed a window');
    answer = 1;
    again.close();
    await until('the editor closed without saving', () => editorOf() === null);
    if (readFileSync(file, 'utf8').includes('gnd2')) throw new Error("Don't save has saved the board");
    return { ok: true, detail: 'a board drawn, applied, run, saved on closing, opened again; Cancel and Don\'t save do what they say' };
  } catch (e) {
    // EMU_SMOKE_SHOT=<file.png>: how the window looked when it failed
    const shot = process.env['EMU_SMOKE_SHOT'];
    if (shot) writeFileSync(shot, (await (editorOf() ?? main).webContents.capturePage()).toPNG());
    return { ok: false, detail: e instanceof Error ? e.message : String(e) };
  } finally {
    [dialog.showSaveDialog, dialog.showMessageBox] = [real.save, real.ask];
    rmSync(dir, { recursive: true, force: true });
  }
}
