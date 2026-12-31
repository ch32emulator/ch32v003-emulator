// Catalog of the components as data (faze/F12-editor-desky.md, M28): for every type its group, name and description, terminals and parameters with
// their kinds, limits and defaults. It is read by the check of `board.json` (`parseBoardJson`), by the wiring of the board (`board/wiring.ts`)
// and by the board editor. A new component is one entry here and its model (`parts.ts` and the other files); a test compares both.
// The texts for the user are here and nowhere else (they are to be translated one day); pictures belong to the application.
import type { ComponentSpec } from './component';

export const COMPONENT_GROUPS = [
  { id: 'power', name: 'Power' },
  { id: 'passive', name: 'Resistors' },
  { id: 'inputs', name: 'Inputs' },
  { id: 'outputs', name: 'Lights, displays and sound' },
  { id: 'sources', name: 'Signal sources' },
  { id: 'logic', name: 'Logic' },
  { id: 'devices', name: 'Sensors and memories' },
] as const;

export type ComponentGroup = (typeof COMPONENT_GROUPS)[number]['id'];

/**
 * What a terminal is: `in` only reads its net, `out` drives both levels, `od` only pulls the line low (open drain), `passive` is an end of a
 * resistor, a switch or a diode, `supply` is a power pin (`vdd`, `gnd`; the emulator treats it as powered when it is not wired, R2 of F12).
 */
export type TerminalKind = 'in' | 'out' | 'od' | 'passive' | 'supply';

export interface TerminalDesc {
  readonly name: string;
  readonly title: string;
  readonly kind: TerminalKind;
  /** It may stay unwired: then it has no net at all (the other terminals get a net of their own). */
  readonly optional?: true;
  /** The board file needs at least this `formatVersion` to name the terminal (2 when absent: it always existed). */
  readonly since?: 3;
}

interface ParamBase {
  readonly name: string;
  readonly title: string;
  readonly hint?: string;
  /** It says where this terminal is when it is not wired; together with a wired terminal it is an error. */
  readonly unlessWired?: string;
}
export interface NumberParam extends ParamBase {
  readonly kind: 'number';
  readonly min: number;
  readonly max: number;
  readonly integer?: true;
  /** Shown and typed in hexadecimal (an address). */
  readonly hex?: true;
  readonly unit?: string;
  /** What the component uses when the parameter is absent; none: the parameter has no value of its own then. */
  readonly default?: number;
}
export interface ChoiceParam extends ParamBase {
  readonly kind: 'choice';
  readonly choices: readonly string[];
  readonly default?: string;
}
/** A choice of numbers (the height of a display, the SPI mode). */
export interface NumberChoiceParam extends ParamBase {
  readonly kind: 'numberChoice';
  readonly choices: readonly number[];
  readonly hex?: true;
  readonly default: number;
}
export interface BooleanParam extends ParamBase {
  readonly kind: 'boolean';
  readonly default: boolean;
}
/** A CSS colour (name or #rrggbb). */
export interface ColorParam extends ParamBase {
  readonly kind: 'color';
  readonly default: string;
}
/** Structured data (a waveform, registers, a script), described in docs/BOARD-JSON.md; the component checks its content. */
export interface DataParam extends ParamBase {
  readonly kind: 'data';
  /** The component cannot exist without it: a new one gets `example`. */
  readonly required?: true;
  readonly example?: unknown;
}
export type ParamDesc = NumberParam | ChoiceParam | NumberChoiceParam | BooleanParam | ColorParam | DataParam;

export interface ComponentDesc {
  readonly type: string;
  readonly group: ComponentGroup;
  readonly name: string;
  readonly description: string;
  /** Beginning of the names of new components of this type (`led` → `led1`). */
  readonly prefix: string;
  readonly terminals: readonly TerminalDesc[];
  readonly params: readonly ParamDesc[];
  /** The board file needs at least this `formatVersion` (2 when absent). */
  readonly since?: 3;
}

const segments: readonly TerminalDesc[] = [
  ...['a', 'b', 'c', 'd', 'e', 'f', 'g'].map((name): TerminalDesc => ({ name, title: name.toUpperCase(), kind: 'passive' })),
  { name: 'dp', title: 'DP', kind: 'passive', optional: true, since: 3 },
];
const SEGMENT_PARAMS: readonly ParamDesc[] = [
  { name: 'common', title: 'Common terminal', kind: 'choice', choices: ['cathode', 'anode'], default: 'cathode', hint: 'Cathode: a segment lights when its pin is high and the common one low. Anode: the other way round.' },
  { name: 'color', title: 'Colour', kind: 'color', default: 'red' },
];
const supply: readonly TerminalDesc[] = [
  { name: 'vdd', title: 'VDD', kind: 'supply', optional: true, since: 3 },
  { name: 'gnd', title: 'GND', kind: 'supply', optional: true, since: 3 },
];
const i2c: readonly TerminalDesc[] = [
  { name: 'scl', title: 'SCL', kind: 'od' },
  { name: 'sda', title: 'SDA', kind: 'od' },
];
const OHMS = { name: 'ohms', title: 'Resistance', kind: 'number', min: 0, max: 1e9, unit: 'Ω', hint: 'For information only: the emulator computes no currents.' } as const;
const HOLD = (ns: number): ParamDesc => ({ name: 'holdNs', title: 'Output hold time', kind: 'number', min: 1, max: 1e9, integer: true, unit: 'ns', default: ns });
const STRETCH: ParamDesc = { name: 'stretchNs', title: 'Clock stretching', kind: 'number', min: 0, max: 1e9, integer: true, unit: 'ns', default: 0, hint: 'How long the device holds SCL low after each byte.' };
/** The supply that a component works at when it is not wired to a `vdd` symbol (ERC-005). */
const VOLTS: ParamDesc = { name: 'vdd', title: 'Supply voltage', kind: 'number', min: 0.1, max: 60, unit: 'V', hint: 'The level it drives, compared with what the pins of the chips take.' };
const VALUES: ParamDesc = { name: 'values', title: 'Values', kind: 'data', example: [{ name: 'value', reg: 0, bytes: 1, value: 0 }], hint: 'Registers that can be changed in the window while the firmware runs.' };
const REGISTERS: ParamDesc = { name: 'registers', title: 'Registers', kind: 'data', example: { '0x00': 0 }, hint: 'Initial content of the registers.' };
const START: ParamDesc = { name: 'startNs', title: 'First transfer at', kind: 'number', min: 0, max: 1e15, integer: true, unit: 'ns', default: 1_000_000 };
const REPEAT: ParamDesc = { name: 'repeat', title: 'Repeat', kind: 'boolean', default: false };
const HEIGHT: ParamDesc = { name: 'height', title: 'Rows of the panel', kind: 'numberChoice', choices: [32, 64], default: 64 };
const MODE: ParamDesc = { name: 'mode', title: 'SPI mode', kind: 'numberChoice', choices: [0, 1, 2, 3], default: 0 };

export const COMPONENT_CATALOG: readonly ComponentDesc[] = [
  {
    type: 'gnd', group: 'power', name: 'Ground', prefix: 'gnd', since: 3,
    description: 'The ground of the board (0 V). Place as many symbols as you like, they need not be joined.',
    terminals: [{ name: 'p', title: 'GND', kind: 'supply' }],
    params: [],
  },
  {
    type: 'vdd', group: 'power', name: 'Supply', prefix: 'vdd', since: 3,
    description: 'The supply of the board. Place as many symbols as you like, they need not be joined.',
    terminals: [{ name: 'p', title: 'VDD', kind: 'supply' }],
    params: [{ name: 'volts', title: 'Voltage', kind: 'number', min: 1.8, max: 5.5, unit: 'V', default: 3.3 }],
  },
  {
    type: 'resistor', group: 'passive', name: 'Resistor', prefix: 'r', since: 3,
    description: 'To the supply or the ground it is a pull-up or a pull-down. Between two signals it joins them (an LED, a series resistor).',
    terminals: [
      { name: 'a', title: 'A', kind: 'passive' },
      { name: 'b', title: 'B', kind: 'passive' },
    ],
    params: [{ ...OHMS, default: 10_000 }],
  },
  {
    type: 'pullup', group: 'passive', name: 'Pull-up resistor', prefix: 'pu',
    description: 'A resistor whose other end is on the supply already.',
    terminals: [{ name: 'a', title: 'A', kind: 'passive' }],
    params: [{ ...OHMS, default: 50_000 }, VOLTS],
  },
  {
    type: 'pulldown', group: 'passive', name: 'Pull-down resistor', prefix: 'pd',
    description: 'A resistor whose other end is on the ground already.',
    terminals: [{ name: 'a', title: 'A', kind: 'passive' }],
    params: [{ ...OHMS, default: 50_000 }],
  },
  {
    type: 'button', group: 'inputs', name: 'Button', prefix: 'sw',
    description: 'Joins a signal to the ground or to the supply while it is pressed. The signal needs a pull-up or a pull-down.',
    terminals: [
      { name: 'a', title: 'A', kind: 'passive' },
      { name: 'b', title: 'B', kind: 'passive', optional: true, since: 3 },
    ],
    params: [{ name: 'to', title: 'Other side', kind: 'choice', choices: ['gnd', 'vdd'], unlessWired: 'b', hint: 'Only when terminal B is not wired: what it is joined to.' }, VOLTS],
  },
  {
    type: 'encoder', group: 'inputs', name: 'Rotary encoder', prefix: 'knob', since: 3,
    description: 'A knob that turns by detents and can be pressed. A and B join the common terminal C in turn; they need pull-ups.',
    terminals: [
      { name: 'a', title: 'A', kind: 'passive' },
      { name: 'c', title: 'C', kind: 'passive' },
      { name: 'b', title: 'B', kind: 'passive' },
      { name: 'sw', title: 'SW', kind: 'passive', optional: true, since: 3 },
    ],
    params: [
      { name: 'edges', title: 'Edges for a detent', kind: 'numberChoice', choices: [2, 4], default: 4 },
      { name: 'stepNs', title: 'Time of a detent', kind: 'number', min: 10_000, max: 1e9, integer: true, unit: 'ns', default: 20_000_000 },
      { name: 'bounceNs', title: 'Bounce of the contacts', kind: 'number', min: 0, max: 100_000_000, integer: true, unit: 'ns', default: 0, hint: 'Real contacts bounce for up to 5 ms. The seed of the board decides how.' },
    ],
  },
  {
    type: 'analog', group: 'inputs', name: 'Analog source', prefix: 'pot',
    description: 'A voltage for an ADC input, set by a slider while the firmware runs (a potentiometer, a sensor).',
    terminals: [{ name: 'out', title: 'OUT', kind: 'out' }],
    params: [
      { name: 'volts', title: 'Voltage', kind: 'number', min: -60, max: 60, unit: 'V', default: 0 },
      { name: 'min', title: 'Slider from', kind: 'number', min: -60, max: 60, unit: 'V', default: 0 },
      { name: 'max', title: 'Slider to', kind: 'number', min: -60, max: 60, unit: 'V', default: 3.3 },
      { name: 'steps', title: 'Steps in time', kind: 'data', example: [{ tNs: 1_000_000, volts: 3.3 }] },
      VOLTS,
    ],
  },
  {
    type: 'touch-pad', group: 'inputs', name: 'Touch pad', prefix: 'pad',
    description: 'A capacitive pad for the touch key unit of the ADC.',
    terminals: [{ name: 'out', title: 'OUT', kind: 'passive' }],
    params: [
      { name: 'tau', title: 'Charging constant', kind: 'number', min: 0.001, max: 1e6, unit: 'cycles', default: 30 },
      { name: 'touchedTau', title: 'Charging constant when touched', kind: 'number', min: 0.001, max: 1e6, unit: 'cycles', default: 90 },
      { name: 'touched', title: 'Touched at the start', kind: 'boolean', default: false },
    ],
  },
  {
    type: 'led', group: 'outputs', name: 'LED', prefix: 'led',
    description: 'Lights while its anode is driven high and its cathode is driven low.',
    terminals: [
      { name: 'a', title: 'Anode', kind: 'passive' },
      { name: 'k', title: 'Cathode', kind: 'passive', optional: true, since: 3 },
    ],
    params: [
      { name: 'color', title: 'Colour', kind: 'color', default: 'red' },
      { name: 'to', title: 'Cathode', kind: 'choice', choices: ['gnd'], unlessWired: 'k', hint: 'Only when the cathode is not wired: it is on the ground.' },
    ],
  },
  {
    type: 'seven-segment', group: 'outputs', name: 'Seven-segment digit', prefix: 'digit', since: 3,
    description: 'One digit with a decimal point. Every segment needs a resistor.',
    terminals: [...segments, { name: 'com', title: 'COM', kind: 'passive' }],
    params: SEGMENT_PARAMS,
  },
  {
    type: 'seven-segment-4', group: 'outputs', name: 'Seven-segment display, 4 digits', prefix: 'digits', since: 3,
    description: 'Four digits that share the pins of their segments: the program lights them one after another. Every segment needs a resistor.',
    terminals: [...segments, ...[1, 2, 3, 4].map((k): TerminalDesc => ({ name: `d${k}`, title: `D${k}`, kind: 'passive' }))],
    params: SEGMENT_PARAMS,
  },
  {
    type: 'buzzer', group: 'outputs', name: 'Buzzer', prefix: 'buzzer', since: 3,
    description: 'Passive: it plays the frequency it gets. Active: it has a tone of its own and needs only a voltage.',
    terminals: [
      { name: 'a', title: '+', kind: 'passive' },
      { name: 'k', title: '−', kind: 'passive' },
    ],
    params: [
      { name: 'kind', title: 'Kind', kind: 'choice', choices: ['passive', 'active'], default: 'passive' },
      { name: 'toneHz', title: 'Tone of an active one (Hz)', kind: 'number', min: 20, max: 20_000, default: 2300 },
    ],
  },
  {
    type: 'ssd1306-i2c', group: 'outputs', name: 'OLED display SSD1306 (I2C)', prefix: 'oled',
    description: 'A monochrome display 128 × 64 or 128 × 32. SCL and SDA need pull-ups.',
    terminals: [...i2c, ...supply],
    params: [{ name: 'address', title: 'I2C address', kind: 'numberChoice', choices: [0x3c, 0x3d], hex: true, default: 0x3c }, HEIGHT, HOLD(50), STRETCH, VOLTS],
  },
  {
    type: 'ssd1306-spi', group: 'outputs', name: 'OLED display SSD1306 (SPI)', prefix: 'oled',
    description: 'A monochrome display 128 × 64 or 128 × 32 on a 4-wire SPI.',
    terminals: [
      { name: 'sck', title: 'SCK', kind: 'in' },
      { name: 'mosi', title: 'MOSI', kind: 'in' },
      { name: 'cs', title: 'CS', kind: 'in' },
      { name: 'dc', title: 'D/C', kind: 'in' },
      { name: 'res', title: 'RES', kind: 'in' },
      ...supply,
    ],
    params: [HEIGHT, HOLD(5), VOLTS],
  },
  {
    type: 'ws2812', group: 'outputs', name: 'WS2812 strip or matrix', prefix: 'strip', since: 3,
    description: 'Colour LEDs in a row on one data wire (NeoPixel). DOUT goes to DIN of the next strip.',
    terminals: [{ name: 'din', title: 'DIN', kind: 'in' }, { name: 'dout', title: 'DOUT', kind: 'out', optional: true, since: 3 }, ...supply],
    params: [
      { name: 'count', title: 'Number of LEDs', kind: 'number', min: 1, max: 256, integer: true, unit: 'LEDs', default: 8 },
      { name: 'columns', title: 'LEDs in a row', kind: 'number', min: 1, max: 256, integer: true, hint: 'For a matrix. Without it all the LEDs are in one row.' },
      { name: 'serpentine', title: 'Every other row runs back', kind: 'boolean', default: false },
      { name: 'order', title: 'Order of the colours', kind: 'choice', choices: ['GRB', 'RGB'], default: 'GRB' },
      { name: 'resetNs', title: 'Pause that shows the colours', kind: 'number', min: 1000, max: 1e9, integer: true, unit: 'ns', default: 50_000, hint: 'The older LEDs need 50 µs, the newer ones 280 µs.' },
    ],
  },
  {
    type: 'serial-monitor', group: 'outputs', name: 'Serial monitor', prefix: 'monitor', since: 3,
    description: 'Shows the text a chip sends on a serial line and sends what you type, like the serial monitor of the Arduino IDE. RX belongs to the TX pin of the chip, TX to its RX pin.',
    terminals: [
      { name: 'rx', title: 'RX', kind: 'in', optional: true, since: 3 },
      { name: 'tx', title: 'TX', kind: 'out', optional: true, since: 3 },
    ],
    params: [{ name: 'baud', title: 'Speed', kind: 'number', min: 300, max: 3_000_000, integer: true, unit: 'Bd', default: 115_200, hint: 'The same as in the program, or the text is unreadable. 8 data bits, no parity, 1 stop bit.' }, VOLTS],
  },
  {
    type: 'generator', group: 'sources', name: 'Signal generator', prefix: 'gen',
    description: 'A square wave or a list of edges in board time.',
    terminals: [{ name: 'out', title: 'OUT', kind: 'out' }],
    params: [{ name: 'waveform', title: 'Waveform', kind: 'data', required: true, example: { kind: 'square', periodNs: 1_000_000, duty: 50 } }, VOLTS],
  },
  {
    type: 'i2c-master', group: 'sources', name: 'I2C master', prefix: 'master',
    description: 'Reads and writes by a script: the counterpart of a chip that is an I2C slave.',
    terminals: i2c,
    params: [
      { name: 'clockHz', title: 'Clock', kind: 'number', min: 1000, max: 1_000_000, unit: 'Hz', default: 100_000 },
      START,
      { name: 'script', title: 'Transfers', kind: 'data', required: true, example: [{ address: 0x40, write: [0], read: 1 }] },
      REPEAT,
      VOLTS,
    ],
  },
  {
    type: 'spi-master', group: 'sources', name: 'SPI master', prefix: 'master',
    description: 'Reads and writes by a script: the counterpart of a chip that is an SPI slave.',
    terminals: [
      { name: 'sck', title: 'SCK', kind: 'out' },
      { name: 'mosi', title: 'MOSI', kind: 'out' },
      { name: 'miso', title: 'MISO', kind: 'in' },
      { name: 'cs', title: 'CS', kind: 'out' },
    ],
    params: [
      { name: 'clockHz', title: 'Clock', kind: 'number', min: 1000, max: 12_000_000, unit: 'Hz', default: 100_000 },
      MODE,
      START,
      { name: 'script', title: 'Transfers', kind: 'data', required: true, example: [{ write: [0], read: 1 }] },
      REPEAT,
      VOLTS,
    ],
  },
  {
    type: 'gate', group: 'logic', name: 'Buffer or inverter', prefix: 'gate',
    description: 'A logic gate with one input and a propagation delay.',
    terminals: [{ name: 'a', title: 'A', kind: 'in' }, { name: 'y', title: 'Y', kind: 'out' }, ...supply],
    params: [
      { name: 'fn', title: 'Function', kind: 'choice', choices: ['buf', 'not'], default: 'buf' },
      { name: 'delayNs', title: 'Delay', kind: 'number', min: 1, max: 1e9, integer: true, unit: 'ns', default: 10 },
      VOLTS,
    ],
  },
  {
    type: 'i2c-device', group: 'devices', name: 'I2C device', prefix: 'dev',
    description: 'A general device with registers, e.g. a sensor. SCL and SDA need pull-ups.',
    terminals: [...i2c, ...supply],
    params: [
      { name: 'address', title: 'I2C address', kind: 'number', min: 0x08, max: 0x77, integer: true, hex: true, default: 0x40 },
      { name: 'size', title: 'Number of registers', kind: 'number', min: 1, max: 256, integer: true, default: 256 },
      REGISTERS,
      { name: 'autoIncrement', title: 'Next register after each byte', kind: 'boolean', default: true },
      VALUES,
      HOLD(50),
      STRETCH,
      VOLTS,
    ],
  },
  {
    type: 'eeprom-24c02', group: 'devices', name: 'EEPROM 24C02 (I2C)', prefix: 'eeprom',
    description: 'A memory of 256 bytes. SCL and SDA need pull-ups.',
    terminals: [...i2c, ...supply],
    params: [
      { name: 'address', title: 'I2C address', kind: 'number', min: 0x50, max: 0x57, integer: true, hex: true, default: 0x50 },
      { name: 'writeCycleNs', title: 'Write cycle', kind: 'number', min: 0, max: 1e12, integer: true, unit: 'ns', default: 5_000_000 },
      { name: 'data', title: 'Initial content', kind: 'data', example: '00 01 02' },
      HOLD(50),
      STRETCH,
      VOLTS,
    ],
  },
  {
    type: 'ds18b20', group: 'devices', name: 'Thermometer DS18B20 (1-Wire)', prefix: 'temp', since: 3,
    description: 'Several of them can be on one data wire, which needs a pull-up of about 4.7 kΩ.',
    terminals: [{ name: 'dq', title: 'DQ', kind: 'od' }, ...supply],
    params: [
      { name: 'temperature', title: 'Temperature', kind: 'number', min: -55, max: 125, unit: '°C', default: 25 },
      { name: 'resolution', title: 'Resolution (bits)', kind: 'numberChoice', choices: [9, 10, 11, 12], default: 12 },
      { name: 'serial', title: 'Serial number', kind: 'number', min: 0, max: 2 ** 48 - 1, integer: true, hex: true, hint: 'Without it the number comes from the name of the part.' },
    ],
  },
  {
    type: 'spi-device', group: 'devices', name: 'SPI device', prefix: 'dev',
    description: 'A general device with registers: a command byte, then data.',
    terminals: [
      { name: 'sck', title: 'SCK', kind: 'in' },
      { name: 'mosi', title: 'MOSI', kind: 'in' },
      { name: 'miso', title: 'MISO', kind: 'out' },
      { name: 'cs', title: 'CS', kind: 'in' },
      ...supply,
    ],
    params: [MODE, { name: 'size', title: 'Number of registers', kind: 'number', min: 1, max: 128, integer: true, default: 128 }, REGISTERS, VALUES, HOLD(5), VOLTS],
  },
];

/** The entry of a component type, or undefined: no such component. */
export function componentDesc(type: string): ComponentDesc | undefined {
  return COMPONENT_CATALOG.find((d) => d.type === type);
}

/** A new component of the type: what cannot be left out has its example, everything else its default (which is not written down). */
export function newComponentSpec(type: string, id: string): ComponentSpec {
  const d = componentDesc(type);
  if (d === undefined) throw new Error(`unknown component type "${type}"`);
  const spec: Record<string, unknown> & { id: string; type: string } = { id, type };
  for (const p of d.params) if (p.kind === 'data' && p.required === true) spec[p.name] = JSON.parse(JSON.stringify(p.example)) as unknown;
  return spec;
}

export interface ParamProblem {
  readonly param: string;
  readonly message: string;
}

/** What is wrong with one value of a parameter, or null. */
export function paramProblem(p: ParamDesc, v: unknown): string | null {
  const text = (n: number): string => ('hex' in p && p.hex === true ? `0x${n.toString(16).toUpperCase()}` : String(n));
  if (v === undefined) return p.kind === 'data' && p.required === true ? 'is required' : null;
  switch (p.kind) {
    case 'number':
      if (typeof v !== 'number' || !Number.isFinite(v)) return 'must be a number';
      if (p.integer === true && !Number.isInteger(v)) return 'must be a whole number';
      return v < p.min || v > p.max ? `must be between ${text(p.min)} and ${text(p.max)}` : null;
    case 'numberChoice':
      return typeof v === 'number' && p.choices.includes(v) ? null : `must be ${p.choices.map(text).join(' or ')}`;
    case 'choice':
      return typeof v === 'string' && p.choices.includes(v) ? null : `must be ${p.choices.map((c) => `"${c}"`).join(' or ')}`;
    case 'boolean':
      return typeof v === 'boolean' ? null : 'must be true or false';
    case 'color':
      return typeof v === 'string' && v !== '' ? null : 'must be a colour';
    case 'data':
      return null; // the component reads it
  }
}

/** The parameters of a component that are not what the catalog says (a parameter the catalog does not know is left alone, as ever). */
export function paramProblems(spec: ComponentSpec): ParamProblem[] {
  const out: ParamProblem[] = [];
  for (const p of componentDesc(spec.type)?.params ?? []) {
    const message = paramProblem(p, spec[p.name]);
    if (message !== null) out.push({ param: p.name, message });
  }
  return out;
}
