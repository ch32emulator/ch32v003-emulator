// Headless smoke test of the Electron app (M0 acceptance: ping/pong in UI,
// clean shutdown of the utility process). Usage: pnpm --filter @ch32v003/desktop smoke
// On Linux without DISPLAY run it under xvfb: xvfb-run -a pnpm --filter @ch32v003/desktop smoke
import { spawn, spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const electronBin = require('electron');
const viteCli = path.join(path.dirname(require.resolve('electron-vite/package.json')), 'bin', 'electron-vite.js');

const build = spawnSync(process.execPath, [viteCli, 'build'], { cwd: root, stdio: 'inherit' });
if (build.status !== 0) process.exit(build.status ?? 1);

const env = { ...process.env, EMU_SMOKE: '1', EMU_ELF: path.resolve(root, '../../firmware/prebuilt/blink.elf') };
if (process.platform === 'linux') env.EMU_NO_SANDBOX = '1';
const child = spawn(electronBin, ['.'], { cwd: root, env, stdio: ['ignore', 'pipe', 'inherit'] });
let out = '';
child.stdout.on('data', (d) => {
  out += d;
  process.stdout.write(d);
});
const killer = setTimeout(() => {
  console.error('SMOKE FAIL: timeout');
  child.kill('SIGKILL');
}, 30000);
child.on('exit', (code) => {
  clearTimeout(killer);
  process.exit(code === 0 && out.includes('SMOKE OK') ? 0 : 1);
});
