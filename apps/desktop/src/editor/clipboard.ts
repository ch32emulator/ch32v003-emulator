// Copying parts of a board (faze/F12-editor-desky.md, M30). What is copied travels as text through the clipboard of the system, so it can be pasted into
// another board; a text that comes from there is checked like a board file. Wires between the copied parts are copied, wires that lead out are not.
import { parseBoardJson } from '@ch32v003/core';
import type { BoardSpec, ChipSpec, LayoutPoint } from '@ch32v003/core';
import { freeName, isAutoName, isJunction, keyOf, ownerOf, toSpec, viewOf, withNets } from './document';
import type { EditorDoc } from './document';
import { tidy, withPorts } from './edits';
import { overlaps } from './geometry';
import type { Box, Point } from './geometry';
import { openBoard, ring, roomOf } from './layout';

/** Says that the text is ours; other texts are left alone. */
const MARK = 'ch32v003-emulator board part';

export interface ClipProgram {
  readonly name: string;
  readonly bytes: Uint8Array | null;
}
export interface Clip {
  /** The parts with the wires, nets and places between them. */
  readonly doc: EditorDoc;
  /** Programs of the chips by the id of the chip. */
  readonly programs: Readonly<Record<string, ClipProgram>>;
}

const only = <T>(o: Readonly<Record<string, T>>, ids: ReadonlySet<string>): Record<string, T> => Object.fromEntries(Object.entries(o).filter(([k]) => ids.has(k)));

/** The parts alone, as a document of their own. */
export function cutOut(doc: EditorDoc, parts: readonly string[]): EditorDoc {
  const ids = new Set(parts);
  const inside = (end: string): boolean => isJunction(end) || ids.has(ownerOf(end));
  const some = tidy({
    ...doc,
    rest: {},
    chips: doc.chips.filter((c) => ids.has(c.id)),
    components: doc.components.filter((c) => ids.has(c.id)),
    items: only(doc.items, ids),
    programs: only(doc.programs, ids),
    wires: doc.wires.filter((w) => inside(w.from) && inside(w.to)),
  });
  const next = withNets(some);
  // a net that led out is not copied; its name would be left on a pin of the copy
  const alone = (id: string): boolean => new Set(doc.nets.find((n) => n.id === id)?.pins.map((p) => keyOf(doc, p))).size === 1;
  return { ...next, nets: next.nets.filter((n) => new Set(n.pins.map((p) => keyOf(next, p))).size > 1 || alone(n.id)) };
}

const toBase64 = (b: Uint8Array): string => {
  let s = '';
  for (let k = 0; k < b.length; k += 8192) s += String.fromCharCode(...b.subarray(k, k + 8192));
  return btoa(s);
};

/** The text for the clipboard. The path of a program on this computer is not in it. */
export function writeClip({ doc, programs }: Clip): string {
  return JSON.stringify({ is: MARK, board: toSpec(doc), programs: Object.fromEntries(Object.entries(programs).map(([id, p]) => [id, { name: p.name, ...(p.bytes !== null ? { elf: toBase64(p.bytes) } : {}) }])) });
}

/** The parts of a text from the clipboard, or null: it is something else, or damaged. */
export function readClip(text: string): Clip | null {
  if (!text.includes(MARK)) return null;
  try {
    const data = JSON.parse(text) as { is?: unknown; board?: BoardSpec; programs?: unknown };
    if (data.is !== MARK || typeof data.board !== 'object') return null;
    // a board file needs a chip; copied parts need not have one
    const { chips, components } = data.board;
    if (!Array.isArray(chips) || !Array.isArray(components) || chips.length + components.length === 0) return null;
    const helper: ChipSpec[] = chips.length > 0 ? [] : [{ id: freeName('chip', 0, (id) => components.some((c) => c.id === id)) }];
    const spec = parseBoardJson({ ...data.board, chips: [...chips, ...helper] });
    const { doc } = openBoard({ ...spec, chips: spec.chips.slice(0, chips.length) });
    const programs: Record<string, ClipProgram> = {};
    for (const [id, p] of Object.entries((data.programs ?? {}) as Record<string, { name?: unknown; elf?: unknown }>)) {
      if (typeof p.name !== 'string' || !doc.chips.some((c) => c.id === id)) continue;
      programs[id] = { name: p.name, bytes: typeof p.elf === 'string' ? Uint8Array.from(atob(p.elf), (c) => c.charCodeAt(0)) : null };
    }
    return { doc: { ...doc, rest: {} }, programs };
  } catch {
    return null;
  }
}

/** `led1` → `led2`, `sensor` → `sensor2`: the next free name; the name itself when nobody has it. */
function nextName(name: string, taken: (n: string) => boolean): string {
  if (!taken(name)) return name;
  const m = /^(.*?)(\d*)$/.exec(name)!;
  return freeName(m[1]!, m[2] === '' ? 2 : Number(m[2]) + 1, taken);
}

export interface Pasted {
  readonly doc: EditorDoc;
  /** The new names of the parts, by the old ones. */
  readonly names: ReadonlyMap<string, string>;
}

/** Put the parts of `clip` on the board, moved by `by` or by the nearest shift that lays them over nothing. `images`: the programs of the chips here. */
export function paste(doc: EditorDoc, clip: EditorDoc, by: Point, images: Readonly<Record<string, string>> = {}): Pasted {
  const d = freeShift(doc, clip, by);
  const ids = new Set([...doc.chips, ...doc.components].map((o) => o.id));
  const names = new Map<string, string>();
  for (const { id } of [...clip.chips, ...clip.components]) {
    const name = nextName(id, (n) => ids.has(n));
    ids.add(name);
    names.set(id, name);
  }
  const junctions = new Set(Object.keys(doc.junctions));
  const joints = new Map<string, string>();
  for (const j of Object.keys(clip.junctions)) {
    const name = nextName(j, (n) => junctions.has(n));
    junctions.add(name);
    joints.set(j, name);
  }
  const ref = (r: string): string => (isJunction(r) ? `#${joints.get(r.slice(1))!}` : names.get(ownerOf(r))! + r.slice(ownerOf(r).length));
  const nets = new Set(doc.nets.map((n) => n.id));
  const added = clip.nets.map((n) => {
    const id = isAutoName(n.id) ? freeName('N', 1, (x) => nets.has(x)) : nextName(n.id, (x) => nets.has(x));
    nets.add(id);
    return { id, pins: n.pins.map(ref) };
  });
  const next: EditorDoc = {
    ...doc,
    // a copy of a chip gets a GDB port and a UID of its own (both from its place on the board)
    chips: withPorts([...doc.chips, ...clip.chips.map(({ gdbPort: _port, uid: _uid, ...c }) => ({ ...c, id: names.get(c.id)! }))]),
    components: [...doc.components, ...clip.components.map((c) => ({ ...c, id: names.get(c.id)! }))],
    nets: [...doc.nets, ...added],
    items: { ...doc.items, ...Object.fromEntries(Object.entries(clip.items).map(([id, at]) => [names.get(id)!, { ...at, x: at.x + d.x, y: at.y + d.y }])) },
    junctions: { ...doc.junctions, ...Object.fromEntries(Object.entries(clip.junctions).map(([j, p]) => [joints.get(j)!, { x: p.x + d.x, y: p.y + d.y }])) },
    wires: [...doc.wires, ...clip.wires.map((w) => ({ from: ref(w.from), to: ref(w.to), points: (w.points ?? []).map(([x, y]): LayoutPoint => [x + d.x, y + d.y]) }))],
    programs: { ...doc.programs, ...Object.fromEntries(Object.entries(images).map(([id, image]) => [names.get(id)!, image])) },
  };
  return { doc: withNets(next), names };
}

function freeShift(doc: EditorDoc, clip: EditorDoc, by: Point): Point {
  const rooms = (d: EditorDoc): Box[] => [...viewOf(d).items.values()].map((i) => roomOf(i.shape, i.box));
  const here = rooms(doc);
  const mine = rooms(clip);
  const start = { x: Math.round(by.x), y: Math.round(by.y) };
  for (let r = 0; r <= 300; r++) {
    for (const [dx, dy] of ring(r)) {
      const d = { x: start.x + dx, y: start.y + dy };
      if (!mine.some((m) => here.some((b) => overlaps({ ...m, x: m.x + d.x, y: m.y + d.y }, b, 1)))) return d;
    }
  }
  return start;
}
