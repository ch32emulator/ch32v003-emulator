// Real GDB (gdb-multiarch) against the stub over TCP (ZADANI.md §10.3, M5): the criteria of faze/F2 — `monitor reset halt`,
// `load`, a breakpoint on a C line, `next` / `step` / `finish`, a global and a local variable and a struct, `continue` and
// Ctrl-C. Linux only (the Windows CI has no gdb-multiarch; the GDB protocol itself is covered by session.test.ts).
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { BoardTarget, GdbServer } from '../src';
import { SimpleRunner, makeBoard, prebuilt } from './helpers';

const GDB = ['/usr/bin/gdb-multiarch', '/usr/bin/riscv-none-elf-gdb', '/usr/bin/riscv64-unknown-elf-gdb'].find((p) => existsSync(p));
const enabled = GDB !== undefined && process.platform === 'linux';

let cleanup: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const f of cleanup.reverse()) await f();
  cleanup = [];
});

async function start(elf: string, model: 'instruction' | 'calibrated' = 'instruction') {
  const board = makeBoard(elf, { chips: [{ chipId: 'chip0', timing: { model } }] });
  const runner = new SimpleRunner(board);
  const server = new GdbServer({ target: new BoardTarget(board, 'chip0', runner), port: 0 });
  const port = await server.listen();
  cleanup.push(async () => {
    runner.stop();
    await server.close();
  });
  return { board, runner, server, port };
}

/** Run gdb in batch mode with a command script; `afterMs` + `signal` lets the test interrupt it (Ctrl-C). */
function gdb(elf: string, commands: string[], opts: { interruptAfterMs?: number; symbols?: string } = {}): Promise<string> {
  const dir = mkdtempSync(path.join(tmpdir(), 'gdbtest-'));
  const script = path.join(dir, 'script.gdb');
  writeFileSync(script, ['set pagination off', 'set confirm off', 'set remotetimeout 30', 'set style enabled off', ...commands, ''].join('\n'));
  return new Promise((resolve, reject) => {
    const child = spawn(GDB!, ['-q', '-nx', '-batch', '-x', script, opts.symbols ?? prebuilt(elf)], { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    child.stdout.on('data', (d: Buffer) => (out += d.toString()));
    child.stderr.on('data', (d: Buffer) => (out += d.toString()));
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new Error('gdb timed out\n' + out));
    }, 45_000);
    child.on('close', () => {
      clearTimeout(timer);
      resolve(out);
    });
    if (opts.interruptAfterMs !== undefined) setTimeout(() => child.kill('SIGINT'), opts.interruptAfterMs);
  });
}

describe.skipIf(!enabled)('gdb-multiarch against the stub (debug_target)', () => {
  it('reset halt, load, breakpoint on a C line, step / next / finish, variables, a struct, continue', async () => {
    const { port, board } = await start('debug_target.elf');
    const out = await gdb('debug_target.elf', [
      `target extended-remote 127.0.0.1:${port}`,
      'monitor reset halt',
      'load',
      'monitor reset halt',
      'info registers pc',
      'break debug_target.c:36', // int r = compute( v );
      'continue',
      'printf "v=%d\\n", v', // local variable (parameter)
      'printf "counter=%d\\n", g_counter', // global variable
      'print g_point', // struct with an array
      'printf "y=%d\\n", g_point.y',
      'printf "size=%d\\n", sizeof(g_point)',
      'step', // into compute
      'printf "n=%d\\n", n', // a local of the function we are in
      'bt',
      'next', // acc = add( acc, i );
      'step', // into add
      'printf "a=%d b=%d\\n", a, b',
      'finish', // back to compute, with the returned value
      'finish', // back to outer
      'next',
      'printf "x=%d\\n", g_point.x', // global struct member
      'continue',
      'printf "counter2=%d v2=%d x2=%d\\n", g_counter, v, g_point.x',
      'detach',
    ]);
    if (process.env['GDB_TEST_DEBUG']) console.log(out);
    expect(out).toContain('chip reset, halted before the first instruction');
    expect(out).toMatch(/Loading section \.text, size 0x[0-9a-f]+ lma 0x/);
    expect(out).toMatch(/Start address 0x0+0\b/);
    expect(out).toMatch(/pc\s+0x0\s+0x0/); // after reset halt: pc = 0
    expect(out).toMatch(/Breakpoint 1 at 0x[0-9a-f]+: file debug_target\.c, line 36\./);
    expect(out).toMatch(/Breakpoint 1, outer \(v=1\) at debug_target\.c:36/);
    expect(out).toContain('v=1\n');
    expect(out).toContain('counter=1\n');
    expect(out).toMatch(/\$1 = \{x = 7, y = -3, flags = "\\001\\002\\003\\004"\}/);
    expect(out).toContain('y=-3\n');
    expect(out).toContain('size=12\n'); // 4 + 2 + 4 bytes, padded
    expect(out).toMatch(/compute \(n=1\) at debug_target\.c:27/);
    expect(out).toContain('n=1\n');
    expect(out).toMatch(/#0\s+compute \(n=1\) at debug_target\.c:\d+\n#1\s+0x[0-9a-f]+ in outer \(v=<optimized out>\) at debug_target\.c:36\n#2\s+0x[0-9a-f]+ in main \(\) at debug_target\.c:50/);
    expect(out).toMatch(/add \(a=0, b=b@entry=0\) at debug_target\.c:\d+/);
    expect(out).toContain('a=0 b=0\n');
    expect(out).toMatch(/Value returned is \$\d+ = 0\n/); // add(0, 0) and compute(1)
    expect(out).toContain('x=7\n');
    // second lap: g_counter = 2, v = 2, g_point.x = 7 (stored by the first lap)
    expect(out).toMatch(/Breakpoint 1, outer \(v=2\)/);
    expect(out).toContain('counter2=2 v2=2 x2=7\n');
    // the board is left running by `detach`
    expect(board.holds()).toEqual([]);
  }, 120_000);

  it('monitor elf: the emulator takes the program (and its symbols) from the file named by the launch configuration', async () => {
    // the emulator was started with another program; F5 in VS Code sends `monitor elf <path of the build>`
    const { port, board } = await start('blink.elf');
    const out = await gdb('debug_target.elf', [
      `target extended-remote 127.0.0.1:${port}`,
      `monitor elf ${prebuilt('debug_target.elf')}`,
      'break outer',
      'continue',
      'detach',
    ]);
    if (process.env['GDB_TEST_DEBUG']) console.log(out);
    expect(out).toContain('loaded debug_target.elf');
    expect(out).toMatch(/Breakpoint 1, outer \(v=1\) at debug_target\.c:\d+/);
    expect(board.chip('chip0').elf?.symbols.some((x) => x.name === 'outer')).toBe(true);
    expect(board.chip('chip0').flashModifiedSinceElf()).toBe(false);
  }, 60_000);

  it('Ctrl-C stops a running program; registers and memory can be read afterwards; the counter keeps counting on continue', async () => {
    const { port, board } = await start('debug_target.elf');
    const out = await gdb(
      'debug_target.elf',
      [
        `target extended-remote 127.0.0.1:${port}`,
        'monitor reset halt',
        'load',
        'monitor reset halt',
        'continue',
        'print/d g_counter',
        'info registers pc',
        'print $pc >= 0 && $pc < 0x4000',
        'stepi',
        'stepi',
        'x/2i $pc',
        'detach',
      ],
      { interruptAfterMs: 4000 },
    );
    if (process.env['GDB_TEST_DEBUG']) console.log(out);
    expect(out).toMatch(/Program received signal SIGINT, Interrupt\./);
    expect(out).toMatch(/\$1 = \d+\n/);
    expect(Number(/\$1 = (\d+)\n/.exec(out)![1])).toBeGreaterThan(5); // the program had been running for a while
    expect(out).toMatch(/\$2 = 1\n/); // pc inside the flash
    expect(out).toMatch(/=> 0x[0-9a-f]+ <\w+\+\d+>:/); // x/2i after two single steps
    expect(board.holds()).toEqual([]); // `detach` lets the board go on
  }, 120_000);
});

describe.skipIf(!enabled)('gdb-multiarch against the stub (examples/blink, -Os -flto)', () => {
  it('a breakpoint in C code and stepping by lines', async () => {
    const { port } = await start('blink.elf');
    const out = await gdb('blink.elf', [
      `target extended-remote 127.0.0.1:${port}`,
      'monitor reset halt',
      'load',
      'monitor reset halt',
      'break blink.c:23', // funDigitalWrite( PIN_1, FUN_HIGH ); the first statement of the loop
      'continue',
      'next',
      'next',
      'next',
      'detach',
    ]);
    if (process.env['GDB_TEST_DEBUG']) console.log(out);
    expect(out).toMatch(/Breakpoint 1, main \(\) at .*blink\.c:23/);
    const lines = [...out.matchAll(/^(2\d)\t/gm)].map((m) => Number(m[1]));
    // `next` moves on line by line through the loop body
    expect(lines.slice(0, 4)).toEqual([23, 24, 25, 26]);
  }, 120_000);
});

// What F5 does with a sketch of the Arduino IDE (examples/vscode/arduino, F16 M43): built by the compiler of WCH (GCC 15.2) with "Symbols Enabled (-g)"
describe.skipIf(!enabled || spawnSync('riscv64-unknown-elf-objcopy', ['--version']).status !== 0)('gdb-multiarch against the stub (an Arduino sketch)', () => {
  it('stops at setup(), at a line of the .ino, steps by lines, shows a variable, steps into the Arduino core and back', async () => {
    // the copy for the debugger that the project makes, without the vector table (its README, "Two programs in the folder build"): with a loaded section at
    // address 0 GDB takes the functions the linker has thrown away, whose addresses are 0, for the ones that are there
    const dir = mkdtempSync(path.join(tmpdir(), 'gdbtest-'));
    const symbols = path.join(dir, 'debug.elf');
    expect(spawnSync('riscv64-unknown-elf-objcopy', ['-R', '.init', prebuilt('arduino_serial_echo.elf'), symbols]).status).toBe(0);
    const { port } = await start('arduino_serial_echo.elf', 'calibrated');
    const out = await gdb('arduino_serial_echo.elf', [
      'set mem inaccessible-by-default off',
      'set arch riscv:rv32',
      `target extended-remote 127.0.0.1:${port}`,
      'monitor reset halt',
      'tbreak setup',
      'continue',
      'next',
      'break serial_echo.ino:17', // last += 1000; one second after the start
      'continue',
      'print last',
      'next',
      'print last',
      'step', // into Serial.print of the core
      'bt 2',
      'detach',
    ], { symbols });
    if (process.env['GDB_TEST_DEBUG']) console.log(out);
    expect(out).toMatch(/Temporary breakpoint 1, setup \(\) at .*serial_echo\.ino:[67]/);
    expect(out).toMatch(/Breakpoint 2, loop \(\) at .*serial_echo\.ino:17/);
    expect([...out.matchAll(/^\$\d = (\d+)$/gm)].map((m) => Number(m[1]))).toEqual([0, 1000]);
    expect(out).toMatch(/#1 .* loop \(\) at .*serial_echo\.ino:18/);
    expect(out).toMatch(/#0 .*Print/);
  }, 120_000);
});
