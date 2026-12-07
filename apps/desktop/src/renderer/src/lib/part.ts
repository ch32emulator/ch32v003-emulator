import { partOf } from '@ch32v003/core';
import type { ChipInfoEvent, PartDesc } from '@ch32v003/core';

/** Description of the chip a panel shows (ZADANI.md §5.13); the default part until the chip has told what it is. */
export function partOfInfo(info: ChipInfoEvent | null | undefined): PartDesc {
  return partOf(info?.part);
}
