// The examples made from Arduino sketches (F16, M43): every sketch has a board and a section of its own in the list, and does what its text promises. The boards run
// through the same host as in the window, both ways of the serial line included.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseBoardJson } from '@ch32v003/core';
import { ARDUINO_EXAMPLES } from '../src/lessons/arduinoExamples';
import { createHarness, repoRoot } from './lessonHarness';
import type { Harness } from './lessonHarness';

const at = (...p: string[]): string => path.join(repoRoot, ...p);

describe('the list of the sketches', () => {
  it('every sketch has an entry, a program and a board that runs it', () => {
    const sketches = readdirSync(at('firmware/arduino'), { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort();
    expect(ARDUINO_EXAMPLES.map((a) => a.sketch).sort()).toEqual(sketches);
    for (const a of ARDUINO_EXAMPLES) {
      expect(existsSync(at('firmware/arduino', a.sketch, `${a.sketch}.ino`)), a.sketch).toBe(true);
      const board = parseBoardJson(JSON.parse(readFileSync(at('docs/boards', `${a.board}.json`), 'utf8')));
      expect(board.chips.map((c) => c.firmware), a.board).toEqual([`../../firmware/prebuilt/arduino_${a.sketch}.elf`]);
    }
  });

  it('is a section of its own: none of them is among the other boards, and all boards named arduino- are in it', () => {
    const { guide } = createHarness();
    expect(guide.arduinoExamples.map((a) => a.board)).toEqual(ARDUINO_EXAMPLES.map((a) => a.board));
    expect(guide.boardExamples.filter((e) => e.id.startsWith('arduino'))).toEqual([]);
    expect(guide.shownExamples.filter((e) => e.id.startsWith('arduino')).length).toBe(ARDUINO_EXAMPLES.length);
  });
});

interface Running extends Harness {
  serial(): string;
  until(what: string, ok: () => boolean): Promise<void>;
  part(id: string): { props: Readonly<Record<string, unknown>>; duty: number };
}
async function start(sketch: string): Promise<Running> {
  const h = createHarness();
  await h.guide.openExample(h.guide.arduinoExamples.find((x) => x.sketch === sketch)!.example);
  expect(h.guide.message).toBeNull();
  h.emu.setSpeed('max');
  h.emu.run();
  const serial = (): string => (h.chips.flushConsole(), h.chips.serial['monitor1'] ?? '');
  const until = async (what: string, ok: () => boolean): Promise<void> => {
    for (let k = 0; k < 500 && !ok(); k++) await h.run(35);
    expect(ok(), `${what}\n${serial()}`).toBe(true);
  };
  const part = (id: string) => h.chips.components.find((c) => c.id === id)!;
  return Object.assign(h, { serial, until, part });
}

describe('the sketches do what they say', { timeout: 90_000 }, () => {
  it('blink: on for half a second, off for half a second', async () => {
    const t = await start('blink');
    await t.until('two seconds', () => t.emu.board!.timeNs > 2.2e9);
    const { nets } = await t.emu.readWaveforms(['PC4'], 0, 2.2e9);
    const edges = nets[0]!.edges.map(([time, level]) => [Math.round(time / 1e6), level]);
    expect(edges.map((e) => e[1])).toEqual([1, 0, 1, 0, 1]);
    for (let k = 1; k < edges.length; k++) expect(edges[k]![0]! - edges[k - 1]![0]!).toBe(500);
  });

  it('serial_echo: greets, counts and sends back what the user types', async () => {
    const t = await start('serial_echo');
    await t.until('hello', () => t.serial().includes('Hello from Arduino. Type something.\r\n'));
    t.emu.serialInput('monitor1', 'ping pong 123\n');
    await t.until('echo', () => t.serial().includes('ping pong 123\n'));
    await t.until('seconds', () => t.serial().includes('running for 2 s\r\n'));
  });

  it('button_interrupt: every press counts and switches the LED', async () => {
    const t = await start('button_interrupt');
    await t.until('ready', () => t.serial().includes('Press the button.'));
    for (const n of [1, 2, 3]) {
      t.emu.setButton('sw1', true);
      await t.until(`press ${n}`, () => t.serial().includes(`presses: ${n}\r\n`));
      t.emu.setButton('sw1', false);
      await t.run(70);
    }
    await t.until('LED', () => t.part('led1').duty > 0.95);
    expect(t.serial()).not.toContain('presses: 4');
  });

  it('potentiometer: the slider changes the number and the brightness', async () => {
    const t = await start('potentiometer');
    await t.until('middle', () => /knob 51\d\r\n/.test(t.serial()));
    await t.until('half', () => Math.abs(t.part('led1').duty - 0.5) < 0.05);
    t.emu.setAnalog('knob1', 0.66);
    await t.until('lower', () => /knob 20\d\r\n/.test(t.serial()));
    await t.until('darker', () => Math.abs(t.part('led1').duty - 0.2) < 0.05);
  });

  it('melody: the buzzer plays the notes', async () => {
    const t = await start('melody');
    const near = (hz: number) => (): boolean => Math.abs(Number(t.part('buzzer1')?.props['hz'] ?? 0) - hz) < hz * 0.02;
    for (const hz of [523, 659, 784]) await t.until(`${hz} Hz`, near(hz));
  });

  it('wire_scan: finds the memory, stores a byte and reads it back', async () => {
    const t = await start('wire_scan');
    await t.until('done', () => t.serial().endsWith('found 0x50\r\n1 found\r\nthe memory says 42\r\n'));
  });

  it('spi_register: reads the registers, a changed value too', async () => {
    const t = await start('spi_register');
    await t.until('id', () => t.serial().includes('id 0xA5\r\ntemperature 23\r\n'));
    t.emu.setDeviceValue('dev1', 'temp', 31);
    await t.until('new value', () => t.serial().includes('temperature 31\r\n'));
  });

  it('servo_sweep: a pulse every 20 ms, 0.54, 1.5 and 2.4 ms long', async () => {
    const t = await start('servo_sweep');
    await t.until('one round', () => t.emu.board!.timeNs > 1.5e9);
    const { nets } = await t.emu.readWaveforms(['SERVO'], 0, 1.5e9);
    const { edges } = nets[0]!;
    const pulses = edges.flatMap(([time, level], k) => (level === 1 && k + 1 < edges.length ? [{ at: time / 1e6, us: Math.round((edges[k + 1]![0] - time) / 1000) }] : []));
    const lengthAt = (ms: number): number => pulses.filter((p) => p.at < ms).at(-1)!.us;
    for (const [ms, us] of [[450, 544], [950, 1472], [1450, 2400]] as const) expect(Math.abs(lengthAt(ms) - us), `${ms} ms: ${lengthAt(ms)} us`).toBeLessThan(15);
    const gaps = pulses.slice(2).map((p, k) => p.at - pulses[k + 1]!.at);
    expect(Math.max(...gaps.map((g) => Math.abs(g - 20)))).toBeLessThan(0.1);
  });

  it('software_serial: both ways at 9600 Bd on PC3 and PC4', async () => {
    const t = await start('software_serial');
    await t.until('hello', () => t.serial() === 'Hello from software.\r\n');
    t.emu.serialInput('monitor1', 'ab');
    await t.until('echo', () => t.serial().includes('\r\na'));
  });

  it('eeprom_counter: the number survives a reset of the chip', async () => {
    const t = await start('eeprom_counter');
    await t.until('first', () => t.serial().includes('start number 1\r\n'));
    t.emu.resetChip('chip0');
    await t.run(35);
    t.emu.run();
    await t.until('second', () => t.serial().includes('start number 2\r\n'));
  });
});
