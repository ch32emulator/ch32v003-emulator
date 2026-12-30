// The page "Emulator" of the BUILT site in a real browser with the real pointer (M37): a board drawn from nothing, a program, run, a press of the button,
// saved as a ZIP, the drawing after a reload (which the browser asks about), the ZIP opened again, a file that is none; then the lesson with the editor,
// the way from the page of a lesson to the editor, and the controls the style of the site must not change.
//   pnpm --filter @ch32v003/docs build && node apps/docs/scripts/try-page.mjs chrome|firefox [out.zip]
// `OPEN_ZIP=<file>`: open this ZIP instead of the one just saved, for example the same board packed again by another program.
// Chrome is driven over its debugging port, Firefox by geckodriver; `CHROME` and `GECKODRIVER` name the programs.
import { spawn } from 'node:child_process';
import { readFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const docs = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const [browser = 'chrome', out = null] = process.argv.slice(2);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const PORT = browser === 'chrome' ? 4191 : 4192;
const URL_ = `http://localhost:${PORT}/emulator`;
const server = spawn(process.execPath, [path.join(docs, 'node_modules/vitepress/bin/vitepress.js'), 'preview', '--port', String(PORT)], { cwd: docs, stdio: 'ignore' });
const children = [server];
const profile = mkdtempSync(path.join(tmpdir(), 'ch32-page-'));
const json = async (url, body) => {
  const r = await (await fetch(url, body === undefined ? {} : { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' } })).json();
  if (r?.value?.error) throw new Error(`${r.value.error}: ${r.value.message}`);
  return r;
};
async function retry(what, test) {
  for (let k = 0; k < 60; k++) {
    try {
      return await test();
    } catch {
      await wait(250);
    }
  }
  throw new Error(`${what} did not start`);
}

/** What both browsers can do: run a script in the page (its value comes back), move the pointer, load the page. */
async function chrome() {
  const port = 9391;
  children.push(spawn(process.env['CHROME'] ?? 'google-chrome', ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, '--no-first-run', '--window-size=1280,900', 'about:blank'], { stdio: 'ignore' }));
  const list = await retry('Chrome', () => json(`http://127.0.0.1:${port}/json`));
  const ws = new WebSocket(list.find((t) => t.type === 'page').webSocketDebuggerUrl);
  await new Promise((r) => (ws.onopen = r));
  let id = 0;
  const waiting = new Map();
  let asked = 0;
  ws.onmessage = ({ data }) => {
    const m = JSON.parse(data);
    if (m.method === 'Page.javascriptDialogOpening') asked += m.params.type === 'beforeunload' ? 1 : 0;
    if (m.method === 'Page.javascriptDialogOpening') void send('Page.handleJavaScriptDialog', { accept: true });
    waiting.get(m.id)?.(m);
    waiting.delete(m.id);
  };
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    waiting.set(++id, (m) => (m.error ? reject(new Error(m.error.message)) : resolve(m.result)));
    ws.send(JSON.stringify({ id, method, params }));
  });
  await send('Page.enable');
  const mouse = (type, p, buttons) => send('Input.dispatchMouseEvent', { type, ...p, button: type === 'mouseMoved' ? 'none' : 'left', buttons, clickCount: type === 'mouseMoved' ? 0 : 1 });
  return {
    async js(code) {
      const r = await send('Runtime.evaluate', { expression: `(async () => { ${code} })()`, awaitPromise: true, returnByValue: true });
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
      return r.result.value;
    },
    go: (url) => send('Page.navigate', { url }),
    down: async (p) => (await mouse('mouseMoved', p, 0), await mouse('mousePressed', p, 1)),
    up: (p) => mouse('mouseReleased', p, 0),
    asked: async () => asked,
    async end() { ws.close(); },
  };
}
async function firefox() {
  const port = 4491;
  children.push(spawn(process.env['GECKODRIVER'] ?? 'geckodriver', ['--port', String(port)], { stdio: 'ignore' }));
  const base = `http://127.0.0.1:${port}`;
  await retry('geckodriver', () => json(`${base}/status`));
  const { value } = await json(`${base}/session`, { capabilities: { alwaysMatch: { browserName: 'firefox', unhandledPromptBehavior: 'accept', 'moz:firefoxOptions': { args: ['-headless', '--width=1280', '--height=900'] } } } });
  const s = `${base}/session/${value.sessionId}`;
  const pointer = (actions) => json(`${s}/actions`, { actions: [{ type: 'pointer', id: 'mouse', parameters: { pointerType: 'mouse' }, actions }] });
  return {
    async js(code) {
      const r = (await json(`${s}/execute/async`, { script: `const done = arguments[0]; (async () => { ${code} })().then((v) => done({ v }), (e) => done({ e: String(e) }));`, args: [] })).value;
      if (r.e !== undefined) throw new Error(r.e);
      return r.v;
    },
    go: (url) => json(`${s}/url`, { url }),
    // WebDriver answers this question itself and does not tell: the page is asked what it would do
    asked: async () => null,
    down: (p) => pointer([{ type: 'pointerMove', duration: 0, x: p.x, y: p.y }, { type: 'pointerDown', button: 0 }]),
    up: (p) => pointer([{ type: 'pointerMove', duration: 0, x: p.x, y: p.y }, { type: 'pointerUp', button: 0 }]),
    end: () => fetch(s, { method: 'DELETE' }),
  };
}

const elf = readFileSync(path.join(docs, '../../firmware/prebuilt/lesson_button.elf')).toString('base64');
const q = (selector) => `document.querySelector(${JSON.stringify(selector)})`;
/** The editor has a drawing, and the emulator behind it has one, too. */
const CANVAS = '[data-testid=editor-canvas]';
let b;
async function until(what, test) {
  for (let k = 0; k < 120; k++) {
    if (await b.js(`return Boolean(${test})`)) return;
    await wait(125);
  }
  throw new Error(`timeout: ${what}`);
}
async function at(selector) {
  const p = await b.js(`const e = ${q(selector)}; if (!e) return null; e.scrollIntoView({ block: 'center' }); const r = e.getBoundingClientRect(); return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) };`);
  if (p === null) throw new Error(`${selector} is not in the page`);
  return p;
}
async function click(selector) {
  const p = await at(selector);
  await b.down(p);
  await b.up(p);
  await wait(80);
}
const give = (input, name, base64) => b.js(`const t = new DataTransfer(); t.items.add(new File([Uint8Array.from(atob('${base64}'), (c) => c.charCodeAt(0))], '${name}')); const i = ${q(input)}; i.files = t.files; i.dispatchEvent(new Event('change', { bubbles: true }));`);
const ready = async () => {
  await b.go(URL_);
  await until('the page', `${q('[data-testid=live-emulator]')}?.dataset.state === 'ready' && ${q('[data-testid=new-board]')} !== null`);
  await wait(300);
};
/** Run the board and press the button in the drawing; the LED of the program changes with every press. */
async function press() {
  await b.js(`const s = ${q('[data-testid=speed-select]')}; s.value = 'max'; s.dispatchEvent(new Event('change'));`);
  await click('[data-testid=run]');
  await until('the program', `${q('[data-testid=console]')}?.textContent.includes('Press the button')`);
  const duty = `Number(${q('[data-component=led1] [data-testid=led]')}.dataset.duty)`;
  const p = await at('[data-operate=sw1]');
  await b.down(p);
  await until('the LED is lit', `${duty} > 0.9`);
  await b.up(p);
  await until('the button is released', `${q('[data-operate=sw1]')}.getAttribute('aria-pressed') === 'false'`);
}

const t0 = Date.now();
let code = 1;
try {
  b = await (browser === 'chrome' ? chrome() : firefox());
  await retry('the site', () => fetch(URL_));
  await ready();
  // draw
  await click('[data-testid=new-board]');
  await until('the editor', `${q('[data-part-type=led]')} !== null && ${q(`${CANVAS} [data-part=chip0]`)} !== null`);
  for (const type of ['resistor', 'led', 'gnd', 'button', 'gnd', 'pullup']) await click(`[data-part-type=${type}]`);
  await click('[data-testid=editor-fit]');
  const wires = [['chip0.PC1', 'r1.a'], ['r1.b', 'led1.a'], ['led1.k', 'gnd1.p'], ['chip0.PD3', 'sw1.a'], ['sw1.b', 'gnd2.p'], ['pu1.a', 'sw1.a']];
  for (const [from, to] of wires) {
    await click(`${CANVAS} [data-pin="${from}"]`);
    await click(`${CANVAS} [data-pin="${to}"]`);
  }
  await until('the wires', `document.querySelectorAll('${CANVAS} [data-wire]').length === ${wires.length}`);
  await click(`${CANVAS} [data-part=chip0] .body`);
  await give('[data-testid=editor-elf-input]', 'lesson_button.elf', elf);
  await until('the program of the chip', `${q('[data-testid=editor-program]')}?.textContent === 'lesson_button.elf'`);
  await click('[data-testid=editor-apply]');
  await until('the emulator', `${q('[data-testid=live-emulator]')}.dataset.view === 'emulator'`);
  await press();
  // save
  await b.js(`window.__zip = null; const real = URL.createObjectURL; URL.createObjectURL = (x) => { if (x instanceof Blob && x.type === 'application/zip') void x.arrayBuffer().then((a) => { window.__zip = btoa(String.fromCharCode(...new Uint8Array(a).subarray(0, 0)) + Array.from(new Uint8Array(a), (c) => String.fromCharCode(c)).join('')); }); return real.call(URL, x); };`);
  await click('[data-testid=edit-board]');
  await click('[data-testid=editor-save]');
  await until('the ZIP', 'window.__zip !== null');
  const zip = await b.js('return window.__zip');
  if (out !== null) writeFileSync(out, Buffer.from(zip, 'base64'));
  // the drawing is there after the page was closed
  await click('[data-part-type=analog]');
  await wait(600);
  const asks = `(() => { const e = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(e); return e.defaultPrevented; })()`;
  await until('the question before the page closes', asks);
  await ready();
  if ((await b.asked()) === 0) throw new Error('the browser did not ask before the page was closed');
  await until('no question without a drawing', `!${asks}`);
  await until('the question', `${q('[data-testid=draft-continue]')} !== null`);
  await click('[data-testid=draft-continue]');
  await until('the drawing', `document.querySelectorAll('${CANVAS} [data-wire]').length === ${wires.length} && ${q(`${CANVAS} [data-part=pot1]`)} !== null`);
  await click(`${CANVAS} [data-part=chip0] .body`);
  await until('its program', `${q('[data-testid=editor-program]')}?.textContent === 'lesson_button.elf'`);
  await click('[data-testid=editor-back]');
  // the ZIP opens and runs
  await give('[data-testid=board-input]', 'board.zip', process.env['OPEN_ZIP'] ? readFileSync(process.env['OPEN_ZIP']).toString('base64') : zip);
  await until('the board of the ZIP', `${q('[data-operate=sw1]')} !== null && ${q('[data-testid=firmware-name]')}?.textContent === 'lesson_button.elf'`);
  await press();
  // a file that is none leaves it there
  await give('[data-testid=board-input]', 'x.zip', Buffer.from('nothing of a ZIP, but long enough for one').toString('base64'));
  await until('the message', `${q('[data-testid=last-error]')}?.textContent === 'This is not a ZIP file.'`);
  await until('the board that was there', `${q('[data-operate=sw1]')} !== null`);
  // the lesson with the editor, started in the panel of the page
  await click('[data-testid=help-lessons]');
  await click('[data-testid=start-07-draw-a-board]');
  await until('the lesson', `${q('[data-testid=guide-step-title]')}?.textContent === 'Draw an LED' && ${q('[data-testid=firmware-name]')}?.textContent === 'lesson_button.elf'`);
  await click('[data-testid=edit-board]');
  await until('the question about the drawing before', `${q('[data-testid=editor-discard-yes]')} !== null`);
  await click('[data-testid=editor-discard-yes]');
  await until('the bare chip of the lesson', `document.querySelectorAll('${CANVAS} [data-part]').length === 1`);
  await until('the editor beside the lesson', `${q(`${CANVAS} [data-part=chip0]`)} !== null && ${q('[data-testid=guide-step-title]')} !== null`);
  await wait(300);
  for (const type of ['resistor', 'led', 'gnd']) await click(`[data-part-type=${type}]`);
  await click('[data-testid=editor-fit]');
  for (const [from, to] of wires.slice(0, 3)) {
    await click(`${CANVAS} [data-pin="${from}"]`);
    await click(`${CANVAS} [data-pin="${to}"]`);
  }
  await click('[data-testid=editor-apply]');
  await until('the next step', `${q('[data-testid=guide-step-title]')}.textContent === 'Add a button' && ${q('[data-testid=live-emulator]')}.dataset.view === 'emulator'`);
  await click('[data-testid=guide-do]');
  await until('the step after it', `${q('[data-testid=guide-step-title]')}.textContent === 'Run your board'`);
  // from the page of a lesson to the editor, with its board
  await b.go(`http://localhost:${PORT}/lessons/03-button-exti-analyzer`);
  await until('the page of the lesson', `${q('[data-testid=live-emulator]')}?.dataset.state === 'ready' && ${q('[data-testid=edit-board]')} !== null`);
  const look = await b.js(`return [...document.querySelectorAll('.emu-widget select')].map((s) => getComputedStyle(s).appearance)`);
  if (look.length < 20 || look.some((a) => a === 'none')) throw new Error(`lists without an arrow: ${look.filter((a) => a === 'none').length} of ${look.length}`);
  await b.js(`${q('[data-testid=edit-board]')}.click()`);
  await until('the question about the drawing, or the board', `${q('[data-testid=draft-again]')} !== null || ${q(`${CANVAS} [data-part=sw1]`)} !== null`);
  if (await b.js(`return ${q('[data-testid=draft-again]')} !== null`)) await click('[data-testid=draft-again]');
  await until('the board of the lesson in the editor', `${q(`${CANVAS} [data-part=sw1]`)} !== null && ${q(`${CANVAS} [data-part=led1]`)} !== null`);
  await click('[data-testid=editor-back]');
  await until('its source', `${q('[data-testid=source]')}?.textContent.includes('Both edges of PD3 raise')`);
  console.log(`PAGE ${browser} OK: drawn, run, pressed, saved (${Math.round((zip.length * 3) / 4 / 1024)} KB), kept over a reload, opened again; the lesson with the editor; from a lesson to the editor; ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  code = 0;
} catch (e) {
  console.log(`PAGE ${browser} FAIL: ${e.message}`);
  console.log(await b?.js(`return document.querySelector('.emulator-page')?.innerText.slice(0, 600)`).catch(() => ''));
} finally {
  await b?.end().catch(() => undefined);
  for (const c of children) {
    c.on('error', () => undefined);
    c.kill();
  }
  await wait(300);
  rmSync(profile, { recursive: true, force: true, maxRetries: 5 });
  process.exit(code);
}
