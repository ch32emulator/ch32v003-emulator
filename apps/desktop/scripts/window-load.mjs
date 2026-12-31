// How the window keeps up with the board (faze/F13-ochrana-pred-zahlcenim.md, M32; numbers in docs/BENCHMARKS.md): the built emulator process and the
// built window, with this script between them: it passes every message on and notes when it was sent; the page notes when it was done with it.
//   pnpm --filter @ch32v003/desktop build
//   pnpm --filter @ch32v003/desktop window-load                 (on Linux without a display: xvfb-run -a …)
//   … window-load generator --seconds 60 --out out-before       (one case, longer, on another build)
//   … window-load question hidden                               (M33: is the board paused, what does the question say, do its buttons work)
//   … window-load boards --part 1/3 --throttle 4                (M33: every example and lesson at both speeds, no question may come; a third of them,
//                                                                on a processor that is slower for the window)
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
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
  // a strip of 191 LEDs that change every 12 ms (M38), and the same program without it
  leds: { board: () => strip(191), speed: 'realtime', seconds: 8, probe: true },
  'leds-off': { board: () => strip(0), speed: 'realtime', seconds: 8, probe: true },
  // text at 115200 Bd without a pause in a serial monitor (M42)
  serial: { board: () => ({ formatVersion: 3, chips: [{ id: 'chip0', firmware: prebuilt('serial_flood.elf') }], components: [{ id: 'monitor1', type: 'serial-monitor' }], nets: [{ id: 'TXD', pins: ['chip0.PD5', 'monitor1.rx'] }] }), speed: 'realtime', seconds: 15, probe: true },
  'generator-slow': { board: () => shipped('generator-input'), speed: 'realtime', seconds: 6, slowMs: 300 },
};
/** Cases that are not run without being named. */
const CHECKS = {
  question: { board: () => shipped('generator-input'), slowMs: 700, check: checkQuestion },
  hidden: { board: () => shipped('generator-input'), slowMs: 700, check: checkHidden },
  boards: { board: () => shipped('blink-leds'), check: checkBoards, seconds: 5 },
};

/** How long an answer of the page is waited for. */
const GIVE_UP_MS = 10_000;

function strip(count) {
  return {
    formatVersion: 3,
    chips: [{ id: 'chip0', firmware: prebuilt('ws2812bdemo.elf') }],
    components: count > 0 ? [{ id: 'strip1', type: 'ws2812', count }] : [],
    nets: count > 0 ? [{ id: 'DIN', pins: ['chip0.PC6', 'strip1.din'] }] : [],
  };
}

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
  const option = (name) => {
    const i = args.indexOf(name);
    return i >= 0 ? args.splice(i, 2)[1] : '';
  };
  const part = option('--part');
  const throttle = option('--throttle');
  const names = args.length > 0 ? args : Object.keys(CASES);
  const electron = createRequire(import.meta.url)('electron');
  for (const name of names) {
    if (!(name in CASES) && !(name in CHECKS)) throw new Error(`no case "${name}" (${Object.keys({ ...CASES, ...CHECKS }).join(', ')})`);
    const child = spawn(electron, [...(process.platform === 'linux' ? ['--no-sandbox'] : []), fileURLToPath(import.meta.url)], { cwd: root, stdio: 'inherit', env: { ...process.env, LOAD_CASE: name, LOAD_OUT: out, LOAD_SECONDS: seconds, LOAD_PART: part, LOAD_THROTTLE: throttle } });
    const code = await new Promise((resolve) => child.once('exit', resolve));
    if (code !== 0) process.exit(code ?? 1);
  }
}

async function measure(name, out) {
  const { app, BrowserWindow, MessageChannelMain, utilityProcess } = await import('electron');
  const c = { ...CASES[name], ...CHECKS[name], ...(process.env['LOAD_SECONDS'] ? { seconds: Number(process.env['LOAD_SECONDS']) } : {}) };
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
      if (e.type === 'boardState') states.push([Date.now(), e.timeNs, e.running, e.overload]);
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
    win.webContents.postMessage('emu-port', 'new', [window.port2]);
    const command = (x) => emulator.port2.postMessage(x);

    await wait(2500);
    if (process.env['LOAD_THROTTLE']) {
      win.webContents.debugger.attach();
      await win.webContents.debugger.sendCommand('Emulation.setCPUThrottlingRate', { rate: Number(process.env['LOAD_THROTTLE']) });
    }
    if (c.check) {
      const ok = await c.check({ win, js, command, wait, states, acks, dir, seconds: c.seconds });
      child.kill();
      app.exit(ok ? 0 : 1);
      return;
    }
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
        ...(states.some((s) => s[3] !== undefined) ? [`PAUSED by the question after ${states.find((s) => s[3] !== undefined)[0] - from} ms`] : []),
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

/** Wait until `ok()` is truthy; returns it and how long it took, or null. */
async function until(wait, ok, ms) {
  for (const t = Date.now(); Date.now() < t + ms; await wait(20)) {
    const value = await ok();
    if (value) return { value, ms: Date.now() - t };
  }
  return null;
}

/** A window that needs 700 ms for every message: the question comes, names the causes, and its buttons do what they say. */
async function checkQuestion({ js, command, wait, states }) {
  const now = () => states.at(-1);
  const bar = () => js(`document.querySelector('[data-testid=board]').textContent`);
  const click = (id) => js(`(() => { const b = document.querySelector('[data-testid=${id}]'); if (b) b.click(); return b !== null; })()`);
  const problems = [];
  const expect = (ok, what) => void (ok || problems.push(what));
  await js(`window.__slow = true`);
  command({ type: 'setSpeed', mode: 'realtime' });
  const ask = async (label) => {
    command({ type: 'run' });
    const paused = await until(wait, () => now()[3], 8000);
    const shown = await until(wait, () => js(`document.querySelector('[data-testid=busy-question]')?.innerText ?? ''`), 5000);
    expect(paused !== null && paused.ms <= 5000, `${label}: not paused within 5 s`);
    expect(shown !== null, `${label}: no question`);
    console.log(`QUESTION ${label}: paused after ${paused?.ms} ms, shown ${shown?.ms} ms later\n${shown?.value.replace(/^/gm, '    ')}`);
  };
  await ask('first');
  expect((await bar()).includes('too busy'), 'the bar does not say why the board is paused');
  await click('busy-leave');
  await wait(1500);
  expect(!now()[2] && now()[3] === undefined, 'Leave it paused does not leave it paused');
  await ask('after Leave it paused');
  expect(await click('busy-less-output'), 'no button for less output');
  const from = now()[1];
  await wait(9000);
  expect(now()[2] && now()[1] > from, 'the board does not go on');
  const text = await js(`document.querySelector('[data-testid=console]').textContent`);
  expect(/… \d+ lines skipped …/.test(text), 'the console does not say what was left out');
  expect(now()[3] === undefined, 'asked again after Continue');
  console.log(`QUESTION ${problems.length === 0 ? 'OK' : `FAIL: ${problems.join('; ')}`}`);
  return problems.length === 0;
}

/** The same window, hidden: no question. */
async function checkHidden({ win, js, command, wait, states }) {
  win.hide();
  await js(`window.__slow = true`);
  await wait(1000);
  const hidden = await js(`document.visibilityState`);
  command({ type: 'run' });
  await wait(9000);
  const asked = states.some((s) => s[3] !== undefined);
  const ok = hidden === 'hidden' && !asked && states.at(-1)[2];
  console.log(`HIDDEN ${ok ? 'OK' : 'FAIL'}: the page is ${hidden}, ${asked ? 'the question came' : 'no question'} in 9 s`);
  return ok;
}

/** Every example and every lesson at both speeds. */
async function checkBoards({ command, wait, states, acks, dir, seconds }) {
  const boards = path.join(repo, 'docs/boards');
  const lessons = path.join(root, 'lessons');
  const list = readdirSync(boards).filter((f) => f.endsWith('.json')).map((f) => [f.replace('.json', ''), path.join(boards, f)]);
  for (const id of readdirSync(lessons)) {
    const { board } = JSON.parse(readFileSync(path.join(lessons, id, 'lesson.json'), 'utf8'));
    const file = path.join(dir, `${id}.json`);
    writeFileSync(file, JSON.stringify({ ...board, chips: board.chips.map((c) => (c.firmware ? { ...c, firmware: prebuilt(c.firmware) } : c)) }));
    list.push([`lesson ${id}`, file]);
  }
  const [k, n] = (process.env['LOAD_PART'] || '1/1').split('/').map(Number);
  let asked = 0;
  for (const [name, file] of list.filter((_, i) => i % n === k - 1)) {
    const result = [];
    for (const mode of ['realtime', 'max']) {
      command({ type: 'loadBoard', path: file });
      await wait(300);
      command({ type: 'setSpeed', mode });
      acks.length = 0;
      states.length = 0;
      command({ type: 'run' });
      await wait(seconds * 1000);
      const question = states.find((s) => s[3] !== undefined);
      if (question) asked++;
      const s = [...acks].sort((a, b) => a - b);
      const ran = states.length > 0 && states.at(-1)[1] > 0;
      result.push(`${mode} ${s[s.length >> 1]} / ${s.at(-1)} ms${ran ? '' : ' (DID NOT RUN)'}${question ? ' QUESTION' : ''}`);
      command({ type: 'pause' });
    }
    console.log(`BOARD ${name}: ${result.join(', ')}`);
  }
  console.log(`BOARDS ${asked === 0 ? 'OK' : `FAIL: ${asked} questions`}`);
  return asked === 0;
}
