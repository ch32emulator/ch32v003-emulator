// The pages of the lessons (without those only the application can show): one per `apps/desktop/lessons/<id>/lesson.json`, the same files the application reads (ZADANI.md §12.2: one source of data).
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';

export default {
  paths() {
    // `vitepress build` runs in `apps/docs`
    const dir = path.resolve(process.cwd(), '../desktop/lessons');
    return readdirSync(dir, { withFileTypes: true })
      .filter((e) => e.isDirectory())
      .map((e) => {
        const lesson = JSON.parse(readFileSync(path.join(dir, e.name, 'lesson.json'), 'utf8')) as { id: string; title: string; summary: string; application?: boolean };
        return { application: lesson.application === true, params: { id: lesson.id, title: lesson.title, summary: lesson.summary } };
      })
      .filter((l) => !l.application) // the board editor is only in the application
      .map(({ params }) => ({ params }))
      .sort((a, b) => a.params.id.localeCompare(b.params.id));
  },
};
