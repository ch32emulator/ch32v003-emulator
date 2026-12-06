// Address arithmetic over the memory map of a chip (ZADANI.md §5.3, §5.13). The numbers are in the chip description (chips/*.chip.json).
import type { MemoryMap } from '../chips/chip';

/** Offset of `addr` in the user flash (its own address or the boot alias), or −1. */
export function flashOffset(mem: MemoryMap, addr: number): number {
  const f = mem.flash;
  const a = (addr - f.alias) >>> 0;
  if (a < f.size) return a;
  const b = (addr - f.base) >>> 0;
  return b < f.size ? b : -1;
}

/** Offset of `addr` in the SRAM, or −1. */
export function ramOffset(mem: MemoryMap, addr: number): number {
  const o = (addr - mem.sram.base) >>> 0;
  return o < mem.sram.size ? o : -1;
}

/** Data-access regions distinguished by the timing model (ZADANI.md §5.11.1 bod 4). */
export const Region = { SRAM: 0, FLASH: 1, APB: 2, AHB: 3, CORE: 4, DEBUG: 5, OTHER: 6 } as const;

export function regionOf(mem: MemoryMap, addr: number): number {
  if (ramOffset(mem, addr) >= 0) return Region.SRAM;
  if (flashOffset(mem, addr) >= 0) return Region.FLASH;
  const r = mem.regions;
  if (addr >= r.apb[0] && addr < r.apb[1]) return Region.APB;
  if (addr >= r.ahb[0] && addr < r.ahb[1]) return Region.AHB;
  if (addr >= r.core[0] && addr < r.core[1]) return Region.CORE;
  if (addr >= r.debug[0] && addr < r.debug[1]) return Region.DEBUG;
  return Region.OTHER;
}
