// M31 (faze/F12-editor-desky.md): the check of a drawing. It finds what the board itself reports when it is built, says where, and has three rules of its own.
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { Board } from '../src/board/board';
import { parseBoardJson, specToBoardConfig } from '../src/board/boardConfig';
import type { BoardSpec } from '../src/board/boardConfig';
import { checkDrawing, refsOfWarning } from '../src/board/check';
import { ERC_RULES } from '../src/board/erc';
import { WiringError } from '../src/board/wiring';
import { firmware } from './helpers/machine';

const repo = path.resolve(import.meta.dirname, '../../..');
const DRAWING_ONLY = ['ERC-012', 'ERC-013', 'ERC-014'];
type Parts = ReadonlyArray<Record<string, unknown> & { id: string; type: string }>;
const board = (components: Parts, nets: Record<string, string[]>, more: Record<string, unknown> = {}): BoardSpec =>
  parseBoardJson({ formatVersion: 3, chips: [{ id: 'c' }], components, nets: Object.entries(nets).map(([id, pins]) => ({ id, pins })), ...more });
const found = (s: BoardSpec): string[] => checkDrawing(s).map((f) => `${f.id} ${f.refs.join(' ')}`);
const gnd = { id: 'g', type: 'gnd' };
const vdd = { id: 'v', type: 'vdd' };

describe('the drawing and the board agree', () => {
  /** What the board says as soon as it is built, and what the check says, without the rules that are only about the drawing. */
  function both(s: BoardSpec): [string[], string[]] {
    const b = new Board(specToBoardConfig(s));
    b.runUntilTime(1);
    const says = b.warnings().filter((w) => w.id.startsWith('ERC-')).map((w) => `${w.id} ${w.message}`);
    // a line of a device that is not wired is ERC-004 for the board and ERC-012 for the drawing
    const open = s.components.flatMap((c) => ['scl', 'sda'].map((t) => `${c.id}.${t}`)).filter((r) => !s.nets.some((n) => n.pins.includes(r)));
    return [says.filter((m) => !open.some((r) => m.includes(`net "${r}"`))), checkDrawing(s).filter((f) => !DRAWING_ONLY.includes(f.id)).map((f) => `${f.id} ${f.message}`)];
  }

  it('for every board of docs/boards', () => {
    const dir = path.join(repo, 'docs/boards');
    const files = readdirSync(dir).filter((f) => f.endsWith('.json'));
    expect(files.length).toBeGreaterThan(25);
    for (const f of files) {
      const [says, check] = both(parseBoardJson(readFileSync(path.join(dir, f), 'utf8')));
      expect(check, f).toEqual(says);
    }
  });

  it('for every rule that looks at the wiring', () => {
    const two = { chips: [{ id: 'c', vdd: 5 }, { id: 'd', vdd: 3.3 }] };
    const boards = [
      board([{ id: 'oled', type: 'ssd1306-i2c' }], { SCL: ['c.PC2', 'oled.scl'], SDA: ['c.PC1', 'oled.sda'] }),
      board([{ id: 'oled', type: 'ssd1306-i2c' }, { id: 'pu', type: 'pullup' }, { id: 'r', type: 'resistor' }, vdd], { SCL: ['c.PC2', 'oled.scl', 'pu.a'], SDA: ['c.PC1', 'oled.sda', 'r.a'], VDD: ['r.b', 'v.p'] }),
      board([], { X: ['c.PD6', 'd.PD5'] }, two),
      board([{ id: 'gen', type: 'generator', vdd: 5, waveform: { kind: 'square', periodNs: 1000 } }], { X: ['c.PD4', 'gen.out'] }),
      board([{ id: 'gen', type: 'generator', vdd: 5, waveform: { kind: 'square', periodNs: 1000 } }, { id: 's', type: 'resistor' }], { X: ['c.PD4', 's.a'], Y: ['s.b', 'gen.out'] }),
      board([{ id: 'r', type: 'resistor' }, { ...vdd, volts: 5 }], { X: ['c.PD4', 'r.a'], V: ['r.b', 'v.p'] }),
      board([{ ...vdd, volts: 5 }, { id: 'sw', type: 'button' }], { V: ['v.p', 'c.VDD', 'sw.a'], X: ['sw.b', 'c.PD4', 'd.PD4'] }, { chips: [{ id: 'c' }, { id: 'd' }] }),
      board([{ id: 'a', type: 'resistor' }, { id: 'b', type: 'resistor' }, gnd, vdd, { id: 'led', type: 'led' }], { X: ['c.PD4', 'a.a', 'b.a'], G: ['a.b', 'g.p'], V: ['b.b', 'v.p'] }),
      board([{ id: 'gen', type: 'generator', vdd: 5, waveform: { kind: 'square', periodNs: 1000 } }], { P8: ['c.PD1', 'gen.out'] }, { chips: [{ id: 'c', part: 'CH32V003J4M6' }] }),
    ];
    const ids = new Set<string>();
    for (const s of boards) {
      const [says, check] = both(s);
      expect(check).toEqual(says);
      for (const m of check) ids.add(m.slice(0, 7));
    }
    expect([...ids].sort()).toEqual(['ERC-004', 'ERC-005', 'ERC-008', 'ERC-009', 'ERC-010']);
  });

  it('what the board refuses is an error with its places', () => {
    const s = board([gnd, vdd], { X: ['g.p', 'v.p', 'c.PD4'] });
    expect(() => new Board(specToBoardConfig(s))).toThrow(WiringError);
    expect(checkDrawing(s)).toEqual([{ id: 'short', severity: 'error', refs: ['g.p', 'v.p', 'c.PD4'], message: expect.stringMatching(/short circuit of the supply/) as string }]);
  });
});

describe('where a finding is', () => {
  it('ERC-004 names the line, ERC-005 the pins that suffer, ERC-008 the pins of the chips', () => {
    expect(found(board([{ id: 'oled', type: 'ssd1306-i2c' }], { SCL: ['c.PC2', 'oled.scl'], SDA: ['c.PC1', 'oled.sda'] }))).toEqual(['ERC-004 c.PC2 oled.scl', 'ERC-004 c.PC1 oled.sda']);
    expect(found(board([{ id: 'gen', type: 'generator', vdd: 5, waveform: { kind: 'square', periodNs: 1000 } }], { X: ['c.PD4', 'gen.out'] }))).toEqual(['ERC-005 c.PD4']);
    expect(found(board([], { X: ['c.PD6', 'd.PD5'] }, { chips: [{ id: 'c', vdd: 5 }, { id: 'd' }] }))).toEqual(['ERC-008 c.PD6 d.PD5']);
  });
});

describe('the rules of the drawing', () => {
  it('have a title and a source', () => {
    for (const id of DRAWING_ONLY) expect(ERC_RULES.find((r) => r.id === id)!.ref.length, id).toBeGreaterThan(20);
  });

  it('ERC-012: a terminal that is not wired; an output nobody reads, a supply pin and a GPIO are no mistake', () => {
    expect(found(board([{ id: 'r', type: 'resistor' }], { X: ['c.PD4', 'r.a'] }))).toEqual(['ERC-012 r.b']);
    expect(found(board([{ id: 'r', type: 'resistor' }, gnd], {}))).toEqual(['ERC-012 r.a r.b', 'ERC-012 g.p']);
    const spi = { id: 'mem', type: 'spi-device' };
    expect(found(board([spi], { A: ['c.PC5', 'mem.sck'], B: ['c.PC6', 'mem.mosi'], C: ['c.PC4', 'mem.cs'] }))).toEqual([]); // (miso)
    expect(found(board([spi], { A: ['c.PC5', 'mem.sck'], B: ['c.PC6', 'mem.mosi'] }))).toEqual(['ERC-012 mem.cs']);
    expect(found(board([{ id: 'oled', type: 'ssd1306-i2c' }, { id: 'p', type: 'pullup' }], { A: ['c.PC2', 'oled.scl', 'p.a'] }))).toEqual(['ERC-012 oled.sda']);
  });

  it('ERC-013: one address twice on one bus, also when it is the default one', () => {
    const pull = [{ id: 'p1', type: 'pullup' }, { id: 'p2', type: 'pullup' }];
    const bus = (a: Record<string, unknown>, b: Record<string, unknown>, second = ''): BoardSpec =>
      board([{ id: 'a', type: 'i2c-device', ...a }, { id: 'b', type: 'eeprom-24c02', ...b }, ...pull, ...(second === '' ? [] : [{ id: 'p3', type: 'pullup' }, { id: 'p4', type: 'pullup' }])], second === '' ? { SCL: ['c.PC2', 'a.scl', 'b.scl', 'p1.a'], SDA: ['c.PC1', 'a.sda', 'b.sda', 'p2.a'] } : { SCL: ['c.PC2', 'a.scl', 'p1.a'], SDA: ['c.PC1', 'a.sda', 'p2.a'], SCL2: ['b.scl', 'c.PD2', 'p3.a'], SDA2: ['b.sda', 'c.PD3', 'p4.a'] });
    expect(found(bus({ address: 0x50 }, {}))).toEqual(['ERC-013 a.scl a.sda b.scl b.sda']);
    expect(checkDrawing(bus({ address: 0x50 }, {}))[0]!.message).toContain('0x50');
    expect(found(bus({}, {}))).toEqual([]);
    expect(found(bus({ address: 0x50 }, { address: 0x51 }))).toEqual([]);
    expect(found(bus({ address: 0x50 }, {}, 'another bus'))).toEqual([]);
  });

  it('ERC-014: an LED without a resistor, whichever way it is wired; the short form says nothing', () => {
    const led = { id: 'led', type: 'led' };
    const r = { id: 'r', type: 'resistor', ohms: 330 };
    expect(found(board([led, gnd], { A: ['c.PD4', 'led.a'], K: ['led.k', 'g.p'] }))).toEqual(['ERC-014 led.a led.k']);
    expect(found(board([led, vdd], { A: ['v.p', 'led.a'], K: ['led.k', 'c.PD4'] }))).toEqual(['ERC-014 led.a led.k']);
    expect(found(board([led, r, gnd], { A: ['c.PD4', 'r.a'], B: ['r.b', 'led.a'], K: ['led.k', 'g.p'] }))).toEqual([]);
    expect(found(board([led, r, gnd], { A: ['c.PD4', 'led.a'], B: ['r.b', 'led.k'], K: ['r.a', 'g.p'] }))).toEqual([]);
    // a resistor of something else on the net of the pin does not help the LED
    expect(found(board([led, r, gnd, vdd], { A: ['c.PD4', 'led.a', 'r.a'], V: ['r.b', 'v.p'], K: ['led.k', 'g.p'] }))).toEqual(['ERC-014 led.a led.k']);
    expect(found(board([{ ...led, to: 'gnd' }], { A: ['c.PD4', 'led.a'] }))).toEqual([]);
  });

  it('ERC-015 and ERC-013 on a 1-Wire line: no pull-up, one serial number twice; ERC-011: power from the data line', () => {
    const [t1, t2, pull] = [{ id: 't1', type: 'ds18b20' }, { id: 't2', type: 'ds18b20' }, { id: 'p', type: 'pullup' }];
    expect(found(board([t1, t2], { DQ: ['c.PD2', 't1.dq', 't2.dq'] }))).toEqual(['ERC-015 t1.dq t2.dq']);
    expect(found(board([t1, t2, pull], { DQ: ['c.PD2', 't1.dq', 't2.dq', 'p.a'] }))).toEqual([]);
    expect(found(board([t1, { id: 'r', type: 'resistor', ohms: 4700 }, vdd], { DQ: ['c.PD2', 't1.dq', 'r.a'], V: ['r.b', 'v.p'] }))).toEqual([]);
    expect(found(board([{ ...t1, serial: 5 }, { ...t2, serial: 5 }, pull], { DQ: ['c.PD2', 't1.dq', 't2.dq', 'p.a'] }))).toEqual(['ERC-013 t1.dq t2.dq']);
    const parasite = checkDrawing(board([t1, pull, gnd], { DQ: ['c.PD2', 't1.dq', 'p.a'], G: ['t1.vdd', 't1.gnd', 'g.p'] }));
    expect(parasite.map((f) => [f.id, /parasite power/.test(f.message)])).toEqual([['ERC-011', true]]);
  });

  it('ERC-010: the common terminal of an encoder needs the ground or the supply', () => {
    const k = { id: 'k', type: 'encoder' };
    const ab = { A: ['c.PD3', 'k.a'], B: ['c.PD4', 'k.b'] };
    expect(found(board([k, gnd], { ...ab, C: ['k.c', 'g.p'] }))).toEqual([]);
    expect(found(board([k], { ...ab, C: ['k.c', 'c.PD2'] }))).toEqual(['ERC-010 k.c']);
    expect(found(board([k], ab))).toEqual(['ERC-012 k.c']);
  });

  it('the example boards have none of them', () => {
    const dir = path.join(repo, 'docs/boards');
    for (const f of readdirSync(dir).filter((x) => x.endsWith('.json'))) {
      const s = parseBoardJson(readFileSync(path.join(dir, f), 'utf8'));
      expect(checkDrawing(s).filter((x) => DRAWING_ONLY.includes(x.id) || x.severity === 'error').map((x) => x.message), f).toEqual([]);
    }
  });
});

describe('the place of a warning of the running board', () => {
  const chips = [{ id: 'main', part: 'CH32V003F4P6' }, { id: 'small', part: 'CH32V003J4M6' }];
  const s = board([{ id: 'led', type: 'led' }], { LED: ['main.PD6', 'led.a'], P8: ['small.PD4', 'main.PD2'], 'net supplies': ['main.PC0', 'small.PC1'] }, { chips });
  const at = (subject: string, chipId?: string, id = 'ERC-006', message = ''): string[] => refsOfWarning(s, { id, subject, message, chipId });
  it('a net, a pin, a pin of the package, a component', () => {
    expect(at('net LED', 'main')).toEqual(['main.PD6', 'led.a']);
    expect(at('net LED overvoltage')).toEqual(['main.PD6', 'led.a']);
    expect(at('net net supplies')).toEqual(['main.PC0', 'small.PC1']);
    expect(at('net net supplies supplies')).toEqual(['main.PC0', 'small.PC1']);
    expect(at('net chip0.PD5', 'main')).toEqual(['main.PD5']);
    expect(at('net chip1.pin1', 'small')).toEqual(['small.PD6']);
    expect(at('PD3 floating', 'main')).toEqual(['main.PD3']);
    expect(at('PC0 EXTI', 'small')).toEqual(['small.PC0']);
    expect(at('pin 8', 'small')).toEqual(['small.PD1']);
    expect(at('led')).toEqual(['led.a', 'led.k']);
    expect(at('main.VDD voltage')).toEqual(['main.VDD']);
    expect(refsOfWarning(s, { id: 'A-016', message: 'short circuit on net "LED": two strong drivers disagree', chipId: 'main' })).toEqual(['main.PD6', 'led.a']);
    expect(at('net nothing')).toEqual([]);
    expect(refsOfWarning(s, { id: 'A-015', message: 'x', chipId: 'main' })).toEqual([]);
  });

  it('of a real run: an I2C line of a chip without a pull-up', () => {
    const run = board([{ id: 'oled', type: 'ssd1306-spi' }], { SCL: ['c.PC2', 'oled.sck'] }, { profile: 'dev' });
    const b = new Board(specToBoardConfig(run));
    b.loadElf('c', firmware('i2c_sensor_read.elf'));
    b.runUntilTime(120_000_000);
    const places = b.warnings().filter((w) => w.id === 'ERC-004').map((w) => refsOfWarning(run, w));
    expect(places).toEqual(expect.arrayContaining([['c.PC2', 'oled.sck'], ['c.PC1']]));
  });
});
