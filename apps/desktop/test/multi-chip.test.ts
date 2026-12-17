// M10: the board of several chips in the controller and the stores of the UI (ZADANI.md §4, §10.2, §12): nets and wires, waveforms up to the confirmed time,
// the same moment in every chip at a stop, GDB mode and scheduler, the logic analyzer store, the UART decoder, the warning filter.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { MessageChannel } from 'node:worker_threads';
import { createPinia, setActivePinia } from 'pinia';
import { Board } from '@ch32v003/core';
import type { EmuCommand, EmuEvent } from '@ch32v003/core';
import { beforeEach, describe, expect, it } from 'vitest';
import { BoardController } from '../src/utility/controller';
import { decodeUart } from '../src/renderer/src/lib/uart';
import { useAnalyzerStore } from '../src/renderer/src/stores/analyzer';
import { useChipsStore } from '../src/renderer/src/stores/chips';
import { useEmuStore } from '../src/renderer/src/stores/emu';
import type { PortLike } from '../src/renderer/src/emuLink';
import { fakeEnv } from './fakeEnv';

const here = path.dirname(fileURLToPath(import.meta.url));
const fw = (name: string): Uint8Array => new Uint8Array(readFileSync(path.resolve(here, '../../../firmware/prebuilt', name)));

function pingBoard(extra: Record<string, unknown> = {}) {
  const board = new Board({
    chips: [{ chipId: 'A' }, { chipId: 'B' }],
    nets: [
      { id: 'AB', pins: ['A.PD5', 'B.PD6'] },
      { id: 'BA', pins: ['B.PD5', 'A.PD6'] },
    ],
    ...extra,
  });
  const f = fakeEnv(5, board);
  const events: EmuEvent[] = [];
  const c = new BoardController(board, f.env, (e) => events.push(e));
  c.loadElf('A', fw('uart_ping_a.elf'), 'uart_ping_a.elf');
  c.loadElf('B', fw('uart_ping_b.elf'), 'uart_ping_b.elf');
  const send = (cmd: EmuCommand): EmuEvent[] => {
    const replies: EmuEvent[] = [];
    c.handle(cmd, (e) => replies.push(e));
    return replies;
  };
  return { board, f, c, events, send };
}

describe('controller of a board of two chips', () => {
  it('announces both chips, the nets with their members and the wires between the chips', () => {
    const s = pingBoard();
    const snap = s.c.snapshotEvents();
    expect(snap.filter((e) => e.type === 'chipInfo').map((e) => (e as { chipId: string }).chipId)).toEqual(['A', 'B']);
    const nets = snap.find((e) => e.type === 'boardNets') as Extract<EmuEvent, { type: 'boardNets' }>;
    expect([...nets.nets.find((n) => n.name === 'AB')!.members].sort()).toEqual(['A.PD5', 'B.PD6']);
    setActivePinia(createPinia());
    const chips = useChipsStore();
    for (const e of snap) chips.onEvent(e);
    expect(chips.wires.map((w) => w.name).sort()).toEqual(['AB', 'BA']);
    expect([...chips.wires.find((w) => w.name === 'AB')!.pins].sort()).toEqual(['A.PD5', 'B.PD6']);
  });

  it('waveforms are read up to the confirmed time only, in the order of the changes', () => {
    const s = pingBoard();
    s.send({ type: 'setSpeed', mode: 'max' });
    s.send({ type: 'run' });
    s.f.advance(5 * 5 * 3); // a few ms of board time
    s.send({ type: 'pause' });
    const confirmed = s.board.confirmedTimeNs;
    const r = s.send({ type: 'readWaveforms', nets: ['AB', 'BA', 'nope'], fromNs: 0, toNs: confirmed + 10_000_000, reqId: 7 })[0] as Extract<EmuEvent, { type: 'waveforms' }>;
    expect(r.type).toBe('waveforms');
    expect(r.reqId).toBe(7);
    expect(r.toNs).toBe(confirmed); // never beyond the confirmed time
    expect(r.nets.map((n) => n.name)).toEqual(['AB', 'BA']);
    for (const n of r.nets) {
      for (let k = 1; k < n.edges.length; k++) expect(n.edges[k]![0]).toBeGreaterThanOrEqual(n.edges[k - 1]![0]);
      expect(n.edges.every((e) => e[0] <= confirmed)).toBe(true);
    }
  });

  it('at a stop every chip stands in the same cut: the chips show the same board time (± one instruction)', () => {
    const s = pingBoard();
    s.send({ type: 'setBreakpoint', chipId: 'A', addr: s.board.chip('A').symbolAddress('USART1_IRQHandler')!, enabled: true });
    s.send({ type: 'setSpeed', mode: 'max' });
    s.send({ type: 'run' });
    s.f.advance(5 * 60);
    const stopped = s.events.filter((e) => e.type === 'boardState').at(-1) as Extract<EmuEvent, { type: 'boardState' }>;
    expect(stopped.running).toBe(false);
    const a = s.c.chipState('A');
    const b = s.c.chipState('B');
    expect(a.haltReason).toBe('breakpoint');
    expect(Math.abs(a.timeNs - b.timeNs)).toBeLessThan(500); // both chips at the stop of A, B stands in the same cut
    expect(a.timeNs).toBe(s.board.timeNs);
  });

  // Lesson 4, step 5: B hit a breakpoint, A was stopped with it while it sleeps on a `wfi`: it is not "halted", yet it can be stepped (ZADANI.md §10.4).
  function sleepingA() {
    const s = pingBoard();
    s.send({ type: 'setBreakpoint', chipId: 'B', addr: s.board.chip('B').symbolAddress('USART1_IRQHandler')!, enabled: true });
    s.send({ type: 'setSpeed', mode: 'max' });
    s.send({ type: 'run' });
    s.f.advance(5 * 60);
    expect(s.c.boardState().running).toBe(false);
    expect(s.c.chipState('B')).toMatchObject({ state: 'halted', haltReason: 'breakpoint' });
    expect(s.c.chipState('A').state).toBe('sleeping');
    return s;
  }

  for (const cmd of ['step', 'stepOver', 'stepOut'] as const) {
    it(`${cmd} of a chip that sleeps while the board stands executes an instruction of it`, () => {
      const s = sleepingA();
      const before = s.c.chipState('A').cycles;
      s.send({ type: cmd, chipId: 'A' });
      expect(s.c.chipState('A')).toMatchObject({ state: 'halted', haltReason: 'step' });
      expect(s.c.chipState('A').cycles).toBeGreaterThan(before);
    });
  }

  it('the GDB mode and the scheduler are set from the UI and published in the state of the board', () => {
    const s = pingBoard();
    expect(s.c.boardState().stopAll).toBe(false);
    expect(s.c.boardState().scheduler).toBe('causal');
    s.send({ type: 'setStopAll', enabled: true });
    s.send({ type: 'setScheduler', scheduler: 'lockstep' });
    expect(s.board.stopAllSessions).toBe(true);
    expect(s.board.scheduler).toBe('lockstep');
    const st = s.events.filter((e) => e.type === 'boardState').at(-1) as Extract<EmuEvent, { type: 'boardState' }>;
    expect(st).toMatchObject({ stopAll: true, scheduler: 'lockstep' });
  });

  it('the variation mode shows what it drew', () => {
    const s = pingBoard({ profile: 'standalone', seed: 5 });
    const drawn = s.c.boardState().drawn!;
    expect(drawn).toHaveLength(2);
    expect(drawn[0]).toMatch(/^A: HSI [\d ]+ Hz \([+-]\d+\.\d\d %\), LSI [\d ]+ Hz \([+-]\d+\.\d %\), flash [23]\.\d\d \/ [23]\.\d\d \/ [23]\.\d\d ms, RAM pattern seed 5$/);
  });
});

describe('UART decoder of the logic analyzer', () => {
  it('decodes 8N1 frames by time, finds a framing error, handles back-to-back bytes', () => {
    const baud = 115200;
    const bit = 1e9 / baud;
    const edges: Array<[number, 0 | 1]> = [];
    let t = 1000;
    let level: 0 | 1 = 1;
    const set = (l: 0 | 1, at: number): void => {
      if (l !== level) edges.push([Math.round(at), l]);
      level = l;
    };
    for (const byte of [0x61, 0x00, 0xff]) {
      set(0, t);
      for (let i = 0; i < 8; i++) set(((byte >> i) & 1) as 0 | 1, t + (1 + i) * bit);
      set(1, t + 9 * bit);
      t += 10 * bit;
    }
    const frames = decodeUart({ initial: 1, edges }, baud);
    expect(frames.map((f) => f.byte)).toEqual([0x61, 0x00, 0xff]);
    expect(frames.every((f) => f.ok)).toBe(true);
    // a stop bit that is 0 is flagged
    const bad = decodeUart({ initial: 1, edges: [[1000, 0], [1000 + 9 * Math.round(bit), 0 as 0 | 1]] }, baud);
    expect(bad.length === 0 || !bad[0]!.ok).toBe(true);
  });
});

describe('analyzer store', () => {
  beforeEach(() => setActivePinia(createPinia()));

  it('requests the waveforms of the selected nets and keeps the latest answer; the cursor follows the stop of the board', async () => {
    const { port1, port2 } = new MessageChannel();
    const seen: EmuCommand[] = [];
    port2.on('message', (cmd: EmuCommand) => {
      seen.push(cmd);
      if (cmd.type === 'readWaveforms') {
        port2.postMessage({ type: 'waveforms', reqId: cmd.reqId, fromNs: cmd.fromNs, toNs: cmd.toNs, confirmedNs: cmd.toNs, nets: cmd.nets.map((name) => ({ name, initial: 1, edges: [[cmd.fromNs + 10, 0]], anomaly: false })) } satisfies EmuEvent);
      }
    });
    const emu = useEmuStore();
    const adapted: PortLike = { postMessage: (m) => port1.postMessage(m), start: () => port1.start?.(), close: () => port1.close(), onmessage: null };
    port1.on('message', (data) => adapted.onmessage?.({ data }));
    emu.attach(adapted);
    port2.postMessage({ type: 'boardState', running: false, timeNs: 5_000_000, mode: 'max', factor: 1, ratio: 0, stopped: 'halted', holds: [], profile: 'dev', seed: 0 } satisfies EmuEvent);
    await new Promise((r) => setTimeout(r, 30));
    const an = useAnalyzerStore();
    an.toggle('AB');
    an.toggle('BA');
    an.toggle('AB');
    expect(an.selected).toEqual(['BA']);
    await an.refresh();
    expect(an.waves.map((w) => w.name)).toEqual(['BA']);
    expect(an.range.toNs).toBe(5_000_000);
    expect(an.cursor).toBe(5_000_000); // the stop of the board
    an.cursorNs = 1234;
    expect(an.cursor).toBe(1234);
    expect(seen.some((c) => c.type === 'readWaveforms' && c.nets.length === 1)).toBe(true);
    port1.close();
    port2.close();
  });
});

describe('warning filter and detached panels', () => {
  beforeEach(() => setActivePinia(createPinia()));

  it('the store knows which panels live in windows of their own', () => {
    const emu = useEmuStore();
    expect(emu.detached).toEqual([]);
    emu.setDetached(['B']);
    expect(emu.detached).toEqual(['B']);
  });
});
