// Chips measured on a real chip (ZADANI.md §1.1, decision of the requester 2026-12-22, P30 to P32 a): only the CH32V003 (milestone M16, every
// package). The CH32V00x family (CH32V002 … CH32V007) works from its reference manual and datasheets; the application does not offer it as an
// equal: its parts, its lesson and its example boards show only with the setting "Show unmeasured chips" (`stores/settings.ts`), a board file with
// one still opens, and a chip of it always carries a warning. The command line says the same (apps/cli `src/measured.ts`, P33). A family is added
// here once it has been measured (docs/METODIKA-MERENI.md).
import { DEFAULT_PART, partOf } from '@ch32v003/core';
import type { BoardSpec } from '@ch32v003/core';

/** Families of the chip descriptions (`ChipDesc.family`) that were measured on a chip. */
export const MEASURED_FAMILIES: readonly string[] = ['CH32V003'];

/** Was the part measured on a chip? An unknown part counts as measured: the emulator refuses it with its own message. */
export function isMeasuredPart(part: string): boolean {
  try {
    return MEASURED_FAMILIES.includes(partOf(part).chip.family);
  } catch {
    return true;
  }
}

/** Are all chips of the board measured ones? */
export function boardIsMeasured(board: BoardSpec): boolean {
  return board.chips.every((c) => isMeasuredPart(c.part ?? DEFAULT_PART));
}

/**
 * The parts a chip can be given from the window: all of them with the setting on, otherwise the measured ones. The part the chip has stays in the
 * list (a board from a file may have an unmeasured one), so that the menu always shows it.
 */
export function offeredParts(all: readonly string[], showUnmeasured: boolean, current: string | null): string[] {
  return all.filter((p) => showUnmeasured || isMeasuredPart(p) || p === current);
}
