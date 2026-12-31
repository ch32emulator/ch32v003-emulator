// Stateless deterministic draws (ZADANI.md §6.8):
//
//   draw(seed, source, purpose, key) → uint32
//
// A pure function of its arguments: it has no state that would have to be saved in a
// snapshot and returns the same value no matter when, in what order or from which
// scheduler (lockstep, causal, replay) it is asked. `source` is the chip or component
// index, `purpose` a fixed identifier (`Purpose`), `key` identifies the event
// independently of scheduling (event key of §6.2, SRAM address, 0 for one-time values).
//
// Algorithm (version DRAW_VERSION): the Murmur3 32-bit finalizer (fmix32) chained over the
// words seed, source, purpose, key, keyHigh with a different odd multiplier per round.
// Changing the algorithm changes every random outcome, so it is versioned.

export const DRAW_VERSION = 1;

/** Fixed purpose identifiers (never renumber: that would change all draws). */
export const Purpose = {
  ram: 1,
  reg: 2,
  hsi: 3,
  hse: 4,
  pllStartup: 5,
  hseStartup: 6,
  irqLatency: 7,
  inputSync: 8,
  debugHost: 9,
  uid: 10,
  /** What the debug registers read without a programmer (A-019). */
  debugRegs: 11,
  lsi: 12,
  /** Times of the FLASH operations of a chip (key: the kind). */
  flash: 13,
  /** Bounces of a contact of a rotary encoder (key: the time it moves, and the ones behind it). */
  bounce: 14,
} as const;
export type PurposeId = (typeof Purpose)[keyof typeof Purpose];

function fmix32(h: number): number {
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}

/**
 * Deterministic 32-bit value. `key` may be any non-negative integer up to 2^53 (it is split
 * into two words), so board-time keys (nanoseconds) can be used directly.
 */
export function draw(seed: number, source: number, purpose: number, key: number): number {
  const lo = key >>> 0;
  const hi = Math.floor(key / 4294967296) >>> 0;
  let h = fmix32((seed ^ 0x9e3779b9) | 0);
  h = fmix32((h ^ Math.imul(source + 1, 0x85ebca6b)) | 0);
  h = fmix32((h ^ Math.imul(purpose + 1, 0xc2b2ae35)) | 0);
  h = fmix32((h ^ Math.imul(lo + 1, 0x27d4eb2f)) | 0);
  h = fmix32((h ^ Math.imul(hi + 1, 0x165667b1)) | 0);
  return h;
}

/** Uniform integer in [min, max] (inclusive) derived from one draw. */
export function drawRange(seed: number, source: number, purpose: number, key: number, min: number, max: number): number {
  const span = max - min + 1;
  return min + Math.floor((draw(seed, source, purpose, key) / 4294967296) * span);
}
