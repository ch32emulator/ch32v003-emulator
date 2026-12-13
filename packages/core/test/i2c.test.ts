// M13: I2C1 of the chip (master and slave) and the I2C devices (ZADANI.md §8.5): examples of ch32fun (i2c_oled, i2c_slave), own firmwares
// (i2c_sensor_read, i2c_eeprom, multi/i2c_master_slave), the causal scheduler gives the lockstep result, a snapshot in the middle of a
// transfer continues identically.
import { describe, expect, it } from 'vitest';
import type { Board, BoardConfig } from '../src/board/board';
import type { Eeprom24c02, I2cMaster, Ssd1306I2c } from '../src/components/i2cdev';
import type { MachineConfig } from '../src/machine';
import { defaultTimingTable } from '../src/timing';
import type { TimingTable } from '../src/timing';
import { diffBoards } from './helpers/compare';
import { multiBoard } from './helpers/multi';
import type { MultiBoard } from './helpers/multi';

const MS = 1_000_000;
const PULLUPS = [
  { id: 'pu_sda', type: 'pullup', ohms: 4700 },
  { id: 'pu_scl', type: 'pullup', ohms: 4700 },
];
/** One chip on the default I2C pins (SCL PC2, SDA PC1) with a device `dev`. */
function oneChip(elf: string, device: Record<string, unknown> | null, cfg: Partial<BoardConfig> = {}, timingTable?: TimingTable): MultiBoard {
  const pins = (k: 'sda' | 'scl') => [`A.${k === 'sda' ? 'PC1' : 'PC2'}`, ...(device ? [`dev.${k}`] : []), `pu_${k}.a`];
  const chip = timingTable === undefined ? {} : { cfg: { chipId: 'A', timing: { model: 'calibrated' as const, table: timingTable } } as MachineConfig };
  return multiBoard([{ id: 'A', elf, ...chip }], [{ id: 'SDA', pins: pins('sda') }, { id: 'SCL', pins: pins('scl') }, ...(cfg.nets ?? [])], {
    ...cfg,
    components: [...(device ? [{ id: 'dev', ...device } as never] : []), ...PULLUPS],
  });
}

/** Lengths of the low pulses of a net between t0 and t1. */
function lowPulses(b: Board, net: string, t0: number, t1: number): number[] {
  const w = b.nets.waveform(b.nets.net(net)!, t0, t1);
  const out: number[] = [];
  for (let k = 0; k + 1 < w.length; k++) if ((w[k]!.code & 1) === 0 && (w[k + 1]!.code & 1) === 1 && k > 0) out.push(w[k + 1]!.timeNs - w[k]!.timeNs);
  return out;
}

function warnings(b: Board): string[] {
  return b.warnings().map((w) => `${w.id}: ${w.message}`);
}

describe('examples/i2c_oled: SSD1306 on I2C', () => {
  it('the display is initialized and the first test pattern (RAM[i] = i) is in its memory and on the 128 × 32 panel; no warnings', () => {
    const b = oneChip('i2c_oled.elf', { type: 'ssd1306-i2c', height: 32 });
    b.board.runUntilTime(300 * MS);
    expect(b.text('A')).toContain('initializing i2c oled...done.');
    expect(b.text('A')).toContain('buffer fill with binary');
    const oled = b.board.component('dev') as Ssd1306I2c;
    expect(oled.core.on).toBe(true);
    // 128 × 32: the refresh writes pages 0..3 (512 bytes) in horizontal addressing mode
    for (let i = 0; i < 512; i++) expect(oled.core.ram[i]).toBe(i & 0xff);
    const view = oled.view();
    expect(view.props['width']).toBe(128);
    expect(view.props['height']).toBe(32);
    expect(String(view.props['pixels']).length).toBe((128 * 32) / 4);
    // the library sets A1 / C8 (upright on the module): panel row y, column x is bit y % 8 of RAM byte (y / 8) · 128 + x
    const px = oled.core.pixels();
    for (let y = 0; y < 32; y++) for (let x = 0; x < 128; x++) expect(px[y * 128 + x]).toBe((((y >> 3) * 128 + x) & 0xff) >> (y & 7) & 1);
    expect(warnings(b.board)).toEqual([]);
  }, 120_000);

  it('causal = lockstep (the SSD1306 is a cluster that depends on the chip)', () => {
    const l = oneChip('i2c_oled.elf', { type: 'ssd1306-i2c' }, { scheduler: 'lockstep' });
    const c = oneChip('i2c_oled.elf', { type: 'ssd1306-i2c' }, { scheduler: 'causal', batchNs: 173_000 });
    l.board.runUntilTime(230 * MS);
    c.board.runUntilTime(230 * MS);
    expect(diffBoards(l.board, c.board)).toBeNull();
  }, 180_000);

  it('a snapshot in the middle of an I2C transfer continues identically', () => {
    const ref = oneChip('i2c_oled.elf', { type: 'ssd1306-i2c' });
    ref.board.runUntilTime(260 * MS);
    // a moment where SCL toggles (a byte is on the bus)
    const edges = ref.board.nets.waveform(ref.board.nets.net('SCL')!, 205 * MS, 260 * MS);
    expect(edges.length).toBeGreaterThan(100);
    const cut = edges[51]!.timeNs + 123;
    const a = oneChip('i2c_oled.elf', { type: 'ssd1306-i2c' });
    a.board.runUntilTime(cut);
    const snap = structuredClone(a.board.saveState());
    const b = oneChip('i2c_oled.elf', { type: 'ssd1306-i2c' });
    b.board.loadState(snap);
    b.board.runUntilTime(260 * MS);
    expect(diffBoards(ref.board, b.board)).toBeNull();
    expect(Array.from((b.board.component('dev') as Ssd1306I2c).core.ram)).toEqual(Array.from((ref.board.component('dev') as Ssd1306I2c).core.ram));
  }, 180_000);
});

describe('examples/i2c_slave: the chip is the slave', () => {
  const script = [
    { address: 9, write: [0, 1] }, // register 0 = 1: the LED on PA2 lights
    { address: 9, write: [0], read: 3 },
    { address: 9, write: [1, 0x5a, 0xa5] },
    { address: 9, write: [0], read: 3 },
    { address: 0x22, write: [0] }, // nobody: NACK
    { address: 9, write: [0, 0] }, // the LED goes off
  ];
  const mk = (scheduler: 'causal' | 'lockstep'): MultiBoard =>
    oneChip('i2c_slave.elf', { type: 'i2c-master', clockHz: 100_000, startNs: 2 * MS, script }, { scheduler, nets: [{ id: 'LED', pins: ['A.PA2'] }] });

  it('a scripted master writes and reads the registers; NACK on an address nobody has; causal = lockstep', () => {
    const c = mk('causal');
    const l = mk('lockstep');
    c.board.runUntilTime(8 * MS);
    l.board.runUntilTime(8 * MS);
    const m = c.board.component('dev') as I2cMaster;
    expect(m.results.map((r) => [r.address, r.acked, r.read])).toEqual([
      [9, true, []],
      [9, true, [1, 0, 0]],
      [9, true, []],
      [9, true, [1, 0x5a, 0xa5]],
      [0x22, false, []],
      [9, true, []],
    ]);
    const led = c.board.nets.waveform(c.board.nets.net('LED')!, 1 * MS, 8 * MS).map((x) => x.code & 1);
    expect(led).toEqual([0, 1, 0]);
    expect(diffBoards(l.board, c.board)).toBeNull();
    expect(warnings(c.board)).toEqual([]);
  }, 120_000);
});

describe('firmware/i2c_sensor_read: a generic I2C device', () => {
  const device = { type: 'i2c-device', address: 0x40, registers: { '0': 0xa5 }, values: [{ name: 'temp', reg: 0x10, bytes: 2, value: 1234 }] };

  it('reads the registers; a value changed from the UI is read from the next batch boundary on', () => {
    const b = oneChip('i2c_sensor_read.elf', device);
    b.board.runUntilTime(7 * MS);
    expect(b.text('A')).toMatch(/^id=a5 value=1234 n=1 err=0\n/);
    b.board.setDeviceValue('dev', 'temp', 4321);
    expect(b.board.journal.at(-1)).toMatchObject({ kind: 'deviceValue', componentId: 'dev', name: 'temp', value: 4321, timeNs: 7 * MS });
    b.board.runUntilTime(12 * MS);
    expect(b.text('A')).toContain('value=4321');
    expect(b.word('A', 'g_value')).toBe(4321);
    expect(warnings(b.board)).toEqual([]);
  }, 60_000);

  it('clock stretching of the device: SCL stays low for the stretch after every byte, the data is still right; causal = lockstep', () => {
    const stretched = { ...device, stretchNs: 7_000 };
    const c = oneChip('i2c_sensor_read.elf', stretched);
    const l = oneChip('i2c_sensor_read.elf', stretched, { scheduler: 'lockstep' });
    c.board.runUntilTime(5 * MS);
    l.board.runUntilTime(5 * MS);
    expect(c.word('A', 'g_value')).toBe(1234);
    const lows = lowPulses(c.board, 'SCL', 0, 5 * MS);
    expect(Math.max(...lows)).toBeGreaterThan(7_000);
    expect(diffBoards(l.board, c.board)).toBeNull();
  }, 60_000);

  // Q-028: the sync check of an I2C1 event that comes right after another event of the chip saw the cycle of that earlier event as the
  // progress of the chip: the device, whose input is the chip, could not reach the time of the event, and the board stopped with "… waits
  // for another one (bug)" (causal) or "needs net … although it has the smallest key (bug)" (lockstep). Which timing hits it depends on
  // where the events fall; each of these tables hit it before the fix.
  it.each([
    ['data.apb.load', 3],
    ['data.apb.load', 6],
    ['data.apb.store', 1],
    ['irq.entry.base', 4],
  ] as const)('clock stretching with %s = %i: neither scheduler stops, causal = lockstep (Q-028)', (id, value) => {
    const base = defaultTimingTable('ch32v003');
    const table: TimingTable = { ...base, params: base.params.map((p) => (p.id === id ? { ...p, value } : p)) };
    const stretched = { ...device, stretchNs: 7_000 };
    const c = oneChip('i2c_sensor_read.elf', stretched, {}, table);
    const l = oneChip('i2c_sensor_read.elf', stretched, { scheduler: 'lockstep' }, table);
    c.board.runUntilTime(5 * MS);
    l.board.runUntilTime(5 * MS);
    expect(c.word('A', 'g_value')).toBe(1234);
    expect(diffBoards(l.board, c.board)).toBeNull();
  }, 60_000);

  it('no device on the bus: the address is not acknowledged (AF), the firmware reports the error', () => {
    const b = oneChip('i2c_sensor_read.elf', null);
    b.board.runUntilTime(4 * MS);
    expect(b.text('A')).toContain('err=-2');
  }, 60_000);
});

describe('firmware/i2c_eeprom: EEPROM 24C02', () => {
  it('a page write, ACK polling during the write cycle (5 ms), the page reads back', () => {
    const b = oneChip('i2c_eeprom.elf', { type: 'eeprom-24c02' });
    b.board.runUntilTime(12 * MS);
    expect(b.word('A', 'g_done')).toBe(1);
    expect(b.text('A')).toMatch(/err=0 data=ffffffffffffffff1122334455667788/);
    const polls = b.word('A', 'g_polls');
    // one poll is START + address + STOP at 400 kHz (≈ 30 µs with the firmware): 5 ms take well over a hundred of them
    expect(polls).toBeGreaterThan(100);
    expect(polls).toBeLessThan(300);
    const ee = b.board.component('dev') as Eeprom24c02;
    expect(ee.byte(8)).toBe(0x11);
    expect(ee.byte(15)).toBe(0x88);
    expect(ee.writes).toBe(1);
  }, 60_000);

  it('a shorter write cycle needs fewer polls', () => {
    const b = oneChip('i2c_eeprom.elf', { type: 'eeprom-24c02', writeCycleNs: 1_000_000 });
    b.board.runUntilTime(8 * MS);
    expect(b.word('A', 'g_done')).toBe(1);
    expect(b.word('A', 'g_polls')).toBeLessThan(60);
  }, 60_000);
});

describe('firmware/multi/i2c_master_slave: two chips', () => {
  const NETS: BoardConfig['nets'] = [
    { id: 'SDA', pins: ['A.PC1', 'B.PC1', 'pu_sda.a'] },
    { id: 'SCL', pins: ['A.PC2', 'B.PC2', 'pu_scl.a'] },
  ];
  const mk = (cfg: Partial<BoardConfig>): MultiBoard => multiBoard([{ id: 'A', elf: 'i2c_master_slave_a.elf' }, { id: 'B', elf: 'i2c_master_slave_b.elf' }], NETS, { ...cfg, components: PULLUPS as never });

  it('the master finds the slave 0x10 and reads back what it wrote', () => {
    const b = mk({});
    b.board.runUntilTime(12 * MS);
    expect(b.text('A')).toBe('slave 10: 00 5a a0 ok\nfound 1 ok 1\n');
  }, 60_000);

  it('examples/i2c_slave with a second chip as the counterpart: found at 0x09, its registers read back, its LED (register 0 bit 0) lights', () => {
    const b = multiBoard([{ id: 'A', elf: 'i2c_master_slave_a.elf' }, { id: 'B', elf: 'i2c_slave.elf' }], [...NETS!, { id: 'LED', pins: ['B.PA2'] }], { components: PULLUPS as never });
    b.board.runUntilTime(12 * MS);
    expect(b.text('A')).toBe('slave 09: 09 5a a9 ok\nfound 1 ok 1\n');
    expect(b.board.nets.levelBefore(b.board.nets.net('LED')!, 12 * MS)).toBe(1);
  }, 60_000);

  it.each([
    ['dev profile', {}],
    ['standalone profile with variations, seed 3', { profile: 'standalone', seed: 3 }],
    ['another length of the batch', { batchNs: 173_000 }],
  ] as const)('causal = lockstep: %s', (_n, cfg) => {
    const l = mk({ scheduler: 'lockstep', ...cfg });
    const c = mk({ scheduler: 'causal', ...cfg });
    l.board.runUntilTime(12 * MS);
    c.board.runUntilTime(12 * MS);
    expect(diffBoards(l.board, c.board)).toBeNull();
    expect(c.word('A', 'g_ok')).toBe(1);
  }, 120_000);
});
