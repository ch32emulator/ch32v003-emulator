// The drawing of a board in `board.json` (`layout`, format version 3, docs/BOARD-JSON.md): where the board editor has the chips and components and how
// its wires run. The emulation never reads it (`specToBoardConfig` leaves it out), so it is not in a session file either. When it disagrees with
// `nets`, the nets are right: the editor adds the missing wires and leaves out the others, so an unknown name here is no error.

export type LayoutRotation = 0 | 90 | 180 | 270;
/** Steps of the grid: whole numbers, x to the right, y down. */
export type LayoutPoint = readonly [x: number, y: number];

export interface LayoutItem {
  readonly x: number;
  readonly y: number;
  /** Clockwise, 0 when absent. */
  readonly rotate?: LayoutRotation;
}

/** A wire: its ends are `owner.pin` as in `nets`, or `#name` of a junction. */
export interface LayoutWire {
  readonly from: string;
  readonly to: string;
  /** Bends from `from` to `to`. */
  readonly points?: readonly LayoutPoint[];
}

export interface BoardLayout {
  /** Chips and components by their id. */
  readonly items: Readonly<Record<string, LayoutItem>>;
  readonly wires: readonly LayoutWire[];
  /** Points where wires meet outside a pin. */
  readonly junctions?: Readonly<Record<string, { readonly x: number; readonly y: number }>>;
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
/** Far more than a drawing needs; a larger number is a damaged file. */
const LIMIT = 1_000_000;
const isStep = (v: unknown): boolean => typeof v === 'number' && Number.isInteger(v) && Math.abs(v) <= LIMIT;

/** Check the shape of `layout`; `fail` makes the error. */
export function parseLayout(v: unknown, fail: (message: string) => Error): BoardLayout | undefined {
  if (v === undefined) return undefined;
  if (!isObj(v)) throw fail('"layout" must be an object');
  const items = v['items'] ?? {};
  if (!isObj(items)) throw fail('layout.items must be an object');
  for (const [id, it] of Object.entries(items)) {
    if (!isObj(it) || !isStep(it['x']) || !isStep(it['y'])) throw fail(`layout.items.${id} needs whole numbers "x" and "y"`);
    if (it['rotate'] !== undefined && ![0, 90, 180, 270].includes(it['rotate'] as number)) throw fail(`layout.items.${id}.rotate must be 0, 90, 180 or 270`);
  }
  const junctions = v['junctions'];
  if (junctions !== undefined) {
    if (!isObj(junctions)) throw fail('layout.junctions must be an object');
    for (const [id, j] of Object.entries(junctions)) if (!isObj(j) || !isStep(j['x']) || !isStep(j['y'])) throw fail(`layout.junctions.${id} needs whole numbers "x" and "y"`);
  }
  const wires = v['wires'] ?? [];
  if (!Array.isArray(wires)) throw fail('layout.wires must be an array');
  for (const [k, w] of (wires as unknown[]).entries()) {
    if (!isObj(w) || typeof w['from'] !== 'string' || typeof w['to'] !== 'string') throw fail(`layout.wires[${k}] needs "from" and "to"`);
    const points = w['points'];
    if (points !== undefined && !(Array.isArray(points) && points.every((p) => Array.isArray(p) && p.length === 2 && p.every(isStep)))) throw fail(`layout.wires[${k}].points must be a list of [x, y] in whole numbers`);
  }
  return { items: items as BoardLayout['items'], wires: wires as unknown as BoardLayout['wires'], ...(junctions !== undefined ? { junctions: junctions as BoardLayout['junctions'] & object } : {}) };
}
