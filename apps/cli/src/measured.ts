// Chips measured on a real chip (ZADANI.md §1.1, decision of the requester 2026-12-22, P33 a): only the CH32V003 (milestone M16). The CH32V00x
// family (CH32V002 … CH32V007) works from its reference manual and datasheets; the command line keeps every part but warns once on stderr. The
// warning changes neither the exit code nor the output for machines (stdout, --json, reports). The application says the same (apps/desktop
// `src/shared/measured.ts`, P30); a family is added here once it has been measured (docs/METODIKA-MERENI.md).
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

/** The unmeasured parts of boards, each once, in the order they first appear. */
export function unmeasuredParts(specs: Iterable<BoardSpec>): string[] {
  const out = new Set<string>();
  for (const spec of specs) for (const c of spec.chips) if (!isMeasuredPart(c.part ?? DEFAULT_PART)) out.add(c.part ?? DEFAULT_PART);
  return [...out];
}

/** The warning (one line, for stderr). */
export const unmeasuredWarning = (parts: readonly string[]): string => `emu: warning: unmeasured chip (${parts.join(', ')}): behaviour and timing come from the datasheet, not from measurement`;
