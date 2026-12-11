// Touch pad (ZADANI.md §8.8, M22, A-055): the capacitive sensor that the touch key unit (TKEY, RM CH32V00x chapter 10) of the CH32V006 / V007 measures. It does not drive the net (neither the logic level nor an
// analog voltage); the TKEY conversion asks the net for it (`NetSet.touchTauCycles`). The pad charges like an RC element: after `tCHG` HBCLK cycles of charging the voltage is VDD · tCHG / (tCHG + τ), where τ
// (in cycles) is `tau` of an untouched pad and `touchedTau` of a touched one. The RM and the datasheet give no value of the capacitances, the defaults (30 and 90 cycles: a finger triples the capacitance) are an assumption.
//   { "id": "pad", "type": "touch-pad", "tau": 30, "touchedTau": 90, "touched": false }
// The state is changed from the UI (`Board.setTouch`, the input journal); like every input it acts at a batch boundary (§6.6, §7.1).
import type { NetDriver } from '../nets/driver';
import { Drive } from '../nets/history';
import type { Component, ComponentEnv, ComponentSpec, ComponentView } from './component';
import type { StateArchive } from '../snapshot/state';

/** Default τ (HBCLK cycles) of a pad that is not touched and of a pad that is, and of a pin without a pad (A-055). */
export const TOUCH_TAU_UNTOUCHED = 30;
export const TOUCH_TAU_TOUCHED = 90;

/** A net driver that carries the state of a touch pad and never changes the level of the net (high impedance). */
export class TouchDriver implements NetDriver {
  id = -1;
  readonly source: number;
  /** Changes of the state: ascending times, `[tNs, touched (0 / 1)]`; the first entry is the initial value (time −1). */
  readonly changes: Array<[number, number]>;
  constructor(
    readonly name: string,
    source: number,
    initial: number,
    readonly tau: number,
    readonly touchedTau: number,
  ) {
    this.source = source;
    this.changes = [[-1, initial]];
  }
  /** τ (cycles) of the pad at board time `t`. */
  tauAt(t: number): number {
    const c = this.changes;
    let lo = 0;
    let hi = c.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (c[mid]![0] <= t) lo = mid;
      else hi = mid - 1;
    }
    return c[lo]![1] !== 0 ? this.touchedTau : this.tau;
  }
  set(t: number, touched: boolean): void {
    const last = this.changes[this.changes.length - 1]!;
    if (t < last[0]) throw new Error(`touch pad "${this.name}": change at ${t} ns is before the last one (${last[0]} ns)`);
    const v = touched ? 1 : 0;
    if (t === last[0]) last[1] = v;
    else if (v !== last[1]) this.changes.push([t, v]);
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

export class TouchPad implements Component {
  readonly type = 'touch-pad';
  readonly terminals = ['out'] as const;
  readonly drv: TouchDriver;
  constructor(
    readonly id: string,
    env: ComponentEnv,
    spec: ComponentSpec,
  ) {
    const tau = spec['tau'] === undefined ? TOUCH_TAU_UNTOUCHED : Number(spec['tau']);
    const touchedTau = spec['touchedTau'] === undefined ? TOUCH_TAU_TOUCHED : Number(spec['touchedTau']);
    if (!(tau > 0) || !(touchedTau > 0) || !Number.isFinite(tau) || !Number.isFinite(touchedTau)) throw new Error(`touch pad "${id}": "tau" and "touchedTau" must be positive numbers (cycles)`);
    this.drv = new TouchDriver(`${id}.out`, env.index, spec['touched'] === true ? 1 : 0, tau, touchedTau);
  }
  get touched(): boolean {
    return this.drv.changes[this.drv.changes.length - 1]![1] !== 0;
  }
  /** Touch or release at board time `t` (a batch boundary). */
  setTouched(t: number, touched: boolean): void {
    this.drv.set(t, touched);
  }
  driver(): NetDriver {
    return this.drv;
  }
  view(): ComponentView {
    return { id: this.id, type: this.type, props: { touched: this.touched, tau: this.drv.tau, touchedTau: this.drv.touchedTau } };
  }
  visitState(a: StateArchive): void {
    const flat = a.list('changes', a.loading ? [] : this.drv.changes.flat());
    if (!a.loading) return;
    this.drv.changes.length = 0;
    for (let i = 0; i < flat.length; i += 2) this.drv.changes.push([flat[i]!, flat[i + 1]!]);
  }
}
