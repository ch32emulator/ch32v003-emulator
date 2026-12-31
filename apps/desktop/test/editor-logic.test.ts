// M29: the board editor without a window (src/editor): opening every board, nets that follow from wires, packages, names, steps.
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { COMPONENT_CATALOG, PartDesc, parseBoardJson, partNames, partOf, resolveWiring, specToBoardConfig, validateChip } from '@ch32v003/core';
import type { BoardSpec } from '@ch32v003/core';
import { addPart, addWire, joinedWith, partChange, removePart, removeWire, renameNet, renamePart, setParam, setPart } from '../src/editor/edits';
import type { WireTarget } from '../src/editor/edits';
import { keyOf, lostNames, netAt, toSpec, toText, viewOf, wireGroups } from '../src/editor/document';
import type { EditorDoc } from '../src/editor/document';
import { chipShape, overlaps, turned, wirePath } from '../src/editor/geometry';
import { cutOut, paste, readClip, writeClip } from '../src/editor/clipboard';
import { alignGroup, boxAround, everything, insideArea, moveGroup, removeGroup, rotateGroup, spreadGroup, toggled } from '../src/editor/groups';
import { commit, redo, startHistory, undo } from '../src/editor/history';
import { newBoard, openBoard } from '../src/editor/layout';
import { repoRoot } from './lessonHarness';

/** Boards under a folder: the board files, and the board inside a lesson. (`build` is what a project of `examples/vscode` made, no source.) */
function boardsIn(dir: string): Array<{ readonly file: string; readonly board: unknown }> {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const file = path.join(dir, e.name);
    if (e.isDirectory()) return e.name === 'node_modules' || e.name === 'build' || e.name.startsWith('.') ? [] : boardsIn(file);
    if (!e.name.endsWith('.json')) return [];
    const data = JSON.parse(readFileSync(file, 'utf8')) as { chips?: unknown; board?: unknown };
    return Array.isArray(data.chips) ? [{ file, board: data }] : typeof data.board === 'object' ? [{ file, board: data.board }] : [];
  });
}
const files = ['docs/boards', 'apps/desktop/lessons', 'examples/vscode'].flatMap((d) => boardsIn(path.join(repoRoot, d)));
const pin = (p: string): WireTarget => ({ pin: p });
/** Every document of the editor is a file that can be read, its nets are what its wires join, and nothing is drawn wrongly. */
function check(doc: EditorDoc): BoardSpec {
  const spec = parseBoardJson(toText(doc));
  const view = viewOf(doc);
  for (const p of view.paths) {
    expect(p.length).toBeGreaterThan(0); // (one point: two pins lie on each other)
    for (let k = 1; k < p.length; k++) expect(p[k - 1]!.x === p[k]!.x || p[k - 1]!.y === p[k]!.y, 'right angles').toBe(true);
    for (const q of p) expect(Number.isInteger(q.x) && Number.isInteger(q.y)).toBe(true);
  }
  const wired = wireGroups(doc).map((g) => [...g.keys].sort().join());
  const nets = doc.nets.map((n) => [...new Set(n.pins.map((r) => keyOf(doc, r)!))].sort());
  expect(nets.filter((n) => n.length > 1).map((n) => n.join()).sort()).toEqual(wired.filter((g) => g.includes(',')).sort());
  const reopened = openBoard(spec, doc.programs);
  expect([reopened.added, reopened.removed]).toEqual([0, 0]);
  expect(reopened.doc.nets).toEqual(doc.nets);
  return spec;
}

describe('every board of the repository', () => {
  it('there are boards to try', () => expect(files.length).toBeGreaterThan(30));
  for (const { file, board } of files) {
    it(path.relative(repoRoot, file), () => {
      const spec = parseBoardJson(board);
      const { doc } = openBoard(spec);
      const { layout, ...saved } = check(doc);
      const { layout: _old, ...original } = spec;
      // the same board to the last byte: it runs as before
      expect(saved).toEqual(original);
      expect(specToBoardConfig(parseBoardJson(toText(doc)))).toEqual(specToBoardConfig(spec));
      expect(Object.keys(layout!.items).sort()).toEqual([...spec.chips, ...spec.components].map((o) => o.id).sort());
      const boxes = [...viewOf(doc).items.values()].map((i) => i.box);
      boxes.forEach((a, i) => boxes.slice(i + 1).forEach((b) => expect(overlaps(a, b), 'parts do not lie over each other').toBe(false)));
    });
  }
});

describe('shapes come from the descriptions', () => {
  it('a package has its pins in the order of the numbers, counter-clockwise from the top left', () => {
    for (const name of partNames()) {
      const part = partOf(name);
      const s = chipShape(part);
      const leads = part.package.pins.filter((p) => p.number !== '0');
      expect(s.pins.map((p) => p.number)).toEqual(leads.map((p) => p.number));
      expect(new Set(s.pins.map((p) => `${p.x},${p.y}`)).size, name).toBe(leads.length);
      expect(new Set(s.pins.map((p) => p.side)).size).toBe(part.package.sides);
      const angle = s.pins.map((p) => (Math.atan2(p.x - s.w / 2, p.y - s.h / 2) + 2 * Math.PI) % (2 * Math.PI));
      const from = angle.map((a) => (a - angle[0]! + 2 * Math.PI) % (2 * Math.PI));
      expect(from, name).toEqual([...from].sort((a, b) => a - b));
    }
  });

  it('a shared pin of the package is one point with all its names', () => {
    const s = chipShape(partOf('CH32V003J4M6'));
    expect(s.pins).toHaveLength(8);
    expect(s.pins[7]).toMatchObject({ number: '8', label: 'PD1/PD4/PD5', names: ['PD1', 'PD4', 'PD5'] });
  });

  it('four quarters of a turn are none', () => {
    const s = chipShape(partOf('CH32V003F4U6'));
    let t = s;
    for (let k = 0; k < 4; k++) t = turned(t, 90);
    expect(t).toEqual(s);
    expect(turned(s, 270)).toEqual(turned(turned(turned(s, 90), 90), 90));
  });

  it('a wire goes through its bends in right angles', () => {
    const p = wirePath({ x: 0, y: 0, side: 'right' }, [{ x: 10, y: 0 }, { x: 10, y: 8 }], { x: 20, y: 12, side: 'left' });
    expect(p[0]).toEqual({ x: 0, y: 0 });
    expect(p[p.length - 1]).toEqual({ x: 20, y: 12 });
    expect(p).toContainEqual({ x: 10, y: 0 });
  });
});

describe('nets follow from the wires', () => {
  /** A chip, an LED with a resistor and a button. */
  function board(): EditorDoc {
    let doc = newBoard();
    for (const [type, x, y] of [['resistor', 40, 0], ['led', 60, 0], ['gnd', 75, 10], ['button', 40, 20], ['gnd', 60, 30]] as const) doc = addPart(doc, { type }, { x, y }).doc;
    return doc;
  }

  it('from an empty board to an LED with a resistor and a button', () => {
    let doc = board();
    expect(doc.nets).toEqual([]);
    doc = addWire(doc, pin('chip0.PD6'), [{ x: 25, y: 5 }], pin('r1.a'));
    doc = addWire(doc, pin('r1.b'), [], pin('led1.a'));
    doc = addWire(doc, pin('led1.k'), [], pin('gnd1.p'));
    doc = addWire(doc, pin('sw1.a'), [], pin('chip0.PD3'));
    doc = addWire(doc, pin('gnd2.p'), [], pin('sw1.b'));
    expect(doc.nets).toEqual([
      { id: 'N1', pins: ['chip0.PD6', 'r1.a'] },
      { id: 'N2', pins: ['r1.b', 'led1.a'] },
      { id: 'N3', pins: ['led1.k', 'gnd1.p'] },
      { id: 'N4', pins: ['sw1.a', 'chip0.PD3'] },
      { id: 'N5', pins: ['gnd2.p', 'sw1.b'] },
    ]);
    const spec = check(doc);
    const w = resolveWiring({ chips: spec.chips.map((c) => ({ id: c.id, part: partOf(c.part) })), components: spec.components, nets: spec.nets, openTerminals: true });
    expect([w.errors, w.warnings]).toEqual([[], []]);
  });

  it('a wire can end on another wire; without it the other one is whole again', () => {
    let doc = addWire(board(), pin('chip0.PD6'), [], pin('r1.a'));
    const path = viewOf(doc).paths[0]!;
    // the middle of the longest part of the line
    const k = path.slice(1).reduce((m, p, i) => (Math.hypot(p.x - path[i]!.x, p.y - path[i]!.y) > Math.hypot(path[m + 1]!.x - path[m]!.x, path[m + 1]!.y - path[m]!.y) ? i : m), 0);
    const at = { x: Math.round((path[k]!.x + path[k + 1]!.x) / 2), y: Math.round((path[k]!.y + path[k + 1]!.y) / 2) };
    doc = addWire(doc, pin('sw1.a'), [], { wire: 0, at });
    expect(doc.junctions).toEqual({ j1: at });
    expect(doc.nets).toEqual([{ id: 'N1', pins: ['chip0.PD6', 'r1.a', 'sw1.a'] }]);
    check(doc);
    const back = removeWire(doc, doc.wires.findIndex((w) => w.from === 'sw1.a' || w.to === 'sw1.a'));
    expect(back.junctions).toEqual({});
    expect(back.wires).toHaveLength(1);
    expect(back.nets).toEqual([{ id: 'N1', pins: ['chip0.PD6', 'r1.a'] }]);
    expect(viewOf(back).paths[0]).toEqual(path);
  });

  it('what is joined already is not joined again', () => {
    const doc = addWire(board(), pin('chip0.PD6'), [], pin('r1.a'));
    expect(() => addWire(doc, pin('r1.a'), [], pin('chip0.PD6'))).toThrow(/joined already/);
    expect(() => addWire(doc, pin('r1.a'), [], pin('r1.a'))).toThrow(/joined already/);
    expect([...joinedWith(doc, pin('r1.a'))].sort()).toEqual(['chip0.PD6', 'r1.a']);
  });

  it('the name given by the user survives joining and dividing', () => {
    let doc = addWire(board(), pin('chip0.PD6'), [], pin('r1.a'));
    doc = addWire(doc, pin('sw1.a'), [], pin('chip0.PD3'));
    doc = renameNet(doc, 'N2', 'BTN');
    // N1 comes first, but BTN is the name of the user
    let joined = addWire(doc, pin('sw1.a'), [], pin('r1.a'));
    expect(joined.nets).toEqual([{ id: 'BTN', pins: ['sw1.a', 'chip0.PD3', 'chip0.PD6', 'r1.a'] }]);
    const cut = removeWire(joined, 2);
    expect(cut.nets.map((n) => n.id).sort()).toEqual(['BTN', 'N1']);
    expect(netAt(cut, 'chip0.PD3')!.id).toBe('BTN');
    // two names of the user: the first one stays, and the window can say so
    doc = renameNet(doc, 'N1', 'LED');
    joined = addWire(doc, pin('sw1.a'), [], pin('r1.a'));
    expect(joined.nets.map((n) => n.id)).toEqual(['LED']);
    expect(lostNames(doc, joined)).toEqual([{ lost: 'BTN', now: 'LED' }]);
    // the last wire of a net goes: the name stays with the pin of the chip
    expect(removeWire(doc, 0).nets.find((n) => n.id === 'LED')).toEqual({ id: 'LED', pins: ['chip0.PD6'] });
    expect(() => renameNet(doc, 'LED', 'BTN')).toThrow(/another net/);
    expect(() => renameNet(doc, 'LED', ' ')).toThrow(/needs a name/);
  });

  it('a part that goes away leaves the wires that met at its pin joined', () => {
    let doc = addWire(board(), pin('chip0.PD3'), [], pin('sw1.a'));
    doc = addWire(doc, pin('sw1.a'), [], pin('r1.a'));
    const next = removePart(doc, 'sw1');
    expect(next.nets).toEqual([{ id: 'N1', pins: ['chip0.PD3', 'r1.a'] }]);
    expect(next.wires).toHaveLength(1);
    check(next);
    expect(() => removePart(next, 'chip0')).toThrow(/at least one chip/);
  });

  it('a wired cathode takes the place of "to"', () => {
    let doc = setParam(board(), 'led1', 'to', 'gnd');
    check(doc);
    doc = addWire(doc, pin('led1.k'), [], pin('gnd1.p'));
    expect(doc.components.find((c) => c.id === 'led1')).toEqual({ id: 'led1', type: 'led' });
    check(doc);
    expect(() => setParam(doc, 'led1', 'to', 'gnd')).toThrow(/wired/);
  });

  it('a rename goes through nets, wires, drawing and programs', () => {
    let doc = addWire({ ...board(), programs: { chip0: 'p1' } }, pin('chip0.PD6'), [], pin('r1.a'));
    doc = renamePart(renamePart(doc, 'chip0', 'main'), 'r1', 'R-led');
    expect(doc.nets).toEqual([{ id: 'N1', pins: ['main.PD6', 'R-led.a'] }]);
    expect(doc.programs).toEqual({ main: 'p1' });
    check(doc);
    expect(() => renamePart(doc, 'main', 'led1')).toThrow(/taken/);
    expect(() => renamePart(doc, 'main', '1x')).toThrow(/starts with a letter/);
  });
});

describe('the package of a chip', () => {
  it('the wires stay at the same GPIO; what the new package does not bring out is named before and goes', () => {
    let doc = newBoard('CH32V003F4P6');
    for (const p of ['PD6', 'PD4', 'PD5', 'PC0', 'PC1']) {
      const r = addPart(doc, { type: 'led' }, { x: 60, y: 0 });
      doc = renameNet(addWire(r.doc, pin(`chip0.${p}`), [], pin(`${r.id}.a`)), 'N1', p);
    }
    const change = partChange(doc, 'chip0', 'CH32V003J4M6');
    expect(change.missing).toEqual([{ pin: 'PC0', net: 'PC0' }]);
    expect(change.joined).toEqual([{ pins: ['PD4', 'PD5'], nets: ['PD4', 'PD5'] }]);
    const small = setPart(doc, 'chip0', 'CH32V003J4M6');
    check(small);
    expect(netAt(small, 'chip0.PC1')!.pins).toEqual(['chip0.PC1', 'led5.a']);
    expect(netAt(small, keyOf(small, 'chip0.PD6')!)!.pins).toEqual(['chip0.PD6', 'led1.a']);
    expect(netAt(small, 'chip0.PD1')).toEqual({ id: 'PD4', pins: ['chip0.PD4', 'led2.a', 'chip0.PD5', 'led3.a'] });
    expect(netAt(small, 'led4.a')).toBeUndefined();
    // a package that has them all changes nothing but the drawing
    const same = partChange(doc, 'chip0', 'CH32V003F4U6');
    expect(same).toEqual({ missing: [], joined: [] });
    expect(check(setPart(doc, 'chip0', 'CH32V003F4U6')).nets).toEqual(doc.nets);
    // back from the shared pin: what the net joined stays joined
    const back = setPart(small, 'chip0', 'CH32V003F4P6');
    check(back);
    expect(netAt(back, 'chip0.PD4')!.pins).toEqual(['chip0.PD4', 'led2.a', 'chip0.PD5', 'led3.a']);
  });

  it('a new chip gets a GDB port of its own', () => {
    const spec = parseBoardJson({ formatVersion: 3, chips: [{ id: 'chip0', gdbPort: 3334 }], components: [], nets: [] });
    check(addPart(addPart(openBoard(spec).doc, { part: 'CH32V003F4P6' }, { x: 0, y: 60 }).doc, { part: 'CH32V003F4P6' }, { x: 0, y: 90 }).doc);
  });
});

describe('a drawing that does not agree with the nets', () => {
  const spec = {
    formatVersion: 3,
    chips: [{ id: 'chip0' }],
    components: [{ id: 'led1', type: 'led', to: 'gnd' }, { id: 'led2', type: 'led', to: 'gnd' }],
    nets: [{ id: 'A', pins: ['chip0.PD6', 'led1.a'] }, { id: 'B', pins: ['chip0.PC0', 'led2.a'] }],
  };
  it('the nets are right: a missing wire is drawn, a wrong one is left out', () => {
    const layout = { items: { chip0: { x: 0, y: 0 }, led1: { x: 30, y: 0 }, gone: { x: 5, y: 5 } }, wires: [{ from: 'chip0.PD6', to: 'led2.a' }, { from: 'gone.a', to: '#j9' }, { from: 'chip0.PD6', to: 'led1.a' }] };
    const r = openBoard(parseBoardJson({ ...spec, layout }));
    expect([r.added, r.removed]).toEqual([1, 2]);
    expect(r.doc.nets).toEqual(spec.nets);
    expect(r.doc.items['chip0']).toEqual({ x: 0, y: 0 });
    expect(Object.keys(r.doc.items).sort()).toEqual(['chip0', 'led1', 'led2']);
    check(r.doc);
  });
  it('a board without a drawing gets one and nothing is reported', () => {
    const r = openBoard(parseBoardJson(spec));
    expect([r.added, r.removed]).toEqual([0, 0]);
    expect(r.doc.wires).toHaveLength(2);
  });
});

describe('a new part needs no change of the editor', () => {
  it('a component added to the catalog is drawn, placed and wired', () => {
    const entry = { type: 'buzzer-test', group: 'outputs', name: 'Buzzer', prefix: 'bz', description: 'A test.', terminals: [{ name: 'in', title: 'IN', kind: 'in' }, { name: 'gnd', title: 'GND', kind: 'supply', optional: true }], params: [{ name: 'hz', title: 'Tone', kind: 'number', min: 1, max: 20000, default: 440 }] } as const;
    const catalog = COMPONENT_CATALOG as unknown as Array<unknown>;
    catalog.push(entry);
    try {
      const r = addPart(newBoard(), { type: 'buzzer-test' }, { x: 40, y: 0 });
      expect(r.id).toBe('bz1');
      const doc = setParam(addWire(r.doc, pin('chip0.PD6'), [], pin('bz1.in')), 'bz1', 'hz', 1000);
      expect(check(doc).components).toEqual([{ id: 'bz1', type: 'buzzer-test', hz: 1000 }]);
      expect(() => setParam(doc, 'bz1', 'hz', 0)).toThrow(/between/);
    } finally {
      catalog.pop();
    }
  });

  it('a chip with another description is drawn with its own pins', () => {
    const data = JSON.parse(readFileSync(path.join(repoRoot, 'packages/core/src/chips/ch32v003.chip.json'), 'utf8')) as { packages: Record<string, unknown>; parts: Record<string, unknown> };
    const pins = { 0: ['VSS'], 1: ['PC7'], 2: ['PC6'], 3: ['VDD'], 4: ['PC5', 'PC4'], 5: ['PC3'], 6: ['PC2'], 7: ['PC1'], 8: ['PC0'], 9: ['PD0'], 10: ['VSS'], 11: ['PD1'], 12: ['PD2'] };
    data.packages['QFN12X'] = { sides: 4, pins, ref: 'a test' };
    data.parts['CH32X'] = { package: 'QFN12X' };
    const s = chipShape(new PartDesc('CH32X', validateChip(data)));
    expect(s.pins.map((p) => p.label)).toEqual(['PC7', 'PC6', 'VDD', 'PC5/PC4', 'PC3', 'PC2', 'PC1', 'PC0', 'PD0', 'VSS', 'PD1', 'PD2']);
    expect(['left', 'bottom', 'right', 'top'].map((side) => s.pins.filter((p) => p.side === side).length)).toEqual([3, 3, 3, 3]);
    expect(s.pads).toEqual(['VSS (pad)']);
  });
});

describe('steps', () => {
  const seeds = [1, 2, 3];
  for (const seed of seeds) {
    it(`any row of edits gives boards that can be read, and goes back and forth (seed ${seed})`, { timeout: 30_000 }, () => {
      let state = seed;
      const random = (n: number): number => {
        state = (Math.imul(state, 1103515245) + 12345) >>> 0;
        return (state >>> 8) % n;
      };
      const types = COMPONENT_CATALOG.map((d) => d.type);
      const parts = ['CH32V003F4P6', 'CH32V003F4U6', 'CH32V003A4M6', 'CH32V003J4M6'];
      const first = openBoard(parseBoardJson(readFileSync(path.join(repoRoot, 'docs/boards/button-two-leds.json'), 'utf8'))).doc;
      let h = startHistory(first);
      for (let k = 0; k < 150; k++) {
        const d = h.doc;
        const ids = [...d.chips, ...d.components].map((o) => o.id);
        const id = ids[random(ids.length)]!;
        const group = ids.filter((x) => x === id || random(3) === 0);
        const keys = [...viewOf(d).pins.keys()];
        const target = (): WireTarget => (d.wires.length > 0 && random(3) === 0 ? { wire: random(d.wires.length), at: viewOf(d).paths[0]![0]! } : { pin: keys[random(keys.length)]! });
        const somewhere = { x: random(120) - 20, y: random(100) - 20 };
        let next = d;
        try {
          switch (random(14)) {
            case 0: next = addPart(d, { type: types[random(types.length)]! }, somewhere).doc; break;
            case 1: next = removePart(d, id); break;
            case 2: next = moveGroup(d, group, somewhere); break;
            case 3: next = rotateGroup(d, group); break;
            case 4: next = renamePart(d, id, `x${k}`); break;
            case 5: next = d.wires.length > 0 ? removeWire(d, random(d.wires.length)) : d; break;
            case 6: next = setPart(d, d.chips[random(d.chips.length)]!.id, parts[random(parts.length)]!); break;
            case 7: next = removeGroup(d, { parts: group.filter((x) => !d.chips.some((c) => c.id === x)), wires: d.wires.map((_, w) => w).filter(() => random(4) === 0) }); break;
            case 8: next = alignGroup(d, group, (['left', 'center', 'right', 'top', 'middle', 'bottom'] as const)[random(6)]!); break;
            case 9: next = spreadGroup(d, group, random(2) === 0 ? 'x' : 'y'); break;
            case 10: next = ids.length < 40 ? paste(d, readClip(writeClip({ doc: cutOut(d, group), programs: {} }))!.doc, { x: random(20) - 10, y: random(20) - 10 }).doc : removeGroup(d, { parts: group.filter((x) => x !== d.chips[0]!.id), wires: [] }); break;
            default: next = addWire(d, target(), random(2) === 0 ? [somewhere] : [], target());
          }
        } catch (e) {
          expect((e as Error).message).toMatch(/joined already|at least one chip/);
        }
        check(next);
        h = commit(h, 'edit', next);
      }
      const last = h.doc;
      const steps = h.past.length;
      expect(steps).toBeGreaterThan(80);
      for (let k = 0; k < steps; k++) h = undo(h);
      expect(h.doc).toBe(first);
      for (let k = 0; k < steps; k++) h = redo(h);
      expect(toSpec(h.doc)).toEqual(toSpec(last));
    });
  }
});

describe('wires that nobody bent', () => {
  it('do not run over the wires of other nets nor end on them, so that nothing looks joined that is not', () => {
    const on = (p: { x: number; y: number }, a: { x: number; y: number }, b: { x: number; y: number }): boolean => (a.x - p.x) * (b.y - p.y) === (a.y - p.y) * (b.x - p.x) && p.x >= Math.min(a.x, b.x) && p.x <= Math.max(a.x, b.x) && p.y >= Math.min(a.y, b.y) && p.y <= Math.max(a.y, b.y);
    let wires = 0;
    let bad = 0;
    for (const { board } of files) {
      const { doc } = openBoard(parseBoardJson(board));
      const groups = wireGroups(doc);
      const { paths } = viewOf(doc);
      wires += paths.length;
      groups.forEach((g, i) => groups.slice(i + 1).forEach((h) => {
        for (const x of g.wires) for (const y of h.wires) {
          const touch = (p: readonly { x: number; y: number }[], q: readonly { x: number; y: number }[]): boolean => p.some((c) => q.slice(1).some((e, k) => on(c, q[k]!, e)));
          if (touch(paths[x]!, paths[y]!) || touch(paths[y]!, paths[x]!)) bad++;
        }
      }));
    }
    expect(wires).toBeGreaterThan(60);
    expect(bad).toBe(0);
  });
});

describe('groups', () => {
  /** `button-two-leds.json`: the button, two LEDs and their resistors, already drawn. */
  const board = (): EditorDoc => openBoard(parseBoardJson(readFileSync(path.join(repoRoot, 'docs/boards/button-two-leds.json'), 'utf8'))).doc;

  it('a move takes the wires between the parts along and pulls the ones that lead out', () => {
    let doc = board();
    // a wire with a bend inside the group, and a branch on it
    doc = removeWire(doc, doc.wires.findIndex((w) => [w.from, w.to].includes('r2.b')));
    doc = addWire(doc, pin('r2.b'), [{ x: 60, y: 90 }, { x: 70, y: 90 }], pin('green.a'));
    const k = doc.wires.length - 1;
    const by = { x: 7, y: -4 };
    const next = moveGroup(doc, ['r2', 'green'], by);
    check(next);
    expect(next.wires[k]!.points).toEqual(doc.wires[k]!.points!.map(([x, y]) => [x + 7, y - 4]));
    expect(next.nets).toEqual(doc.nets);
    const out = doc.wires.findIndex((w) => [w.from, w.to].includes('r2.a'));
    expect(next.wires[out]).toEqual(doc.wires[out]);
    expect(next.items['chip0']).toEqual(doc.items['chip0']);
    expect(moveGroup(next, ['r2', 'green'], { x: -7, y: 4 })).toEqual(doc);
  });

  it('four quarters of a turn give the group back, and one keeps the parts to each other', () => {
    const doc = board();
    const all = everything(doc).parts;
    const once = rotateGroup(doc, all);
    check(once);
    const [a, b] = [boxAround(doc, all)!, boxAround(once, all)!];
    expect([b.w, b.h]).toEqual([a.h, a.w]);
    let t = once;
    for (let i = 0; i < 3; i++) t = rotateGroup(t, all);
    const d = { x: t.items['chip0']!.x - doc.items['chip0']!.x, y: t.items['chip0']!.y - doc.items['chip0']!.y };
    expect(Math.abs(d.x) + Math.abs(d.y)).toBeLessThanOrEqual(2); // the middle of a group may lie between two steps
    expect(moveGroup(t, all, { x: -d.x, y: -d.y }).items).toEqual(doc.items);
  });

  it('align and spread', () => {
    let doc = newBoard();
    for (const [x, y] of [[40, 0], [47, 20], [60, 70]] as const) doc = addPart(doc, { type: 'resistor' }, { x, y }, true).doc;
    const ids = ['r1', 'r2', 'r3'];
    const at = (d: EditorDoc, key: 'x' | 'y'): number[] => ids.map((id) => d.items[id]![key]);
    expect(new Set(at(alignGroup(doc, ids, 'left'), 'x'))).toEqual(new Set([at(doc, 'x')[0]]));
    expect(new Set(at(alignGroup(doc, ids, 'right'), 'x'))).toEqual(new Set([at(doc, 'x')[2]]));
    expect(at(alignGroup(doc, ids, 'left'), 'y')).toEqual(at(doc, 'y'));
    const y = at(spreadGroup(doc, ids, 'y'), 'y');
    expect(y[1]! - y[0]!).toBe(y[2]! - y[1]!);
    expect([y[0], y[2]]).toEqual([at(doc, 'y')[0], at(doc, 'y')[2]]);
  });

  it('the area takes what lies wholly inside (R3)', () => {
    const doc = board();
    const box = viewOf(doc).items.get('r2')!.box;
    const corner = { x: box.x + box.w, y: box.y + box.h };
    expect(insideArea(doc, box, corner)).toEqual({ parts: ['r2'], wires: [] });
    expect(insideArea(doc, corner, box).parts).toEqual(['r2']);
    expect(insideArea(doc, { x: box.x + 1, y: box.y }, corner)).toEqual({ parts: [], wires: [] });
    expect(insideArea(doc, { x: -1000, y: -1000 }, { x: 1000, y: 1000 })).toEqual(everything(doc));
    expect(toggled({ parts: ['a', 'b'], wires: [1] }, { parts: ['b', 'c'], wires: [] })).toEqual({ parts: ['a', 'c'], wires: [1] });
  });

  it('deleting parts and wires together', () => {
    const doc = board();
    const next = removeGroup(doc, { parts: ['r2', 'green', 'red'], wires: [0] });
    check(next);
    expect(next.components.map((c) => c.id)).toEqual(['vdd1', 'gnd1', 'r1', 'sw1', 'r3']);
    expect(() => removeGroup(doc, everything(doc))).toThrow(/at least one chip/);
  });
});

describe('copying', () => {
  const board = (): EditorDoc => openBoard(parseBoardJson(readFileSync(path.join(repoRoot, 'docs/boards/button-two-leds.json'), 'utf8'))).doc;
  const through = (doc: EditorDoc, parts: readonly string[]): EditorDoc => readClip(writeClip({ doc: cutOut(doc, parts), programs: {} }))!.doc;

  it('a group: new names, nets of its own, the same values and places to each other, over nothing', () => {
    // a second ground for the group, with a net that has a name
    let doc = addPart(board(), { type: 'gnd' }, { x: 90, y: 60 }).doc;
    doc = addPart(doc, { type: 'button' }, { x: 80, y: 50 }).doc;
    doc = renameNet(addWire(doc, pin('sw2.b'), [], pin('gnd2.p')), 'N3', 'BACK');
    const group = ['r2', 'green', 'sw2', 'gnd2'];
    const r = paste(doc, through(doc, group), { x: 2, y: 2 });
    check(r.doc);
    expect([...r.names]).toEqual([['r2', 'r4'], ['green', 'green2'], ['gnd2', 'gnd3'], ['sw2', 'sw3']]);
    expect(r.doc.nets.slice(0, doc.nets.length)).toEqual(doc.nets);
    // the wires that lead out (r2.a to the chip, green.k to the ground) are not copied, nor are the names of their nets
    expect(r.doc.nets.slice(doc.nets.length)).toEqual([{ id: 'N3', pins: ['r4.b', 'green2.a'] }, { id: 'BACK2', pins: ['sw3.b', 'gnd3.p'] }]);
    expect(r.doc.components.find((c) => c.id === 'r4')).toEqual({ id: 'r4', type: 'resistor', ohms: 1000 });
    const d = (x: EditorDoc, a: string, b: string): number[] => [x.items[a]!.x - x.items[b]!.x, x.items[a]!.y - x.items[b]!.y];
    expect(d(r.doc, 'r4', 'green2')).toEqual(d(doc, 'r2', 'green'));
    // again and again: nothing lies over anything
    let next = r.doc;
    for (let k = 0; k < 4; k++) next = paste(next, through(doc, group), { x: 2, y: 2 }).doc;
    check(next);
    const boxes = [...viewOf(next).items.values()].map((i) => i.box);
    boxes.forEach((a, i) => boxes.slice(i + 1).forEach((b) => expect(overlaps(a, b)).toBe(false)));
  });

  it('one part alone, and a part whose only wire leads out', () => {
    const doc = board();
    expect(through(doc, ['sw1'])).toMatchObject({ nets: [], wires: [], components: [{ id: 'sw1', type: 'button' }] });
    check(paste(doc, through(doc, ['sw1']), { x: 2, y: 2 }).doc);
  });

  it('into another board with the same names; free names stay', () => {
    const doc = board();
    const other = addPart(newBoard(), { type: 'resistor' }, { x: 40, y: 0 }).doc;
    const r = paste(other, through(doc, ['chip0', 'r1', 'r2', 'green']), { x: 0, y: 0 });
    check(r.doc);
    expect([...r.names]).toEqual([['chip0', 'chip1'], ['r1', 'r2'], ['r2', 'r3'], ['green', 'green']]);
    expect(netAt(r.doc, 'chip1.PC1')!.pins).toContain('r3.a');
  });

  it('a copy of a chip has its part and program, but not its GDB port and UID', () => {
    const doc = openBoard(parseBoardJson({ formatVersion: 3, chips: [{ id: 'chip0', part: 'CH32V003J4M6', gdbPort: 4000, uid: [1, 2, 3] }], components: [], nets: [] }), { chip0: 'image1' }).doc;
    const text = writeClip({ doc: cutOut(doc, ['chip0']), programs: { chip0: { name: 'a.elf', bytes: new Uint8Array([1, 2, 255]) } } });
    const clip = readClip(text)!;
    expect(clip.programs).toEqual({ chip0: { name: 'a.elf', bytes: new Uint8Array([1, 2, 255]) } });
    const r = paste(doc, clip.doc, { x: 0, y: 0 }, { chip0: 'image2' });
    expect(r.doc.chips[1]).toEqual({ id: 'chip1', part: 'CH32V003J4M6' });
    expect(r.doc.programs).toEqual({ chip0: 'image1', chip1: 'image2' });
    check(r.doc);
  });

  it('other texts and damaged ones are left alone', () => {
    const good = JSON.parse(writeClip({ doc: cutOut(board(), ['r1', 'sw1']), programs: {} })) as { board: { components: Array<Record<string, unknown>> } };
    const damaged = (f: (d: typeof good) => void): string => {
      const d = structuredClone(good);
      f(d);
      return JSON.stringify(d);
    };
    expect(readClip(JSON.stringify(good))).not.toBeNull();
    for (const text of ['', 'hello', '{"board": 1}', '{', readFileSync(path.join(repoRoot, 'docs/boards/button-two-leds.json'), 'utf8'), JSON.stringify(good).slice(0, -9),
      damaged((d) => (d.board.components[0]!['ohms'] = 'much')), damaged((d) => (d.board.components[0]!['type'] = 'nothing')), damaged((d) => (d.board.components = []))]) expect(readClip(text), text.slice(0, 60)).toBeNull();
  });
});
