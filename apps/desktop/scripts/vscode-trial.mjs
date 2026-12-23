// Tries F5 in the example projects for the installed application (scripts/package-projects.mjs): VS Code itself, with its settings and extensions in a
// folder of their own, builds the project `blink`, starts the emulator and debugs it (vscode-trial/trial.cjs).
//
//   node scripts/vscode-trial.mjs <code> <folder of the projects> <folder with the extension Cortex-Debug>
//
// It needs the compiler, make, GDB and the installed application; on Linux without a screen Xvfb.
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const [code, projects, extensions] = process.argv.slice(2);
const here = path.dirname(fileURLToPath(import.meta.url));
const dir = mkdtempSync(path.join(os.tmpdir(), 'vscode-trial-'));
const log = path.join(dir, 'log.txt');
writeFileSync(log, '');
// no questions on the way: the trust of the folder, an error of a task (it would wait for a click)
mkdirSync(path.join(dir, 'user/User'), { recursive: true });
writeFileSync(path.join(dir, 'user/User/settings.json'), JSON.stringify({ 'security.workspace.trust.enabled': false, 'debug.onTaskErrors': 'abort', 'extensions.autoUpdate': false, 'update.mode': 'none', 'telemetry.telemetryLevel': 'off' }));

const args = [
  path.join(path.resolve(projects), 'blink'),
  `--extensionDevelopmentPath=${path.join(here, 'vscode-trial')}`,
  `--extensionTestsPath=${path.join(here, 'vscode-trial/trial.cjs')}`,
  `--user-data-dir=${path.join(dir, 'user')}`,
  `--extensions-dir=${path.resolve(extensions)}`,
  '--disable-gpu',
  '--skip-welcome',
  '--skip-release-notes',
  ...(process.platform === 'linux' ? ['--no-sandbox'] : []),
];
const env = { ...process.env, TRIAL_LOG: log };
delete env.ELECTRON_RUN_AS_NODE;
// the windows belong to the screen of DISPLAY (Xvfb), not to the Wayland desktop of who runs this
delete env.WAYLAND_DISPLAY;
if (process.platform === 'linux') env.XDG_SESSION_TYPE = 'x11';
const r = spawnSync(code, args, { env, encoding: 'utf8', timeout: 240_000, maxBuffer: 1e8 });
const said = readFileSync(log, 'utf8');
console.log(said);
if (!/^PASSED$/m.test(said)) {
  console.log(`VS Code ended with ${r.status} ${r.error?.message ?? ''}\n${`${r.stdout}${r.stderr}`.split('\n').filter((l) => /task|debug|Error:/i.test(l)).slice(-30).join('\n')}`);
  const make = spawnSync('make', ['build'], { cwd: path.join(path.resolve(projects), 'blink'), encoding: 'utf8', shell: true });
  console.log(`make build by hand ended with ${make.status}\n${`${make.stdout}${make.stderr}`.split('\n').slice(-20).join('\n')}`);
  process.exitCode = 1;
}
