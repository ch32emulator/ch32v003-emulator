// The picture of a seven-segment digit (faze/F15-soucastky.md, M39): the shapes of its segments in a cell of CELL units, and how bright a segment looks.
import type { Shape, Side } from '../../../editor/geometry';

/** Width and height of the cell of one digit with its decimal point and a margin. */
export const CELL = { w: 14, h: 20 } as const;

const GAP = 0.25;
/** A segment from (x0, y0) to (x1, y1), two units thick, with pointed ends. */
function bar(x0: number, y0: number, x1: number, y1: number): string {
  if (y0 === y1) return `M${x0 + GAP} ${y0}l1 -1H${x1 - GAP - 1}l1 1l-1 1H${x0 + GAP + 1}z`;
  return `M${x0} ${y0 + GAP}l1 1V${y1 - GAP - 1}l-1 1l-1 -1V${y0 + GAP + 1}z`;
}
/** a to g; the decimal point is a circle at POINT. */
export const SEGMENT_PATHS: readonly string[] = [bar(2, 2, 10, 2), bar(10, 2, 10, 10), bar(10, 10, 10, 18), bar(2, 18, 10, 18), bar(2, 10, 2, 18), bar(2, 2, 2, 10), bar(2, 10, 10, 10)];
export const POINT = { x: 12.4, y: 18, r: 1.1 } as const;

/**
 * How strongly every segment (a to g, dp) of every digit is seen. The digits of a multiplexed display are lit a quarter of the time or less, and the eye
 * takes that for much more than a quarter: the brightness goes up with a root (2.2), as with the LEDs of a strip.
 */
export function segmentLooks(lit: string, digits: number): readonly (readonly number[])[] {
  const at = (d: number, s: number): number => (parseInt(lit.slice(16 * d + 2 * s, 16 * d + 2 * s + 2), 16) || 0) / 255;
  return Array.from({ length: digits }, (_, d) => Array.from({ length: 8 }, (_, s) => Math.round(100 * at(d, s) ** (1 / 2.2)) / 100));
}

/** The part of a box that the names of its pins leave free (pixels; `step` pixels are one step of the grid). */
export function freeRoom(shape: Shape, step: number): { readonly x: number; readonly y: number; readonly width: number; readonly height: number } {
  const margin = (side: Side): number => {
    const labels = shape.pins.filter((p) => p.side === side).map((p) => p.label.length);
    return labels.length === 0 ? 6 : 9 + 6 * Math.max(...labels);
  };
  const [left, right, top, bottom] = [margin('left'), margin('right'), margin('top'), margin('bottom')];
  return { x: left, y: top, width: shape.w * step - left - right, height: shape.h * step - top - bottom };
}
