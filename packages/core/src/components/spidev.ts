// SPI devices as components with behaviour (ZADANI.md §8.5, M13; Q-013): a generic device with a register map, the OLED controller SSD1306
// on 4-wire SPI and a scripted bus master (the counterpart of a chip that is an SPI slave). Exact at the level of the pins: the device
// samples MOSI at the sampling edges of SCK (CPHA) and changes MISO `holdNs` after the shifting edges; MISO is driven only while CS is
// low. A-043.
import { Drive } from '../nets/history';
import type { NetDriver } from '../nets/driver';
import { ClusterDriver } from './cluster';
import type { Behaviour, BehaviourHost } from './cluster';
import type { ComponentEnv, ComponentSpec, ComponentView } from './component';
import { Ssd1306Core, panelHeight } from './ssd1306';
import type { Ssd1306State } from './ssd1306';

const EV_MISO = 1;

function num(spec: ComponentSpec, key: string, fallback: number): number {
  const v = spec[key];
  if (v === undefined) return fallback;
  if (typeof v !== 'number' || !Number.isFinite(v)) throw new Error(`component "${spec.id}": "${key}" must be a number`);
  return v;
}

function mode(spec: ComponentSpec): { cpol: number; cpha: number } {
  const m = num(spec, 'mode', 0);
  if (!(m === 0 || m === 1 || m === 2 || m === 3)) throw new Error(`component "${spec.id}": "mode" must be 0…3`);
  return { cpol: m >> 1, cpha: m & 1 };
}

interface SlaveState {
  sel: boolean;
  sck: number;
  edge: number;
  rx: number;
  tx: number;
}

/** The bit-level SPI slave protocol (8-bit words, MSB first); devices answer at the level of bytes. */
abstract class SpiSlaveDevice implements Behaviour {
  readonly behaviour = true;
  abstract readonly terminals: readonly string[];
  readonly watched: readonly string[];
  private readonly misoDrv: ClusterDriver | null;
  readonly holdNs: number;
  readonly cpol: number;
  readonly cpha: number;
  protected b: SlaveState = { sel: false, sck: 0, edge: 0, rx: 0, tx: 0 };

  constructor(
    readonly id: string,
    readonly type: string,
    env: ComponentEnv,
    spec: ComponentSpec,
    hasMiso: boolean,
    extraWatched: readonly string[] = [],
  ) {
    this.misoDrv = hasMiso ? new ClusterDriver(`${id}.miso`, env.index) : null;
    this.holdNs = num(spec, 'holdNs', 5);
    if (!(Number.isInteger(this.holdNs) && this.holdNs >= 1)) throw new Error(`${type} "${id}": holdNs must be an integer ≥ 1`);
    const m = mode(spec);
    this.cpol = m.cpol;
    this.cpha = m.cpha;
    // MOSI (and D/C) are watched too: the cluster must wait until their drivers are complete before it samples them
    this.watched = ['sck', 'cs', 'mosi', ...extraWatched];
    this.b.sck = this.cpol;
  }

  /** Selected (CS fell). */
  protected onSelect(_host: BehaviourHost): void {}
  protected onDeselect(_host: BehaviourHost): void {}
  /** A complete word from the master. */
  protected abstract onWord(rx: number, host: BehaviourHost): void;
  /** The word to shift out next (MISO). */
  protected nextTx(_host: BehaviourHost): number {
    return 0;
  }
  protected onPin(_host: BehaviourHost, _terminal: string, _level: 0 | 1): void {}
  protected abstract saveDevice(): unknown;
  protected abstract loadDevice(s: unknown): void;
  abstract view(): ComponentView;

  driver(terminal: string): NetDriver | null {
    return terminal === 'miso' ? this.misoDrv : null;
  }

  start(host: BehaviourHost): void {
    this.b.sck = host.level('sck');
    this.b.sel = host.level('cs') === 0;
    if (this.b.sel) this.select(host);
  }

  private misoAfterHold(host: BehaviourHost, bit: number): void {
    if (this.misoDrv) host.schedule(host.timeNs + this.holdNs, EV_MISO, bit);
  }

  private select(host: BehaviourHost): void {
    const b = this.b;
    b.edge = 0;
    b.rx = 0;
    this.onSelect(host);
    b.tx = this.nextTx(host) & 0xff;
    if (this.cpha === 0) this.misoAfterHold(host, (b.tx >> 7) & 1);
  }

  onNetChange(host: BehaviourHost, terminal: string, level: 0 | 1): void {
    const b = this.b;
    if (terminal === 'cs') {
      if (level === 0 && !b.sel) {
        b.sel = true;
        this.select(host);
      } else if (level === 1 && b.sel) {
        b.sel = false;
        this.misoAfterHold(host, 2);
        this.onDeselect(host);
      }
      return;
    }
    if (terminal !== 'sck') {
      this.onPin(host, terminal, level);
      return;
    }
    if (level === b.sck) return;
    b.sck = level;
    if (!b.sel) return;
    const k = ++b.edge;
    const sample = this.cpha === 0 ? (k & 1) === 1 : (k & 1) === 0;
    if (sample) {
      b.rx = ((b.rx << 1) | host.level('mosi')) & 0xff;
      const last = this.cpha === 0 ? k === 15 : k === 16;
      if (last) this.onWord(b.rx, host);
    } else {
      const bit = this.cpha === 0 ? k >> 1 : (k - 1) >> 1;
      if (bit < 8) this.misoAfterHold(host, (b.tx >> (7 - bit)) & 1);
    }
    if (k === 16) {
      b.edge = 0;
      b.rx = 0;
      b.tx = this.nextTx(host) & 0xff;
      if (this.cpha === 0) this.misoAfterHold(host, (b.tx >> 7) & 1);
    }
  }

  onEvent(host: BehaviourHost, kind: number, arg: number): void {
    if (kind === EV_MISO) {
      host.drive('miso', arg === 2 ? Drive.Z : arg === 1 ? Drive.HIGH : Drive.LOW);
      return;
    }
    this.onDeviceEvent(host, kind, arg);
  }
  protected onDeviceEvent(_host: BehaviourHost, _kind: number, _arg: number): void {}

  reactionNs(terminal: string): number {
    return this.misoDrv && (terminal === 'sck' || terminal === 'cs') ? this.holdNs : Infinity;
  }
  saveBehaviour(): unknown {
    return { b: { ...this.b }, d: this.saveDevice() };
  }
  loadBehaviour(s: unknown): void {
    const x = s as { b: SlaveState; d: unknown };
    this.b = { ...x.b };
    this.loadDevice(x.d);
  }
  saveState(): unknown {
    return null; // the cluster saves the state (Board.saveState → clusters)
  }
  loadState(): void {}
}

interface ValueSource {
  readonly name: string;
  readonly reg: number;
  readonly bytes: number;
  readonly msbFirst: boolean;
}

/**
 * Generic SPI device with a register map: `size` (≤ 128 registers), `registers`, `values` (as `i2c-device`), `mode` (0…3, default 0).
 * Protocol: the first byte after CS falls is a command, bit 7 = read, bits 6..0 the register; the following bytes are written to / read from
 * the registers from it on (auto-increment). MISO is 0 during the command byte.
 */
export class SpiGenericDevice extends SpiSlaveDevice {
  readonly terminals = ['sck', 'mosi', 'miso', 'cs'] as const;
  private readonly size: number;
  readonly values: readonly ValueSource[];
  private regs: number[];
  private ptr = 0;
  private cmd = -1;
  private current: number[];

  constructor(id: string, env: ComponentEnv, spec: ComponentSpec) {
    super(id, 'spi-device', env, spec, true);
    this.size = num(spec, 'size', 128);
    if (!(Number.isInteger(this.size) && this.size >= 1 && this.size <= 128)) throw new Error(`spi-device "${id}": size must be 1…128`);
    this.regs = new Array<number>(this.size).fill(0);
    const r = spec['registers'];
    if (Array.isArray(r)) r.forEach((v, i) => (this.regs[i % this.size] = Number(v) & 0xff));
    else if (typeof r === 'object' && r !== null) for (const [k, v] of Object.entries(r as Record<string, unknown>)) this.regs[Number(k) % this.size] = Number(v) & 0xff;
    const vs = (spec['values'] as Array<Record<string, unknown>> | undefined) ?? [];
    this.values = vs.map((v) => {
      const name = String(v['name'] ?? '');
      const reg = Number(v['reg']);
      const n = v['bytes'] === undefined ? 1 : Number(v['bytes']);
      if (name === '' || !(reg >= 0 && reg < this.size) || !(n >= 1 && n <= 4)) throw new Error(`spi-device "${id}": a value needs "name", "reg" < size and "bytes" 1…4`);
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
  valueIndex(name: string): number {
    return this.values.findIndex((v) => v.name === name);
  }
  register(r: number): number {
    return this.regs[r % this.size]!;
  }
  protected override onSelect(): void {
    this.cmd = -1;
  }
  protected onWord(rx: number): void {
    if (this.cmd < 0) {
      this.cmd = rx;
      this.ptr = (rx & 0x7f) % this.size;
      return;
    }
    if ((this.cmd & 0x80) === 0) {
      this.regs[this.ptr] = rx;
      this.ptr = (this.ptr + 1) % this.size;
    }
  }
  protected override nextTx(): number {
    if (this.cmd < 0 || (this.cmd & 0x80) === 0) return 0;
    const v = this.regs[this.ptr]!;
    this.ptr = (this.ptr + 1) % this.size;
    return v;
  }
  protected override onDeviceEvent(_host: BehaviourHost, kind: number, arg: number): void {
    const k = kind - 100;
    if (k >= 0 && k < this.values.length) {
      this.current[k] = arg;
      this.store(this.values[k]!, arg);
    }
  }
  view(): ComponentView {
    const props: Record<string, string | number | boolean> = {};
    this.values.forEach((v, k) => (props[`value:${v.name}`] = this.current[k]!));
    return { id: this.id, type: this.type, props };
  }
  protected saveDevice(): unknown {
    return { regs: [...this.regs], ptr: this.ptr, cmd: this.cmd, current: [...this.current] };
  }
  protected loadDevice(s: unknown): void {
    const x = s as { regs: number[]; ptr: number; cmd: number; current: number[] };
    this.regs = [...x.regs];
    this.ptr = x.ptr;
    this.cmd = x.cmd;
    this.current = [...x.current];
  }
}

/**
 * OLED controller SSD1306 on 4-wire SPI (datasheet 8.1.3, mode 0): `cs`, `dc` (D/C#, sampled with the 8th bit: 0 command, 1 display data),
 * `res` (RES#: low resets the controller), `sck`, `mosi`. Write only.
 */
export class Ssd1306Spi extends SpiSlaveDevice {
  readonly terminals = ['sck', 'mosi', 'cs', 'dc', 'res'] as const;
  readonly core: Ssd1306Core;
  private reported: number[] = [];

  constructor(id: string, env: ComponentEnv, spec: ComponentSpec) {
    super(id, 'ssd1306-spi', env, spec, false, ['res', 'dc']);
    this.core = new Ssd1306Core(panelHeight(spec));
  }
  protected onWord(rx: number, host: BehaviourHost): void {
    if (host.level('res') === 0) return;
    if (host.level('dc') === 1) {
      this.core.data(rx);
      return;
    }
    this.core.command(rx);
    for (const c of this.core.unsupported) {
      if (this.reported.includes(c)) continue;
      this.reported.push(c);
      host.warn('W-SSD1306', `${this.id}: command 0x${c.toString(16)} (scrolling) is not emulated`);
    }
  }
  protected override onPin(_host: BehaviourHost, terminal: string, level: 0 | 1): void {
    if (terminal === 'res' && level === 0) this.core.reset();
  }
  view(): ComponentView {
    return { id: this.id, type: this.type, props: this.core.viewProps() };
  }
  protected saveDevice(): unknown {
    return { core: this.core.saveState(), reported: [...this.reported] };
  }
  protected loadDevice(s: unknown): void {
    const x = s as { core: Ssd1306State; reported: number[] };
    this.core.loadState(x.core);
    this.reported = [...x.reported];
  }
}

// ------------------------------------------------------------------------------------ scripted master

interface SpiOp {
  readonly write: readonly number[];
  readonly read: number;
  readonly delayNs: number;
}

interface SpiMasterState {
  op: number;
  byte: number;
  edge: number;
  tx: number;
  rx: number;
  got: number[];
  results: number[][];
}

const enum SM {
  START = 1,
  EDGE = 2,
  END = 3,
}

/**
 * A scripted SPI master (the counterpart of a chip that is an SPI slave, `examples/spi_slave`): `clockHz` (default 100 kHz), `mode` (0…3),
 * `startNs` (default 1 ms), `script`: `[{ "write": [1, 65, 41, 42], "read": 4, "delayNs": 500000 }, …]`: CS falls, the written bytes and
 * then `read` zero bytes are clocked out, CS rises; what came on MISO during the `read` bytes is the result. `repeat` repeats the script.
 */
export class SpiMaster implements Behaviour {
  readonly behaviour = true;
  readonly type = 'spi-master';
  readonly terminals = ['sck', 'mosi', 'miso', 'cs'] as const;
  readonly watched = ['miso'] as const;
  private readonly drv: Record<'sck' | 'mosi' | 'cs', ClusterDriver>;
  private readonly half: number;
  private readonly cpol: number;
  private readonly cpha: number;
  private readonly startNs: number;
  private readonly ops: SpiOp[];
  private readonly repeat: boolean;
  private s: SpiMasterState = { op: 0, byte: 0, edge: 0, tx: 0, rx: 0, got: [], results: [] };

  constructor(
    readonly id: string,
    env: ComponentEnv,
    spec: ComponentSpec,
  ) {
    this.drv = {
      sck: new ClusterDriver(`${id}.sck`, env.index),
      mosi: new ClusterDriver(`${id}.mosi`, env.index),
      cs: new ClusterDriver(`${id}.cs`, env.index),
    };
    const hz = num(spec, 'clockHz', 100_000);
    if (!(hz >= 1000 && hz <= 12_000_000)) throw new Error(`spi-master "${id}": clockHz must be 1 kHz … 12 MHz`);
    this.half = Math.max(1, Math.round(1e9 / hz / 2));
    const m = mode(spec);
    this.cpol = m.cpol;
    this.cpha = m.cpha;
    this.startNs = num(spec, 'startNs', 1_000_000);
    this.repeat = spec['repeat'] === true;
    const script = (spec['script'] as Array<Record<string, unknown>> | undefined) ?? [];
    if (!Array.isArray(script) || script.length === 0) throw new Error(`spi-master "${id}": a non-empty "script" is required`);
    this.ops = script.map((o) => ({
      write: Array.isArray(o['write']) ? (o['write'] as unknown[]).map((x) => Number(x) & 0xff) : [],
      read: o['read'] === undefined ? 0 : Number(o['read']),
      delayNs: o['delayNs'] === undefined ? 500_000 : Number(o['delayNs']),
    }));
  }

  get results(): readonly number[][] {
    return this.s.results;
  }

  driver(terminal: string): NetDriver | null {
    return terminal === 'sck' || terminal === 'mosi' || terminal === 'cs' ? this.drv[terminal] : null;
  }

  start(host: BehaviourHost): void {
    host.schedule(host.timeNs, SM.END, 1); // idle levels: CS high, SCK at CPOL
    host.schedule(Math.max(host.timeNs + 1, this.startNs), SM.START, 0);
  }
  onNetChange(): void {}
  reactionNs(): number {
    return Infinity; // MISO is sampled only at the master's own edges
  }

  private bytesOf(op: SpiOp): number[] {
    return [...op.write, ...new Array<number>(op.read).fill(0)];
  }

  private level(host: BehaviourHost, t: 'sck' | 'mosi' | 'cs', v: number): void {
    host.drive(t, v === 1 ? Drive.HIGH : Drive.LOW);
  }

  onEvent(host: BehaviourHost, kind: number, arg: number): void {
    const s = this.s;
    const t = host.timeNs;
    switch (kind) {
      case SM.END:
        this.level(host, 'cs', 1);
        this.level(host, 'sck', this.cpol);
        if (arg === 1) return;
        s.results.push(s.got.slice(s.got.length - this.ops[s.op]!.read));
        s.op++;
        if (s.op >= this.ops.length) {
          if (!this.repeat) return;
          s.op = 0;
        }
        host.schedule(t + Math.max(1, this.ops[s.op]!.delayNs), SM.START, 0);
        return;
      case SM.START: {
        const bytes = this.bytesOf(this.ops[s.op]!);
        this.level(host, 'cs', 0);
        s.byte = 0;
        s.got = [];
        this.beginByte(host, bytes[0] ?? 0);
        return;
      }
      case SM.EDGE: {
        const k = arg;
        this.level(host, 'sck', (k & 1) === 1 ? 1 - this.cpol : this.cpol);
        const sample = this.cpha === 0 ? (k & 1) === 1 : (k & 1) === 0;
        if (sample) s.rx = ((s.rx << 1) | host.level('miso')) & 0xff;
        else {
          const bit = this.cpha === 0 ? k >> 1 : (k - 1) >> 1;
          if (bit < 8) this.level(host, 'mosi', (s.tx >> (7 - bit)) & 1);
        }
        if (k < 16) {
          host.schedule(t + this.half, SM.EDGE, k + 1);
          return;
        }
        s.got.push(s.rx);
        s.byte++;
        const bytes = this.bytesOf(this.ops[s.op]!);
        if (s.byte < bytes.length) {
          this.beginByte(host, bytes[s.byte]!); // the next byte follows without a gap
          return;
        }
        host.schedule(t + this.half, SM.END, 0);
        return;
      }
      default:
        return;
    }
  }

  private beginByte(host: BehaviourHost, b: number): void {
    const s = this.s;
    s.tx = b & 0xff;
    s.rx = 0;
    if (this.cpha === 0) this.level(host, 'mosi', (s.tx >> 7) & 1);
    host.schedule(host.timeNs + this.half, SM.EDGE, 1);
  }

  view(): ComponentView {
    const last = this.s.results[this.s.results.length - 1];
    return { id: this.id, type: this.type, props: { transactions: this.s.results.length, last: last ? last.map((x) => x.toString(16).padStart(2, '0')).join(' ') : '' } };
  }
  saveBehaviour(): unknown {
    return { ...this.s, got: [...this.s.got], results: this.s.results.map((r) => [...r]) };
  }
  loadBehaviour(st: unknown): void {
    const x = st as SpiMasterState;
    this.s = { ...x, got: [...x.got], results: x.results.map((r) => [...r]) };
  }
  saveState(): unknown {
    return null;
  }
  loadState(): void {}
}
