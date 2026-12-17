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
  /**
   * Board time (ns) of the first change at or after `t` known so far, or Infinity. Changes the owner has not
   * produced yet (a running chip) are not known (§6.4 pravidlo 4: the reader derives events only from covered history).
   */
  nextChangeAtOrAfter(t: number): number;
  /** Time of the last change at or before `t` known to the driver (−1: none); used for per-edge variations (§6.8). */
  lastChangeAtOrBefore?(t: number): number;
  /**
   * Board time (ns) up to which (exclusive) the history of this driver is complete: nothing can still be added
   * before it. Infinity for constants and pure functions of time (§6.3, §6.4 pravidlo 2).
   */
  coveredUntilNs(): number;
  /** Visit the key of every change with `t0 <= time < t1`. */
  forEachChange(t0: number, t1: number, f: (t: number, index: number, seq: number) => void): void;
  /** Drop history before `beforeNs`. */
  trim(beforeNs: number): void;
  /** Keep at most `max` changes (memory limit, §6.3), but every one at or after `neededNs`. */
  limit?(max: number, neededNs: number): void;
}
