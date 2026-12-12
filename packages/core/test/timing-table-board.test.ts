// M24 (ZADANI.md §5.11.6): another timing table for a chip of a board (`timing.table` of board.json: a shipped id, a file the program reads, or the data itself), the header
// fields of a calibrated table, and the session file, which keeps the table and its fingerprint.
import { describe, expect, it } from 'vitest';
import { Board } from '../src/board/board';
import { BoardConfigError, parseBoardJson, resolveTimingTables, specToBoardConfig } from '../src/board/boardConfig';
import { defaultTimingTable, timingTableHash, validateTimingTable } from '../src/timing';
import type { TimingTable } from '../src/timing';
import { firmware } from './helpers/machine';

const base = defaultTimingTable('ch32v003');
/** A table in which every taken branch costs more: its own fingerprint and a visibly slower program. */
const slow = (header: object = {}): TimingTable => validateTimingTable({ ...base, header: { ...base.header, ...header }, params: base.params.map((p) => (p.id === 'ctrl.flush' ? { ...p, value: p.value + 3 } : p)) });
const boardJson = (timing: unknown, part = 'CH32V003F4P6'): unknown => ({ formatVersion: 2, chips: [{ id: 'A', part, timing }], nets: [] });
const build = (timing: unknown, part?: string): Board => new Board(specToBoardConfig(parseBoardJson(boardJson(timing, part))));
/** Board time at which the program reaches `main`: the start-up code loops over the data, so it takes branches. */
const timeToMain = (b: Board): number => {
  b.loadElf('A', firmware('blink.elf'));
  b.chip('A').debug.addBreakpoint(b.chip('A').symbolAddress('main')!);
  expect(b.runUntilTime(20_000_000).reason).toBe('halted');
  return b.chip('A').timeNs;
};

describe('timing.table of a board', () => {
  it('a shipped id, the data itself and a file give the table; the chip says where it comes from', () => {
    expect(build('calibrated').chip('A').timingInfo).toMatchObject({ custom: false, valid: true, core: 'V2A', part: null });
    expect(build({ table: 'ch32v003' }).chip('A').timing.tableHash).toBe(timingTableHash(base));
    const own = build({ model: 'calibrated', table: slow({ part: 'CH32V003F4P6', protocols: 2, pieces: 1 }) }).chip('A');
    expect(own.timing.tableHash).toBe(timingTableHash(slow()));
    expect(own.timingInfo).toMatchObject({ custom: true, part: 'CH32V003F4P6' });
    const read: string[] = [];
    const spec = resolveTimingTables(parseBoardJson(boardJson({ table: 'my.timing.json' })), (f) => (read.push(f), JSON.stringify(slow())));
    expect(read).toEqual(['my.timing.json']);
    expect(new Board(specToBoardConfig(spec)).chip('A').timing.tableHash).toBe(timingTableHash(slow()));
    expect(build('instruction').chip('A').timingInfo).toBeNull();
  });

  it('the other table changes the time the program needs', () => {
    expect(timeToMain(build({ table: slow() }))).toBeGreaterThan(timeToMain(build('calibrated')));
  });

  it('mistakes are said precisely: a file nobody read, a damaged table, a table of another core, an unknown setting', () => {
    expect(() => specToBoardConfig(parseBoardJson(boardJson({ table: 'x.json' })))).toThrow(/"x.json" is a file, and this program has not read it/);
    expect(() => resolveTimingTables(parseBoardJson(boardJson({ table: 'x.json' })), () => '{}')).toThrow(/chip "A": timing.table "x.json": invalid timing table/);
    expect(() => parseBoardJson(boardJson({ table: { formatVersion: 1 } }))).toThrow(BoardConfigError);
    expect(() => parseBoardJson(boardJson({ speed: 1 }))).toThrow(/unknown timing setting "speed"/);
    expect(() => parseBoardJson(boardJson('fast'))).toThrow(/timing must be/);
    expect(() => build({ table: 'ch32v00x' })).toThrow(/for the core V2C, the part CH32V003F4P6 has the core V2A/);
    expect(() => build({ table: 'ch32v003' }, 'CH32V006F8P7')).toThrow(/for the core V2A/);
  });

  it('a table marked as not valid warns', () => {
    const b = build({ table: slow({ valid: false }) });
    b.runUntilTime(1000);
    expect(b.warnings().map((w) => w.id)).toContain('W-TIMING');
    expect(b.chip('A').timingInfo).toMatchObject({ valid: false });
    expect(() => validateTimingTable({ ...base, header: { ...base.header, pieces: 0 } })).toThrow(/header.pieces/);
    expect(() => validateTimingTable({ ...base, header: { ...base.header, valid: 'yes' } })).toThrow(/header.valid/);
  });

  it('a session file keeps the table: it replays without the file the board was built with', () => {
    const b = new Board({ ...specToBoardConfig(parseBoardJson(boardJson({ table: slow() }))), reverse: true });
    b.loadElf('A', firmware('blink.elf'));
    b.runUntilTime(2_000_000);
    b.halt();
    const session = JSON.parse(JSON.stringify(b.exportSession({ embedFirmware: true }))) as ReturnType<Board['exportSession']>;
    const replay = Board.fromSession(session);
    replay.runUntilTime(2_000_000);
    expect(replay.chip('A').timing.tableHash).toBe(timingTableHash(slow()));
    expect(replay.chip('A').cpu.pc).toBe(b.chip('A').cpu.pc);
    expect(replay.chip('A').cpu.cycles).toBe(b.chip('A').cpu.cycles);
  });
});
