// GDB servers inside the desktop's utility process logic (ZADANI.md §10.2–§10.4): a real TCP client talks to the stub of a
// board that is run by the controller. A stop caused by GDB shows in the UI events, a pause from the UI reaches GDB,
// a taken port is reported, the servers listen on the loopback interface only and close with the process.
import { readFileSync } from 'node:fs';
import net from 'node:net';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { Board } from '@ch32v003/core';
import type { EmuEvent } from '@ch32v003/core';
import { PacketParser, encodePacket } from '@ch32v003/gdb';
import { afterEach, describe, expect, it } from 'vitest';
import { BoardController } from '../src/utility/controller';
import type { WindowWatch } from '../src/utility/controller';
import { GdbServers } from '../src/utility/gdbServers';
import { fakeEnv } from './fakeEnv';

const here = path.dirname(fileURLToPath(import.meta.url));
const fw = (name: string): Uint8Array => new Uint8Array(readFileSync(path.resolve(here, '../../../firmware/prebuilt', name)));

let cleanup: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const f of cleanup.reverse()) await f();
  cleanup = [];
});

async function setup(elf = 'debug_target.elf', windows: WindowWatch | null = null) {
  const board = new Board({ chips: [{ chipId: 'chip0', timing: { model: 'instruction' } }] });
  const f = fakeEnv(5, board);
  const events: EmuEvent[] = [];
  const c = new BoardController(board, f.env, (e) => events.push(e), null, windows);
  c.loadElf('chip0', fw(elf), elf);
  c.handle({ type: 'setSpeed', mode: 'max' }, () => {});
  const gdb = new GdbServers();
  const err = await gdb.start(c, new Map([['chip0', 0]]));
  expect(err).toBeNull();
  cleanup.push(() => gdb.stop());
  const server = gdb.running[0]!;
  const sock = net.connect(server.port, '127.0.0.1');
  await new Promise((r) => sock.once('connect', r));
  cleanup.push(() => void sock.destroy());
  const parser = new PacketParser();
  const queue: string[] = [];
  const waiters: Array<(s: string) => void> = [];
  sock.on('data', (d) => {
    for (const i of parser.push(d)) {
      if (i.kind !== 'packet') continue;
      const text = String.fromCharCode(...i.payload);
      const w = waiters.shift();
      if (w) w(text);
      else queue.push(text);
    }
  });
  const send = (p: string): void => void sock.write(encodePacket(p));
  /** Wait for a reply while the fake clock drives the board (the driver loop needs it). */
  const next = async (drive = false): Promise<string> => {
    for (let i = 0; i < 400; i++) {
      const q = queue.shift();
      if (q !== undefined) return q;
      if (drive) f.advance(f.wallNow() + 20);
      await new Promise((r) => setTimeout(r, 5));
    }
    throw new Error('no reply from the stub');
  };
  const last = <T extends EmuEvent['type']>(type: T): Extract<EmuEvent, { type: T }> => [...events].reverse().find((e) => e.type === type) as Extract<EmuEvent, { type: T }>;
  return { board, f, c, gdb, server, sock, send, next, last, events };
}

describe('GDB servers of the utility process', () => {
  it('listen on the loopback interface only, on the port announced to the UI', async () => {
    const s = await setup();
    expect(s.server.address()!.host).toBe('127.0.0.1');
    expect(s.c.chipInfo('chip0').gdbPort).toBe(s.server.port);
    s.send('?');
    expect(await s.next()).toMatch(/^T05/);
    // connecting halted the chip and the UI sees who holds it
    expect(s.c.boardState().holds).toEqual([{ chipId: 'chip0', owner: 'gdb' }]);
    expect(s.c.chipState('chip0')).toMatchObject({ state: 'halted', heldBy: 'gdb' });
  });

  it('a breakpoint stop caused by GDB shows in the UI; the UI Run stays blocked while GDB holds the chip', async () => {
    const s = await setup();
    const main = s.board.chip('chip0').symbolAddress('outer')!;
    s.send(`Z0,${main.toString(16)},2`);
    expect(await s.next()).toBe('OK');
    s.send('vCont;c');
    const stop = await s.next(true);
    expect(stop).toMatch(/^T05/);
    expect(s.last('chipState')).toMatchObject({ state: 'halted', haltReason: 'breakpoint', heldBy: 'gdb' });
    expect(s.last('chipState').regs[16]).toBe(main);
    expect(s.last('boardState')).toMatchObject({ running: false, holds: [{ chipId: 'chip0', owner: 'gdb' }] });
    // the UI's Run does not take the chip away from GDB
    s.c.handle({ type: 'run' }, () => {});
    s.f.advance(s.f.wallNow() + 20);
    expect(s.last('boardState').stopped).toBe('held');
    expect(s.board.chip('chip0').debug.halted).toBe(true);
  }, 60_000);

  it('a step from GDB is visible in the UI events', async () => {
    const s = await setup();
    s.send('s');
    expect(await s.next()).toMatch(/^T05/);
    expect(s.last('chipState')).toMatchObject({ state: 'halted', haltReason: 'step' });
  });

  it('Pause in the UI while GDB waits for a stop: GDB gets SIGINT', async () => {
    const s = await setup();
    s.send('c');
    for (let i = 0; i < 5; i++) {
      s.f.advance(s.f.wallNow() + 20);
      await new Promise((r) => setTimeout(r, 5));
    }
    expect(s.last('boardState').running).toBe(true);
    s.c.handle({ type: 'pause' }, () => {});
    expect(await s.next()).toMatch(/^T02/);
    expect(s.last('chipState')).toMatchObject({ state: 'halted', haltReason: 'pause', heldBy: 'gdb' });
  }, 60_000);

  it('a board paused because a window does not keep up: GDB hears nothing, and after Continue its Ctrl-C still works (F13, R5)', async () => {
    let busy = false;
    const s = await setup('debug_target.elf', { restart: () => {}, overloaded: () => busy, lessOutput: () => {} });
    const drive = async (until: () => boolean): Promise<void> => {
      for (let i = 0; i < 200 && !until(); i++) {
        s.f.advance(s.f.wallNow() + 20);
        await new Promise((r) => setTimeout(r, 2));
      }
    };
    s.send('c');
    await drive(() => s.last('boardState').running);
    busy = true;
    await drive(() => s.last('boardState').overload !== undefined);
    expect(s.last('boardState')).toMatchObject({ running: false, holds: [], overload: [] });
    expect(s.board.chip('chip0').debug.halted).toBe(false);
    let heard: string | null = null;
    const stop = s.next(true).then((text) => (heard = text));
    await new Promise((r) => setTimeout(r, 200));
    expect(heard).toBeNull();
    const timeNs = s.board.timeNs;
    s.c.handle({ type: 'overloadAnswer', answer: 'continue' }, () => {});
    await drive(() => s.board.timeNs > timeNs);
    expect(s.board.timeNs).toBeGreaterThan(timeNs);
    s.sock.write(Uint8Array.of(3));
    expect(await stop).toMatch(/^T02/);
  }, 60_000);

  it('detach releases the chip: it goes on with the board', async () => {
    const s = await setup();
    s.send('D');
    expect(await s.next()).toBe('OK');
    await new Promise((r) => setTimeout(r, 20));
    expect(s.board.holds()).toEqual([]);
    s.f.advance(s.f.wallNow() + 30);
    expect(s.last('boardState').running).toBe(true);
    s.c.handle({ type: 'pause' }, () => {});
  });

  it('a port that is already in use is reported with a clear message; the other chips keep their servers', async () => {
    const blocker = net.createServer();
    await new Promise<void>((r) => blocker.listen(0, '127.0.0.1', () => r()));
    cleanup.push(() => new Promise<void>((r) => blocker.close(() => r())));
    const port = (blocker.address() as net.AddressInfo).port;
    const board = new Board({ chips: [{ chipId: 'chip0' }] });
    const c = new BoardController(board, fakeEnv(5, board).env, () => {});
    const gdb = new GdbServers();
    const err = await gdb.start(c, new Map([['chip0', port]]));
    expect(err).toMatch(new RegExp(`GDB port ${port} of chip chip0 is already in use`));
    expect(gdb.running).toHaveLength(0);
    expect(c.chipInfo('chip0').gdbPort).toBeNull();
  });

  it('stop() closes the listener and the connections (clean shutdown, ZADANI.md §3.1 bod 7)', async () => {
    const s = await setup();
    const closed = new Promise<void>((r) => s.sock.once('close', () => r()));
    await s.gdb.stop();
    await closed;
    await expect(new Promise((res, rej) => net.connect(s.server.port, '127.0.0.1').once('connect', res).once('error', rej))).rejects.toBeDefined();
    expect(s.board.holds()).toEqual([]); // the hold of the dropped connection is released
  });

  it('flashModified tells the UI that the flash no longer holds the loaded ELF (after a load from GDB)', async () => {
    const s = await setup();
    expect(s.c.chipInfo('chip0').flashModified).toBe(false);
    s.send('M100,4:13000000');
    expect(await s.next()).toBe('OK');
    expect(s.c.chipInfo('chip0').flashModified).toBe(true);
  });

  it('monitor elf <path> (F5 in VS Code) loads the build like Open ELF…: the UI gets its name, symbols and lines, the flash matches it', async () => {
    const s = await setup('blink.elf');
    const file = path.resolve(here, '../../../firmware/prebuilt', 'debug_target.elf');
    const hex = [...new TextEncoder().encode(`elf ${file}`)].map((b) => b.toString(16).padStart(2, '0')).join('');
    const before = s.events.length;
    s.send(`qRcmd,${hex}`);
    let reply = await s.next();
    while (/^O[0-9a-f]+$/.test(reply) && reply !== 'OK') reply = await s.next();
    expect(reply).toBe('OK');
    const info = s.events.slice(before).reverse().find((e) => e.type === 'chipInfo') as Extract<EmuEvent, { type: 'chipInfo' }> | undefined;
    expect(info?.firmware).toBe('debug_target.elf');
    expect(s.c.firmware().files.get('chip0')?.path).toBe(file); // `Save board…` refers to the build that was loaded
    expect(info?.symbols.some((x) => x.name === 'outer')).toBe(true);
    expect(info?.lines).not.toBeNull();
    expect(s.c.chipInfo('chip0').flashModified).toBe(false);
    // the chip stays with the session, halted before the first instruction; the UI shows it halted
    expect(s.board.holds()).toEqual([{ chipId: 'chip0', owner: 'gdb' }]);
    expect(s.board.chip('chip0').cpu.pc).toBe(0);
  });
});
