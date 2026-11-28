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

/**
 * End of the slice (exclusive, board time in ns) in which chip `index` may run while the smallest key of the other chips is
 * `(otherNs, otherIndex)`: it executes every instruction and event whose key is smaller. A chip with a smaller index also
 * executes what starts exactly at `otherNs` (its key `(t, index)` is smaller); one with a larger index does not.
 */
export function sliceLimitNs(otherNs: number, otherIndex: number, index: number): number {
  return index < otherIndex ? otherNs + 1 : otherNs;
}

export interface LockstepOptions {
  /** This chip executes exactly one instruction (an interrupt entry plus the first handler instruction count as one) when it is the smallest and awake: stepping (§10.4). */
  stepChip?: number;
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
export function runLockstep(chips: readonly Machine[], endNs: number, opts: LockstepOptions = {}, onSlice?: (chip: number) => void): LockstepOutcome {
  const n = chips.length;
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
      // the two smallest keys (ties: the smaller index first)
      let m = -1;
      let mt = Infinity;
      let s = -1;
      let st = Infinity;
      for (let i = 0; i < n; i++) {
        const k = keys[i]!;
        if (k < mt) {
          s = m;
          st = mt;
          m = i;
          mt = k;
        } else if (k < st) {
          s = i;
          st = k;
        }
      }
      if (m < 0 || mt >= endNs) return { kind: 'end' };
      if (m === frozen) return { kind: 'barrier', chip: m };
      const chip = chips[m]!;
      // the others stand at keys ≥ the smallest; a frozen chip stops us at its key like any other, `end` bounds everyone
      let limit = endNs;
      if (s >= 0) {
        const l = sliceLimitNs(st, s, m);
        if (l < limit) limit = l;
      }
      if (m === stepChip && chip.cpu.state === CpuState.SLEEP && mt + 1 < limit) limit = mt + 1; // a sleeping stepper wakes up, nothing more
      if (m === stepChip && chip.cpu.state !== CpuState.SLEEP) {
        // one instruction; the chip stays halted (reason STEP) until the board lets it go
        const result = chip.step();
        chip.runDueEvents();
        return { kind: 'stepped', chip: m, result };
      }
      const before = chip.cpu.cycles;
      const r = chip.runUntilNs(limit, { cutEvents: true });
      onSlice?.(m);
      switch (r.reason) {
        case 'limit':
        case 'sleepingForever':
          break;
        case 'halted':
          return { kind: 'halted', chip: m, haltReason: r.haltReason };
        case 'needSync':
          // Cannot happen: every other chip stands at a key ≥ this chip's, so every driver of every net is valid (§6.4 pravidlo 1)
          throw new Error(`lockstep: chip ${m} needs net ${r.netId} at ${r.timeNs} ns although it has the smallest key (bug)`);
        case 'timeRange':
          return { kind: 'timeRange', message: r.message };
      }
      const key = keyOf(m);
      if (key < mt) throw new Error(`lockstep: the key of chip ${m} went back from ${mt} to ${key} ns (bug)`);
      if (key === mt && chip.cpu.cycles === before && chip.cpu.state !== CpuState.SLEEP && key < limit) {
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
