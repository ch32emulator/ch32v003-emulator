// Browser-only demo host (`?mock&elf=blink.elf`): the board runs inside the page instead of the
// utility process. Used to look at and test the UI in a plain browser (no Electron); the Electron app
// never loads this module. The controller is the very same code as in the utility process.
import { Board, parseBoardJson, specToBoardConfig } from '@ch32v003/core';
import type { EmuCommand, EmuEvent } from '@ch32v003/core';
import { BoardHost } from '../../utility/boardHost';
import type { BoardController } from '../../utility/controller';
import { LayeredSources } from '../../utility/layeredSources';
import type { SourceProvider, SourceResult } from '../../utility/controller';
import type { DriverEnv } from '../../utility/boardDriver';
import type { PortLike } from './emuLink';

const elfUrls = import.meta.glob('../../../../../firmware/prebuilt/*.elf', { query: '?url', import: 'default' }) as Record<string, () => Promise<string>>;

const browserEnv: DriverEnv = {
  now: () => performance.now(),
  yieldThen: (fn) => void setTimeout(fn, 0),
  later: (fn, ms) => {
    const t = setTimeout(fn, ms);
    return () => clearTimeout(t);
  },
};

/** Demo boards for the browser mock (`?mock&demo=blink`): the same format as board.json files. */
const DEMOS: Record<string, { board: unknown; firmware: Record<string, string> }> = {
  blink: {
    firmware: { chip0: 'blink.elf' },
    board: {
      formatVersion: 1,
      name: 'blink with LEDs',
      chips: [{ id: 'chip0' }],
      components: [
        { id: 'led_pd6', type: 'led', color: 'orange' },
        { id: 'led_pc0', type: 'led', color: 'limegreen' },
      ],
      nets: [
        { id: 'PD6', pins: ['chip0.PD6', 'led_pd6.a'] },
        { id: 'PC0', pins: ['chip0.PC0', 'led_pc0.a'] },
      ],
    },
  },
  j4m6: {
    firmware: { chip0: 'j4m6_conflict.elf' },
    board: {
      formatVersion: 2,
      name: 'CH32V003J4M6: two outputs short-circuited on the shared pin 8',
      chips: [{ id: 'chip0', part: 'CH32V003J4M6' }],
      components: [{ id: 'led1', type: 'led', color: 'red' }],
      nets: [{ id: 'PIN8', pins: ['chip0.PD4', 'led1.a'] }],
    },
  },
  ping: {
    firmware: { A: 'uart_ping_a.elf', B: 'uart_ping_b.elf' },
    board: {
      formatVersion: 1,
      name: 'two chips: A sends bytes over USART1, B answers with the echo (firmware/multi/uart_ping)',
      chips: [{ id: 'A' }, { id: 'B' }],
      nets: [
        { id: 'AB', pins: ['A.PD5', 'B.PD6'] },
        { id: 'BA', pins: ['B.PD5', 'A.PD6'] },
      ],
    },
  },
  ring: {
    firmware: { c0: 'uart_ring_head.elf', c1: 'uart_ring_node.elf', c2: 'uart_ring_node.elf', c3: 'uart_ring_node.elf', c4: 'uart_ring_node.elf', c5: 'uart_ring_node.elf', c6: 'uart_ring_node.elf', c7: 'uart_ring_node.elf' },
    board: {
      formatVersion: 1,
      name: 'ring of eight chips on USART1',
      chips: Array.from({ length: 8 }, (_, k) => ({ id: `c${k}` })),
      nets: Array.from({ length: 8 }, (_, k) => ({ id: `R${k}`, pins: [`c${k}.PD5`, `c${(k + 1) % 8}.PD6`] })),
    },
  },
  pwm: {
    firmware: { chip0: 'tim1_pwm_complementary_outputs.elf' },
    board: {
      formatVersion: 1,
      name: 'TIM1 complementary PWM with dead time (examples/tim1_pwm_complementary_outputs)',
      chips: [{ id: 'chip0' }],
      nets: [{ id: 'CH1', pins: ['chip0.PC6'] }, { id: 'CH1N', pins: ['chip0.PC3'] }],
    },
  },
  capture: {
    firmware: { A: 'tim1_pwm_complementary_outputs.elf', B: 'input_capture.elf' },
    board: {
      formatVersion: 1,
      name: 'two chips: the PWM of A is captured by TIM1 of B (examples/input_capture)',
      chips: [{ id: 'A' }, { id: 'B' }],
      nets: [{ id: 'PWM', pins: ['A.PC6', 'B.PD2'] }, { id: 'CH1N', pins: ['A.PC3'] }],
    },
  },
  adc: {
    firmware: { chip0: 'adc_polled.elf' },
    board: {
      formatVersion: 1,
      name: 'ADC polled (examples/adc_polled): the analog source on PD4 is set with a slider',
      chips: [{ id: 'chip0' }],
      components: [{ id: 'pot', type: 'analog', volts: 1, min: 0, max: 3.3 }],
      nets: [{ id: 'A7', pins: ['chip0.PD4', 'pot.out'] }],
    },
  },
  oled: {
    firmware: { chip0: 'i2c_oled.elf' },
    board: {
      formatVersion: 1,
      name: 'examples/i2c_oled: SSD1306 128×32 on I2C1 (M13)',
      chips: [{ id: 'chip0' }],
      components: [{ id: 'oled', type: 'ssd1306-i2c', height: 32 }, { id: 'pu_sda', type: 'pullup' }, { id: 'pu_scl', type: 'pullup' }],
      nets: [{ id: 'SDA', pins: ['chip0.PC1', 'oled.sda', 'pu_sda.a'] }, { id: 'SCL', pins: ['chip0.PC2', 'oled.scl', 'pu_scl.a'] }],
    },
  },
  sensor: {
    firmware: { chip0: 'i2c_sensor_read.elf' },
    board: {
      formatVersion: 1,
      name: 'firmware/i2c_sensor_read: a generic I2C device, the value "temp" set in the UI (M13)',
      chips: [{ id: 'chip0' }],
      components: [
        { id: 'sensor', type: 'i2c-device', address: 0x40, registers: { '0': 0xa5 }, values: [{ name: 'temp', reg: 0x10, bytes: 2, value: 1234 }] },
        { id: 'pu_sda', type: 'pullup' },
        { id: 'pu_scl', type: 'pullup' },
      ],
      nets: [{ id: 'SDA', pins: ['chip0.PC1', 'sensor.sda', 'pu_sda.a'] }, { id: 'SCL', pins: ['chip0.PC2', 'sensor.scl', 'pu_scl.a'] }],
    },
  },
  button: {
    firmware: { chip0: 'button_input.elf' },
    board: {
      formatVersion: 1,
      name: 'button with pull-up',
      chips: [{ id: 'chip0' }],
      components: [{ id: 'pu', type: 'pullup' }, { id: 'sw1', type: 'button' }],
      nets: [{ id: 'BTN', pins: ['chip0.PD3', 'pu.a', 'sw1.a'] }],
    },
  },
};

async function loadElfBytes(name: string): Promise<Uint8Array | null> {
  const key = Object.keys(elfUrls).find((k) => k.endsWith(`/${name}`));
  return key ? new Uint8Array(await (await fetch(await elfUrls[key]!())).arrayBuffer()) : null;
}

/** Source files of the mock: read through the dev server (`/@fs/…`), with the same root mappings as the real utility process. */
class FetchSources implements SourceProvider {
  private mappings: Array<{ from: string; to: string }> = [];
  roots(): readonly { from: string; to: string }[] {
    return this.mappings;
  }
  setRoot(from: string, to: string): void {
    this.mappings = this.mappings.filter((m) => m.from !== from);
    if (to !== '') this.mappings.push({ from, to });
  }
  async read(file: string): Promise<SourceResult> {
    const candidates = [...this.mappings.filter((m) => file.startsWith(m.from)).map((m) => m.to + file.slice(m.from.length)), file];
    for (const c of candidates) {
      try {
        const r = await fetch(`/@fs${c.startsWith('/') ? '' : '/'}${c}`);
        const text = await r.text();
        if (r.ok && !text.startsWith('<!doctype') && !text.startsWith('<!DOCTYPE')) return { text, resolved: c, message: null };
      } catch {
        /* next candidate */
      }
    }
    return { text: null, resolved: null, message: `source file not found: ${file}; map its directory with a source root` };
  }
}

export async function startMock(attach: (port: PortLike) => void, elf: string | null, demo: string | null = null): Promise<BoardController> {
  const port: PortLike = {
    onmessage: null,
    postMessage(m) {
      const c = m as EmuCommand;
      if (c.type === 'ping') deliver({ type: 'pong', seq: c.seq, host: 'in-page mock' });
      host.handle(c, deliver);
    },
    close() {},
  };
  const deliver = (e: EmuEvent): void => port.onmessage?.({ data: e });
  const d = demo ? DEMOS[demo] : undefined;
  const board = new Board(d ? specToBoardConfig(parseBoardJson(d.board), { reverse: true }) : { chips: [{ chipId: 'chip0' }], seed: 0, profile: 'dev', reverse: true });
  // the host replaces the board on `openBoard` (examples, lessons) like the utility process does
  const host = new BoardHost(board, browserEnv, deliver, new LayeredSources(new FetchSources()));
  const controller = host.controller;
  if (d) {
    for (const [chipId, file] of Object.entries(d.firmware)) {
      const bytes = await loadElfBytes(file);
      if (bytes) controller.loadElf(chipId, bytes, file);
    }
  } else if (elf) {
    const bytes = await loadElfBytes(elf);
    if (bytes) controller.loadElf('chip0', bytes, elf);
  }
  attach(port);
  for (const e of controller.snapshotEvents()) deliver(e);
  return host.controller;
}
