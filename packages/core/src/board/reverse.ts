// Types and pure helpers of the reverse debugging (ZADANI.md §7.1, §7.4, M15): checkpoints of the whole board, the order of cuts,
// the retention policy (spacing and memory budget). The machinery that uses them lives in `Board` (it needs the private state).
import type { ClusterState } from '../components/cluster';
import type { LoadedElf } from '../loader/elf';
import type { MachineSnapshot } from '../machine';
import type { Cut } from './lockstep';

/** Default distance of the checkpoints in board time (ns): the replay of a reverse step is at most about this long. */
export const DEFAULT_CHECKPOINT_INTERVAL_NS = 10_000_000;
/** Default memory budget of the checkpoints and the net histories kept for them (bytes). */
export const DEFAULT_CHECKPOINT_BUDGET_BYTES = 64 * 1024 * 1024;
/** Estimated size of one entry of a net history: key (time 8, index 4, order 8) and state 1 byte (`History`). */
export const HISTORY_ENTRY_BYTES = 21;

export interface ReverseConfig {
  /** Distance of the checkpoints in board time (ns); a checkpoint is taken at the first batch boundary at least this far from the last one. */
  readonly intervalNs?: number;
  /** Memory budget (bytes) of the checkpoints and of the net histories kept for them; when it is exceeded the older checkpoints get sparser. */
  readonly budgetBytes?: number;
}

/** Snapshot of the whole board at a batch boundary, the starting point of every replay (§7.1). */
export interface Checkpoint {
  /** The cut where the board stood (a batch boundary: index −1). */
  readonly cut: Cut;
  /** Entries of the input journal applied up to here. */
  readonly journalLen: number;
  /** Chips WITHOUT pin histories (they are truncated on restore) and without the flash image (`flash` below). */
  readonly chips: readonly MachineSnapshot[];
  /** Flash images, shared by consecutive checkpoints while they do not change. */
  readonly flash: readonly Uint8Array[];
  readonly elfs: ReadonlyArray<{ readonly elf: LoadedElf | null; readonly modified: boolean }>;
  /** Firmware files as loaded through the board (session file, §7.4). */
  readonly firmware: ReadonlyArray<FirmwareSource | null>;
  readonly components: readonly unknown[];
  readonly clusters: readonly ClusterState[];
  readonly stimuli: Readonly<Record<string, unknown>>;
  readonly componentWarnings: unknown;
  /** Estimated memory of this checkpoint without the flash images it shares (bytes). */
  readonly bytes: number;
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

/**
 * Which checkpoints to drop when the memory budget is exceeded (§7.1, "řídké kontrolní body"): the OLDER half gets sparser (every
 * second one goes), so the recent past stays dense and the reach into the past grows; when only two are left the oldest goes. Returns
 * the indices (into `times`) of the checkpoints to drop, empty when `total` fits into `budget`. `bytes[i]` is the size of checkpoint `i`.
 * The newest checkpoint is never dropped (a restore must find one before the present).
 */
export function chooseThinning(bytes: readonly number[], total: number, budget: number): number[] {
  if (total <= budget || bytes.length <= 1) return [];
  const n = bytes.length;
  const drop: number[] = [];
  let freed = 0;
  // every second of the older half, starting after the oldest one (the oldest is the beginning of the recording)
  for (let i = 1; i < (n >> 1) && total - freed > budget; i += 2) {
    drop.push(i);
    freed += bytes[i]!;
  }
  if (drop.length === 0) {
    // nothing left to thin: the beginning of the recording goes
    drop.push(0);
  }
  return drop;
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
  /** Estimated memory of the checkpoints and the histories (bytes). */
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
