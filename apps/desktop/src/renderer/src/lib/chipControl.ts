import type { ChipRunState } from '@ch32v003/core';

/**
 * Which debugging buttons / keys of a chip are usable (ZADANI.md §10.4).
 *
 * A chip that sleeps on a `wfi` while the board stands (another chip hit a breakpoint, the user paused) is as steppable as a halted one:
 * `Board.step` lets it idle until its wake-up, the other chips run along and the step ends on the next instruction (ASSUMPTIONS.md, "Krok
 * spícího čipu"). Only a chip that runs, or a board that runs, is not.
 */
export function chipControl(state: ChipRunState | undefined, boardRunning: boolean): { readonly canStep: boolean; readonly canHalt: boolean } {
  const canStep = !boardRunning && (state === 'halted' || state === 'sleeping');
  return { canStep, canHalt: boardRunning };
}
