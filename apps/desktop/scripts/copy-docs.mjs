// Copies the built documentation site (apps/docs/.vitepress/dist) next to the built application (out/docs), so that Help → Documentation works offline
// (ZADANI.md §12.2). Runs after `electron-vite build`; cross-platform (Node only).
import { cpSync, existsSync, rmSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const from = path.resolve(here, '../../docs/.vitepress/dist');
const to = path.resolve(here, '../out/docs');
if (!existsSync(path.join(from, 'index.html'))) {
  console.warn('copy-docs: apps/docs is not built (pnpm --filter @ch32v003/docs build); the application will have no offline documentation');
} else {
  rmSync(to, { recursive: true, force: true });
  cpSync(from, to, { recursive: true });
  console.log(`copy-docs: ${from} → ${to}`);
}
