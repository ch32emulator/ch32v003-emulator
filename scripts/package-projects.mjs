// The example projects of VS Code for users of the installed application, made from examples/vscode (faze/F11-zverejneni.md, M27: there is one set of
// projects, this is not a second one). Only the settings and the task that start the emulator differ; every other file is the same.
//
//   node scripts/package-projects.mjs <folder> [version]     writes ch32v003-emulator-<version>-vscode-projects.zip and the same unpacked
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { crc32, deflateRawSync } from 'node:zlib';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SOURCE = 'examples/vscode';

/** Where the installer of Windows puts the emulator (electron-builder.yml, `nsis`: always for one user). */
const WINDOWS_COMMAND = '${env:LOCALAPPDATA}\\Programs\\ch32v003-emulator\\ch32v003-emulator.cmd';

const REPOSITORY_SETTINGS = /^ *\/\/ Where the repository of the emulator is.*\n *"emulator\.root": .*\n *\/\/ The Node\.js that starts the emulator.*\n *"emulator\.node": .*\n/m;
const INSTALLED_SETTINGS = `  // Linux: the command that starts the emulator. The .deb package installs it; for the AppImage put the full path of the file here.
  // Windows: not used, the task "emulator" in tasks.json starts the emulator from the place its installer uses.
  "emulator.command": "ch32v003-emulator",
`;

/** `.vscode/settings.json` of the repository → of the installed application. */
export function installedSettings(text) {
  if (!REPOSITORY_SETTINGS.test(text)) throw new Error('settings.json: the settings emulator.root and emulator.node are not where they were');
  return text.replace(REPOSITORY_SETTINGS, () => INSTALLED_SETTINGS);
}

/** `.vscode/tasks.json` of the repository → of the installed application. */
export function installedTasks(text) {
  const file = JSON.parse(text);
  const task = file.tasks.find((t) => t.label === 'emulator');
  if (task?.command !== '${config:emulator.node}' || task.args[0] !== '${config:emulator.root}/scripts/emulator.mjs') throw new Error('tasks.json: the task "emulator" is not what it was');
  Object.assign(task, { command: '${config:emulator.command}', args: task.args.slice(1), windows: { command: WINDOWS_COMMAND } });
  return `${JSON.stringify(file, null, 2)}\n`;
}

/** The files of the package: path in it → content. Only the files git knows: nothing that was built. */
export function projectFiles() {
  const names = execFileSync('git', ['ls-files', '-z', SOURCE], { cwd: repo, encoding: 'utf8' }).split('\0').filter((n) => n !== '');
  const files = new Map([['LICENSE.txt', readFileSync(path.join(repo, 'LICENSE'))]]);
  for (const name of names) {
    const content = readFileSync(path.join(repo, name));
    const convert = name.endsWith('/.vscode/settings.json') ? installedSettings : name.endsWith('/.vscode/tasks.json') ? installedTasks : null;
    files.set(name.slice(SOURCE.length + 1), convert === null ? content : Buffer.from(convert(content.toString('utf8')), 'utf8'));
  }
  return files;
}

/** A ZIP archive (PKWARE APPNOTE 4.3): local headers with deflated data, the central directory, its end. */
export function zip(files, date = new Date()) {
  const time = (date.getHours() << 11) | (date.getMinutes() << 5) | (date.getSeconds() >> 1);
  const day = ((date.getFullYear() - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate();
  const body = [];
  const directory = [];
  let offset = 0;
  for (const [name, content] of files) {
    const nameBytes = Buffer.from(name, 'utf8');
    const data = deflateRawSync(content);
    // shared by both headers: version 2.0, names in UTF-8, deflate, time, day, CRC, sizes, length of the name, no extra field
    const common = Buffer.alloc(26);
    [20, 0x0800, 8, time, day].forEach((v, i) => common.writeUInt16LE(v, i * 2));
    [crc32(content), data.length, content.length].forEach((v, i) => common.writeUInt32LE(v, 10 + i * 4));
    common.writeUInt16LE(nameBytes.length, 22);
    body.push(Buffer.from('PK\x03\x04', 'latin1'), common, nameBytes, data);
    const tail = Buffer.alloc(14); // comment, disk, attributes: all 0; then where the local header is
    tail.writeUInt32LE(offset, 10);
    directory.push(Buffer.from('PK\x01\x02\x14\x00', 'latin1'), common, tail, nameBytes);
    offset += 4 + common.length + nameBytes.length + data.length;
  }
  const central = Buffer.concat(directory);
  const end = Buffer.alloc(22);
  end.write('PK\x05\x06', 'latin1');
  end.writeUInt16LE(files.size, 8);
  end.writeUInt16LE(files.size, 10);
  end.writeUInt32LE(central.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...body, central, end]);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const out = process.argv[2];
  if (out === undefined) throw new Error('usage: node scripts/package-projects.mjs <folder> [version]');
  // (another version: a trial package)
  const version = process.argv[3] ?? JSON.parse(readFileSync(path.join(repo, 'apps/desktop/package.json'), 'utf8')).version;
  const name = `ch32v003-emulator-${version}-vscode-projects`;
  const files = new Map([...projectFiles()].map(([file, content]) => [`${name}/${file}`, content]));
  for (const [file, content] of files) {
    mkdirSync(path.dirname(path.join(out, file)), { recursive: true });
    writeFileSync(path.join(out, file), content);
  }
  writeFileSync(path.join(out, `${name}.zip`), zip(files));
  console.log(`${path.join(out, `${name}.zip`)}: ${files.size} files`);
}
