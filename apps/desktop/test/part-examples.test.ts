// The examples of the parts (src/lessons/partExamples.ts): every component of the catalog has one, a section on the page "Parts of a board", and does
// what its text promises. The boards run through the same host as in the window.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { COMPONENT_CATALOG, parseBoardJson } from '@ch32v003/core';
import { PART_EXAMPLES } from '../src/lessons/partExamples';
import { sanitizeDocsPage } from '../src/main/docsPath';
import { partHelp } from '../src/renderer/src/lib/help';
import { loadBoardData } from '../src/utility/boardData';
import { createHarness, repoRoot } from './lessonHarness';
import type { Harness } from './lessonHarness';

const page = readFileSync(path.join(repoRoot, 'apps/docs/reference/parts.md'), 'utf8');

describe('every part has an example', () => {
  it('in the order of the catalog, with a board that has the part', () => {
    expect(PART_EXAMPLES.map((p) => p.type)).toEqual(COMPONENT_CATALOG.map((d) => d.type));
    for (const p of PART_EXAMPLES) {
      const board = parseBoardJson(readFileSync(path.join(repoRoot, 'docs/boards', `${p.board}.json`), 'utf8'));
      expect(board.components.map((c) => c.type), p.board).toContain(p.type);
    }
  });

  it('and a section of the page, where the button of the editor leads', () => {
    for (const d of COMPONENT_CATALOG) {
      expect(page, d.type).toMatch(new RegExp(`^### .*\\{#${d.type}\\}$`, 'm'));
      expect(page, d.type).toContain(`<PartGuide type="${d.type}" />`);
      expect(sanitizeDocsPage(partHelp(d.type))).toBe(`/reference/parts#${d.type}`);
    }
    expect(page).toMatch(/^## .*\{#chip\}$/m);
  });
});

describe('the list of the parts', () => {
  it('has every part; the touch pad only with the setting "Show unmeasured chips", its chip has not been measured', () => {
    const h = createHarness();
    const types = COMPONENT_CATALOG.map((d) => d.type);
    expect(h.guide.partExamples.map((p) => p.type)).toEqual(types.filter((t) => t !== 'touch-pad'));
    h.settings.setShowUnmeasured(true);
    expect(h.guide.partExamples.map((p) => p.type)).toEqual(types);
    // every other board is in the list of the Arduino sketches or in the last one
    expect(new Set([...h.guide.partExamples.map((p) => p.example.id), ...h.guide.arduinoExamples.map((a) => a.example.id), ...h.guide.boardExamples.map((e) => e.id)])).toEqual(new Set(h.guide.shownExamples.map((e) => e.id)));
  });
});

/** The example of a part, open and running. */
async function start(type: string): Promise<Harness & { console(): string; part(id: string): { props: Readonly<Record<string, unknown>>; duty: number }; until(what: string, ok: () => boolean): Promise<void> }> {
  const h = createHarness();
  h.settings.setShowUnmeasured(true);
  const p = h.guide.partExamples.find((x) => x.type === type)!;
  await h.guide.openExample(p.example);
  expect(h.guide.message).toBeNull();
  h.emu.setSpeed('max');
  h.emu.run();
  for (let k = 0; k < 20 && h.chips.components.length === 0; k++) await h.run(20); // the first publication
  const console = (): string => (h.chips.flushConsole(), h.chips.views[0]!.console);
  const part = (id: string) => h.chips.components.find((c) => c.id === id)!;
  const until = async (what: string, ok: () => boolean): Promise<void> => {
    for (let k = 0; k < 600 && !ok(); k++) await h.run(35);
    expect(ok(), `${type}: ${what} (the board is at ${h.emu.board!.timeNs / 1e6} ms)\n${console().slice(-300)}`).toBe(true);
  };
  return Object.assign(h, { console, part, until });
}
const lit = (d: number): boolean => d > 0.95;
const dark = (d: number): boolean => d < 0.05;

describe('the examples do what they say', { timeout: 60_000 }, () => {
  // the ground, the supply, the resistor and the button share a board
  it('button: every press swaps the LEDs', async () => {
    const t = await start('button');
    await t.until('ready', () => t.console().includes('Press the button'));
    await t.until('red first', () => dark(t.part('green').duty) && lit(t.part('red').duty));
    for (const [on, off] of [['green', 'red'], ['red', 'green']] as const) {
      t.emu.setButton('sw1', true);
      await t.until(`${on} on`, () => lit(t.part(on).duty) && dark(t.part(off).duty));
      t.emu.setButton('sw1', false);
      await t.run(35);
    }
    expect(new Set(['gnd', 'vdd', 'resistor', 'button'].map((x) => PART_EXAMPLES.find((p) => p.type === x)!.board)).size).toBe(1);
  });

  for (const [type, idle, pressed] of [['pullup', 1, 0], ['pulldown', 0, 1]] as const) {
    it(`${type}: PD3=${idle}, while the button is pressed PD3=${pressed}`, async () => {
      const t = await start(type);
      await t.until('idle', () => t.console() === `PD3=${idle}\n`);
      t.emu.setButton('sw1', true);
      await t.until('pressed', () => t.console().endsWith(`PD3=${pressed}\n`));
      t.emu.setButton('sw1', false);
      await t.until('released', () => t.console().endsWith(`PD3=${pressed}\nPD3=${idle}\n`));
    });
  }

  it('serial-monitor: the program answers, and on and off switch the LED', async () => {
    const t = await start('serial-monitor');
    const text = (): string => (t.chips.flushConsole(), t.chips.serial['monitor1'] ?? '');
    await t.until('ready', () => text() === 'Type on or off.\n');
    t.emu.serialInput('monitor1', 'on\n');
    await t.until('on', () => text().endsWith('on\nThe LED is on.\n') && lit(t.part('led1').duty));
    t.emu.serialInput('monitor1', 'off\n');
    await t.until('off', () => text().endsWith('off\nThe LED is off.\n') && dark(t.part('led1').duty));
  });

  it('analog: the slider changes the result of the ADC', async () => {
    const t = await start('analog');
    const last = (): number => Number(/adc: (\d+)\s*$/.exec(t.console())?.[1] ?? NaN);
    await t.until('1 V', () => Math.abs(last() - 310) < 5);
    t.emu.setAnalog('pot', 3.3);
    await t.until('3.3 V', () => last() === 1023);
    t.emu.setAnalog('pot', 0);
    await t.until('0 V', () => last() === 0);
  });

  it('touch pad: the LED is on and the number lower while it is touched', async () => {
    const t = await start('touch-pad');
    await t.until('idle', () => /not touched: \d+/.test(t.console()));
    t.emu.setTouch('pad1', true);
    await t.until('touched', () => lit(t.part('led1').duty));
    t.emu.setTouch('pad1', false);
    await t.until('released', () => dark(t.part('led1').duty) && t.console().includes('released'));
    const [idle, touched] = [/not touched: (\d+)/, /\ntouched: (\d+)/].map((r) => Number(r.exec(t.console())![1]));
    expect(touched!).toBeLessThan(idle! * 0.8);
  });

  it('LED: both blink', async () => {
    const t = await start('led');
    for (const state of [lit, dark]) await t.until('blink', () => state(t.part('led_pd6').duty) && state(t.part('led_pc0').duty));
  });

  for (const type of ['ssd1306-i2c', 'ssd1306-spi']) {
    it(`${type}: the display goes through pictures`, async () => {
      const t = await start(type);
      const seen = new Set<string>();
      await t.until('two pictures', () => {
        const { on, pixels } = t.part('oled').props;
        if (on === true) seen.add(String(pixels));
        return seen.size >= 2;
      });
    });
  }

  it('seven-segment digit: it counts', async () => {
    const t = await start('seven-segment');
    for (const segments of ['ffffffffffff0000', '00ffff00000000ff', 'ffff00ffff00ff00']) await t.until(segments, () => t.part('digit1').props['lit'] === segments);
  });

  it('seven-segment display: four digits at once, 123.4 at first', async () => {
    const t = await start('seven-segment-4');
    const on = (): string[] => String(t.part('digits1').props['lit']).match(/.{16}/g)!.map((d) => d.match(/../g)!.map((x) => (parseInt(x, 16) > 0x28 ? 1 : 0)).join(''));
    await t.until('123.4', () => on().join(' ') === '01100000 11011010 11110011 01100110');
    await t.until('123.5', () => on().join(' ') === '01100000 11011010 11110011 10110110');
  });

  it('buzzer: the tones of the scale and the pause', async () => {
    const t = await start('buzzer');
    const hz = (): number => Number(t.part('buzzer1').props['hz']);
    for (const f of [523, 587, 659]) await t.until(`${f} Hz`, () => Math.abs(hz() - f) < f / 100);
    await t.until('the pause', () => hz() === 0);
  });

  it('encoder: every detent is four counts', async () => {
    const t = await start('encoder');
    const position = (): number => Number(/relative=(-?\d+) absolute=\d+ delta=-?\d+\n$/.exec(t.console())?.[1] ?? NaN);
    await t.until('ready', () => t.emu.board!.timeNs > 110e6);
    t.emu.setDeviceValue('knob1', 'cw', 1);
    await t.until('one to the right', () => position() === 4);
    t.emu.setDeviceValue('knob1', 'ccw', 3);
    await t.until('three to the left', () => position() === -8);
  });

  it('thermometer: both temperatures are printed, a new one with the next reading', async () => {
    const t = await start('ds18b20');
    await t.until('both', () => /2 on the bus\n(?=[^]*: 21\.5000 C\n)(?=[^]*: -5\.0000 C\n)/.test(t.console()));
    t.emu.setDeviceValue('temp1', 'temperature', (30 + 55) * 16);
    await t.until('the new one', () => t.console().includes(': 30.0000 C'));
  });

  it('WS2812: the rainbow walks and the white dot jumps from LED to LED', async () => {
    const t = await start('ws2812');
    const leds = (): string[] => String(t.part('strip1').props['pixels']).match(/.{6}/g) ?? [];
    const seen: number[] = [];
    await t.until('the dot was on three LEDs', () => {
      const at = leds().indexOf('404040');
      if (at >= 0 && at !== seen[seen.length - 1]) seen.push(at);
      return seen.length >= 3;
    });
    expect(seen.slice(0, 3)).toEqual([0, 1, 2]);
    expect(new Set(leds()).size).toBe(8); // seven colours of the rainbow and the dot
    expect(t.console()).toContain('white dot on LED 1');
    expect(t.chips.warnings ?? []).toEqual([]);
  });

  it('generator: 2.5 presses a second are counted and switch the LED', async () => {
    const t = await start('generator');
    for (const state of [lit, dark]) await t.until('blink', () => state(t.part('led1').duty));
    const presses = t.console().match(/button pressed/g)!.length;
    expect(Math.abs(presses - (t.emu.board!.timeNs / 1e9) * 2.5)).toBeLessThanOrEqual(1.5);
  });

  it('I2C master: the LED goes on and off, the transfers are acknowledged', async () => {
    const t = await start('i2c-master');
    await t.until('the register is read', () => t.part('master').props['last'] === 'ACK 01 00 00');
    for (const state of [lit, dark]) await t.until('blink', () => state(t.part('led').duty));
  });

  it('SPI master: the answer of the chip', async () => {
    const t = await start('spi-master');
    await t.until('the answer', () => t.part('master').props['last'] === '01 41 be ef');
    expect(t.console()).toContain('RX/MOSI(4): 01 41 29 2A');
  });

  it('gate: the LEDs take turns', async () => {
    const t = await start('gate');
    for (const [a, b] of [[lit, dark], [dark, lit]] as const) await t.until('turn', () => a(t.part('direct').duty) && b(t.part('inverted').duty));
  });

  for (const [type, text] of [['i2c-device', 'value='], ['spi-device', 'temp=']] as const) {
    it(`${type}: the value typed in the Board panel is printed`, async () => {
      const t = await start(type);
      await t.until('the first value', () => t.console().includes(`${text}1234`));
      t.emu.setDeviceValue('sensor', 'temp', 777);
      await t.until('the new value', () => t.console().includes(`${text}777`));
    });
  }

  it('EEPROM: the bytes written are read back', async () => {
    const t = await start('eeprom-24c02');
    await t.until('the content', () => t.console().includes('err=0 data=ffffffffffffffff1122334455667788'));
  });
});

describe('the JSON of the page', () => {
  /** The blocks of the section of a part. */
  const blocks = (type: string): unknown[] => [...page.slice(page.indexOf(`{#${type}}`), page.indexOf(`<PartGuide type="${type}" />`)).matchAll(/```json\n([\s\S]*?)```/g)].map((m) => JSON.parse(m[1]!) as unknown);
  const cases: ReadonlyArray<readonly [string, readonly string[]]> = [['analog', ['steps']], ['generator', ['waveform', 'waveform']], ['i2c-master', ['script']], ['spi-master', ['script']], ['i2c-device', ['registers', 'values']]];
  it('is what the settings take', () => {
    expect(cases.reduce((n, [, params]) => n + params.length, 0)).toBe(page.match(/```json/g)!.length);
    for (const [type, params] of cases) {
      const found = blocks(type);
      expect(found.length, type).toBe(params.length);
      found.forEach((value, k) => {
        const required = type.endsWith('-master') ? { script: value } : {};
        const board = JSON.stringify({ formatVersion: 3, chips: [{ id: 'chip0' }], components: [{ id: 'x', type, ...required, [params[k]!]: value }], nets: [] });
        expect(() => loadBoardData(board, []), `${type} ${params[k]}`).not.toThrow();
      });
    }
  });
});
