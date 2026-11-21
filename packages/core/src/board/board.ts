// Board: N chips on one time axis (ZADANI.md §6.1, §6.2, §6.6). M2 contains the board with one or
// more chips WITHOUT connections (nets, components and the lockstep scheduler arrive in M4/M8);
// the API is already the final one: `runBatch()` advances the whole board by one batch of board
// time and ends on a cut at the batch boundary.
import { Machine } from '../machine';
import type { MachineConfig } from '../machine';
import { TimeRangeError } from '../time/timebase';

/** Default batch length: 1 ms of board time (ZADANI.md §6.6). */
export const DEFAULT_BATCH_NS = 1_000_000;

export interface BoardConfig {
  /** One entry per chip, in board order (the position is the chip index). */
  readonly chips: readonly MachineConfig[];
  /** Board seed for the stateless draws (ZADANI.md §6.8); passed to every chip. */
  readonly seed?: number;
  /** Batch length in nanoseconds (default 1 ms). The result must not depend on it. */
  readonly batchNs?: number;
}

export type BatchResult =
  /** The batch ended at its boundary: every running chip executed all instructions that start before it. */
  | { readonly reason: 'batch'; readonly timeNs: number }
  /** A chip halted (breakpoint, ebreak, step): the board stands at that chip's current instruction. */
  | { readonly reason: 'halted'; readonly chipId: string; readonly chipIndex: number; readonly timeNs: number; readonly haltReason: number }
  /** Board time exceeded 2^53 ns. */
  | { readonly reason: 'timeRange'; readonly message: string; readonly timeNs: number };

export class Board {
  readonly chips: Machine[];
  readonly seed: number;
  batchNs: number;
  private time = 0;

  constructor(config: BoardConfig) {
    if (config.chips.length < 1) throw new Error('a board needs at least one chip');
    this.seed = config.seed ?? 0;
    this.batchNs = config.batchNs ?? DEFAULT_BATCH_NS;
    this.chips = config.chips.map((c, index) => new Machine({ ...c, index, seed: this.seed, chipId: c.chipId ?? `chip${index}` }));
  }

  /** Current board time in nanoseconds (the end of the last completed batch). */
  get timeNs(): number {
    return this.time;
  }

  chip(id: string): Machine {
    const m = this.chips.find((c) => c.config.chipId === id);
    if (!m) throw new Error(`unknown chip "${id}"`);
    return m;
  }

  /**
   * Advance the board by one batch (or until `untilNs` if that is earlier). Chips that are halted
   * stay where they are; the batch ends early as soon as any chip halts.
   */
  runBatch(untilNs?: number): BatchResult {
    let end = this.time + this.batchNs;
    if (untilNs !== undefined && untilNs < end) end = untilNs;
    if (end <= this.time) return { reason: 'batch', timeNs: this.time };
    try {
      for (let i = 0; i < this.chips.length; i++) {
        const chip = this.chips[i]!;
        // cut (T, −∞): the chip executes every instruction whose start time is before `end`
        const r = chip.runUntilNs(end);
        switch (r.reason) {
          case 'limit':
          case 'sleepingForever':
            break;
          case 'halted':
            return { reason: 'halted', chipId: chip.config.chipId ?? `chip${i}`, chipIndex: i, timeNs: this.time = Math.min(end, chip.timeNs), haltReason: r.haltReason };
          case 'needSync':
            // no nets in M2: nothing can make a read valid later
            throw new Error(`chip ${i} asked for a synchronization with net ${r.netId} but the board has no nets yet`);
          case 'timeRange':
            return { reason: 'timeRange', message: r.message, timeNs: this.time };
        }
      }
    } catch (e) {
      if (e instanceof TimeRangeError) return { reason: 'timeRange', message: e.message, timeNs: this.time };
      throw e;
    }
    this.time = end;
    return { reason: 'batch', timeNs: end };
  }

  /** Run batches until board time `ns` (or a halt). Helper for tests and the CLI. */
  runUntilTime(ns: number): BatchResult {
    let r: BatchResult = { reason: 'batch', timeNs: this.time };
    while (this.time < ns) {
      r = this.runBatch(ns);
      if (r.reason !== 'batch') return r;
    }
    return r;
  }

  /** Resume all halted chips (a halted chip continues after the instruction it stopped on / its breakpoint). */
  resume(): void {
    for (const c of this.chips) c.cpu.resume();
  }
}
