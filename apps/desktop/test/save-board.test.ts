// M23: `Save board…` writes a board.json that opens again from wherever it was saved, with the firmware of the chips; a board whose firmware
// file is missing opens without it.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { EmuCommand, EmuEvent } from '@ch32v003/core';
import { defaultBoard } from '../src/utility/boardData';
import { BoardHost } from '../src/utility/boardHost';
import { LayeredSources } from '../src/utility/layeredSources';
import { loadBoardFile } from '../src/utility/loadBoard';
import { saveBoardFile } from '../src/utility/saveBoard';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const prebuilt = (name: string): string => path.join(repo, 'firmware/prebuilt', name);
const bytesOf = (file: string): Uint8Array => new Uint8Array(readFileSync(file));

let dir: string;
beforeEach(() => void (dir = mkdtempSync(path.join(tmpdir(), 'ch32-save-'))));
afterEach(() => rmSync(dir, { recursive: true, force: true }));

function host() {
  const events: EmuEvent[] = [];
  const h = new BoardHost(defaultBoard(), { now: () => 0, yieldThen: () => {}, later: () => () => {} }, new LayeredSources(null), { loadBoardFile, saveBoardFile });
  const window = h.connect((e) => events.push(e), 'test');
  const send = (command: EmuCommand): void => window.receive(command);
  return { h, events, send, errors: () => events.flatMap((e) => (e.type === 'error' ? [e.message] : [])) };
}

const chipsOf = (file: string): Array<{ id: string; part?: string; firmware?: string }> => (JSON.parse(readFileSync(file, 'utf8')) as { chips: Array<{ id: string; part?: string; firmware?: string }> }).chips;
/** The firmware of every chip of a saved board, resolved the way the application reads it. */
const firmwareOf = (file: string): string[] => chipsOf(file).map((c) => path.resolve(path.dirname(file), c.firmware!));

describe('Save board', () => {
  it('a board opened from a file: the paths are rewritten for the place it is saved to, nothing is copied', () => {
    const t = host();
    t.send({ type: 'loadBoard', path: path.join(repo, 'docs/boards/mixed-ping-5v.json') });
    const target = path.join(dir, 'mujboard.json');
    t.send({ type: 'saveBoard', path: target });
    expect(t.errors()).toEqual([]);
    expect(t.events).toContainEqual({ type: 'boardSaved', path: target, copied: [] });
    expect(firmwareOf(target)).toEqual([prebuilt('uart_ping_a.elf'), prebuilt('uart_ping_v006_b.elf')]);
    expect(chipsOf(target)[0]!.firmware).not.toContain('\\');
    expect(existsSync(path.join(dir, 'mujboard.firmware'))).toBe(false);
    t.send({ type: 'loadBoard', path: target });
    expect(t.errors()).toEqual([]);
    expect(t.h.controller.board.chips.every((c) => c.elf !== null)).toBe(true);
  });

  it('a board given as data (an example, a lesson): the images are written beside the board file', () => {
    const t = host();
    const board = readFileSync(path.join(repo, 'docs/boards/mixed-ping.json'), 'utf8');
    t.send({ type: 'openBoard', board, firmware: [{ chipId: 'A', name: 'uart_ping_a.elf', bytes: bytesOf(prebuilt('uart_ping_a.elf')).buffer as ArrayBuffer }, { chipId: 'B', name: 'uart_ping_v006_b.elf', bytes: bytesOf(prebuilt('uart_ping_v006_b.elf')).buffer as ArrayBuffer }] });
    const target = path.join(dir, 'ping.json');
    t.send({ type: 'saveBoard', path: target });
    expect(t.errors()).toEqual([]);
    expect(chipsOf(target).map((c) => c.firmware)).toEqual(['ping.firmware/A-uart_ping_a.elf', 'ping.firmware/B-uart_ping_v006_b.elf']);
    expect(bytesOf(firmwareOf(target)[1]!)).toEqual(bytesOf(prebuilt('uart_ping_v006_b.elf')));
    t.send({ type: 'loadBoard', path: target });
    // the board opened from the saved file refers to those images: saving it again elsewhere copies nothing
    mkdirSync(path.join(dir, 'other'));
    const second = path.join(dir, 'other', 'ping.json');
    t.send({ type: 'saveBoard', path: second });
    expect(chipsOf(second).map((c) => c.firmware)).toEqual(['../ping.firmware/A-uart_ping_a.elf', '../ping.firmware/B-uart_ping_v006_b.elf']);
    expect(t.errors()).toEqual([]);
  });

  it('a firmware opened in the window: its file is referred to, also after another part was chosen', () => {
    const t = host();
    const elf = prebuilt('blink.elf');
    t.send({ type: 'loadElf', chipId: 'chip0', name: 'blink.elf', bytes: bytesOf(elf).buffer as ArrayBuffer, path: elf });
    t.send({ type: 'setPart', chipId: 'chip0', part: 'CH32V003F4U6' });
    const target = path.join(dir, 'blink.json');
    t.send({ type: 'saveBoard', path: target });
    expect(t.errors()).toEqual([]);
    expect(chipsOf(target)).toEqual([{ id: 'chip0', part: 'CH32V003F4U6', firmware: path.relative(dir, elf).split(path.sep).join('/') }]);
  });

  it('a firmware whose file is not known is written beside the board file; without a file system only its name is in the text', () => {
    const t = host();
    t.send({ type: 'loadElf', chipId: 'chip0', name: 'blink.elf', bytes: bytesOf(prebuilt('blink.elf')).buffer as ArrayBuffer });
    const target = path.join(dir, 'b.json');
    t.send({ type: 'saveBoard', path: target });
    expect(chipsOf(target)[0]!.firmware).toBe('b.firmware/chip0-blink.elf');
    t.send({ type: 'saveBoard' });
    const file = t.events.find((e) => e.type === 'boardFile') as Extract<EmuEvent, { type: 'boardFile' }>;
    expect((JSON.parse(file.text) as { chips: Array<{ firmware: string }> }).chips[0]!.firmware).toBe('blink.elf');
  });
});

describe('board.json version 3 (M28)', () => {
  it('an older board is saved in version 3 with the ground of its LEDs and buttons written down', () => {
    const t = host();
    t.send({ type: 'loadBoard', path: path.join(repo, 'docs/boards/blink-leds.json') });
    const target = path.join(dir, 'v3.json');
    t.send({ type: 'saveBoard', path: target });
    const saved = JSON.parse(readFileSync(target, 'utf8')) as { formatVersion: number; components: unknown[] };
    expect(saved.formatVersion).toBe(3);
    expect(saved.components[0]).toEqual({ id: 'led_pd6', type: 'led', color: 'orange', to: 'gnd' });
    t.send({ type: 'loadBoard', path: target });
    expect(t.errors()).toEqual([]);
  });

  it('the drawing and the wiring survive saving and another package', () => {
    const t = host();
    const source = path.join(dir, 'source.json');
    const board = JSON.parse(readFileSync(path.join(repo, 'docs/boards/button-two-leds.json'), 'utf8')) as Record<string, unknown> & { chips: Array<{ firmware: string }> };
    board.chips[0]!.firmware = prebuilt('lesson_button.elf');
    const layout = { items: { chip0: { x: 10, y: 8 }, green: { x: 30, y: 8, rotate: 90 } }, wires: [{ from: 'chip0.PC1', to: 'r2.a', points: [[20, 9]] }] };
    writeFileSync(source, JSON.stringify({ ...board, layout }));
    t.send({ type: 'loadBoard', path: source });
    t.send({ type: 'setPart', chipId: 'chip0', part: 'CH32V003F4U6' });
    const target = path.join(dir, 'drawn.json');
    t.send({ type: 'saveBoard', path: target });
    expect(t.errors()).toEqual([]);
    const saved = JSON.parse(readFileSync(target, 'utf8')) as Record<string, unknown>;
    expect(saved['layout']).toEqual(layout);
    expect(saved['nets']).toEqual(board['nets']);
    expect(saved['components']).toEqual(board['components']);
  });

  it('the example with two LEDs: a press swaps the lit one, the wiring gives no finding', () => {
    const { board } = loadBoardFile(path.join(repo, 'docs/boards/button-two-leds.json'));
    const lit = (): number[] => ['green', 'red'].map((id) => board.pinsView().components.find((c) => c.id === id)!.level);
    board.runUntilTime(10_000_000);
    expect(lit()).toEqual([0, 1]);
    board.setButton('sw1', true);
    board.runUntilTime(20_000_000);
    expect(lit()).toEqual([1, 0]);
    expect(board.warnings().map((w) => w.id)).toEqual(['A-015']); // the unused pins of port D float, as in lesson 3; the wiring gives no finding
  });

  it('a short circuit of the supply: the board is not opened, the one before stays', () => {
    const t = host();
    const before = t.h.controller.board;
    t.send({ type: 'openBoard', board: JSON.stringify({ formatVersion: 3, chips: [{ id: 'c' }], components: [{ id: 'g', type: 'gnd' }, { id: 'v', type: 'vdd' }], nets: [{ id: 'X', pins: ['g.p', 'v.p'] }] }), firmware: [] });
    expect(t.errors()).toEqual(['net "X" joins the supply (vdd) and the ground (gnd): a short circuit of the supply']);
    expect(t.h.controller.board).toBe(before);
  });
});

describe('a board file whose firmware is missing', () => {
  const write = (): string => {
    const file = path.join(dir, 'broken.json');
    writeFileSync(file, JSON.stringify({ formatVersion: 2, chips: [{ id: 'A', firmware: 'build/app.elf' }], components: [], nets: [] }));
    return file;
  };

  it('opens without it, says which file, and warns before the board runs', () => {
    const t = host();
    t.send({ type: 'loadBoard', path: write() });
    expect(t.h.controller.board.chips.map((c) => c.config.chipId)).toEqual(['A']);
    expect(t.errors()).toEqual([`chip A: firmware ${path.join(dir, 'build/app.elf')} was not found; the board is open without it`]);
    const warnings = t.h.controller.board.warnings().filter((w) => w.id === 'W-ELF');
    expect(warnings.map((w) => w.message)).toEqual([expect.stringContaining('"build/app.elf"')]);
    expect(warnings[0]!.message).not.toContain(dir);
  });

  it('keeps naming the file when it is saved, until another firmware is opened', () => {
    const t = host();
    t.send({ type: 'loadBoard', path: write() });
    const target = path.join(dir, 'again.json');
    t.send({ type: 'saveBoard', path: target });
    expect(chipsOf(target)[0]!.firmware).toBe('build/app.elf');
    const elf = prebuilt('blink.elf');
    t.send({ type: 'loadElf', chipId: 'A', name: 'blink.elf', bytes: bytesOf(elf).buffer as ArrayBuffer, path: elf });
    t.send({ type: 'saveBoard', path: target });
    expect(firmwareOf(target)).toEqual([elf]);
  });
});
