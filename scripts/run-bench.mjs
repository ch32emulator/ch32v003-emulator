// Bundles a TypeScript benchmark with esbuild (so imported constants are inlined
// like in the production bundle, unlike under the Vitest module runner) and runs it.
//   node scripts/run-bench.mjs packages/core/bench/dispatch.bench.ts
import { build } from 'esbuild';
import { spawnSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import path from 'node:path';

const entry = process.argv[2];
if (!entry) {
  console.error('usage: node scripts/run-bench.mjs <entry.ts> [args…]');
  process.exit(2);
}
const outDir = path.resolve('node_modules/.bench');
mkdirSync(outDir, { recursive: true });
const outfile = path.join(outDir, path.basename(entry).replace(/\.ts$/, '.mjs'));
await build({
  entryPoints: [entry],
  outfile,
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  logLevel: 'warning',
});
const r = spawnSync(process.execPath, ['--expose-gc', outfile, ...process.argv.slice(3)], { stdio: 'inherit' });
process.exit(r.status ?? 1);
