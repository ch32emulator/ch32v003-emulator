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
  COUNT: 5,
} as const;

/** Entries of the arrival / consumption rings (≥ buffer depth + 2, power of two). */
export const FETCH_RING = 8;
export const FETCH_RING_MASK = FETCH_RING - 1;
