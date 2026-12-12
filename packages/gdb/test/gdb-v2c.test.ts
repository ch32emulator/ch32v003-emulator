// M23 (faze/F10): the core V2C of the CH32V00x under real GDB (gdb-multiarch): the target description of RV32E holds for it too (registers x0–x15 and the pc), `mul` is
// disassembled and executed by a `stepi`. (`mul` on the core V2A is an illegal instruction: zmmul.test.ts.) Linux only (like gdb-batch.test.ts.)
import { spawn } from 'node:child_process';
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

async function start(elf: string, part: string) {
  const board = makeBoard(elf, { chips: [{ chipId: 'chip0', part, timing: { model: 'instruction' } }] });
  const runner = new SimpleRunner(board);
  const server = new GdbServer({ target: new BoardTarget(board, 'chip0', runner), port: 0 });
  const port = await server.listen();
  cleanup.push(async () => {
    runner.stop();
    await server.close();
  });
  return { board, port };
}

function gdb(elf: string, commands: string[]): Promise<string> {
  const dir = mkdtempSync(path.join(tmpdir(), 'gdbv2c-'));
  const script = path.join(dir, 'script.gdb');
  writeFileSync(script, ['set pagination off', 'set confirm off', 'set remotetimeout 30', 'set style enabled off', ...commands, ''].join('\n'));
  return new Promise((resolve, reject) => {
    const child = spawn(GDB!, ['-q', '-nx', '-batch', '-x', script, prebuilt(elf)], { stdio: ['ignore', 'pipe', 'pipe'] });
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
  });
}

describe.skipIf(!enabled)('gdb-multiarch against the stub of a CH32V006 (core V2C)', () => {
  it('the registers of RV32E, `mul` disassembled and executed by stepi, the result in a0', async () => {
    const { port } = await start('calibration-v00x.elf', 'CH32V006F8P7');
    const out = await gdb('calibration-v00x.elf', [
      `target extended-remote 127.0.0.1:${port}`,
      'monitor reset halt',
      'x/2i blk_mul_c32',
      'set $pc = blk_mul_c32',
      'set $a0 = 7',
      'stepi',
      'printf "a0=%d\\n", $a0', // mul a0, a0, a0
      'stepi',
      'printf "a0=%d\\n", $a0',
      'info registers pc',
      'disconnect',
    ]);
    expect(out).toMatch(/mul\s+a0,a0,a0/);
    expect(out).toContain('a0=49');
    expect(out).toContain('a0=2401');
    expect(out).not.toMatch(/illegal|Cannot|Remote communication error/i);
  }, 60_000);
});
