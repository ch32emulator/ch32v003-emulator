// The pages of the lessons (a lesson with the board editor runs on the page Emulator): one per `apps/desktop/lessons/<id>/lesson.json`, the same files the application reads (ZADANI.md §12.2: one source of data).
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';

export default {
  paths() {
    // `vitepress build` runs in `apps/docs`
    const dir = path.resolve(process.cwd(), '../desktop/lessons');
    return readdirSync(dir, { withFileTypes: true })
      .filter((e) => e.isDirectory())
      .map((e) => {
        const lesson = JSON.parse(readFileSync(path.join(dir, e.name, 'lesson.json'), 'utf8')) as { id: string; title: string; summary: string; editor?: boolean };
        return { editor: lesson.editor === true, params: { id: lesson.id, title: lesson.title, summary: lesson.summary } };
      })
      .filter((l) => !l.editor)
      .map(({ params }) => ({ params }))
      .sort((a, b) => a.params.id.localeCompare(b.params.id));
  },
};
