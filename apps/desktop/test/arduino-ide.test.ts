// The Arduino IDE and the emulator (faze/F16-arduino.md, M44): the board of a sketch, whose program it is, and the two files that add the choices to the menu Tools.
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { sketchFolder } from '../../../scripts/emulator.mjs';
import { loadBoardFile } from '../src/utility/loadBoard';
import { sketchBoard } from '../src/utility/sketchBoard';
import { repoRoot } from './lessonHarness';

const program = path.join(repoRoot, 'firmware/prebuilt/arduino_serial_echo.elf');
let dir: string;
beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'skica s mezerou á '));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('the board of an upload', () => {
  it('without a board file: a chip with the program and a serial monitor on PD5 and PD6', () => {
    const l = sketchBoard('a.ino.elf', { path: program, bytes: new Uint8Array(readFileSync(program)) });
    expect(l.spec.components).toMatchObject([{ type: 'serial-monitor' }]);
    expect(l.spec.nets.map((n) => n.pins)).toEqual([['chip0.PD5', 'monitor1.rx'], ['chip0.PD6', 'monitor1.tx']]);
    expect(l.firmware.get('chip0')).toBe('a.ino.elf');
    // the file is known: a program that was built again is offered
    expect(l.files?.get('chip0')?.path).toBe(program);
  });

  it('with a board file: the program takes the place of the firmware of the first chip, which need not exist', () => {
    const file = path.join(dir, 'board.json');
    const chip = (id: string, firmware?: string) => ({ id, part: 'CH32V003F4P6', ...(firmware === undefined ? {} : { firmware }) });
    for (const chips of [[chip('a', 'build/not-there.elf'), chip('b', 'b.elf')], [chip('a'), chip('b', 'b.elf')]]) {
      copyFileSync(path.join(repoRoot, 'firmware/prebuilt/blink.elf'), path.join(dir, 'b.elf'));
      writeFileSync(file, JSON.stringify({ formatVersion: 2, chips, components: [], nets: [] }));
      const l = loadBoardFile(file, program);
      expect(l.problems).toEqual([]);
      expect([...l.firmware]).toEqual([['a', 'arduino_serial_echo.elf'], ['b', 'b.elf']]);
    }
  });

  it('the sketch is the one the Arduino tools noted beside the program; else the folder of the program', () => {
    const build = path.join(dir, 'build');
    const sketch = path.join(dir, 'sketch');
    for (const d of [build, sketch]) mkdirSync(d);
    const elf = path.join(build, 'sketch.ino.elf');
    expect(sketchFolder(elf)).toBe(build);
    writeFileSync(path.join(build, 'build.options.json'), JSON.stringify({ sketchLocation: sketch }));
    expect(sketchFolder(elf)).toBe(sketch);
    // (the sketch was moved since)
    writeFileSync(path.join(build, 'build.options.json'), JSON.stringify({ sketchLocation: path.join(dir, 'gone') }));
    expect(sketchFolder(elf)).toBe(build);
  });
});

describe('the files for the Arduino IDE (examples/arduino-ide)', () => {
  const lines = (name: string): Array<[string, string]> =>
    readFileSync(path.join(repoRoot, 'examples/arduino-ide', name), 'utf8')
      .split('\n')
      .filter((l) => l !== '' && !l.startsWith('#'))
      .map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]);

  it('only add choices: nothing of an upload into a chip is touched', () => {
    for (const [key] of lines('boards.local.txt')) expect(key).toMatch(/^CH32V00x_EVT\.menu\.(upload_method|opt)\.emulator(\.|$)/);
    for (const [key] of lines('platform.local.txt')) expect(key).toMatch(/^tools\.ch32_emulator\./);
  });

  it('Upload gives the program to the emulator, Debug connects to it', () => {
    const board = new Map(lines('boards.local.txt'));
    const platform = new Map(lines('platform.local.txt'));
    const choice = 'CH32V00x_EVT.menu.upload_method.emulator';
    expect(platform.has(`tools.${board.get(`${choice}.upload.tool`)}.upload.pattern`)).toBe(true);
    expect(platform.get('tools.ch32_emulator.upload.pattern')).toBe('"{cmd}" --elf "{build.path}/{build.project_name}.elf"');
    // the server of the platform would win over the emulator
    expect(board.get(`${choice}.debug.server`)).toBe('');
    expect(board.get(`${choice}.debug.cortex-debug.custom.gdbTarget`)).toBe('localhost:3333');
    // on the other systems a key with the name of a system becomes an object in launch.json, and the debugger ends with "Request 2 cancelled on connection close"
    for (const key of board.keys()) expect(key).not.toMatch(/\.custom\..*\.(linux|windows|macosx)$/);
    expect(board.get(`${choice}.debug.cortex-debug.custom.gdbPath`)).toBe('{tools.ch32_emulator.gdb}');
    expect(platform.get('tools.ch32_emulator.gdb.windows')).toBe('{compiler.path}riscv32-wch-elf-gdb.exe');
    expect(platform.get('tools.ch32_emulator.gdb.linux')).toBe('/usr/bin/gdb-multiarch');
    expect(board.get(`${choice}.debug.executable`)).toBe('{build.path}/debug.elf');
    expect(board.get(`${choice}.recipe.hooks.objcopy.postobjcopy.1.pattern`)).toContain('-R .init');
  });
});
