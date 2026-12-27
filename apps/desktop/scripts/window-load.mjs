// How the window keeps up with the board (faze/F13-ochrana-pred-zahlcenim.md, M32; numbers in docs/BENCHMARKS.md): the built emulator process and the
// built window, with this script between them: it passes every message on and notes when it was sent; the page notes when it was done with it.
//   pnpm --filter @ch32v003/desktop build
//   pnpm --filter @ch32v003/desktop window-load                 (on Linux without a display: xvfb-run -a …)
//   … window-load generator --seconds 60 --out out-before       (one case, longer, on another build)
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const repo = path.resolve(root, '../..');
const prebuilt = (name) => path.join(repo, 'firmware/prebuilt', name);

/** `slowMs`: what every message costs the window on top of its own work. `probe`: ask the page every 250 ms and note how long it takes to answer. */
const CASES = {
  blink: { board: () => ({ formatVersion: 1, chips: [{ id: 'chip0', firmware: prebuilt('lesson_blink.elf') }], nets: [] }), speed: 'max', seconds: 10 },
  chips16: { board: () => ({ formatVersion: 1, chips: Array.from({ length: 16 }, (_, k) => ({ id: `c${k}`, firmware: prebuilt('lesson_blink.elf') })), nets: [] }), speed: 'max', seconds: 10 },
  generator: { board: () => shipped('generator-input'), speed: 'realtime', seconds: 10, probe: true },
  'generator-slow': { board: () => shipped('generator-input'), speed: 'realtime', seconds: 6, slowMs: 300 },
};

/** How long an answer of the page is waited for. */
const GIVE_UP_MS = 10_000;

function shipped(name) {
  const file = path.join(repo, 'docs/boards', `${name}.json`);
  const board = JSON.parse(readFileSync(file, 'utf8'));
  return { ...board, chips: board.chips.map((c) => ({ ...c, firmware: path.resolve(path.dirname(file), c.firmware) })) };
}

// (not awaited here: Electron gets ready only after this file has been evaluated)
if (process.versions['electron'] === undefined) void run();
else void measure(process.env['LOAD_CASE'], process.env['LOAD_OUT']);

async function run() {
  const args = process.argv.slice(2);
  const o = args.indexOf('--out');
  const out = path.resolve(root, o >= 0 ? args.splice(o, 2)[1] : 'out');
  const s = args.indexOf('--seconds');
  const seconds = s >= 0 ? args.splice(s, 2)[1] : '';
  const names = args.length > 0 ? args : Object.keys(CASES);
  const electron = createRequire(import.meta.url)('electron');
  for (const name of names) {
    if (!(name in CASES)) throw new Error(`no case "${name}" (${Object.keys(CASES).join(', ')})`);
    const child = spawn(electron, [...(process.platform === 'linux' ? ['--no-sandbox'] : []), fileURLToPath(import.meta.url)], { cwd: root, stdio: 'inherit', env: { ...process.env, LOAD_CASE: name, LOAD_OUT: out, LOAD_SECONDS: seconds } });
    const code = await new Promise((resolve) => child.once('exit', resolve));
    if (code !== 0) process.exit(code ?? 1);
  }
}

async function measure(name, out) {
  const { app, BrowserWindow, MessageChannelMain, utilityProcess } = await import('electron');
  const c = { ...CASES[name], ...(process.env['LOAD_SECONDS'] ? { seconds: Number(process.env['LOAD_SECONDS']) } : {}) };
  const dir = mkdtempSync(path.join(tmpdir(), 'ch32-load-'));
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  /** A page that is overloaded may not answer for minutes. */
  const within = (ms, promise) => Promise.race([promise, wait(ms).then(() => null)]);
  await app.whenReady();
  try {
    const boardFile = path.join(dir, 'board.json');
    writeFileSync(boardFile, JSON.stringify(c.board()));
    const child = utilityProcess.fork(path.join(out, 'main/utility.js'), [], { stdio: 'inherit', env: { ...process.env, EMU_BOARD: boardFile } });
    const win = new BrowserWindow({ width: 1100, height: 720, webPreferences: { preload: path.join(out, 'preload/index.js'), contextIsolation: true, sandbox: true } });
    const js = (code) => win.webContents.executeJavaScript(code);
    await win.loadFile(path.join(out, 'renderer/index.html'));
    // the page notes when it is done with each message (after the listener of the application and the update of Vue that follows it)
    await js(`window.__done = []; window.addEventListener('message', (e) => {
      if (e.data !== 'emu-port' || e.ports.length === 0) return;
      e.ports[0].addEventListener('message', () => {
        const until = performance.now() + ${c.slowMs ?? 0} * (window.__slow ? 1 : 0);
        while (performance.now() < until);
        window.__done.push(Date.now());
      });
    }); true`);

    const sent = []; // time of every message to the window
    const states = []; // [time, board time, running] of every state of the board
    const acks = []; // how long the window took to confirm a publication
    const pauses = [];
    const open = new Map();
    const note = (e) => {
      if (e.type === 'boardState') states.push([Date.now(), e.timeNs, e.running]);
      if (e.type === 'publication') {
        open.set(e.seq, Date.now());
        e.events.forEach(note);
      }
    };
    const emulator = new MessageChannelMain();
    const window = new MessageChannelMain();
    emulator.port2.on('message', ({ data }) => {
      sent.push(Date.now());
      note(data);
      window.port1.postMessage(data);
    });
    window.port1.on('message', ({ data }) => {
      if (data.type === 'published') acks.push(Date.now() - open.get(data.seq));
      if (data.type === 'pause') pauses.push(Date.now());
      emulator.port2.postMessage(data);
    });
    emulator.port2.start();
    window.port1.start();
    child.postMessage({ type: 'attach-port' }, [emulator.port1]);
    win.webContents.postMessage('emu-port', null, [window.port2]);
    const command = (x) => emulator.port2.postMessage(x);

    await wait(2500);
    const pauseButton = await js(`(() => { const b = document.querySelector('[data-testid=pause]').getBoundingClientRect(); return { x: Math.round(b.x + b.width / 2), y: Math.round(b.y + b.height / 2) }; })()`);
    const from = Date.now();
    await js(`window.__slow = true`);
    command({ type: 'setSpeed', mode: c.speed });
    command({ type: 'run' });
    const answers = [];
    while (Date.now() < from + c.seconds * 1000) {
      if (c.probe) {
        const t = Date.now();
        await js('1');
        answers.push(Date.now() - t);
      }
      await wait(250);
    }
    const to = Date.now();
    // a click like the user's: how long until the emulator hears of it, and until the window shows it
    const at = { ...pauseButton, button: 'left', clickCount: 1 };
    win.webContents.sendInputEvent({ type: 'mouseDown', ...at });
    win.webContents.sendInputEvent({ type: 'mouseUp', ...at });
    while (pauses.length === 0 && Date.now() < to + GIVE_UP_MS) await wait(5);
    const shown = pauses.length === 0 ? null : await within(GIVE_UP_MS, js(`new Promise((r) => { const look = () => (document.querySelector('[data-testid=pause]').disabled ? r(Date.now()) : setTimeout(look, 5)); look(); })`));
    await wait(500);
    const done = (await within(GIVE_UP_MS, js('window.__done'))) ?? [];

    // the queue: what was sent and not yet done, seen at every message sent
    let k = 0;
    let longest = 0;
    sent.forEach((t, i) => {
      while (k < done.length && done[k] <= t) k++;
      if (t >= from && t <= to) longest = Math.max(longest, i + 1 - k);
    });
    const run = states.filter(([t]) => t >= from + 2000 && t <= to);
    const [first, last] = [run[0], run.at(-1)];
    const inRun = sent.filter((t) => t >= from && t <= to).length;
    const stat = (list) => {
      const s = [...list].sort((a, b) => a - b);
      return s.length === 0 ? '–' : `median ${s[s.length >> 1]} ms, max ${s.at(-1)} ms`;
    };
    console.log(
      [
        `LOAD ${name}`,
        `speed ${((last[1] - first[1]) / 1e6 / (last[0] - first[0])).toFixed(3)}×`,
        `messages ${(inRun / c.seconds).toFixed(0)}/s, states of the board ${(run.length / (c.seconds - 2)).toFixed(0)}/s`,
        `longest queue ${longest}`,
        `confirmed in ${stat(acks)}`,
        ...(c.probe ? [`the page answers in ${stat(answers)}`] : []),
        `Pause: heard after ${pauses.length === 0 ? `more than ${GIVE_UP_MS}` : pauses[0] - to} ms, shown after ${shown === null ? '–' : shown - to} ms`,
      ].join(' | '),
    );
    child.kill();
    app.exit(0);
  } catch (e) {
    console.error(e);
    app.exit(1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
