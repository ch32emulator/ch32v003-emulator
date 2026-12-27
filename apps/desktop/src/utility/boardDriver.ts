// Board driver (ZADANI.md §4, §6.6): the loop around `Board.runBatch()`. It lives in the utility
// process, not in core: core has no clocks and no loops. Between batches control returns to the
// event loop (setImmediate) so that messages from the UI and GDB are processed; in real-time mode it
// throttles against a monotonic wall clock.
import type { Board, BatchResult, SpeedMode } from '@ch32v003/core';

/** Everything that touches real time, injectable for tests. */
export interface DriverEnv {
  /** Monotonic wall clock in milliseconds. */
  now(): number;
  /** Run `fn` soon, after pending I/O callbacks (Node `setImmediate`). */
  yieldThen(fn: () => void): void;
  /** Run `fn` after `ms` milliseconds; returns a cancel function. */
  later(fn: () => void, ms: number): () => void;
}

export interface DriverState {
  readonly running: boolean;
  readonly boardTimeNs: number;
  readonly mode: SpeedMode;
  /** Speed factor in real-time mode (1 = real time). */
  readonly factor: number;
  /** Emulated time divided by real time over the last measurement window (0 when paused). */
  readonly ratio: number;
  /** Why the board is not running, when it stopped by itself. */
  readonly stopped: BatchResult | null;
}

/** Wall-clock budget of one pass of the loop before control returns to the event loop. */
const SLICE_MS = 8;
/** Window of the emulated/real time ratio, ms. */
const RATIO_WINDOW_MS = 500;

export class BoardDriver {
  private running = false;
  private mode: SpeedMode = 'realtime';
  private factor = 1;
  private cancelWait: (() => void) | null = null;
  private stopped: BatchResult | null = null;
  // real-time reference: board time `refBoardNs` corresponded to wall time `refWallMs`
  private refBoardNs = 0;
  private refWallMs = 0;
  // ratio measurement
  private winWallMs = 0;
  private winBoardNs = 0;
  private ratio = 0;
  private generation = 0;

  constructor(
    private readonly board: Board,
    private readonly env: DriverEnv,
    /** Called when the board starts or stops and when the speed changes; the time and the ratio go out with the slices. */
    private readonly onState: (state: DriverState) => void = () => {},
    /** Called after every slice of the loop and when the loop stops: the owner publishes output and state. */
    private readonly onSlice: () => void = () => {},
  ) {}

  get state(): DriverState {
    return { running: this.running, boardTimeNs: this.board.timeNs, mode: this.mode, factor: this.factor, ratio: this.running ? this.ratio : 0, stopped: this.stopped };
  }

  setSpeed(mode: SpeedMode, factor = 1): void {
    if (!(factor > 0)) throw new RangeError('speed factor must be positive');
    this.mode = mode;
    this.factor = factor;
    this.anchor();
    this.publish();
  }

  run(): void {
    if (this.running) return;
    this.stopped = null;
    this.running = true;
    this.anchor();
    const gen = ++this.generation;
    this.env.yieldThen(() => this.pass(gen));
    this.publish();
  }

  pause(): void {
    if (!this.running) return;
    this.running = false;
    this.generation++;
    this.cancelWait?.();
    this.cancelWait = null;
    this.publish();
    this.onSlice();
  }

  /** Stop everything (process shutdown). */
  dispose(): void {
    this.pause();
  }

  private anchor(): void {
    this.refBoardNs = this.board.timeNs;
    this.refWallMs = this.env.now();
    this.winWallMs = this.refWallMs;
    this.winBoardNs = this.refBoardNs;
  }

  /** Board time the real-time clock asks for right now. */
  private targetNs(): number {
    return this.refBoardNs + (this.env.now() - this.refWallMs) * 1e6 * this.factor;
  }

  private pass(gen: number): void {
    if (gen !== this.generation || !this.running) return;
    const t0 = this.env.now();
    for (;;) {
      if (this.mode === 'realtime') {
        const ahead = this.board.timeNs - this.targetNs();
        if (ahead > 0) {
          // ahead of real time: wait (at least 1 ms granularity of the OS timer) and look again
          const waitMs = Math.max(1, Math.min(ahead / 1e6 / this.factor, 20));
          this.updateRatio();
          this.onSlice();
          if (gen !== this.generation) return; // the owner has paused the board
          this.cancelWait = this.env.later(() => {
            this.cancelWait = null;
            this.pass(gen);
          }, waitMs);
          return;
        }
        // lagging behind by more than a second: do not try to catch up (the ratio shows it)
        if (-ahead > 1e9) this.anchor();
      }
      const r = this.board.runBatch();
      if (r.reason !== 'batch') {
        this.running = false;
        this.stopped = r;
        this.updateRatio();
        this.publish();
        this.onSlice();
        return;
      }
      if (this.env.now() - t0 >= SLICE_MS) break;
    }
    this.updateRatio();
    this.onSlice();
    if (gen === this.generation) this.env.yieldThen(() => this.pass(gen));
  }

  private updateRatio(): void {
    const now = this.env.now();
    const dt = now - this.winWallMs;
    if (dt >= RATIO_WINDOW_MS / 5) {
      this.ratio = (this.board.timeNs - this.winBoardNs) / 1e6 / dt;
      if (dt >= RATIO_WINDOW_MS) {
        this.winWallMs = now;
        this.winBoardNs = this.board.timeNs;
      }
    }
  }

  private publish(): void {
    this.onState(this.state);
  }
}
