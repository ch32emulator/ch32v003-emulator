// Makes the emulator ready for a debugger: the task that runs before F5 in the projects of examples/vscode. And runs a sketch: the Upload of the Arduino IDE.
//
//   node scripts/emulator.mjs --board <board.json> [--no-sandbox=true]
//   node scripts/emulator.mjs --elf <program.elf> [--no-sandbox=true]
//
// With --board:
// 1. The emulator does not run (nothing listens on the GDB port of the first chip): start the application with the board, wait for the port.
//    It is a process of its own: it stays open when the task ends and when the debugging ends.
// 2. It runs: load the firmware the board file names into its chips again (`monitor elf`, docs/GDB.md), so that the chip and the window have the new
//    build. The path goes to the emulator from here and not from launch.json: Cortex-Debug sends commands to GDB without escaping `\`, which breaks a
//    Windows path.
//
// With --elf (faze/F16-arduino.md, M44) the program runs at once, as on a chip after an upload. The board is `board.json` in the folder of the sketch; without
// one it is a chip with a serial monitor. An emulator that runs keeps its board and gets the program into the first chip.
import { spawn, spawnSync } from 'node:child_process';
import { closeSync, existsSync, openSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const HOST = '127.0.0.1';
const DEFAULT_PORT = 3333; // + index of the chip (docs/BOARD-JSON.md)
const START_TIMEOUT_MS = 120_000;
const REPLY_TIMEOUT_MS = 10_000;

const here = path.dirname(fileURLToPath(import.meta.url));
const desktop = path.resolve(here, '../apps/desktop');
/** This script lies in the installed application (`resources/cli`, electron-builder.yml): its own executable runs it as Node.js and is what it starts. */
const installed = path.basename(path.dirname(here)) === 'resources';
const say = (text) => console.log(`emulator: ${text}`);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * What to do when this Node.js is too old for the emulator, or null when it is not (`engines` of package.json). The application is started with the
 * same Node.js as this script; an old one fails deep inside the build tools with an error that says nothing to the user.
 */
export function nodeProblem(version, range, executable) {
  const numbers = (v) => v.replace(/^\D*/, '').split('.').map(Number);
  const [have, need] = [numbers(version), numbers(range)];
  const i = need.findIndex((n, k) => n !== have[k]);
  if (i < 0 || have[i] > need[i]) return null;
  return `Node.js ${need.join('.')} or newer is needed, but VS Code uses ${version} (${executable}).
Either make a newer one the default (with nvm: "nvm install 22", then "nvm use 22") and open VS Code again,
or set "emulator.node" in .vscode/settings.json of the project to the path of a newer one, for example
  ${path.sep === '\\' ? '"emulator.node": "C:/Program Files/nodejs/node.exe"' : '"emulator.node": "/usr/local/bin/node"'}`;
}

/** The chips of a board file with their GDB port and the absolute path of their firmware. */
export function chipsOf(boardFile) {
  const board = JSON.parse(readFileSync(boardFile, 'utf8'));
  return board.chips.map((c, i) => ({
    id: c.id,
    port: c.gdbPort ?? DEFAULT_PORT + i,
    firmware: c.firmware === undefined ? null : path.resolve(path.dirname(boardFile), c.firmware),
  }));
}

/** Does something listen on the port? Asked by taking the port, not by connecting: a connection stops the chip. */
function portTaken(port) {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', (e) => (e.code === 'EADDRINUSE' ? resolve(true) : reject(e)));
    server.listen({ port, host: HOST, exclusive: true }, () => server.close(() => resolve(false)));
  });
}

/** One packet of the GDB remote protocol: `$text#checksum`. */
export function packet(text) {
  const sum = [...text].reduce((a, ch) => (a + ch.charCodeAt(0)) & 0xff, 0);
  return `$${text}#${sum.toString(16).padStart(2, '0')}`;
}

/** Send `monitor <command>` to the GDB server of a chip; resolves with what it printed, rejects when it refuses or does not answer. */
export function monitor(port, command, timeoutMs = REPLY_TIMEOUT_MS) {
  return new Promise((resolve, reject) => {
    const socket = net.connect(port, HOST);
    let received = '';
    let printed = '';
    const end = (error) => {
      clearTimeout(timer);
      socket.destroy();
      if (error) reject(error);
      else resolve(printed.trim());
    };
    const timer = setTimeout(() => end(new Error(`port ${port} does not answer like the emulator (another program may be using it)`)), timeoutMs);
    socket.once('error', end);
    socket.once('close', () => end(new Error(`port ${port} closed the connection`)));
    socket.once('connect', () => socket.write(packet(`qRcmd,${Buffer.from(command, 'utf8').toString('hex')}`)));
    socket.on('data', (data) => {
      received += data.toString('latin1');
      for (let m; (m = /\$([^#]*)#[0-9a-f]{2}/i.exec(received)); ) {
        received = received.slice(m.index + m[0].length);
        socket.write('+');
        const body = m[1];
        if (body === 'OK') return end(null);
        if (/^E[0-9a-f]{2}$/i.test(body)) return end(new Error(printed.trim() || `the emulator refused: ${command}`));
        if (body.startsWith('O')) printed += Buffer.from(body.slice(1), 'hex').toString('latin1');
      }
    });
  });
}

/** Which board this script started the emulator on a port with: loading a firmware into another board would only confuse. */
export const stateFile = (port) => path.join(os.tmpdir(), `ch32v003-emulator-${os.userInfo().username}-${port}.json`);

function lives(pid) {
  try {
    process.kill(pid, 0); // only asks; throws when there is no such process
    return true;
  } catch {
    return false;
  }
}

function startedState(port) {
  try {
    const state = JSON.parse(readFileSync(stateFile(port), 'utf8'));
    return lives(state.pid) ? state : null;
  } catch {
    return null;
  }
}

/**
 * Null when the emulator that runs was started in another way (`pnpm dev`, the menu of the system): nothing is known about its board. The process has to
 * live: the file outlives the emulator, and another one may have the port now.
 */
export const startedBoard = (port) => startedState(port)?.board ?? null;

/** The folder of the sketch an .elf of the Arduino tools was built from: they build in a folder of their own and note the sketch there. */
export function sketchFolder(elf) {
  const folder = path.dirname(elf);
  try {
    const { sketchLocation } = JSON.parse(readFileSync(path.join(folder, 'build.options.json'), 'utf8'));
    if (typeof sketchLocation === 'string' && existsSync(sketchLocation)) return sketchLocation;
  } catch {
    // built by something else
  }
  return folder;
}

const SANDBOX_HELP = `This Linux does not let Electron use its sandbox. To start the emulator without it set
  "emulator.noSandbox": true
in .vscode/settings.json of the project (README.md, "Linux: the sandbox of Electron"). In the Arduino IDE add --no-sandbox=true to
tools.ch32_emulator.upload.pattern in platform.local.txt.`;

/** How to start the application: the installed one, or the one of the repository by its build tool. */
function application(noSandbox) {
  // an AppImage is mounted only while it runs: the new process has to come from the file itself
  if (installed) return { command: process.env.APPIMAGE ?? process.execPath, args: noSandbox ? ['--no-sandbox'] : [], cwd: os.homedir() };
  const require = createRequire(path.join(desktop, 'package.json'));
  let cli;
  try {
    cli = path.join(path.dirname(require.resolve('electron-vite/package.json')), 'bin', 'electron-vite.js');
  } catch {
    throw new Error(`the emulator is not installed: run "pnpm install" in ${path.resolve(desktop, '../..')}`);
  }
  return { command: process.execPath, args: [cli, 'dev'], cwd: desktop };
}

/**
 * Start the installed application on Windows; returns its process number. Not by `spawn`: a new process inherits every inheritable handle, and unlike
 * Node.js itself Electron run as Node.js leaves the handles of its console inheritable. The emulator would hold the console of the task of VS Code, which
 * then never ends, and the debugger waits for it. `Start-Process` starts the program as the Explorer does, with no handles.
 */
function startOnWindows(command, args, cwd, env) {
  const powershell = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32\\WindowsPowerShell\\v1.0\\powershell.exe');
  const script = `$ErrorActionPreference = 'Stop'; (Start-Process -PassThru -FilePath $env:EMU_APP ${args.length > 0 ? `-ArgumentList '${args.join(' ')}'` : ''}).Id`;
  // Electron would also join the console of the process that started it
  const r = spawnSync(powershell, ['-NoProfile', '-NonInteractive', '-Command', script], { cwd, env: { ...env, EMU_APP: command, ELECTRON_NO_ATTACH_CONSOLE: '1' }, encoding: 'utf8', windowsHide: true });
  const pid = Number(r.stdout);
  if (!(pid > 0)) throw new Error(`the emulator did not start: ${r.error?.message ?? r.stderr}`);
  return pid;
}

/** `what`: the board file, or the program, or both (the program is for the first chip). */
async function start({ board: boardFile = null, elf = null, sketch = null }, port, noSandbox) {
  const { command, args, cwd } = application(noSandbox);
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE; // set by some terminals inside Electron applications; the emulator would not open a window
  for (const k of ['EMU_BOARD', 'EMU_ELF', 'EMU_SERIAL_MONITOR']) delete env[k];
  if (boardFile !== null) env.EMU_BOARD = boardFile;
  if (elf !== null) env.EMU_ELF = elf;
  if (boardFile === null) env.EMU_SERIAL_MONITOR = '1';
  if (noSandbox) env.NO_SANDBOX = '1';
  const log = path.join(os.tmpdir(), `ch32v003-emulator-${os.userInfo().username}-${port}.log`);
  const out = openSync(log, 'w');
  let failed = null;
  let pid;
  if (installed && process.platform === 'win32') {
    pid = startOnWindows(command, args, cwd, env);
  } else {
    const child = spawn(command, args, { cwd, env, detached: true, stdio: ['ignore', out, out], windowsHide: true });
    child.once('error', (e) => (failed = e.message));
    child.once('exit', (code) => (failed ??= `it ended with code ${code}`));
    child.unref();
    pid = child.pid;
  }
  closeSync(out);
  say(`starting with ${boardFile ?? 'a chip and a serial monitor'} (log: ${log})`);
  const deadline = Date.now() + START_TIMEOUT_MS;
  while (!(await portTaken(port))) {
    if (failed === null && pid !== undefined && !lives(pid)) failed = 'it ended';
    if (failed === null && Date.now() > deadline) failed = `port ${port} did not open in ${START_TIMEOUT_MS / 1000} s`;
    if (failed !== null) {
      const text = readFileSync(log, 'utf8');
      throw new Error(`the emulator did not start: ${failed}\n${text.split('\n').slice(-15).join('\n')}${/sandbox/i.test(text) ? `\n${SANDBOX_HELP}` : ''}`);
    }
    await sleep(200);
  }
  writeFileSync(stateFile(port), JSON.stringify({ board: boardFile, sketch, pid }));
  say(`ready, GDB server on ${HOST}:${port}`);
}

/** Upload of the Arduino IDE: the program runs when this ends. */
async function upload(elf, noSandbox) {
  if (!existsSync(elf)) throw new Error(`there is no program ${elf}`);
  const sketch = sketchFolder(elf);
  const own = path.join(sketch, 'board.json');
  const board = existsSync(own) ? own : null;
  const port = board === null ? DEFAULT_PORT : chipsOf(board)[0].port;
  if (!(await portTaken(port))) {
    await start({ board, elf, sketch }, port, noSandbox);
    await monitor(port, 'resume');
    return say(`${path.basename(elf)} runs${board === null ? '. For parts on the board draw one in the emulator (Edit board...) and save it as board.json in the folder of the sketch' : ''}`);
  }
  const other = startedState(port);
  if (board !== null && other !== null && other.board !== board && other.sketch !== sketch) {
    throw new Error(`the emulator is running with another board${other.board === null ? '' : ` (${other.board})`}. Close its window and upload again: it opens with ${board}.`);
  }
  // (the chip goes on when the connection ends)
  await monitor(port, `elf ${elf}`);
  say(`${path.basename(elf)} runs in the open emulator`);
}

async function main() {
  if (!installed) {
    const { engines } = JSON.parse(readFileSync(path.join(desktop, '../../package.json'), 'utf8'));
    const problem = nodeProblem(process.versions.node, engines.node, process.execPath);
    if (problem !== null) throw new Error(problem);
  }
  const { values } = parseArgs({ options: { board: { type: 'string' }, elf: { type: 'string' }, 'no-sandbox': { type: 'string', default: 'false' } } });
  const noSandbox = values['no-sandbox'] === 'true';
  if (values.elf && !values.board) return upload(path.resolve(values.elf), noSandbox);
  if (!values.board || values.elf) throw new Error(`usage: ${installed ? 'ch32v003-emulator' : 'node scripts/emulator.mjs'} (--board <board.json> | --elf <program.elf>) [--no-sandbox=true]`);
  const boardFile = path.resolve(values.board);
  const chips = chipsOf(boardFile);
  for (const c of chips) if (c.firmware !== null && !existsSync(c.firmware)) throw new Error(`the firmware of chip ${c.id} is not built: ${c.firmware}`);
  const port = chips[0].port;
  if (!(await portTaken(port))) return start({ board: boardFile }, port, noSandbox);

  const other = startedBoard(port);
  if (other !== null && other !== boardFile) throw new Error(`the emulator is running with another board (${other}). Close its window and press F5 again.`);
  for (const c of chips) if (c.firmware !== null) say(`chip ${c.id}: ${await monitor(c.port, `elf ${c.firmware}`)}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => {
    console.error(`emulator: ${e.message}`);
    process.exitCode = 1;
  });
}
