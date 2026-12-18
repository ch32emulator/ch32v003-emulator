// Cache of decoded instructions (ZADANI.md §5.6). Structure of arrays indexed
// by (address − base) >> 1: flash (both its addresses share the entries) followed by SRAM; the sizes come from the chip
// description. Owned by one Machine.

/** High bit of `op` marks an instruction with a breakpoint (ZADANI.md §5.6). */
export const BP_FLAG = 0x80;

export class DecodeCache {
  /** Operation code (`Op`), 0 or 0x80 = not decoded (see below); `| BP_FLAG` when a breakpoint is set. */
  readonly op: Uint8Array;
  /**
   * An entry without a decoded instruction (the low 7 bits are 0) in SRAM says whether the halfword was written since the last snapshot:
   * 0 = dropped by a write (every write drops the entries it overlaps), 0x80 = not written since `DecodeCache.takeWritten` looked. The fast
   * path of the CPU thus marks the changed pages of the snapshots (§7.1) without computing anything new.
   */
  private readonly opWords: Uint32Array;
  readonly rd: Uint8Array;
  readonly rs1: Uint8Array;
  readonly rs2: Uint8Array;
  readonly imm: Int32Array;
  /** Instruction length in bytes (2 or 4). */
  readonly len: Uint8Array;
  /** Base cycles from the timing model. */
  readonly cyc: Uint16Array;
  /** Cycles when a conditional branch is taken (otherwise equal to `cyc`). */
  readonly cyc2: Uint16Array;
  /** Breakpoints survive invalidation (they belong to the address, not the code). */
  readonly bp: Uint8Array;

  /** Entries of the flash; the SRAM begins behind them. */
  readonly flashEntries: number;
  readonly ramEntries: number;
  /** A spare entry behind the SRAM: code from outside the flash and the SRAM is decoded into it, one instruction at a time (`Cpu.fetchForeign`). */
  readonly foreignEntry: number;

  constructor(flashSize: number, ramSize: number) {
    this.flashEntries = flashSize >> 1;
    this.ramEntries = ramSize >> 1;
    this.foreignEntry = this.flashEntries + this.ramEntries;
    const n = this.foreignEntry + 4; // (a multiple of 4: `opWords`)
    this.op = new Uint8Array(n);
    this.rd = new Uint8Array(n);
    this.rs1 = new Uint8Array(n);
    this.rs2 = new Uint8Array(n);
    this.imm = new Int32Array(n);
    this.len = new Uint8Array(n);
    this.cyc = new Uint16Array(n);
    this.cyc2 = new Uint16Array(n);
    this.bp = new Uint8Array(n);
    this.opWords = new Uint32Array(this.op.buffer);
  }

  /**
   * Was anything written into the SRAM bytes [`off`, `off + len`) since the last call (`len` a multiple of 8)? May say yes for a write next
   * to the range or for dropped entries without a write; never no after a write. (An entry decoded again after a write is reported by
   * `Cpu.decodeMiss`.)
   */
  takeWritten(off: number, len: number): boolean {
    const w = this.opWords;
    const from = (this.flashEntries + (off >> 1)) >> 2;
    const to = from + (len >> 3);
    let written = false;
    for (let i = from; i < to; i++) {
      const v = w[i]!;
      // the high bit of every byte that is 0 (and only then: bytes are 0, 0x80 or an operation below 0x80, with or without the high bit)
      const zero = ~(((v & 0x7f7f7f7f) + 0x7f7f7f7f) | v) & 0x80808080;
      if (zero === 0) continue;
      w[i] = v | zero;
      written = true;
    }
    return written;
  }

  /** Drop all decoded entries (breakpoints are kept). */
  clear(): void {
    this.op.fill(0);
  }

  /** Drop the flash part only (flash contents changed). */
  clearFlash(): void {
    this.op.fill(0, 0, this.flashEntries);
  }

  clearRam(): void {
    this.op.fill(0, this.flashEntries);
  }

  /**
   * A write of `width` bytes at flash offset / SRAM offset `off` invalidates
   * every entry whose instruction may overlap it: entries in [off − 2, off + width)
   * aligned to 2 (ZADANI.md §5.6; a 32-bit instruction at off − 2 reaches into `off`).
   */
  invalidateRange(baseIndex: number, off: number, width: number, entries: number): void {
    let first = (off >> 1) - 1;
    if (first < 0) first = 0;
    let last = (off + width - 1) >> 1;
    if (last >= entries) last = entries - 1;
    const op = this.op;
    for (let i = first; i <= last; i++) op[baseIndex + i] = 0;
  }

  invalidateFlash(off: number, width: number): void {
    this.invalidateRange(0, off, width, this.flashEntries);
  }

  invalidateRam(off: number, width: number): void {
    this.invalidateRange(this.flashEntries, off, width, this.ramEntries);
  }
}
