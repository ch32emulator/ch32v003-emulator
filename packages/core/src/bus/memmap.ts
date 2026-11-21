// CH32V003 memory map (ZADANI.md §5.3). Sources: ch32fun/ch32fun.ld:6-7,
// ch32v003hw.h:522 (FLASH_BASE), datasheet (16 KB flash, 2 KB SRAM).

/** Boot alias of the user flash (ch32fun links code here, ch32fun.ld:6). */
export const FLASH_ALIAS_BASE = 0x0000_0000;
/** User flash (`FLASH_BASE`, ch32v003hw.h:522). */
export const FLASH_BASE = 0x0800_0000;
export const FLASH_SIZE = 0x4000;
export const RAM_BASE = 0x2000_0000;
export const RAM_SIZE = 0x800;
