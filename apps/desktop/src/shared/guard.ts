// The parts of the emulator watch each other (faze/F13-ochrana-pred-zahlcenim.md, M34): the emulator process notices a window that does not answer, the
// main process (on the web the page) an emulator that does not. Whoever watches does it here, the same way for the application and for the web.
import type { BoardPayload, SourceRoot, SpeedMode } from '@ch32v003/core';

/** A part that has not answered for this long is stuck, and the user is asked (ms). */
export const STUCK_MS = 10_000;
/** After "Wait" the user is asked again when it is still stuck then (ms). */
export const ASK_AGAIN_MS = 30_000;
/** How often the others are asked for an answer (ms). */
export const LOOK_MS = 1000;

/**
 * How long somebody has not answered. A look that comes late counts as `LOOK_MS`: whoever watches stood still itself then (the computer slept, the
 * browser slowed a hidden page down), and the answer may be waiting to be read.
 */
export class Silence {
  private ms = 0;
  private last: number;
  constructor(now: number) {
    this.last = now;
  }
  answered(): void {
    this.ms = 0;
  }
  /** Regularly, while an answer is due; returns how long it has been (ms). */
  look(now: number): number {
    this.ms += Math.min(now - this.last, LOOK_MS);
    this.last = now;
    return this.ms;
  }
  /** Regularly, while no answer is due. */
  idle(now: number): void {
    this.ms = 0;
    this.last = now;
  }
}

/** What a new emulator process needs to build the same board again (R6). The recording is not there: it is lost. */
export interface KeptBoard {
  /** The board with its programs, or the text of a session file. */
  readonly board: BoardPayload | { readonly session: string };
  /** The source files of the example or lesson. */
  readonly overlay: ReadonlyArray<{ readonly name: string; readonly text: string }>;
  readonly roots: readonly SourceRoot[];
  readonly speed: { readonly mode: SpeedMode; readonly factor: number };
}

/** To the emulator, beside the commands of the windows. `guard-hang` is for the smoke test: an endless loop. */
export type ToEmulator = { readonly type: 'guard-ping' } | { readonly type: 'guard-restore'; readonly kept: KeptBoard } | { readonly type: 'guard-hang' };
/** From the emulator: it is alive; the board has changed; (application) a window has stopped answering or answers again. */
export type FromEmulator = { readonly type: 'guard-alive' } | { readonly type: 'guard-kept'; readonly kept: KeptBoard } | { readonly type: 'guard-window'; readonly window: number; readonly stuck: boolean };

/** Why a window gets a connection to the emulator: a new window, one that was loaded again, or the emulator is new (with the same board, or without it). */
export type PortReason = 'new' | 'reloaded' | 'restarted' | 'lost';
