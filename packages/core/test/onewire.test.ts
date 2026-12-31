// M40: the 1-Wire thermometer DS18B20 (faze/F15-soucastky.md, A-064). firmware/ds18b20_read finds the sensors and prints their temperatures; a master made
// of edges checks the commands the program does not use; the causal scheduler gives the lockstep result, a snapshot continues identically.
import { describe, expect, it } from 'vitest';
import type { Board, BoardConfig } from '../src/board/board';
import type { ComponentSpec } from '../src/components/component';
import { crc8 } from '../src/components/onewire';
import type { Ds18b20 } from '../src/components/onewire';
import { diffBoards } from './helpers/compare';
import { multiBoard } from './helpers/multi';
import type { MultiBoard } from './helpers/multi';

const US = 1000;
const MS = 1_000_000;
const sensor = (b: Board, id = 't1'): Ds18b20 => b.component(id) as Ds18b20;

function bus(sensors: Array<Partial<ComponentSpec>>, cfg: Partial<BoardConfig> = {}, chips = ['A']): MultiBoard {
  return multiBoard(chips.map((id) => ({ id, elf: 'ds18b20_read.elf' })), [{ id: 'DQ', pins: [...chips.map((c) => `${c}.PD2`), 'pu.a', ...sensors.map((_, k) => `t${k + 1}.dq`)] }], {
    ...cfg,
    components: [{ id: 'pu', type: 'pullup', ohms: 4700 }, ...sensors.map((s, k) => ({ ...s, id: `t${k + 1}`, type: 'ds18b20' }))],
  });
}

describe('DS18B20 with the library of ch32fun (firmware/ds18b20_read)', () => {
  // (9 bits convert in 94 ms; the value is one that 9 bits can say)
  it.each([[-55, '-55.0000'], [-0.5, '-0.5000'], [0, '0.0000'], [125, '125.0000']])('%f °C', (temperature, text) => {
    const b = bus([{ temperature, resolution: 9, serial: 0x1234 }]);
    b.board.runUntilTime(135 * MS);
    expect(b.text('A')).toBe(`1 on the bus\n000000001234: ${text} C\n`);
    expect(b.board.warnings().filter((w) => w.id !== 'A-015')).toEqual([]); // (A-015: other pins of the port are not wired)
  });

  it('25.0625 °C with 12 bits after 750 ms', () => {
    const b = bus([{ temperature: 25.0625 }]);
    b.board.runUntilTime(740 * MS);
    expect(b.text('A')).toBe('1 on the bus\n');
    b.board.runUntilTime(800 * MS);
    expect(b.text('A')).toMatch(/^1 on the bus\n[0-9a-f]{12}: 25\.0625 C\n$/);
  }, 60_000);

  it('finds three sensors on one wire and reads each; a change of a temperature is in the next conversion', () => {
    const b = bus([{ temperature: 10, resolution: 9 }, { temperature: 20.5, resolution: 9 }, { temperature: -3, resolution: 9 }]);
    b.board.runUntilTime(210 * MS);
    const first = b.text('A');
    expect(first).toMatch(/^3 on the bus\n/);
    const read = (text: string): Record<string, string> => Object.fromEntries([...text.matchAll(/([0-9a-f]{12}): (\S+) C/g)].map((m) => [m[1]!, m[2]!]));
    const serial = (id: string): string => String(sensor(b.board, id).view().props['serial']);
    expect(new Set(['t1', 't2', 't3'].map(serial)).size).toBe(3);
    expect(read(first)).toEqual({ [serial('t1')]: '10.0000', [serial('t2')]: '20.5000', [serial('t3')]: '-3.0000' });
    b.board.setDeviceValue('t2', 'temperature', (30 + 55) * 16);
    b.board.runUntilTime(480 * MS);
    expect(read(b.text('A'))[serial('t2')]).toBe('30.0000');
  }, 60_000); // (half a second of the board: about 5 s of a busy computer)

  it('nobody on the bus', () => {
    const b = bus([]);
    b.board.runUntilTime(20 * MS);
    expect(b.text('A')).toBe('0 on the bus\nnobody answers\n');
  });
});

/** A master made of edges: it only builds the signal; `read` says when to look at the line. */
class Master {
  readonly edges: Array<{ tNs: number; level: number }> = [];
  private t = 100 * US;
  private pulse(lowNs: number, slotNs: number): void {
    this.edges.push({ tNs: this.t, level: 0 }, { tNs: this.t + lowNs, level: 1 });
    this.t += slotNs;
  }
  reset(lowNs = 1000 * US): number {
    this.pulse(lowNs, lowNs + 500 * US);
    return this.t - 500 * US + 80 * US; // in the presence pulse
  }
  bit(v: number): void {
    this.pulse(v ? 5 * US : 60 * US, 70 * US);
  }
  write(...bytes: number[]): void {
    for (const b of bytes) for (let k = 0; k < 8; k++) this.bit((b >> k) & 1);
  }
  /** Times to look at the line. */
  read(bits: number): number[] {
    return Array.from({ length: bits }, () => {
      this.pulse(2 * US, 70 * US);
      return this.t - 70 * US + 12 * US;
    });
  }
  wait(ns: number): void {
    this.t += ns;
  }
  get now(): number {
    return this.t;
  }
}
function run(m: Master, spec: Partial<ComponentSpec> = {}): { board: Board; bits(times: readonly number[]): number[]; bytes(times: readonly number[]): number[] } {
  const board = multiBoard([{ id: 'A', elf: 'blink.elf' }], [{ id: 'DQ', pins: ['m.out', 't1.dq'] }], {
    components: [{ id: 'm', type: 'generator', waveform: { kind: 'edges', initial: 1, edges: m.edges } }, { resolution: 9, ...spec, id: 't1', type: 'ds18b20' }],
  }).board;
  board.runUntilTime(m.now + 100 * US);
  const bits = (times: readonly number[]): number[] => times.map((t) => board.nets.read(board.nets.net('DQ')!, t, 9, 0) & 1);
  return { board, bits, bytes: (times) => { const b = bits(times); return Array.from({ length: b.length / 8 }, (_, k) => b.slice(8 * k, 8 * k + 8).reduce((n, v, i) => n | (v << i), 0)); } };
}
const warned = (b: Board): string[] => b.warnings().filter((w) => w.id === 'W-1WIRE-RESET').map((w) => /too short|UMW/.exec(w.message)![0]);

describe('DS18B20, command by command', () => {
  it('the CRC of the datasheet (application note 27: 02 1C B8 01 00 00 00 gives A2)', () => {
    expect(crc8([0x02, 0x1c, 0xb8, 0x01, 0, 0, 0])).toBe(0xa2);
  });

  it.each([[400, 1, ['too short']], [470, 1, ['too short']], [490, 0, ['UMW']], [990, 0, ['UMW']], [1000, 0, []]])('a reset of %i µs: presence %i, warnings %j', (us, level, warnings) => {
    const m = new Master();
    const at = m.reset(us * US);
    const r = run(m);
    expect(r.bits([at])).toEqual([level]);
    expect(warned(r.board)).toEqual(warnings);
  });

  it('the scratchpad after power-on: 85 °C, the settings, the reserved bytes and the CRC; ones behind it', () => {
    const m = new Master();
    m.reset();
    m.write(0xcc, 0xbe);
    const at = m.read(80);
    const bytes = run(m, { resolution: 12 }).bytes(at);
    expect(bytes.slice(0, 8)).toEqual([0x50, 0x05, 75, 70, 0x7f, 0xff, 0x0c, 0x10]);
    expect(bytes[8]).toBe(crc8(bytes.slice(0, 8)));
    expect(bytes[9]).toBe(0xff);
  });

  it('read ROM; match ROM talks to one device only; its own supply', () => {
    const m = new Master();
    m.reset();
    m.write(0x33);
    const rom = m.read(64);
    m.reset();
    m.write(0x55, 0x28, 0xef, 0xcd, 0xab, 0, 0, 0, crc8([0x28, 0xef, 0xcd, 0xab, 0, 0, 0]), 0xbe);
    const mine = m.read(8);
    m.reset();
    m.write(0x55, 0x28, 0xee, 0xcd, 0xab, 0, 0, 0, 0, 0xbe);
    const other = m.read(8);
    m.reset();
    m.write(0xcc, 0xb4);
    const power = m.read(1);
    const r = run(m, { serial: 0xabcdef });
    expect(r.bytes(rom)).toEqual([0x28, 0xef, 0xcd, 0xab, 0, 0, 0, crc8([0x28, 0xef, 0xcd, 0xab, 0, 0, 0])]);
    expect(r.bytes(mine)).toEqual([0x50]);
    expect(r.bytes(other)).toEqual([0xff]);
    expect(r.bits(power)).toEqual([1]);
  });

  it('a conversion says 0 until it is done, takes its time by the resolution, and is not disturbed by a reset', () => {
    const m = new Master();
    m.reset();
    m.write(0xcc, 0x44);
    const started = m.now;
    const early = m.read(1);
    m.reset(); // (presence as ever)
    m.wait(started + 88 * MS - m.now);
    m.reset();
    m.write(0xcc, 0xbe);
    const before = m.read(16);
    m.wait(started + 96 * MS - m.now);
    m.reset();
    m.write(0xcc, 0xbe);
    const after = m.read(16);
    const r = run(m, { temperature: 21.75 });
    expect(r.bits(early)).toEqual([0]);
    expect(r.bytes(before)).toEqual([0x50, 0x05]);
    expect(r.bytes(after)).toEqual([0x58, 0x01]); // 21.5: 9 bits know halves of a degree
  });

  it('write, copy and recall the settings', () => {
    const m = new Master();
    const scratch = (): number[] => {
      m.reset();
      m.write(0xcc, 0xbe);
      return m.read(40);
    };
    m.reset();
    m.write(0xcc, 0x4e, 30, 0xf6, 0xff); // TH 30, TL −10, 12 bits (the other bits of the configuration stay)
    const written = scratch();
    m.reset();
    m.write(0xcc, 0xb8);
    const recalled = scratch();
    m.reset();
    m.write(0xcc, 0x4e, 30, 0xf6, 0x20);
    m.reset();
    m.write(0xcc, 0x48);
    const busy = m.read(1);
    m.wait(11 * MS);
    const done = m.read(1);
    m.reset();
    m.write(0xcc, 0x4e, 1, 2, 0);
    m.reset();
    m.write(0xcc, 0xb8);
    const again = scratch();
    const r = run(m);
    expect(r.bytes(written).slice(2)).toEqual([30, 0xf6, 0x7f]);
    expect(r.bytes(recalled).slice(2)).toEqual([75, 70, 0x1f]);
    expect([...r.bits(busy), ...r.bits(done)]).toEqual([0, 1]);
    expect(r.bytes(again).slice(2)).toEqual([30, 0xf6, 0x3f]);
  });

  it('an alarm search finds it only when the last conversion was outside TH and TL', () => {
    const search = (th: number, tl: number): number[] => {
      const m = new Master();
      m.reset();
      m.write(0xcc, 0x4e, th, tl, 0x1f);
      m.reset();
      m.write(0xcc, 0x44);
      m.wait(95 * MS);
      m.reset();
      m.write(0xec);
      const at = m.read(2);
      return run(m, { temperature: 40 }).bits(at);
    };
    expect(search(50, 0)).toEqual([1, 1]); // nobody
    expect(search(30, 0)).toEqual([0, 1]); // the first bit of the family code 0x28 is 0
    expect(search(60, 45)).toEqual([0, 1]);
  });
});

describe('DS18B20 and the run of the board', () => {
  it('causal = lockstep with two chips on one bus; a snapshot in the middle of a transfer and a change during a conversion continue identically', () => {
    const mk = (cfg: Partial<BoardConfig>): Board => bus([{ temperature: 10, resolution: 9 }, { temperature: 20, resolution: 9 }], cfg, ['A', 'B']).board;
    const change = (b: Board): void => b.setDeviceValue('t1', 'temperature', 100 * 16);
    const go = (b: Board, until: number): Board => {
      b.runUntilTime(40 * MS);
      change(b);
      b.runUntilTime(until);
      return b;
    };
    const lock = go(mk({ scheduler: 'lockstep' }), 60 * MS);
    expect(diffBoards(lock, go(mk({}), 60 * MS))).toBeNull();
    const w = lock.nets.waveform(lock.nets.net('DQ')!, 0, 60 * MS);
    expect(w.length).toBeGreaterThan(500);
    const half = mk({});
    half.runUntilTime(w[300]!.timeNs + 7 * US);
    const rest = mk({});
    rest.loadState(structuredClone(half.saveState()));
    expect(diffBoards(lock, go(rest, 60 * MS))).toBeNull();
  }, 60_000);
});
