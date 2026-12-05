import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { it } from 'vitest';
import { Board } from '@ch32v003/core';
import { BoardTarget, GdbServer } from '../src';
import { SimpleRunner, firmware, prebuilt } from './helpers';

it('reverse-step from the breakpoint at blink.c:23', async () => {
  const board = new Board({ chips: [{ chipId: 'chip0', timing: { model: 'calibrated' } }], reverse: { intervalNs: 1_000_000 } });
  board.loadElf('chip0', firmware('blink.elf'));
  let calls = 0;
  const orig = board.reverseStep.bind(board);
  board.reverseStep = (id: string) => { calls++; const t = performance.now(); const r = orig(id); if (calls <= 5 || calls % 200 === 0) console.log('bs #', calls, 'ms', (performance.now() - t).toFixed(0), 'time', board.timeNs, 'pc', board.chip('chip0').cpu.pc.toString(16)); return r; };
  const runner = new SimpleRunner(board);
  const server = new GdbServer({ target: new BoardTarget(board, 'chip0', runner), port: 0 });
  const port = await server.listen();
  const dir = mkdtempSync(path.join(tmpdir(), 'rs-'));
  const script = path.join(dir, 's.gdb');
  writeFileSync(script, ['set pagination off', 'set confirm off', 'set remotetimeout 60', 'set style enabled off', `target extended-remote 127.0.0.1:${port}`, 'monitor reset halt', 'break blink.c:23', 'continue', 'continue', 'continue', 'info line *$pc', 'printf "before pc=0x%x\\n", $pc', 'reverse-step', 'printf "after pc=0x%x\\n", $pc', 'bt 1', ''].join('\n'));
  const t0 = performance.now();
  const out = await new Promise<string>((resolve) => {
    const child = spawn('/usr/bin/gdb-multiarch', ['-q', '-nx', '-batch', '-x', script, prebuilt('blink.elf')]);
    let o = '';
    child.stdout.on('data', (d: Buffer) => (o += d));
    child.stderr.on('data', (d: Buffer) => (o += d));
    const t = setTimeout(() => { child.kill('SIGKILL'); resolve(o + '\nTIMEOUT'); }, 100_000);
    child.on('close', () => { clearTimeout(t); resolve(o); });
  });
  console.log(out.split('\n').slice(-12).join('\n'));
  console.log('bs calls', calls, 'total ms', (performance.now() - t0).toFixed(0));
  runner.stop();
  await server.close();
}, 180_000);
