// Devices on a 1-Wire bus (faze/F15-soucastky.md, M40; A-064). `OneWireDevice` is the bus: reset and presence, the time slots of the bits and the ROM
// commands (search, read, match, skip); a device adds its function commands. `Ds18b20` is the thermometer.
//
// Sources: Dallas DS18B20, 2002 (https://user-web.icecube.wisc.edu/~kitamura/NK/Datasheets/Dallas_1Wire/DS18B20.pdf), "1-WIRE BUS SYSTEM", "TRANSACTION
// SEQUENCE", "1-WIRE SIGNALING" and the table of AC characteristics; UMW DS18B20 (www.umw-ic.com), the same chip of another maker, which asks for a longer
// reset (tRSTL at least 1 ms instead of 480 µs) and is quicker. The emulator is the original one (R9 of F15) and says when only that one would answer.
import { Drive } from '../nets/history';
import type { NetDriver } from '../nets/driver';
import { ClusterDriver } from './cluster';
import type { Behaviour, BehaviourHost } from './cluster';
import type { ComponentEnv, ComponentSpec, ComponentView } from './component';
import type { StateArchive } from '../snapshot/state';

/** Shortest reset pulse (tRSTL), of the original and of the one by UMW. */
const RESET_NS = 480_000;
const RESET_UMW_NS = 1_000_000;
/** A low level longer than any slot (tLOW0 at most 120 µs) and shorter than a reset: the program meant a reset. */
const NO_SLOT_NS = 240_000;
/** Presence pulse: tPDHIGH 15 to 60 µs after the reset, tPDLOW 60 to 240 µs long. */
const PRESENCE_WAIT_NS = 30_000;
const PRESENCE_NS = 120_000;
/** When a device looks at the line in a write slot (15 to 60 µs; the figure of the datasheet marks 30 µs as typical), and how long it holds a 0 it sends (valid for 15 µs at least). */
const SAMPLE_NS = 30_000;
const HOLD_NS = 30_000;
/** From the falling edge of a read slot to the 0 of the device. */
const ANSWER_NS = 100;

const EV_SAMPLE = 1;
const EV_DQ = 2;
const EV_PRESENT = 3;
/** Events of a device begin here. */
const EV_DEVICE = 10;

/** What the device does with the next time slot. */
const enum Mode {
  /** Not addressed: it waits for a reset. */
  IDLE = 0,
  /** Between a reset and the end of its presence pulse. */
  PRESENCE = 1,
  /** It takes bits into `shift` until there are `want` of them. */
  RECEIVE = 2,
  /** It sends the bits of `out`; behind them it sends ones. */
  SEND = 3,
  /** It says 0 while it is busy and 1 when it is done. */
  STATUS = 4,
}
/** What the bits that are being received are for. */
const enum Step {
  ROM_COMMAND = 0,
  MATCH = 1,
  SEARCH = 2,
  FUNCTION = 3,
  DATA = 4,
}

/** CRC of the ROM code and of the scratchpad: X⁸ + X⁵ + X⁴ + 1, lowest bit first ("CRC GENERATION"). */
export function crc8(bytes: readonly number[]): number {
  let crc = 0;
  for (const b of bytes) {
    let v = b;
    for (let k = 0; k < 8; k++) {
      const mix = (crc ^ v) & 1;
      crc >>= 1;
      if (mix) crc ^= 0x8c;
      v >>= 1;
    }
  }
  return crc;
}

/** Serial number (48 bits) of a device without one of its own: from its name, so it stays the same however the board changes (FNV-1a, twice). */
function serialOf(id: string): number {
  const hash = (basis: number): number => {
    let h = basis;
    for (let k = 0; k < id.length; k++) h = Math.imul(h ^ id.charCodeAt(k), 0x01000193);
    return h >>> 0;
  };
  return hash(0x811c9dc5) + (hash(0x1000193) & 0xffff) * 2 ** 32;
}
/** The number of a device of the board file (`"serial"`), also when it is not written there. */
export const oneWireSerial = (spec: ComponentSpec): number => (typeof spec['serial'] === 'number' ? spec['serial'] : serialOf(spec.id));

abstract class OneWireDevice implements Behaviour {
  readonly behaviour = true;
  readonly terminals = ['dq'] as const;
  readonly watched = ['dq'] as const;
  private readonly dq: ClusterDriver;
  /** Family, serial number (lowest byte first), CRC. */
  readonly rom: readonly number[];

  private mode: number = Mode.IDLE;
  private step: number = Step.ROM_COMMAND;
  private fallNs = 0;
  private shift = 0;
  private bits = 0;
  private want = 8;
  /** Bit of the ROM code a search or a match has come to, and what a search does next there: 0 sends the bit, 1 its complement, 2 takes the choice. */
  private romBit = 0;
  private searchPart = 0;
  private out: number[] = [];
  private outBit = 0;

  constructor(
    readonly id: string,
    readonly type: string,
    env: ComponentEnv,
    spec: ComponentSpec,
    family: number,
  ) {
    const serial = oneWireSerial(spec);
    if (!(Number.isInteger(serial) && serial >= 0 && serial < 2 ** 48)) throw new Error(`${type} "${id}": "serial" must be a whole number of at most 48 bits`);
    const code = [family, ...Array.from({ length: 6 }, (_, k) => Math.floor(serial / 2 ** (8 * k)) % 256)];
    this.rom = [...code, crc8(code)];
    this.dq = new ClusterDriver(`${id}.dq`, env.index);
  }

  // ---- the device
  /** A function command: what comes next (`receive`, `send`, `status`), or nothing. */
  protected abstract onFunction(command: number, host: BehaviourHost): void;
  /** A byte the command asked for (`receive`). */
  protected abstract onData(byte: number, host: BehaviourHost): void;
  protected abstract busy(): boolean;
  /** Does it answer an alarm search? */
  protected abstract alarm(): boolean;
  protected abstract onDeviceEvent(host: BehaviourHost, kind: number, arg: number): void;
  protected abstract visitDevice(a: StateArchive): void;
  abstract view(): ComponentView;

  protected receive(): void {
    this.expect(Step.DATA, 8);
  }
  protected send(bytes: readonly number[]): void {
    this.mode = Mode.SEND;
    this.out = [...bytes];
    this.outBit = 0;
  }
  protected status(): void {
    this.mode = Mode.STATUS;
  }

  // ---- the bus
  driver(terminal: string): NetDriver | null {
    return terminal === 'dq' ? this.dq : null;
  }
  start(): void {}

  private expect(step: number, bits: number): void {
    this.mode = Mode.RECEIVE;
    this.step = step;
    this.shift = 0;
    this.bits = 0;
    this.want = bits;
  }

  /** The bit the device sends in the slot that begins, or null: it takes one. */
  private nextOut(): 0 | 1 | null {
    if (this.mode === Mode.SEND) {
      const b = this.out[this.outBit >> 3];
      const bit = b === undefined ? 1 : (((b >> (this.outBit & 7)) & 1) as 0 | 1);
      if (b !== undefined) this.outBit++;
      return bit;
    }
    if (this.mode === Mode.STATUS) return this.busy() ? 0 : 1;
    if (this.mode === Mode.RECEIVE && this.step === Step.SEARCH && this.searchPart < 2) {
      const bit = this.romAt(this.romBit) ^ this.searchPart;
      this.searchPart++;
      return bit as 0 | 1;
    }
    return null;
  }
  private romAt(k: number): number {
    return (this.rom[k >> 3]! >> (k & 7)) & 1;
  }

  onNetChange(host: BehaviourHost, _terminal: string, level: 0 | 1): void {
    const t = host.timeNs;
    if (level === 0) {
      this.fallNs = t;
      if (this.mode === Mode.IDLE || this.mode === Mode.PRESENCE) return;
      const bit = this.nextOut();
      if (bit === null) host.schedule(t + SAMPLE_NS, EV_SAMPLE);
      else if (bit === 0) {
        host.schedule(t + ANSWER_NS, EV_DQ, Drive.LOW);
        host.schedule(t + HOLD_NS, EV_DQ, Drive.Z);
      }
      return;
    }
    const low = t - this.fallNs;
    if (low < RESET_NS) {
      if (low >= NO_SLOT_NS) host.warn('W-1WIRE-RESET', `${this.id}: a low pulse of ${Math.round(low / 1000)} µs is too short for a reset of the bus (at least ${RESET_NS / 1000} µs): the device does not answer`, this.id);
      return;
    }
    if (low < RESET_UMW_NS) host.warn('W-1WIRE-RESET', `${this.id}: the reset of the bus is ${Math.round(low / 1000)} µs long. That is enough for the original DS18B20 (${RESET_NS / 1000} µs), but the one made by UMW needs at least ${RESET_UMW_NS / 1000} µs and may not answer`, this.id);
    this.mode = Mode.PRESENCE;
    host.schedule(t + PRESENCE_WAIT_NS, EV_DQ, Drive.LOW);
    host.schedule(t + PRESENCE_WAIT_NS + PRESENCE_NS, EV_PRESENT);
  }

  onEvent(host: BehaviourHost, kind: number, arg: number): void {
    switch (kind) {
      case EV_DQ:
        host.drive('dq', arg);
        return;
      case EV_PRESENT:
        host.drive('dq', Drive.Z);
        this.expect(Step.ROM_COMMAND, 8);
        return;
      case EV_SAMPLE:
        // (a reset may have come in between)
        if (this.mode === Mode.RECEIVE) this.take(host, host.level('dq'));
        return;
      default:
        this.onDeviceEvent(host, kind, arg);
    }
  }

  private take(host: BehaviourHost, bit: 0 | 1): void {
    if (this.step === Step.MATCH || this.step === Step.SEARCH) {
      if (bit !== this.romAt(this.romBit)) {
        this.mode = Mode.IDLE; // another device is meant
        return;
      }
      this.searchPart = 0;
      if (++this.romBit < 64) return;
      // "after every ROM search the bus master must return to step 1": only a match goes on
      if (this.step === Step.MATCH) this.expect(Step.FUNCTION, 8);
      else this.mode = Mode.IDLE;
      return;
    }
    this.shift |= bit << this.bits;
    if (++this.bits < this.want) return;
    const byte = this.shift;
    const step = this.step;
    this.mode = Mode.IDLE; // unless the command goes on
    if (step === Step.DATA) this.onData(byte, host);
    else if (step === Step.FUNCTION) this.onFunction(byte, host);
    else this.onRom(byte);
  }

  /** "ROM COMMANDS" */
  private onRom(command: number): void {
    switch (command) {
      case 0x33: // read ROM
        return this.send(this.rom);
      case 0x55: // match ROM
        this.romBit = 0;
        return this.expect(Step.MATCH, 64);
      case 0xcc: // skip ROM
        return this.expect(Step.FUNCTION, 8);
      case 0xec: // alarm search: a search that only a device with an alarm takes part in
      case 0xf0: // search ROM
        if (command === 0xec && !this.alarm()) return;
        this.romBit = 0;
        this.searchPart = 0;
        this.expect(Step.SEARCH, 64);
    }
  }

  /** A 0 comes right after the beginning of a slot in which the device sends; otherwise nothing before the wait in front of the presence pulse. */
  reactionNs(): number {
    return this.mode === Mode.SEND || this.mode === Mode.STATUS || (this.mode === Mode.RECEIVE && this.step === Step.SEARCH) ? ANSWER_NS : PRESENCE_WAIT_NS;
  }

  visitState(a: StateArchive): void {
    this.mode = a.num('mode', this.mode);
    this.step = a.num('step', this.step);
    this.fallNs = a.num('fallNs', this.fallNs);
    this.shift = a.num('shift', this.shift);
    this.bits = a.num('bits', this.bits);
    this.want = a.num('want', this.want);
    this.romBit = a.num('romBit', this.romBit);
    this.searchPart = a.num('searchPart', this.searchPart);
    this.outBit = a.num('outBit', this.outBit);
    this.out = a.byteList('out', this.out);
    a.part('device', { visitState: (x) => this.visitDevice(x) });
  }
}

const EV_CONVERTED = EV_DEVICE;
const EV_COPIED = EV_DEVICE + 1;
/** The value `temperature` of `setDeviceValue`: sixteenths of a degree above −55 °C. */
const EV_TEMPERATURE = 100;
export const DS18B20_MIN = -55;
export const DS18B20_MAX = 125;
/** tCONV at 12 bits; every bit less halves it. */
const CONVERSION_NS = 750_000_000;
/** twr, the longest. */
const COPY_NS = 10_000_000;

/**
 * Thermometer DS18B20: `temperature` (°C, −55 to 125), `resolution` (9 to 12 bits, what its EEPROM holds at the start), `serial` (48 bits). It has a supply
 * of its own (R8 of F15); power from the data line is not emulated.
 */
export class Ds18b20 extends OneWireDevice {
  /** The temperature around it, sixteenths of a degree. */
  private actual: number;
  /** Temperature register: +85 °C until the first conversion is done. */
  private reading = 85 * 16;
  /** TH, TL, configuration: in the scratchpad and in the EEPROM. */
  private readonly regs: Uint8Array;
  private readonly eeprom: Uint8Array;
  private converting = false;
  private copying = false;
  private wanted = 0;

  constructor(id: string, env: ComponentEnv, spec: ComponentSpec) {
    super(id, 'ds18b20', env, spec, 0x28);
    const t = spec['temperature'] ?? 25;
    if (typeof t !== 'number' || !(t >= DS18B20_MIN && t <= DS18B20_MAX)) throw new Error(`ds18b20 "${id}": "temperature" must be between ${DS18B20_MIN} and ${DS18B20_MAX}`);
    const bits = spec['resolution'] ?? 12;
    if (typeof bits !== 'number' || ![9, 10, 11, 12].includes(bits)) throw new Error(`ds18b20 "${id}": "resolution" must be 9, 10, 11 or 12`);
    this.actual = Math.round(t * 16);
    // (TH and TL of a new chip: the datasheet says only that they come from the EEPROM)
    this.eeprom = Uint8Array.of(75, 70, ((bits - 9) << 5) | 0x1f);
    this.regs = this.eeprom.slice();
  }

  valueIndex(name: string): number {
    return name === 'temperature' ? 0 : -1;
  }
  private get resolution(): number {
    return 9 + ((this.regs[2]! >> 5) & 3);
  }
  protected busy(): boolean {
    return this.converting || this.copying;
  }
  /** "OPERATION — ALARM SIGNALING": the whole degrees of the last conversion against TH and TL. */
  protected alarm(): boolean {
    const whole = this.reading >> 4;
    const signed = (b: number): number => (b << 24) >> 24;
    return whole >= signed(this.regs[0]!) || whole <= signed(this.regs[1]!);
  }

  scratchpad(): number[] {
    const bytes = [this.reading & 0xff, (this.reading >> 8) & 0xff, this.regs[0]!, this.regs[1]!, this.regs[2]!, 0xff, 0x0c, 0x10];
    return [...bytes, crc8(bytes)];
  }

  /** "DS18B20 FUNCTION COMMANDS" */
  protected onFunction(command: number, host: BehaviourHost): void {
    switch (command) {
      case 0x44: // convert T
        if (!this.converting) {
          this.converting = true;
          host.schedule(host.timeNs + CONVERSION_NS / 2 ** (12 - this.resolution), EV_CONVERTED);
        }
        return this.status();
      case 0x4e: // write scratchpad: TH, TL, configuration
        this.wanted = 0;
        return this.receive();
      case 0xbe: // read scratchpad
        return this.send(this.scratchpad());
      case 0x48: // copy scratchpad
        this.eeprom.set(this.regs);
        this.copying = true;
        host.schedule(host.timeNs + COPY_NS, EV_COPIED);
        return this.status();
      case 0xb8: // recall E²
        this.regs.set(this.eeprom);
        return this.status();
      case 0xb4: // read power supply: 1, it has its own
        return this.send([]);
    }
  }
  protected onData(byte: number): void {
    // bits 0 to 4 and 7 of the configuration cannot be written ("CONFIGURATION REGISTER")
    this.regs[this.wanted] = this.wanted === 2 ? (byte & 0x60) | 0x1f : byte;
    if (++this.wanted < 3) this.receive();
  }
  protected onDeviceEvent(_host: BehaviourHost, kind: number, arg: number): void {
    if (kind === EV_TEMPERATURE) this.actual = Math.max(DS18B20_MIN * 16, Math.min(DS18B20_MAX * 16, arg + DS18B20_MIN * 16));
    else if (kind === EV_COPIED) this.copying = false;
    else if (kind === EV_CONVERTED) {
      this.converting = false;
      // the bits a lower resolution leaves out are undefined; here they are 0
      const step = 2 ** (12 - this.resolution);
      this.reading = Math.floor(this.actual / step) * step;
    }
  }

  view(): ComponentView {
    return { id: this.id, type: this.type, props: { temperature: this.actual / 16, serial: [...this.rom.slice(1, 7)].reverse().map((b) => b.toString(16).padStart(2, '0')).join('') } };
  }
  protected visitDevice(a: StateArchive): void {
    this.actual = a.num('actual', this.actual);
    this.reading = a.num('reading', this.reading);
    a.u8s('regs', this.regs);
    a.u8s('eeprom', this.eeprom);
    this.converting = a.bool('converting', this.converting);
    this.copying = a.bool('copying', this.copying);
    this.wanted = a.num('wanted', this.wanted);
  }
}
