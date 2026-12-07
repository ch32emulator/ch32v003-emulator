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
import type { Pin, PortName } from '../chips';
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
}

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
  ) {}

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
    }
    this.checkI2c([[port, i]]);
  }

  driveChanged(port: PortName, i: number): void {
    const lead = this.chip.part.pinOf(pinName([port, i]));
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
    if (this.chip.part.pinOf(name) !== null) return;
    this.warn(`${name} EXTI`, 'ERC-001', `EXTI line ${i} listens to ${name}, which is not brought out in ${this.where}: nothing outside the chip can trigger it`);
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

  constructor(
    private readonly env: {
      readonly chips: readonly Machine[];
      readonly nets: NetSet;
      readonly components: readonly Component[];
      netOf(component: Component, terminal: string): Net;
      /** Log of the findings that belong to no chip. */
      warn(subject: string, id: string, message: string): void;
    },
  ) {}

  /** Static rules: the wiring as it is in the configuration. Call once, when chips and components are on their nets. */
  checkBoard(): void {
    for (const c of this.env.components) {
      for (const t of c.terminals) {
        if (t !== 'scl' && t !== 'sda') continue; // the terminals of the I2C devices and of the scripted master
        const net = this.env.netOf(c, t);
        if (hasPullUp(net) || this.reported.has(net)) continue;
        this.reported.add(net);
        this.env.warn(`net ${net.name}`, 'ERC-004', `${t.toUpperCase()} of "${c.id}" (net "${net.name}") has no pull-up: an open-drain line without one never goes high. Add a component "pullup" to the net`);
      }
    }
  }

  /** Let the dynamic rules watch the chips. */
  attach(): void {
    for (const c of this.env.chips) c.setErc(new ChipErc(c, this.env.nets, this.reported));
  }
}
