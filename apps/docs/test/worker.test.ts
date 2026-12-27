// M18: the live emulator in a Web Worker gives the same output as `core` in Node (ZADANI.md §12.2): the same console text and the same histories of the nets
// for the same board and seed. The test runs the code of the Worker itself (`emulator.worker.ts`, its message handler and BoardHost) with a stand-in for the
// scope of a Worker; every message is passed through `structuredClone`, as a real Worker boundary would do.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { HaltReason } from '@ch32v003/core';
import type { EmuCommand, EmuEvent, WaveformInfo } from '@ch32v003/core';
import { loadBoardData } from '@desktop/utility/boardData';
import { BoardController } from '@desktop/utility/controller';

const repo = path.resolve(import.meta.dirname, '../../..');

function lesson(id: string) {
  const l = JSON.parse(readFileSync(path.join(repo, 'apps/desktop/lessons', id, 'lesson.json'), 'utf8')) as { board: { chips: Array<{ id: string; firmware: string }> } };
  const firmware = l.board.chips.map((c) => {
    const bytes = new Uint8Array(readFileSync(path.join(repo, 'firmware/prebuilt', c.firmware)));
    return { chipId: c.id, name: c.firmware, bytes: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer };
  });
  return { boardText: JSON.stringify(l.board), firmware };
}

// ---- the scope of a Worker, and the page behind it: it takes the publications apart and confirms them
const events: EmuEvent[] = [];
let scope: { postMessage(m: unknown): void; onmessage: ((e: { data: unknown }) => void) | null };
beforeAll(async () => {
  scope = {
    postMessage: (m) => {
      const e = structuredClone(m) as EmuEvent;
      if (e.type !== 'publication') return void events.push(e);
      events.push(...e.events);
      setTimeout(() => scope.onmessage?.({ data: { type: 'published', seq: e.seq } }), 0);
    },
    onmessage: null,
  };
  (globalThis as unknown as { self: unknown }).self = scope;
  await import('../.vitepress/theme/emulator.worker');
});
afterAll(() => {
  delete (globalThis as { self?: unknown }).self;
});

const send = (c: EmuCommand): void => scope.onmessage!({ data: structuredClone(c) });
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
async function until(pred: () => boolean, ms = 60_000): Promise<void> {
  const t0 = Date.now();
  while (!pred()) {
    if (Date.now() - t0 > ms) throw new Error('timed out');
    await sleep(10);
  }
}

/** What the page sees: the console of every chip, the confirmed board time. */
function seen(): { text: Map<string, string>; timeNs: number; running: boolean } {
  const dec = new Map<string, TextDecoder>();
  const text = new Map<string, string>();
  let timeNs = 0;
  let running = false;
  for (const e of events) {
    if (e.type === 'console') {
      const d = dec.get(e.chipId) ?? dec.set(e.chipId, new TextDecoder()).get(e.chipId)!;
      text.set(e.chipId, (text.get(e.chipId) ?? '') + d.decode(e.bytes, { stream: true }));
    } else if (e.type === 'boardState') {
      timeNs = e.timeNs;
      running = e.running;
    }
  }
  return { text, timeNs, running };
}

let req = 0;
async function waveforms(nets: string[], toNs: number): Promise<readonly WaveformInfo[]> {
  const reqId = ++req;
  send({ type: 'readWaveforms', nets, fromNs: 0, toNs, reqId });
  await until(() => events.some((e) => e.type === 'waveforms' && e.reqId === reqId));
  return (events.find((e) => e.type === 'waveforms' && e.reqId === reqId) as Extract<EmuEvent, { type: 'waveforms' }>).nets;
}

/** The same board run by `core` in Node up to `toNs`: console text per chip and waveforms. */
function reference(id: string, toNs: number, nets: string[]) {
  const l = lesson(id);
  const loaded = loadBoardData(l.boardText, l.firmware);
  const board = loaded.board;
  board.runUntilTime(toNs);
  board.halt(HaltReason.PAUSE);
  const dec = new Map<string, TextDecoder>();
  const text = new Map<string, string>();
  for (const o of board.takeConfirmedOutput()) {
    const d = dec.get(o.chipId) ?? dec.set(o.chipId, new TextDecoder()).get(o.chipId)!;
    text.set(o.chipId, (text.get(o.chipId) ?? '') + d.decode(o.bytes, { stream: true }));
  }
  const controller = new BoardController(board, { now: () => 0, yieldThen: () => {}, later: () => () => {} }, () => {});
  const wave = (controller.waveforms(1, nets, 0, toNs) as Extract<EmuEvent, { type: 'waveforms' }>).nets;
  return { text, wave, confirmedNs: board.confirmedTimeNs };
}

describe('the Web Worker is the emulator of the application behind a port', () => {
  it('answers a ping and describes its first board on refresh', async () => {
    send({ type: 'ping', seq: 3 });
    send({ type: 'refresh' });
    await sleep(10);
    expect(events).toContainEqual({ type: 'pong', seq: 3, host: 'web worker' });
    expect(events.some((e) => e.type === 'boardState')).toBe(true);
    expect(events.some((e) => e.type === 'chipInfo' && e.chipId === 'chip0')).toBe(true);
  });

  for (const [id, mark, nets] of [
    ['01-blink-and-printf', 'blink 1', ['PD6']],
    ['04-two-chips', 'B: echo 2', ['AB', 'BA']],
  ] as const) {
    it(`${id}: the same console and the same histories of the nets as core in Node`, async () => {
      events.length = 0;
      const l = lesson(id);
      send({ type: 'openBoard', board: l.boardText, firmware: l.firmware });
      expect(events.some((e) => e.type === 'boardReplaced')).toBe(true);
      send({ type: 'setSpeed', mode: 'max' });
      send({ type: 'run' });
      await until(() => [...seen().text.values()].some((t) => t.includes(mark)));
      send({ type: 'pause' });
      await until(() => !seen().running);
      const w = seen();
      expect(w.timeNs).toBeGreaterThan(0);
      const ref = reference(id, w.timeNs, [...nets]);
      expect(ref.confirmedNs).toBe(w.timeNs);
      // the console: exactly the same text, chip by chip
      expect([...w.text.keys()].sort()).toEqual([...ref.text.keys()].sort());
      for (const [chip, text] of ref.text) expect(w.text.get(chip), `console of ${chip}`).toBe(text);
      // the nets: every edge at the same time
      const got = await waveforms([...nets], w.timeNs);
      expect(got.length).toBe(nets.length);
      for (const g of got) {
        const r = ref.wave.find((x) => x.name === g.name)!;
        expect(g.initial, `initial level of ${g.name}`).toBe(r.initial);
        expect(g.edges.length, `edges of ${g.name}`).toBeGreaterThan(1);
        expect(g.edges, `edges of ${g.name}`).toEqual(r.edges);
      }
    }, 120_000);
  }

  it('a board that cannot be opened is an error event, not a dead Worker', async () => {
    events.length = 0;
    send({ type: 'openBoard', board: '{ nope', firmware: [] });
    expect(events.some((e) => e.type === 'error')).toBe(true);
    events.length = 0;
    send({ type: 'refresh' });
    await until(() => events.some((e) => e.type === 'boardState'), 5_000);
  });
});
