// Colour LEDs of a strip or a matrix (WS2812, faze/F15-soucastky.md, M38): where every LED stands in a given area and how its colour looks on a screen.

export interface LedMatrix {
  /** R G B of every LED, two hex digits each, in the order of the data wire. */
  readonly pixels: string;
  readonly count: number;
  readonly columns: number;
  /** Every other row runs back. */
  readonly serpentine: boolean;
}

export interface LedCell {
  /** Its number in the program, from 0. */
  readonly index: number;
  /** Centre. */
  readonly x: number;
  readonly y: number;
}

const isStrip = (m: Omit<LedMatrix, 'pixels'>): boolean => m.columns >= m.count;

/** A strip stays in one row as long as its LEDs are at least this far apart (pixels). */
const CLOSEST = 8;

/** The LEDs in an area; `size` is the distance of neighbours. A strip (one row) too long for the area goes on in the next row. */
export function placeLeds(m: Omit<LedMatrix, 'pixels'>, width: number, height: number): { readonly size: number; readonly cells: readonly LedCell[] } {
  let columns = m.columns;
  const back = m.serpentine && !isStrip(m); // (a strip that goes on in the next row does not run back)
  const sizeOf = (c: number): number => Math.min(width / c, height / Math.ceil(m.count / c));
  if (isStrip(m) && sizeOf(columns) < CLOSEST) for (let c = m.count; c >= 1; c--) if (sizeOf(c) > sizeOf(columns)) columns = c;
  const size = sizeOf(columns);
  const left = (width - columns * size) / 2;
  const top = (height - Math.ceil(m.count / columns) * size) / 2;
  const cells = Array.from({ length: m.count }, (_, index): LedCell => {
    const row = Math.floor(index / columns);
    const k = index % columns;
    const column = back && row % 2 === 1 ? columns - 1 - k : k;
    return { index, x: left + (column + 0.5) * size, y: top + (row + 0.5) * size };
  });
  return { size, cells };
}

/**
 * The part of the symbol that is free for the LEDs (pixels): DIN, VDD and GND have their names at one end, DOUT at the other (`SYMBOLS` in
 * editor/geometry.ts). Turned by 90° the ends are above and below.
 */
export function ledRoom(w: number, h: number, rotate: number): { readonly x: number; readonly y: number; readonly width: number; readonly height: number } {
  const [first, last, side] = rotate === 90 || rotate === 270 ? [56, 36, 4] : [56, 34, 4];
  switch (rotate) {
    case 90: return { x: side, y: first, width: w - 2 * side, height: h - first - last };
    case 180: return { x: last, y: side, width: w - first - last, height: h - 2 * side };
    case 270: return { x: side, y: last, width: w - 2 * side, height: h - first - last };
    default: return { x: first, y: side, width: w - first - last, height: h - 2 * side };
  }
}

/** Size of the picture in the small panel: a strip goes on in the next row after 32 LEDs, a matrix is a matrix. */
export function largeLeds(m: Omit<LedMatrix, 'pixels'>): { readonly width: number; readonly height: number; readonly columns: number; readonly serpentine: boolean } {
  const columns = isStrip(m) ? Math.min(m.count, 32) : m.columns;
  const size = Math.max(4, Math.min(20, Math.floor(320 / columns)));
  const rows = Math.ceil(m.count / columns);
  return { width: Math.max(columns * size, 120), height: rows * size, columns, serpentine: m.serpentine && !isStrip(m) };
}

export const ledHex = (pixels: string, index: number): string => pixels.slice(6 * index, 6 * index + 6).padEnd(6, '0');

/**
 * How an LED looks: its hue at full brightness, and how strongly it is seen. The eye takes a tenth of the light for much more than a tenth, and programs
 * keep these LEDs dim, so the brightness goes up with a root (2.2, as on a screen). An LED that is off is not drawn over its dark body.
 */
export function ledLook(hex: string): { readonly fill: string; readonly opacity: number } {
  const rgb = [0, 2, 4].map((k) => parseInt(hex.slice(k, k + 2), 16) || 0);
  const top = Math.max(...rgb);
  if (top === 0) return { fill: 'none', opacity: 0 };
  return { fill: `rgb(${rgb.map((v) => Math.round((v * 255) / top)).join(' ')})`, opacity: Math.round(100 * (top / 255) ** (1 / 2.2)) / 100 };
}
