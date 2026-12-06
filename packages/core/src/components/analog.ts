// Analog source (ZADANI.md §6.1, §6.3, M12): a component that gives a net a VOLTAGE (a number in volts) that the ADC reads (A-024). It does not
// drive the digital level of the net (a digital level of a net without an analog source is derived from the logic level: 0 V or VDD).
//   { "id": "pot", "type": "analog", "volts": 1.65 }                                   a constant
//   { "id": "ramp", "type": "analog", "volts": 0, "steps": [{ "tNs": 1000000, "volts": 3.3 }, …] }   a list of steps in board time
// The value can also be changed from the UI (slider) through the input journal; such a change gets the nearest batch boundary as its time
// (§6.6), so it is deterministic and the same whatever the scheduler is (a chip never reads a voltage of a time after the end of the batch).
import type { NetDriver } from '../nets/driver';
import { Drive } from '../nets/history';
import type { Component, ComponentEnv, ComponentSpec, ComponentView } from './component';
import type { StateArchive } from '../snapshot/state';

/** A net driver that carries a voltage and never changes the digital state of the net (high impedance). */
export class AnalogDriver implements NetDriver {
  id = -1;
  readonly source: number;
  /** Changes of the voltage: ascending times, `[tNs, volts]`; the first entry is the initial value (time −1). */
  readonly changes: Array<[number, number]>;
  constructor(
    readonly name: string,
    source: number,
    initial: number,
  ) {
    this.source = source;
    this.changes = [[-1, initial]];
  }
  /** Voltage at board time `t` (the last change at or before it). */
  voltageAt(t: number): number {
    const c = this.changes;
    let lo = 0;
    let hi = c.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (c[mid]![0] <= t) lo = mid;
      else hi = mid - 1;
    }
    return c[lo]![1];
  }
  set(t: number, volts: number): void {
    const last = this.changes[this.changes.length - 1]!;
    if (t < last[0]) throw new Error(`analog source "${this.name}": change at ${t} ns is before the last one (${last[0]} ns)`);
    if (t === last[0]) last[1] = volts;
    else if (volts !== last[1]) this.changes.push([t, volts]);
  }
  stateAt(): number {
    return Drive.Z;
  }
  validAt(): boolean {
    return true;
  }
  nextChangeAtOrAfter(): number {
    return Infinity;
  }
  coveredUntilNs(): number {
    return Infinity;
  }
  forEachChange(): void {}
  trim(): void {}
}

export class AnalogSource implements Component {
  readonly type = 'analog';
  readonly terminals = ['out'] as const;
  readonly drv: AnalogDriver;
  readonly min: number;
  readonly max: number;
  constructor(
    readonly id: string,
    env: ComponentEnv,
    spec: ComponentSpec,
  ) {
    const volts = spec['volts'] === undefined ? 0 : Number(spec['volts']);
    if (!Number.isFinite(volts)) throw new Error(`analog source "${id}": "volts" must be a number`);
    this.min = spec['min'] === undefined ? 0 : Number(spec['min']);
    this.max = spec['max'] === undefined ? 3.3 : Number(spec['max']);
    this.drv = new AnalogDriver(`${id}.out`, env.index, volts);
    const steps = (spec['steps'] as Array<{ tNs: number; volts: number }> | undefined) ?? [];
    if (!Array.isArray(steps)) throw new Error(`analog source "${id}": "steps" must be an array`);
    let last = -1;
    for (const s of steps) {
      if (!(Number.isInteger(s.tNs) && s.tNs > last) || !Number.isFinite(s.volts)) throw new Error(`analog source "${id}": steps need strictly increasing integer times ≥ 0 and numeric volts`);
      this.drv.set(s.tNs, s.volts);
      last = s.tNs;
    }
  }
  get volts(): number {
    return this.drv.changes[this.drv.changes.length - 1]![1];
  }
  /** Change the voltage at board time `t` (a batch boundary). */
  setVolts(t: number, volts: number): void {
    if (!Number.isFinite(volts)) throw new Error('voltage must be a number');
    this.drv.set(t, volts);
  }
  driver(): NetDriver {
    return this.drv;
  }
  view(): ComponentView {
    return { id: this.id, type: this.type, props: { volts: this.volts, min: this.min, max: this.max } };
  }
  visitState(a: StateArchive): void {
    const flat = a.list('changes', a.loading ? [] : this.drv.changes.flat());
    if (!a.loading) return;
    this.drv.changes.length = 0;
    for (let i = 0; i < flat.length; i += 2) this.drv.changes.push([flat[i]!, flat[i + 1]!]);
  }
}
