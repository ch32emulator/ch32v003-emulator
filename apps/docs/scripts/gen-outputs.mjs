// Runs `outputs.ts` (bundled with esbuild, like apps/cli does for `core`, which is TypeScript) and writes `.vitepress/theme/generated/outputs.json`.
// Cross-platform (Node only); the file is not versioned and is rebuilt by `pnpm dev` / `pnpm build`.
import { mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { build } from 'esbuild';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '../../..');
const bundle = path.join(tmpdir(), `ch32v003-docs-outputs-${process.pid}.mjs`);
await build({ entryPoints: [path.join(here, 'outputs.ts')], bundle: true, platform: 'node', format: 'esm', target: 'node22', outfile: bundle, logLevel: 'error', external: [] });
const out = execFileSync(process.execPath, [bundle, repo], { encoding: 'utf8', maxBuffer: 1 << 24 });
const dest = path.join(here, '../.vitepress/theme/generated/outputs.json');
mkdirSync(path.dirname(dest), { recursive: true });
writeFileSync(dest, JSON.stringify(JSON.parse(out), null, 2) + '\n');
console.log(`outputs.json: ${Object.keys(JSON.parse(out)).length} values`);
