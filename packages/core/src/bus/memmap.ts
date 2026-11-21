// CH32V003 memory map (ZADANI.md §5.3). Sources: ch32fun/ch32fun.ld:6-7,
// ch32v003hw.h:522 (FLASH_BASE), datasheet (16 KB flash, 2 KB SRAM).

/** Boot alias of the user flash (ch32fun links code here, ch32fun.ld:6). */
export const FLASH_ALIAS_BASE = 0x0000_0000;
/** User flash (`FLASH_BASE`, ch32v003hw.h:522). */
export const FLASH_BASE = 0x0800_0000;
export const FLASH_SIZE = 0x4000;
export const RAM_BASE = 0x2000_0000;
export const RAM_SIZE = 0x800;

// Address regions for the data-access timing model (ZADANI.md §5.11.1 bod 4).
// Peripheral bases: ch32v003hw.h:529–547 (APB1 0x4000_0000, APB2 0x4001_0000, AHB 0x4002_0000),
// PFIC/SysTick 0xE000_E000…, debug module 0xE000_00F0 (ZADANI.md §5.3).
export const APB_BASE = 0x4000_0000;
export const AHB_BASE = 0x4002_0000;
export const AHB_END = 0x4003_0000;
export const CORE_BASE = 0xe000_e000;
export const CORE_END = 0xe001_0000;
export const DEBUG_BASE = 0xe000_0000;
export const DEBUG_END = 0xe000_0100;

/** Data-access regions distinguished by the timing model. */
export const Region = { SRAM: 0, FLASH: 1, APB: 2, AHB: 3, CORE: 4, DEBUG: 5, OTHER: 6 } as const;

export function regionOf(addr: number): number {
  if (((addr - RAM_BASE) >>> 0) < RAM_SIZE) return Region.SRAM;
  if (addr < FLASH_SIZE || ((addr - FLASH_BASE) >>> 0) < FLASH_SIZE) return Region.FLASH;
  if (addr >= APB_BASE && addr < AHB_BASE) return Region.APB;
  if (addr >= AHB_BASE && addr < AHB_END) return Region.AHB;
  if (addr >= CORE_BASE && addr < CORE_END) return Region.CORE;
  if (addr >= DEBUG_BASE && addr < DEBUG_END) return Region.DEBUG;
  return Region.OTHER;
}
