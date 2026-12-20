// M23 (faze/F10): the mixed board, a CH32V003 and a CH32V006 on one board (ZADANI.md §13): uart_ping (the CH32V006 on USART2 with the remapping 3), the I2C master and slave between them, causal = lockstep,
// the stop at a cut, a step back, a session file.
import { describe, expect, it } from 'vitest';
import { Board } from '../src/board/board';
import type { BoardConfig } from '../src/board/board';
import { parseSession, sessionToText } from '../src/snapshot/session';
import { describeBoard, diffBoards } from './helpers/compare';
import { fingerprint, multiBoard } from './helpers/multi';
import type { ChipDef, MultiBoard } from './helpers/multi';

const MS = 1_000_000;
const V006 = { part: 'CH32V006F8P7' };
const PULLUPS = [{ id: 'pu_sda', type: 'pullup' }, { id: 'pu_scl', type: 'pullup' }];

// A is the CH32V003 (USART1: TX PD5, RX PD6), B the CH32V006 (USART2 remapping 3: TX PD2, RX PD3)
const PING_AB: BoardConfig['nets'] = [{ id: 'AB', pins: ['A.PD5', 'B.PD3'] }, { id: 'BA', pins: ['B.PD2', 'A.PD6'] }];
const pingChips = (): ChipDef[] => [{ id: 'A', elf: 'uart_ping_a.elf' }, { id: 'B', elf: 'uart_ping_v006_b.elf', cfg: V006 }];
// the roles the other way round: the CH32V006 sends, the CH32V003 echoes (A = CH32V006, B = CH32V003)
const pingChipsReversed = (): ChipDef[] => [{ id: 'A', elf: 'uart_ping_v006_a.elf', cfg: V006 }, { id: 'B', elf: 'uart_ping_b.elf' }];
const PING_REVERSED: BoardConfig['nets'] = [{ id: 'AB', pins: ['A.PD2', 'B.PD6'] }, { id: 'BA', pins: ['B.PD5', 'A.PD3'] }];

describe('uart_ping between a CH32V003 and a CH32V006 (USART1 ↔ USART2)', () => {
  it('the CH32V003 sends five bytes, the CH32V006 echoes them; both print through their own debug console', () => {
    const mb = multiBoard(pingChips(), PING_AB);
    mb.board.runUntilTime(20 * MS);
    expect(mb.word('A', 'g_done')).toBe(1);
    expect(mb.word('A', 'g_ok')).toBe(5);
    expect(mb.word('A', 'g_err')).toBe(0);
    expect(mb.word('B', 'g_ok')).toBe(5);
    expect(mb.text('A')).toContain('A: done ok=5 err=0');
    expect(mb.text('B')).toContain('B: echo 5');
    expect(mb.board.warnings().map((w) => w.id)).toEqual([]);
  }, 120_000);

  it('the roles the other way round: the CH32V006 asks on USART2, the CH32V003 echoes on USART1', () => {
    const mb = multiBoard(pingChipsReversed(), PING_REVERSED);
    mb.board.runUntilTime(20 * MS);
    expect(mb.word('A', 'g_done')).toBe(1);
    expect(mb.word('A', 'g_ok')).toBe(5);
    expect(mb.word('B', 'g_ok')).toBe(5);
    expect(mb.board.warnings().map((w) => w.id)).toEqual([]);
  }, 120_000);

  it.each([
    ['dev profile', {}],
    ['standalone profile with variations, seed 3', { profile: 'standalone', seed: 3 }],
    ['another length of the batch', { batchNs: 173_000 }],
  ] as const)('causal = lockstep: %s', (_n, cfg) => {
    const run = (scheduler: 'lockstep' | 'causal'): MultiBoard => {
      const mb = multiBoard(pingChips(), PING_AB, { scheduler, ...cfg } as Partial<BoardConfig>);
      mb.board.runUntilTime(20 * MS);
      return mb;
    };
    const l = run('lockstep');
    const c = run('causal');
    expect(c.word('A', 'g_ok')).toBe(5);
    expect(fingerprint(c.board)).toBe(fingerprint(l.board));
    expect(diffBoards(c.board, l.board)).toBeNull();
  }, 240_000);
});

describe('firmware/multi/i2c_master_slave between a CH32V003 and a CH32V006', () => {
  const NETS: BoardConfig['nets'] = [
    { id: 'SDA', pins: ['A.PC1', 'B.PC1', 'pu_sda.a'] },
    { id: 'SCL', pins: ['A.PC2', 'B.PC2', 'pu_scl.a'] },
  ];
  it('the CH32V003 is the master and finds the slave 0x10 on the CH32V006', () => {
    const mb = multiBoard([{ id: 'A', elf: 'i2c_master_slave_a.elf' }, { id: 'B', elf: 'i2c_master_slave_v006_b.elf', cfg: V006 }], NETS, { components: PULLUPS as never });
    mb.board.runUntilTime(12 * MS);
    // The slave answers the first byte of the read with a stale 0x80: a race between the master and the handler of the slave (it sleeps in wfi). The
    // CH32V006 runs exactly as before the final measurement (core.timingRules off, table ch32v00x 1.0.1: decided 2026-12-20, Q-039; its calibration
    // prediction is that of 2026-12-13); the master CH32V003 runs with its measured model, and its measured data.ahb.load = 1 (2 before the measurement)
    // decides it: with 2 it was "00 5a a0 ok". Not measured: no CH32V00x (Q-027); docs/ukoly/U4-nalezy.md section 9.
    expect(mb.text('A')).toBe('slave 10: 80 5a a0 BAD\nfound 1 ok 0\n');
    expect(mb.board.warnings().filter((w) => w.id.startsWith('ERC-') || w.id === 'W-UNSUPPORTED')).toEqual([]);
  }, 120_000);

  it('the CH32V006 is the master and finds the slave 0x10 on the CH32V003', () => {
    const mb = multiBoard([{ id: 'A', elf: 'i2c_master_slave_v006_a.elf', cfg: V006 }, { id: 'B', elf: 'i2c_master_slave_b.elf' }], NETS, { components: PULLUPS as never });
    mb.board.runUntilTime(12 * MS);
    expect(mb.text('A')).toBe('slave 10: 00 5a a0 ok\nfound 1 ok 1\n');
  }, 120_000);

  it('causal = lockstep with the CH32V006 as the master', () => {
    const mk = (scheduler: 'lockstep' | 'causal'): MultiBoard => multiBoard([{ id: 'A', elf: 'i2c_master_slave_v006_a.elf', cfg: V006 }, { id: 'B', elf: 'i2c_master_slave_b.elf' }], NETS, { components: PULLUPS as never, scheduler });
    const l = mk('lockstep');
    const c = mk('causal');
    l.board.runUntilTime(12 * MS);
    c.board.runUntilTime(12 * MS);
    expect(c.text('A')).toBe(l.text('A'));
    expect(diffBoards(c.board, l.board)).toBeNull();
  }, 240_000);
});

describe('the mixed board: stop at a cut, step back, session file (ZADANI.md §7, §13)', () => {
  const mk = (scheduler: 'causal' | 'lockstep' = 'causal'): Board => multiBoard(pingChips(), PING_AB, { scheduler, reverse: { intervalNs: 1 * MS } }).board;

  it.each(['causal', 'lockstep'] as const)('a breakpoint in the USART2 handler of the CH32V006 stops the board at a cut: the CH32V003 stands at the same moment (%s)', (scheduler) => {
    const b = mk(scheduler);
    const addr = b.chip('B').symbolAddress('USART2_IRQHandler');
    expect(addr).toBeDefined();
    b.chip('B').debug.addBreakpoint(addr!);
    const r = b.runUntilTime(10 * MS);
    expect(r).toMatchObject({ reason: 'halted', chipId: 'B' });
    expect(b.chip('B').cpu.pc).toBe(addr);
    expect(b.chip('A').timeNs).toBeLessThanOrEqual(b.chip('B').timeNs + 1_000);
    expect(b.chip('A').timeNs).toBeGreaterThanOrEqual(b.chip('B').timeNs - 100_000);
    b.chip('B').debug.removeBreakpoint(addr!);
    b.release('B', 'ui');
    b.runUntilTime(20 * MS);
    expect(b.chip('A').bus.peek(b.chip('A').symbolAddress('g_ok')!, 4)).toBe(5);
  }, 240_000);

  it.each(['causal', 'lockstep'] as const)('N × reverse step, then N × step, give the state of the forward run (%s)', (scheduler) => {
    const b = mk(scheduler);
    b.runUntilTime(2 * MS + 123_456);
    b.halt();
    const states: Array<Record<string, string>> = [];
    for (let k = 0; k < 25; k++) {
      expect(b.step('B').reason).toBe('halted'); // the CH32V006 (hot loop of the core V2C)
      states.push(describeBoard(b));
    }
    for (let k = 23; k >= 0; k--) {
      expect(b.reverseStep('B').kind, `reverse step ${23 - k}`).toBe('stopped');
      const d = describeBoard(b);
      for (const key of Object.keys(states[k]!)) if (!key.endsWith(' cpu')) expect(d[key], `${key} after ${k}`).toBe(states[k]![key]);
    }
    for (let k = 1; k < 25; k++) {
      b.step('B');
      const d = describeBoard(b);
      for (const key of Object.keys(states[k]!)) if (!key.endsWith(' cpu')) expect(d[key], `${key} after step ${k}`).toBe(states[k]![key]);
    }
  }, 240_000);

  it('a session file of a run with a button-less board (the journal has the firmware and the parts) replays to the same state on another board', () => {
    const a = mk();
    a.runUntilTime(8 * MS);
    a.halt();
    const text = sessionToText(a.exportSession({ embedFirmware: true }));
    expect(text).toContain('CH32V006F8P7');
    const session = parseSession(text);
    const b = Board.fromSession(session);
    b.runUntilTime(8 * MS);
    b.halt();
    expect(diffBoards(b, a)).toBeNull();
    expect(b.chip('B').part.name).toBe('CH32V006F8P7');
    expect(b.chip('A').part.name).toBe('CH32V003F4P6');
  }, 240_000);
});
