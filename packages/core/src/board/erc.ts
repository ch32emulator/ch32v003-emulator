// Electrical rule check of the board (ZADANI.md §6.10): mistakes of the wiring and of the pin configuration that ideal wires hide and a real
// board does not. It models no electricity; it looks at the nets, the description of the chip (package, limits) and the configuration of
// the pins while the firmware runs. One implementation for the UI and the CLI.
//
//  - STATIC rules look at the board when it is built (`BoardErc.checkBoard`). What cannot be wired at all (a net on a GPIO that is not
//    brought out, two nets on one pin of a package) is not a warning but an error of loading (`Board`, `parseBoardJson`).
//  - DYNAMIC rules are asked by the chip when it changes something (`ChipErc`, called through `ChipContext.erc`): at the key of the access
//    that caused it and only from the state of that chip and the fixed wiring. The result goes into the warning log of the chip, which is
//    rolled back and replayed with it, so it does not depend on the scheduler (§6.4, §6.5).
//
// Findings are warnings also in strict mode; they are de-duplicated by what they are about (a pin, a net), not by the instruction.
import type { Component } from '../components/component';
import type { Machine } from '../machine';
import { ConstantDriver } from '../nets/drivers';
import { Drive } from '../nets/history';
import type { Net, NetSet } from '../nets/netset';
import { HaltReason } from '../cpu/cpu';
import type { PartDesc, Pin, PortName } from '../chips';
import { pinName } from '../chips';

export interface ErcRule {
  readonly id: string;
  readonly title: string;
  /** Source of the rule. */
  readonly ref: string;
}

export const ERC_RULES: readonly ErcRule[] = [
  { id: 'ERC-001', title: 'A GPIO that is not brought out in the package is an output or an EXTI input', ref: 'CH32V003 datasheet table 2-1, A-049' },
  { id: 'ERC-002', title: 'GPIO bonded to one pin of the package drive different levels', ref: 'CH32V003 datasheet table 2-1 (SOP8 pins 1 and 8), A-016, A-049' },
  { id: 'ERC-003', title: 'An output shares its pin of the package with SWIO', ref: 'CH32V003 datasheet 1.4.16 and table 2-1, RM 7.3.2.1 (SWCFG), A-049' },
  { id: 'ERC-004', title: 'An I2C line has no pull-up', ref: 'CH32V003 RM table 7-5 (I2C_SCL and I2C_SDA are open-drain outputs) and 7.2.7 (an output has no pull-up of its own)' },
  { id: 'ERC-005', title: 'A high level is driven into an input that does not take its voltage', ref: 'datasheets CH32V003 table 3-1 (VIN: 5.5 V on the pins FT of table 2-1, VDD + 0.3 V on the others), CH32V002 / 004 / 006 / 007 table 3-1 (VIN max VDD + 0.3 V, no pin takes 5 V)' },
  { id: 'ERC-006', title: 'An open-drain output has no pull-up on its net', ref: 'RM 7.2 (GPIO output modes: an open-drain output only pulls the line low, the high level needs a resistor)' },
  { id: 'ERC-007', title: 'An EXTI line or a USART receiver listens to a net that nothing drives', ref: 'RM 7.2 (a floating input reads an undefined level), chapter 6 (EXTI)' },
  { id: 'ERC-008', title: 'A net joins chips with different supply voltages', ref: 'datasheets table 3-1 and 3-2 (VDD, VIN max VDD + 0.3 V)' },
  { id: 'ERC-009', title: 'A net has resistors to the supply and to the ground: voltage dividers are not computed', ref: 'A-059 (a net is a logic level, the emulator computes no currents)' },
  { id: 'ERC-010', title: 'A button, an encoder, an LED, a display or a buzzer is wired so that it does nothing', ref: 'A-059, A-060, A-062, A-063 (what the emulator makes of these parts)' },
  { id: 'ERC-011', title: 'A supply pin is not wired to its supply', ref: 'datasheet table 2-1 (VDD and VSS of the packages), A-059' },
  // found only while a board is drawn (`checkDrawing`, M31): the board runs with them, but on a bench it would not work or would not last
  { id: 'ERC-012', title: 'A terminal of a component is not wired', ref: 'the terminals of the components in the catalog (components/catalog.ts); an open input reads an undefined level (RM 7.2)' },
  { id: 'ERC-013', title: 'Two devices on one I2C bus have the same address, or two on one 1-Wire bus the same serial number', ref: 'datasheet DS18B20, 64-BIT LASERED ROM CODE (every device has a unique number); NXP UM10204 (I2C-bus specification), rev. 7, features of the bus: every device is addressed by a unique address' },
  { id: 'ERC-014', title: 'An LED or a segment of a display has no resistor', ref: 'CH32V003 datasheet table 3-1 (an I/O pin gives and takes at most 20 mA); nothing else limits the current of an LED' },
  { id: 'ERC-015', title: 'A 1-Wire line has no pull-up resistor', ref: 'datasheet DS18B20, HARDWARE CONFIGURATION (the bus needs an external pull-up of about 5 kΩ); the pull-up inside the chip has 35 to 55 kΩ (CH32V003 datasheet table 3-16)' },
  { id: 'ERC-016', title: 'RX and TX of a serial monitor are swapped', ref: 'RM chapter 12 and 7.3.2.1 (USART1_RM, the pins of the USART): a transmitter belongs to a receiver, two transmitters on one wire work against each other' },
];

/** Is this the id of a finding of the rule check? */
export function isErc(id: string): boolean {
  return id.startsWith('ERC-');
}

/** What a chip tells the rule check (`ChipContext.erc`). */
export interface ErcHooks {
  /** The configuration of pin `i` of `port` (CFGLR) changed. */
  pinConfigured(port: PortName, i: number): void;
  /** Pin `i` of `port` drives something else than before. */
  driveChanged(port: PortName, i: number): void;
  /** An EXTI line with an edge and an interrupt or event enabled listens to the pin. */
  extiEnabled(port: PortName, i: number): void;
  /** An I2C peripheral was enabled or its pins were remapped: its lines now. */
  i2cLines(pins: readonly Pin[]): void;
  /** The receiver of a peripheral (`what`, e.g. the USART RX) listens to pin `i` of `port`. */
  inputEnabled(port: PortName, i: number, what: string): void;
}

// ------------------------------------------------ static rules: one implementation for the board and for the drawing (`checkDrawing`)

/** A net as the static rules see it, whether it comes from a board that was built or from a description. */
export interface StaticNet {
  readonly name: string;
  readonly pins: ReadonlyArray<{ readonly chipId: string; readonly name: string; readonly part: PartDesc; readonly vdd: number }>;
  /** `volts`: the high level that the component drives, when it is known. */
  readonly terminals: ReadonlyArray<{ readonly component: string; readonly terminal: string; readonly volts: number | undefined }>;
  /** A pull-up resistor sits on it. */
  readonly pullUp: boolean;
}
/** SCL or SDA of an I2C device or of the scripted master. */
export interface I2cLine {
  readonly component: string;
  readonly terminal: string;
  readonly net: StaticNet;
}
export interface StaticFinding {
  readonly subject: string;
  readonly id: string;
  readonly message: string;
  /** Pins and terminals (`owner.pin`) it is about. */
  readonly refs: readonly string[];
  readonly net: StaticNet;
}

export const isI2cLine = (terminal: string): boolean => terminal === 'scl' || terminal === 'sda';

/** Highest voltage the input `name` takes (RM / datasheet: 5.5 V on a pin FT, else VDD + 0.3 V). */
function inputLimit(part: PartDesc, vdd: number, name: string): number {
  const e = part.chip.electrical;
  return e.fiveVoltTolerant.includes(name) ? e.inputMax.fiveVoltTolerant : vdd + e.inputMax.othersAboveVdd;
}

const refsOf = (net: StaticNet): string[] => [...net.pins.map((p) => `${p.chipId}.${p.name}`), ...net.terminals.map((t) => `${t.component}.${t.terminal}`)];

/** ERC-008: a net with the pins of chips whose supply voltages differ. */
export function supplyFinding(net: StaticNet): StaticFinding | null {
  const chips = net.pins.filter((p, k) => net.pins.findIndex((q) => q.chipId === p.chipId) === k);
  if (chips.length < 2 || chips.every((c) => c.vdd === chips[0]!.vdd)) return null;
  return { net, subject: `net ${net.name} supplies`, id: 'ERC-008', refs: net.pins.map((p) => `${p.chipId}.${p.name}`), message: `net "${net.name}" joins chips with different supply voltages (${chips.map((c) => `"${c.chipId}" ${c.vdd} V`).join(', ')}) without a level shifter: the higher chip drives levels the lower one may not take, the lower one may not reach the high threshold of the higher one` };
}

/** ERC-005 for a source of `volts` (`who`, a pin of the chip `source` or a component): the pins of the other chips on the net that do not take it. */
export function overvoltageFindings(net: StaticNet, volts: number, who: () => string, source: string | null): StaticFinding[] {
  return net.pins.flatMap((p) => {
    if (p.chipId === source) return [];
    const limit = inputLimit(p.part, p.vdd, p.name);
    if (volts <= limit + 1e-9) return [];
    return [{ net, subject: `net ${net.name} overvoltage`, id: 'ERC-005', refs: [`${p.chipId}.${p.name}`], message: `${who()} drives net "${net.name}" to ${volts} V, but ${p.name} of chip "${p.chipId}" (${p.part.name}, VDD ${p.vdd} V) takes at most ${Number(limit.toFixed(2))} V: the input is damaged on a real board` }];
  });
}

/** The static rules over the whole wiring, in the order of the nets and of the components. */
export function staticFindings(nets: readonly StaticNet[], lines: readonly I2cLine[]): StaticFinding[] {
  const out: StaticFinding[] = [];
  for (const net of nets) {
    const s = supplyFinding(net);
    if (s !== null) out.push(s);
    for (const t of net.terminals) if (t.volts !== undefined) out.push(...overvoltageFindings(net, t.volts, () => `component "${t.component}" (${t.volts!} V)`, null));
  }
  const reported = new Set<StaticNet>();
  for (const { component, terminal, net } of lines) {
    if (net.pullUp || reported.has(net)) continue;
    reported.add(net);
    out.push({ net, subject: `net ${net.name}`, id: 'ERC-004', refs: refsOf(net), message: `${terminal.toUpperCase()} of "${component}" (net "${net.name}") has no pull-up: an open-drain line without one never goes high. Add a component "pullup" to the net` });
  }
  return out;
}

/** What is on a net: pins of the chips and terminals of the components. */
interface Members {
  readonly pins: Array<{ readonly chip: Machine; readonly name: string }>;
  readonly terminals: Array<{ readonly component: Component; readonly terminal: string }>;
}

/** Supply voltage a component declares (`"vdd": 5` in its entry of the board), or undefined. */
const vddOf = (c: Component): number | undefined => (c as { vdd?: unknown }).vdd as number | undefined;

const isOutput = (mode: string): boolean => mode === 'output' || mode === 'output-od' || mode === 'af' || mode === 'af-od';
const strong = (state: number): boolean => state === Drive.LOW || state === Drive.HIGH;

/** Does a pull-up resistor of the board sit on the net? (The pull-up of an input pin does not count: an open-drain output has none.) */
export function hasPullUp(net: Net): boolean {
  return net.drivers.some((d) => d instanceof ConstantDriver && d.state === Drive.WHIGH);
}

class ChipErc implements ErcHooks {
  constructor(
    private readonly chip: Machine,
    private readonly nets: NetSet,
    /** Nets the static rules have reported already. */
    private readonly reported: ReadonlySet<Net>,
    private readonly board: BoardErc,
  ) {}

  /** Per pin: is a pin of another chip on its net? The wiring is fixed, so it is asked once (`driveChanged` runs at every edge of an output). */
  private readonly readers = new Map<string, boolean>();

  private hasReaders(name: string): boolean {
    let v = this.readers.get(name);
    if (v === undefined) this.readers.set(name, (v = this.board.hasOtherChips(this.chip, name)));
    return v;
  }

  private warn(subject: string, id: string, message: string): void {
    this.chip.warnings.warnAbout(subject, id, message, this.chip.config.chipId, this.chip.cpu.pc);
  }

  private get where(): string {
    return `the package ${this.chip.part.package.name} of the ${this.chip.part.name}`;
  }

  pinConfigured(port: PortName, i: number): void {
    const name = pinName([port, i]);
    const { part } = this.chip;
    const lead = part.pinOf(name);
    if (isOutput(this.chip.gpio[port].pinMode(i))) {
      if (lead === null) {
        this.warn(`${name} output`, 'ERC-001', `${name} is configured as an output, but it is not brought out in ${this.where}: it drives nothing outside the chip`);
        return;
      }
      const swio = part.chip.signals['SWIO'];
      if (swio !== undefined && lead.gpio.length > 1 && lead.gpio.includes(pinName(swio))) {
        this.warn(`pin ${lead.number}`, 'ERC-003', `${name} is an output on pin ${lead.number} (${lead.gpio.join(' + ')}), which is also the debug pin SWIO: on a real chip the output fights with the programmer, which may not connect any more`);
      }
      this.checkOpenDrain(port, i, name);
    }
    this.checkI2c([[port, i]]);
  }

  /** ERC-006: an open-drain output (also AF OD) on a net without a pull-up; the lines of the I2C peripheral have ERC-004. */
  private checkOpenDrain(port: PortName, i: number, name: string): void {
    const mode = this.chip.gpio[port].pinMode(i);
    if (mode !== 'output-od' && mode !== 'af-od') return;
    const i2c = this.chip.part.chip.peripherals.find((d) => d.type === 'i2c');
    if (i2c !== undefined && Object.values(i2c.pins).some((list) => list.some(([p, n]) => p === port && n === i))) return;
    const net = this.nets.pinNet(this.chip.config.index, name);
    if (hasPullUp(net) || this.reported.has(net)) return;
    this.warn(`net ${net.name}`, 'ERC-006', `${name} (net "${net.name}") is an open-drain output and the net has no pull-up: it can pull the line low, but nothing pulls it high. Add a component "pullup" to the net`);
  }

  driveChanged(port: PortName, i: number): void {
    const name = pinName([port, i]);
    if (this.chip.gpio[port].driverOf(i)?.state === Drive.HIGH && this.hasReaders(name)) this.board.drivesHigh(this.chip, name);
    const lead = this.chip.part.pinOf(name);
    if (lead === null || lead.gpio.length < 2) return;
    const levels = lead.gpio.map((g) => [g, this.chip.gpio[g[1] as PortName].driverOf(Number(g.slice(2)))!.state] as const).filter(([, s]) => strong(s));
    if (!levels.some(([, s]) => s !== levels[0]![1])) return;
    this.warn(
      `pin ${lead.number}`,
      'ERC-002',
      `pin ${lead.number} of ${this.where} is ${lead.gpio.join(' + ')}: ${levels.map(([g, s]) => `${g} drives ${s === Drive.HIGH ? 1 : 0}`).join(', ')}. The outputs are short-circuited inside the package; configure at most one of them as an output`,
    );
  }

  extiEnabled(port: PortName, i: number): void {
    const name = pinName([port, i]);
    if (this.chip.part.pinOf(name) === null) {
      this.warn(`${name} EXTI`, 'ERC-001', `EXTI line ${i} listens to ${name}, which is not brought out in ${this.where}: nothing outside the chip can trigger it`);
      return;
    }
    this.checkFloating(port, i, name, `EXTI line ${i}`);
  }

  inputEnabled(port: PortName, i: number, what: string): void {
    const name = pinName([port, i]);
    if (this.chip.part.pinOf(name) === null) return;
    this.checkFloating(port, i, name, what);
  }

  /** ERC-007: nothing but the pin itself is on the net (no component, no other chip), and the pin neither drives it (an output whose own edges an EXTI line may watch) nor has a pull. */
  private checkFloating(port: PortName, i: number, name: string, what: string): void {
    const mode = this.chip.gpio[port].pinMode(i);
    if (mode === 'input-pull' || isOutput(mode)) return;
    if (this.board.hasOtherSources(this.chip, name)) return;
    this.warn(`${name} floating`, 'ERC-007', `${what} listens to ${name}, but nothing drives its net: a floating input reads an undefined level. Add a component (a pull-up, a button, a generator) or connect the pin to another chip`);
  }

  i2cLines(pins: readonly Pin[]): void {
    this.checkI2c(pins);
  }

  /** The pins in `pins` that are lines of an enabled I2C peripheral and open-drain alternate functions need a pull-up. */
  private checkI2c(pins: readonly Pin[]): void {
    const active = this.chip.i2c.activePins();
    for (const p of pins) {
      const k = active.findIndex((a) => a[0] === p[0] && a[1] === p[1]);
      if (k < 0 || this.chip.gpio[p[0]].pinMode(p[1]) !== 'af-od') continue;
      const name = pinName(p);
      if (this.chip.part.pinOf(name) === null) continue; // (ERC-001 says it)
      const net = this.nets.pinNet(this.chip.config.index, name);
      if (hasPullUp(net) || this.reported.has(net)) continue;
      this.warn(`net ${net.name}`, 'ERC-004', `${k === 0 ? 'SCL' : 'SDA'} (${name}, net "${net.name}") has no pull-up: an open-drain line without one never goes high. Add a component "pullup" to the net`);
    }
  }
}

export class BoardErc {
  private readonly reported = new Set<Net>();
  private members: Map<Net, Members> | null = null;

  constructor(
    private readonly env: {
      readonly chips: readonly Machine[];
      readonly nets: NetSet;
      readonly components: readonly Component[];
      netOf(component: Component, terminal: string): Net;
      /** The terminals of a component that have a net. */
      terminalsOf(component: Component): readonly string[];
      /** Voltage of a high level that the wiring gives to a terminal (`ComponentWiring.volts`). */
      voltsOf(component: Component, terminal: string): number | undefined;
      /** Log of the findings that belong to no chip. */
      warn(subject: string, id: string, message: string): void;
    },
  ) {}

  /** Chip pins and component terminals of every net of the configuration (a pin that no net names is alone). */
  private build(): Map<Net, Members> {
    if (this.members !== null) return this.members;
    const map = new Map<Net, Members>();
    const of = (n: Net): Members => map.get(n) ?? (map.set(n, { pins: [], terminals: [] }), map.get(n)!);
    for (const chip of this.env.chips) {
      for (const [port, pins] of chip.part.chip.ports) {
        for (const k of pins) {
          const name = pinName([port, k]);
          const n = this.env.nets.assignedNet(chip.config.index, name);
          if (n !== undefined) of(n).pins.push({ chip, name });
        }
      }
    }
    for (const c of this.env.components) for (const t of this.env.terminalsOf(c)) of(this.env.netOf(c, t)).terminals.push({ component: c, terminal: t });
    return (this.members = map);
  }

  private membersOf(net: Net): Members {
    return this.build().get(net) ?? { pins: [], terminals: [] };
  }

  /** Is there anything on the net of `chip`.`name` that can drive it besides this pin? (ERC-007) */
  hasOtherSources(chip: Machine, name: string): boolean {
    const net = this.env.nets.assignedNet(chip.config.index, name);
    if (net === undefined) return false;
    const m = this.membersOf(net);
    return m.terminals.length > 0 || m.pins.some((p) => p.chip !== chip || p.name !== name);
  }

  /** Is a pin of another chip on the net of `chip`.`name`? */
  hasOtherChips(chip: Machine, name: string): boolean {
    const net = this.env.nets.assignedNet(chip.config.index, name);
    return net !== undefined && this.membersOf(net).pins.some((p) => p.chip !== chip);
  }

  private readonly described = new Map<Net, StaticNet>();

  /** The net for the static rules. The wiring is fixed, so it is made once (`drivesHigh` runs at every edge of a line between chips); the supply is read when it is asked for. */
  private describe(net: Net): StaticNet {
    let d = this.described.get(net);
    if (d !== undefined) return d;
    const m = this.membersOf(net);
    d = {
      name: net.name,
      pins: m.pins.map((p) => ({
        chipId: p.chip.config.chipId!,
        name: p.name,
        part: p.chip.part,
        get vdd(): number {
          return p.chip.vdd;
        },
      })),
      terminals: m.terminals.map((t) => ({ component: t.component.id, terminal: t.terminal, volts: vddOf(t.component) ?? this.env.voltsOf(t.component, t.terminal) })),
      pullUp: hasPullUp(net),
    };
    this.described.set(net, d);
    return d;
  }

  /** ERC-005, dynamic: pin `name` of `chip` drives a high level. */
  drivesHigh(chip: Machine, name: string): void {
    const net = this.env.nets.assignedNet(chip.config.index, name);
    if (net === undefined) return;
    for (const f of overvoltageFindings(this.describe(net), chip.vdd, () => `${name} of chip "${chip.config.chipId}" (VDD ${chip.vdd} V)`, chip.config.chipId!)) {
      chip.warnings.warnAbout(f.subject, f.id, f.message, chip.config.chipId, chip.cpu.pc);
      if (chip.config.strict === true) chip.cpu.halt(HaltReason.FAULT); // strict mode stops the board: the chip would be damaged (§6.10)
    }
  }

  /** The supply of `chip` changed (a board input): the nets between chips with different supplies and the outputs that drive a high level are looked at again. */
  vddChanged(chip: Machine): void {
    for (const [net, m] of this.build()) {
      const f = m.pins.some((p) => p.chip === chip) ? supplyFinding(this.describe(net)) : null;
      if (f !== null) this.env.warn(f.subject, f.id, f.message);
    }
    for (const [port, pins] of chip.part.chip.ports) {
      for (const k of pins) if (chip.gpio[port].driverOf(k)?.state === Drive.HIGH) this.drivesHigh(chip, pinName([port, k]));
    }
  }

  /** Static rules: the wiring as it is in the configuration. Call once, when chips and components are on their nets. */
  checkBoard(): void {
    const live = new Map<StaticNet, Net>();
    const of = (net: Net): StaticNet => {
      const d = this.describe(net);
      live.set(d, net);
      return d;
    };
    const nets = [...this.build().keys()].map(of);
    const lines = this.env.components.flatMap((c) => c.terminals.filter(isI2cLine).map((terminal): I2cLine => ({ component: c.id, terminal, net: of(this.env.netOf(c, terminal)) })));
    for (const f of staticFindings(nets, lines)) {
      if (f.id === 'ERC-004') this.reported.add(live.get(f.net)!); // (the rule of the running chip does not say it again)
      this.env.warn(f.subject, f.id, f.message);
    }
  }

  /** Let the dynamic rules watch the chips. */
  attach(): void {
    for (const c of this.env.chips) c.setErc(new ChipErc(c, this.env.nets, this.reported, this));
  }
}
