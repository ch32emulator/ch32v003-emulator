// Types and the storage of the reverse debugging (ZADANI.md §7.1, §7.4, M15, M19): checkpoints of the whole board, the order of cuts,
// the retention policy (spacing by age and memory budget). The machinery that uses them lives in `Board` (it needs the private state).
import type { WarningRecord } from '../assumptions';
import type { LoadedElf } from '../loader/elf';
import type { ChipImage } from '../machine';
import type { HistoryNeeds } from '../nets/netset';
import type { StateImage } from '../snapshot/pages';
import type { Cut } from './lockstep';

/** One zone of the recording: checkpoints not older than `ageNs` are kept at least `intervalNs` apart. */
export interface SpacingZone {
  readonly ageNs: number;
  readonly intervalNs: number;
}

/**
 * Default spacing (docs/REVERSE.md, measured in docs/BENCHMARKS.md, M19): dense in the near past, where a reverse step or a short move of
 * the slider goes (the replay costs the distance to the checkpoint before the target), sparser further back.
 */
export const DEFAULT_SPACING: readonly SpacingZone[] = [
  { ageNs: 2_000_000_000, intervalNs: 1_000_000 },
  { ageNs: 10_000_000_000, intervalNs: 5_000_000 },
  { ageNs: Infinity, intervalNs: 10_000_000 },
];
/** Default spacing while the whole board sleeps: a replay of sleep is cheap, so the checkpoints would only cost time and memory. */
export const SLEEP_INTERVAL_NS = 10_000_000;
/** Default memory budget of the checkpoints and the net histories kept for them (bytes). */
export const DEFAULT_CHECKPOINT_BUDGET_BYTES = 64 * 1024 * 1024;
/** Size of one entry of a net history: key (time 8, index 4, order 8) and state 1 byte (`History`). */
export const HISTORY_ENTRY_BYTES = 21;
/** Memory of a checkpoint besides its pages and tables (objects and arrays, measured on the heap, docs/BENCHMARKS.md; 90 of it are `needs`). */
export const CHECKPOINT_OVERHEAD_BYTES = 370;
export const CHIP_IMAGE_OVERHEAD_BYTES = 110;

export interface ReverseConfig {
  /**
   * Distance of the checkpoints in board time (ns), the same in the whole recording; a checkpoint is taken at the first batch boundary at
   * least this far from the last one. Default: `DEFAULT_SPACING` (dense in the near past, sparser further back).
   */
  readonly intervalNs?: number;
  /** Memory budget (bytes) of the checkpoints and of the net histories kept for them; when it is exceeded the older checkpoints get sparser. */
  readonly budgetBytes?: number;
}

/**
 * Snapshot of the whole board in a cut (a batch boundary), the starting point of every replay (§7.1). It is complete: the tables of the
 * chips refer to every page of their memories and state, shared with other checkpoints where nothing changed.
 */
export interface Checkpoint {
  /** The cut where the board stood (a batch boundary: index −1). */
  readonly cut: Cut;
  /** Entries of the input journal applied up to here. */
  readonly journalLen: number;
  /** How far back before the cut a run from here still reads the histories of the nets: they are kept so far for the oldest checkpoint. */
  readonly needs: HistoryNeeds;
  /** Chips WITHOUT pin histories (they are truncated on restore). */
  readonly chips: readonly ChipImage[];
  readonly clusters: readonly StateImage[];
  /** Components without behaviour, pins forced from the UI, counts of the warnings of the components. */
  readonly parts: StateImage;
  /** Pins forced from the UI so far (`chip.PD3`), in the order of their state in `parts`. */
  readonly stimuli: readonly string[];
  readonly partWarnings: readonly WarningRecord[];
  readonly elfs: ReadonlyArray<{ readonly elf: LoadedElf | null; readonly modified: boolean }>;
  /** Firmware files as loaded through the board (session file, §7.4). */
  readonly firmware: ReadonlyArray<FirmwareSource | null>;
}

export function releaseCheckpoint(c: Checkpoint): void {
  for (const x of c.chips) x.release();
  for (const x of c.clusters) x.release();
  c.parts.release();
}

/** A firmware file the board loaded (kept to fingerprint it in a session file and to embed it). */
export interface FirmwareSource {
  readonly name: string;
  readonly bytes: Uint8Array;
}

/** `a` is before or at `b`: `(t, i)` order of cuts (§6.2). */
export function cutLE(a: Cut, b: Cut): boolean {
  return a.timeNs < b.timeNs || (a.timeNs === b.timeNs && a.index <= b.index);
}

export function cutLT(a: Cut, b: Cut): boolean {
  return a.timeNs < b.timeNs || (a.timeNs === b.timeNs && a.index < b.index);
}

export function cutEq(a: Cut, b: Cut): boolean {
  return a.timeNs === b.timeNs && a.index === b.index;
}

/** New checkpoints between two passes of the spacing by age: the pass looks at the whole list, so its cost per checkpoint stays small. */
const PASS_EVERY = 256;

/**
 * The checkpoints of a recording, oldest first. What is dropped is given to `release` (its pages go back unless another checkpoint uses
 * them); the order and the cuts are all the list needs to know about a checkpoint.
 */
export class CheckpointList<T extends { readonly cut: Cut }> {
  private items: T[] = [];
  private sincePass = 0;

  constructor(
    private readonly spacing: readonly SpacingZone[],
    private readonly release: (c: T) => void,
  ) {}

  get length(): number {
    return this.items.length;
  }
  at(i: number): T {
    return this.items[i]!;
  }
  get oldest(): T | undefined {
    return this.items[0];
  }
  get newest(): T | undefined {
    return this.items[this.items.length - 1];
  }

  /** Is a checkpoint due `sinceNs` after the last one? (`asleep`: nobody on the board has been awake since.) */
  due(sinceNs: number, asleep: () => boolean): boolean {
    if (sinceNs < this.spacing[0]!.intervalNs) return false;
    // (a spacing set by the user is kept as it is)
    return this.spacing.length === 1 || sinceNs >= SLEEP_INTERVAL_NS || !asleep();
  }

  push(c: T): void {
    this.items.push(c);
    if (++this.sincePass >= PASS_EVERY) {
      this.sincePass = 0;
      this.applySpacing(c.cut.timeNs);
    }
  }

  /** Index of the last checkpoint at or before `cut`, or −1 (binary search: the cost does not grow with the length of the recording). */
  indexAtOrBefore(cut: Cut): number {
    let lo = -1;
    let hi = this.items.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (cutLE(this.items[mid]!.cut, cut)) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  }

  /** Drop the newest one (another future begins, §7.3). */
  pop(): void {
    const c = this.items.pop();
    if (c !== undefined) this.release(c);
  }

  clear(): void {
    for (const c of this.items) this.release(c);
    this.items = [];
    this.sincePass = 0;
  }

  /** The zones of `spacing` by the age of the checkpoints; the oldest and the newest one always stay. */
  private applySpacing(nowNs: number): void {
    if (this.spacing.length < 2) return;
    let last = -Infinity;
    const end = this.items.length - 1;
    this.keep((c, i) => {
      const t = c.cut.timeNs;
      const age = nowNs - t;
      let z = 0;
      while (age > this.spacing[z]!.ageNs) z++;
      if (i !== end && t - last < this.spacing[z]!.intervalNs) return false;
      last = t;
      return true;
    });
  }

  /**
   * The memory budget is exceeded: every second checkpoint of the OLDER half goes, so the recent past stays dense and the reach into the
   * past grows (§7.1). The oldest one (the beginning of the recording) and the newer half stay. False when there is nothing to thin.
   */
  thin(): boolean {
    const half = this.items.length >> 1;
    if (half < 2) return false;
    this.keep((_, i) => i >= half || (i & 1) === 0);
    return true;
  }

  /** Give up the oldest `n` (never the newest one): the recording starts later. */
  dropOldest(n: number): void {
    const k = Math.min(n, this.items.length - 1);
    this.keep((_, i) => i >= k);
  }

  private keep(f: (c: T, i: number) => boolean): void {
    let w = 0;
    const n = this.items.length;
    for (let i = 0; i < n; i++) {
      const c = this.items[i]!;
      if (f(c, i)) this.items[w++] = c;
      else this.release(c);
    }
    this.items.length = w;
  }
}

/** One position of the board for the UI and the GDB stub: how far back and forth the recording reaches. */
export interface Timeline {
  /** Is the recording on (`reverse` in the board configuration)? */
  readonly enabled: boolean;
  /** Board time of the oldest checkpoint: the beginning of what can be reached. */
  readonly startNs: number;
  /** Board time of the present (the furthest the board has run); the board may stand earlier (`nowNs`). */
  readonly endNs: number;
  /** Where the board stands. */
  readonly nowNs: number;
  readonly checkpoints: number;
  /** Memory of the checkpoints and the histories (bytes). */
  readonly bytes: number;
  /** Does the board stand in the past (entries of the journal still wait to be applied)? */
  readonly inPast: boolean;
}

/** Result of a reverse operation. */
export type ReverseOutcome =
  /** The board stands in the cut where the chip stopped; `chipId` is the chip that stopped, `haltReason` the reason (`step`, `breakpoint`). */
  | { readonly kind: 'stopped'; readonly chipId: string; readonly timeNs: number; readonly haltReason: number }
  /** There is nothing earlier: the board stands at the beginning of the recording (GDB: `replaylog:begin`). */
  | { readonly kind: 'begin'; readonly timeNs: number }
  /** Reverse debugging is not available (switched off, or the board has not run yet). */
  | { readonly kind: 'unavailable'; readonly message: string };
