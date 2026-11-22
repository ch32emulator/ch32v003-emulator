// Concrete net drivers (ZADANI.md §6.3): a chip pin (history written by the chip's GPIO), a source that changes
// only at batch boundaries (button, UI stimulus: history written by the board), constants (resistors) and
// analytically defined waveforms (generator).
import type { NetDriver } from './driver';
import { Drive, History, compareKeys } from './history';
import type { HistoryState } from './history';

/** How a chip tells the nets how far it has come: the key of its next net access (§6.2). */
export interface ChipProgress {
  /** Board time (ns) of the chip's next instruction. */
  keyTimeNs(): number;
  /** Order counter of the chip's next net access. */
  seq(): number;
}

/** A driver with a stored history written by its owner. */
export abstract class HistoryDriver implements NetDriver {
  id = -1;
  readonly history = new History();
  constructor(
    readonly name: string,
    readonly source: number,
  ) {}
  stateAt(t: number, index: number, seq: number): number {
    return this.history.stateAt(t, index, seq);
  }
  abstract validAt(t: number, index: number, seq: number): boolean;
  forEachChange(t0: number, t1: number, f: (t: number, index: number, seq: number) => void): void {
    this.history.forEachBetween(t0, t1, (t, i, s) => f(t, i, s));
  }
  trim(beforeNs: number): void {
    this.history.trim(beforeNs);
  }
  limit(max: number): void {
    this.history.limit(max);
  }
  saveState(): HistoryState {
    return this.history.saveState();
  }
  loadState(s: HistoryState): void {
    this.history.loadState(s);
  }
}

/** A pin of a chip. Valid for a read as far as the chip itself has come. */
export class PinDriver extends HistoryDriver {
  constructor(
    name: string,
    source: number,
    private readonly progress: ChipProgress,
  ) {
    super(name, source);
  }
  /** Set the driver state at the key of the chip's current access. */
  set(t: number, seq: number, state: number): boolean {
    return this.history.append(t, this.source, seq, state);
  }
  get state(): number {
    return this.history.last;
  }
  validAt(t: number, index: number, seq: number): boolean {
    // everything with a smaller key than the chip's next access has been executed
    return compareKeys(this.progress.keyTimeNs(), this.source, this.progress.seq(), t, index, seq) >= 0;
  }
}

/**
 * A driver that changes only at the boundaries of batches (§6.6): buttons and UI stimuli. Inside a batch nothing can
 * change, so its progress key is the end of the batch (reads before it are valid).
 */
export class BoundaryDriver extends HistoryDriver {
  private seq = 0;
  constructor(
    name: string,
    source: number,
    /** End of the running batch (ns); `Infinity` outside a board. */
    private readonly batchEnd: () => number,
  ) {
    super(name, source);
  }
  /** Change the state at board time `t` (a batch boundary). */
  set(t: number, state: number): boolean {
    return this.history.append(t, this.source, this.seq++, state);
  }
  get state(): number {
    return this.history.last;
  }
  validAt(t: number, index: number, seq: number): boolean {
    return compareKeys(this.batchEnd(), -1, 0, t, index, seq) >= 0;
  }
  override saveState(): HistoryState & { seq: number } {
    return { ...this.history.saveState(), seq: this.seq };
  }
  override loadState(s: HistoryState & { seq?: number }): void {
    this.history.loadState(s);
    this.seq = s.seq ?? 0;
  }
}

/** A constant state (pull-up / pull-down resistor): never changes, always valid. */
export class ConstantDriver implements NetDriver {
  id = -1;
  constructor(
    readonly name: string,
    readonly source: number,
    readonly state: number,
  ) {}
  stateAt(): number {
    return this.state;
  }
  validAt(): boolean {
    return true;
  }
  forEachChange(): void {}
  trim(): void {}
}

/**
 * A driver whose state is a pure function of board time (waveform generator): valid for every read, nothing is
 * stored. `levelAt(t)` gives the level (0/1) at time `t`; `nextEdgeAfter(t)` the next time the level changes.
 */
export class WaveformDriver implements NetDriver {
  id = -1;
  constructor(
    readonly name: string,
    readonly source: number,
    private readonly levelAt: (t: number) => 0 | 1,
    private readonly nextEdgeAfter: (t: number) => number,
  ) {}
  stateAt(t: number, index: number): number {
    // An edge at time t has the key (t, source, 0): a read at exactly t does not see it when its own index is
    // not larger than the component's (every chip index is smaller: component indices follow the chips, §6.2).
    let lv = this.levelAt(t);
    if (index <= this.source && lv !== this.levelAt(t - 1)) lv = this.levelAt(t - 1);
    return lv ? Drive.HIGH : Drive.LOW;
  }
  validAt(): boolean {
    return true;
  }
  forEachChange(t0: number, t1: number, f: (t: number, index: number, seq: number) => void): void {
    let t = this.levelAt(t0) !== this.levelAt(t0 - 1) ? t0 : this.nextEdgeAfter(t0);
    for (let guard = 0; t < t1 && guard < 1_000_000; guard++) {
      f(t, this.source, 0);
      t = this.nextEdgeAfter(t);
    }
  }
  trim(): void {}
}
