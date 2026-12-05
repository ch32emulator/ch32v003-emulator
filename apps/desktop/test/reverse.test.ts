// M15 in the utility process: the commands of the UI for reverse debugging (step back, continue back, the slider of the time) and the
// session file, with real firmware and a fake clock (ZADANI.md §7.4, §12).
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { Board, parseBoardJson, parseSession, specToBoardConfig } from '@ch32v003/core';
import type { EmuCommand, EmuEvent } from '@ch32v003/core';
import { describe, expect, it, vi } from 'vitest';
import { BoardController } from '../src/utility/controller';
import { fakeEnv } from './fakeEnv';

vi.setConfig({ testTimeout: 120_000 });

const here = path.dirname(fileURLToPath(import.meta.url));
const fw = (name: string): Uint8Array => new Uint8Array(readFileSync(path.resolve(here, '../../../firmware/prebuilt', name)));

function setup(elf: string, reverse = true) {
  const board = new Board({ chips: [{ chipId: 'chip0' }], ...(reverse ? { reverse: true } : {}) });
  const f = fakeEnv(5, board);
  const events: EmuEvent[] = [];
  const c = new BoardController(board, f.env, (e) => events.push(e));
  c.loadElf('chip0', fw(elf), elf);
  const send = (cmd: EmuCommand): EmuEvent[] => {
    const replies: EmuEvent[] = [];
    c.handle(cmd, (e) => replies.push(e));
    return replies;
  };
  const last = <T extends EmuEvent['type']>(type: T): Extract<EmuEvent, { type: T }> => [...events].reverse().find((e) => e.type === type) as Extract<EmuEvent, { type: T }>;
  const text = (): string => events.filter((e) => e.type === 'console').map((e) => new TextDecoder().decode((e as { bytes: Uint8Array }).bytes)).join('');
  return { board, f, c, events, send, last, text };
}

describe('reverse debugging from the UI', () => {
  it('the board state carries the recording; Step back goes one instruction back, Step forward again, Run replays', () => {
    const s = setup('blink.elf');
    s.send({ type: 'setSpeed', mode: 'max' });
    s.send({ type: 'run' });
    s.f.advance(100); // 20 ms of board time
    s.send({ type: 'pause' });
    const tl = s.last('boardState').timeline!;
    expect(tl).toMatchObject({ enabled: true, startNs: 0, inPast: false });
    expect(tl.checkpoints).toBeGreaterThan(1);
    const pcAt = (): number => s.last('chipState').regs[16]!;
    s.send({ type: 'step', chipId: 'chip0' });
    const p1 = pcAt();
    s.send({ type: 'step', chipId: 'chip0' });
    const p2 = pcAt();
    s.send({ type: 'step', chipId: 'chip0' });
    const p3 = pcAt();
    expect(new Set([p1, p2, p3]).size).toBeGreaterThan(1);
    const done = s.send({ type: 'stepBack', chipId: 'chip0' });
    expect(done.at(-1)).toEqual({ type: 'reverseDone', ok: true }); // the UI waits for this before it lets the user jump again
    expect(pcAt()).toBe(p2);
    expect(s.last('boardState').timeline!.inPast).toBe(true);
    s.send({ type: 'stepBack', chipId: 'chip0' });
    expect(pcAt()).toBe(p1);
    s.send({ type: 'step', chipId: 'chip0' });
    expect(pcAt()).toBe(p2);
    expect(s.last('chipState')).toMatchObject({ state: 'halted', haltReason: 'step' });
  });

  it('the slider: seek goes to a time of the recording and pauses there; Run goes on from it; the console does not repeat itself', () => {
    const s = setup('debugprintfdemo.elf');
    s.send({ type: 'setSpeed', mode: 'max' });
    s.send({ type: 'run' });
    s.f.advance(800);
    s.send({ type: 'pause' });
    const tEnd = s.board.timeNs;
    expect(tEnd).toBeGreaterThan(100_000_000);
    const before = s.text();
    expect(before).toMatch(/^\+0\n/);
    s.send({ type: 'seek', timeNs: 40_000_000 });
    expect(s.last('boardState').timeNs).toBe(40_000_000);
    expect(s.last('boardState').timeline).toMatchObject({ nowNs: 40_000_000, inPast: true });
    expect(s.text()).toBe(before); // the past is not printed again
    s.send({ type: 'run' });
    s.f.advance(2000);
    s.send({ type: 'pause' });
    expect(s.board.timeNs).toBeGreaterThan(tEnd);
    // the text of the run, once: the lines are the ones of an uninterrupted run
    const ref = setup('debugprintfdemo.elf', false);
    ref.send({ type: 'setSpeed', mode: 'max' });
    ref.send({ type: 'run' });
    ref.f.advance(2800);
    ref.send({ type: 'pause' });
    const common = Math.min(s.text().length, ref.text().length);
    expect(common).toBeGreaterThan(10);
    expect(s.text().slice(0, common)).toBe(ref.text().slice(0, common));
  });

  it('reverse continue goes back to the last breakpoint hit', () => {
    const s = setup('blink.elf');
    const main = s.board.chip('chip0').symbolAddress('main')!;
    s.send({ type: 'setBreakpoint', chipId: 'chip0', addr: main, enabled: true });
    s.send({ type: 'setSpeed', mode: 'max' });
    s.send({ type: 'run' });
    s.f.advance(100);
    expect(s.last('chipState')).toMatchObject({ state: 'halted', haltReason: 'breakpoint' });
    s.send({ type: 'setBreakpoint', chipId: 'chip0', addr: main, enabled: false });
    s.send({ type: 'run' });
    s.f.advance(300);
    s.send({ type: 'pause' });
    expect(s.last('chipState').regs[16]).not.toBe(main);
    // the breakpoint of main is off now: no hit since; with it on again the last hit is the start of main
    s.send({ type: 'setBreakpoint', chipId: 'chip0', addr: main, enabled: true });
    s.send({ type: 'reverseContinue' });
    expect(s.last('chipState')).toMatchObject({ state: 'halted', haltReason: 'breakpoint' });
    expect(s.last('chipState').regs[16]).toBe(main);
    expect(s.last('boardState').timeNs).toBeLessThan(1_000_000);
  });

  it('without a recording the commands answer with an error and change nothing', () => {
    const s = setup('blink.elf', false);
    s.send({ type: 'step', chipId: 'chip0' });
    const r = s.send({ type: 'stepBack', chipId: 'chip0' });
    expect(r).toEqual([{ type: 'error', message: expect.stringContaining('reverse debugging is off') }, { type: 'reverseDone', ok: false }]);
    expect(s.last('boardState').timeline).toMatchObject({ enabled: false });
  });
});

describe('a jump started by a GDB session', () => {
  it('the windows are told: state, registers and time are published when the board goes back without a UI command', () => {
    const s = setup('blink.elf');
    s.send({ type: 'setSpeed', mode: 'max' });
    s.send({ type: 'run' });
    s.f.advance(100);
    s.send({ type: 'pause' });
    s.send({ type: 'step', chipId: 'chip0' });
    s.send({ type: 'step', chipId: 'chip0' });
    const pcNow = s.last('chipState').regs[16]!;
    const before = s.events.length;
    // what the stub of a GDB session does for `reverse-stepi`: it calls the board directly
    expect(s.board.reverseStep('chip0').kind).toBe('stopped');
    const news = s.events.slice(before);
    const st = news.filter((e) => e.type === 'chipState').at(-1) as Extract<EmuEvent, { type: 'chipState' }>;
    expect(st).toBeDefined();
    expect(st.regs[16]).not.toBe(pcNow);
    const bs = news.filter((e) => e.type === 'boardState').at(-1) as Extract<EmuEvent, { type: 'boardState' }>;
    expect(bs.timeline).toMatchObject({ inPast: true });
    // reverse continue and the slider are the same
    const n2 = s.events.length;
    s.board.seek(1_000_000);
    expect((s.events.slice(n2).filter((e) => e.type === 'boardState').at(-1) as Extract<EmuEvent, { type: 'boardState' }>).timeNs).toBe(1_000_000);
  });
});

describe('step over and step out', () => {
  const atMain = () => {
    const s = setup('blink.elf');
    const main = s.board.chip('chip0').symbolAddress('main')!;
    s.send({ type: 'setBreakpoint', chipId: 'chip0', addr: main, enabled: true });
    s.send({ type: 'setSpeed', mode: 'max' });
    s.send({ type: 'run' });
    s.f.advance(100);
    s.send({ type: 'setBreakpoint', chipId: 'chip0', addr: main, enabled: false });
    const pc = (): number => s.last('chipState').regs[16]!;
    // the first call of main is `SystemInit()`
    for (let k = 0; k < 6 && !/jal/.test(disasmAt(s, pc())); k++) s.send({ type: 'step', chipId: 'chip0' });
    return { s, pc, system: s.board.chip('chip0').symbolAddress('SystemInit')! };
  };
  const disasmAt = (s: ReturnType<typeof setup>, pc: number): string => {
    const b = s.board.chip('chip0').debug.readMemory(pc, 2);
    // c.jal and jal both contain "jal" in the disassembly; the opcode bits decide here (RVC quadrant 1 funct3 001 = c.jal, 32-bit opcode 1101111 = jal)
    const lo = b[0]! | (b[1]! << 8);
    if ((lo & 3) === 1 && lo >> 13 === 1) return 'c.jal';
    if ((lo & 0x7f) === 0x6f) return 'jal';
    return '';
  };

  it('step over a call runs it and stops behind it; the temporary breakpoint is gone afterwards', () => {
    const { s, pc } = atMain();
    const at = pc();
    expect(disasmAt(s, at)).not.toBe('');
    s.send({ type: 'stepOver', chipId: 'chip0' });
    s.f.advance(400);
    expect(s.last('chipState')).toMatchObject({ state: 'halted' });
    expect(pc()).toBeGreaterThan(at);
    expect(pc() - at).toBeLessThanOrEqual(4); // the instruction behind the call, not somewhere inside SystemInit
    expect(s.board.chip('chip0').debug.breakpoints()).toEqual([]);
  });

  it('step out of a function runs to its ret and stops in the caller behind the call', () => {
    const { s, pc, system } = atMain();
    const at = pc();
    s.send({ type: 'step', chipId: 'chip0' }); // into SystemInit
    expect(pc()).toBe(system);
    s.send({ type: 'stepOut', chipId: 'chip0' });
    s.f.advance(800);
    expect(s.last('chipState')).toMatchObject({ state: 'halted' });
    expect(pc() - at).toBeGreaterThan(0);
    expect(pc() - at).toBeLessThanOrEqual(4);
    expect(s.board.chip('chip0').debug.breakpoints()).toEqual([]);
  });
});

describe('session file from the UI', () => {
  it('export gives the text of a session; a board made from it runs on identically', () => {
    const s = setup('debugprintfdemo.elf');
    s.send({ type: 'setSpeed', mode: 'max' });
    s.send({ type: 'run' });
    s.f.advance(200);
    s.send({ type: 'consoleInput', chipId: 'chip0', text: 'z' });
    s.f.advance(800);
    s.send({ type: 'pause' });
    const [reply] = s.send({ type: 'exportSession' });
    expect(reply).toMatchObject({ type: 'sessionFile' });
    const file = reply as Extract<EmuEvent, { type: 'sessionFile' }>;
    expect(file.name).toMatch(/\.json$/);
    const session = parseSession(file.text);
    expect(session.chips[0]!.firmware.embedded).toBeDefined();
    const b = Board.fromSession(session);
    b.runUntilTime(s.board.timeNs);
    const out = (board: Board): string => new TextDecoder().decode(Uint8Array.from(board.takeConfirmedOutput().flatMap((o) => [...o.bytes])));
    expect(out(b)).toMatch(/^\+0\n/);
    expect(b.chips[0]!.cpu.cycles).toBe(s.board.chips[0]!.cpu.cycles);
  });
});

describe('board.json reverse', () => {
  it('the recording is on by default for the application, switchable and tunable in the file', () => {
    const spec = (reverse?: unknown) => parseBoardJson({ formatVersion: 1, chips: [{ id: 'a' }], ...(reverse === undefined ? {} : { reverse }) });
    expect(specToBoardConfig(spec(), { reverse: true }).reverse).toBe(true);
    expect(specToBoardConfig(spec()).reverse).toBeUndefined();
    expect(specToBoardConfig(spec(false), { reverse: true }).reverse).toBe(false);
    expect(specToBoardConfig(spec({ intervalMs: 5, budgetMiB: 8 })).reverse).toEqual({ intervalNs: 5_000_000, budgetBytes: 8 * 1048576 });
    expect(() => spec({ intervalMs: -1 })).toThrow(/reverse\.intervalMs must be a positive number/);
    expect(() => spec({ foo: 1 })).toThrow(/unknown setting "foo"/);
  });
});
