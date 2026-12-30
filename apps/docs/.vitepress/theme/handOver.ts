// What a page with a live emulator hands over to the page Emulator, which has the board editor (faze/F14-schema-a-web.md, M37): both are pages of one
// site, so it stays in the memory and nothing goes through the address.
import type { BoardPayload } from '@ch32v003/core';

export type HandOver =
  /** The board as it is now; `lesson` has its source files. */
  | { readonly mode: 'edit'; readonly lesson: string; readonly board: BoardPayload }
  | { readonly mode: 'new' }
  | { readonly mode: 'files'; readonly files: readonly File[] };

let waiting: HandOver | null = null;
export const handOver = (what: HandOver): void => void (waiting = what);
export function takeHandOver(): HandOver | null {
  const what = waiting;
  waiting = null;
  return what;
}
