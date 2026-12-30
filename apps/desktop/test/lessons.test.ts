// M17: every lesson is a test (ZADANI.md §12.1, §13): it is walked through its reference solution over the protocol of the window, and after
// every step the condition of the step holds (and did not hold before it). A lesson that no longer works because the emulator changed fails here.
import { beforeEach, describe, expect, it } from 'vitest';
import { checkDrawing } from '@ch32v003/core';
import { openBoard } from '../src/editor/layout';
import { allLessons } from '../src/lessons/registry';
import { createHarness } from './lessonHarness';
import type { Harness } from './lessonHarness';

const lessons = allLessons();

describe('the lessons of the application', () => {
  it('there are seven lessons in the order they are taught', () => {
    expect(lessons.map((l) => l.id)).toEqual(['01-blink-and-printf', '02-breakpoints-and-registers', '03-button-exti-analyzer', '04-two-chips', '05-going-back-in-time', '06-mixed-board', '07-draw-a-board']);
  });

  for (const lesson of lessons) {
    describe(lesson.title, () => {
      let h: Harness;
      beforeEach(async () => {
        h = createHarness();
        await h.guide.openLesson(lesson.id);
        h.emu.setSpeed('max');
      });

      it('opens its board with the firmware of every chip', () => {
        expect(h.guide.message).toBeNull();
        expect(h.chips.chipIds.sort()).toEqual(lesson.board.chips.map((c) => c.id).sort());
        for (const c of lesson.board.chips) expect(h.chips.views.find((v) => v.chipId === c.id)?.info?.firmware).toBe(c.firmware);
        expect(h.guide.stepIndex).toBe(0);
        expect(h.guide.step?.id).toBe(lesson.steps[0]!.id);
      });

      it('every step: not done before it, done after its reference solution, then the guide goes on by itself', async () => {
        for (const [i, step] of lesson.steps.entries()) {
          expect(h.guide.stepIndex, `the guide stands at step ${i + 1}`).toBe(i);
          expect(h.guide.stepDone, `step ${i + 1} (${step.id}) must not be done before the user does something`).toBe(false);
          h.guide.doIt();
          const ok = await h.waiter(() => h.guide.stepDone || h.guide.stepIndex > i || h.guide.finished);
          expect(ok, `step ${i + 1} (${step.id}) is done after its solution`).toBe(true);
          if (step.advance === 'manual') {
            // a step the board completes by itself waits for Next: it is shown done, and stays
            expect(h.guide.stepDone, `step ${i + 1} (${step.id}) shows it is done`).toBe(true);
            expect(h.guide.stepIndex, `the guide waits for Next at step ${i + 1}`).toBe(i);
            await h.run(200);
            expect(h.guide.stepIndex, `the guide still waits at step ${i + 1}`).toBe(i);
            h.guide.next();
          }
          // autoAdvanceMs = 0: the guide has gone on as soon as the condition held (or the user pressed Next)
          if (i + 1 < lesson.steps.length) expect(h.guide.stepIndex, `the guide went on after step ${i + 1}`).toBe(i + 1);
          else expect(h.guide.finished).toBe(true);
        }
        expect(h.settings.lessonProgress[lesson.id]).toEqual({ step: lesson.steps.length - 1, done: true });
      }, 180_000);
    });
  }

  it('the boards that lesson 7 draws are drawn as the editor would draw them, without a problem; the lesson is offered where there is an editor', () => {
    const lesson = lessons.find((l) => l.editor)!;
    const boards = lesson.steps.flatMap((s) => s.solution.flatMap((a) => (a.do === 'applyBoard' ? [a.board] : [])));
    expect(boards).toHaveLength(2);
    for (const b of boards) {
      const r = openBoard(b);
      expect([r.added, r.removed, r.doc.nets]).toEqual([0, 0, b.nets]);
      expect(checkDrawing(b)).toEqual([]);
    }
    const h = createHarness();
    const offered = (): boolean => h.guide.shownLessons.some((l) => l.id === lesson.id);
    expect(offered()).toBe(false);
    h.guide.editorPlace = 'here';
    expect(offered()).toBe(true);
    // on another page of the site: it is opened there
    const went: unknown[] = [];
    h.guide.editorPlace = (...to) => void went.push(to);
    void h.guide.openLesson(lesson.id, 2);
    expect([went, h.guide.lessonId]).toEqual([[[lesson.id, 2]], null]);
    (globalThis as { window?: unknown }).window = { emuHost: {} };
    try {
      expect(createHarness().guide.shownLessons.map((l) => l.id)).toContain(lesson.id);
    } finally {
      delete (globalThis as { window?: unknown }).window;
    }
  });

  it('"continue" brings a fresh board to a later step with the solutions of the steps before it', async () => {
    const lesson = lessons.find((l) => l.id === '02-breakpoints-and-registers')!;
    const to = lesson.steps.length - 1;
    const h = createHarness();
    await h.guide.openLesson(lesson.id);
    h.emu.setSpeed('max');
    const problem = await h.guide.fastForward(to, h.waiter);
    expect(problem).toBeNull();
    expect(h.guide.stepIndex).toBe(to);
    expect(h.guide.stepDone).toBe(false);
  }, 180_000);
});
