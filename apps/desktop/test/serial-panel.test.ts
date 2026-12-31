// M42: the serial monitor in the window (faze/F16-arduino.md, R4): it is added by one click, offered when a program sends something nobody reads, and its text
// goes its own way in the store. The boards run through the same host as in the window.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseBoardJson } from '@ch32v003/core';
import type { BoardSpec } from '@ch32v003/core';
import { withSerialMonitor } from '../src/utility/serialMonitor';
import { createHarness, repoRoot } from './lessonHarness';
import type { Harness } from './lessonHarness';

const spec = (more: Record<string, unknown> = {}): BoardSpec => parseBoardJson({ formatVersion: 3, chips: [{ id: 'chip0', part: 'CH32V003F4P6' }], components: [], nets: [], ...more });
const bytes = (elf: string): ArrayBuffer => new Uint8Array(readFileSync(path.join(repoRoot, 'firmware/prebuilt', elf))).buffer;

describe('a monitor on the serial line of a chip', () => {
  it('RX of the monitor on PD5, TX on PD6; the names are free ones', () => {
    const s = withSerialMonitor(spec(), 'chip0');
    expect(s.components).toEqual([{ id: 'monitor1', type: 'serial-monitor' }]);
    expect(s.nets).toEqual([{ id: 'PD5', pins: ['chip0.PD5', 'monitor1.rx'] }, { id: 'PD6', pins: ['chip0.PD6', 'monitor1.tx'] }]);
    expect(withSerialMonitor(s, 'chip0').components.map((c) => c.id)).toEqual(['monitor1', 'monitor2']);
    parseBoardJson(s);
  });

  it('PD6 is in use, by a part or by the program: the monitor only listens', () => {
    const led = spec({ components: [{ id: 'led', type: 'led' }], nets: [{ id: 'PD6', pins: ['chip0.PD6', 'led.a'] }] });
    expect(withSerialMonitor(led, 'chip0').nets).toEqual([{ id: 'PD6', pins: ['chip0.PD6', 'led.a'] }, { id: 'PD5', pins: ['chip0.PD5', 'monitor1.rx'] }]);
    expect(withSerialMonitor(spec(), 'chip0', { driven: ['PD6', 'PC1'] }).nets.map((n) => n.id)).toEqual(['PD5']);
  });

  it('it joins the net PD5 is on already, and takes the pins of another mapping', () => {
    const two = spec({ chips: [{ id: 'A' }, { id: 'B' }], nets: [{ id: 'AB', pins: ['A.PD5', 'B.PD6'] }] });
    const s = withSerialMonitor(two, 'A');
    expect(s.nets).toEqual([{ id: 'AB', pins: ['A.PD5', 'B.PD6', 'monitor1.rx'] }, { id: 'A_PD6', pins: ['A.PD6', 'monitor1.tx'] }]);
    expect(withSerialMonitor(spec(), 'chip0', { tx: 'PD0', rx: 'PD1' }).nets.map((n) => n.id)).toEqual(['PD0', 'PD1']);
  });

  it('SOP8, where PD5 and PD6 may share a lead or be missing', () => {
    const s = withSerialMonitor(spec({ chips: [{ id: 'chip0', part: 'CH32V003J4M6' }] }), 'chip0');
    parseBoardJson(s);
    expect(s.nets.some((n) => n.pins.includes('monitor1.rx'))).toBe(true);
    expect(() => withSerialMonitor(spec(), 'nobody')).toThrow(/no chip "nobody"/);
  });
});

async function open(elf: string): Promise<Harness> {
  const h = createHarness();
  h.emu.loadElf('chip0', bytes(elf), elf);
  h.emu.setSpeed('max');
  h.emu.run();
  for (let k = 0; k < 20; k++) await h.run(20);
  return h;
}
const until = async (h: Harness, ok: () => boolean): Promise<void> => {
  for (let k = 0; k < 400 && !ok(); k++) {
    await h.run(20);
    h.chips.flushConsole();
  }
  expect(ok()).toBe(true);
};

describe('the monitor in the window', { timeout: 60_000 }, () => {
  it('a program that sends to nobody is noticed; one click adds the monitor, the board runs on with the same program, and the answer of the user arrives', async () => {
    const h = await open('serial_echo.elf');
    const state = (): { unreadSerial?: unknown } => h.chips.views[0]!.state!;
    expect(state().unreadSerial).toEqual({ tx: 'PD5', rx: 'PD6' });
    expect(h.chips.monitorsOf('chip0')).toEqual([]);

    h.emu.addSerialMonitor('chip0', { tx: 'PD5', rx: 'PD6' });
    await until(h, () => (h.chips.serial['monitor1'] ?? '').includes('Type on or off.\n'));
    expect(h.chips.views.map((v) => v.chipId)).toEqual(['chip0']); // (the monitor is no chip)
    expect(h.chips.views[0]!.info?.firmware).toBe('serial_echo.elf');
    expect(h.chips.views[0]!.console).toBe('');
    expect(state().unreadSerial).toBeUndefined();
    expect(h.chips.monitorsOf('chip0').map((m) => [m.id, m.props['canSend']])).toEqual([['monitor1', true]]);

    h.emu.serialInput('monitor1', 'on\n');
    await until(h, () => h.chips.serial['monitor1']!.endsWith('The LED is on.\n'));
    expect(h.chips.timedSerial('monitor1', 1000)).toMatch(/^ +\d+\.\d{3} ms {2}Type on or off\.\n +\d+\.\d{3} ms {2}on\n +\d+\.\d{3} ms {2}The LED is on\.\n$/);
    h.chips.clearConsole('monitor1');
    expect(h.chips.serial['monitor1']).toBe('');
  });

  it('a program that prints only through the debug line is offered nothing; its LED on PD6 goes on blinking with a monitor, without a short circuit', async () => {
    const h = await open('lesson_blink.elf');
    expect(h.chips.views[0]!.state!.unreadSerial).toBeUndefined();
    h.emu.addSerialMonitor('chip0');
    await until(h, () => h.chips.views[0]?.console.includes('blink 2') === true);
    expect(h.chips.monitorsOf('chip0')[0]!.props['canSend']).toBe(false);
    expect(h.chips.warnings.filter((w) => w.id === 'A-016')).toEqual([]);
  });
});
