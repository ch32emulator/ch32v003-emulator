// Cache of decoded instructions (ZADANI.md §5.6). Structure of arrays indexed
// by (address − base) >> 1: flash (8192 entries; the aliases at 0x0 and
// 0x0800_0000 share it) followed by SRAM (1024 entries). Owned by one Machine.
import { FLASH_SIZE, RAM_SIZE } from './memmap';

export const FLASH_ENTRIES = FLASH_SIZE >> 1;
export const RAM_ENTRIES = RAM_SIZE >> 1;
export const CACHE_ENTRIES = FLASH_ENTRIES + RAM_ENTRIES;

/** High bit of `op` marks an instruction with a breakpoint (ZADANI.md §5.6). */
export const BP_FLAG = 0x80;

export class DecodeCache {
  /** Operation code (`Op`), 0 = not decoded; `| BP_FLAG` when a breakpoint is set. */
  readonly op = new Uint8Array(CACHE_ENTRIES);
  readonly rd = new Uint8Array(CACHE_ENTRIES);
  readonly rs1 = new Uint8Array(CACHE_ENTRIES);
  readonly rs2 = new Uint8Array(CACHE_ENTRIES);
  readonly imm = new Int32Array(CACHE_ENTRIES);
  /** Instruction length in bytes (2 or 4). */
  readonly len = new Uint8Array(CACHE_ENTRIES);
  /** Base cycles from the timing model. */
  readonly cyc = new Uint16Array(CACHE_ENTRIES);
  /** Cycles when a conditional branch is taken (otherwise equal to `cyc`). */
  readonly cyc2 = new Uint16Array(CACHE_ENTRIES);
  /** Breakpoints survive invalidation (they belong to the address, not the code). */
  readonly bp = new Uint8Array(CACHE_ENTRIES);

  /** Drop all decoded entries (breakpoints are kept). */
  clear(): void {
    this.op.fill(0);
  }

  /** Drop the flash part only (flash contents changed). */
  clearFlash(): void {
    this.op.fill(0, 0, FLASH_ENTRIES);
  }

  clearRam(): void {
    this.op.fill(0, FLASH_ENTRIES);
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
    this.invalidateRange(0, off, width, FLASH_ENTRIES);
  }

  invalidateRam(off: number, width: number): void {
    this.invalidateRange(FLASH_ENTRIES, off, width, RAM_ENTRIES);
  }
}
