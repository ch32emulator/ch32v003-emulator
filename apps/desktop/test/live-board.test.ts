// M36: the drawing of the board that runs. The window gets the description of the board and draws the same document as the editor; the parts are operated
// with the same commands as before; the levels of the wires; a board of a session file.
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseBoardJson } from '@ch32v003/core';
import type { ComponentInfo, EmuEvent, PinInfo } from '@ch32v003/core';
import { openBoard } from '../src/editor/layout';
import { drawnParts } from '../src/renderer/src/lib/editorView';
import { isOperable, livePart, pixelPath } from '../src/renderer/src/lib/liveParts';
import { wireLevels } from '../src/renderer/src/lib/netLevels';
import { createHarness, repoRoot } from './lessonHarness';

const json = (file: string): Record<string, unknown> => JSON.parse(readFileSync(path.join(repoRoot, file), 'utf8')) as Record<string, unknown>;
const boards = [
  ...readdirSync(path.join(repoRoot, 'docs/boards')).filter((f) => f.endsWith('.json')).map((f) => ({ name: f, board: json(`docs/boards/${f}`) })),
  ...readdirSync(path.join(repoRoot, 'apps/desktop/lessons')).map((d) => ({ name: d, board: json(`apps/desktop/lessons/${d}/lesson.json`)['board'] as Record<string, unknown> })),
];
const ids = (list: unknown): string[] => ((list ?? []) as Array<{ id: string }>).map((x) => x.id);

describe('the drawing in the Board panel', () => {
  it('has every chip and component of every board, and is the drawing of the editor', async () => {
    expect(boards.length).toBeGreaterThan(35);
    const h = createHarness();
    for (const { name, board } of boards) {
      h.send({ type: 'openBoard', board: JSON.stringify(board), firmware: [] });
      await h.settle();
      const { doc } = openBoard(h.chips.spec!);
      expect(drawnParts(doc).map((d) => d.item.id).sort(), name).toEqual([...ids(board['chips']), ...ids(board['components'])].sort());
      const editor = openBoard(parseBoardJson(board)).doc;
      expect([doc.items, doc.wires, doc.junctions, doc.nets], name).toEqual([editor.items, editor.wires, editor.junctions, editor.nets]);
      // what is live belongs to a part that is drawn
      for (const c of h.chips.components) expect(doc.items[c.id], `${name}: ${c.id}`).toBeDefined();
    }
  });

  it('comes without the programs and their paths, also to a window that is connected later', async () => {
    const h = createHarness();
    h.send({ type: 'openBoard', board: JSON.stringify(json('docs/boards/button-pullup.json')), firmware: [] });
    await h.settle();
    const got: EmuEvent[] = [];
    h.host.connect((e) => got.push(e), 'another window').receive({ type: 'refresh' });
    await Promise.resolve();
    // with the other states, in one publication
    const spec = got.flatMap((e) => (e.type === 'publication' ? e.events : [])).find((e) => e.type === 'boardSpec');
    expect(spec).toBeDefined();
    expect(JSON.stringify(spec)).not.toMatch(/firmware|\.elf/);
  });

  it('follows another part of a chip and a board of a session file', async () => {
    const h = createHarness();
    const board = json('docs/boards/button-two-leds.json');
    h.send({ type: 'openBoard', board: JSON.stringify(board), firmware: [] });
    h.send({ type: 'setPart', chipId: 'chip0', part: 'CH32V003F4U6' });
    await h.run(5);
    h.send({ type: 'run' });
    await h.run(20);
    h.send({ type: 'pause' });
    await h.settle();
    expect(h.chips.spec!.chips).toEqual([{ id: 'chip0', part: 'CH32V003F4U6' }]);
    const text = JSON.stringify(h.host.controller.board.exportSession({ embedFirmware: true }));
    h.send({ type: 'openBoard', board: '{"formatVersion":1,"chips":[{"id":"x"}],"nets":[]}', firmware: [] });
    h.send({ type: 'importSession', text });
    await h.settle();
    expect(h.emu.lastError).toBeNull();
    const { doc } = openBoard(h.chips.spec!);
    expect(Object.keys(doc.items).sort()).toEqual(['chip0', ...ids(board['components'])].sort());
    expect(doc.nets).toEqual(openBoard(parseBoardJson(board)).doc.nets);
  });
});

describe('a part of the board that runs', () => {
  const info = (type: string, props: ComponentInfo['props'], duty = 0): ComponentInfo => ({ id: 'x', type, props, net: null, level: 0, duty });

  it('sends the commands of the boxes it replaces', () => {
    const h = createHarness();
    h.commands.length = 0;
    livePart(info('button', { pressed: false })).press!.set(h.emu, true);
    livePart(info('button', { pressed: true })).press!.set(h.emu, false);
    livePart(info('touch-pad', { touched: false })).press!.set(h.emu, true);
    livePart(info('analog', { volts: 1, min: 0, max: 3.3 })).slider!.set(h.emu, 2.5);
    livePart(info('i2c-device', { address: 0x40, 'value:temp': 12, 'value:rh': 3 })).values![1]!.set(h.emu, 77);
    expect(h.commands).toEqual([
      { type: 'setButton', componentId: 'x', pressed: true },
      { type: 'setButton', componentId: 'x', pressed: false },
      { type: 'setTouch', componentId: 'x', touched: true },
      { type: 'setAnalog', componentId: 'x', volts: 2.5 },
      { type: 'setDeviceValue', componentId: 'x', name: 'rh', value: 77 },
    ]);
  });

  it('shows its state, and only what can be operated says so', () => {
    expect(livePart(info('led', { color: 'red' }, 0.25))).toEqual({ lit: 0.25 });
    expect(livePart(info('analog', { volts: 1.234, min: 0, max: 3.3 })).lines).toEqual(['1.23 V']);
    expect(livePart(info('i2c-master', { transactions: 3, last: 'ACK 01' })).lines).toEqual(['3 ×', 'ACK 01']);
    const operable = (type: string, props: ComponentInfo['props'] = {}): boolean => isOperable(livePart(info(type, props)));
    expect(['button', 'touch-pad', 'analog', 'ssd1306-i2c', 'ssd1306-spi'].every((t) => operable(t))).toBe(true);
    expect(operable('i2c-device', { 'value:temp': 1 })).toBe(true);
    expect(['led', 'resistor', 'pullup', 'gnd', 'vdd', 'gate', 'generator', 'i2c-master', 'i2c-device', 'eeprom-24c02'].some((t) => operable(t))).toBe(false);
  });

  it('draws the pixels of a display', () => {
    // 8 × 2: the first row 1100 0001, the second one full
    expect(pixelPath('c1ff', 8, 2)).toBe('M0 0h2v1h-2zM7 0h1v1h-1zM0 1h8v1h-8z');
    expect(pixelPath('', 8, 2)).toBe('');
  });
});

describe('the level of a wire', () => {
  const pin = (name: string, change: Partial<PinInfo> = {}): PinInfo => ({ name, mode: 'output', level: 0, floating: false, short: false, net: '', lead: '1', shared: [], forced: 'z', ...change });
  const { doc } = openBoard(
    parseBoardJson({
      formatVersion: 3,
      chips: [{ id: 'c' }],
      components: [{ id: 'r', type: 'resistor', ohms: 330 }, { id: 'l', type: 'led' }, { id: 'g', type: 'gnd' }, { id: 'pot', type: 'analog' }],
      nets: [{ id: 'A', pins: ['c.PC1', 'r.a'] }, { id: 'B', pins: ['r.b', 'l.a'] }, { id: 'GND', pins: ['l.k', 'g.p'] }, { id: 'ADC', pins: ['c.PD4', 'pot.out'] }],
    }),
  );
  const levelsWith = (p: PinInfo): Record<string, string | undefined> => {
    const levels = wireLevels(doc, [{ chipId: 'c', pins: [p, pin('PD4', { mode: 'analog', level: 1 })] }]);
    return Object.fromEntries(doc.nets.map((n) => [n.id, levels.get(doc.wires.findIndex((w) => n.pins.includes(w.from)))]));
  };

  it('comes from the pins of the chips; what the window does not know has none', () => {
    expect(levelsWith(pin('PC1', { level: 1 }))).toEqual({ A: 'high', B: undefined, GND: 'low', ADC: undefined });
    expect(levelsWith(pin('PC1'))['A']).toBe('low');
    expect(levelsWith(pin('PC1', { floating: true, mode: 'input' }))['A']).toBe('floating');
    expect(levelsWith(pin('PC1', { short: true, level: 1 }))['A']).toBe('short');
  });
});
