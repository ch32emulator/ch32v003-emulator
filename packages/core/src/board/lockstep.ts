// Lockstep scheduler of the board (ZADANI.md §6.7): at every moment the chip with the globally smallest KEY executes, and it
// executes only as long as its key stays the smallest. It is slow but obviously correct, and it is the oracle against which the
// causal scheduler of M9 is tested (identical histories of all nets, identical outputs, identical final states).
//
// The key of a chip is `(progressNs, index)` (§6.2): `Machine.progressNs()` is the time of its next instruction or of a due
// event that has not run yet; a sleeping chip is at its next event. Reads see exactly the changes with a smaller key, so the
// chip with the smaller index goes first in the same nanosecond. The rules of the order live HERE (`sliceLimitNs`), in one
// place that both schedulers use (§6.2: "implementuj jednou, ve sdíleném kódu").
import { CpuState } from '../cpu/cpu';
import type { Machine, RunResult } from '../machine';
import { TimeRangeError } from '../time/timebase';
import { clusterOf } from '../components/cluster';

/**
 * End of the slice (exclusive, board time in ns) in which chip `index` may run while the smallest key of the other chips is
 * `(otherNs, otherIndex)`: it executes every instruction and event whose key is smaller. A chip with a smaller index also
 * executes what starts exactly at `otherNs` (its key `(t, index)` is smaller); one with a larger index does not.
 */
export function sliceLimitNs(otherNs: number, otherIndex: number, index: number): number {
  return index < otherIndex ? otherNs + 1 : otherNs;
}

/**
 * A cut of the board (§6.2): every chip has executed everything with a key `< (timeNs, index)`. The end of a batch is the cut
 * `(T, −∞)` (index −1); a stop of chip `index` at time `t` is the cut `(t, index)`: chips with a smaller index also execute what
 * starts exactly at `t`.
 */
export interface Cut {
  readonly timeNs: number;
  readonly index: number;
}

/** End of the run of chip `chip` for the cut (exclusive time: its instructions and events start before it). */
export function cutLimitNs(cut: Cut, chip: number): number {
  return cut.index >= 0 && chip < cut.index ? cut.timeNs + 1 : cut.timeNs;
}

/**
 * Does another chip watch (EXTI, USART RX) a net that chip `m` drives, directly or through a cluster of components with behaviour that
 * reacts to `m` (Q-013)? Then an edge written by `m` gives that chip work at once (its key drops to the edge), so in lockstep `m` must
 * not run ahead of it by more than one instruction (the reference does not rely on horizons, §6.7).
 */
export function hasWatcher(chips: readonly Machine[], m: number): boolean {
  for (let i = 0; i < chips.length; i++) {
    if (i === m) continue;
    const inputs = chips[i]!.sensitiveInputs();
    if (inputs.length === 0) continue;
    const nets = chips[i]!.nets.nets;
    for (const s of inputs) {
      for (const d of nets[s.netId]!.drivers) {
        if (d.source === m) return true;
        const c = clusterOf(d);
        if (c !== null && c.dependsOn(m)) return true;
      }
    }
  }
  return false;
}

/**
 * End of the slice of chip `m` imposed by the clusters it watches (Q-013): it may execute what starts at the earliest possible change of
 * an output of such a cluster (the members' indices are above every chip), not what comes after; `keys` are the keys of the chips (their
 * earliest possible change in lockstep). Infinity: it watches no output of a cluster.
 */
export function clusterLimitNs(chips: readonly Machine[], m: number, keys: Float64Array): number {
  const inputs = chips[m]!.sensitiveInputs();
  if (inputs.length === 0) return Infinity;
  const nets = chips[m]!.nets.nets;
  let limit = Infinity;
  for (const s of inputs) {
    for (const d of nets[s.netId]!.drivers) {
      const c = clusterOf(d);
      if (c === null) continue;
      const e = c.earliestNs(chips.length, (src) => keys[src]!);
      if (e + 1 < limit) limit = e + 1;
    }
  }
  return limit;
}

export interface LockstepOptions {
  /** This chip executes exactly one instruction (an interrupt entry plus the first handler instruction count as one) when it is the smallest and awake: stepping (§10.4). */
  stepChip?: number;
  /** Test hook: no slice is longer than this (ns). Shorter slices must not change anything (the result is independent of the slicing, §13). */
  maxSliceNs?: number;
  /** This chip does not run; its key is a barrier up to which the others run (the stepped chip while the board catches up with its next instruction). */
  frozenChip?: number;
}

export type LockstepOutcome =
  /** Every chip stands at the cut `(end, −∞)`: all instructions and events that start before `end` have executed. */
  | { readonly kind: 'end' }
  /** A chip halted (breakpoint, `ebreak`, strict-mode fault): the board is in the cut of its key. */
  | { readonly kind: 'halted'; readonly chip: number; readonly haltReason: number }
  /** The stepped chip executed its instruction (`stepChip`); `result` is what `Machine.step()` returned. */
  | { readonly kind: 'stepped'; readonly chip: number; readonly result: RunResult }
  /** The frozen chip has the smallest key: the board stands in the cut of its key. */
  | { readonly kind: 'barrier'; readonly chip: number }
  | { readonly kind: 'timeRange'; readonly message: string };

/**
 * Run the chips in lockstep until every one of them stands at the cut `(endNs, −∞)` (or something stops the run).
 * `onSlice` is called after each slice with the number of the chip that ran (statistics for the benchmark).
 */
export function runLockstep(chips: readonly Machine[], cutOrEnd: Cut | number, opts: LockstepOptions = {}, onSlice?: (chip: number) => void): LockstepOutcome {
  const n = chips.length;
  const cut: Cut = typeof cutOrEnd === 'number' ? { timeNs: cutOrEnd, index: -1 } : cutOrEnd;
  const keys = new Float64Array(n);
  const stepChip = opts.stepChip ?? -1;
  const frozen = opts.frozenChip ?? -1;
  const keyOf = (i: number): number => {
    const m = chips[i]!;
    if (i === frozen) return m.progressNs();
    if (m.cpu.state === CpuState.HALTED) return Infinity;
    return m.progressNs();
  };
  for (let i = 0; i < n; i++) keys[i] = keyOf(i);
  try {
    for (;;) {
      // the keys can change without the chip running (a change of another driver it has not looked at yet, `Machine.unscannedNs`)
      for (let i = 0; i < n; i++) keys[i] = keyOf(i);
      // the smallest key among the chips that still have something before the cut, and the smallest key of all the others (ties: the smaller index first)
      let m = -1;
      let mt = Infinity;
      for (let i = 0; i < n; i++) {
        const k = keys[i]!;
        if (k < mt && (k < cutLimitNs(cut, i) || i === frozen)) {
          m = i;
          mt = k;
        }
      }
      if (m < 0) return { kind: 'end' };
      if (m === frozen) return { kind: 'barrier', chip: m };
      let s = -1;
      let st = Infinity;
      for (let i = 0; i < n; i++) {
        const k = keys[i]!;
        if (i !== m && k < st) {
          s = i;
          st = k;
        }
      }
      const endM = cutLimitNs(cut, m);
      const chip = chips[m]!;
      // the others stand at keys ≥ the smallest; a frozen chip stops us at its key like any other, the cut bounds everyone
      let limit = endM;
      if (s >= 0) {
        const l = sliceLimitNs(st, s, m);
        if (l < limit) limit = l;
      }
      if (limit > mt + 1 && hasWatcher(chips, m)) limit = mt + 1;
      const cl = clusterLimitNs(chips, m, keys);
      if (cl < limit) limit = cl < mt + 1 ? mt + 1 : cl;
      if (opts.maxSliceNs !== undefined && mt + opts.maxSliceNs < limit) limit = mt + opts.maxSliceNs;
      if (m === stepChip && chip.cpu.state === CpuState.SLEEP && mt + 1 < limit) limit = mt + 1; // a sleeping stepper wakes up, nothing more
      if (m === stepChip && chip.cpu.state !== CpuState.SLEEP) {
        // one instruction; the chip stays halted (reason STEP) until the board lets it go
        const result = chip.step(undefined, true);
        if (result.reason === 'flashWait') { // asleep now: it wakes up like a sleeping stepper
          keys[m] = keyOf(m);
          continue;
        }
        chip.runDueEvents();
        return { kind: 'stepped', chip: m, result };
      }
      const before = chip.cpu.cycles;
      const events = chip.sched.executed;
      const r = chip.runUntilNs(limit, { cutEvents: true });
      onSlice?.(m);
      switch (r.reason) {
        case 'limit':
        case 'sleepingForever':
          break;
        case 'halted':
          return { kind: 'halted', chip: m, haltReason: r.haltReason };
        case 'needSync':
          // Every other chip stands at a key ≥ this chip's, so every driver of a CHIP is valid (§6.4 pravidlo 1). A cluster of components
          // (Q-013) that the read advanced may have produced an edge the chip watches: its key dropped to the look it owes there, it goes on
          if (keyOf(m) < r.timeNs) break;
          throw new Error(`lockstep: chip ${m} needs net ${r.netId} at ${r.timeNs} ns although it has the smallest key (bug)`);
        case 'timeRange':
          return { kind: 'timeRange', message: r.message };
      }
      const key = keyOf(m);
      // (a key may drop to a look the chip owes at an edge a cluster of components produced meanwhile, Q-013)
      if (key < mt && chip.unscannedNs() > key) throw new Error(`lockstep: the key of chip ${m} went back from ${mt} to ${key} ns (bug)`);
      if (key === mt && chip.cpu.cycles === before && chip.sched.executed === events && chip.cpu.state !== CpuState.SLEEP && key < limit) {
        // no instruction, no event and no time passed although the limit is ahead: would loop for ever
        throw new Error(`lockstep: chip ${m} made no progress at ${mt} ns (limit ${limit} ns, bug)`);
      }
      keys[m] = key;
    }
  } catch (e) {
    if (e instanceof TimeRangeError) return { kind: 'timeRange', message: e.message };
    throw e;
  }
}
