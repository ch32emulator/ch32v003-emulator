// M36: the drawing of the board that runs. The window gets the description of the board and draws the same document as the editor; the parts are operated
// with the same commands as before; the levels of the wires; a board of a session file.
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { componentDesc, parseBoardJson } from '@ch32v003/core';
import type { ComponentInfo, EmuEvent, PinInfo } from '@ch32v003/core';
import { componentShape, turned } from '../src/editor/geometry';
import { openBoard } from '../src/editor/layout';
import { drawnParts } from '../src/renderer/src/lib/editorView';
import { largeLeds, ledHex, ledLook, ledRoom, placeLeds } from '../src/renderer/src/lib/ledMatrix';
import { isOperable, livePart, pixelPath } from '../src/renderer/src/lib/liveParts';
import { SEGMENT_PATHS, freeRoom, segmentLooks } from '../src/renderer/src/lib/segments';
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
    expect(['button', 'touch-pad', 'analog', 'ssd1306-i2c', 'ssd1306-spi', 'ws2812', 'buzzer', 'encoder', 'ds18b20'].every((t) => operable(t))).toBe(true);
    expect(operable('i2c-device', { 'value:temp': 1 })).toBe(true);
    expect(['led', 'resistor', 'pullup', 'gnd', 'vdd', 'gate', 'generator', 'i2c-master', 'i2c-device', 'eeprom-24c02', 'seven-segment', 'seven-segment-4'].some((t) => operable(t))).toBe(false);
  });

  it('draws the pixels of a display', () => {
    // 8 × 2: the first row 1100 0001, the second one full
    expect(pixelPath('c1ff', 8, 2)).toBe('M0 0h2v1h-2zM7 0h1v1h-1zM0 1h8v1h-8z');
    expect(pixelPath('', 8, 2)).toBe('');
  });
});

describe('a strip of colour LEDs', () => {
  const places = (count: number, columns: number, serpentine: boolean, w: number, h: number): number[][] => placeLeds({ count, columns, serpentine }, w, h).cells.map((c) => [c.x, c.y]);

  it('a row, a matrix, and a matrix whose rows alternate', () => {
    expect(places(4, 4, false, 40, 10)).toEqual([[5, 5], [15, 5], [25, 5], [35, 5]]);
    expect(new Set(places(8, 8, false, 100, 40).map((p) => p[1])).size).toBe(1); // (two rows would be larger)
    expect(places(4, 2, false, 20, 20)).toEqual([[5, 5], [15, 5], [5, 15], [15, 15]]);
    expect(places(4, 2, true, 20, 20)).toEqual([[5, 5], [15, 5], [15, 15], [5, 15]]);
  });
  it('a strip too long for one row goes on in the next one, a matrix keeps its rows; all of it is inside', () => {
    for (const [count, columns] of [[191, 191], [256, 256], [256, 16], [9, 4], [1, 1]] as const) {
      const { size, cells } = placeLeds({ count, columns, serpentine: true }, 100, 40);
      expect(cells).toHaveLength(count);
      for (const c of cells) expect(c.x - size / 2 > -1e-9 && c.x + size / 2 < 100 + 1e-9 && c.y - size / 2 > -1e-9 && c.y + size / 2 < 40 + 1e-9).toBe(true);
      expect(size).toBeGreaterThan(2);
      const large = largeLeds({ count, columns, serpentine: true });
      expect(large.width).toBeLessThanOrEqual(320);
      expect(large.height).toBeLessThanOrEqual(320);
    }
    const wrapped = places(64, 64, true, 100, 40);
    const second = wrapped.findIndex((p) => p[1] !== wrapped[0]![1]);
    expect(wrapped[second]![0]).toBe(wrapped[0]![0]); // every row begins on the left
    expect(largeLeds({ count: 64, columns: 64, serpentine: true })).toMatchObject({ columns: 32, serpentine: false });
    expect(largeLeds({ count: 64, columns: 8, serpentine: true })).toMatchObject({ columns: 8, serpentine: true });
    expect(places(9, 4, false, 100, 40)[4]![1]).toBeGreaterThan(places(9, 4, false, 100, 40)[3]![1]!);
  });
  it('the room for the LEDs stays inside the symbol however it is turned', () => {
    for (const rotate of [0, 90, 180, 270]) {
      const [w, h] = rotate % 180 === 0 ? [192, 48] : [48, 192];
      const r = ledRoom(w, h, rotate);
      expect(r.x >= 0 && r.y >= 0 && r.width >= 40 && r.height >= 40 && r.x + r.width <= w && r.y + r.height <= h).toBe(true);
    }
  });
  it('dim colours are seen with their hue, an LED that is off is dark', () => {
    expect(ledLook('ff8000')).toEqual({ fill: 'rgb(255 128 0)', opacity: 1 });
    expect(ledLook('100800')).toEqual({ fill: 'rgb(255 128 0)', opacity: 0.28 });
    expect(ledLook('000000').opacity).toBe(0);
    expect(ledHex('010203aabbcc', 1)).toBe('aabbcc');
    expect(ledHex('010203', 1)).toBe('000000');
  });
});

describe('a seven-segment display and a buzzer', () => {
  it('the segments of every digit, brighter to the eye than the part of the time they are lit', () => {
    expect(livePart(info39('seven-segment-4', { digits: 4, lit: 'ff' })).segments).toBe('ff');
    const looks = segmentLooks('ff40000000000000' + '00000000000000ff', 2);
    expect(looks).toEqual([[1, 0.53, 0, 0, 0, 0, 0, 0], [0, 0, 0, 0, 0, 0, 0, 1]]);
    expect(segmentLooks('', 1)).toEqual([[0, 0, 0, 0, 0, 0, 0, 0]]); // (not running yet, or a picture)
    expect(SEGMENT_PATHS).toHaveLength(7);
  });
  it('the digits stay clear of the names of the pins, however the display is turned', () => {
    for (const type of ['seven-segment', 'seven-segment-4']) for (const rotate of [0, 90, 180, 270] as const) {
      const shape = turned(componentShape(componentDesc(type)!), rotate);
      const r = freeRoom(shape, 8);
      expect(r.x >= 0 && r.y >= 0 && r.width > 50 && r.height > 50 && r.x + r.width <= shape.w * 8 && r.y + r.height <= shape.h * 8, `${type} ${rotate}`).toBe(true);
    }
  });
  it('the buzzer says what it plays', () => {
    expect(livePart(info39('buzzer', { hz: 523.4, loud: 1 }))).toEqual({ lines: ['523 Hz'], own: true, sound: { hz: 523.4, loud: 1 } });
    expect(livePart(info39('buzzer', { hz: 0, loud: 0 })).lines).toEqual(['silent']);
  });
});
const info39 = (type: string, props: ComponentInfo['props']): ComponentInfo => ({ id: 'x', type, props, net: null, level: 0, duty: 0 });

describe('a knob and a thermometer', () => {
  it('turning and pressing are inputs of the encoder; the picture follows where it stands', () => {
    const h = createHarness();
    h.commands.length = 0;
    const p = livePart(info39('encoder', { quarters: 10, edges: 4, pressed: false }));
    expect(p.turn!.angle).toBe(45);
    p.turn!.set(h.emu, 1);
    p.turn!.set(h.emu, -2);
    p.press!.set(h.emu, true);
    expect(h.commands).toEqual([
      { type: 'setDeviceValue', componentId: 'x', name: 'cw', value: 1 },
      { type: 'setDeviceValue', componentId: 'x', name: 'ccw', value: 2 },
      { type: 'setDeviceValue', componentId: 'x', name: 'press', value: 1 },
    ]);
  });
  it('the slider of the thermometer is in degrees, the board takes sixteenths above −55 °C', () => {
    const h = createHarness();
    h.commands.length = 0;
    const p = livePart(info39('ds18b20', { temperature: -0.5 }));
    expect([p.lines, p.slider!.min, p.slider!.max]).toEqual([['-0.5 °C'], -55, 125]);
    for (const v of [-55, 25.0625, 125]) p.slider!.set(h.emu, v);
    expect(h.commands.map((c) => ('value' in c ? c.value : null))).toEqual([0, 1281, 2880]);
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
