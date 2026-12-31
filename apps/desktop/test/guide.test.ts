// M17: the guide store and the host that opens boards from data (examples, lessons): replacing the board, the source files of a lesson, the
// gallery, the progress, and every kind of condition on a fake state.
import { describe, expect, it } from 'vitest';
import { LineTable } from '@ch32v003/core';
import type { ComponentInfo, EmuCommand, Timeline } from '@ch32v003/core';
import { evaluate, needsOf, registerIndex } from '../src/lessons/conditions';
import type { ChipFacts, LessonState } from '../src/lessons/conditions';
import { parseCondition } from '../src/lessons/format';
import { allExamples } from '../src/lessons/registry';
import { LayeredSources } from '../src/utility/layeredSources';
import { createHarness, fsAssets } from './lessonHarness';

describe('LayeredSources: the sources of a lesson', () => {
  it('a file is found by the end of the path (also a Windows path); the longest name wins; the rest goes to the provider below', async () => {
    const base = { read: (p: string) => ({ text: `base:${p}`, resolved: p, message: null }), roots: () => [{ from: 'a', to: 'b' }], setRoot: () => {} };
    const s = new LayeredSources(base);
    s.setOverlay([
      { name: 'debug_target/debug_target.c', text: 'lesson' },
      { name: 'a/debug_target/debug_target.c', text: 'longer' },
    ]);
    expect((await s.read('/home/x/firmware/debug_target/debug_target.c')).text).toBe('lesson');
    expect((await s.read('C:\\build\\firmware\\debug_target\\debug_target.c')).text).toBe('lesson');
    expect((await s.read('/home/x/a/debug_target/debug_target.c')).text).toBe('longer');
    expect((await s.read('/home/x/firmware/other/debug_target.c')).text).toBe('base:/home/x/firmware/other/debug_target.c');
    // a name is a whole path component: `xdebug_target/debug_target.c` is not `debug_target/debug_target.c`
    expect((await s.read('/home/x/xdebug_target/debug_target.c')).text).toBe('base:/home/x/xdebug_target/debug_target.c');
    expect(s.roots()).toEqual([{ from: 'a', to: 'b' }]);
    s.setOverlay([]);
    expect((await s.read('/home/x/firmware/debug_target/debug_target.c')).text).toBe('base:/home/x/firmware/debug_target/debug_target.c');
    expect((await new LayeredSources(null).read('/x.c')).message).toContain('not found');
  });
});

describe('openBoard: a board given as data replaces the board of the host (M17)', () => {
  it('the windows are told the board was replaced, the old chips are gone, the new ones are there with their firmware and line table', async () => {
    const h = createHarness();
    await h.settle();
    expect(h.chips.chipIds).toEqual(['chip0']);
    await h.guide.openLesson('04-two-chips');
    expect(h.chips.chipIds.sort()).toEqual(['A', 'B']);
    expect(h.chips.nets.map((n) => n.name).filter((n) => !/^chip\d/.test(n)).sort()).toEqual(['AB', 'BA']);
    expect(h.chips.views.find((v) => v.chipId === 'A')?.lines).not.toBeNull();
    expect(h.emu.board?.timeNs).toBe(0);
    // run a little: the console of the old board must not come back with the next one
    h.emu.setSpeed('max');
    h.emu.run();
    await h.run(300);
    h.emu.pause();
    expect(h.chips.views.some((v) => v.console !== '')).toBe(true);
    await h.guide.openLesson('01-blink-and-printf');
    expect(h.chips.chipIds).toEqual(['chip0']);
    expect(h.chips.views[0]!.console).toBe('');
    expect(h.chips.nets.map((n) => n.name).filter((n) => !/^chip\d/.test(n))).toEqual(['PD6']);
    expect(h.emu.board?.timeNs).toBe(0);
    expect(h.emu.board?.running).toBe(false);
  });

  it('a board that cannot be opened is an error event, not a crash, and the board stays', () => {
    const h = createHarness();
    h.emu.openBoard('{ not json', []);
    expect(h.emu.lastError).toBeTruthy();
    expect(h.chips.chipIds).toEqual(['chip0']);
    h.emu.openBoard(JSON.stringify({ formatVersion: 1, chips: [{ id: 'x' }], components: [], nets: [{ id: 'N', pins: ['x.PD9'] }] }), []);
    expect(h.emu.lastError).toMatch(/PD9|pin/i);
    expect(h.chips.chipIds).toEqual(['chip0']);
  });

  it('the commands of the board file and of a session are answered by the host: loadBoard needs a host that can read files', () => {
    const h = createHarness();
    h.emu.loadBoard('/some/board.json');
    expect(h.emu.lastError).toMatch(/cannot open board files/);
  });
});

describe('the gallery of examples', () => {
  it('every example opens, runs for a moment and has chips with their firmware', async () => {
    const h = createHarness();
    for (const ex of allExamples()) {
      await h.guide.openExample(ex);
      expect(h.guide.message, ex.id).toBeNull();
      expect(h.chips.chipIds.sort(), ex.id).toEqual(ex.board.chips.map((c) => c.id).sort());
      h.emu.setSpeed('max');
      h.emu.run();
      await h.run(30);
      h.emu.pause();
      expect(h.emu.lastError, ex.id).toBeNull();
    }
  }, 120_000);
});

describe('the guide store', () => {
  it('opens a lesson, shows the first step, keeps the progress and offers "continue"', async () => {
    const h = createHarness();
    h.guide.autoAdvanceMs = 0;
    expect(h.guide.lessons.map((l) => l.id)[0]).toBe('01-blink-and-printf');
    await h.guide.openLesson('02-breakpoints-and-registers');
    expect(h.guide.view).toBe('lesson');
    expect(h.guide.step?.id).toBe('breakpoint');
    expect(h.settings.lessonProgress['02-breakpoints-and-registers']).toEqual({ step: 0, done: false });
    h.guide.doIt();
    await h.settle();
    expect(h.guide.stepIndex).toBe(1); // the breakpoint is set: the guide goes on
    expect(h.settings.lessonProgress['02-breakpoints-and-registers']).toEqual({ step: 1, done: false });
    // the user can also go on and back by hand
    h.guide.next();
    expect(h.guide.stepIndex).toBe(2);
    h.guide.back();
    h.guide.back();
    expect(h.guide.stepIndex).toBe(0);
    // another board, the progress is remembered: "continue at step 2" brings a fresh board to step index 1
    await h.guide.openLesson('02-breakpoints-and-registers', 1);
    expect(h.guide.stepIndex).toBe(1);
    expect(h.chips.views[0]!.state?.breakpoints.length).toBe(1);
    h.guide.resetProgress('02-breakpoints-and-registers');
    expect(h.guide.progressOf('02-breakpoints-and-registers')).toBeNull();
    h.guide.resetProgress();
    expect(h.settings.lessonProgress).toEqual({});
  }, 60_000);

  it('"Show me" is on from the start: every step lights up its anchor; Hide switches it off for all steps, Show me on again', async () => {
    const h = createHarness();
    await h.guide.openLesson('01-blink-and-printf');
    // the panel is closed: nothing is lit
    expect(h.guide.highlight).toBeNull();
    h.guide.visible = true;
    expect(h.guide.highlightOn).toBe(true);
    expect(h.guide.highlight).toBe('run'); // lit as the step starts, without a click
    h.guide.next();
    expect(h.guide.highlight).toBe('console');
    h.guide.hideHighlight();
    expect(h.guide.highlight).toBeNull();
    h.guide.next();
    expect(h.guide.highlight).toBeNull(); // the choice stays for the next steps
    expect(h.settings.guideHighlight).toBe(false);
    h.guide.showMe();
    expect(h.guide.highlight).toBe('component@led_pd6');
    h.guide.closeLesson();
    expect(h.guide.highlight).toBeNull();
  });

  it('a step the board completes by itself waits for Next; a step the user completes goes on by itself', async () => {
    const h = createHarness();
    h.guide.autoAdvanceMs = 0;
    await h.guide.openLesson('01-blink-and-printf');
    h.emu.setSpeed('max');
    expect(h.guide.step?.advance).toBe('auto');
    h.guide.doIt(); // Run
    await h.settle();
    expect(h.guide.stepIndex).toBe(1);
    expect(h.guide.step?.advance).toBe('manual');
    expect(await h.waiter(() => h.guide.stepDone)).toBe(true);
    // the console shows `blink 1`: the guide does not rush on, and not into the step after it either
    await h.run(500);
    expect(h.guide.stepIndex).toBe(1);
    h.guide.next();
    expect(h.guide.stepIndex).toBe(2);
    expect(h.guide.step?.advance).toBe('manual');
    expect(await h.waiter(() => h.guide.stepDone)).toBe(true);
    await h.run(300);
    expect(h.guide.stepIndex).toBe(2);
    h.guide.next();
    expect(h.guide.step?.id).toBe('pause');
  }, 60_000);

  it('with a delay the guide waits before it goes on (the user sees the step done)', async () => {
    const h = createHarness();
    h.guide.autoAdvanceMs = 40;
    await h.guide.openLesson('01-blink-and-printf');
    h.guide.doIt(); // run
    await h.settle();
    expect(h.guide.stepDone).toBe(true);
    expect(h.guide.stepIndex).toBe(0);
    await new Promise((r) => setTimeout(r, 120));
    expect(h.guide.stepIndex).toBe(1);
  });

  it('lesson 2: stepping into add() shows a line of its body (21), not the closing brace, and the first Step only moves pc on line 29', async () => {
    const h = createHarness();
    h.guide.autoAdvanceMs = 0;
    await h.guide.openLesson('02-breakpoints-and-registers');
    h.emu.setSpeed('max');
    const idx = h.guide.lesson!.steps.findIndex((s) => s.id === 'step-into');
    expect(await h.guide.fastForward(idx, h.waiter)).toBeNull();
    const view = () => h.chips.views[0]!;
    const line = (): number | undefined => view().lines!.addrToLine(view().state!.regs[16]!)?.line;
    expect(line()).toBe(29);
    h.emu.step('chip0');
    await h.settle();
    expect(line()).toBe(29); // `mv a1, s0`: the same line, pc moved
    h.emu.step('chip0');
    await h.settle();
    expect(line()).toBe(21); // inside add()
    expect(h.guide.step?.id).toBe('step-out'); // the step is done: the guide has gone on
  }, 60_000);

  it('openLessonBoard opens the board of a lesson without starting it, with the lesson sources and the ch32fun library (a page of the docs)', async () => {
    const h = createHarness();
    await h.guide.openLessonBoard('04-two-chips');
    await h.run(10);
    expect(h.guide.lessonId).toBeNull();
    expect(h.chips.views.map((v) => v.chipId)).toEqual(['A', 'B']);
    const open = h.commands.find((c) => c.type === 'openBoard') as Extract<EmuCommand, { type: 'openBoard' }>;
    expect((open.sources ?? []).map((x) => x.name)).toEqual(['multi/uart_ping.c', 'multi/multi.h', 'ch32fun/ch32fun.c', 'ch32fun/ch32fun.h']);
    await h.guide.openLessonBoard('99-nothing');
    expect(h.guide.message).toMatch(/no lesson/);
  });

  it('an unknown lesson, or a lesson whose files are missing, is a message and not a crash', async () => {
    const h = createHarness();
    await h.guide.openLesson('99-nothing');
    expect(h.guide.lessonId).toBeNull();
    const saved = fsAssets.firmware;
    h.guide.init({ firmware: () => Promise.reject(new Error('firmware image not found: lesson_blink.elf')), source: fsAssets.source, arduino: async () => [], library: fsAssets.library });
    await h.guide.openLesson('01-blink-and-printf');
    expect(h.guide.message).toMatch(/not found/);
    expect(h.guide.loading).toBe(false);
    expect(saved).toBe(fsAssets.firmware);
  });
});

// ---------------------------------------------------------------- conditions on a fake state

function fake(over: Partial<{ chips: Record<string, ChipFacts>; running: boolean; timeNs: number; timeline: Timeline | null; pins: Record<string, 0 | 1>; edges: Record<string, number>; vars: Record<string, number>; open: string[]; selected: string | null; nets: string[]; comps: Record<string, ComponentInfo>; mode: 'realtime' | 'max' }> = {}): LessonState {
  const o = { chips: {}, running: false, timeNs: 0, timeline: null, pins: {}, edges: {}, vars: {}, open: [], selected: null, nets: [], comps: {}, mode: 'realtime' as const, ...over };
  return {
    chip: (id) => o.chips[id] ?? null,
    boardRunning: () => o.running,
    boardTimeNs: () => o.timeNs,
    speedMode: () => o.mode,
    timeline: () => o.timeline,
    pinLevel: (p) => o.pins[p] ?? null,
    component: (id) => o.comps[id] ?? null,
    componentsOn: (type, p) => Object.values(o.comps).filter((c) => c.type === type && c.net === p),
    netEdges: (n) => o.edges[n] ?? null,
    variable: (c, s, z) => o.vars[`${c}|${s}|${z}`] ?? null,
    panelOpen: (p) => o.open.includes(p),
    selectedChip: () => o.selected,
    analyzerNets: () => o.nets,
  };
}
const chip = (over: Partial<ChipFacts> = {}): ChipFacts => ({ state: 'halted', haltReason: 'breakpoint', regs: Array.from({ length: 17 }, () => 0), breakpoints: [], console: '', lines: null, symbols: [], ...over });
const ev = (c: unknown, s: LessonState): boolean => evaluate(parseCondition(c, 'test'), s);

describe('conditions', () => {
  it('board: running, speed, time, the recording', () => {
    expect(ev({ kind: 'boardRunning', running: true }, fake({ running: true }))).toBe(true);
    expect(ev({ kind: 'boardRunning', running: true }, fake())).toBe(false);
    expect(ev({ kind: 'speed', mode: 'max' }, fake({ mode: 'max' }))).toBe(true);
    expect(ev({ kind: 'boardTime', op: 'ge', ms: 2 }, fake({ timeNs: 2_000_000 }))).toBe(true);
    expect(ev({ kind: 'boardTime', op: 'lt', ms: 2 }, fake({ timeNs: 2_000_000 }))).toBe(false);
    const tl = (nowNs: number, inPast: boolean): Timeline => ({ enabled: true, startNs: 100, endNs: 900, nowNs, checkpoints: 1, bytes: 0, inPast });
    expect(ev({ kind: 'timeline', inPast: true }, fake({ timeline: tl(500, true) }))).toBe(true);
    expect(ev({ kind: 'timeline', inPast: true }, fake({ timeline: tl(900, false) }))).toBe(false);
    expect(ev({ kind: 'timeline', atStart: true }, fake({ timeline: tl(100, true) }))).toBe(true);
    expect(ev({ kind: 'timeline', atEnd: true }, fake({ timeline: tl(900, true) }))).toBe(true);
    expect(ev({ kind: 'timeline', atEnd: false }, fake({ timeline: tl(500, true) }))).toBe(true);
    expect(ev({ kind: 'timeline', inPast: false }, fake({ timeline: null }))).toBe(false); // no recording: never
  });

  it('chips: state, stop reason, line, symbol, breakpoints, console, registers', () => {
    const lines = LineTable.fromData({
      version: 5,
      files: [{ path: '/b/x.c', name: 'x.c', artificial: false }],
      rows: [
        { address: 0x100, file: 0, line: 10, column: 0, isStmt: true, endSequence: false },
        { address: 0x108, file: 0, line: 11, column: 0, isStmt: true, endSequence: false },
        { address: 0x110, file: 0, line: 0, column: 0, isStmt: true, endSequence: true },
      ],
    } as never);
    const regs = Array.from({ length: 17 }, () => 0);
    regs[10] = 7; // a0
    regs[16] = 0x10a; // pc, on line 11
    const s = fake({ chips: { c: chip({ lines, regs, breakpoints: [0x100], console: 'hello hello\n', symbols: [{ name: 'fn', addr: 0x100, size: 0x10, type: 'func' }] }), r: chip({ state: 'running', haltReason: null }) } });
    expect(ev({ kind: 'chipState', chip: 'r', state: 'running' }, s)).toBe(true);
    expect(ev({ kind: 'chipState', chip: 'none', state: 'running' }, s)).toBe(false);
    expect(ev({ kind: 'chipStopped', chip: 'c' }, s)).toBe(true);
    expect(ev({ kind: 'chipStopped', chip: 'r' }, s)).toBe(false);
    expect(ev({ kind: 'chipStopped', chip: 'c', reason: 'breakpoint', line: { file: 'x.c', line: 11 } }, s)).toBe(true);
    expect(ev({ kind: 'chipStopped', chip: 'c', line: { file: 'x.c', line: 10 } }, s)).toBe(false);
    expect(ev({ kind: 'chipStopped', chip: 'c', reason: 'step' }, s)).toBe(false);
    expect(ev({ kind: 'chipStopped', chip: 'c', symbol: 'fn' }, s)).toBe(true);
    expect(ev({ kind: 'chipStopped', chip: 'c', symbol: 'other' }, s)).toBe(false);
    expect(ev({ kind: 'breakpoint', chip: 'c', line: { file: 'x.c', line: 10 } }, s)).toBe(true);
    expect(ev({ kind: 'breakpoint', chip: 'c', line: { file: 'x.c', line: 11 } }, s)).toBe(false);
    expect(ev({ kind: 'breakpoint', chip: 'c', symbol: 'fn' }, s)).toBe(true);
    expect(ev({ kind: 'console', chip: 'c', text: 'hello' }, s)).toBe(true);
    expect(ev({ kind: 'console', chip: 'c', text: 'hello', count: 2 }, s)).toBe(true);
    expect(ev({ kind: 'console', chip: 'c', text: 'hello', count: 3 }, s)).toBe(false);
    expect(ev({ kind: 'register', chip: 'c', reg: 'a0', op: 'eq', value: 7 }, s)).toBe(true);
    expect(ev({ kind: 'register', chip: 'c', reg: 'x10', op: 'gt', value: 6 }, s)).toBe(true);
    expect(ev({ kind: 'register', chip: 'c', reg: 'pc', op: 'eq', value: 0x10a }, s)).toBe(true);
    expect(ev({ kind: 'register', chip: 'c', reg: 'x99', op: 'eq', value: 0 }, s)).toBe(false);
    expect(registerIndex('fp')).toBe(8);
    expect(registerIndex('a5')).toBe(15);
    expect(registerIndex('x16')).toBe(-1);
  });

  it('board things: pins, edges, variables, buttons, panels, selection, analyzer; and unknown values are false, not errors', () => {
    const comp = (props: Record<string, string | number | boolean>): ComponentInfo => ({ id: 'sw', type: 'button', props, net: null, level: 0, duty: 0 });
    const s = fake({ pins: { 'c.PD6': 1 }, edges: { N: 4 }, vars: { 'c|g|4': 9 }, open: ['console'], selected: 'B', nets: ['N', 'M'], comps: { sw: comp({ pressed: true }) } });
    expect(ev({ kind: 'pinLevel', pin: 'c.PD6', level: 1 }, s)).toBe(true);
    expect(ev({ kind: 'pinLevel', pin: 'c.PD7', level: 1 }, s)).toBe(false);
    expect(ev({ kind: 'netEdges', net: 'N', op: 'ge', value: 4 }, s)).toBe(true);
    expect(ev({ kind: 'netEdges', net: 'N', op: 'gt', value: 4 }, s)).toBe(false);
    expect(ev({ kind: 'netEdges', net: 'unknown', op: 'ge', value: 0 }, s)).toBe(false);
    expect(ev({ kind: 'variable', chip: 'c', symbol: 'g', op: 'eq', value: 9 }, s)).toBe(true);
    expect(ev({ kind: 'variable', chip: 'c', symbol: 'g', size: 2, op: 'eq', value: 9 }, s)).toBe(false);
    expect(ev({ kind: 'buttonPressed', component: 'sw', pressed: true }, s)).toBe(true);
    expect(ev({ kind: 'buttonPressed', component: 'sw', pressed: false }, s)).toBe(false);
    const led = fake({ comps: { d1: { id: 'd1', type: 'led', props: {}, net: 'c.PD6', level: 1, duty: 0.4 } } });
    expect(ev({ kind: 'componentOn', type: 'led', pin: 'c.PD6' }, led)).toBe(true);
    expect(ev({ kind: 'componentOn', type: 'led', pin: 'c.PD6', lit: true }, led)).toBe(true);
    expect(ev({ kind: 'componentOn', type: 'led', pin: 'c.PD6', lit: false }, led)).toBe(false);
    expect(ev({ kind: 'componentOn', type: 'led', pin: 'c.PD5' }, led)).toBe(false);
    expect(ev({ kind: 'componentOn', type: 'button', pin: 'c.PD6' }, led)).toBe(false);
    expect(ev({ kind: 'panelOpen', panel: 'console' }, s)).toBe(true);
    expect(ev({ kind: 'panelOpen', panel: 'memory' }, s)).toBe(false);
    expect(ev({ kind: 'chipSelected', chip: 'B' }, s)).toBe(true);
    expect(ev({ kind: 'analyzerShows', nets: ['N', 'M'] }, s)).toBe(true);
    expect(ev({ kind: 'analyzerShows', nets: ['N', 'Z'] }, s)).toBe(false);
  });

  it('all, any and not combine; what a condition needs from the board is known beforehand', () => {
    const t = { kind: 'boardRunning', running: false };
    const f = { kind: 'boardRunning', running: true };
    expect(ev({ kind: 'all', of: [t, t] }, fake())).toBe(true);
    expect(ev({ kind: 'all', of: [t, f] }, fake())).toBe(false);
    expect(ev({ kind: 'any', of: [f, t] }, fake())).toBe(true);
    expect(ev({ kind: 'any', of: [f, f] }, fake())).toBe(false);
    expect(ev({ kind: 'not', of: f }, fake())).toBe(true);
    const needs = needsOf(parseCondition({ kind: 'all', of: [{ kind: 'netEdges', net: 'N', op: 'ge', value: 1 }, { kind: 'not', of: { kind: 'variable', chip: 'c', symbol: 'g', op: 'eq', value: 1 } }, f] }, 't'));
    expect([...needs.nets]).toEqual(['N']);
    expect(needs.variables).toEqual([{ chip: 'c', symbol: 'g', size: 4 }]);
  });
});
