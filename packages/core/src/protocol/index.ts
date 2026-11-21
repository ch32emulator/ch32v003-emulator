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

export type EmuCommand =
  /** Liveness check renderer → utility. `seq` is echoed back in `pong`. */
  | { readonly type: 'ping'; readonly seq: number };

export type EmuEvent =
  /** Answer to `ping`; `host` identifies the answering process. */
  | { readonly type: 'pong'; readonly seq: number; readonly host: string };

export type EmuMessage = EmuCommand | EmuEvent;
