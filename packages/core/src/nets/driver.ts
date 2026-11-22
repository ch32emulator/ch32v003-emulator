// Interface of everything that drives a net (chip pins, components with behaviour; ZADANI.md §6.3, §6.4).

export interface NetDriver {
  /** Assigned by `NetSet.attach`. */
  id: number;
  /** Readable name, e.g. `chip0.PD3` or `sw1.a`. */
  readonly name: string;
  /** Index of the owner in the keys of §6.2: the chip index, or N + the order of the component. */
  readonly source: number;
  /** `Drive` state seen by a read with key (t, index, seq): the state after the last change with a smaller key. */
  stateAt(t: number, index: number, seq: number): number;
  /**
   * Has this driver already executed everything with a key < (t, index, seq)? Then a read at that key can take
   * its state from the history (ZADANI.md §6.4 pravidlo 1). Pure.
   */
  validAt(t: number, index: number, seq: number): boolean;
  /** Visit the key of every change with `t0 <= time < t1`. */
  forEachChange(t0: number, t1: number, f: (t: number, index: number, seq: number) => void): void;
  /** Drop history before `beforeNs`. */
  trim(beforeNs: number): void;
  /** Keep at most `max` changes (memory limit, §6.3). */
  limit?(max: number): void;
}
