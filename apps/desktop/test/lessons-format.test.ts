// M17: the format of the lessons, the Markdown of their texts, and the checks that keep them in step with the application: every anchor a lesson
// points at exists in a component (ZADANI.md §1.2 bod 4, §12.1), and everything a lesson names (chips, nets, pins, components, panels, source
// lines, symbols) exists on its board.
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { refsOf } from '../src/lessons/conditions';
import { anchorId, anchorName, LessonFormatError, parseCondition, parseLesson } from '../src/lessons/format';
import type { Lesson } from '../src/lessons/format';
import { renderMarkdown } from '../src/lessons/markdown';
import { allExamples, allLessons } from '../src/lessons/registry';
import { lineAddresses } from '../src/lessons/conditions';
import { repoRoot, createHarness } from './lessonHarness';

const lessons = allLessons();
/** The components of a lesson: those of its board and those the user draws in it (by the names the editor gives them). */
const componentsOf = (l: Lesson): string[] => [l.board, ...l.steps.flatMap((s) => s.solution.flatMap((a) => (a.do === 'applyBoard' ? [a.board] : [])))].flatMap((b) => b.components.map((c) => c.id));
const componentsDir = path.join(repoRoot, 'apps/desktop/src/renderer/src');

/** Files below `dir` with the extension. */
function files(dir: string, ext: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(path.join(dir, e.name), ext) : e.name.endsWith(ext) ? [path.join(dir, e.name)] : []));
}
const vueText = files(componentsDir, '.vue').map((f) => readFileSync(f, 'utf8'));
/** Names of the anchors in the components: `data-tour="name"`. */
const anchors = new Set(vueText.flatMap((t) => [...t.matchAll(/data-tour="([a-z][a-z0-9-]*)"/g)].map((m) => m[1]!)));
/** Ids of the panels that fold (`<PanelToggle id="…">`). */
const panels = new Set(vueText.flatMap((t) => [...t.matchAll(/<PanelToggle id="([a-z]+)"/g)].map((m) => m[1]!)));

const base = (): Record<string, unknown> =>
  JSON.parse(readFileSync(path.join(repoRoot, 'apps/desktop/lessons/01-blink-and-printf/lesson.json'), 'utf8')) as Record<string, unknown>;

describe('the anchors of the lessons', () => {
  it('the application has the anchors the guide documents (docs/LESSONS.md)', () => {
    for (const a of ['run', 'pause', 'step', 'step-over', 'step-out', 'step-back', 'continue', 'reverse-continue', 'timeline', 'source-gutter', 'registers', 'pins', 'console', 'analyzer', 'profile', 'seed', 'chip-tab', 'component', 'speed', 'help-lessons']) {
      expect(anchors.has(a), `data-tour="${a}" is in a component`).toBe(true);
    }
  });

  for (const lesson of lessons) {
    it(`${lesson.id}: every anchor of every step exists in a component`, () => {
      for (const step of lesson.steps) {
        expect(anchors.has(anchorName(step.anchor)), `${lesson.id}/${step.id}: anchor "${step.anchor}"`).toBe(true);
      }
    });

    it(`${lesson.id}: an anchor that every component has names one of them`, () => {
      // without an id the first component of the board would be lit, whatever the step is about
      for (const step of lesson.steps) if (anchorName(step.anchor) === 'component') expect(anchorId(step.anchor), `${lesson.id}/${step.id}`).not.toBeNull();
    });

    it(`${lesson.id}: the id of an anchor names a chip, a component or a source line of this lesson`, () => {
      for (const step of lesson.steps) {
        const id = anchorId(step.anchor);
        if (id === null) continue;
        const name = anchorName(step.anchor);
        if (name === 'chip-tab') expect(lesson.board.chips.map((c) => c.id)).toContain(id);
        else if (name === 'component') expect(componentsOf(lesson)).toContain(id);
        else if (name === 'source-gutter') expect(Number.isInteger(Number(id)) && Number(id) >= 1).toBe(true);
        else throw new Error(`${lesson.id}/${step.id}: the anchor "${name}" has no ids`);
      }
    });
  }
});

describe('the pace of the steps', () => {
  for (const lesson of lessons) {
    it(`${lesson.id}: a step in which the user does nothing (its solution only opens a panel) waits for Next, so that it is not over before it is read`, () => {
      for (const step of lesson.steps) {
        const passive = step.solution.every((a) => a.do === 'openPanel');
        if (passive) expect(step.advance, `${lesson.id}/${step.id}`).toBe('manual');
      }
    });
  }
});

describe('what a lesson names exists on its board', () => {
  for (const lesson of lessons) {
    it(`${lesson.id}: chips, nets, pins, components and panels of the conditions and actions`, () => {
      const chipIds = new Set(lesson.board.chips.map((c) => c.id));
      const netIds = new Set(lesson.board.nets.map((n) => n.id));
      const compIds = new Set(componentsOf(lesson));
      for (const step of lesson.steps) {
        const where = `${lesson.id}/${step.id}`;
        const r = refsOf(step.done);
        for (const c of r.chips) expect(chipIds.has(c), `${where}: chip ${c}`).toBe(true);
        for (const n of r.nets) expect(netIds.has(n), `${where}: net ${n}`).toBe(true);
        for (const p of r.pins) expect(chipIds.has(p.split('.')[0]!), `${where}: pin ${p}`).toBe(true);
        for (const c of r.components) expect(compIds.has(c), `${where}: component ${c}`).toBe(true);
        for (const p of r.panels) expect(panels.has(p), `${where}: panel ${p}`).toBe(true);
        for (const a of step.solution) {
          if (a.do === 'breakAtLine' || a.do === 'breakAtSymbol' || a.do === 'selectChip') expect(chipIds.has(a.chip), `${where}: chip ${a.chip}`).toBe(true);
          if (a.do === 'showNets') for (const n of a.nets) expect(netIds.has(n), `${where}: net ${n}`).toBe(true);
          if (a.do === 'openPanel') expect(panels.has(a.panel), `${where}: panel ${a.panel}`).toBe(true);
          if (a.do === 'send') {
            const c = a.command as { chipId?: string; componentId?: string };
            if (c.chipId !== undefined) expect(chipIds.has(c.chipId), `${where}: chip ${c.chipId}`).toBe(true);
            if (c.componentId !== undefined) expect(compIds.has(c.componentId), `${where}: component ${c.componentId}`).toBe(true);
          }
        }
      }
    });

    it(`${lesson.id}: the source lines and symbols of the conditions exist in the firmware`, async () => {
      const h = createHarness();
      await h.guide.openLesson(lesson.id);
      expect(h.guide.message).toBeNull();
      const lines: Array<{ chip: string; line: { file: string; line: number } }> = [];
      const symbols: Array<{ chip: string; symbol: string }> = [];
      for (const step of lesson.steps) {
        const r = refsOf(step.done);
        lines.push(...r.lines);
        symbols.push(...r.symbols);
        for (const a of step.solution) {
          if (a.do === 'breakAtLine') lines.push({ chip: a.chip, line: a.line });
          if (a.do === 'breakAtSymbol') symbols.push({ chip: a.chip, symbol: a.symbol });
        }
        // the highlighted line of a source anchor is one the firmware has code for
        const id = anchorId(step.anchor);
        if (anchorName(step.anchor) === 'source-gutter') {
          const chip = step.solution.find((a) => a.do === 'breakAtLine');
          if (chip && chip.do === 'breakAtLine') expect(String(chip.line.line), `${lesson.id}/${step.id}: the anchor line is the line of the breakpoint`).toBe(id);
        }
      }
      for (const l of lines) {
        const v = h.chips.views.find((c) => c.chipId === l.chip)!;
        expect(lineAddresses(v.lines, l.line).length, `${lesson.id}: ${l.line.file}:${l.line.line} has code in ${l.chip}`).toBeGreaterThan(0);
      }
      for (const s of symbols) {
        const v = h.chips.views.find((c) => c.chipId === s.chip)!;
        expect(v.info?.symbols.some((x) => x.name === s.symbol), `${lesson.id}: symbol ${s.symbol} in ${s.chip}`).toBe(true);
      }
      // the source files of the lesson are shown by the source view: the overlay answers for the path the line table names
      for (const l of lines) {
        const v = h.chips.views.find((c) => c.chipId === l.chip)!;
        const file = v.lines!.sourceFiles().find((f) => f.endsWith('/' + l.line.file));
        expect(file, `${lesson.id}: a source file ${l.line.file} in the line table`).toBeDefined();
        const reply = h.host.sources.read(file!);
        expect((reply as { text: string | null }).text, `${lesson.id}: the text of ${l.line.file}`).not.toBeNull();
      }
    });
  }
});

describe('validation of the lesson format', () => {
  const good = base();
  const step0 = (): Record<string, unknown> => ((good['steps'] as unknown[])[0] as Record<string, unknown>);

  it('a lesson is data: all lessons parse, with a board, steps and unique step ids', () => {
    expect(lessons.length).toBeGreaterThanOrEqual(5);
    for (const l of lessons as Lesson[]) {
      expect(new Set(l.steps.map((s) => s.id)).size).toBe(l.steps.length);
      expect(l.board.chips.length).toBeGreaterThan(0);
      expect(JSON.parse(l.boardText)).toBeTypeOf('object');
    }
  });

  const bad = (mutate: (l: Record<string, unknown>) => void, message: RegExp): void => {
    const l = structuredClone(good);
    mutate(l);
    expect(() => parseLesson(l)).toThrow(LessonFormatError);
    expect(() => parseLesson(l)).toThrow(message);
  };

  it('rejects what is not a lesson, with a message that names the place', () => {
    expect(() => parseLesson(42)).toThrow(/root must be an object/);
    bad((l) => (l['formatVersion'] = 2), /unsupported formatVersion 2/);
    bad((l) => (l['id'] = 'Not Valid'), /"id" must be/);
    bad((l) => (l['mystery'] = 1), /unknown field "mystery"/);
    bad((l) => (l['steps'] = []), /"steps" must be a non-empty list/);
    bad((l) => (l['speed'] = 'ludicrous'), /"speed" must be one of/);
    bad((l) => (l['sources'] = [3]), /"sources" must be a list of file names/);
    bad((l) => ((l['board'] as Record<string, unknown>)['chips'] = []), /the board is wrong: board.json: "chips" must be a non-empty array/);
    bad((l) => (((l['steps'] as Array<Record<string, unknown>>)[1]!)['id'] = 'run'), /duplicate step id "run"/);
    bad((l) => (((l['steps'] as Array<Record<string, unknown>>)[0]!)['anchor'] = 'Not An Anchor'), /anchor/);
    bad((l) => (((l['steps'] as Array<Record<string, unknown>>)[0]!)['solution'] = []), /"solution" must be a non-empty list/);
    bad((l) => delete ((l['steps'] as Array<Record<string, unknown>>)[0]!)['text'], /"text" must be a non-empty string/);
    bad((l) => (((l['steps'] as Array<Record<string, unknown>>)[0]!)['advance'] = 'sometimes'), /"advance" must be one of auto, manual/);
    expect(step0()['anchor']).toBe('run');
  });

  it('a condition of an unknown kind, an unknown field or a wrong value is an error', () => {
    expect(() => parseCondition({ kind: 'telepathy' }, 'x')).toThrow(/unknown condition kind "telepathy"/);
    expect(() => parseCondition({ kind: 'boardRunning', running: 'yes' }, 'x')).toThrow(/true or false/);
    expect(() => parseCondition({ kind: 'boardRunning', running: true, extra: 1 }, 'x')).toThrow(/unknown field "extra"/);
    expect(() => parseCondition({ kind: 'console', chip: 'c', text: '' }, 'x')).toThrow(/non-empty string/);
    expect(() => parseCondition({ kind: 'netEdges', net: 'N', op: 'about', value: 1 }, 'x')).toThrow(/"op" must be one of/);
    expect(() => parseCondition({ kind: 'pinLevel', pin: 'PD6', level: 1 }, 'x')).toThrow(/look like chip0.PD6/);
    expect(() => parseCondition({ kind: 'pinLevel', pin: 'chip0.PD6', level: 2 }, 'x')).toThrow(/0 or 1/);
    expect(() => parseCondition({ kind: 'breakpoint', chip: 'c' }, 'x')).toThrow(/exactly one of/);
    expect(() => parseCondition({ kind: 'breakpoint', chip: 'c', line: { file: 'a.c', line: 0 }, symbol: 's' }, 'x')).toThrow();
    expect(() => parseCondition({ kind: 'variable', chip: 'c', symbol: 's', size: 3, op: 'eq', value: 1 }, 'x')).toThrow(/1, 2 or 4/);
    expect(() => parseCondition({ kind: 'all', of: [] }, 'x')).toThrow(/non-empty list/);
    expect(() => parseCondition({ kind: 'timeline' }, 'x')).toThrow(/give "inPast"/);
    // and the good ones, nested
    const c = parseCondition({ kind: 'all', of: [{ kind: 'not', of: { kind: 'boardRunning', running: true } }, { kind: 'any', of: [{ kind: 'chipSelected', chip: 'A' }, { kind: 'panelOpen', panel: 'console' }] }] }, 'x');
    expect(c.kind).toBe('all');
  });

  it('a solution may send only the commands a user triggers with a click', () => {
    bad((l) => (((l['steps'] as Array<Record<string, unknown>>)[0]!)['solution'] = [{ do: 'send', command: { type: 'loadBoard', path: '/etc/passwd' } }]), /not one a lesson may send/);
    bad((l) => (((l['steps'] as Array<Record<string, unknown>>)[0]!)['solution'] = [{ do: 'dance' }]), /unknown action "dance"/);
    bad((l) => (((l['steps'] as Array<Record<string, unknown>>)[0]!)['solution'] = [{ do: 'seek', fraction: 2 }]), /between 0 and 1/);
  });
});

describe('the examples of the gallery', () => {
  it('the boards of docs/boards (not the CI ones) are offered, each with the firmware images it names', () => {
    const list = allExamples();
    expect(list.length).toBeGreaterThanOrEqual(15);
    expect(list.some((e) => e.id.startsWith('ci-'))).toBe(false);
    expect(list.map((e) => e.id)).toContain('uart-ping');
    for (const e of list) {
      for (const c of e.board.chips) {
        if (c.firmware === undefined) continue;
        const name = c.firmware.split('/').pop()!;
        expect(() => readFileSync(path.join(repoRoot, 'firmware/prebuilt', name)), `${e.id}: ${name}`).not.toThrow();
      }
    }
  });
});

describe('the Markdown of the texts', () => {
  it('paragraphs, lists, bold, emphasis, code and links', () => {
    expect(renderMarkdown('One **two** and *three* with `code`.\n\nNext paragraph.')).toBe('<p>One <strong>two</strong> and <em>three</em> with <code>code</code>.</p>\n<p>Next paragraph.</p>');
    expect(renderMarkdown('- a\n- b\n\n1. c\n2. d')).toBe('<ul>\n<li>a</li>\n<li>b</li>\n</ul>\n<ol>\n<li>c</li>\n<li>d</li>\n</ol>');
    expect(renderMarkdown('see [the manual](https://example.com/x?a=1&b=2)')).toContain('<a href="https://example.com/x?a=1&amp;b=2" target="_blank" rel="noopener noreferrer">the manual</a>');
  });

  it('nothing of the source reaches the page as markup: HTML is escaped, scripts and javascript: links do not work, code is literal', () => {
    expect(renderMarkdown('<script>alert(1)</script> & "q"')).toBe('<p>&lt;script&gt;alert(1)&lt;/script&gt; &amp; &quot;q&quot;</p>');
    expect(renderMarkdown('[x](javascript:alert(1))')).not.toContain('<a');
    expect(renderMarkdown('`<b>**no**</b>`')).toBe('<p><code>&lt;b&gt;**no**&lt;/b&gt;</code></p>');
    expect(renderMarkdown('<img src=x onerror=alert(1)>')).not.toContain('<img');
  });

  it('every lesson text renders to non-empty HTML without a stray tag', () => {
    for (const l of lessons) {
      for (const s of l.steps) {
        const html = renderMarkdown(s.text);
        expect(html.length, `${l.id}/${s.id}`).toBeGreaterThan(10);
        expect(html).not.toMatch(/<(script|img|iframe)/i);
      }
    }
  });
});
