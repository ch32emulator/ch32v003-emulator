// Headless smoke test of the Electron app (M0 acceptance: ping/pong in UI,
// clean shutdown of the utility process). Usage: pnpm --filter @ch32v003/desktop smoke
// On Linux without DISPLAY run it under xvfb: xvfb-run -a pnpm --filter @ch32v003/desktop smoke
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const electronBin = require('electron');
const viteCli = path.join(path.dirname(require.resolve('electron-vite/package.json')), 'bin', 'electron-vite.js');

const build = spawnSync(process.execPath, [viteCli, 'build'], { cwd: root, stdio: 'inherit' });
if (build.status !== 0) process.exit(build.status ?? 1);

/** The settings of the user stay as they are. */
const settingsDir = mkdtempSync(path.join(tmpdir(), 'ch32-smoke-'));
process.on('exit', () => rmSync(settingsDir, { recursive: true, force: true }));

/** Run the application once with `extra` in its environment and wait for `marker` in its output. */
function runApp(extra, marker) {
  return new Promise((resolve) => {
    const env = { ...process.env, EMU_SETTINGS_DIR: settingsDir, ...extra };
    // on the command line: without a usable sandbox (Ubuntu 24.04 and newer, CI) Electron ends before the application could read EMU_NO_SANDBOX
    const args = process.platform === 'linux' ? ['--no-sandbox', '.'] : ['.'];
    const child = spawn(electronBin, args, { cwd: root, env, stdio: ['ignore', 'pipe', 'inherit'] });
    let out = '';
    child.stdout.on('data', (d) => {
      out += d;
      process.stdout.write(d);
    });
    const killer = setTimeout(() => {
      console.error(`${marker} FAIL: timeout`);
      child.kill('SIGKILL');
    }, 90000);
    child.on('exit', (code) => {
      clearTimeout(killer);
      resolve(code === 0 && out.includes(`${marker} OK`));
    });
  });
}

// 1. the board in a window: ping, run (M0, M2)
const boardOk = await runApp({ EMU_SMOKE: '1', EMU_ELF: path.resolve(root, '../../firmware/prebuilt/blink.elf') }, 'SMOKE');
// 2. the documentation shipped with the application: a lesson page and its live emulator in a Web Worker, offline (M18); needs `pnpm --filter @ch32v003/docs build`
const docsOk = await runApp({ EMU_SMOKE_DOCS: '1' }, 'SMOKE DOCS');
// 3. the board editor: a board drawn with the pointer, applied, run and saved (M29)
const editorOk = await runApp({ EMU_SMOKE_EDITOR: path.resolve(root, '../../firmware/prebuilt/blink.elf') }, 'SMOKE EDITOR');
// 4. a window and the emulator that stop working (M34): endless loops in both, a process that is killed, and the end of the application with a stuck window
const guardOk = await runApp({ EMU_SMOKE_GUARD: '1', EMU_ELF: path.resolve(root, '../../firmware/prebuilt/lesson_blink.elf') }, 'SMOKE GUARD');
// 5. the panels of a chip and its own window, which opens where it was, also after a new start of the application (M35)
const twoChips = { EMU_BOARD: path.resolve(root, '../../docs/boards/spi-master-slave.json') };
const panelsOk = (await runApp({ EMU_SMOKE_PANELS: 'first', ...twoChips }, 'SMOKE PANELS')) && (await runApp({ EMU_SMOKE_PANELS: 'again', ...twoChips }, 'SMOKE PANELS'));
// 6. the drawing in the Board panel: pressing, holding, the wheel, the height (M36)
const drawingOk = await runApp({ EMU_SMOKE_DRAWING: '1', EMU_BOARD: path.resolve(root, '../../docs/boards/button-two-leds.json') }, 'SMOKE DRAWING');
process.exit(boardOk && docsOk && editorOk && guardOk && panelsOk && drawingOk ? 0 : 1);
