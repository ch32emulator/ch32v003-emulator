// M18: the context help (ZADANI.md §12.2): every panel has a **?** and every **?** leads to a page that exists in the documentation; the window of the
// documentation serves the files of the site and nothing else.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { docsFileFor, isDocsUrl, sanitizeDocsPage } from '../src/main/docsPath';
import { BUSY_HELP, EDITOR_GUIDE, HELP_PAGES } from '../src/renderer/src/lib/help';
import { repoRoot } from './lessonHarness';

const docs = path.join(repoRoot, 'apps/docs');
const components = path.join(repoRoot, 'apps/desktop/src/renderer/src');

function files(dir: string, ext: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(path.join(dir, e.name), ext) : e.name.endsWith(ext) ? [path.join(dir, e.name)] : []));
}

/** The anchors VitePress gives the headings of a page: an explicit `{#id}`, or the slug of the heading. */
function anchorsOf(md: string): Set<string> {
  const out = new Set<string>();
  for (const m of md.matchAll(/^#{1,6}\s+(.*)$/gm)) {
    const explicit = /\{#([A-Za-z0-9_-]+)\}\s*$/.exec(m[1]!);
    if (explicit) out.add(explicit[1]!);
    else out.add(m[1]!.toLowerCase().replace(/[^a-z0-9\s-]/g, '').trim().replace(/\s+/g, '-'));
  }
  return out;
}

describe('the ? of a panel leads to an existing page of the documentation', () => {
  const panelIds = files(components, '.vue').flatMap((f) => [...readFileSync(f, 'utf8').matchAll(/<PanelToggle id="([a-z]+)"/g)].map((m) => m[1]!));

  it('every panel that folds has a help page', () => {
    expect(panelIds.length).toBeGreaterThanOrEqual(10);
    for (const id of panelIds) expect(HELP_PAGES[id], `panel ${id}`).toBeDefined();
    // and the table names no panel that is not there
    for (const id of Object.keys(HELP_PAGES)) expect(panelIds, `help for ${id}`).toContain(id);
  });

  for (const [id, page] of Object.entries({ ...HELP_PAGES, 'the editor': EDITOR_GUIDE, 'a board that is too busy': BUSY_HELP })) {
    it(`${id} → ${page}`, () => {
      expect(sanitizeDocsPage(page)).toBe(page);
      const [p, fragment] = page.split('#') as [string, string | undefined];
      const md = path.join(docs, `${p.replace(/^\//, '')}.md`);
      expect(existsSync(md), `${md} exists`).toBe(true);
      if (fragment !== undefined) expect(anchorsOf(readFileSync(md, 'utf8')), `${page}: the page has that section`).toContain(fragment);
    });
  }
});

describe('the files of the documentation window', () => {
  const root = path.resolve('/site/docs');
  const present = new Set(['index.html', 'getting-started.html', 'guides/vscode.html', 'lessons/index.html', 'assets/app.js'].map((f) => path.resolve(root, f)));
  const exists = (f: string): boolean => present.has(f);

  it('clean URLs: a page is its .html, a directory its index.html, a file as it is, the root is index.html', () => {
    expect(docsFileFor(root, '/', exists)).toBe(path.resolve(root, 'index.html'));
    expect(docsFileFor(root, '/getting-started', exists)).toBe(path.resolve(root, 'getting-started.html'));
    expect(docsFileFor(root, '/getting-started.html', exists)).toBe(path.resolve(root, 'getting-started.html'));
    expect(docsFileFor(root, '/guides/vscode', exists)).toBe(path.resolve(root, 'guides/vscode.html'));
    expect(docsFileFor(root, '/lessons/', exists)).toBe(path.resolve(root, 'lessons/index.html'));
    expect(docsFileFor(root, '/assets/app.js', exists)).toBe(path.resolve(root, 'assets/app.js'));
    expect(docsFileFor(root, '/nothing', exists)).toBeNull();
  });

  it('nothing outside the site is served, however the path is written', () => {
    const outside = (f: string): boolean => f.startsWith(path.resolve('/site')) && !f.startsWith(root + path.sep);
    for (const p of ['/../secret', '/%2e%2e/secret', '/assets/../../secret', '/..%2fsecret', '//etc/passwd', '/a\\..\\b', '/x%00', '/%E0%A4%A']) {
      const f = docsFileFor(root, p, () => true);
      expect(f === null || (f.startsWith(root + path.sep) && !outside(f)), p).toBe(true);
    }
    expect(docsFileFor(root, '/%2e%2e/secret', () => true)).toBeNull();
    expect(docsFileFor(root, '/a\\b', () => true)).toBeNull();
  });

  it('only the site is a page of the window; everything else belongs to the system browser', () => {
    const origin = 'ch32docs://app';
    expect(isDocsUrl('ch32docs://app/guides/vscode', origin)).toBe(true);
    expect(isDocsUrl('https://example.com/', origin)).toBe(false);
    expect(isDocsUrl('ch32docs://evil/x', origin)).toBe(false);
    expect(isDocsUrl('not a url', origin)).toBe(false);
  });

  it('a page asked for by the window is a path of the site, never a URL', () => {
    expect(sanitizeDocsPage('/reference/panels#console')).toBe('/reference/panels#console');
    expect(sanitizeDocsPage('/')).toBe('/');
    for (const bad of ['https://evil.example/', 'file:///etc/passwd', '/../x', 'javascript:1', 42, null, '/a b', '//evil.example']) expect(sanitizeDocsPage(bad)).toBe('/');
  });
});
