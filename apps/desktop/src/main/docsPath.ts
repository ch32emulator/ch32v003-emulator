// Where a URL of the documentation window lives on disk (M18, ZADANI.md §12.2). Pure (no Electron), so that it is tested: the files are served from one
// directory and nothing outside it, whatever the URL says.
import path from 'node:path';

/**
 * The file of a request path (`/guides/vscode`, `/assets/app.js`, `/`): `cleanUrls` of the site mean `/x/y` is `x/y.html`; a directory is its
 * `index.html`. Returns null when the path leaves the root (`..`, encoded or not, a backslash on Windows, a NUL byte).
 */
export function docsFileFor(root: string, urlPath: string, exists: (file: string) => boolean): string | null {
  let rel: string;
  try {
    rel = decodeURIComponent(urlPath);
  } catch {
    return null;
  }
  if (rel.includes('\0') || rel.includes('\\')) return null;
  const base = path.resolve(root);
  const candidates = rel === '/' || rel === '' ? ['index.html'] : [rel.replace(/^\/+/, ''), `${rel.replace(/^\/+|\/+$/g, '')}.html`, path.posix.join(rel.replace(/^\/+/, ''), 'index.html')];
  for (const c of candidates) {
    const file = path.resolve(base, c);
    if (file !== base && !file.startsWith(base + path.sep)) return null;
    if (exists(file)) return file;
  }
  return null;
}

/** Is `url` a page of the documentation (the scheme of its window)? Everything else the window is asked to open goes to the system browser. */
export function isDocsUrl(url: string, origin: string): boolean {
  try {
    // `origin` of a URL with a scheme of our own is the opaque "null": compare the parts
    const a = new URL(url);
    const b = new URL(origin);
    return a.protocol === b.protocol && a.host === b.host;
  } catch {
    return false;
  }
}

/** A page requested by the renderer (`/reference/panels#console`): a path of the site, never a URL (nothing but the site is ever opened by a click on `?`). */
export function sanitizeDocsPage(page: unknown): string {
  if (typeof page !== 'string') return '/';
  const m = /^(\/[A-Za-z0-9._\-/]*)(#[A-Za-z0-9_-]+)?$/.exec(page);
  return m && !m[1]!.includes('..') && !m[1]!.startsWith('//') ? page : '/';
}
