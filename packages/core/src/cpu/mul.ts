// The high halves of the multiplications of Zmmul (core V2C of CH32V00x; RISC-V unprivileged ISA, M extension: `mulh`, `mulhsu`,
// `mulhu`). `mul` itself is `Math.imul`. Pure functions on 32-bit patterns (an `Int32Array` element or a `>>> 0` value), no `BigInt` (ZADANI.md §5.7):
// the product is assembled from 16-bit parts, whose products are exact in a double.

/** High 32 bits of the unsigned product of two 32-bit patterns, as an int32. */
export function mulhu(a: number, b: number): number {
  const al = a & 0xffff;
  const ah = a >>> 16;
  const bl = b & 0xffff;
  const bh = b >>> 16;
  const lh = al * bh;
  const hl = ah * bl;
  const mid = ((al * bl) >>> 16) + (lh & 0xffff) + (hl & 0xffff);
  return (ah * bh + (lh >>> 16) + (hl >>> 16) + (mid >>> 16)) | 0;
}

/** High 32 bits of the product of a signed `a` and an unsigned `b`. */
export function mulhsu(a: number, b: number): number {
  return (mulhu(a, b) - (a < 0 ? b : 0)) | 0;
}

/** High 32 bits of the signed product. */
export function mulh(a: number, b: number): number {
  return (mulhu(a, b) - (a < 0 ? b : 0) - (b < 0 ? a : 0)) | 0;
}
