// The edits of a board (faze/F12-editor-desky.md, M29): functions from a document to the next one. Every document they return is a board file that
// can be read (`parseBoardJson`); what cannot be done throws an `EditError` with a sentence for the user.
import { CHIPS, DEFAULT_PART, componentDesc, newComponentSpec, paramProblem, partOf } from '@ch32v003/core';
import type { ChipSpec, ComponentSpec, LayoutPoint, LayoutRotation, LayoutWire } from '@ch32v003/core';
import { editorErrors as E } from '../shared/editorText';
import { chipOf, componentOf, freeName, isJunction, keyOf, netAt, ownerOf, shapeOf, viewOf, wireGroups, withNets } from './document';
import type { EditorDoc } from './document';
import { nearestOn, simplify, turned } from './geometry';
import type { Point } from './geometry';
import { completeWires, freeSpot, roomOf } from './layout';

export class EditError extends Error {}

const without = <T>(o: Readonly<Record<string, T>>, key: string): Record<string, T> => Object.fromEntries(Object.entries(o).filter(([k]) => k !== key));
const hasId = (doc: EditorDoc, id: string): boolean => chipOf(doc, id) !== undefined || componentOf(doc, id) !== undefined;
const asPoint = ({ x, y }: Point): LayoutPoint => [x, y];

// ------------------------------------------------------------ wires

const reversed = (w: LayoutWire): LayoutWire => ({ from: w.to, to: w.from, points: [...(w.points ?? [])].reverse() });

/** Junctions that join fewer than three wires are no junctions, and wires that lead nowhere are not wires. */
export function tidy(doc: EditorDoc): EditorDoc {
  let wires = doc.wires.filter((w) => [w.from, w.to].every((e) => (isJunction(e) ? doc.junctions[e.slice(1)] !== undefined : keyOf(doc, e) !== null)) && w.from !== w.to);
  const junctions = new Map(Object.entries(doc.junctions));
  for (let again = true; again; ) {
    again = false;
    for (const [name, at] of junctions) {
      const end = `#${name}`;
      const mine = wires.filter((w) => w.from === end || w.to === end);
      if (mine.length > 2) continue;
      junctions.delete(name);
      again = true;
      if (mine.length === 2) {
        const a = mine[0]!.to === end ? mine[0]! : reversed(mine[0]!);
        const b = mine[1]!.from === end ? mine[1]! : reversed(mine[1]!);
        const joined: LayoutWire = { from: a.from, to: b.to, points: [...(a.points ?? []), asPoint(at), ...(b.points ?? [])] };
        wires = wires.flatMap((w) => (w === mine[0] ? (joined.from === joined.to ? [] : [joined]) : w === mine[1] ? [] : [w]));
      } else wires = wires.filter((w) => !mine.includes(w));
    }
  }
  // wires that join nothing but junctions
  let next: EditorDoc = { ...doc, wires, junctions: Object.fromEntries(junctions) };
  const empty = new Set(wireGroups(next).filter((g) => g.keys.length === 0).flatMap((g) => g.wires));
  if (empty.size > 0) {
    wires = wires.filter((_, i) => !empty.has(i));
    const used = new Set(wires.flatMap((w) => [w.from, w.to]));
    next = { ...next, wires, junctions: Object.fromEntries(Object.entries(next.junctions).filter(([k]) => used.has(`#${k}`))) };
  }
  return next;
}

/** Where a wire that is being drawn starts or ends: at a pin, or at a place of another wire. */
export type WireTarget = { readonly pin: string } | { readonly wire: number; readonly at: Point };

/** A junction on wire `index` at the place of its line nearest to `at` (or the end of the wire that is there). */
function branch(doc: EditorDoc, index: number, at: Point): { readonly doc: EditorDoc; readonly end: string } {
  const wire = doc.wires[index];
  const path = viewOf(doc).paths[index];
  if (wire === undefined || path === undefined || path.length < 2) throw new EditError(E.noWire);
  const hit = nearestOn(path, at);
  const same = (p: Point): boolean => p.x === hit.at.x && p.y === hit.at.y;
  if (same(path[0]!)) return { doc, end: wire.from };
  if (same(path[path.length - 1]!)) return { doc, end: wire.to };
  const name = freeName('j', 1, (n) => doc.junctions[n] !== undefined);
  // the line as it is drawn: a later move of a symbol does not pull the junction away from it
  const keep = (list: readonly Point[]): LayoutPoint[] => list.filter((p) => !same(p)).map(asPoint);
  const parts: LayoutWire[] = [
    { from: wire.from, to: `#${name}`, points: keep(path.slice(1, hit.segment + 1)) },
    { from: `#${name}`, to: wire.to, points: keep(path.slice(hit.segment + 1, -1)) },
  ];
  return { doc: { ...doc, wires: doc.wires.flatMap((w, i) => (i === index ? parts : [w])), junctions: { ...doc.junctions, [name]: hit.at } }, end: `#${name}` };
}

/** The pins a target is joined with already (itself included). */
export function joinedWith(doc: EditorDoc, t: WireTarget): ReadonlySet<string> {
  const key = 'pin' in t ? keyOf(doc, t.pin) : null;
  const g = wireGroups(doc).find((x) => ('pin' in t ? key !== null && x.keys.includes(key) : x.wires.includes(t.wire)));
  return new Set(g?.keys ?? (key === null ? [] : [key]));
}

export function addWire(doc: EditorDoc, from: WireTarget, bends: readonly Point[], to: WireTarget): EditorDoc {
  for (const t of [from, to]) if ('pin' in t && keyOf(doc, t.pin) === null) throw new EditError(E.noPin(t.pin));
  const have = joinedWith(doc, from);
  if ([...joinedWith(doc, to)].some((k) => have.has(k))) throw new EditError(E.alreadyJoined);
  let next = doc;
  const ends: string[] = [];
  for (const t of [from, to]) {
    if ('pin' in t) ends.push(t.pin);
    else {
      // the first branch has divided one wire into two: the ones behind it moved by one
      const index = ends.length === 1 && 'wire' in from && next !== doc && t.wire > from.wire ? t.wire + 1 : t.wire;
      const b = branch(next, index, t.at);
      next = b.doc;
      ends.push(b.end);
    }
  }
  return withNets({ ...next, wires: [...next.wires, { from: ends[0]!, to: ends[1]!, points: simplify(bends).map(asPoint) }] });
}

export function removeWire(doc: EditorDoc, index: number): EditorDoc {
  return withNets(tidy({ ...doc, wires: doc.wires.filter((_, i) => i !== index) }));
}

/** Take the wires off pins that go away; where a pin joined several wires, they stay joined in its place. */
function detach(doc: EditorDoc, pins: ReadonlyArray<{ readonly key: string } & Point>): EditorDoc {
  let { wires, junctions } = doc;
  for (const p of pins) {
    const at = (e: string): boolean => !isJunction(e) && keyOf(doc, e) === p.key;
    const mine = wires.filter((w) => at(w.from) || at(w.to));
    if (mine.length < 2) {
      wires = wires.filter((w) => !mine.includes(w));
      continue;
    }
    const name = freeName('j', 1, (n) => junctions[n] !== undefined);
    junctions = { ...junctions, [name]: { x: p.x, y: p.y } };
    wires = wires.map((w) => (mine.includes(w) ? { ...w, from: at(w.from) ? `#${name}` : w.from, to: at(w.to) ? `#${name}` : w.to } : w));
  }
  return { ...doc, wires, junctions };
}

// ------------------------------------------------------------ parts

/** GDB ports (3333 + index of the chip unless the file says another one) must differ: a chip that got into a conflict takes the next free one. */
function withPorts(chips: readonly ChipSpec[]): ChipSpec[] {
  const used = new Set(chips.flatMap((c) => (c.gdbPort !== undefined ? [c.gdbPort] : [])));
  const seen = new Set<number>();
  return chips.map((c, k) => {
    let port = c.gdbPort ?? 3333 + k;
    if (c.gdbPort === undefined && !used.has(port)) {
      used.add(port);
      return c;
    }
    if (c.gdbPort !== undefined && !seen.has(port)) {
      seen.add(port);
      return c;
    }
    while (used.has(port)) port++;
    used.add(port);
    seen.add(port);
    return { ...c, gdbPort: port };
  });
}

export interface Added {
  readonly doc: EditorDoc;
  readonly id: string;
}

/** A new chip or component with its middle at `at`, or at the nearest free place. */
export function addPart(doc: EditorDoc, what: { readonly part: string } | { readonly type: string }, at: Point, exact = false): Added {
  const taken = (id: string): boolean => hasId(doc, id);
  let owner: ChipSpec | ComponentSpec;
  if ('part' in what) {
    partOf(what.part); // (an unknown part is an error)
    owner = { id: freeName('chip', 0, taken), part: what.part };
  } else {
    const desc = componentDesc(what.type);
    if (desc === undefined) throw new EditError(E.noType(what.type));
    owner = newComponentSpec(what.type, freeName(desc.prefix, 1, taken));
  }
  const shape = shapeOf(owner);
  const corner = { x: Math.round(at.x - shape.w / 2), y: Math.round(at.y - shape.h / 2) };
  const place = exact ? corner : freeSpot(shape, corner, [...viewOf(doc).items.values()].map((i) => roomOf(i.shape, i.box)));
  const next = 'type' in owner ? { ...doc, components: [...doc.components, owner as ComponentSpec] } : { ...doc, chips: withPorts([...doc.chips, owner as ChipSpec]) };
  return { doc: { ...next, items: { ...doc.items, [owner.id]: place } }, id: owner.id };
}

export function removePart(doc: EditorDoc, id: string): EditorDoc {
  if (chipOf(doc, id) !== undefined && doc.chips.length === 1) throw new EditError(E.lastChip);
  const loose = detach(doc, viewOf(doc).items.get(id)?.pins.filter((p) => p.shape.twin !== true) ?? []);
  return withNets(tidy({ ...loose, chips: withPorts(doc.chips.filter((c) => c.id !== id)), components: doc.components.filter((c) => c.id !== id), items: without(doc.items, id), programs: without(doc.programs, id) }));
}

export function movePart(doc: EditorDoc, id: string, to: Point): EditorDoc {
  const at = doc.items[id];
  if (at === undefined || (at.x === to.x && at.y === to.y)) return doc;
  return { ...doc, items: { ...doc.items, [id]: { ...at, x: to.x, y: to.y } } };
}

/** A quarter of a turn clockwise about the middle. */
export function rotatePart(doc: EditorDoc, id: string): EditorDoc {
  const at = doc.items[id];
  const owner = chipOf(doc, id) ?? componentOf(doc, id);
  if (at === undefined || owner === undefined) return doc;
  const { w, h } = turned(shapeOf(owner), at.rotate ?? 0);
  const rotate = (((at.rotate ?? 0) + 90) % 360) as LayoutRotation;
  const { rotate: _old, ...rest } = at;
  return { ...doc, items: { ...doc.items, [id]: { ...rest, x: at.x + (w - h) / 2, y: at.y + (h - w) / 2, ...(rotate !== 0 ? { rotate } : {}) } } };
}

/** What is wrong with a name of a chip or a component, or null. */
export function idProblem(doc: EditorDoc, id: string, current: string): string | null {
  if (!/^[A-Za-z][A-Za-z0-9_-]*$/.test(id)) return E.badId;
  return id !== current && hasId(doc, id) ? E.takenId(id) : null;
}

export function renamePart(doc: EditorDoc, old: string, id: string): EditorDoc {
  const problem = idProblem(doc, id, old);
  if (problem !== null) throw new EditError(problem);
  if (id === old) return doc;
  const ref = (r: string): string => (!isJunction(r) && ownerOf(r) === old ? id + r.slice(old.length) : r);
  const own = <T>(o: Readonly<Record<string, T>>): Record<string, T> => Object.fromEntries(Object.entries(o).map(([k, v]) => [k === old ? id : k, v]));
  return {
    ...doc,
    chips: doc.chips.map((c) => (c.id === old ? { ...c, id } : c)),
    components: doc.components.map((c) => (c.id === old ? { ...c, id } : c)),
    nets: doc.nets.map((n) => (n.pins.some((p) => ownerOf(p) === old) ? { ...n, pins: n.pins.map(ref) } : n)),
    items: own(doc.items),
    programs: own(doc.programs),
    wires: doc.wires.map((w) => ({ ...w, from: ref(w.from), to: ref(w.to) })),
  };
}

/** A parameter of a component; `undefined` takes it out (the component has its default then). */
export function setParam(doc: EditorDoc, id: string, name: string, value: unknown): EditorDoc {
  const c = componentOf(doc, id);
  const p = c === undefined ? undefined : componentDesc(c.type)?.params.find((x) => x.name === name);
  if (c === undefined || p === undefined) return doc;
  const problem = paramProblem(p, value);
  if (problem !== null) throw new EditError(problem);
  if (p.unlessWired !== undefined && value !== undefined && netAt(doc, `${id}.${p.unlessWired}`) !== undefined) throw new EditError(E.wired(p.unlessWired));
  if (JSON.stringify(c[name]) === JSON.stringify(value)) return doc;
  const next = (value === undefined ? without(c as unknown as Record<string, unknown>, name) : { ...c, [name]: value }) as unknown as ComponentSpec;
  return { ...doc, components: doc.components.map((x) => (x === c ? next : x)) };
}

// ------------------------------------------------------------ chips

/** What another part (package) of a chip would do to its wires: the GPIO that it does not bring out, and nets that one shared pin would join. */
export interface PartChange {
  readonly missing: ReadonlyArray<{ readonly pin: string; readonly net: string }>;
  readonly joined: ReadonlyArray<{ readonly pins: readonly string[]; readonly nets: readonly string[] }>;
}

const withPart = (doc: EditorDoc, id: string, part: string): EditorDoc => ({ ...doc, chips: doc.chips.map((c) => (c.id === id ? { ...c, part } : c)) });

export function partChange(doc: EditorDoc, id: string, part: string): PartChange {
  const next = withPart(doc, id, part);
  const missing: Array<{ pin: string; net: string }> = [];
  const onLead = new Map<string, { pins: string[]; nets: Set<string> }>();
  for (const n of doc.nets) {
    for (const ref of n.pins) {
      if (ownerOf(ref) !== id) continue;
      const pin = ref.slice(id.length + 1);
      const key = keyOf(next, ref);
      if (key === null) missing.push({ pin, net: n.id });
      else {
        const lead = onLead.get(key) ?? { pins: [], nets: new Set() };
        lead.pins.push(pin);
        lead.nets.add(n.id);
        onLead.set(key, lead);
      }
    }
  }
  return { missing, joined: [...onLead.values()].filter((l) => l.nets.size > 1).map((l) => ({ pins: l.pins, nets: [...l.nets] })) };
}

/** Another part for a chip: its wires stay at the same GPIO; those of a GPIO the package does not bring out go away (`partChange` says which). */
export function setPart(doc: EditorDoc, id: string, part: string): EditorDoc {
  const chip = chipOf(doc, id);
  if (chip === undefined || (chip.part ?? DEFAULT_PART) === part) return doc;
  partOf(part);
  const next = withPart(doc, id, part);
  const gone = new Map<string, { key: string } & Point>();
  for (const p of viewOf(doc).items.get(id)?.pins ?? []) {
    if (p.shape.twin === true) continue;
    // a shared pin that is divided keeps the wires under the names they have
    for (const name of p.shape.names) if (keyOf(next, `${id}.${name}`) === null && p.shape.names.length === 1) gone.set(p.key, { key: p.key, x: p.x, y: p.y });
  }
  // (the nets may name more GPIO of a shared pin that is divided now: they stay joined)
  return withNets(completeWires(tidy({ ...detach(doc, [...gone.values()]), chips: next.chips })).doc);
}

/** The parts of the family of a chip: the packages it comes in. */
export const partsOfFamily = (part: string): string[] => [...(CHIPS.find((c) => c.parts.has(part))?.parts.keys() ?? [part])];

export const setProgram = (doc: EditorDoc, id: string, image: string): EditorDoc => (doc.programs[id] === image ? doc : { ...doc, programs: { ...doc.programs, [id]: image } });

// ------------------------------------------------------------ names

export function netNameProblem(doc: EditorDoc, id: string, current: string): string | null {
  if (id.trim() === '') return E.emptyNet;
  return id !== current && doc.nets.some((n) => n.id === id) ? E.takenNet(id) : null;
}

export function renameNet(doc: EditorDoc, old: string, id: string): EditorDoc {
  const problem = netNameProblem(doc, id, old);
  if (problem !== null) throw new EditError(problem);
  return id === old ? doc : { ...doc, nets: doc.nets.map((n) => (n.id === old ? { ...n, id } : n)) };
}

export function renameBoard(doc: EditorDoc, name: string): EditorDoc {
  if ((doc.rest.name ?? '') === name) return doc;
  const { name: _old, ...rest } = doc.rest;
  return { ...doc, rest: name === '' ? rest : { ...rest, name } };
}
