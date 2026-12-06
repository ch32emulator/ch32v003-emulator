// M15: the session file (ZADANI.md §7.4, §13): a run with inputs from the UI (button, text to the console, analog source) is exported and
// replayed on a new board of a new instance: the same histories of the nets, the same output, the same final state. Errors: wrong
// firmware, another timing table, another version, a damaged file.
import { describe, expect, it } from 'vitest';
import { Board } from '../src/board/board';
import type { BoardConfig } from '../src/board/board';
import { SessionError, parseSession, sessionToText, SESSION_FORMAT_VERSION } from '../src/snapshot/session';
import { base64Decode, base64Encode, decodeValue, encodeValue } from '../src/snapshot/codec';
import { sha256Hex } from '../src/util/sha256';
import { utf8Decode } from '../src/util/utf8';
import { describeBoard } from './helpers/compare';
import { firmware } from './helpers/machine';

const MS = 1_000_000;

const CONFIG: BoardConfig = {
  chips: [
    { chipId: 'btn', timing: { model: 'calibrated' } },
    { chipId: 'con', timing: { model: 'calibrated' } },
    { chipId: 'adc', timing: { model: 'calibrated' } },
  ],
  components: [{ id: 'pu', type: 'pullup' }, { id: 'sw1', type: 'button' }, { id: 'v', type: 'analog', volts: 1 }],
  nets: [
    { id: 'BTN', pins: ['btn.PD3', 'pu.a', 'sw1.a'] },
    { id: 'a7', pins: ['adc.PD4', 'v.out'] },
  ],
  seed: 7,
  reverse: { intervalNs: 20 * MS },
};
const FW = { btn: 'button_input.elf', con: 'debugprintfdemo.elf', adc: 'adc_polled.elf' } as const;

class Console {
  readonly text: Record<string, number[]> = {};
  constructor(private readonly b: Board) {}
  take(): Record<string, string> {
    for (const o of this.b.takeConfirmedOutput()) (this.text[o.chipId] ??= []).push(...o.bytes);
    return Object.fromEntries(Object.entries(this.text).map(([k, v]) => [k, utf8Decode(v)]));
  }
}

function record(): { board: Board; console: Console } {
  const board = new Board(CONFIG);
  for (const [id, elf] of Object.entries(FW)) board.loadElf(id, firmware(elf));
  return { board, console: new Console(board) };
}

/** A run with every kind of input: button, console text, analog source and a pin forced from the UI (`scale` shortens it). */
function drive(b: Board, scale = 1): void {
  const t = (ms: number): number => Math.round(ms * scale) * MS;
  b.runUntilTime(t(60));
  b.setButton('sw1', true);
  b.runUntilTime(t(120));
  b.sendConsoleInput('con', 'x');
  b.setAnalog('v', 2.5);
  b.runUntilTime(t(200));
  b.forcePin('btn', 'PC0', '1');
  b.runUntilTime(t(260));
  b.setButton('sw1', false);
  b.setAnalog('v', 0.4);
  b.runUntilTime(t(330));
}

describe('session file', () => {
  it('a run with inputs from the UI, exported and replayed on a new board: the same histories, output and final state', () => {
    const { board: a, console: ca } = record();
    drive(a);
    a.halt();
    const wantText = ca.take();
    expect(wantText.btn).toContain('PD3=0'); // the inputs really changed the run
    expect(wantText.con).toContain('[x]');
    expect(wantText.adc).toBeDefined();

    const file = sessionToText(a.exportSession({ embedFirmware: true }));
    // another instance: only the text of the file
    const session = parseSession(file);
    expect(session.formatVersion).toBe(SESSION_FORMAT_VERSION);
    expect(session.journal.length).toBeGreaterThanOrEqual(6);
    const b = Board.fromSession(session);
    const cb = new Console(b);
    b.runUntilTime(330 * MS);
    b.halt();
    const gotText = cb.take();
    expect(gotText).toEqual(wantText);
    const da = describeBoard(a);
    const db = describeBoard(b);
    for (const k of Object.keys(da)) expect(db[k], k).toBe(da[k]);
    expect(Object.keys(db)).toEqual(Object.keys(da));
    // (the three `load`s at 0 come before the start of the recording)
    expect(b.journal.map((j) => [j.timeNs, j.kind])).toEqual(a.journal.slice(3).map((j) => [j.timeNs, j.kind]));
    expect(b.seed).toBe(7);
  }, 300_000);

  it('the replay does not depend on the scheduler of the new board', () => {
    const { board: a } = record();
    drive(a, 0.35);
    const session = parseSession(sessionToText(a.exportSession({ embedFirmware: true })));
    const lock = Board.fromSession({ ...session, config: encodeValue({ ...(decodeValue(session.config as never) as BoardConfig), scheduler: 'lockstep' }) });
    lock.runUntilTime(116 * MS);
    const causal = Board.fromSession(session);
    causal.runUntilTime(116 * MS);
    const dl = describeBoard(lock);
    const dc = describeBoard(causal);
    for (const k of Object.keys(dc)) expect(dl[k], k).toBe(dc[k]);
  }, 600_000);

  it('goes back in the replayed board too (the start of the session is the oldest checkpoint)', () => {
    const { board: a } = record();
    drive(a);
    const b = Board.fromSession(parseSession(sessionToText(a.exportSession({ embedFirmware: true }))));
    b.runUntilTime(200 * MS);
    const mid = describeBoard(b);
    b.runUntilTime(330 * MS);
    b.halt();
    expect(b.seek(200 * MS).kind).toBe('stopped');
    for (const [k, v] of Object.entries(describeBoard(b))) if (!k.endsWith(' cpu')) expect(v, k).toBe(mid[k]);
  }, 300_000);

  it('a session that starts later than the board did (the older checkpoints were thinned out) replays from there', () => {
    // (the budget holds the flash images and a few checkpoints only: since M19 150 kB would keep the whole run)
    const board = new Board({ ...CONFIG, reverse: { intervalNs: 10 * MS, budgetBytes: 75_000 } });
    for (const [id, elf] of Object.entries(FW)) board.loadElf(id, firmware(elf));
    drive(board);
    const tl = board.timeline();
    expect(tl.startNs).toBeGreaterThan(0); // the beginning of the recording has been given up
    const session = board.exportSession({ embedFirmware: true });
    expect(session.start.cut.timeNs).toBe(tl.startNs);
    const b = Board.fromSession(session);
    expect(b.timeNs).toBe(tl.startNs);
    b.runUntilTime(330 * MS);
    const da = describeBoard(board);
    const db = describeBoard(b);
    for (const k of Object.keys(da)) {
      if (k.startsWith('net ')) continue; // (the histories before the start are not in the session)
      expect(db[k], k).toBe(da[k]);
    }
    // the histories from the start on are the same: compare the level of every net at the end and the edges after the start
    for (const net of board.nets.nets) {
      const n2 = b.nets.net(net.name)!;
      const from = tl.startNs;
      expect(b.nets.waveform(n2, from, 330 * MS), net.name).toEqual(board.nets.waveform(net, from, 330 * MS));
    }
  }, 300_000);
});

describe('session errors', () => {
  const exported = (embed: boolean): ReturnType<Board['exportSession']> => {
    const { board } = record();
    board.runUntilTime(40 * MS);
    return board.exportSession({ embedFirmware: embed });
  };

  it('firmware of another fingerprint is refused with the chip and the file named', () => {
    const s = exported(false);
    expect(() => Board.fromSession(s, { firmware: { btn: { name: 'wrong.elf', bytes: firmware('blink.elf') } } })).toThrow(/chip "btn": the firmware file "wrong.elf" is not the one of the session/);
    const ok = Board.fromSession(s, { firmware: { btn: { name: 'button_input.elf', bytes: firmware('button_input.elf') } } });
    expect(ok.timeNs).toBe(0);
  });

  it('another timing table is refused', () => {
    const s = exported(true);
    const bad = { ...s, chips: s.chips.map((c, i) => (i === 1 ? { ...c, timing: { ...c.timing, tableHash: '0123456789abcdef' } } : c)) };
    expect(() => Board.fromSession(bad)).toThrow(/chip "con": the session was recorded with the calibrated timing model \(table 0123456789abcdef\)/);
    const bad2 = { ...s, chips: s.chips.map((c) => ({ ...c, timing: { model: 'instruction' as const, tableHash: '' } })) };
    expect(() => Board.fromSession(bad2)).toThrow(SessionError);
  });

  it('a damaged embedded firmware, another version and something that is not a session', () => {
    const s = exported(true);
    const bad = { ...s, chips: s.chips.map((c, i) => (i === 0 ? { ...c, firmware: { ...c.firmware, embedded: base64Encode(new Uint8Array(40)) } } : c)) };
    expect(() => Board.fromSession(bad)).toThrow(/does not match its fingerprint/);
    expect(() => parseSession(JSON.stringify({ ...s, formatVersion: 99 }))).toThrow(/version 99 is not supported/);
    expect(() => parseSession('{"hello":1}')).toThrow(/not a session file of this emulator/);
    expect(() => parseSession('not json')).toThrow(SessionError);
  });

  it('export needs a recording', () => {
    const b = new Board({ chips: [{ chipId: 'x' }] });
    b.runBatch();
    expect(() => b.exportSession()).toThrow(/no recording/);
  });
});

describe('encoding of states', () => {
  it('typed arrays and special numbers survive JSON', () => {
    const v = { a: new Uint8Array([1, 2, 255]), b: new Int32Array([-5, 7]), c: new Float64Array([0.5, NaN, Infinity]), d: [NaN, -Infinity, -0, 3], e: { x: 'y', z: null, u: undefined } };
    const back = decodeValue(JSON.parse(JSON.stringify(encodeValue(v))));
    expect(back).toEqual({ ...v, e: { x: 'y', z: null, u: undefined } });
    expect(Object.is((back as { d: number[] }).d[2], -0)).toBe(true);
  });

  it('Base64 and SHA-256 agree with the references', () => {
    for (const n of [0, 1, 2, 3, 4, 100, 1001]) {
      const b = Uint8Array.from({ length: n }, (_, i) => (i * 37 + 11) & 255);
      expect(Array.from(base64Decode(base64Encode(b)))).toEqual(Array.from(b));
    }
    expect(base64Encode(new TextEncoder().encode('Many hands make light work.'))).toBe('TWFueSBoYW5kcyBtYWtlIGxpZ2h0IHdvcmsu');
    expect(sha256Hex(new Uint8Array(0))).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
    expect(sha256Hex(new TextEncoder().encode('abc'))).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    expect(sha256Hex(new TextEncoder().encode('abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq'))).toBe('248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1');
    expect(sha256Hex(new Uint8Array(1_000_000).fill(0x61))).toBe('cdc76e5c9914fb9281a1c7e284d73e67f1809a48a497200e046d39ccc7112cd0');
  });
});
