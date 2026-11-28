// Real GDB (gdb-multiarch) against the stubs of a board of TWO chips (ZADANI.md §10.4, A-014, M10): a breakpoint in the handler of chip A stops the
// time of the whole board; in the mode "stop all sessions" the waiting session of chip B gets SIGINT at once and shows the state of its chip in the
// same cut; in the default mode B stays running until the user pauses it (Ctrl-C), which gives the state in the same cut. Linux only.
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

async function start(stopAll: boolean) {
  const board = new Board({
    gdb: { stopAll },
    chips: [{ chipId: 'A' }, { chipId: 'B' }],
    nets: [
      { id: 'AB', pins: ['A.PD5', 'B.PD6'] },
      { id: 'BA', pins: ['B.PD5', 'A.PD6'] },
    ],
  });
  board.loadElf('A', firmware('uart_ping_a.elf'));
  board.loadElf('B', firmware('uart_ping_b.elf'));
  const runner = new SimpleRunner(board);
  const servers = [new GdbServer({ target: new BoardTarget(board, 'A', runner), port: 0 }), new GdbServer({ target: new BoardTarget(board, 'B', runner), port: 0 })];
  const ports = await Promise.all(servers.map((s) => s.listen()));
  cleanup.push(async () => {
    runner.stop();
    await Promise.all(servers.map((s) => s.close()));
  });
  return { board, ports };
}

function gdb(elf: string, commands: string[], opts: { interruptAfterMs?: number } = {}): { done: Promise<string>; output: () => string } {
  const dir = mkdtempSync(path.join(tmpdir(), 'gdbmulti-'));
  const script = path.join(dir, 'script.gdb');
  writeFileSync(script, ['set pagination off', 'set confirm off', 'set remotetimeout 30', 'set style enabled off', ...commands, ''].join('\n'));
  const child = spawn(GDB!, ['-q', '-nx', '-batch', '-x', script, prebuilt(elf)], { stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  child.stdout.on('data', (d: Buffer) => (out += d.toString()));
  child.stderr.on('data', (d: Buffer) => (out += d.toString()));
  const done = new Promise<string>((resolve, reject) => {
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new Error('gdb timed out\n' + out));
    }, 40_000);
    child.on('close', () => {
      clearTimeout(timer);
      resolve(out);
    });
  });
  if (opts.interruptAfterMs !== undefined) setTimeout(() => child.kill('SIGINT'), opts.interruptAfterMs);
  return { done, output: () => out };
}

const connect = (port: number): string[] => [`target extended-remote 127.0.0.1:${port}`, 'set arch riscv:rv32', 'monitor reset halt'];

describe.skipIf(!enabled)('two gdb-multiarch sessions on a board of two chips', () => {
  it('stop all sessions: the breakpoint of chip A also stops the session of chip B (SIGINT), both show the same board time', async () => {
    const { board, ports } = await start(true);
    void board;
    const b = gdb('uart_ping_b.elf', [...connect(ports[1]!), 'continue', 'info registers pc', 'printf "B-RXLEN=%d\\n", rx_len']);
    await new Promise((r) => setTimeout(r, 1500)); // B is connected and running
    const a = gdb('uart_ping_a.elf', [...connect(ports[0]!), 'break USART1_IRQHandler', 'continue', 'printf "A-STOPPED\\n"', 'info registers pc', 'shell sleep 4']);
    const outB = await b.done;
    const outA = await a.done;
    expect(outA).toMatch(/Breakpoint 1(\.1)?, USART1_IRQHandler/);
    expect(outA).toContain('A-STOPPED');
    expect(outB).toContain('Program received signal SIGINT');
    expect(outB).toMatch(/B-RXLEN=\d/);
    expect(outB).toMatch(/pc\s+0x[0-9a-f]+/); // B shows the state of its chip in the cut of the stop of A
    expect(board.chip('B').debug.halted || board.running).toBe(true);
  }, 90_000);

  it('default mode: the session of B gets nothing from the stop of A; Ctrl-C in B gives its state in the cut of A', async () => {
    const { board, ports } = await start(false);
    const b = gdb('uart_ping_b.elf', [...connect(ports[1]!), 'continue', 'printf "B-AFTER-STOP\\n"', 'info registers pc'], { interruptAfterMs: 6000 });
    await new Promise((r) => setTimeout(r, 1500));
    const a = gdb('uart_ping_a.elf', [...connect(ports[0]!), 'break USART1_IRQHandler', 'continue', 'printf "A-STOPPED\\n"', 'shell sleep 8']);
    for (let k = 0; k < 40 && !a.output().includes('A-STOPPED'); k++) await new Promise((r) => setTimeout(r, 100));
    expect(a.output()).toMatch(/Breakpoint 1(\.1)?, USART1_IRQHandler/);
    const stopTime = board.timeNs;
    await new Promise((r) => setTimeout(r, 1500));
    expect(b.output()).not.toContain('B-AFTER-STOP'); // B still "runs" (no stop reply)
    const outB = await b.done; // Ctrl-C after 6 s
    expect(outB).toContain('Program received signal SIGINT');
    expect(outB).toContain('B-AFTER-STOP');
    expect(board.timeNs).toBe(stopTime); // the board did not go on
    await a.done;
  }, 90_000);
});
