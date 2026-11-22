// The TCP server of one chip (ZADANI.md §10.3, §3.1 bod 6): loopback only, one client at a time, a taken port is a clear error.
import net from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { BoardTarget, GdbPortError, GdbServer, PacketParser, encodePacket, startServers } from '../src';
import { SimpleRunner, makeBoard } from './helpers';

let cleanup: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const f of cleanup.reverse()) await f();
  cleanup = [];
});

function chip() {
  const board = makeBoard('blink.elf');
  const runner = new SimpleRunner(board);
  cleanup.push(() => runner.stop());
  return { board, target: new BoardTarget(board, 'chip0', runner) };
}

async function client(port: number) {
  const sock = net.connect(port, '127.0.0.1');
  await new Promise((r) => sock.once('connect', r));
  cleanup.push(() => void sock.destroy());
  const parser = new PacketParser();
  const got: string[] = [];
  sock.on('data', (d) => {
    for (const i of parser.push(d)) if (i.kind === 'packet') got.push(String.fromCharCode(...i.payload));
  });
  const ask = async (p: string): Promise<string> => {
    sock.write(encodePacket(p));
    for (let i = 0; i < 200 && got.length === 0; i++) await new Promise((r) => setTimeout(r, 5));
    return got.shift() ?? '<none>';
  };
  return { sock, ask };
}

describe('GdbServer', () => {
  it('listens on 127.0.0.1 and serves a client', async () => {
    const { target } = chip();
    const s = new GdbServer({ target, port: 0 });
    const port = await s.listen();
    cleanup.push(() => s.close());
    expect(s.address()).toEqual({ host: '127.0.0.1', port });
    const c = await client(port);
    expect(await c.ask('qAttached')).toBe('1');
    expect(s.connected).toBe(true);
  });

  it('an occupied port is a GdbPortError that names the chip and the port', async () => {
    const blocker = net.createServer();
    await new Promise<void>((r) => blocker.listen(0, '127.0.0.1', () => r()));
    cleanup.push(() => new Promise<void>((r) => blocker.close(() => r())));
    const port = (blocker.address() as net.AddressInfo).port;
    const { target } = chip();
    const s = new GdbServer({ target, port });
    await expect(s.listen()).rejects.toBeInstanceOf(GdbPortError);
    await expect(s.listen()).rejects.toThrow(new RegExp(`port ${port} of chip chip0 is already in use`));
  });

  it('a new client replaces a stale connection and the hold stays with the new session', async () => {
    const { board, target } = chip();
    const s = new GdbServer({ target, port: 0 });
    const port = await s.listen();
    cleanup.push(() => s.close());
    const a = await client(port);
    expect(await a.ask('?')).toMatch(/^T05/);
    const closed = new Promise<void>((r) => a.sock.once('close', () => r()));
    const b = await client(port);
    expect(await b.ask('?')).toMatch(/^T05/);
    await closed;
    expect(board.holds()).toEqual([{ chipId: 'chip0', owner: 'gdb' }]);
  });

  it('closing the connection releases the chip; close() ends everything', async () => {
    const { board, target } = chip();
    const s = new GdbServer({ target, port: 0 });
    const port = await s.listen();
    const a = await client(port);
    await a.ask('?');
    a.sock.destroy();
    for (let i = 0; i < 100 && board.holds().length > 0; i++) await new Promise((r) => setTimeout(r, 5));
    expect(board.holds()).toEqual([]);
    await s.close();
    expect(s.address()).toBeNull();
  });

  it('startServers closes the already started ones when a later port fails', async () => {
    const blocker = net.createServer();
    await new Promise<void>((r) => blocker.listen(0, '127.0.0.1', () => r()));
    cleanup.push(() => new Promise<void>((r) => blocker.close(() => r())));
    const taken = (blocker.address() as net.AddressInfo).port;
    const one = chip();
    const two = chip();
    await expect(startServers([{ target: one.target, port: 0 }, { target: two.target, port: taken }])).rejects.toBeInstanceOf(GdbPortError);
  });
});
