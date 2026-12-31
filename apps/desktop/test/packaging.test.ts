// What an installed application adds (faze/F11-zverejneni.md, M27): the projects of VS Code made for it, the place of its settings, the licenses.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { inflateRawSync } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installedSettings, installedTasks, projectFiles, zip } from '../../../scripts/package-projects.mjs';
import { packageFolder } from '../../../scripts/third-party-licenses.mjs';
import { readSettings, SETTINGS_FILE, writeSettings } from '../src/main/settingsFile';
import { repoRoot } from './lessonHarness';

describe('the projects for the installed application (scripts/package-projects.mjs)', () => {
  const files = projectFiles();
  const projects = ['arduino', 'blink', 'develop', 'platformio', 'two-chips'];
  const source = (name: string): Buffer => readFileSync(path.join(repoRoot, 'examples/vscode', name));

  it('are the projects of the repository: only the settings and the tasks differ', () => {
    const differ = [...files].filter(([name, content]) => name !== 'LICENSE.txt' && !content.equals(source(name))).map(([name]) => name);
    expect(differ.sort()).toEqual(projects.flatMap((p) => [`${p}/.vscode/settings.json`, `${p}/.vscode/tasks.json`]));
  });

  it('start the installed application and need no Node.js and no repository', () => {
    interface Task { label: string; command?: string; args?: string[]; windows?: { command: string } }
    for (const p of projects) {
      const settings = files.get(`${p}/.vscode/settings.json`)!.toString();
      const parsed = JSON.parse(settings.replace(/^\s*\/\/.*$/gm, '')) as Record<string, unknown>;
      expect(parsed, p).toMatchObject({ 'emulator.command': 'ch32v003-emulator', 'emulator.noSandbox': false });
      const text = files.get(`${p}/.vscode/tasks.json`)!.toString();
      const { tasks } = JSON.parse(text) as { tasks: Task[] };
      const task = tasks.find((t) => t.label === 'emulator')!;
      expect(task.command, p).toBe('${config:emulator.command}');
      expect(task.args, p).toEqual(['--board', 'board.json', '--no-sandbox=${config:emulator.noSandbox}']);
      expect(task.windows?.command, p).toMatch(/^\$\{env:LOCALAPPDATA\}\\Programs\\ch32v003-emulator\\ch32v003-emulator\.cmd$/);
      expect(settings + text, p).not.toMatch(/emulator\.(node|root)/);
      // the other tasks are the ones of the repository
      const original = (JSON.parse(source(`${p}/.vscode/tasks.json`).toString()) as { tasks: Task[] }).tasks;
      expect(tasks.filter((t) => t !== task), p).toEqual(original.filter((t) => t.label !== 'emulator'));
    }
  });

  it('refuse a project whose settings changed so that they cannot be converted', () => {
    expect(() => installedSettings('{ "emulator.root": "x" }')).toThrow(/settings\.json/);
    expect(() => installedTasks('{ "tasks": [{ "label": "emulator", "command": "node", "args": [] }] }')).toThrow(/tasks\.json/);
  });

  it('are packed into an archive that gives the same files back', () => {
    const archive = zip(files);
    const got = new Map<string, Buffer>();
    for (let at = 0; archive.readUInt32LE(at) === 0x04034b50; ) {
      const [size, nameLength] = [archive.readUInt32LE(at + 18), archive.readUInt16LE(at + 26)];
      const data = at + 30 + nameLength;
      got.set(archive.toString('utf8', at + 30, data), inflateRawSync(archive.subarray(data, data + size)));
      at = data + size;
    }
    expect([...got.keys()]).toEqual([...files.keys()]);
    for (const [name, content] of files) expect(got.get(name)!.equals(content), name).toBe(true);
  });
});

describe('the settings of the application', () => {
  let dir: string;
  beforeEach(() => (dir = mkdtempSync(path.join(tmpdir(), 'settings-'))));
  afterEach(() => rmSync(dir, { recursive: true }));
  const places = (installed: boolean): { appDir: string; userData: string; installed: boolean } => ({ appDir: path.join(dir, 'app'), userData: path.join(dir, 'user'), installed });

  it('are in the directory of the application', () => {
    expect(writeSettings(places(false), { theme: 'dark' })).toEqual([path.join(dir, 'app', SETTINGS_FILE)]);
    expect(readSettings(places(false))).toEqual({ theme: 'dark' });
  });

  it('outlive an update that removes the folder of the installed application', () => {
    writeSettings(places(true), { theme: 'dark' });
    rmSync(path.join(dir, 'app'), { recursive: true });
    expect(readSettings(places(true))).toEqual({ theme: 'dark' });
    expect(writeSettings(places(true), { theme: 'light' })[0]).toBe(path.join(dir, 'app', SETTINGS_FILE));
  });

  it('are in the user data when the directory of the application cannot be written, and the newest ones count', () => {
    writeFileSync(path.join(dir, 'app'), 'a file, not a directory');
    expect(writeSettings(places(false), { theme: 'dark' })).toEqual([path.join(dir, 'user', SETTINGS_FILE)]);
    expect(readSettings(places(false))).toEqual({ theme: 'dark' });
    rmSync(path.join(dir, 'app'));
    mkdirSync(path.join(dir, 'app'));
    const old = path.join(dir, 'app', SETTINGS_FILE);
    writeFileSync(old, '{ "theme": "light" }');
    utimesSync(old, new Date(2020, 0), new Date(2020, 0));
    expect(readSettings(places(false))).toEqual({ theme: 'dark' });
  });

  it('that are damaged are passed over', () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    writeSettings(places(true), { theme: 'dark' });
    writeFileSync(path.join(dir, 'app', SETTINGS_FILE), '{ broken');
    utimesSync(path.join(dir, 'user', SETTINGS_FILE), new Date(2020, 0), new Date(2020, 0));
    expect(readSettings(places(true))).toEqual({ theme: 'dark' });
    expect(quiet).toHaveBeenCalledOnce();
    quiet.mockRestore();
  });
});

describe('the licenses of the libraries', () => {
  it('belong to the package a module comes from, on both systems', () => {
    expect(packageFolder('/r/node_modules/.pnpm/vue@3/node_modules/@vue/shared/dist/a.js?v=1')).toBe('/r/node_modules/.pnpm/vue@3/node_modules/@vue/shared');
    expect(packageFolder('C:\\r\\node_modules\\pinia\\dist\\pinia.mjs')).toBe('C:/r/node_modules/pinia');
    expect(packageFolder('/r/apps/desktop/src/renderer/src/main.ts')).toBeNull();
  });
});
