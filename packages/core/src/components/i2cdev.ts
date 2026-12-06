// I2C devices as components with behaviour (ZADANI.md §8.5, M13; Q-013): a generic device with a register map and value sources, the
// EEPROM 24C02, the OLED controller SSD1306 and a scripted bus master (the counterpart of a chip that is an I2C slave). They are exact at the
// level of the pins: they watch SDA / SCL, sample SDA at the rising edge of SCL and change SDA a hold time after the falling edge
// (`holdNs`, I2C t_HD;DAT), never while SCL is high (except START / STOP of the master). A device may stretch the clock after each byte
// (`stretchNs`). Protocol details of the devices: docs/DEVICES.md; what the datasheets leave open: docs/ASSUMPTIONS.md A-043.
import { Drive } from '../nets/history';
import type { NetDriver } from '../nets/driver';
import { ClusterDriver } from './cluster';
import type { Behaviour, BehaviourHost } from './cluster';
import type { ComponentEnv, ComponentSpec, ComponentView } from './component';
import { Ssd1306Core, panelHeight } from './ssd1306';
import type { StateArchive } from '../snapshot/state';

/** Events of the device base (subclasses use kinds ≥ 10, inputs from the UI ≥ 100). */
const EV_SDA = 1;
const EV_SCL = 2;

function num(spec: ComponentSpec, key: string, fallback: number): number {
  const v = spec[key];
  if (v === undefined) return fallback;
  if (typeof v !== 'number' || !Number.isFinite(v)) throw new Error(`component "${spec.id}": "${key}" must be a number`);
  return v;
}

/** A byte list from `board.json`: an array of numbers or a hex string ("a0 ff 01"). */
function bytes(spec: ComponentSpec, key: string): number[] {
  const v = spec[key];
  if (v === undefined) return [];
  if (typeof v === 'string') return v.split(/[\s,]+/).filter((x) => x !== '').map((x) => parseInt(x, 16) & 0xff);
  if (Array.isArray(v)) return v.map((x) => Number(x) & 0xff);
  throw new Error(`component "${spec.id}": "${key}" must be an array of bytes or a hex string`);
}

interface BaseState {
  ph: number;
  bit: number;
  shift: number;
  read: boolean;
  ackNow: boolean;
  tx: number;
  nack: boolean;
  scl: number;
  sda: number;
  sdaLow: boolean;
}

const enum P {
  IDLE = 0,
  ADDR = 1,
  RX = 2,
  TX = 3,
  IGNORE = 4,
}

/** The bit-level slave protocol shared by the devices; subclasses answer at the level of bytes. */
abstract class I2cSlaveDevice implements Behaviour {
  readonly behaviour = true;
  readonly terminals = ['scl', 'sda'] as const;
  readonly watched = ['scl', 'sda'] as const;
  private readonly sdaDrv: ClusterDriver;
  private readonly sclDrv: ClusterDriver;
  readonly holdNs: number;
  readonly stretchNs: number;
  protected b: BaseState = { ph: P.IDLE, bit: 0, shift: 0, read: false, ackNow: false, tx: 0, nack: false, scl: 1, sda: 1, sdaLow: false };

  constructor(
    readonly id: string,
    readonly type: string,
    env: ComponentEnv,
    spec: ComponentSpec,
  ) {
    this.sdaDrv = new ClusterDriver(`${id}.sda`, env.index);
    this.sclDrv = new ClusterDriver(`${id}.scl`, env.index);
    this.holdNs = num(spec, 'holdNs', 50);
    this.stretchNs = num(spec, 'stretchNs', 0);
    if (!(Number.isInteger(this.holdNs) && this.holdNs >= 1)) throw new Error(`${type} "${id}": holdNs must be an integer ≥ 1`);
    if (!(Number.isInteger(this.stretchNs) && this.stretchNs >= 0)) throw new Error(`${type} "${id}": stretchNs must be an integer ≥ 0`);
  }

  // ---- the byte level, implemented by the devices
  /** Does the device answer this 7-bit address (with R/W `read`) now? */
  protected abstract matches(addr7: number, read: boolean, host: BehaviourHost): boolean;
  /** Addressed (after its ACK). */
  protected onAddressed(_read: boolean, _host: BehaviourHost): void {}
  /** A byte written by the master; true = ACK. */
  protected abstract onWrite(b: number, host: BehaviourHost): boolean;
  /** The next byte the master reads. */
  protected abstract onRead(host: BehaviourHost): number;
  /** STOP after the device was addressed. */
  protected onStop(_host: BehaviourHost): void {}
  protected onDeviceEvent(_host: BehaviourHost, _kind: number, _arg: number): void {}
  /** State of the device above the bit level. */
  protected abstract visitDevice(a: StateArchive): void;
  abstract view(): ComponentView;

  driver(terminal: string): NetDriver | null {
    return terminal === 'sda' ? this.sdaDrv : terminal === 'scl' ? this.sclDrv : null;
  }

  start(host: BehaviourHost): void {
    this.b.scl = host.level('scl');
    this.b.sda = host.level('sda');
  }

  private sdaAfterHold(host: BehaviourHost, low: boolean): void {
    host.schedule(host.timeNs + this.holdNs, EV_SDA, low ? 0 : 1);
  }

  onNetChange(host: BehaviourHost, terminal: string, level: 0 | 1): void {
    const b = this.b;
    if (terminal === 'sda') {
      const was = b.sda;
      b.sda = level;
      if (b.scl === 1 && was !== level) {
        if (level === 0) this.onStartCond(host);
        else this.onStopCond(host);
      }
      return;
    }
    if (level === b.scl) return;
    b.scl = level;
    if (level === 1) this.onRise();
    else this.onFall(host);
  }

  private onStartCond(host: BehaviourHost): void {
    const b = this.b;
    if (b.sdaLow) this.sdaAfterHold(host, false);
    b.ph = P.ADDR;
    b.bit = 0;
    b.shift = 0;
    b.ackNow = false;
    b.nack = false;
  }

  private onStopCond(host: BehaviourHost): void {
    const b = this.b;
    const addressed = b.ph === P.RX || b.ph === P.TX;
    if (b.sdaLow) this.sdaAfterHold(host, false);
    b.ph = P.IDLE;
    b.bit = 0;
    if (addressed) this.onStop(host);
  }

  private onRise(): void {
    const b = this.b;
    if (b.ph === P.IDLE || b.ph === P.IGNORE) return;
    b.bit++;
    if (b.bit <= 8) {
      if (b.ph !== P.TX) b.shift = ((b.shift << 1) | b.sda) & 0xff;
    } else if (b.ph === P.TX) b.nack = b.sda === 1;
  }

  private onFall(host: BehaviourHost): void {
    const b = this.b;
    if (b.ph === P.IDLE || b.ph === P.IGNORE) return;
    if (b.bit === 8) {
      if (b.ph === P.ADDR) {
        const read = (b.shift & 1) === 1;
        if (!this.matches(b.shift >>> 1, read, host)) {
          b.ph = P.IGNORE;
          return;
        }
        b.read = read;
        b.ackNow = true;
        this.sdaAfterHold(host, true);
      } else if (b.ph === P.RX) {
        b.ackNow = this.onWrite(b.shift, host);
        if (b.ackNow) this.sdaAfterHold(host, true);
      } else {
        this.sdaAfterHold(host, false); // the master acknowledges
      }
      return;
    }
    if (b.bit === 9) {
      b.bit = 0;
      const acked = b.ackNow;
      b.ackNow = false;
      if (b.ph === P.ADDR) {
        b.ph = b.read ? P.TX : P.RX;
        this.onAddressed(b.read, host);
      } else if (b.ph === P.TX && b.nack) {
        b.ph = P.IGNORE; // the master ends the read
        if (b.sdaLow) this.sdaAfterHold(host, false);
        return;
      }
      if (b.ph === P.TX) {
        b.tx = this.onRead(host) & 0xff;
        this.sdaAfterHold(host, (b.tx & 0x80) === 0);
      } else if (acked) this.sdaAfterHold(host, false);
      if (this.stretchNs > 0) {
        host.schedule(host.timeNs + this.holdNs, EV_SCL, 0);
        host.schedule(host.timeNs + this.holdNs + this.stretchNs, EV_SCL, 1);
      }
      return;
    }
    if (b.ph === P.TX && b.bit >= 1 && b.bit <= 7) this.sdaAfterHold(host, ((b.tx >>> (7 - b.bit)) & 1) === 0);
  }

  onEvent(host: BehaviourHost, kind: number, arg: number): void {
    if (kind === EV_SDA) {
      this.b.sdaLow = arg === 0;
      host.drive('sda', arg === 0 ? Drive.LOW : Drive.Z);
      return;
    }
    if (kind === EV_SCL) {
      host.drive('scl', arg === 0 ? Drive.LOW : Drive.Z);
      return;
    }
    this.onDeviceEvent(host, kind, arg);
  }

  reactionNs(): number {
    return this.holdNs;
  }

  visitState(a: StateArchive): void {
    const b = this.b;
    b.shift = a.num('shift', b.shift);
    b.tx = a.num('tx', b.tx);
    b.ph = a.i8('ph', b.ph);
    b.bit = a.i8('bit', b.bit);
    b.scl = a.i8('scl', b.scl);
    b.sda = a.i8('sda', b.sda);
    b.read = a.bool('read', b.read);
    b.ackNow = a.bool('ackNow', b.ackNow);
    b.nack = a.bool('nack', b.nack);
    b.sdaLow = a.bool('sdaLow', b.sdaLow);
    a.part('device', { visitState: (x) => this.visitDevice(x) });
  }
}

// ----------------------------------------------------------------------------------- generic device

interface ValueSource {
  readonly name: string;
  readonly reg: number;
  readonly bytes: number;
  readonly msbFirst: boolean;
}

/**
 * Generic I2C device with a register map (a replacement of sensors): `address` (7 bit), `size` (registers, ≤ 256), `registers` (initial
 * values: an object "0x10": 0x55 or a byte list from 0), `autoIncrement` (default true), `values`: value sources
 * `[{ "name": "temp", "reg": 16, "bytes": 2, "value": 1234, "order": "msb" }]` whose registers the UI sets through the input journal
 * (`Board.setDeviceValue`). Protocol: the first byte written after the address is the register pointer, the following ones are stored
 * from it on; a read returns the registers from the pointer on.
 */
export class I2cGenericDevice extends I2cSlaveDevice {
  readonly address: number;
  private readonly size: number;
  private readonly autoInc: boolean;
  readonly values: readonly ValueSource[];
  private regs: number[];
  private ptr = 0;
  private first = true;
  private current: number[];

  constructor(id: string, env: ComponentEnv, spec: ComponentSpec) {
    super(id, 'i2c-device', env, spec);
    this.address = num(spec, 'address', 0x40);
    if (!(Number.isInteger(this.address) && this.address >= 0x08 && this.address <= 0x77)) throw new Error(`i2c-device "${id}": address must be a 7-bit address 0x08…0x77`);
    this.size = num(spec, 'size', 256);
    if (!(Number.isInteger(this.size) && this.size >= 1 && this.size <= 256)) throw new Error(`i2c-device "${id}": size must be 1…256`);
    this.autoInc = spec['autoIncrement'] !== false;
    this.regs = new Array<number>(this.size).fill(0);
    const r = spec['registers'];
    if (Array.isArray(r)) r.forEach((v, i) => (this.regs[i % this.size] = Number(v) & 0xff));
    else if (typeof r === 'object' && r !== null) for (const [k, v] of Object.entries(r as Record<string, unknown>)) this.regs[Number(k) % this.size] = Number(v) & 0xff;
    const vs = (spec['values'] as Array<Record<string, unknown>> | undefined) ?? [];
    if (!Array.isArray(vs)) throw new Error(`i2c-device "${id}": values must be an array`);
    this.values = vs.map((v) => {
      const name = String(v['name'] ?? '');
      const reg = Number(v['reg']);
      const n = v['bytes'] === undefined ? 1 : Number(v['bytes']);
      if (name === '' || !(reg >= 0 && reg < this.size) || !(n >= 1 && n <= 4)) throw new Error(`i2c-device "${id}": a value needs "name", "reg" < size and "bytes" 1…4`);
      return { name, reg, bytes: n, msbFirst: v['order'] !== 'lsb' };
    });
    this.current = this.values.map((v, k) => {
      const x = Number(vs[k]!['value'] ?? 0);
      this.store(v, x);
      return x;
    });
  }

  private store(v: ValueSource, x: number): void {
    for (let k = 0; k < v.bytes; k++) {
      const shift = 8 * (v.msbFirst ? v.bytes - 1 - k : k);
      this.regs[(v.reg + k) % this.size] = Math.floor(x / 2 ** shift) & 0xff;
    }
  }

  /** Index of a value source by name (−1: none). */
  valueIndex(name: string): number {
    return this.values.findIndex((v) => v.name === name);
  }

  protected matches(addr7: number): boolean {
    return addr7 === this.address;
  }
  protected override onAddressed(read: boolean): void {
    if (!read) this.first = true;
  }
  protected onWrite(b: number): boolean {
    if (this.first) {
      this.first = false;
      this.ptr = b % this.size;
      return true;
    }
    this.regs[this.ptr] = b;
    if (this.autoInc) this.ptr = (this.ptr + 1) % this.size;
    return true;
  }
  protected onRead(): number {
    const v = this.regs[this.ptr]!;
    if (this.autoInc) this.ptr = (this.ptr + 1) % this.size;
    return v;
  }
  protected override onDeviceEvent(_host: BehaviourHost, kind: number, arg: number): void {
    // an input from the UI: value source `kind - 100` gets `arg`
    const k = kind - 100;
    if (k >= 0 && k < this.values.length) {
      this.current[k] = arg;
      this.store(this.values[k]!, arg);
    }
  }
  /** Register `r` (tests, UI). */
  register(r: number): number {
    return this.regs[r % this.size]!;
  }
  view(): ComponentView {
    const props: Record<string, string | number | boolean> = { address: this.address };
    this.values.forEach((v, k) => (props[`value:${v.name}`] = this.current[k]!));
    return { id: this.id, type: this.type, props };
  }
  protected visitDevice(a: StateArchive): void {
    a.u8s('regs', this.regs);
    a.f64s('current', this.current);
    this.ptr = a.num('ptr', this.ptr);
    this.first = a.bool('first', this.first);
  }
}

// ------------------------------------------------------------------------------------------- 24C02

/**
 * EEPROM 24C02 (2 Kbit = 256 × 8, page 8 bytes; Microchip 24AA02/24LC02B datasheet: byte write, page write, current address read, random
 * read, sequential read; the write cycle t_WR during which the device does not acknowledge its address, "ACK polling"). `address`
 * (default 0x50 = 1010 A2 A1 A0 with the address pins at 0), `writeCycleNs` (default 5 ms), `data` (initial content, default 0xFF).
 */
export class Eeprom24c02 extends I2cSlaveDevice {
  readonly address: number;
  private readonly twr: number;
  private mem: number[];
  private ptr = 0;
  private first = true;
  /** Bytes of a write in progress (address, value), written at the STOP. */
  private pending: number[] = [];
  /** End of the write cycle (board time); the device ignores its address before it. */
  private busyUntil = 0;
  writes = 0;

  constructor(id: string, env: ComponentEnv, spec: ComponentSpec) {
    super(id, 'eeprom-24c02', env, spec);
    this.address = num(spec, 'address', 0x50);
    if ((this.address & 0x78) !== 0x50) throw new Error(`eeprom-24c02 "${id}": the address is 0x50…0x57 (1010 A2 A1 A0)`);
    this.twr = num(spec, 'writeCycleNs', 5_000_000);
    this.mem = new Array<number>(256).fill(0xff);
    bytes(spec, 'data').forEach((v, i) => {
      if (i < 256) this.mem[i] = v;
    });
  }

  protected matches(addr7: number, _read: boolean, host: BehaviourHost): boolean {
    return addr7 === this.address && host.timeNs >= this.busyUntil;
  }
  protected override onAddressed(read: boolean): void {
    if (!read) {
      this.first = true;
      this.pending = [];
    }
  }
  protected onWrite(b: number): boolean {
    if (this.first) {
      this.first = false;
      this.ptr = b;
      return true;
    }
    this.pending.push(this.ptr, b);
    // page write: the address wraps within the page of 8 bytes
    this.ptr = (this.ptr & 0xf8) | ((this.ptr + 1) & 7);
    return true;
  }
  protected onRead(): number {
    const v = this.mem[this.ptr]!;
    this.ptr = (this.ptr + 1) & 0xff;
    return v;
  }
  protected override onStop(host: BehaviourHost): void {
    if (this.pending.length === 0) return;
    for (let k = 0; k < this.pending.length; k += 2) this.mem[this.pending[k]!] = this.pending[k + 1]!;
    this.pending = [];
    this.writes++;
    this.busyUntil = host.timeNs + this.twr;
  }
  /** Byte `a` of the memory (tests, UI). */
  byte(a: number): number {
    return this.mem[a & 0xff]!;
  }
  view(): ComponentView {
    return { id: this.id, type: this.type, props: { address: this.address, writes: this.writes } };
  }
  protected visitDevice(a: StateArchive): void {
    this.ptr = a.num('ptr', this.ptr);
    this.busyUntil = a.num('busyUntil', this.busyUntil);
    this.writes = a.num('writes', this.writes);
    this.first = a.bool('first', this.first);
    this.pending = a.byteList('pending', this.pending);
    a.u8s('mem', this.mem);
  }
}

// ----------------------------------------------------------------------------------- SSD1306 (I2C)

/**
 * OLED controller SSD1306 on I2C (datasheet 8.1.5): `address` 0x3C (default) or 0x3D. After the address a control byte (Co, D/C#): with
 * Co = 0 all following bytes are commands (D/C# = 0) or display data (D/C# = 1); with Co = 1 one byte follows, then a control byte again.
 */
export class Ssd1306I2c extends I2cSlaveDevice {
  readonly address: number;
  readonly core: Ssd1306Core;
  private ctl = 0;
  private expectCtl = true;
  private reported: number[] = [];

  constructor(id: string, env: ComponentEnv, spec: ComponentSpec) {
    super(id, 'ssd1306-i2c', env, spec);
    this.core = new Ssd1306Core(panelHeight(spec));
    this.address = num(spec, 'address', 0x3c);
    if (this.address !== 0x3c && this.address !== 0x3d) throw new Error(`ssd1306-i2c "${id}": address must be 0x3C or 0x3D`);
  }
  protected matches(addr7: number): boolean {
    return addr7 === this.address;
  }
  protected override onAddressed(read: boolean): void {
    if (!read) this.expectCtl = true;
  }
  protected onWrite(b: number, host: BehaviourHost): boolean {
    if (this.expectCtl) {
      this.ctl = b;
      this.expectCtl = false;
      return true;
    }
    if ((this.ctl & 0x40) !== 0) this.core.data(b);
    else {
      this.core.command(b);
      for (const c of this.core.unsupported) {
        if (this.reported.includes(c)) continue;
        this.reported.push(c);
        host.warn('W-SSD1306', `${this.id}: command 0x${c.toString(16)} (scrolling) is not emulated`);
      }
    }
    if ((this.ctl & 0x80) !== 0) this.expectCtl = true;
    return true;
  }
  protected onRead(): number {
    return this.core.on ? 0x00 : 0x40; // status: D6 = display off (datasheet 8.1.5.2)
  }
  view(): ComponentView {
    return { id: this.id, type: this.type, props: { address: this.address, ...this.core.viewProps() } };
  }
  protected visitDevice(a: StateArchive): void {
    this.ctl = a.num('ctl', this.ctl);
    this.expectCtl = a.bool('expectCtl', this.expectCtl);
    a.part('core', this.core);
    this.reported = a.list('reported', this.reported);
  }
}

// ------------------------------------------------------------------------------------ scripted master

interface MasterOp {
  readonly address: number;
  readonly write: readonly number[];
  readonly read: number;
  readonly delayNs: number;
}

/** Result of one transaction of the scripted master. */
export interface MasterResult {
  readonly address: number;
  /** The address (and every written byte) was acknowledged. */
  acked: boolean;
  read: number[];
}

const enum MP {
  IDLE = 0,
  START = 1,
  BIT_LOW = 2,
  RISE = 3,
  HIGH = 4,
  STOP_RISE = 5,
  STOP_SDA = 6,
  RS_RISE = 7,
  RS_SDA = 8,
  NEXT = 9,
}

interface MasterState {
  ph: number;
  op: number;
  /** Position in the byte list of the transaction: −1 the write address, 0… written bytes, then the read address, then read bytes. */
  pos: number;
  bit: number;
  byte: number;
  tx: boolean;
  ack: boolean;
  waitScl: boolean;
  resume: number;
  results: MasterResult[];
}

/**
 * A scripted I2C bus master (the counterpart of a chip that is an I2C slave, `examples/i2c_slave`): `clockHz` (default 100 kHz), `startNs`
 * (the first transaction, default 1 ms), `script`: `[{ "address": 9, "write": [0, 1], "read": 2, "delayNs": 100000 }, …]` (a write, a read
 * with a repeated START, or both); `repeat` repeats the script. It respects clock stretching of the slave and records what it read
 * (`results`, the UI shows the last one).
 */
export class I2cMaster implements Behaviour {
  readonly behaviour = true;
  readonly type = 'i2c-master';
  readonly terminals = ['scl', 'sda'] as const;
  readonly watched = ['scl', 'sda'] as const;
  private readonly sdaDrv: ClusterDriver;
  private readonly sclDrv: ClusterDriver;
  private readonly half: number;
  private readonly startNs: number;
  private readonly ops: MasterOp[];
  private readonly repeat: boolean;
  private s: MasterState = { ph: MP.IDLE, op: 0, pos: -1, bit: 0, byte: 0, tx: true, ack: false, waitScl: false, resume: 0, results: [] };

  constructor(
    readonly id: string,
    env: ComponentEnv,
    spec: ComponentSpec,
  ) {
    this.sdaDrv = new ClusterDriver(`${id}.sda`, env.index);
    this.sclDrv = new ClusterDriver(`${id}.scl`, env.index);
    const hz = num(spec, 'clockHz', 100_000);
    if (!(hz >= 1000 && hz <= 1_000_000)) throw new Error(`i2c-master "${id}": clockHz must be 1 kHz … 1 MHz`);
    this.half = Math.max(1, Math.round(1e9 / hz / 2));
    this.startNs = num(spec, 'startNs', 1_000_000);
    this.repeat = spec['repeat'] === true;
    const script = (spec['script'] as Array<Record<string, unknown>> | undefined) ?? [];
    if (!Array.isArray(script) || script.length === 0) throw new Error(`i2c-master "${id}": a non-empty "script" is required`);
    this.ops = script.map((o) => ({
      address: Number(o['address']) & 0x7f,
      write: Array.isArray(o['write']) ? (o['write'] as unknown[]).map((x) => Number(x) & 0xff) : [],
      read: o['read'] === undefined ? 0 : Number(o['read']),
      delayNs: o['delayNs'] === undefined ? 100_000 : Number(o['delayNs']),
    }));
  }

  driver(terminal: string): NetDriver | null {
    return terminal === 'sda' ? this.sdaDrv : terminal === 'scl' ? this.sclDrv : null;
  }

  /** What the master read and whether it was acknowledged, per transaction so far. */
  get results(): readonly MasterResult[] {
    return this.s.results;
  }

  start(host: BehaviourHost): void {
    host.schedule(Math.max(host.timeNs, this.startNs), MP.START, 0);
  }

  onNetChange(host: BehaviourHost, terminal: string, level: 0 | 1): void {
    // a stretched clock: the high period begins when SCL is seen high
    if (terminal === 'scl' && level === 1 && this.s.waitScl) {
      this.s.waitScl = false;
      host.schedule(host.timeNs + 1, MP.HIGH, this.s.resume);
    }
  }

  reactionNs(terminal: string): number {
    // SDA is sampled only at the master's own clock edges; only while it waits for a stretched SCL does a rising SCL start its high period
    // (1 ns later); otherwise a change of SCL changes nothing before the master's next own event
    return terminal === 'scl' && this.s.waitScl ? 1 : Infinity;
  }

  private sda(host: BehaviourHost, low: boolean): void {
    host.drive('sda', low ? Drive.LOW : Drive.Z);
  }
  private scl(host: BehaviourHost, low: boolean): void {
    host.drive('scl', low ? Drive.LOW : Drive.Z);
  }

  /** The byte at position `pos` of the current transaction: (address, sent, expected ACK). */
  private byteAt(pos: number): { byte: number; tx: boolean } | null {
    const op = this.ops[this.s.op]!;
    const nw = op.write.length;
    if (pos === -1) return nw > 0 || op.read === 0 ? { byte: op.address << 1, tx: true } : { byte: (op.address << 1) | 1, tx: true };
    if (pos < nw) return { byte: op.write[pos]!, tx: true };
    if (op.read === 0) return null;
    if (pos === nw) return nw > 0 ? { byte: (op.address << 1) | 1, tx: true } : { byte: 0, tx: false };
    const r = pos - nw - (nw > 0 ? 1 : 0);
    return r < op.read ? { byte: 0, tx: false } : null;
  }

  onEvent(host: BehaviourHost, kind: number, arg: number): void {
    const s = this.s;
    const t = host.timeNs;
    switch (kind) {
      case MP.START:
        // START: SDA falls while SCL is high
        this.sda(host, true);
        s.results.push({ address: this.ops[s.op]!.address, acked: true, read: [] });
        s.pos = -1;
        host.schedule(t + this.half, MP.NEXT, 0);
        return;
      case MP.NEXT: {
        // SCL falls: the next byte, a repeated START or the STOP
        this.scl(host, true);
        const op = this.ops[s.op]!;
        const nw = op.write.length;
        const res = s.results[s.results.length - 1]!;
        if (!res.acked && s.pos >= 0) return this.beginStop(host);
        if (s.pos === nw && nw > 0 && op.read > 0 && arg === 0) {
          // repeated START before the read address
          this.sda(host, false);
          host.schedule(t + this.half, MP.RS_RISE, 0);
          return;
        }
        const b = this.byteAt(s.pos);
        if (b === null) return this.beginStop(host);
        s.byte = b.byte;
        s.tx = b.tx;
        s.bit = 0;
        this.driveBit(host);
        host.schedule(t + this.half, MP.RISE, 0);
        return;
      }
      case MP.RISE:
      case MP.RS_RISE:
      case MP.STOP_RISE:
        this.scl(host, false);
        // (the level of SCL is seen only after this event; a slave that holds it low makes it stay low)
        host.schedule(t + 1, MP.HIGH, kind === MP.RISE ? 0 : kind === MP.RS_RISE ? 1 : 2);
        return;
      case MP.HIGH:
        if (host.level('scl') === 0) {
          s.waitScl = true;
          s.resume = arg;
          return;
        }
        if (arg === 1) {
          host.schedule(t + this.half - 1, MP.RS_SDA, 0);
          return;
        }
        if (arg === 2) {
          host.schedule(t + this.half - 1, MP.STOP_SDA, 0);
          return;
        }
        this.sample(host);
        host.schedule(t + this.half - 1, MP.BIT_LOW, 0);
        return;
      case MP.BIT_LOW:
        this.scl(host, true);
        s.bit++;
        if (s.bit <= 8) {
          this.driveBit(host);
          host.schedule(t + this.half, MP.RISE, 0);
          return;
        }
        // the byte is done (the acknowledge clock ended)
        s.pos++;
        host.schedule(t + 1, MP.NEXT, s.pos === this.ops[s.op]!.write.length ? 0 : 1);
        return;
      case MP.RS_SDA:
        this.sda(host, true); // repeated START
        host.schedule(t + this.half, MP.NEXT, 1);
        return;
      case MP.STOP_SDA:
        this.sda(host, false); // STOP
        s.ph = MP.IDLE;
        s.op++;
        if (s.op >= this.ops.length) {
          if (!this.repeat) return;
          s.op = 0;
        }
        host.schedule(t + Math.max(1, this.ops[s.op]!.delayNs), MP.START, 0);
        return;
      default:
        return;
    }
  }

  private beginStop(host: BehaviourHost): void {
    this.sda(host, true);
    host.schedule(host.timeNs + this.half, MP.STOP_RISE, 0);
  }

  private driveBit(host: BehaviourHost): void {
    const s = this.s;
    if (s.bit < 8) {
      this.sda(host, s.tx ? ((s.byte >>> (7 - s.bit)) & 1) === 0 : false);
      return;
    }
    // acknowledge: a transmitter releases SDA; a receiver acknowledges every byte but the last one
    if (s.tx) {
      this.sda(host, false);
      return;
    }
    const op = this.ops[s.op]!;
    const nw = op.write.length;
    const r = s.pos - nw - (nw > 0 ? 1 : 0);
    this.sda(host, r < op.read - 1);
  }

  private sample(host: BehaviourHost): void {
    const s = this.s;
    const v = host.level('sda');
    const res = s.results[s.results.length - 1]!;
    if (s.bit < 8) {
      if (!s.tx) s.byte = ((s.byte << 1) | v) & 0xff;
      return;
    }
    if (s.tx) {
      if (v === 1) res.acked = false;
    } else res.read.push(s.byte);
  }

  view(): ComponentView {
    const last = this.s.results[this.s.results.length - 1];
    return {
      id: this.id,
      type: this.type,
      props: { transactions: this.s.results.length, last: last ? `${last.acked ? 'ACK' : 'NACK'} ${last.read.map((x) => x.toString(16).padStart(2, '0')).join(' ')}` : '' },
    };
  }
  visitState(a: StateArchive): void {
    const s = this.s;
    s.op = a.num('op', s.op);
    s.pos = a.num('pos', s.pos);
    s.byte = a.num('byte', s.byte);
    s.resume = a.num('resume', s.resume);
    s.ph = a.i8('ph', s.ph);
    s.bit = a.i8('bit', s.bit);
    s.tx = a.bool('tx', s.tx);
    s.ack = a.bool('ack', s.ack);
    s.waitScl = a.bool('waitScl', s.waitScl);
    // the results one after the other: address, acknowledged, number of bytes, bytes
    const flat = a.list('results', a.loading ? [] : s.results.flatMap((r) => [r.address, r.acked ? 1 : 0, r.read.length, ...r.read]));
    if (!a.loading) return;
    s.results = [];
    for (let i = 0; i < flat.length; i += 3 + flat[i + 2]!) s.results.push({ address: flat[i]!, acked: flat[i + 1] === 1, read: flat.slice(i + 3, i + 3 + flat[i + 2]!) });
  }
}
