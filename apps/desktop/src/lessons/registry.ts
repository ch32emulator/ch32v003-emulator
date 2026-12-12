// The lessons and the examples of the application (M17): the data files are collected at build time (Vite), validated here when they are used.
// `apps/desktop/lessons/<id>/lesson.json` are the lessons (docs/LESSONS.md); `docs/boards/*.json` are the example boards of the gallery.
import { parseBoardJson } from '@ch32v003/core';
import type { BoardSpec } from '@ch32v003/core';
import { parseLesson } from './format';
import type { Lesson } from './format';

/** The order lessons are taught in (the ids of `lessons/<id>/`); a lesson that is not listed goes after them, by id. */
export const LESSON_ORDER: readonly string[] = ['01-blink-and-printf', '02-breakpoints-and-registers', '03-button-exti-analyzer', '04-two-chips', '05-going-back-in-time', '06-mixed-board'];

const lessonFiles = import.meta.glob('../../lessons/*/lesson.json', { eager: true, import: 'default' }) as Record<string, unknown>;
const boardFiles = import.meta.glob('../../../../docs/boards/*.json', { eager: true, query: '?raw', import: 'default' }) as Record<string, string>;

/** All lessons, validated (a lesson that does not validate is an error of the build: the test of the lessons fails). */
export function allLessons(): Lesson[] {
  const list = Object.values(lessonFiles).map((d) => parseLesson(d));
  const rank = (id: string): number => {
    const i = LESSON_ORDER.indexOf(id);
    return i < 0 ? LESSON_ORDER.length : i;
  };
  return list.sort((a, b) => rank(a.id) - rank(b.id) || a.id.localeCompare(b.id));
}

/** One board of the gallery of examples. */
export interface Example {
  readonly id: string;
  readonly title: string;
  readonly boardText: string;
  readonly board: BoardSpec;
}

/** Boards of `docs/boards` for the gallery: not the ones made for the CI series (`ci-*`). */
export function allExamples(): Example[] {
  const out: Example[] = [];
  for (const [file, text] of Object.entries(boardFiles)) {
    const id = file.split('/').pop()!.replace(/\.json$/, '');
    if (id.startsWith('ci-')) continue;
    const board = parseBoardJson(text);
    out.push({ id, title: board.name ?? id, boardText: text, board });
  }
  return out.sort((a, b) => a.id.localeCompare(b.id));
}
