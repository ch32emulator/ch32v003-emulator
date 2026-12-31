// M28 (faze/F12-editor-desky.md, Q-044): the catalog of the components, supply symbols, resistors, LEDs and buttons with two terminals, supply pins and
// `board.json` version 3 with the drawing.
import { describe, expect, it } from 'vitest';
import { Board } from '../src/board/board';
import type { BoardConfig } from '../src/board/board';
import { BoardConfigError, parseBoardJson, specToBoardConfig } from '../src/board/boardConfig';
import { ERC_RULES } from '../src/board/erc';
import { WiringError } from '../src/board/wiring';
import { partOf } from '../src/chips';
import { COMPONENT_CATALOG, COMPONENT_GROUPS, componentDesc, newComponentSpec, paramProblem, paramProblems } from '../src/components/catalog';
import type { ComponentSpec } from '../src/components/component';
import { createComponent } from '../src/components/parts';
import { HaltReason } from '../src/cpu/cpu';
import { parseSession, sessionToText } from '../src/snapshot/session';
import { describeBoard, diffBoards } from './helpers/compare';
import { firmware } from './helpers/machine';

const MS = 1_000_000;
const PART = 'CH32V003F4P6';
const at = (name: string): number => partOf().chip.peripherals.find((p) => p.name === name)!.base;
const PP = 1, OD = 5, FLOATING = 4; // CNF:MODE nibbles of CFGLR (TRM 7.3.1.1)

type Nets = Record<string, string[]>;
type Json = Record<string, unknown>;
const json = (components: ComponentSpec[], nets: Nets, more: Json = {}): Json => ({
  formatVersion: 3,
  chips: [{ id: 'c', part: PART, timing: 'instruction' }],
  components,
  nets: Object.entries(nets).map(([id, pins]) => ({ id, pins })),
  ...more,
});
const build = (j: Json, cfg: Partial<BoardConfig> = {}): Board => new Board({ ...specToBoardConfig(parseBoardJson(j)), ...cfg });

/** A board whose chips stand in `j .`; the test writes their registers. */
function rig(components: ComponentSpec[], nets: Nets, more: Json = {}) {
  const board = build(json(components, nets, more));
  const chip = (i: number) => board.chips[i]!;
  board.chips.forEach((c) => {
    c.bus.writeFlashDirect(0, Uint8Array.of(0x6f, 0, 0, 0)); // j .
    c.bus.write(at('RCC') + 0x18, 4, 0x7fff); // every APB2 clock
  });
  const run = (ns = 10_000): void => void board.runUntilTime(board.timeNs + ns);
  const pin = (name: string, nibble: number, i = 0): void => {
    const base = at(`GPIO${name[1]}`);
    const sh = 4 * Number(name[2]);
    chip(i).bus.write(base, 4, (chip(i).bus.peek(base, 4) & ~(0xf << sh)) | (nibble << sh));
  };
  const level = (name: string, v: 0 | 1, i = 0): void => chip(i).bus.write(at(`GPIO${name[1]}`) + 0x10, 4, 1 << (Number(name[2]) + (v ? 0 : 16)));
  const read = (name: string, i = 0): number => (chip(i).bus.peek(at(`GPIO${name[1]}`) + 8, 4) >>> Number(name[2])) & 1;
  const view = (id: string) => board.pinsView().components.find((c) => c.id === id)!;
  const press = (id: string, on: boolean): void => {
    board.setButton(id, on);
    run();
  };
  const warnings = (): string[] => board.warnings().map((w) => `${w.id} ${w.message}`);
  return { board, run, pin, level, read, view, press, warnings };
}
const gnd: ComponentSpec = { id: 'g', type: 'gnd' };
const vdd: ComponentSpec = { id: 'v', type: 'vdd' };
const r1: ComponentSpec = { id: 'r1', type: 'resistor', ohms: 330 };
const r2: ComponentSpec = { id: 'r2', type: 'resistor' };
const led: ComponentSpec = { id: 'led', type: 'led' };
const sw: ComponentSpec = { id: 'sw', type: 'button' };
const parse = (components: ComponentSpec[], nets: Nets, more: Json = {}) => (): unknown => parseBoardJson(json(components, nets, more));

describe('catalog of the components', () => {
  it('has the types and the terminals of the real components', () => {
    expect(new Set(COMPONENT_CATALOG.map((d) => d.type)).size).toBe(COMPONENT_CATALOG.length);
    for (const d of COMPONENT_CATALOG) {
      const c = createComponent(newComponentSpec(d.type, 'x'), { index: 1, batchEnd: () => 0 });
      expect(c.type).toBe(d.type);
      expect([...c.terminals], d.type).toEqual(d.terminals.filter((t) => t.optional !== true).map((t) => t.name));
      expect(COMPONENT_GROUPS.map((g) => g.id)).toContain(d.group);
      expect(new Set(d.params.map((p) => p.name)).size, d.type).toBe(d.params.length);
    }
  });

  it('knows every type that a board can create', () => {
    // the types are the cases of `createByType`: an unknown one is refused there
    expect(() => createComponent({ id: 'x', type: 'warp-core' }, { index: 1, batchEnd: () => 0 })).toThrow(/unknown component type/);
    expect(COMPONENT_CATALOG.map((d) => d.type).sort()).toEqual(
      ['analog', 'button', 'buzzer', 'ds18b20', 'eeprom-24c02', 'encoder', 'gate', 'generator', 'gnd', 'i2c-device', 'i2c-master', 'led', 'pulldown', 'pullup', 'resistor', 'serial-monitor', 'seven-segment', 'seven-segment-4', 'spi-device', 'spi-master', 'ssd1306-i2c', 'ssd1306-spi', 'touch-pad', 'vdd', 'ws2812'],
    );
  });

  it('gives limits and defaults that the components accept, and the defaults are what they use', () => {
    for (const d of COMPONENT_CATALOG) {
      for (const p of d.params) {
        const make = (v: unknown) => createComponent({ ...newComponentSpec(d.type, 'x'), [p.name]: v }, { index: 1, batchEnd: () => 0 });
        const values = p.kind === 'number' ? [p.min, p.max, ...(p.default !== undefined ? [p.default] : [])] : p.kind === 'choice' || p.kind === 'numberChoice' ? p.choices : p.kind === 'boolean' ? [true, false] : p.kind === 'color' ? [p.default] : p.example !== undefined ? [p.example] : [];
        for (const v of values) {
          expect(paramProblem(p, v), `${d.type}.${p.name}`).toBeNull();
          expect(() => make(v), `${d.type}.${p.name} = ${JSON.stringify(v)}`).not.toThrow();
        }
        if ('default' in p && p.default !== undefined) expect(make(p.default).view(), `${d.type}.${p.name}`).toEqual(createComponent(newComponentSpec(d.type, 'x'), { index: 1, batchEnd: () => 0 }).view());
      }
    }
  });

  it('says what is wrong with a parameter', () => {
    const problem = (spec: Json): string => paramProblems({ id: 'x', type: 'i2c-device', ...spec }).map((p) => `${p.param} ${p.message}`).join();
    expect(problem({ address: 0x78 })).toBe('address must be between 0x8 and 0x77');
    expect(problem({ address: 8.5 })).toBe('address must be a whole number');
    expect(problem({ autoIncrement: 1 })).toBe('autoIncrement must be true or false');
    expect(problem({ type: 'ssd1306-i2c', address: 1 })).toBe('address must be 0x3C or 0x3D');
    expect(problem({ type: 'generator' })).toBe('waveform is required');
    expect(problem({ type: 'gate', fn: 'and' })).toBe('fn must be "buf" or "not"');
    expect(problem({})).toBe('');
    expect(componentDesc('nothing')).toBeUndefined();
  });
});

describe('board.json version 3', () => {
  it('older versions get the short form written down and stay what they were', () => {
    const old = { ...json([led, sw, { ...sw, id: 'up', to: 'vdd' }], { L: ['c.PC1', 'led.a'], S: ['c.PC2', 'sw.a'], U: ['c.PC3', 'up.a'] }), formatVersion: 2 };
    const spec = parseBoardJson(old);
    expect(spec.formatVersion).toBe(3);
    expect(spec.components).toEqual([{ ...led, to: 'gnd' }, { ...sw, to: 'gnd' }, { ...sw, id: 'up', to: 'vdd' }]);
    expect(parseBoardJson(JSON.stringify(spec))).toEqual(spec); // what is saved is read back
    expect(new Board(specToBoardConfig(spec)).warnings()).toEqual([]);
  });

  it.each([
    ['a type', [gnd], { G: ['g.p'] }, /component "g": type "gnd" needs formatVersion 3/],
    ['a terminal', [led], { L: ['c.PC1', 'led.k'] }, /terminal "led.k" needs formatVersion 3/],
    ['a supply pin', [], { V: ['c.VDD'] }, /supply pin "c.VDD" needs formatVersion 3/],
  ] as Array<[string, ComponentSpec[], Nets, RegExp]>)('an older version with %s of version 3 is refused', (_what, components, nets, message) => {
    expect(parse(components, nets, { formatVersion: 2 })).toThrow(message);
    expect(parse(components, nets)).not.toThrow();
  });
  it('an older version with a drawing is refused, a later version too', () => {
    expect(parse([], {}, { formatVersion: 1, chips: [{ id: 'c' }], layout: {} })).toThrow(/"layout" needs formatVersion 3/);
    expect(parse([], {}, { formatVersion: 4 })).toThrow(/unsupported formatVersion 4 \(this version reads 1 to 3\)/);
  });

  it('checks the parameters by the catalog and refuses "to" next to a wire', () => {
    expect(parse([{ ...r1, ohms: -1 }], {})).toThrow(/component "r1": "ohms" must be between 0 and/);
    expect(parse([{ ...led, to: 'vdd' }], {})).toThrow(/component "led": "to" must be "gnd"/);
    expect(parse([{ ...sw, to: 'gnd' }, gnd], { G: ['g.p', 'sw.b'] })).toThrow(/component "sw": "to" says where terminal "b" is, but it is wired to the net "G"/);
    expect(parse([], { X: ['c.VCC'] })).toThrow(/has no pin "VCC"/);
  });

  it('the drawing: its shape is checked, names that are not on the board are left to the editor', () => {
    const layout = { items: { c: { x: 0, y: -4 }, led: { x: 30, y: 8, rotate: 90 }, ghost: { x: 1, y: 1 } }, wires: [{ from: 'c.PC1', to: '#j1', points: [[3, 4], [3, 9]] }, { from: '#j1', to: 'led.a' }], junctions: { j1: { x: 5, y: 9 } } };
    const spec = parseBoardJson(json([led], {}, { layout }));
    expect(spec.layout).toEqual(layout);
    expect(specToBoardConfig(spec)).toEqual(specToBoardConfig(parseBoardJson(json([led], {}))));
    for (const [bad, message] of [
      [[], /"layout" must be an object/],
      [{ items: { c: { x: 1.5, y: 0 } } }, /layout.items.c needs whole numbers/],
      [{ items: { c: { x: 1, y: 0, rotate: 45 } } }, /rotate must be 0, 90, 180 or 270/],
      [{ wires: [{ from: 'c.PC1' }] }, /layout.wires\[0\] needs "from" and "to"/],
      [{ wires: [{ from: 'a.b', to: 'c.d', points: [[1]] }] }, /points must be a list/],
      [{ junctions: { j: { x: '1', y: 0 } } }, /layout.junctions.j needs/],
    ] as Array<[unknown, RegExp]>) {
      expect(() => parseBoardJson(json([], {}, { layout: bad }))).toThrow(BoardConfigError);
      expect(() => parseBoardJson(json([], {}, { layout: bad }))).toThrow(message);
    }
  });
});

describe('LED (A-060)', () => {
  // [name, components, nets, is it lit with PC1 = 1, with PC1 = 0]
  it.each([
    ['to the ground', [led, gnd], { P: ['c.PC1', 'led.a'], G: ['led.k', 'g.p'] }, 1, 0],
    ['to the ground, short form', [{ ...led, to: 'gnd' }], { P: ['c.PC1', 'led.a'] }, 1, 0],
    ['to the ground, resistor at the pin', [led, gnd, r1], { P: ['c.PC1', 'r1.a'], N: ['r1.b', 'led.a'], G: ['led.k', 'g.p'] }, 1, 0],
    ['to the ground, resistor at the ground', [led, gnd, r1], { P: ['c.PC1', 'led.a'], N: ['r1.b', 'led.k'], G: ['r1.a', 'g.p'] }, 1, 0],
    ['to the supply', [led, vdd], { P: ['c.PC1', 'led.k'], V: ['led.a', 'v.p'] }, 0, 1],
    ['to the supply, resistor at the pin', [led, vdd, r1], { P: ['c.PC1', 'r1.a'], N: ['r1.b', 'led.k'], V: ['led.a', 'v.p'] }, 0, 1],
    ['to the supply, resistor at the supply', [led, vdd, r1], { P: ['c.PC1', 'led.k'], N: ['r1.b', 'led.a'], V: ['r1.a', 'v.p'] }, 0, 1],
  ] as Array<[string, ComponentSpec[], Nets, number, number]>)('%s', (_name, components, nets, high, low) => {
    const r = rig(components, nets);
    r.pin('PC1', PP);
    const lit = (v: 0 | 1): number => {
      r.level('PC1', v);
      r.run();
      return r.view('led').level;
    };
    expect([lit(1), lit(0), lit(1)]).toEqual([high, low, high]);
    r.pin('PC1', FLOATING);
    r.run();
    expect(r.view('led').level).toBe(0); // nothing drives the pin
    expect(r.view('led').net).toBe('P'); // the UI names the net with the pin
    expect(r.warnings()).toEqual([]);
  });

  it('to the supply on an open-drain output: dark while the output lets go, although the net reads 0', () => {
    const r = rig([led, vdd], { P: ['c.PC1', 'led.k'], V: ['led.a', 'v.p'] });
    r.pin('PC1', OD);
    r.level('PC1', 1);
    r.run();
    expect(r.view('led').level).toBe(0);
    r.level('PC1', 0);
    r.run();
    expect(r.view('led').level).toBe(1);
  });

  it('the brightness is the part of the time in which both ends are right', () => {
    const square = (duty: number, offsetNs: number): unknown => ({ kind: 'square', periodNs: 1000, duty, offsetNs, startLevel: 1 });
    const gens: ComponentSpec[] = [{ id: 'g1', type: 'generator', waveform: square(50, 0) }, { id: 'g2', type: 'generator', waveform: square(50, 250) }];
    const r = rig([led, ...gens], { A: ['g1.out', 'led.a'], K: ['g2.out', 'led.k'] });
    r.run(MS);
    // anode 0…500 high, cathode 250…750 high: lit in 0…250
    expect(r.view('led').duty).toBeCloseTo(0.25, 2);
    const other = rig([led, gnd, gens[0]!], { A: ['g1.out', 'led.a'], K: ['g.p', 'led.k'] });
    other.run(MS);
    expect(other.view('led').duty).toBeCloseTo(0.5, 2);
  });

  it.each([
    ['not wired', [led], {}, /it is not wired/],
    ['no cathode', [led], { P: ['c.PC1', 'led.a'] }, /its cathode \(k\) is not wired/],
    ['no anode', [led, gnd], { P: ['g.p', 'led.k'] }, /its anode \(a\) is not wired/],
    ['the wrong way round', [led, gnd], { P: ['c.PC1', 'led.k'], G: ['g.p', 'led.a'] }, /Turn it round/],
    ['two in series', [led, { ...led, id: 'l2' }, gnd], { P: ['c.PC1', 'led.a'], N: ['led.k', 'l2.a'], G: ['g.p', 'l2.k'] }, /LEDs in series/],
  ] as Array<[string, ComponentSpec[], Nets, RegExp]>)('%s: dark, and ERC-010 says why', (_name, components, nets, message) => {
    const r = rig(components, nets);
    expect(r.board.warnings()[0]).toMatchObject({ id: 'ERC-010', message: expect.stringMatching(message) as string }); // (before the board has run)
    r.pin('PC1', PP);
    r.level('PC1', 1);
    r.run();
    expect(r.view('led').level).toBe(0);
  });
});

describe('resistor and supply (A-059)', () => {
  it('to a supply symbol it is a pull-up or a pull-down, whichever way round it is', () => {
    for (const [end, other] of [['a', 'b'], ['b', 'a']] as const) {
      const r = rig([r1, { ...r1, id: 'r3' }, gnd, vdd], { U: ['c.PC1', `r1.${end}`], V: ['v.p', `r1.${other}`], D: ['c.PC2', `r3.${end}`], G: ['g.p', `r3.${other}`] });
      r.pin('PC1', FLOATING);
      r.pin('PC2', FLOATING);
      r.run();
      expect([r.read('PC1'), r.read('PC2')]).toEqual([1, 0]);
      r.pin('PC1', PP); // an output is stronger, and no short circuit
      r.level('PC1', 0);
      r.run();
      expect(r.read('PC1')).toBe(0);
      expect(r.warnings()).toEqual([]);
    }
  });

  it('is the pull-up that an open-drain line needs (ERC-006)', () => {
    const od = (components: ComponentSpec[], nets: Nets): string[] => {
      const r = rig(components, nets);
      r.pin('PC4', OD);
      r.level('PC4', 1);
      r.run();
      return r.board.warnings().map((w) => w.id);
    };
    expect(od([], { L: ['c.PC4'] })).toEqual(['ERC-006']);
    expect(od([r1, vdd], { L: ['c.PC4', 'r1.a'], V: ['r1.b', 'v.p'] })).toEqual([]);
    expect(od([r1, r2, vdd], { L: ['c.PC4', 'r2.a'], M: ['r2.b', 'r1.a'], V: ['r1.b', 'v.p'] })).toEqual([]); // through a series resistor
  });

  it('between two signals it joins their nets, also in a row; the net has the name of the one with a pin', () => {
    const r = rig([r1, r2, { id: 'gen', type: 'generator', waveform: { kind: 'edges', initial: 1, edges: [{ tNs: 15_000, level: 0 }] } }], { X: ['gen.out', 'r1.a'], Y: ['r1.b', 'r2.a'], IN: ['r2.b', 'c.PC1'] });
    r.pin('PC1', FLOATING);
    r.run();
    expect(r.read('PC1')).toBe(1);
    r.run();
    expect(r.read('PC1')).toBe(0);
    expect(r.board.netList().find((n) => n.name === 'IN')).toEqual({ name: 'IN', joined: ['X', 'Y'], members: ['c.PC1', 'r1.a', 'r1.b', 'r2.a', 'r2.b', 'gen.out'] });
    expect(r.board.nets.net('X')).toBe(r.board.nets.net('IN')); // both names lead to it
    expect(r.board.nets.net('IN')!.inputs.map((n) => [n.joined, n.resistors])).toEqual([[['X', 'Y'], ['r1', 'r2']]]); // a read of INDR explains a short circuit too
    expect(r.warnings()).toEqual([]);
  });

  it('nothing happens with both ends on supplies, on one net, or with one end open', () => {
    const r = rig([r1, r2, { ...r1, id: 'r3' }, gnd, vdd], { V: ['v.p', 'r1.a'], G: ['g.p', 'r1.b'], N: ['c.PC1', 'r2.a', 'r2.b'], M: ['c.PC2', 'r3.a'] });
    r.pin('PC1', FLOATING);
    r.run();
    expect(r.read('PC1')).toBe(0);
    expect(r.board.nets.net('N')!.joined).toEqual([]);
  });

  it('a voltage divider is not computed and says so (ERC-009)', () => {
    const r = rig([r1, r2, gnd, vdd], { V: ['v.p', 'r1.a'], MID: ['r1.b', 'r2.a', 'c.PA2'], G: ['g.p', 'r2.b'] });
    expect(r.warnings()).toEqual(['ERC-009 net "MID" has resistors to the supply ("r1") and to the ground ("r2"): the emulator does not compute voltage dividers, the net floats and an ADC reads 0 V on it. Use the component "analog" to give it a voltage']);
    expect(r.board.nets.analogVolts(r.board.nets.net('MID')!, 0, 3.3, 0, 0)).toBe(0);
  });

  it('two outputs against each other through a resistor are reported as a short circuit that explains itself (K1)', () => {
    const two = { chips: [{ id: 'c', part: PART, timing: 'instruction', strict: true }, { id: 'd', part: PART, timing: 'instruction' }] };
    const clash = (components: ComponentSpec[], nets: Nets): { message: string; halted: boolean } => {
      const r = rig(components, nets, two);
      r.pin('PC1', PP, 1);
      r.level('PC1', 1, 1);
      r.run();
      r.pin('PC1', PP);
      r.level('PC1', 0);
      r.run();
      return { message: r.warnings().find((w) => w.startsWith('A-016'))!, halted: r.board.chips[0]!.cpu.haltReason === HaltReason.FAULT };
    };
    const joined = clash([r1], { MOSI: ['c.PC1', 'r1.a'], MISO: ['d.PC1', 'r1.b'] });
    expect(joined.message).toContain('(the net joins "MOSI", "MISO" through the resistor "r1": between outputs at different ends of a resistor there is no short circuit on a real board');
    expect(joined.halted).toBe(true);
    expect(clash([], { MOSI: ['c.PC1', 'd.PC1'] }).message).not.toContain('joins');
  });

  it('an output against a supply symbol is a short circuit (A-016)', () => {
    const r = rig([gnd], { G: ['g.p', 'c.PC1'] });
    r.pin('PC1', PP);
    r.level('PC1', 1);
    r.run();
    expect(r.board.warnings().map((w) => w.id)).toEqual(['A-016']);
    expect(r.read('PC1')).toBe(0);
  });

  it('5 V at an input that does not take it is found through a symbol, a resistor and a button (ERC-005)', () => {
    const v5 = { ...vdd, volts: 5 };
    const ids = (components: ComponentSpec[], nets: Nets): string[] => rig(components, nets).board.warnings().map((w) => w.id);
    // PA2 takes VDD + 0.3 V, PC1 is 5 V tolerant (datasheet table 2-1)
    const run = (components: ComponentSpec[], nets: Nets): string[] => {
      const r = rig(components, nets);
      r.run();
      return r.board.warnings().map((w) => w.id);
    };
    expect(run([v5], { V: ['v.p', 'c.PA2'] })).toEqual(['ERC-005']);
    expect(run([v5, r1], { V: ['v.p', 'r1.a'], N: ['r1.b', 'c.PA2'] })).toEqual(['ERC-005']);
    expect(run([v5, sw], { V: ['v.p', 'sw.a'], N: ['sw.b', 'c.PA2'] })).toEqual(['ERC-005']);
    expect(run([v5, r1], { V: ['v.p', 'r1.a'], N: ['r1.b', 'c.PC1'] })).toEqual([]);
    expect(ids([vdd], { V: ['v.p', 'c.PA2'] })).toEqual([]);
  });
});

describe('button with two terminals', () => {
  it.each([
    ['to the ground', { S: ['c.PC1', 'r1.a', 'sw.a'], G: ['g.p', 'sw.b'], V: ['v.p', 'r1.b'] }, 1, 0],
    ['the other way round', { S: ['c.PC1', 'r1.a', 'sw.b'], G: ['g.p', 'sw.a'], V: ['v.p', 'r1.b'] }, 1, 0],
    ['to the supply', { S: ['c.PC1', 'r1.a', 'sw.a'], V: ['v.p', 'sw.b'], G: ['g.p', 'r1.b'] }, 0, 1],
    ['through a resistor to the ground', { S: ['c.PC1', 'r1.a', 'sw.a'], M: ['sw.b', 'r2.a'], G: ['g.p', 'r2.b'], V: ['v.p', 'r1.b'] }, 1, 0],
    ['with a resistor at the pin', { S: ['c.PC1', 'r2.a'], M: ['r2.b', 'r1.a', 'sw.a'], G: ['g.p', 'sw.b'], V: ['v.p', 'r1.b'] }, 1, 0],
  ] as Array<[string, Nets, number, number]>)('%s', (_name, nets, released, pressed) => {
    const r = rig([sw, r1, r2, gnd, vdd], nets);
    r.pin('PC1', FLOATING);
    r.run();
    expect(r.read('PC1')).toBe(released);
    r.press('sw', true);
    expect(r.read('PC1')).toBe(pressed);
    expect(r.view('sw')).toMatchObject({ props: { pressed: true }, level: pressed });
    r.press('sw', false);
    expect(r.read('PC1')).toBe(released);
    expect(r.warnings()).toEqual([]);
  });

  it.each([
    ['between two signals', { A: ['c.PC1', 'sw.a'], B: ['c.PC2', 'sw.b'] }, /a matrix keyboard/],
    ['between the supply and the ground', { A: ['v.p', 'sw.a'], B: ['g.p', 'sw.b'] }, /it joins the supply and the ground/],
    ['on one supply', { A: ['g.p', 'sw.a', 'sw.b'] }, /both its terminals are on one net/],
    ['with an open terminal', { A: ['c.PC1', 'sw.a'] }, /terminal b is not wired/],
    ['not wired', {}, /terminal a and terminal b are not wired/],
  ] as Array<[string, Nets, RegExp]>)('%s: it can be pressed, does nothing, and ERC-010 says why', (_name, nets, message) => {
    const r = rig([sw, gnd, vdd], nets);
    expect(r.board.warnings()).toEqual([expect.objectContaining({ id: 'ERC-010', message: expect.stringMatching(message) as string })]);
    r.press('sw', true);
    expect(r.view('sw').props['pressed']).toBe(true);
    expect(r.board.nets.nets.every((n) => n.drivers.every((d) => d.name !== 'sw.a' && d.name !== 'sw.b'))).toBe(true);
  });
});

describe('supply pins of chips and devices', () => {
  it('a wired VDD gives the chip its voltage, an unwired one is 3.3 V', () => {
    const v = (volts: number | undefined, more: Json = {}) => rig([{ ...vdd, ...(volts !== undefined ? { volts } : {}) }, gnd], { V: ['v.p', 'c.VDD'], G: ['g.p', 'c.VSS'] }, more);
    expect(v(5).board.chips[0]!.vdd).toBe(5);
    expect(v(undefined).board.chips[0]!.vdd).toBe(3.3);
    expect(rig([], {}).board.chips[0]!.vdd).toBe(3.3);
    expect(v(5).board.netList().find((n) => n.name === 'V')!.members).toEqual(['c.VDD', 'v.p']);
    const other = v(5, { chips: [{ id: 'c', part: PART, vdd: 3 }] });
    expect(other.board.chips[0]!.vdd).toBe(5);
    expect(other.warnings()).toEqual([expect.stringMatching(/^ERC-011 chip "c" has "vdd": 3, but its pin VDD is wired to 5 V/)]);
    expect(v(3.3, { chips: [{ id: 'c', part: PART, vdd: 3.3 }] }).warnings()).toEqual([]);
  });

  it('a supply pin elsewhere is a finding, and the chip runs', () => {
    const r = rig([], { V: ['c.VDD', 'c.PC1'] });
    expect(r.warnings()).toEqual([expect.stringMatching(/^ERC-011 VDD of chip "c" is on the net "V", which has no "vdd" symbol/)]);
    expect(r.board.chips[0]!.vdd).toBe(3.3);
  });

  it.each([
    ['the supply on the ground', [gnd, vdd], { X: ['g.p', 'v.p'] }, /net "X" joins the supply \(vdd\) and the ground \(gnd\)/],
    ['two voltages', [vdd, { ...vdd, id: 'w', volts: 5 }], { X: ['v.p', 'w.p'] }, /two supplies of different voltages \(3.3 V and 5 V\)/],
    ['VDD of a chip on the ground', [gnd], { X: ['g.p', 'c.VDD'] }, /VDD of chip "c" is on the ground/],
    ['VSS of a chip on the supply', [vdd], { X: ['v.p', 'c.VSS'] }, /VSS of chip "c" is on the supply/],
  ] as Array<[string, ComponentSpec[], Nets, RegExp]>)('%s: the board does not start, its file is fine', (_name, components, nets, message) => {
    const spec = parseBoardJson(json(components, nets));
    expect(() => new Board(specToBoardConfig(spec))).toThrow(WiringError);
    expect(() => new Board(specToBoardConfig(spec))).toThrow(message);
  });

  it('devices: a supply pin the wrong way is a finding; the voltage counts for push-pull outputs only (ERC-005)', () => {
    const v5 = { ...vdd, volts: 5 };
    const run = (components: ComponentSpec[], nets: Nets): string[] => {
      const r = rig(components, nets);
      r.run();
      return r.board.warnings().map((w) => w.id);
    };
    const ee: ComponentSpec = { id: 'ee', type: 'eeprom-24c02' };
    const bus = { L: ['c.PC2', 'ee.scl', 'r1.a'], D: ['c.PC1', 'ee.sda', 'r2.a'] };
    expect(run([ee, r1, r2, gnd, vdd], { ...bus, V: ['v.p', 'r1.b', 'r2.b', 'ee.vdd'], G: ['g.p', 'ee.gnd'] })).toEqual([]);
    expect(run([ee, r1, r2, gnd, vdd], { ...bus, V: ['v.p', 'r1.b', 'r2.b', 'ee.gnd'], G: ['g.p', 'ee.vdd'] })).toEqual(['ERC-011', 'ERC-011']);
    const gate: ComponentSpec = { id: 'u', type: 'gate' };
    expect(run([gate, v5], { V: ['v.p', 'u.vdd'], Y: ['u.y', 'c.PA2'] })).toEqual(['ERC-005']);
    expect(run([gate, v5], { V: ['v.p', 'u.vdd'], A: ['u.a', 'c.PA2'] })).toEqual([]); // its input drives nothing
  });

  it('the new rules have a title and a reference', () => {
    for (const id of ['ERC-009', 'ERC-010', 'ERC-011']) expect(ERC_RULES.find((r) => r.id === id)!.ref.length).toBeGreaterThan(10);
  });
});

describe('the run with the new components', () => {
  const COMPONENTS: ComponentSpec[] = [gnd, vdd, r1, r2, { ...r1, id: 'rl' }, { ...r1, id: 'rp' }, led, { ...led, id: 'low' }, sw];
  const NETS: Nets = {
    // the two UART lines through resistors, an LED from each of them: to the ground and to the supply; a button with a resistor as its pull-up
    A1: ['A.PD5', 'r1.a', 'rl.a'], A2: ['r1.b', 'B.PD6'], B1: ['B.PD5', 'r2.a', 'low.k'], B2: ['r2.b', 'A.PD6'],
    L: ['rl.b', 'led.a'], G: ['g.p', 'led.k', 'sw.b', 'A.VSS'], V: ['v.p', 'low.a', 'rp.a', 'A.VDD'], S: ['A.PC1', 'sw.a', 'rp.b'],
  };
  const ping = (cfg: Partial<BoardConfig>, components = COMPONENTS, nets = NETS, more: Json = {}): Board => {
    const b = build(json(components, nets, { chips: [{ id: 'A', part: PART }, { id: 'B', part: PART, clock: { hsiHz: 24_100_000 } }], profile: 'standalone', seed: 5, ...more }), cfg);
    b.loadElf('A', firmware('uart_ping_a.elf'));
    b.loadElf('B', firmware('uart_ping_b.elf'));
    return b;
  };
  const drive = (b: Board, toMs: number, fromMs = 0): Board => {
    for (let t = fromMs + 1; t <= toMs; t++) {
      b.runUntilTime(t * MS);
      if (t % 3 === 0) b.setButton('sw', t % 2 === 0);
    }
    return b;
  };

  it('causal = lockstep, whatever the length of the batch', () => {
    const reference = drive(ping({ scheduler: 'lockstep' }), 12);
    for (const batchNs of [MS, 130_000]) expect(diffBoards(reference, drive(ping({ scheduler: 'causal', batchNs }), 12))).toBeNull();
    const leds = reference.pinsView().components.filter((c) => c.type === 'led').map((c) => c.duty);
    expect(leds[0]).toBeGreaterThan(0.5); // the line idles high
    expect(leds[1]).toBeGreaterThan(0); // and the one to the supply lights in its low bits
    expect(leds[1]).toBeLessThan(0.5);
  }, 60_000);

  it('the chips run as if the resistors were wires', () => {
    const chips = (b: Board): Record<string, string> => Object.fromEntries(Object.entries(describeBoard(b)).filter(([k]) => k.startsWith('chip')));
    const wires = ping({}, [], { A1: ['A.PD5', 'B.PD6'], B1: ['B.PD5', 'A.PD6'] });
    const wired = ping({}, [r1, r2], { A1: ['A.PD5', 'r1.a'], A2: ['r1.b', 'B.PD6'], B1: ['B.PD5', 'r2.a'], B2: ['r2.b', 'A.PD6'] });
    wires.runUntilTime(12 * MS);
    wired.runUntilTime(12 * MS);
    expect(chips(wired)).toEqual(chips(wires));
  }, 60_000);

  it('a snapshot and a session file go on to the same state; the drawing changes nothing', () => {
    const straight = drive(ping({ reverse: true }), 12);
    const half = drive(ping({ reverse: true }), 6);
    const copy = ping({ reverse: true });
    copy.loadState(half.saveState());
    expect(diffBoards(straight, drive(copy, 12, 6))).toBeNull();
    const replay = Board.fromSession(parseSession(sessionToText(straight.exportSession({ embedFirmware: true }))));
    replay.runUntilTime(12 * MS);
    expect(describeBoard(replay)).toEqual(describeBoard(straight));
    const drawn = drive(ping({ reverse: true }, COMPONENTS, NETS, { layout: { items: { A: { x: 1, y: 2 } }, wires: [] } }), 12);
    expect(diffBoards(straight, drawn)).toBeNull();
    expect(sessionToText(drawn.exportSession())).toBe(sessionToText(straight.exportSession()));
  }, 60_000);

  it('a resistor as the pull-up of a button gives the run of the component "pullup"', () => {
    const run = (components: ComponentSpec[], nets: Nets): { chip: string; led: number[] } => {
      const b = build(json(components, nets, { chips: [{ id: 'c', part: PART }] }));
      b.loadElf('c', firmware('button_input.elf'));
      const lit: number[] = [];
      for (let t = 1; t <= 12; t++) {
        b.runUntilTime(t * MS);
        lit.push(b.pinsView().components.find((c) => c.id === 'led')!.level);
        if (t % 3 === 0) b.setButton('sw', t % 2 === 1);
      }
      return { chip: JSON.stringify(Object.entries(describeBoard(b)).filter(([k]) => k.startsWith('chip'))), led: lit };
    };
    const old = run([{ id: 'pu', type: 'pullup' }, { ...sw, to: 'gnd' }, { ...led, to: 'gnd' }], { BTN: ['c.PD3', 'pu.a', 'sw.a', 'led.a'] });
    const now = run([r2, sw, led, r1, gnd, vdd], { BTN: ['c.PD3', 'r2.a', 'sw.a', 'r1.a'], V: ['r2.b', 'v.p'], G: ['g.p', 'sw.b', 'led.k'], L: ['r1.b', 'led.a'] });
    expect(now).toEqual(old);
    expect(new Set(now.led)).toEqual(new Set([0, 1]));
  }, 60_000);
});
