// Slots of the typed array that holds the scalar prefetch state of the calibrated timing
// model (`CalibratedTimingModel.fs`). The CPU hot loop updates it inline (a method call per
// instruction would cost about 40 % of the speed), the model class reads and snapshots it.
export const FS = {
  /**
   * Unified byte offset following the previous instruction (flash: 0 … 0x3fff, SRAM: 0x4000 + offset,
   * the decode-cache index × 2). A different offset restarts the stream.
   */
  SEQ_OFF: 0,
  /** Highest word index requested in the current stream. */
  LAST_WORD: 1,
  /** Arrival cycle of LAST_WORD. */
  LAST_ARRIVE: 2,
  /** First word of the current stream. */
  STREAM_START: 3,
  /** Words below this index have been consumed (freed for the prefetcher). */
  CONSUMED: 4,
  /**
   * The bus of the code memory is held by a data access until this cycle (Q1, docs/TIMING.md "Rozšíření modelu" 2026-12-19): no word
   * fetch starts before it.
   */
  BUS_FREE: 5,
  COUNT: 6,
} as const;

/** Entries of the arrival / consumption rings (≥ buffer depth + 2, power of two). */
export const FETCH_RING = 8;
export const FETCH_RING_MASK = FETCH_RING - 1;

/**
 * Q1 (docs/TIMING.md "Rozšíření modelu" 2026-12-19): a data access to the memory the code runs from, `at` = the start of the instruction + its exec
 * cycles, holds the bus `occupy` cycles; first the prefetcher starts every word it may start before `at` (a free slot, the bus free), and the
 * access waits for them. Updates the prefetch state; returns the cycles the instruction waits. The hot loop and the model use this one function.
 */
export function busData(fs: Float64Array, arrive: Float64Array, consume: Float64Array, depth: number, at: number, occupy: number, wordCycles: number): number {
  let lw = fs[FS.LAST_WORD]!;
  let la = fs[FS.LAST_ARRIVE]!;
  const ss = fs[FS.STREAM_START]!;
  const cons = fs[FS.CONSUMED]!;
  const bf = fs[FS.BUS_FREE]!;
  for (;;) {
    const nx = lw + 1;
    const fw = nx - depth;
    if (fw >= cons) break;
    const sf = fw >= ss ? consume[fw & FETCH_RING_MASK]! : -1;
    let b = la > sf ? la : sf;
    if (bf > b) b = bf;
    if (b >= at) break;
    la = b + wordCycles;
    arrive[nx & FETCH_RING_MASK] = la;
    lw = nx;
  }
  fs[FS.LAST_WORD] = lw;
  fs[FS.LAST_ARRIVE] = la;
  let d = at;
  if (la > d) d = la;
  if (bf > d) d = bf;
  fs[FS.BUS_FREE] = d + occupy;
  return d - at;
}
