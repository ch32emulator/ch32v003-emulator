// Tries a packaged application as the user of the example projects does: as a command, without Node.js or the repository, with a project in a folder
// with a space. Usage: node scripts/package-trial.mjs <command of the application> [more arguments]
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { monitor } from '../../../scripts/emulator.mjs';

const [command, ...more] = process.argv.slice(2);
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const dir = mkdtempSync(path.join(os.tmpdir(), 'my project '));
copyFileSync(path.join(repo, 'firmware/prebuilt/blink.elf'), path.join(dir, 'app.elf'));
writeFileSync(path.join(dir, 'board.json'), JSON.stringify({ formatVersion: 2, chips: [{ id: 'chip0', part: 'CH32V003F4P6', firmware: 'app.elf' }], components: [], nets: [] }));

// PATH of the system only: the Node.js of the CI is not in it
const windows = process.platform === 'win32';
const env = { ...process.env };
for (const k of Object.keys(env)) if (k.toLowerCase() === 'path') delete env[k];
env.PATH = windows ? `${process.env.SystemRoot}\\System32;${process.env.SystemRoot}` : '/usr/bin:/bin';

function run(what, args, expected) {
  const t = Date.now();
  // a .cmd needs the shell; Node.js puts the quotes cmd.exe wants around the whole line itself
  const r = windows
    ? spawnSync([command, ...args].map((a) => `"${a}"`).join(' '), { cwd: dir, env, shell: true, encoding: 'utf8', timeout: 90_000 })
    : spawnSync(command, args, { cwd: dir, env, encoding: 'utf8', timeout: 90_000 });
  const said = `${r.stdout}${r.stderr}`.split('\n').filter((l) => l.includes('emulator')).join('\n');
  const ok = expected.test(said);
  console.log(`${ok ? 'OK  ' : 'FAIL'} ${what} (exit ${r.status}, ${Date.now() - t} ms)\n${said}`);
  if (!ok) {
    console.log(`everything it printed: ${r.error?.message ?? ''}\n${r.stdout}${r.stderr}`);
    process.exitCode = 1;
  }
}
run('starts the application with the board', ['--board', 'board.json', ...more], /ready, GDB server on 127\.0\.0\.1:3333/);
run('gives the running one the new build', ['--board', 'board.json', ...more], /chip chip0: loaded app\.elf/);
run('says what is wrong', ['--board', 'missing.json', ...more], /ENOENT/);
// Upload of the Arduino IDE reads the output from a pipe; on Windows it starts the program itself, not the .cmd (examples/arduino-ide)
const program = windows ? path.join(path.dirname(command), 'ch32v003-emulator.exe') : command;
const upload = spawnSync(program, ['--elf', path.join(dir, 'app.elf'), ...more], { cwd: dir, env, encoding: 'utf8', timeout: 90_000 });
const uploaded = upload.status === 0 && /app\.elf runs in the open emulator/.test(upload.stdout);
console.log(`${uploaded ? 'OK  ' : 'FAIL'} runs a program from the Arduino IDE (exit ${upload.status})\n${upload.stdout}${upload.stderr}`);
if (!uploaded) process.exitCode = 1;
if (process.exitCode === 1) process.exit();
console.log(`the GDB server answers: ${(await monitor(3333, 'help')).split('\n')[0]}`);
process.exit();
