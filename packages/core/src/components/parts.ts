// The components of M4 (ZADANI.md §6.1): pull-up / pull-down resistor, button (switch), LED (visualisation) and
// waveform generator. I2C/SPI devices (M13) and the analog source (M12) will implement the same `Component`.
import { BoundaryDriver, ConstantDriver, WaveformDriver } from '../nets/drivers';
import { Drive } from '../nets/history';
import type { NetDriver } from '../nets/driver';
import type { Component, ComponentEnv, ComponentSpec, ComponentView } from './component';
import { AnalogSource } from './analog';
import { TouchPad } from './touchpad';
import { ClusterDriver } from './cluster';
import { Eeprom24c02, I2cGenericDevice, I2cMaster, Ssd1306I2c } from './i2cdev';
import { SpiGenericDevice, SpiMaster, Ssd1306Spi } from './spidev';
import type { Behaviour, BehaviourHost } from './cluster';
import type { StateArchive } from '../snapshot/state';

function str(spec: ComponentSpec, key: string, fallback: string): string {
  const v = spec[key];
  if (v === undefined) return fallback;
  if (typeof v !== 'string') throw new Error(`component "${spec.id}": "${key}" must be a string`);
  return v;
}
function num(spec: ComponentSpec, key: string, fallback: number): number {
  const v = spec[key];
  if (v === undefined) return fallback;
  if (typeof v !== 'number' || !Number.isFinite(v)) throw new Error(`component "${spec.id}": "${key}" must be a number`);
  return v;
}

/** Pull-up (to VDD) or pull-down (to GND) resistor on terminal `a`: a weak driver. */
export class PullResistor implements Component {
  readonly terminals = ['a'] as const;
  private readonly drv: ConstantDriver;
  constructor(
    readonly id: string,
    readonly type: 'pullup' | 'pulldown',
    env: ComponentEnv,
    readonly ohms: number,
  ) {
    this.drv = new ConstantDriver(`${id}.a`, env.index, type === 'pullup' ? Drive.WHIGH : Drive.WLOW);
  }
  driver(): NetDriver {
    return this.drv;
  }
  view(): ComponentView {
    return { id: this.id, type: this.type, props: { ohms: this.ohms } };
  }
  visitState(): void {} // no state
}

/**
 * Push button / switch between terminal `a` and GND (`to: "gnd"`, default) or VDD (`to: "vdd"`). Pressed it drives
 * the net strongly (an ideal switch); released it does not drive at all. The state comes from the UI through the
 * input journal and changes only at batch boundaries (ZADANI.md §6.6, §7.1).
 */
export class Button implements Component {
  readonly type = 'button';
  readonly terminals = ['a'] as const;
  readonly drv: BoundaryDriver;
  constructor(
    readonly id: string,
    env: ComponentEnv,
    readonly to: 'gnd' | 'vdd',
  ) {
    this.drv = new BoundaryDriver(`${id}.a`, env.index, env.batchEnd);
  }
  get pressed(): boolean {
    return this.drv.state !== Drive.Z;
  }
  /** Press or release at board time `t` (a batch boundary). */
  setPressed(t: number, pressed: boolean): void {
    this.drv.set(t, pressed ? (this.to === 'gnd' ? Drive.LOW : Drive.HIGH) : Drive.Z);
  }
  driver(): NetDriver {
    return this.drv;
  }
  view(): ComponentView {
    return { id: this.id, type: this.type, props: { pressed: this.pressed, to: this.to } };
  }
  visitState(a: StateArchive): void {
    this.drv.visitState(a);
  }
}

/** LED between terminal `a` (anode) and GND: a pure visualisation, it reads the net and never drives it. */
export class Led implements Component {
  readonly type = 'led';
  readonly terminals = ['a'] as const;
  constructor(
    readonly id: string,
    readonly color: string,
  ) {}
  driver(): null {
    return null;
  }
  view(): ComponentView {
    return { id: this.id, type: this.type, props: { color: this.color } };
  }
  visitState(): void {} // no state
}

/**
 * Waveform generator on terminal `out` (a strong driver, a pure function of board time):
 *  - `{ "kind": "square", "periodNs": …, "duty": 50, "offsetNs": 0, "startLevel": 0 }` periodic signal,
 *  - `{ "kind": "edges", "initial": 0, "edges": [{ "tNs": …, "level": 1 }, …], "repeatNs": … }` a deterministic list of edges.
 */
export class Generator implements Component {
  readonly type = 'generator';
  readonly terminals = ['out'] as const;
  private readonly drv: WaveformDriver;
  private readonly desc: string;

  constructor(
    readonly id: string,
    env: ComponentEnv,
    spec: ComponentSpec,
  ) {
    const w = spec['waveform'];
    if (typeof w !== 'object' || w === null) throw new Error(`generator "${id}": "waveform" is required`);
    const wf = w as Record<string, unknown>;
    if (wf['kind'] === 'square') {
      const period = Number(wf['periodNs']);
      if (!(period >= 2) || !Number.isInteger(period)) throw new Error(`generator "${id}": periodNs must be an integer ≥ 2`);
      const duty = wf['duty'] === undefined ? 50 : Number(wf['duty']);
      if (!(duty > 0 && duty < 100)) throw new Error(`generator "${id}": duty must be between 0 and 100 (exclusive)`);
      const offset = wf['offsetNs'] === undefined ? 0 : Number(wf['offsetNs']);
      const startLevel = wf['startLevel'] === 1 ? 1 : 0;
      // the signal is at `startLevel` for the first duty·period of each period, at the other level for the rest
      const first = Math.max(1, Math.min(period - 1, Math.round((period * duty) / 100)));
      const levelAt = (t: number): 0 | 1 => {
        if (t < offset) return (1 - startLevel) as 0 | 1;
        const ph = (t - offset) % period;
        return (ph < first ? startLevel : 1 - startLevel) as 0 | 1;
      };
      const nextEdgeAfter = (t: number): number => {
        if (t < offset) return offset;
        const k = Math.floor((t - offset) / period);
        const base = offset + k * period;
        if (t < base + first) return base + first;
        return base + period;
      };
      this.drv = new WaveformDriver(`${id}.out`, env.index, levelAt, nextEdgeAfter);
      this.desc = `square ${period} ns, duty ${duty} %`;
    } else if (wf['kind'] === 'edges') {
      const edges = (wf['edges'] as Array<{ tNs: number; level: number }> | undefined) ?? [];
      if (!Array.isArray(edges)) throw new Error(`generator "${id}": edges must be an array`);
      const initial = wf['initial'] === 1 ? 1 : 0;
      const repeat = wf['repeatNs'] === undefined ? 0 : Number(wf['repeatNs']);
      let last = -1;
      for (const e of edges) {
        if (!(Number.isInteger(e.tNs) && e.tNs >= 0 && e.tNs > last)) throw new Error(`generator "${id}": edges must have strictly increasing integer times ≥ 0`);
        if (e.level !== 0 && e.level !== 1) throw new Error(`generator "${id}": edge levels are 0 or 1`);
        last = e.tNs;
      }
      if (repeat !== 0 && !(repeat > last)) throw new Error(`generator "${id}": repeatNs must be larger than the last edge`);
      const levelIn = (t: number): 0 | 1 => {
        let lv: 0 | 1 = initial;
        for (const e of edges) {
          if (e.tNs <= t) lv = e.level as 0 | 1;
          else break;
        }
        return lv;
      };
      const levelAt = (t: number): 0 | 1 => (repeat > 0 && t >= repeat ? levelIn(t % repeat) : levelIn(t));
      const nextEdgeAfter = (t: number): number => {
        const cycle = repeat > 0 ? Math.floor(t / repeat) * repeat : 0;
        for (const e of edges) if (cycle + e.tNs > t) return cycle + e.tNs;
        return repeat > 0 ? cycle + repeat + (edges[0]?.tNs ?? Infinity) : Infinity;
      };
      this.drv = new WaveformDriver(`${id}.out`, env.index, levelAt, nextEdgeAfter);
      this.desc = `${edges.length} edges${repeat > 0 ? `, repeat ${repeat} ns` : ''}`;
    } else {
      throw new Error(`generator "${id}": waveform.kind must be "square" or "edges"`);
    }
  }
  driver(): NetDriver {
    return this.drv;
  }
  view(): ComponentView {
    return { id: this.id, type: this.type, props: { waveform: this.desc } };
  }
  visitState(): void {} // a pure function of time: no state
}

/**
 * Logic gate with one input (`a`) and a push-pull output (`y`): a buffer (`fn: "buf"`) or an inverter (`fn: "not"`) with a propagation
 * delay `delayNs` (≥ 1, transport delay: a pulse shorter than the delay passes delayed). The simplest component with behaviour (Q-013).
 */
export class Gate implements Behaviour {
  readonly behaviour = true;
  readonly type = 'gate';
  readonly terminals = ['a', 'y'] as const;
  readonly watched = ['a'] as const;
  private readonly out: ClusterDriver;
  constructor(
    readonly id: string,
    env: ComponentEnv,
    readonly invert: boolean,
    readonly delayNs: number,
  ) {
    if (!(Number.isInteger(delayNs) && delayNs >= 1)) throw new Error(`gate "${id}": delayNs must be an integer ≥ 1`);
    this.out = new ClusterDriver(`${id}.y`, env.index);
  }
  driver(terminal: string): NetDriver | null {
    return terminal === 'y' ? this.out : null;
  }
  private value(level: 0 | 1): number {
    return (this.invert ? 1 - level : level) === 1 ? Drive.HIGH : Drive.LOW;
  }
  start(host: BehaviourHost): void {
    host.schedule(host.timeNs, 0, this.value(host.level('a')));
  }
  onNetChange(host: BehaviourHost, _terminal: string, level: 0 | 1): void {
    host.schedule(host.timeNs + this.delayNs, 0, this.value(level));
  }
  onEvent(host: BehaviourHost, _kind: number, arg: number): void {
    host.drive('y', arg);
  }
  reactionNs(): number {
    return this.delayNs;
  }
  view(): ComponentView {
    return { id: this.id, type: this.type, props: { fn: this.invert ? 'not' : 'buf', delayNs: this.delayNs } };
  }
  visitState(): void {} // its events are part of the state of the cluster
}

/** Create a component from its `board.json` entry. */
export function createComponent(spec: ComponentSpec, env: ComponentEnv): Component {
  const c = createByType(spec, env);
  // the supply the component works at (`"vdd": 5`): a source of the electrical rule check (ERC-005, §6.10)
  const vdd = spec['vdd'];
  if (vdd !== undefined) {
    if (typeof vdd !== 'number' || !Number.isFinite(vdd) || vdd <= 0) throw new Error(`component "${spec.id}": "vdd" must be a positive number of volts`);
    (c as { vdd?: number }).vdd = vdd;
  }
  return c;
}

function createByType(spec: ComponentSpec, env: ComponentEnv): Component {
  switch (spec.type) {
    case 'pullup':
    case 'pulldown':
      return new PullResistor(spec.id, spec.type, env, num(spec, 'ohms', 50_000));
    case 'button': {
      const to = str(spec, 'to', 'gnd');
      if (to !== 'gnd' && to !== 'vdd') throw new Error(`button "${spec.id}": "to" must be "gnd" or "vdd"`);
      return new Button(spec.id, env, to);
    }
    case 'led':
      return new Led(spec.id, str(spec, 'color', 'red'));
    case 'generator':
      return new Generator(spec.id, env, spec);
    case 'analog':
      return new AnalogSource(spec.id, env, spec);
    case 'touch-pad':
      return new TouchPad(spec.id, env, spec);
    case 'i2c-device':
      return new I2cGenericDevice(spec.id, env, spec);
    case 'eeprom-24c02':
      return new Eeprom24c02(spec.id, env, spec);
    case 'ssd1306-i2c':
      return new Ssd1306I2c(spec.id, env, spec);
    case 'i2c-master':
      return new I2cMaster(spec.id, env, spec);
    case 'spi-device':
      return new SpiGenericDevice(spec.id, env, spec);
    case 'ssd1306-spi':
      return new Ssd1306Spi(spec.id, env, spec);
    case 'spi-master':
      return new SpiMaster(spec.id, env, spec);
    case 'gate': {
      const fn = str(spec, 'fn', 'buf');
      if (fn !== 'buf' && fn !== 'not') throw new Error(`gate "${spec.id}": "fn" must be "buf" or "not"`);
      return new Gate(spec.id, env, fn === 'not', num(spec, 'delayNs', 10));
    }
    default:
      throw new Error(`unknown component type "${spec.type}" (component "${spec.id}")`);
  }
}
