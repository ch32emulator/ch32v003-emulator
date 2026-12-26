// Pictures of the board editor for the guide on the web (apps/docs/guides/draw-a-board.md, faze/F12-editor-desky.md M31): the real editor in a window of
// Electron, on the page of the development server (`mock`), so that they can be made again whenever the editor changes. On Linux without a display:
//   xvfb-run -a pnpm --filter @ch32v003/desktop images
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const out = path.resolve(root, '../docs/public/images/editor');

// (not awaited here: Electron gets ready only after this file has been evaluated)
if (process.versions['electron'] === undefined) void run();
else void draw();

async function run() {
  const require = createRequire(import.meta.url);
  const vite = spawn(process.execPath, [path.join(path.dirname(require.resolve('vite/package.json')), 'bin/vite.js'), '--config', 'vite.mock.config.ts'], { cwd: root, stdio: ['ignore', 'pipe', 'inherit'] });
  await new Promise((resolve, reject) => {
    vite.stdout.on('data', (d) => String(d).includes('localhost:5173') && resolve());
    vite.once('exit', () => reject(new Error('the development server has ended (is the port 5173 taken?)')));
  });
  const args = process.platform === 'linux' ? ['--no-sandbox', fileURLToPath(import.meta.url)] : [fileURLToPath(import.meta.url)];
  const code = await new Promise((resolve) => spawn(require('electron'), args, { cwd: root, stdio: 'inherit' }).once('exit', resolve));
  vite.removeAllListeners('exit');
  vite.kill();
  process.exit(code ?? 1);
}

async function draw() {
const { app, BrowserWindow, nativeTheme } = await import('electron');
app.commandLine.appendSwitch('force-device-scale-factor', '1');
await app.whenReady();
nativeTheme.themeSource = 'light';
mkdirSync(out, { recursive: true });
const win = new BrowserWindow({ width: 1100, height: 680, useContentSize: true, webPreferences: { contextIsolation: true, sandbox: true } });
const js = (code) => win.webContents.executeJavaScript(code);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
/** Runs with `ed`, the store of the editor. */
const edit = (code) => js(`(async () => { const ed = document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('editor'); ${code} })()`);
const at = (selector) => js(`(() => { const b = document.querySelector('${selector}').getBoundingClientRect(); return { x: Math.round(b.x + b.width / 2), y: Math.round(b.y + b.height / 2) }; })()`);
const move = (p) => win.webContents.sendInputEvent({ type: 'mouseMove', ...p });
const click = (p) => {
  move(p);
  win.webContents.sendInputEvent({ type: 'mouseDown', ...p, button: 'left', clickCount: 1 });
  win.webContents.sendInputEvent({ type: 'mouseUp', ...p, button: 'left', clickCount: 1 });
};
async function shot(name) {
  await wait(400);
  writeFileSync(path.join(out, `${name}.png`), (await win.webContents.capturePage()).toPNG());
  console.log(`${name}.png`);
}

const lesson = JSON.parse(readFileSync(path.join(root, 'lessons/07-draw-a-board/lesson.json'), 'utf8'));
const [first, second] = lesson.steps.flatMap((s) => s.solution.filter((a) => a.do === 'applyBoard').map((a) => a.board));
const places = (board) => Object.entries(board.layout.items).filter(([id]) => id !== 'chip0');
try {
  await win.loadURL('http://localhost:5173/?mock&editor=new');
  for (let k = 0; k < 100 && !(await js(`document.querySelector('[data-pin="chip0.PC1"]') !== null`)); k++) await wait(100);
  // the empty board
  await shot('new-board');

  // the parts of the first step on the places of the lesson, and a wire on its way
  await edit(`for (const [type, id, x, y] of ${JSON.stringify(places(first).map(([id, p]) => [first.components.find((c) => c.id === id).type, id, p.x, p.y]))}) {
    ed.add({ type }, { x: 0, y: 0 }, true);
    const now = ed.doc.items[id];
    ed.drop({ x: x - now.x, y: y - now.y });
  }
  ed.param('r1', 'ohms', 'Resistance', 330);
  ed.selection = { parts: [], wires: [] };`);
  await js(`document.querySelector('[data-testid=editor-fit]').click()`);
  await wait(200);
  click(await at('[data-pin="chip0.PC1"]'));
  await wait(100);
  const r1 = await at('[data-pin="r1.a"]');
  move({ x: r1.x - 12, y: r1.y - 40 });
  await shot('wire');

  // the LED straight to the ground: what the check says
  await edit(`ed.cancelWire();
  const wire = (a, b) => { ed.startWire({ pin: a }); ed.endWire({ pin: b }); };
  wire('chip0.PC1', 'led1.a'); wire('led1.k', 'gnd1.p');
  ed.shownProblem = ed.problems.find((p) => p.id === 'ERC-014').key;`);
  move({ x: 600, y: 120 });
  await shot('problem');

  // the finished board with its program, the chip selected
  const elf = readFileSync(path.resolve(root, '../../firmware/prebuilt/lesson_button.elf')).toString('base64');
  await edit(`ed.back(); ed.back();
  const wire = (a, b) => { ed.startWire({ pin: a }); ed.endWire({ pin: b }); };
  wire('chip0.PC1', 'r1.a'); wire('r1.b', 'led1.a'); wire('led1.k', 'gnd1.p');
  for (const [type, id, x, y] of ${JSON.stringify(places(second).filter(([id]) => first.layout.items[id] === undefined).map(([id, p]) => [second.components.find((c) => c.id === id).type, id, p.x, p.y]))}) {
    ed.add({ type }, { x: 0, y: 0 }, true);
    const now = ed.doc.items[id];
    ed.drop({ x: x - now.x, y: y - now.y });
  }
  wire('chip0.PD3', 'sw1.a'); wire('sw1.b', 'gnd2.p');
  ed.startWire({ pin: 'pu1.a' });
  ed.endWire({ wire: ed.doc.wires.findIndex((w) => [w.from, w.to].includes('sw1.a')), at: ${JSON.stringify(second.layout.junctions.j1)} });
  await ed.openElf('chip0', new File([Uint8Array.from(atob('${elf}'), (c) => c.charCodeAt(0))], 'lesson_button.elf'));
  await ed.apply();
  ed.selectPart('chip0');`);
  await js(`document.querySelector('[data-testid=editor-fit]').click()`);
  const problems = await edit(`return ed.problems.map((p) => p.message);`);
  if (problems.length > 0) throw new Error(`the board of the guide has problems: ${problems.join('; ')}`);
  await shot('finished');
  app.exit(0);
} catch (e) {
  console.error(e);
  app.exit(1);
}
}
