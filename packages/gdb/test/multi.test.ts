// M10 step 7: several GDB sessions of one board (ZADANI.md §10.4): the stop of one chip stops the time of the board, only the session of the
// chip that caused it gets the stop reply (default), or all sessions that wait (mode "stop all sessions", A-014).
import { afterEach, describe, expect, it } from 'vitest';
import { Board, HaltReason } from '@ch32v003/core';
import { jal, nop, wordsToBytes } from '../../core/test/helpers/asm';
import { Harness, SimpleRunner } from './helpers';

const spin = (n: number): number[] => [...Array.from({ length: n }, () => nop()), jal(0, -4 * n)];

interface Rig {
  readonly board: Board;
  readonly a: Harness;
  readonly b: Harness;
}
let rig: Rig | null = null;

function open(opts: { stopAll?: boolean; scheduler?: 'causal' | 'lockstep'; clocks?: [number, number] } = {}): Rig {
  const [ca, cb] = opts.clocks ?? [24_000_000, 144_000_000];
  const board = new Board({
    scheduler: opts.scheduler ?? 'causal',
    gdb: { stopAll: opts.stopAll === true },
    chips: [
      { chipId: 'A', timing: { model: 'instruction' }, clock: { hsiHz: ca } },
      { chipId: 'B', timing: { model: 'instruction' }, clock: { hsiHz: cb } },
    ],
  });
  for (const c of board.chips) c.bus.writeFlashDirect(0, wordsToBytes(spin(200)));
  const runner = new SimpleRunner(board);
  rig = { board, a: new Harness(board, runner, 'A'), b: new Harness(board, runner, 'B') };
  return rig;
}

afterEach(() => {
  rig?.a.dispose();
  rig?.b.dispose();
  rig = null;
});

const pcOf = (t: string): number => parseInt(/10:([0-9a-f]{8})/.exec(t)![1]!.replace(/(..)(..)(..)(..)/, '$4$3$2$1'), 16);
/** No reply arrives within `ms` (a waiting reader would swallow the next reply, so the queue is only looked at). */
const none = async (h: Harness, ms = 150): Promise<boolean> => {
  await new Promise((r) => setTimeout(r, ms));
  return h.replies.length === 0;
};

describe('two sessions, default mode', () => {
  it('a breakpoint of A stops the board; only the session of A gets the stop reply; Pause of B gives its state in the same cut', async () => {
    const { board, a, b } = open();
    await a.ask('?');
    await b.ask('?');
    expect(await a.ask('Z0,50,2')).toBe('OK'); // A: the 21st instruction (0x50), 8 MHz: 20 · 125 ns = 2500 ns
    a.send('c');
    b.send('c');
    const stop = await a.next();
    expect(stop).toMatch(/^T05/);
    expect(pcOf(stop)).toBe(0x50);
    expect(await none(b)).toBe(true); // B stays "running": no stop reply
    expect(board.holds()).toEqual([{ chipId: 'A', owner: 'gdb' }]);
    expect(board.timeNs).toBe(2500);
    // the application sees B at the same moment; Ctrl-C of B gives that state and does not let the board go on
    const bBefore = board.chip('B').cpu.cycles;
    b.session.receive(Uint8Array.of(0x03));
    const sigint = await b.next();
    expect(sigint).toMatch(/^T02/);
    expect(board.chip('B').cpu.cycles).toBe(bBefore);
    expect(board.timeNs).toBe(2500);
  });

  it('continue in A while B is held: A waits, the board stands; it goes on when B continues', async () => {
    const { board, a, b } = open();
    await a.ask('?');
    await b.ask('?');
    expect(await a.ask('Z0,50,2')).toBe('OK');
    a.send('c');
    await new Promise((r) => setTimeout(r, 100));
    expect(board.holds()).toEqual([{ chipId: 'B', owner: 'gdb' }]);
    expect(board.timeNs).toBe(0);
    expect(await none(a)).toBe(true);
    b.send('c'); // the application would show "waiting for the session of B" until now
    const stop = await a.next(3000);
    expect(stop).toMatch(/^T05/);
    expect(board.timeNs).toBe(2500);
  });

  it('step of A with a breakpoint of B inside the interval: A gets SIGTRAP for the step, B for its breakpoint; both stand in the board cut', async () => {
    const { board, a, b } = open();
    await a.ask('?');
    await b.ask('?');
    expect(await b.ask('Z0,c,2')).toBe('OK'); // B (48 MHz): 4th instruction at 62 ns, inside the step of A (0…125 ns)
    b.send('c');
    a.send('s');
    const sa = await a.next();
    const sb = await b.next();
    expect(sa).toMatch(/^T05/);
    expect(pcOf(sa)).toBe(4);
    expect(sb).toMatch(/^T05/);
    expect(pcOf(sb)).toBe(0xc);
    expect(board.timeNs).toBe(62);
  });

  it('a step while another chip is held by its session stays pending and completes after the board goes on', async () => {
    const { board, a, b } = open({ clocks: [24_000_000, 24_000_000] });
    await a.ask('?');
    await b.ask('?');
    expect(await a.ask('Z0,50,2')).toBe('OK');
    a.send('c');
    b.send('c');
    expect(await a.next()).toMatch(/^T05/); // A stands at its breakpoint (2500 ns), B is "running"
    b.session.receive(Uint8Array.of(0x03));
    expect(await b.next()).toMatch(/^T02/);
    expect(board.holds().map((h) => h.chipId).sort()).toEqual(['A', 'B']);
    b.send('s'); // B steps while A is held by its session: the step waits
    expect(await none(b)).toBe(true);
    const pcB = board.chip('B').cpu.pc;
    a.send('c'); // A goes on: the board runs and the step of B is done
    const sb = await b.next(3000);
    expect(sb).toMatch(/^T05/);
    expect(pcOf(sb)).toBe(pcB + 4);
  });

  it('a session that leaves (disconnect) releases its hold: the board goes on', async () => {
    const { board, a, b } = open();
    await a.ask('?');
    await b.ask('?');
    a.send('c');
    b.send('D');
    await new Promise((r) => setTimeout(r, 50));
    expect(board.holds().some((h) => h.chipId === 'B')).toBe(false);
  });
});

describe('two sessions, mode "stop all sessions" (A-014)', () => {
  it('a breakpoint of A sends SIGINT to the waiting session of B too; both chips are held; continue in both lets the board go on', async () => {
    const { board, a, b } = open({ stopAll: true });
    await a.ask('?');
    await b.ask('?');
    expect(await a.ask('Z0,50,2')).toBe('OK');
    a.send('c');
    b.send('c');
    const sa = await a.next();
    const sb = await b.next();
    expect(sa).toMatch(/^T05/);
    expect(sb).toMatch(/^T02/);
    expect(board.holds().map((h) => h.chipId).sort()).toEqual(['A', 'B']);
    expect(board.chip('B').debug.halted).toBe(true);
    expect(board.timeNs).toBe(2500);
    // both continue: the board runs again
    expect(await a.ask('z0,50,2')).toBe('OK');
    a.send('c');
    b.send('c');
    await new Promise((r) => setTimeout(r, 100));
    expect(board.timeNs).toBeGreaterThan(2500);
    expect(board.holds()).toEqual([]);
  });
});

export { HaltReason };
