// What the parts of a running board show and how they are operated in the drawing of the Board panel (faze/F14-schema-a-web.md, M36). Everything about a
// type of component is here: a new one that can be operated gets its entry, one without an entry is only drawn. The commands are those of the
// journal of inputs (§7.1), so a recording has them.
import { DS18B20_MAX, DS18B20_MIN } from '@ch32v003/core';
import type { ComponentInfo } from '@ch32v003/core';
import { hertz } from './buzzerSound';
import type { LedMatrix } from './ledMatrix';

/** The commands of the window (`stores/emu.ts`) a part can use. */
export interface PartCommands {
  setButton(componentId: string, pressed: boolean): void;
  setTouch(componentId: string, touched: boolean): void;
  setAnalog(componentId: string, volts: number): void;
  setDeviceValue(componentId: string, name: string, value: number): void;
}

export interface LivePart {
  /** How much an LED is lit (0 to 1). */
  readonly lit?: number;
  /** Pressed as long as the mouse button or the key is held. */
  readonly press?: { readonly on: boolean; readonly set: (emu: PartCommands, on: boolean) => void };
  /** Turned by detents (clockwise: more than 0); `angle` is where it stands, in degrees. */
  readonly turn?: { readonly angle: number; readonly set: (emu: PartCommands, detents: number) => void };
  /** Lines under the part that change; `own`: they stand in the place of its settings, not under them. */
  readonly lines?: readonly string[];
  readonly own?: boolean;
  /** A click opens a small panel with this. */
  readonly slider?: { readonly min: number; readonly max: number; readonly step: number; readonly value: number; readonly text: string; readonly set: (emu: PartCommands, value: number) => void };
  readonly values?: ReadonlyArray<{ readonly name: string; readonly value: number; readonly set: (emu: PartCommands, value: number) => void }>;
  readonly leds?: LedMatrix;
  /** How much the segments of a display are lit. */
  readonly segments?: string;
  /** What a buzzer plays; a click lets the window play it. */
  readonly sound?: { readonly hz: number; readonly loud: number };
  readonly screen?: { readonly pixels: string; readonly width: number; readonly height: number; readonly on: boolean; readonly contrast: number };
}

const VALUE = 'value:';
/** A knob with 20 detents. */
const DETENT_DEGREES = 18;

export function livePart(c: ComponentInfo): LivePart {
  const { id, props: p } = c;
  switch (c.type) {
    case 'led':
      return { lit: c.duty };
    case 'button':
      return { press: { on: p['pressed'] === true, set: (emu, on) => emu.setButton(id, on) } };
    case 'touch-pad':
      return { press: { on: p['touched'] === true, set: (emu, on) => emu.setTouch(id, on) } };
    case 'analog': {
      const value = Number(p['volts']);
      const text = `${value.toFixed(2)} V`;
      return { lines: [text], own: true, slider: { min: Number(p['min']), max: Number(p['max']), step: 0.01, value, text, set: (emu, v) => emu.setAnalog(id, v) } };
    }
    case 'ssd1306-i2c':
    case 'ssd1306-spi':
      return { screen: { pixels: String(p['pixels'] ?? ''), width: Number(p['width'] ?? 128), height: Number(p['height'] ?? 64), on: p['on'] === true, contrast: Number(p['contrast'] ?? 127) } };
    case 'seven-segment':
    case 'seven-segment-4':
      return { segments: String(p['lit'] ?? '') };
    case 'buzzer': {
      const hz = Number(p['hz'] ?? 0);
      return { lines: [hertz(hz)], own: true, sound: { hz, loud: Number(p['loud'] ?? 0) } };
    }
    case 'encoder':
      return {
        press: { on: p['pressed'] === true, set: (emu, on) => emu.setDeviceValue(id, 'press', on ? 1 : 0) },
        turn: { angle: (Number(p['quarters'] ?? 0) / Number(p['edges'] ?? 4)) * DETENT_DEGREES, set: (emu, n) => emu.setDeviceValue(id, n > 0 ? 'cw' : 'ccw', Math.abs(n)) },
      };
    case 'ds18b20': {
      const value = Number(p['temperature']);
      const text = `${Number(value.toFixed(4))} °C`;
      // (the board takes sixteenths of a degree above the lowest temperature)
      return { lines: [text], own: true, slider: { min: DS18B20_MIN, max: DS18B20_MAX, step: 0.0625, value, text, set: (emu, v) => emu.setDeviceValue(id, 'temperature', Math.round((v - DS18B20_MIN) * 16)) } };
    }
    case 'ws2812':
      return { leds: { pixels: String(p['pixels'] ?? ''), count: Number(p['count'] ?? 0), columns: Number(p['columns'] ?? 0), serpentine: p['serpentine'] === true } };
    case 'serial-monitor':
      return { lines: [`${String(p['baud'])} Bd`], own: true };
    case 'i2c-master':
    case 'spi-master':
      return { lines: [`${String(p['transactions'])} ×`, ...(p['last'] ? [String(p['last'])] : [])] };
  }
  // the values of a generic I2C / SPI device (props `value:<name>`, M13)
  const values = Object.entries(p).flatMap(([key, v]) => (key.startsWith(VALUE) ? [{ name: key.slice(VALUE.length), value: Number(v) }] : []));
  if (values.length > 0) return { lines: values.map((v) => `${v.name} ${v.value}`), values: values.map((v) => ({ ...v, set: (emu: PartCommands, x: number) => emu.setDeviceValue(id, v.name, x) })) };
  return p['waveform'] !== undefined ? { lines: [String(p['waveform'])] } : {};
}

/** Can the user do something with it? */
export const isOperable = (l: LivePart): boolean => l.press !== undefined || l.sound !== undefined || opensPanel(l);
export const opensPanel = (l: LivePart): boolean => l.slider !== undefined || l.values !== undefined || l.screen !== undefined || l.leds !== undefined;

/** The lit pixels of a display as one path, one unit per pixel (rows of hex, 8 pixels per byte, the highest bit on the left). */
export function pixelPath(pixels: string, width: number, height: number): string {
  let d = '';
  const digits = width >> 2; // of a row
  for (let y = 0; y < height; y++) {
    let from = -1;
    for (let x = 0; x <= width; x++) {
      const lit = x < width && ((parseInt(pixels[y * digits + (x >> 2)] ?? '0', 16) >> (3 - (x & 3))) & 1) === 1;
      if (lit && from < 0) from = x;
      else if (!lit && from >= 0) {
        d += `M${from} ${y}h${x - from}v1h${from - x}z`;
        from = -1;
      }
    }
  }
  return d;
}
