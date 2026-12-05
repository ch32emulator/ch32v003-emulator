// Real GDB (gdb-multiarch) drives reverse debugging through `bs` / `bc` (ZADANI.md §7.4, §10.3, M15): reverse-stepi, reverse-continue and the
// end of the recording (`replaylog:begin`), over a single chip (blink) and a board of two chips (uart_ping). Linux only.
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { Board } from '@ch32v003/core';
import { BoardTarget, GdbServer } from '../src';
import { SimpleRunner, firmware, prebuilt } from './helpers';

const GDB = ['/usr/bin/gdb-multiarch', '/usr/bin/riscv-none-elf-gdb', '/usr/bin/riscv64-unknown-elf-gdb'].find((p) => existsSync(p));
const enabled = GDB !== undefined && process.platform === 'linux';

let cleanup: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const f of cleanup.reverse()) await f();
  cleanup = [];
});

async function start(board: Board, chipIds: readonly string[]) {
  const runner = new SimpleRunner(board);
  const servers = chipIds.map((id) => new GdbServer({ target: new BoardTarget(board, id, runner), port: 0 }));
  const ports = await Promise.all(servers.map((s) => s.listen()));
  cleanup.push(async () => {
    runner.stop();
    await Promise.all(servers.map((s) => s.close()));
  });
  return { ports, runner };
}

function gdb(elf: string, commands: string[]): Promise<string> {
  const dir = mkdtempSync(path.join(tmpdir(), 'gdbrev-'));
  const script = path.join(dir, 'script.gdb');
  writeFileSync(script, ['set pagination off', 'set confirm off', 'set remotetimeout 60', 'set style enabled off', ...commands, ''].join('\n'));
  return new Promise((resolve, reject) => {
    const child = spawn(GDB!, ['-q', '-nx', '-batch', '-x', script, prebuilt(elf)], { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    child.stdout.on('data', (d: Buffer) => (out += d.toString()));
    child.stderr.on('data', (d: Buffer) => (out += d.toString()));
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new Error('gdb timed out\n' + out));
    }, 90_000);
    child.on('close', () => {
      clearTimeout(timer);
      resolve(out);
    });
  });
}

const pcs = (out: string): string[] => [...out.matchAll(/^PC=(0x[0-9a-f]+)$/gm)].map((m) => m[1]!);
/** `printf "PC=0x%x\n", $pc` as a command of the script. */
const PC = 'printf "PC=0x%x\\n", $pc';

describe.skipIf(!enabled)('gdb-multiarch reverse execution against the stub', () => {
  it('blink: reverse-stepi undoes stepi one by one, reverse-continue goes back to the last breakpoint and to the beginning of the recording', async () => {
    const board = new Board({ chips: [{ chipId: 'chip0', timing: { model: 'calibrated' } }], reverse: { intervalNs: 1_000_000 } });
    board.loadElf('chip0', firmware('blink.elf'));
    const { ports } = await start(board, ['chip0']);
    const out = await gdb('blink.elf', [
      `target extended-remote 127.0.0.1:${ports[0]}`,
      'monitor reset halt',
      'monitor recording',
      'break main',
      'break blink.c:23',
      'continue', // main
      PC,
      'stepi',
      PC,
      'stepi',
      PC,
      'stepi',
      PC,
      'reverse-stepi',
      PC,
      'reverse-stepi',
      PC,
      'reverse-stepi',
      PC,
      'continue', // the first pass of the loop
      PC,
      'continue', // the second pass
      PC,
      'reverse-continue', // back to the first one
      PC,
      'reverse-continue', // back to main
      PC,
      'reverse-continue', // nothing earlier
      PC,
      'monitor recording',
      'stepi',
      PC,
    ]);
    const p = pcs(out);
    // main, three stepi forward (P1, P2, P3), three reverse-stepi back (P2, P1, P0)
    const [main0, s1, s2, s3, r2, r1, r0] = p;
    expect(new Set([main0, s1, s2, s3]).size).toBeGreaterThanOrEqual(3);
    expect(r2).toBe(s2);
    expect(r1).toBe(s1);
    expect(r0).toBe(main0);
    // the loop twice (the same pc), then back: the first pass, then main, then "no more history"
    const [d1, d2, bd1, bmain, bbegin] = p.slice(7);
    expect(d1).toBe(d2);
    expect(bd1).toBe(d1);
    expect(bmain).toBe(main0);
    expect(out).toContain('Reached end of recorded history');
    expect(bbegin).toBeDefined();
    expect(out).toMatch(/recording 0\.000 ms/);
    // the stepi after the end of the recording (the board stands in the past) goes forward again
    expect(p.at(-1)).not.toBe(bbegin);
    expect(board.timeNs).toBeLessThan(board.timeline().endNs);
  }, 180_000);

  it('uart_ping on a board of two chips: reverse-stepi and reverse-continue in the session of chip A, the other chip stands in the same cut', async () => {
    const board = new Board({
      chips: [{ chipId: 'A', timing: { model: 'calibrated' } }, { chipId: 'B', timing: { model: 'calibrated' } }],
      nets: [{ id: 'AB', pins: ['A.PD5', 'B.PD6'] }, { id: 'BA', pins: ['B.PD5', 'A.PD6'] }],
      reverse: { intervalNs: 500_000 },
    });
    board.loadElf('A', firmware('uart_ping_a.elf'));
    board.loadElf('B', firmware('uart_ping_b.elf'));
    const { ports } = await start(board, ['A']);
    const out = await gdb('uart_ping_a.elf', [
      `target extended-remote 127.0.0.1:${ports[0]}`,
      'monitor reset halt',
      'break USART1_IRQHandler',
      'continue',
      PC,
      'continue',
      PC,
      'continue',
      PC,
      'reverse-continue',
      PC,
      'reverse-stepi',
      PC,
      'reverse-stepi',
      PC,
      'stepi',
      PC,
      'stepi',
      PC,
      'reverse-continue', // the hit before the second one
      PC,
      'reverse-continue', // the first one is the earliest: the beginning of the recording (the pc is not a hit)
      'monitor recording',
    ]);
    const p = pcs(out);
    expect(p.length, out).toBe(9);
    const handler = p[0]!;
    expect(p[1]).toBe(handler);
    expect(p[2]).toBe(handler);
    expect(p[3]).toBe(handler); // reverse-continue lands on the third hit... (the handler is entered at `csrw mstatus`)
    expect(p[4]).not.toBe(handler); // reverse-stepi: the instruction that took the interrupt
    expect(p[5]).not.toBe(p[4]); // reverse-stepi again
    expect(p[6]).toBe(p[4]); // stepi gives back the pc of the first reverse step...
    expect(p[7]).toBe(handler); // ...and the next stepi enters the handler again (the entry and its first instruction are one step)
    expect(p[8]).toBe(handler); // reverse-continue: the earlier hit
    expect(out).toContain('Reached end of recorded history');
  }, 240_000);
});
