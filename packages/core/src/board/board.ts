// Board: N chips on one time axis (ZADANI.md §6.1, §6.2, §6.6, §10.2). M2 contains the board with one or
// more chips WITHOUT connections (nets, components and the lockstep scheduler arrive in M4/M8);
// the API is already the final one: `runBatch()` advances the whole board by one batch of board
// time and ends on a cut at the batch boundary.
//
// M3 adds the debug API of the board (§10.2): holds, halt / resume / step / reset, the confirmed time
// (§6.5) with the console output and warnings released only up to it, and the input journal (§7.1).
import type { WarningRecord } from '../assumptions';
import { HaltReason } from '../cpu/cpu';
import type { JournalWrite } from '../debug/chipDebug';
import type { LoadedElf } from '../loader/elf';
import { Machine } from '../machine';
import type { MachineConfig, MachineSnapshot } from '../machine';
import { TimeRangeError } from '../time/timebase';
import { applyProfile } from './profiles';
import type { ProfileName } from './profiles';
import { utf8Encode } from '../util/utf8';

/** Default batch length: 1 ms of board time (ZADANI.md §6.6). */
export const DEFAULT_BATCH_NS = 1_000_000;

export interface BoardConfig {
  /** One entry per chip, in board order (the position is the chip index). */
  readonly chips: readonly MachineConfig[];
  /** Board seed for the stateless draws (ZADANI.md §6.8); passed to every chip. */
  readonly seed?: number;
  /** Batch length in nanoseconds (default 1 ms). The result must not depend on it. */
  readonly batchNs?: number;
  /** Profile (ZADANI.md §6.8), default `dev`: its settings are the defaults of every chip. */
  readonly profile?: ProfileName;
}

export type BatchResult =
  /** The batch ended at its boundary: every running chip executed all instructions that start before it. */
  | { readonly reason: 'batch'; readonly timeNs: number }
  /** A chip halted (breakpoint, ebreak, step): the board stands at that chip's current instruction. */
  | { readonly reason: 'halted'; readonly chipId: string; readonly chipIndex: number; readonly timeNs: number; readonly haltReason: number }
  /** A chip is held (halted by the UI or a GDB session): the board does not run (ZADANI.md §10.2). */
  | { readonly reason: 'held'; readonly holds: readonly Hold[]; readonly timeNs: number }
  /** Board time exceeded 2^53 ns. */
  | { readonly reason: 'timeRange'; readonly message: string; readonly timeNs: number };

/** Who keeps a chip stopped: the UI, or the GDB session attached to the chip (ZADANI.md §10.2, §10.4). */
export type HoldOwner = 'ui' | 'gdb';
export interface Hold {
  readonly chipId: string;
  readonly owner: HoldOwner;
}

/** Console output of one chip (debug printf), stamped with board time. */
export interface BoardOutput {
  readonly chipId: string;
  readonly timeNs: number;
  readonly bytes: Uint8Array;
}

/** One entry of the input journal (ZADANI.md §7.1): everything from outside the board with its board time. */
export type JournalEntry = { readonly timeNs: number; readonly chipId: string } & (
  | { readonly kind: 'console'; readonly bytes: Uint8Array }
  | { readonly kind: 'debugger'; readonly attached: boolean }
  | { readonly kind: 'coldReset' }
  | { readonly kind: 'loadElf'; readonly size: number }
  | JournalWrite
);

export type BoardEvent =
  | { readonly type: 'halted'; readonly chipId: string; readonly timeNs: number; readonly reason: number }
  | { readonly type: 'resumed'; readonly chipId: string }
  | { readonly type: 'waitingFor'; readonly holds: readonly Hold[] };

export function haltReasonName(reason: number): string {
  switch (reason) {
    case HaltReason.BREAKPOINT: return 'breakpoint';
    case HaltReason.EBREAK: return 'ebreak';
    case HaltReason.STEP: return 'step';
    case HaltReason.PAUSE: return 'pause';
    case HaltReason.RESET: return 'reset';
    default: return 'none';
  }
}

export class Board {
  readonly chips: Machine[];
  readonly seed: number;
  readonly profile: ProfileName;
  batchNs: number;
  /** The input journal: console input, debugger writes and resets with their board time (ZADANI.md §7.1). */
  readonly journal: JournalEntry[] = [];
  private time = 0;
  private readonly holdSet = new Map<string, Set<HoldOwner>>();
  private readonly sessions = new Set<string>();
  private outputs: BoardOutput[] = [];
  private readonly listeners = new Set<(e: BoardEvent) => void>();

  constructor(config: BoardConfig) {
    if (config.chips.length < 1) throw new Error('a board needs at least one chip');
    this.seed = config.seed ?? 0;
    this.batchNs = config.batchNs ?? DEFAULT_BATCH_NS;
    this.profile = config.profile ?? 'dev';
    this.chips = config.chips.map((c, index) => new Machine({ ...applyProfile(this.profile, c, this.seed), index, seed: this.seed, chipId: c.chipId ?? `chip${index}` }));
    for (const chip of this.chips) {
      const chipId = chip.config.chipId!;
      chip.onDebugOutput = (timeNs, bytes) => this.outputs.push({ chipId, timeNs, bytes });
      chip.debug.journal = (entry) => this.journal.push({ timeNs: this.time, chipId, ...entry });
    }
  }

  /** Current board time in nanoseconds (the end of the last completed batch). */
  get timeNs(): number {
    return this.time;
  }

  /**
   * Confirmed time (ZADANI.md §6.5): nothing before it can still change. With one lockstep board it is
   * the cut of the last batch; outputs and warnings are shown only up to it.
   */
  get confirmedTimeNs(): number {
    return this.time;
  }

  chip(id: string): Machine {
    const m = this.chips.find((c) => c.config.chipId === id);
    if (!m) throw new Error(`unknown chip "${id}"`);
    return m;
  }

  chipIdOf(index: number): string {
    return this.chips[index]!.config.chipId!;
  }

  // ------------------------------------------------------------------ run

  /**
   * Advance the board by one batch (or until `untilNs` if that is earlier). Chips that are halted
   * stay where they are; the batch ends early as soon as any chip halts. A board with a held chip
   * does not run at all (ZADANI.md §10.2).
   */
  runBatch(untilNs?: number): BatchResult {
    const held = this.holds();
    if (held.length > 0) return { reason: 'held', holds: held, timeNs: this.time };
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
          case 'halted': {
            const chipId = this.chipIdOf(i);
            this.time = Math.min(end, chip.timeNs);
            this.holdChip(chipId, this.sessions.has(chipId) ? 'gdb' : 'ui');
            this.emit({ type: 'halted', chipId, timeNs: this.time, reason: r.haltReason });
            return { reason: 'halted', chipId, chipIndex: i, timeNs: this.time, haltReason: r.haltReason };
          }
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

  // ---------------------------------------------------------------- holds

  /** Chips that keep the board stopped, with the owner of each hold (ZADANI.md §10.2). */
  holds(): Hold[] {
    const out: Hold[] = [];
    for (const [chipId, owners] of this.holdSet) for (const owner of owners) out.push({ chipId, owner });
    return out;
  }

  /** The board runs only when nobody holds a chip. */
  get running(): boolean {
    return this.holdSet.size === 0;
  }

  /** Is a debugger session (GDB) attached to the chip? A stop is then held by the session (§10.4). */
  attachSession(chipId: string): void {
    this.chip(chipId);
    this.sessions.add(chipId);
  }

  detachSession(chipId: string): void {
    this.sessions.delete(chipId);
    this.release(chipId, 'gdb');
  }

  hasSession(chipId: string): boolean {
    return this.sessions.has(chipId);
  }

  /** Mark `chipId` as held by `owner` (the chip stays halted until every hold is released). */
  holdChip(chipId: string, owner: HoldOwner): void {
    let set = this.holdSet.get(chipId);
    if (!set) this.holdSet.set(chipId, (set = new Set()));
    const had = set.size;
    set.add(owner);
    if (set.size !== had) this.emit({ type: 'waitingFor', holds: this.holds() });
  }

  /** Release one hold; when it was the last one of a halted chip, the chip resumes. */
  release(chipId: string, owner: HoldOwner): void {
    const set = this.holdSet.get(chipId);
    if (!set || !set.delete(owner)) return;
    if (set.size === 0) {
      this.holdSet.delete(chipId);
      this.chip(chipId).debug.resume();
      this.emit({ type: 'resumed', chipId });
    }
    this.emit({ type: 'waitingFor', holds: this.holds() });
  }

  /** Release every hold of `owner` (UI Run); chips that are still held by someone else stay halted. */
  resumeOwner(owner: HoldOwner): void {
    for (const chipId of [...this.holdSet.keys()]) this.release(chipId, owner);
  }

  /** Force-resume everything (all holds are dropped). */
  resume(): void {
    for (const chipId of [...this.holdSet.keys()]) {
      for (const owner of [...(this.holdSet.get(chipId) ?? [])]) this.release(chipId, owner);
    }
    for (const c of this.chips) c.cpu.resume();
  }

  /**
   * Halt every chip that is running, between instructions (pause from the UI or Ctrl-C from GDB;
   * ZADANI.md §6.6: the board stands at the batch boundary). The halt is held by the session of the chip
   * when there is one, else by the UI.
   */
  halt(reason: number = HaltReason.PAUSE, onlyChip?: string): void {
    for (let i = 0; i < this.chips.length; i++) {
      const chip = this.chips[i]!;
      const chipId = this.chipIdOf(i);
      if (onlyChip !== undefined && chipId !== onlyChip) continue;
      if (!chip.debug.halted) chip.debug.halt(reason);
      this.holdChip(chipId, this.sessions.has(chipId) ? 'gdb' : 'ui');
      this.emit({ type: 'halted', chipId, timeNs: this.time, reason: chip.cpu.haltReason });
    }
  }

  /**
   * Execute exactly one instruction of `chipId` and stop it again (ZADANI.md §10.2). Board time moves to
   * the chip's time; the other chips run up to it unless they are halted (no nets yet: they are independent).
   * The chip must be halted (held) or the call halts it first.
   */
  step(chipId: string, owner: HoldOwner = 'ui'): BatchResult {
    const chip = this.chip(chipId);
    if (!chip.debug.halted) chip.debug.halt(HaltReason.PAUSE);
    const r = chip.step();
    this.holdChip(chipId, owner);
    if (r.reason === 'timeRange') return { reason: 'timeRange', message: r.message, timeNs: this.time };
    if (chip.timeNs > this.time) this.time = chip.timeNs;
    for (const other of this.chips) {
      if (other === chip || other.debug.halted) continue;
      other.runUntilNs(this.time);
    }
    const haltReason = chip.cpu.haltReason;
    this.emit({ type: 'halted', chipId, timeNs: this.time, reason: haltReason });
    return { reason: 'halted', chipId, chipIndex: chip.config.index, timeNs: this.time, haltReason };
  }

  /** Reset one chip like SYSRESET (SRAM survives, A-027); with `halt` it stops before the first instruction. */
  resetChip(chipId: string, opts: { halt?: boolean } = {}): void {
    const chip = this.chip(chipId);
    chip.debug.resetChip(opts);
    if (opts.halt === true) {
      this.holdChip(chipId, this.sessions.has(chipId) ? 'gdb' : 'ui');
      this.emit({ type: 'halted', chipId, timeNs: this.time, reason: HaltReason.RESET });
    }
  }

  /** Reset the whole board; `cold` is a power cycle (SRAM and registers get the configured pattern, ZADANI.md §6.8). */
  reset(opts: { cold?: boolean } = {}): void {
    for (let i = 0; i < this.chips.length; i++) {
      const chip = this.chips[i]!;
      const chipId = this.chipIdOf(i);
      if (opts.cold === true) {
        chip.powerOn();
        this.journal.push({ timeNs: this.time, chipId, kind: 'coldReset' });
      } else {
        chip.debug.resetChip();
      }
      // the reset leaves the chip running: nobody holds it any more
      if (this.holdSet.delete(chipId)) this.emit({ type: 'resumed', chipId });
    }
    this.emit({ type: 'waitingFor', holds: this.holds() });
  }

  /**
   * Load a firmware image into the flash of `chipId` and power-cycle that chip (a cold start: SRAM and
   * registers get the configured pattern). Any hold of the chip is dropped.
   */
  loadElf(chipId: string, bytes: Uint8Array): LoadedElf {
    const chip = this.chip(chipId);
    const elf = chip.loadElf(bytes);
    chip.powerOn();
    this.journal.push({ timeNs: this.time, chipId, kind: 'loadElf', size: bytes.length });
    if (this.holdSet.delete(chipId)) {
      this.emit({ type: 'resumed', chipId });
      this.emit({ type: 'waitingFor', holds: this.holds() });
    }
    return elf;
  }

  // ------------------------------------------------------------- console

  /**
   * Text typed in the console of `chipId`. Its time is the nearest batch boundary, which is the current
   * board time because the board is between batches whenever a command arrives (ZADANI.md §6.6, §7.1).
   */
  sendConsoleInput(chipId: string, input: string | Uint8Array): void {
    const bytes = typeof input === 'string' ? utf8Encode(input) : input.slice();
    this.chip(chipId).sendConsoleInput(bytes);
    this.journal.push({ timeNs: this.time, chipId, kind: 'console', bytes });
  }

  /** Attach / detach the emulated programmer of a chip (a change of configuration at the batch boundary). */
  setDebuggerAttached(chipId: string, attached: boolean): void {
    this.chip(chipId).setDebuggerAttached(attached);
    this.journal.push({ timeNs: this.time, chipId, kind: 'debugger', attached });
  }

  /**
   * Console output up to the confirmed time (ZADANI.md §6.5), in board-time order; later output stays
   * queued until a later batch confirms it.
   */
  takeConfirmedOutput(): BoardOutput[] {
    const limit = this.confirmedTimeNs;
    const ready: BoardOutput[] = [];
    const rest: BoardOutput[] = [];
    for (const o of this.outputs) (o.timeNs < limit ? ready : rest).push(o);
    this.outputs = rest;
    ready.sort((a, b) => a.timeNs - b.timeNs);
    return ready;
  }

  /** Warnings of all chips (de-duplicated, with counts) whose first occurrence is confirmed (ZADANI.md §6.5, §11). */
  warnings(): WarningRecord[] {
    const out: WarningRecord[] = [];
    for (const c of this.chips) for (const w of c.warnings.records) if (w.timeNs < this.confirmedTimeNs) out.push(w);
    return out.sort((a, b) => a.timeNs - b.timeNs);
  }

  // --------------------------------------------------------------- events

  onEvent(listener: (e: BoardEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit(e: BoardEvent): void {
    for (const l of this.listeners) l(e);
  }

  // ------------------------------------------------------------ snapshots

  /** Snapshot of every chip (the board is between batches, so this is a consistent cut). */
  saveState(): { timeNs: number; chips: MachineSnapshot[] } {
    return { timeNs: this.time, chips: this.chips.map((c) => c.saveState()) };
  }
}
