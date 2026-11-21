// Typed message protocol between UI windows and the utility process
// (ZADANI.md §4). Types only: no runtime dependencies in this module.
//
// Messages that concern one chip carry `chipId`; board-level messages
// (run, pause, time, nets) have none. M0 only defines ping/pong, but the
// shape is already prepared for chip-scoped messages.

/** Stable identifier of a chip on the board (board.json `chips[].id`). */
export type ChipId = string;

/** Base for every command or event that concerns exactly one chip. */
export interface ChipScoped {
  readonly chipId: ChipId;
}

export type SpeedMode = 'max' | 'realtime';

export type EmuCommand =
  /** Liveness check renderer → utility. `seq` is echoed back in `pong`. */
  | { readonly type: 'ping'; readonly seq: number }
  // --- board (no chipId): run control (ZADANI.md §6.6)
  | { readonly type: 'run' }
  | { readonly type: 'pause' }
  /** `factor` is the speed multiple in real-time mode (1 = real time). */
  | { readonly type: 'setSpeed'; readonly mode: SpeedMode; readonly factor?: number }
  // --- chip: load a firmware image
  | { readonly type: 'loadElf'; readonly chipId: ChipId; readonly bytes: ArrayBuffer };

export interface BoardStateEvent {
  readonly type: 'boardState';
  readonly running: boolean;
  /** Board time in nanoseconds (potvrzený čas; ZADANI.md §6.5 arrives with the multi-chip board). */
  readonly timeNs: number;
  readonly mode: SpeedMode;
  readonly factor: number;
  /** Emulated time / real time. */
  readonly ratio: number;
  /** Why the board stopped on its own (`halted`, `timeRange`), or null. */
  readonly stopped: string | null;
}

export type EmuEvent =
  /** Answer to `ping`; `host` identifies the answering process. */
  | { readonly type: 'pong'; readonly seq: number; readonly host: string }
  | BoardStateEvent
  /** A warning from the emulator (ZADANI.md §11); de-duplicated, `count` grows. */
  | { readonly type: 'warning'; readonly id: string; readonly chipId?: ChipId; readonly pc?: number; readonly timeNs: number; readonly message: string; readonly count: number };

export type EmuMessage = EmuCommand | EmuEvent;
