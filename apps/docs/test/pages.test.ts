// M18: the pages of the documentation agree with the data they show (ZADANI.md §12.2): every link of the sidebar and the navigation is a page, every lesson has a page, every
// live emulator and every generated value a page uses exists. (Dead links between pages are an error of the build itself: `ignoreDeadLinks` is off.)
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';

const docs = path.resolve(import.meta.dirname, '..');
const repo = path.resolve(docs, '../..');

function mdFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    if (e.name.startsWith('.') || e.name === 'node_modules' || e.name === 'test' || e.name === 'scripts' || e.name === 'public') return [];
    return e.isDirectory() ? mdFiles(path.join(dir, e.name)) : e.name.endsWith('.md') ? [path.join(dir, e.name)] : [];
  });
}
const pages = mdFiles(docs);
const text = (f: string): string => readFileSync(f, 'utf8');
const lessonIds = readdirSync(path.join(repo, 'apps/desktop/lessons'), { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name);

let outputs: Record<string, string | number>;
beforeAll(() => {
  // the generated values are made by the real emulator; make them again so that the test sees the current version
  execFileSync(process.execPath, [path.join(docs, 'scripts/gen-outputs.mjs')], { cwd: docs, stdio: 'ignore' });
  outputs = JSON.parse(readFileSync(path.join(docs, '.vitepress/theme/generated/outputs.json'), 'utf8')) as Record<string, string | number>;
}, 120_000);

describe('the pages of the site', () => {
  it('every link of the sidebar and of the navigation is a page', () => {
    const config = text(path.join(docs, '.vitepress/config.ts'));
    const links = [...config.matchAll(/link: '([^']+)'/g)].map((m) => m[1]!);
    expect(links.length).toBeGreaterThan(15);
    for (const l of links) {
      const rel = l.replace(/^\//, '').replace(/\/$/, '');
      const candidates = [`${rel}.md`, path.join(rel, 'index.md')].map((c) => path.join(docs, c));
      expect(candidates.some((c) => pages.includes(c)), `page for ${l}`).toBe(true);
    }
  });

  it('the pages the manual asks for are there: getting started, concepts, guides, reference, lessons', () => {
    const names = pages.map((p) => path.relative(docs, p).split(path.sep).join('/'));
    for (const n of [
      'getting-started.md', 'emulator.md',
      'concepts/board-and-nets.md', 'concepts/board-time-and-cuts.md', 'concepts/checkpoints-and-reverse-debugging.md', 'concepts/profiles-and-seeds.md', 'concepts/timing-models.md',
      'guides/draw-a-board.md', 'guides/vscode.md', 'guides/platformio.md', 'guides/emu-run-and-sweep.md', 'guides/measuring-a-chip.md',
      'reference/parts.md', 'reference/board-json.md', 'reference/cli.md', 'reference/monitor-commands.md', 'reference/lesson-format.md', 'reference/panels.md', 'reference/chip-vs-documentation.md',
      'lessons/index.md', 'lessons/[id].md',
    ]) expect(names, n).toContain(n);
  });

  it('every lesson of the application has a page, the one with the editor on the page Emulator (the paths of the dynamic route are the lessons)', async () => {
    const mod = (await import(pathToFileURL(path.join(docs, 'lessons/[id].paths.ts')).href)) as { default: { paths(): Array<{ params: { id: string; title: string } }> } };
    const paths = mod.default.paths();
    const withEditor = lessonIds.filter((id) => (JSON.parse(readFileSync(path.join(repo, 'apps/desktop/lessons', id, 'lesson.json'), 'utf8')) as { editor?: boolean }).editor === true);
    expect(withEditor).toEqual(['07-draw-a-board']);
    expect(paths.map((p) => p.params.id).sort()).toEqual(lessonIds.filter((id) => !withEditor.includes(id)).sort());
    for (const p of paths) expect(p.params.title.length).toBeGreaterThan(3);
  });

  it('a live emulator on a page opens a lesson that exists, and shows nets that its board has', () => {
    for (const f of pages) {
      for (const m of text(f).matchAll(/<LiveEmulator\b([^>]*)\/>/g)) {
        const attrs = m[1]!;
        const lesson = /\blesson="([^"]+)"/.exec(attrs)?.[1];
        if (lesson === undefined || lesson.startsWith('$params')) continue; // the lesson page takes its lesson from the route
        expect(lessonIds, `${path.relative(docs, f)}: lesson ${lesson}`).toContain(lesson);
        const nets = /:nets="\[([^\]]*)\]"/.exec(attrs)?.[1];
        if (nets) {
          const board = (JSON.parse(readFileSync(path.join(repo, 'apps/desktop/lessons', lesson, 'lesson.json'), 'utf8')) as { board: { nets: Array<{ id: string }> } }).board;
          for (const n of [...nets.matchAll(/'([^']+)'/g)].map((x) => x[1]!)) expect(board.nets.map((x) => x.id), `${path.relative(docs, f)}: net ${n}`).toContain(n);
        }
      }
    }
  });

  it('every generated value a page quotes exists, and the pages that quote it are about what it measured', () => {
    const used = new Set<string>();
    for (const f of pages) for (const m of text(f).matchAll(/<EmuOutput\s+name="([^"]+)"/g)) used.add(m[1]!);
    expect(used.size).toBeGreaterThan(3);
    for (const name of used) expect(outputs[name], `generated value ${name}`).toBeDefined();
    // what the emulator measured is what the text says
    expect(String(outputs['blinkConsole'])).toMatch(/^Hello from the CH32V003!\nLED on, blink 0\nLED off\nLED on, blink 1/);
    expect(Number(outputs['blinkPeriodMs'])).toBeGreaterThan(199);
    expect(Number(outputs['blinkPeriodMs'])).toBeLessThan(205);
    expect(Number(outputs['startBitUs'])).toBeGreaterThan(8.5);
    expect(Number(outputs['startBitUs'])).toBeLessThan(8.9);
    expect(Number(outputs['hitIntervalMs'])).toBeGreaterThan(9.9);
    expect(Number(outputs['recordingCheckpoints'])).toBeGreaterThan(5);
  });

  it('the site brings the sources of the ch32fun library, so the Source panel shows them (LIBRARY_SOURCES)', () => {
    execFileSync(process.execPath, [path.join(docs, 'scripts/gen-assets.mjs')], { cwd: docs, stdio: 'ignore' });
    const generated = text(path.join(docs, '.vitepress/theme/generated/lessonAssets.ts'));
    const assets = text(path.join(repo, 'apps/desktop/src/lessons/assets.ts'));
    const files = [...assets.matchAll(/file: '([^']+)'/g)].map((m) => m[1]!);
    expect(files.length).toBeGreaterThanOrEqual(2);
    for (const f of files) expect(generated, f).toContain(`'${f}'`);
  });

  it('a page with the live emulator gives it the whole width (the full window of the application does not fit the column of the text)', () => {
    for (const f of pages) {
      const t = text(f);
      if (!/<LiveEmulator\b/.test(t) || f.includes('[id]')) continue;
      expect(t, path.relative(docs, f)).toMatch(/^---\n(?:.*\n)*?pageClass: emu-page\n/);
    }
  });

  it('the page of the differences from the documentation lists every point of Q-029 to Q-038 of docs/QUESTIONS.md, numbered 1 to 94', () => {
    const questions = text(path.join(repo, 'docs/QUESTIONS.md'));
    let points = 0;
    for (let q = 29; q <= 38; q++) {
      const section = new RegExp(`^### Q-0${q}:[\\s\\S]*?(?=^### )`, 'm').exec(questions)?.[0];
      expect(section, `Q-0${q}`).toBeDefined();
      const numbered = section!.match(/^ {2}\d+\. /gm)?.length ?? 0;
      points += numbered === 0 ? 1 : numbered; // Q-029 is a single point
    }
    const page = text(path.join(docs, 'reference/chip-vs-documentation.md'));
    const rows = [...page.matchAll(/^\| (\d+) \|/gm)].map((m) => Number(m[1]));
    expect(points).toBe(94);
    expect(rows).toEqual(Array.from({ length: points }, (_, i) => i + 1));
  });

  it('the chips that were not measured are on one page; every other page that names them links to it (ZADANI.md §1.1, P32 a)', () => {
    const experimental = path.join(docs, 'concepts/experimental-chips.md');
    expect(pages).toContain(experimental);
    expect(text(path.join(docs, '.vitepress/config.ts'))).toContain("link: '/concepts/experimental-chips'");
    // the lesson of the mixed board is not in the list of lessons: this page links it
    expect(text(experimental)).toContain('(/lessons/06-mixed-board)');
    const naming = pages.filter((f) => f !== experimental && /CH32V00[24-7]|CH32V00x|\bV2C\b|ch32v00x/.test(text(f)));
    expect(naming.length).toBeGreaterThan(3);
    for (const f of naming) expect(text(f), path.relative(docs, f)).toMatch(/\(\/concepts\/experimental-chips\)|href="concepts\/experimental-chips"/);
    // no page but that one offers lesson 6
    for (const f of pages) if (f !== experimental) expect(text(f), path.relative(docs, f)).not.toContain('/lessons/06-mixed-board');
  });

  it('no page contains a literal path of this computer or an unfinished marker', () => {
    for (const f of pages) {
      const t = text(f);
      expect(t, path.relative(docs, f)).not.toMatch(/\/home\/|C:\\Users|TODO|FIXME/);
    }
  });
});
