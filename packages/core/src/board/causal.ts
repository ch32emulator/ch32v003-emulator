// Causal scheduler of the board (ZADANI.md §6.4, M9): the result is bit for bit the one of the lockstep (§6.7), but chips that do not
// influence each other run through long stretches instead of instruction by instruction. It stands on conservative PDES
// (lookahead) with lazy reads from the histories of the nets:
//
//  - Rule 0: the chip with the globally smallest key may always go on (the scheduler narrows down to lockstep, never deadlocks).
//  - Rule 1: a read of a net waits for the drivers (`NEED_SYNC` of the interruptible read, §5.4): the chip returns, the others catch up.
//  - Rule 2: a chip X executes only what starts before its HORIZON H(X) = min over its sensitive inputs s of
//    max(notBefore(s), E(driver of s) + lookahead(s)), E = the earliest possible change of the output of a chip. The horizons of
//    the whole board are computed at once as shortest paths of the graph "who can influence whom and after how long" (LBTS):
//    E of a running chip is its key, E of a sleeping chip is min(its own next event, its own horizon) (it wakes up only through
//    an event of its own or an edge of a driver), E of a halted chip is ∞.
//  - Rule 3: the chip with the smallest key runs to min(horizon, end of the batch).
//  - Rule 4: chips influence each other only through the histories of the drivers; the derived events (edges for EXTI, frames of
//    USART RX) are made by the receiving chip itself from the histories, in the range they already cover.
//
// The lookahead is a lower bound (never a value that depends on the speed of a chip that could be faster): a wrong lookahead of 0
// is slow but exact; a too long one would change results (the test "causal = lockstep" guards it).
import { CpuState } from '../cpu/cpu';
import type { Machine } from '../machine';
import type { Net } from '../nets/netset';
import { TimeRangeError } from '../time/timebase';
import { clusterOf } from '../components/cluster';
import { cutLimitNs, sliceLimitNs } from './lockstep';
import type { Cut, LockstepOptions, LockstepOutcome } from './lockstep';

export interface CausalOptions extends LockstepOptions {
  /** Test hook: chooses the chip to run among the chips that may run now (seeded permissible choices of the scheduler, §13). */
  pick?: (candidates: readonly number[]) => number;
  /** Called before a chip runs (a slice, or the instruction of a step): the board saves the state of the chip the first time it runs in a phase (§7.1). `limitNs` is Infinity for a step. */
  beforeRun?: (chip: number, limitNs: number) => void;
  /** Test hook: the slice of a chip is cut to a length chosen by this function (ns, ≥ 1). */
  sliceCap?: () => number;
  /** The board has clusters of components with behaviour (Q-013): a lone chip that watches one of them needs horizons too. */
  clusters?: boolean;
}

/** Does any chip watch a net driven by a cluster of components with behaviour? */
function watchesCluster(chips: readonly Machine[]): boolean {
  for (const c of chips) {
    const nets = c.nets.nets;
    for (const s of c.sensitiveInputs()) for (const d of nets[s.netId]!.drivers) if (clusterOf(d) !== null) return true;
  }
  return false;
}

export interface CausalStats {
  slices: number;
  needSync: number;
}

/** E (earliest change of the output) and H (horizon) of every chip, in ns; Infinity = never / unlimited. */
export interface Horizons {
  readonly earliest: Float64Array;
  readonly horizon: Float64Array;
  /** 1: the horizon holds only as long as the chip changes no pin that feeds a cluster it watches; its slice ends at such a change. */
  readonly ownChange: Uint8Array;
}

/** Horizons of the whole board (LBTS by Bellman–Ford over the graph of sensitive inputs). */
export function computeHorizons(chips: readonly Machine[], keys: Float64Array, frozen: number): Horizons {
  const n = chips.length;
  const earliest = new Float64Array(n);
  const horizon = new Float64Array(n).fill(Infinity);
  const sleeping = new Uint8Array(n);
  const own = new Float64Array(n);
  const ownChange = new Uint8Array(n);
  const inputs = chips.map((c) => c.sensitiveInputs());
  for (let i = 0; i < n; i++) {
    const c = chips[i]!;
    if (c.cpu.state === CpuState.HALTED && i !== frozen) earliest[i] = Infinity;
    else if (c.cpu.state === CpuState.SLEEP && !c.cpu.wakeCondition() && i !== frozen) {
      sleeping[i] = 1;
      own[i] = Math.min(c.ownEventNs(), c.unscannedNs()); // an edge recorded but not yet looked at is work of its own
      earliest[i] = own[i]!;
    } else earliest[i] = keys[i]!;
  }
  const nets = chips[0]!.nets;
  const chipE = (src: number): number => earliest[src]!;
  const driverBound = (net: Net, except: number): number => {
    let e = Infinity;
    for (const d of net.drivers) {
      if (d.source === except) continue;
      // a cluster of components with behaviour: its next event, or a reaction to the earliest change of one of its inputs (Q-013). The self-loop
      // through the cluster back to `except` counts only with the changes the chip has made: its slice ends at the next one (M41)
      const c = clusterOf(d);
      if (c !== null && c.dependsOn(except)) ownChange[except] = 1;
      const b = d.source < n ? earliest[d.source]! : c !== null ? c.earliestNs(n, chipE, except) : d.coveredUntilNs();
      if (b < e) e = b;
    }
    return e;
  };
  for (let round = 0; round <= n; round++) {
    let changed = false;
    for (let i = 0; i < n; i++) {
      let h = Infinity;
      for (const s of inputs[i]!) {
        const net = nets.nets[s.netId]!;
        const e = driverBound(net, i);
        const v = Math.max(s.notBeforeNs, e + s.lookaheadNs);
        if (v < h) h = v;
      }
      horizon[i] = h;
      if (sleeping[i] === 1) {
        const v = Math.min(own[i]!, h);
        if (v < earliest[i]!) {
          earliest[i] = v;
          changed = true;
        }
      }
    }
    if (!changed) break;
  }
  return { earliest, horizon, ownChange };
}

/**
 * Run the chips with the causal scheduler up to the cut. Returns like `runLockstep`. `stats` counts the slices (switches between chips)
 * and the interrupted reads.
 */
export function runCausal(chips: readonly Machine[], cutOrEnd: Cut | number, opts: CausalOptions = {}, onSlice?: (chip: number) => void, stats?: CausalStats): LockstepOutcome {
  const n = chips.length;
  const cut: Cut = typeof cutOrEnd === 'number' ? { timeNs: cutOrEnd, index: -1 } : cutOrEnd;
  const stepChip = opts.stepChip ?? -1;
  const frozen = opts.frozenChip ?? -1;
  const keys = new Float64Array(n);
  const blocked = new Uint8Array(n);
  const keyOf = (i: number): number => {
    const m = chips[i]!;
    if (i !== frozen && m.cpu.state === CpuState.HALTED) return Infinity;
    return m.progressNs();
  };
  for (let i = 0; i < n; i++) keys[i] = keyOf(i);
  const candidates: number[] = [];
  const eff = new Float64Array(n);
  try {
    for (;;) {
      // the keys can change without the chip running: a change of another driver that the chip has not looked at yet (`unscannedNs`)
      for (let i = 0; i < n; i++) keys[i] = keyOf(i);
      // E of every chip and the horizons (LBTS); the chip with the smallest "potential activity" min(key, E) goes first (rule 0):
      // a sleeping chip whose key is far away may still be woken by the edge of a running one earlier than its key says
      const hz = n > 1 || (opts.clusters === true && watchesCluster(chips)) ? computeHorizons(chips, keys, frozen) : null;
      for (let i = 0; i < n; i++) eff[i] = hz === null ? keys[i]! : Math.min(keys[i]!, hz.earliest[i]!);
      let g = -1;
      let gt = Infinity;
      for (let i = 0; i < n; i++) {
        const k = eff[i]!;
        if (k < gt && blocked[i] === 0 && (k < cutLimitNs(cut, i) || i === frozen)) {
          g = i;
          gt = k;
        }
      }
      if (g < 0) {
        let waiting = false;
        for (let i = 0; i < n; i++) if (blocked[i] === 1 && eff[i]! < cutLimitNs(cut, i)) waiting = true;
        if (waiting) throw new Error(`causal: every chip that has something to do waits for another one (eff ${Array.from(eff)} keys ${Array.from(keys)} blocked ${Array.from(blocked)} horizon ${hz ? Array.from(hz.horizon) : '-'} cut ${cut.timeNs}, bug)`);
        return { kind: 'end' };
      }
      if (g === frozen) return { kind: 'barrier', chip: g };
      let m = g;
      if (opts.pick !== undefined && hz !== null) {
        candidates.length = 0;
        for (let i = 0; i < n; i++) {
          if (i === frozen || blocked[i] === 1) continue;
          if (eff[i]! < cutLimitNs(cut, i) && (i === g || keys[i]! < hz.horizon[i]!)) candidates.push(i);
        }
        m = candidates[opts.pick(candidates)]!;
      }
      const chip = chips[m]!;
      const mt = keys[m]!;
      let limit = cutLimitNs(cut, m);
      if (hz !== null) {
        let h = hz.horizon[m]!;
        if (m === g) {
          // rule 0: at least what the lockstep would give, measured by the potential activity of the others
          let s = -1;
          let st = Infinity;
          for (let i = 0; i < n; i++) if (i !== m && blocked[i] === 0 && eff[i]! < st) {
            s = i;
            st = eff[i]!;
          }
          // (the chip with the smallest key always executes at least what starts at its key: it cannot wait for a chip that waits for it)
          h = Math.max(h, s >= 0 ? sliceLimitNs(st, s, m) : -Infinity, eff[m]! + 1);
        }
        if (h < limit) limit = h;
      }
      // A change of a watched net that is already recorded changes the state of the receiver (a frame starts): the horizon computed
      // above does not know it yet, so the chip runs only until it has looked at it and the horizons are computed again.
      const owed = chip.unscannedNs();
      if (owed < Infinity && owed + 1 < limit) limit = owed + 1;
      const cap = opts.sliceCap !== undefined ? opts.sliceCap() : opts.maxSliceNs;
      if (cap !== undefined && eff[m]! + cap < limit) limit = eff[m]! + cap;
      if (m === stepChip && chip.cpu.state === CpuState.SLEEP && eff[m]! + 1 < limit) limit = eff[m]! + 1;
      if (m === stepChip && chip.cpu.state !== CpuState.SLEEP) {
        opts.beforeRun?.(m, Infinity);
        const result = chip.step(undefined, true);
        if (result.reason === 'flashWait') { // asleep now: it wakes up like a sleeping stepper
          keys[m] = keyOf(m);
          blocked.fill(0);
          continue;
        }
        chip.runDueEvents();
        return { kind: 'stepped', chip: m, result };
      }
      if (limit <= eff[m]! && m !== g) {
        blocked[m] = 1; // nothing to run before its horizon: another chip must go first
        continue;
      }
      const before = chip.cpu.cycles;
      const events = chip.sched.executed;
      opts.beforeRun?.(m, limit);
      chip.endsOnOwnChange = hz !== null && hz.ownChange[m] === 1;
      const r = chip.runUntilNs(limit, { cutEvents: true });
      chip.endsOnOwnChange = false;
      onSlice?.(m);
      if (stats) stats.slices++;
      switch (r.reason) {
        case 'limit':
        case 'sleepingForever':
          break;
        case 'halted':
          return { kind: 'halted', chip: m, haltReason: r.haltReason };
        case 'needSync': {
          // the chip ran through a stretch and then needed a net whose driver is behind: it waits for the other chips
          const now = keyOf(m);
          const advanced = now !== keys[m] || chip.cpu.cycles !== before;
          // the read made a cluster of components produce an edge the chip watches (Q-013): its key dropped to the look it owes there,
          // so it does not wait for another chip, it goes on with that look
          const owesLook = now < r.timeNs;
          keys[m] = now;
          if (stats) stats.needSync++;
          if (advanced) blocked.fill(0); // it moved before it had to wait: the waiting of the others may be over
          if (!owesLook) blocked[m] = 1;
          continue;
        }
        case 'timeRange':
          return { kind: 'timeRange', message: r.message };
      }
      const key = keyOf(m);
      // (the key of a sleeping chip may drop below the old one: onRunStart plans a look at an edge recorded meanwhile)
      const moved = key !== mt || chip.cpu.cycles !== before || chip.sched.executed !== events;
      keys[m] = key;
      if (!moved) {
        // the chip could not do anything (its horizon is the key of a chip that stands still): the others go first
        if (blocked.every((b, i) => b === 1 || i === m)) throw new Error(`causal: chip ${m} made no progress at ${mt} ns (limit ${limit} ns; eff ${Array.from(eff)} keys ${Array.from(keys)} horizon ${hz ? Array.from(hz.horizon) : '-'} earliest ${hz ? Array.from(hz.earliest) : '-'} blocked ${Array.from(blocked)}, bug)`);
        blocked[m] = 1;
      } else blocked.fill(0);
    }
  } catch (e) {
    if (e instanceof TimeRangeError) return { kind: 'timeRange', message: e.message };
    throw e;
  }
}
