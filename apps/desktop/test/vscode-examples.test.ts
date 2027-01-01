// The projects of examples/vscode: the settings of VS Code, the board file and the build name the same files and ports, the copy of ch32fun is the
// one of the commit, and the script that runs before F5 (scripts/emulator.mjs) talks to the real GDB server.
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Board, parseBoardJson } from '@ch32v003/core';
import { afterEach, describe, expect, it } from 'vitest';
import { chipsOf, monitor, nodeProblem, packet, startedBoard, stateFile } from '../../../scripts/emulator.mjs';
import { BoardController } from '../src/utility/controller';
import { GdbServers } from '../src/utility/gdbServers';
import { fakeEnv } from './fakeEnv';
import { repoRoot } from './lessonHarness';

const root = path.join(repoRoot, 'examples/vscode');
const projects = ['blink', 'develop', 'two-chips'];

interface Presentation { hidden?: boolean; group?: string }
interface Configuration { name: string; type: string; request: string; presentation?: Presentation; preLaunchTask?: string; executable?: string; program?: string; gdbTarget?: string; target?: string; miDebuggerServerAddress?: string }
interface Launch { configurations: Configuration[]; compounds?: Array<{ name: string; configurations: string[]; presentation?: Presentation; preLaunchTask?: string }> }
interface Tasks { tasks: Array<{ label: string; dependsOn?: string[] }> }

/** The files of .vscode are JSON with comments on lines of their own. */
const read = <T>(project: string, file: string): T => JSON.parse(readFileSync(path.join(root, project, '.vscode', file), 'utf8').replace(/^\s*\/\/.*$/gm, '')) as T;
const board = (project: string): string => path.join(root, project, 'board.json');

for (const project of projects) {
  describe(`examples/vscode/${project}`, () => {
    const launch = read<Launch>(project, 'launch.json');
    const labels = read<Tasks>(project, 'tasks.json').tasks.map((t) => t.label);

    it('the board opens, in the current format', () => {
      const text = readFileSync(board(project), 'utf8');
      expect(parseBoardJson(text).chips.length).toBeGreaterThan(0);
      expect((JSON.parse(text) as { formatVersion: number }).formatVersion).toBe(2);
    });

    it('offers Cortex-Debug, Native Debug and C/C++', () => {
      expect([...new Set(launch.configurations.map((c) => c.type))].sort()).toEqual(['cortex-debug', 'cppdbg', 'gdb']);
    });

    it('every configuration debugs the firmware of the chip behind its port', () => {
      const chips = chipsOf(board(project));
      for (const c of launch.configurations) {
        const port = Number((c.gdbTarget ?? c.target ?? c.miDebuggerServerAddress)!.split(':')[1]);
        const chip = chips.find((x) => x.port === port);
        expect(path.resolve((c.executable ?? c.program)!.replace('${workspaceFolder}', path.join(root, project))), c.name).toBe(chip?.firmware);
      }
    });

    it('the tasks and configurations that are named exist', () => {
      const names = launch.configurations.map((c) => c.name);
      for (const t of read<Tasks>(project, 'tasks.json').tasks) for (const d of t.dependsOn ?? []) expect(labels).toContain(d);
      for (const c of [...launch.configurations, ...(launch.compounds ?? [])]) if (c.preLaunchTask !== undefined) expect(labels).toContain(c.preLaunchTask);
      for (const c of launch.compounds ?? []) for (const n of c.configurations) expect(names).toContain(n);
    });

    it('F5 without choosing anything starts the emulator, and so does every choice except joining a running program', () => {
      // the order of VS Code: configurations, then compounds, without the hidden ones, sorted by the group; the first one is chosen in a new project
      const offered = [...launch.configurations.map((c) => ({ ...c, joins: c.request === 'attach' && c.type === 'cortex-debug' })), ...(launch.compounds ?? []).map((c) => ({ ...c, joins: false }))]
        .filter((c) => c.presentation?.hidden !== true)
        .sort((a, b) => (a.presentation?.group ?? '').localeCompare(b.presentation?.group ?? ''));
      expect(offered[0]!.name).toBe(project === 'two-chips' ? 'Both chips: Cortex-Debug' : 'Emulator: Cortex-Debug');
      for (const c of offered) if (!c.joins) expect(c.preLaunchTask, c.name).toBe('build and start the emulator');
    });

    it('no path of the computer goes through a command of GDB (Cortex-Debug does not escape the `\\` of Windows)', () => {
      expect(readFileSync(path.join(root, project, '.vscode/launch.json'), 'utf8')).not.toMatch(/monitor elf/);
    });
  });
}

describe('examples/vscode', () => {
  it('the emulator starts with the Node.js of the setting, and the C/C++ extension finds the compiler of each system', () => {
    for (const project of [...projects, 'platformio', 'arduino']) {
      expect(read<Record<string, unknown>>(project, 'settings.json')['emulator.node'], project).toBe('node');
      const task = read<{ tasks: Array<{ label: string; command?: string }> }>(project, 'tasks.json').tasks.find((t) => t.label === 'emulator');
      expect(task?.command, project).toBe('${config:emulator.node}');
    }
    for (const project of projects) {
      // "Linux" and "Win32" are the names the extension chooses by the system
      const { configurations } = read<{ configurations: Array<{ name: string; compilerPath: string }> }>(project, 'c_cpp_properties.json');
      expect(Object.fromEntries(configurations.map((c) => [c.name, c.compilerPath])), project).toEqual({ Linux: 'riscv64-unknown-elf-gcc', Win32: 'riscv-none-elf-gcc' });
    }
  });

  it('every project has a README, its links lead somewhere and the configurations it names exist', () => {
    for (const project of ['.', ...projects, 'platformio', 'arduino']) {
      const dir = path.join(root, project);
      const text = readFileSync(path.join(dir, 'README.md'), 'utf8');
      for (const [, link] of text.matchAll(/\]\((?!https?:)([^)#]*)(?:#[^)]*)?\)/g)) if (link !== '') expect(existsSync(path.join(dir, link!)), `${project}: ${link}`).toBe(true);
      for (const [, anchor] of text.matchAll(/\]\(\.\.\/README\.md#([^)]*)\)/g)) {
        const headings = [...readFileSync(path.join(root, 'README.md'), 'utf8').matchAll(/^#+ (.*)$/gm)].map((h) => h[1]!.toLowerCase().replace(/[^\w\- ]/g, '').replaceAll(' ', '-'));
        expect(headings, `${project}: #${anchor}`).toContain(anchor);
      }
    }
    const named = (project: string): string[] => [...read<Launch>(project, 'launch.json').configurations, ...(read<Launch>(project, 'launch.json').compounds ?? [])].map((c) => c.name);
    for (const [, name] of readFileSync(path.join(root, 'blink/README.md'), 'utf8').matchAll(/^\| (Emulator: [^|]*) \|/gm)) expect(named('blink')).toContain(name);
    for (const [name] of readFileSync(path.join(root, 'two-chips/README.md'), 'utf8').matchAll(/(?:Both chips|Only chip [AB]): Cortex-Debug/g)) expect(named('two-chips')).toContain(name);
  });

  it('the PlatformIO project has the program of blink', () => {
    expect(readFileSync(path.join(root, 'platformio/src/main.c'), 'utf8')).toBe(readFileSync(path.join(root, 'blink/blink.c'), 'utf8'));
    expect(chipsOf(board('platformio'))[0]!.firmware).toBe(path.join(root, 'platformio/.pio/build/emulator/firmware.elf'));
  });

  it('the Arduino project: F5 builds the program of the board and a copy for the debugger, and stops in setup()', () => {
    const dir = path.join(root, 'arduino');
    // (the Arduino tools want the sketch named like its folder)
    expect(existsSync(path.join(dir, 'arduino.ino'))).toBe(true);
    expect(chipsOf(board('arduino')).map((c) => [c.port, c.firmware])).toEqual([[3333, path.join(dir, 'build/arduino.ino.elf')]]);
    expect(parseBoardJson(readFileSync(board('arduino'), 'utf8')).components.map((c) => c.type)).toContain('serial-monitor');
    const { tasks } = read<{ tasks: Array<{ label: string; command?: string; args?: string[]; dependsOn?: string[] }> }>('arduino', 'tasks.json');
    const build = tasks.find((t) => t.label === 'build')!;
    expect(build).toMatchObject({
      command: 'sh',
      args: ['.vscode/build.sh'],
      windows: { command: 'cmd.exe', args: ['/d', '/c', '.vscode\\build.cmd'] },
      options: { cwd: '${workspaceFolder}', env: { ARDUINO_CLI: '${config:arduino.cli}', ARDUINO_BOARD: '${config:arduino.board}' } },
    });
    // empty: the script looks for the Arduino CLI itself
    expect(read<Record<string, string>>('arduino', 'settings.json')['arduino.cli']).toBe('');
    expect(read<Record<string, string>>('arduino', 'settings.json')['arduino.board']).toMatch(/^WCH:ch32v:CH32V00x_EVT:.*opt=ogstd,dbg=enable_sym/);
    const { configurations } = read<Launch>('arduino', 'launch.json');
    expect([...new Set(configurations.map((c) => c.type))].sort()).toEqual(['cortex-debug', 'cppdbg', 'gdb']);
    for (const c of configurations) {
      expect(c.executable ?? c.program, c.name).toBe('${workspaceFolder}/build/debug.elf');
      if (c.preLaunchTask !== undefined) expect(tasks.map((t) => t.label)).toContain(c.preLaunchTask);
      expect(JSON.stringify(c)).not.toContain('tbreak main');
    }
    expect((configurations[0] as unknown as { runToEntryPoint: string }).runToEntryPoint).toBe('setup');
  });

  it('the Arduino project: the script of this system calls the Arduino CLI with the board, the folder build and the copy for the debugger', () => {
    // a folder with a space, and a CLI that only says what it was asked for
    const dir = mkdtempSync(path.join(tmpdir(), 'arduino cli '));
    const windows = process.platform === 'win32';
    const cli = path.join(dir, windows ? 'fake cli.cmd' : 'fake cli');
    writeFileSync(cli, windows ? '@echo asked: %*\r\n@exit /b 7\r\n' : '#!/bin/sh\necho "asked: $*"\nexit 7\n', { mode: 0o755 });
    const script = path.join(root, 'arduino/.vscode', windows ? 'build.cmd' : 'build.sh');
    copyFileSync(script, path.join(dir, path.basename(script)));
    const run = (env: Record<string, string>) =>
      spawnSync(windows ? 'cmd.exe' : '/bin/sh', windows ? ['/d', '/c', 'build.cmd'] : ['build.sh'], { cwd: dir, encoding: 'utf8', env: { ...process.env, ARDUINO_BOARD: 'A:b:C:x=1,y=2', ...env } });
    try {
      const r = run({ ARDUINO_CLI: cli });
      // the result of the CLI is the result of the task: F5 does not go on with an old program
      expect(r.status, r.stderr).toBe(7);
      const asked = r.stdout.replaceAll('\\"', '"').replaceAll('\\', '/');
      expect(asked).toMatch(/asked: compile --fqbn "?A:b:C:x=1,y=2"? --build-path "?.*\/build"? --build-property "?compiler\.c\.extra_flags=-mno-save-restore"? --build-property "?compiler\.cpp\.extra_flags=-mno-save-restore"? --build-property /);
      expect(asked).toContain('pattern="{compiler.path}{compiler.objcopy.cmd}" -R .init "{build.path}/{build.project_name}.elf" "{build.path}/debug.elf"');
      // nowhere to be found: says what to do
      const system = path.join(process.env['SystemRoot'] ?? '', 'System32'); // (cmd.exe itself)
      const none = run({ ARDUINO_CLI: '', HOME: dir, LOCALAPPDATA: dir, ProgramFiles: dir, PATH: windows ? system : dir, ...(windows ? { Path: system } : {}) });
      if (!existsSync('/opt/arduino-ide')) {
        expect(none.status).toBe(1);
        expect(none.stdout).toContain('The Arduino CLI was not found');
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  const deps = path.join(repoRoot, 'firmware/.deps/ch32fun');
  it.skipIf(!existsSync(deps))('ch32fun is the copy of the commit', () => {
    for (const f of readdirSync(path.join(root, 'ch32fun')).filter((n) => n !== 'README.md' && !n.startsWith('generated_'))) {
      const original = path.join(deps, f === 'LICENSE' ? f : `ch32fun/${f}`);
      expect(readFileSync(path.join(root, 'ch32fun', f), 'utf8'), f).toBe(readFileSync(original, 'utf8'));
    }
  });
});

describe('scripts/emulator.mjs', () => {
  it('an old Node.js is refused with what to do, a new one is not', () => {
    const { engines } = JSON.parse(readFileSync(path.join(repoRoot, 'package.json'), 'utf8')) as { engines: { node: string } };
    for (const old of ['18.17.1', '22.11.9']) expect(nodeProblem(old, engines.node, 'C:\\nvm\\node.exe'), old).toMatch(/22\.12\.0 or newer is needed, but VS Code uses .*nvm.*"emulator\.node"/s);
    for (const good of ['22.12.0', '22.20.5', '24.0.0', process.versions.node]) expect(nodeProblem(good, engines.node, 'node'), good).toBeNull();
  });

  let cleanup: Array<() => Promise<unknown> | void> = [];
  afterEach(async () => {
    for (const f of cleanup.reverse()) await f();
    cleanup = [];
  });

  it('builds packets of the GDB remote protocol', () => {
    expect(packet('OK')).toBe('$OK#9a');
  });

  it('loads a firmware into a chip of a running emulator, also from a path with spaces and accents', async () => {
    const b = new Board({ chips: [{ chipId: 'chip0', timing: { model: 'instruction' } }] });
    const c = new BoardController(b, fakeEnv(5, b).env, () => {});
    const gdb = new GdbServers();
    expect(await gdb.start(c, new Map([['chip0', 0]]))).toBeNull();
    cleanup.push(() => gdb.stop());
    const port = gdb.running[0]!.port;
    const dir = mkdtempSync(path.join(tmpdir(), 'příklad s mezerou '));
    cleanup.push(() => rmSync(dir, { recursive: true }));
    const elf = path.join(dir, 'blink.elf');
    copyFileSync(path.join(repoRoot, 'firmware/prebuilt/blink.elf'), elf);
    expect(await monitor(port, `elf ${elf}`)).toMatch(/loaded blink\.elf/);
    expect(c.chipInfo('chip0').firmware).toBe('blink.elf');
    await expect(monitor(port, `elf ${elf}.missing`)).rejects.toThrow(/missing/);
  });

  it('knows the board of the emulator it started only while that emulator lives', () => {
    const port = 65_123; // no emulator has it: only the name of the file
    cleanup.push(() => rmSync(stateFile(port), { force: true }));
    expect(startedBoard(port)).toBeNull();
    writeFileSync(stateFile(port), JSON.stringify({ board: '/p/board.json', pid: process.pid }));
    expect(startedBoard(port)).toBe('/p/board.json');
    const { pid } = spawnSync(process.execPath, ['--version']);
    writeFileSync(stateFile(port), JSON.stringify({ board: '/p/board.json', pid }));
    expect(startedBoard(port)).toBeNull();
  });

  it('says so when another program has the port', async () => {
    const silent = createServer((s) => void s.resume());
    await new Promise<void>((resolve) => silent.listen(0, '127.0.0.1', resolve));
    cleanup.push(() => new Promise((resolve) => silent.close(resolve)));
    await expect(monitor((silent.address() as AddressInfo).port, 'help', 200)).rejects.toThrow(/another program/);
  });
});
