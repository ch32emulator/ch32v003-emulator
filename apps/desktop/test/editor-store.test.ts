// M29: the window of the board editor against the real host of the board: opening, Apply (R1), programs, files, the questions before something is lost.
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parseBoardJson, specToBoardConfig } from '@ch32v003/core';
import type { NumberParam } from '@ch32v003/core';
import { useEditorStore } from '../src/renderer/src/stores/editor';
import { readParam, showParam } from '../src/editor/values';
import { hitAt } from '../src/editor/hit';
import { viewOf } from '../src/editor/document';
import { loadBoardFile } from '../src/utility/loadBoard';
import { saveBoardFile } from '../src/utility/saveBoard';
import { createHarness, repoRoot } from './lessonHarness';

const prebuilt = (name: string): string => path.join(repoRoot, 'firmware/prebuilt', name);
const elf = (name: string): File => new File([new Uint8Array(readFileSync(prebuilt(name)))], name);
const tick = (): Promise<void> => new Promise((r) => setTimeout(r, 0));

let dir: string;
/** What the user answers in the dialog of the system; `asked` counts the dialogs. */
let answer: string | null;
let asked: Array<string | undefined>;
beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'ch32-editor-'));
  answer = null;
  asked = [];
  (globalThis as { window?: unknown }).window = {
    emuHost: {
      pathForFile: (f: File) => prebuilt(f.name),
      saveBoardDialog: (_title: string, file?: string) => {
        asked.push(file);
        return Promise.resolve(answer);
      },
    },
  };
});
afterEach(() => {
  delete (globalThis as { window?: unknown }).window;
  rmSync(dir, { recursive: true, force: true });
});

function setup() {
  const h = createHarness({ loadBoardFile, saveBoardFile });
  return { h, editor: useEditorStore() };
}
const open = (h: ReturnType<typeof createHarness>, file: string): void => h.send({ type: 'loadBoard', path: path.join(repoRoot, 'docs/boards', file) });

describe('from an empty board to a lit LED', () => {
  it('draw, choose the program, apply, run, press the button', async () => {
    const { h, editor } = setup();
    await editor.open('new');
    expect([editor.dirty, editor.running, editor.file]).toEqual([false, false, null]);
    for (const type of ['resistor', 'led', 'gnd', 'button', 'gnd', 'pullup']) editor.add({ type }, { x: 40, y: 10 }, false);
    const wire = (from: string, to: string): void => {
      editor.startWire({ pin: from });
      editor.endWire({ pin: to });
      expect(editor.message, `${from} ${to}`).toBeNull();
    };
    wire('chip0.PC1', 'r1.a');
    wire('r1.b', 'led1.a');
    wire('led1.k', 'gnd1.p');
    wire('chip0.PD3', 'sw1.a');
    wire('sw1.b', 'gnd2.p');
    // the pull-up on the wire of the button, the way the pointer does it
    const path0 = viewOf(editor.doc).paths[3]!;
    const middle = { x: Math.round((path0[0]!.x + path0[1]!.x) / 2), y: path0[0]!.y };
    const hit = hitAt(editor.doc, middle, 0.9, true)!;
    editor.startWire({ pin: 'pu1.a' });
    editor.endWire(hit.kind === 'wire' ? { wire: hit.index, at: hit.at } : hit.kind === 'pin' ? { pin: hit.key } : { pin: '' });
    await editor.openElf('chip0', elf('lesson_button.elf'));
    expect(editor.dirty).toBe(true);
    expect(await editor.apply()).toBe(true);
    expect([editor.running, editor.dirty, h.emu.board!.timeNs]).toEqual([true, true, 0]);
    h.emu.setSpeed('max');
    h.emu.run();
    await h.run(300);
    const lit = (): number => h.chips.components.find((c) => c.id === 'led1')!.duty;
    expect(lit()).toBe(0);
    h.emu.setButton('sw1', true);
    await h.run(800);
    expect(lit()).toBeGreaterThan(0.5);
  }, 30_000);
});

describe('the board of the emulator in the editor', () => {
  it('a board of a file: Save writes to that file only what was changed, and the saved board runs as the drawn one', async () => {
    const { h, editor } = setup();
    open(h, 'i2c-oled.json');
    await editor.open('edit');
    expect([editor.dirty, editor.running]).toEqual([false, true]);
    expect(editor.file).toBe(path.join(repoRoot, 'docs/boards/i2c-oled.json'));
    answer = path.join(dir, 'copy.json');
    expect(await editor.save(true)).toBe(true);
    expect(asked).toEqual([path.join(repoRoot, 'docs/boards/i2c-oled.json')]);
    const original = loadBoardFile(path.join(repoRoot, 'docs/boards/i2c-oled.json'));
    const saved = loadBoardFile(answer);
    const plain = (s: typeof saved.spec): unknown => ({ ...specToBoardConfig(s) });
    expect(plain(saved.spec)).toEqual(plain(original.spec));
    expect(saved.board.firmwareImage('chip0')!.bytes).toEqual(original.board.firmwareImage('chip0')!.bytes);
    expect(saved.spec.layout).toBeDefined();
    // the file is the file of the board from now on: Save does not ask, and the editor opened again knows it
    editor.add({ type: 'gnd' }, { x: 0, y: 60 }, false);
    expect(editor.dirty).toBe(true);
    expect(await editor.save()).toBe(true);
    expect(asked).toHaveLength(1);
    expect(parseBoardJson(readFileSync(answer, 'utf8')).components.map((c) => c.id)).toContain('gnd1');
    await editor.open('edit');
    expect(editor.file).toBe(answer);
  });

  it('applied but not saved: the editor opened again says so', async () => {
    const { h, editor } = setup();
    open(h, 'blink-leds.json');
    await editor.open('edit');
    editor.add({ type: 'gnd' }, { x: 0, y: 60 }, false);
    await editor.apply();
    await editor.open('edit');
    expect(editor.waitingMode).toBe('edit');
    await editor.answerOpen('stay');
    expect(editor.waitingMode).toBeNull();
    await editor.open('edit');
    await editor.answerOpen('discard');
    expect(editor.doc.components.map((c) => c.id)).toContain('gnd1');
    expect([editor.dirty, editor.running]).toEqual([true, true]);
    // nothing was written meanwhile
    expect(readFileSync(path.join(repoRoot, 'docs/boards/blink-leds.json'), 'utf8')).not.toContain('gnd1');
  });

  it('a program opened in the main window stays in the chip when the editor applies its board', async () => {
    const { h, editor } = setup();
    open(h, 'blink-leds.json');
    await editor.open('edit');
    const steps = editor.history.past.length;
    h.send({ type: 'loadElf', chipId: 'chip0', bytes: new Uint8Array(readFileSync(prebuilt('lesson_button.elf'))).buffer, name: 'lesson_button.elf', path: prebuilt('lesson_button.elf') });
    await tick();
    expect(editor.imageOf('chip0')!.name).toBe('lesson_button.elf');
    expect(editor.history.past).toHaveLength(steps);
    editor.add({ type: 'gnd' }, { x: 0, y: 60 }, false);
    editor.rename('chip0', 'main');
    await editor.apply();
    expect(h.host.controller.firmware().names.get('main')).toBe('lesson_button.elf');
    expect(h.host.controller.firmware().files.get('main')!.path).toBe(prebuilt('lesson_button.elf'));
    // and after Apply the renamed chip is followed too
    h.send({ type: 'loadElf', chipId: 'main', bytes: new Uint8Array(readFileSync(prebuilt('blink.elf'))).buffer, name: 'blink.elf', path: prebuilt('blink.elf') });
    await tick();
    expect(editor.imageOf('main')!.name).toBe('blink.elf');
  });

  it('a chip without a program gets the one opened in the main window, in every step', async () => {
    const { h, editor } = setup();
    await editor.open('edit');
    editor.add({ type: 'gnd' }, { x: 0, y: 60 }, false);
    expect(editor.running).toBe(false);
    h.send({ type: 'loadElf', chipId: 'chip0', bytes: new Uint8Array(readFileSync(prebuilt('blink.elf'))).buffer, name: 'blink.elf' });
    await tick();
    expect(editor.imageOf('chip0')!.name).toBe('blink.elf');
    editor.back();
    expect(editor.imageOf('chip0')!.name).toBe('blink.elf');
    expect([editor.dirty, editor.running]).toEqual([false, true]);
  });

  it('another board opened in the main window: the editor keeps its own and says that it does not run', async () => {
    const { h, editor } = setup();
    open(h, 'blink-leds.json');
    await editor.open('edit');
    const doc = editor.doc;
    open(h, 'button-two-leds.json');
    await tick();
    expect(editor.doc).toBe(doc);
    expect(editor.running).toBe(false);
    expect(editor.imageOf('chip0')!.name).toBe('blink.elf');
    await editor.apply();
    expect(h.host.controller.board.chips[0]!.config.chipId).toBe('chip0');
    expect(editor.running).toBe(true);
  });

  it('the recording of a session file has no board: a new one and the reason', async () => {
    const { h, editor } = setup();
    h.host.install({ ...loadBoardFile(path.join(repoRoot, 'docs/boards/blink-leds.json')), spec: { formatVersion: 3, chips: [], components: [], nets: [] } });
    await editor.open('edit');
    expect(editor.message).toMatchObject({ bad: true, text: expect.stringMatching(/session file/) as string });
    expect(editor.doc.chips).toHaveLength(1);
  });
});

describe('what cannot be done is said and changes nothing', () => {
  it('a board that would burn does not start; the board of the emulator stays', async () => {
    const { h, editor } = setup();
    open(h, 'blink-leds.json');
    await editor.open('edit');
    editor.add({ type: 'gnd' }, { x: 0, y: 60 }, false);
    editor.add({ type: 'vdd' }, { x: 10, y: 60 }, false);
    editor.startWire({ pin: 'gnd1.p' });
    editor.endWire({ pin: 'vdd1.p' });
    const before = h.host.controller;
    expect(await editor.apply()).toBe(false);
    expect(editor.message).toMatchObject({ bad: true, text: expect.stringMatching(/short circuit/) as string });
    expect(h.host.controller).toBe(before);
    expect(editor.running).toBe(false);
  });

  it('the dialog closed without a file: not saved', async () => {
    const { editor } = setup();
    await editor.open('new');
    editor.add({ type: 'led' }, { x: 40, y: 0 }, false);
    expect(await editor.save()).toBe(false);
    expect(editor.dirty).toBe(true);
    answer = path.join(dir, 'no-such-folder', 'board.json');
    expect(await editor.save()).toBe(false);
    expect(editor.message?.bad).toBe(true);
    expect([editor.dirty, editor.file, existsSync(answer)]).toEqual([true, null, false]);
  });

  it('a package that takes wires away is asked about first', async () => {
    const { h, editor } = setup();
    open(h, 'blink-leds.json');
    await editor.open('edit');
    const doc = editor.doc;
    editor.choosePart('chip0', 'CH32V003J4M6');
    expect(editor.waitingPart!.change.missing.map((m) => m.pin)).toContain('PC0');
    expect(editor.doc).toBe(doc);
    editor.confirmPart(false);
    expect(editor.doc).toBe(doc);
    editor.choosePart('chip0', 'CH32V003J4M6');
    editor.confirmPart(true);
    expect(editor.doc.chips[0]!.part).toBe('CH32V003J4M6');
    editor.back();
    expect(editor.doc).toBe(doc);
    // the same pins in another package: no question
    editor.choosePart('chip0', 'CH32V003F4U6');
    expect(editor.waitingPart).toBeNull();
    expect(editor.doc.nets).toEqual(doc.nets);
  });
});

describe('fields of the properties', () => {
  const ohms: NumberParam = { name: 'ohms', title: 'R', kind: 'number', min: 0, max: 1e9, unit: 'Ω', default: 1000 };
  it('numbers with a suffix, in hexadecimal, empty and wrong ones', () => {
    expect(readParam(ohms, '4.7k')).toEqual({ value: 4700 });
    expect(readParam(ohms, '4,7 k')).toEqual({ value: 4700 });
    expect(readParam(ohms, '1M')).toEqual({ value: 1_000_000 });
    expect(readParam(ohms, '')).toEqual({ value: undefined });
    expect(readParam(ohms, 'ten')).toEqual({ problem: 'must be a number' });
    expect(readParam(ohms, '-1')).toMatchObject({ problem: expect.stringMatching(/between/) as string });
    const address = { name: 'address', title: 'A', kind: 'number', min: 8, max: 0x77, integer: true, hex: true } as const;
    expect(readParam(address, '0x3c')).toEqual({ value: 0x3c });
    expect(readParam(address, '60')).toEqual({ value: 60 });
    expect(readParam({ ...address, unit: 'V' }, '4k')).toEqual({ problem: 'must be a number' });
    expect(showParam(address, 0x3c)).toBe('0x3C');
  });
  it('structured data are JSON', () => {
    const data = { name: 'script', title: 'S', kind: 'data', required: true } as const;
    expect(readParam(data, '[1, 2]')).toEqual({ value: [1, 2] });
    expect(readParam(data, '[1,')).toEqual({ problem: 'This is not valid JSON.' });
    expect(readParam(data, '')).toEqual({ problem: 'is required' });
  });
});

describe('copying and steps in the window (M30)', () => {
  it('a copied group of a button, a resistor and the supply works at another pin, independent of the original', async () => {
    const { h, editor } = setup();
    await editor.open('new');
    for (const type of ['button', 'gnd', 'resistor', 'vdd']) editor.add({ type }, { x: 50, y: 10 }, false);
    const wire = (from: string, to: string): void => {
      editor.startWire({ pin: from });
      editor.endWire({ pin: to });
      expect(editor.message, `${from} ${to}`).toBeNull();
    };
    wire('sw1.b', 'gnd1.p');
    wire('r1.a', 'vdd1.p');
    wire('r1.b', 'sw1.a');
    wire('sw1.a', 'chip0.PD3');
    editor.selection = { parts: ['sw1', 'gnd1', 'r1', 'vdd1'], wires: [] };
    const text = editor.copyText()!;
    expect(editor.pasteText(text, { x: 80, y: 60 })).toBe(true);
    expect([...editor.selection.parts].sort()).toEqual(['gnd2', 'r2', 'sw2', 'vdd2']);
    wire('chip0.PD2', 'sw2.a');
    await editor.openElf('chip0', elf('blink.elf'));
    expect(await editor.apply()).toBe(true);
    h.emu.run();
    await h.run(100);
    const level = (pin: string): number => h.chips.pins[0]!.pins.find((p) => p.name === pin)!.level;
    expect([level('PD3'), level('PD2')]).toEqual([1, 1]);
    h.emu.setButton('sw2', true);
    await h.run(200);
    expect([level('PD3'), level('PD2')]).toEqual([1, 0]);
    h.emu.setButton('sw2', false);
    h.emu.setButton('sw1', true);
    await h.run(200);
    expect([level('PD3'), level('PD2')]).toEqual([0, 1]);
  });

  it('a chip copied into another board takes its program along; from the same board also its file', async () => {
    const { h, editor } = setup();
    open(h, 'blink-leds.json');
    await editor.open('edit');
    editor.selectPart('chip0');
    const text = editor.copyText()!;
    expect(text).not.toContain(path.dirname(prebuilt('blink.elf'))); // nothing about this computer in the clipboard
    editor.pasteText(text, null);
    expect(editor.imageOf('chip1')).toEqual(editor.imageOf('chip0'));
    expect(editor.imageOf('chip1')!.path).toBe(prebuilt('blink.elf'));
    await editor.apply();
    expect(h.host.controller.board.chips).toHaveLength(2);
    expect(h.host.controller.firmware().names.get('chip1')).toBe('blink.elf');
    await editor.open('new');
    await editor.answerOpen('discard');
    editor.pasteText(text, null);
    expect(editor.imageOf('chip1')!.bytes).toEqual(new Uint8Array(readFileSync(prebuilt('blink.elf'))));
  });

  it('a foreign text does nothing at all; duplicate leaves the clipboard alone', async () => {
    const { editor } = setup();
    await editor.open('new');
    const doc = editor.doc;
    expect(editor.pasteText('hello', null)).toBe(false);
    expect([editor.doc, editor.message, editor.dirty]).toEqual([doc, null, false]);
    expect(editor.copyText()).toBeNull();
    editor.add({ type: 'led' }, { x: 40, y: 0 }, false);
    editor.duplicate();
    expect(editor.doc.components.map((c) => c.id)).toEqual(['led1', 'led2']);
    expect(editor.selection.parts).toEqual(['led2']);
  });

  it('every edit is one step with a name; the steps outlive Save and Apply', async () => {
    const { editor } = setup();
    await editor.open('new');
    const first = editor.doc;
    expect([editor.backLabel, editor.forthLabel]).toEqual([null, null]);
    editor.add({ type: 'resistor' }, { x: 40, y: 0 }, false);
    editor.param('r1', 'ohms', 'Resistance', 330);
    expect(editor.backLabel).toBe('Resistance of r1');
    // dragging is one step, however long it was; so are the arrows pressed in a row
    editor.drag({ x: 1, y: 1 });
    editor.drag({ x: 5, y: 9 });
    editor.drop({ x: 5, y: 9 });
    const x = editor.doc.items['r1']!.x;
    for (let k = 0; k < 6; k++) editor.nudge({ x: 1, y: 0 });
    expect(editor.doc.items['r1']!.x).toBe(x + 6);
    expect(editor.history.past).toHaveLength(4);
    answer = path.join(dir, 'steps.json');
    await editor.save();
    await editor.apply();
    expect([editor.dirty, editor.running]).toEqual([false, true]);
    // the arrows after Save are another step, so that a step back is the saved board again
    editor.nudge({ x: 0, y: 1 });
    expect(editor.history.past).toHaveLength(5);
    editor.back();
    expect([editor.dirty, editor.running]).toEqual([false, true]);
    for (let k = 0; k < 4; k++) editor.back();
    expect(editor.doc).toBe(first);
    expect([editor.dirty, editor.selection.parts, editor.forthLabel]).toEqual([true, [], 'Add r1']);
    for (let k = 0; k < 4; k++) editor.forth();
    expect(editor.dirty).toBe(false);
    // while a wire is drawn, a step back takes its last bend, then the wire
    editor.startWire({ pin: 'r1.a' });
    editor.bend({ x: 0, y: 0 });
    editor.back();
    expect(editor.draft!.bends).toEqual([]);
    editor.back();
    expect([editor.draft, editor.history.past.length]).toEqual([null, 4]);
  });
});

describe('problems of the wiring (M31)', () => {
  const ids = (editor: ReturnType<typeof useEditorStore>): string[] => editor.problems.map((p) => `${p.running ? 'run ' : ''}${p.id} ${p.refs.join(' ')}`);

  it('come and go with the drawing and never keep it from being saved', async () => {
    const { editor } = setup();
    await editor.open('new');
    expect(editor.problems).toEqual([]);
    editor.add({ type: 'led' }, { x: 40, y: 0 }, false);
    editor.add({ type: 'gnd' }, { x: 60, y: 10 }, false);
    expect(ids(editor)).toEqual(['ERC-010 led1.a led1.k', 'ERC-012 gnd1.p']);
    const wire = (a: string, b: string): void => {
      editor.startWire({ pin: a });
      editor.endWire({ pin: b });
    };
    wire('chip0.PD6', 'led1.a');
    wire('led1.k', 'gnd1.p');
    expect(ids(editor)).toEqual(['ERC-014 led1.a led1.k']);
    editor.add({ type: 'vdd' }, { x: 80, y: 10 }, false);
    wire('vdd1.p', 'gnd1.p');
    expect(editor.problems[0]).toMatchObject({ id: 'short', severity: 'error', running: false });
    answer = path.join(dir, 'bad.json');
    expect(await editor.save()).toBe(true);
    editor.back();
    editor.back();
    expect(ids(editor)).toEqual(['ERC-014 led1.a led1.k']);
  });

  it('of the running board stand at their pins while this drawing runs, and go with the first edit', async () => {
    const { h, editor } = setup();
    await editor.open('new');
    await editor.openElf('chip0', elf('i2c_sensor_read.elf'));
    await editor.apply();
    expect(editor.problems).toEqual([]);
    h.emu.run();
    await h.run(100);
    expect(ids(editor)).toEqual(expect.arrayContaining(['run ERC-004 chip0.PC2', 'run ERC-004 chip0.PC1']));
    editor.add({ type: 'gnd' }, { x: 60, y: 10 }, false);
    expect(ids(editor)).toEqual(['ERC-012 gnd1.p']);
    editor.back();
    expect(ids(editor).length).toBeGreaterThan(1);
  });

  it('said by the drawing and by the board are one', async () => {
    const { h, editor } = setup();
    open(h, 'i2c-oled.json');
    await editor.open('edit');
    editor.selection = { parts: editor.doc.components.filter((c) => c.type === 'pullup').map((c) => c.id), wires: [] };
    editor.remove();
    expect(editor.problems.map((p) => p.id)).toEqual(['ERC-004', 'ERC-004']);
    await editor.apply();
    h.emu.run();
    await h.run(100);
    expect(h.chips.warnings.filter((w) => w.id === 'ERC-004').length).toBeGreaterThan(1);
    expect(editor.problems.map((p) => [p.id, p.running])).toEqual([['ERC-004', false], ['ERC-004', false]]);
  });

  it('the example boards have none', async () => {
    const { h, editor } = setup();
    for (const file of ['blink-leds.json', 'button-pullup.json', 'button-two-leds.json', 'i2c-oled.json', 'spi-oled.json', 'uart-ping.json', 'adc-pot.json']) {
      open(h, file);
      await editor.open('edit');
      expect(editor.problems.map((p) => p.message), file).toEqual([]);
    }
  });
});
