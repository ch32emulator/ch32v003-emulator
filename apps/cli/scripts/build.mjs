// Bundles the CLI (and `core`, which is TypeScript) into dist/emu.mjs and dist/worker.mjs (Node ESM, no dependencies at run time).
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export async function buildCli(outdir = path.join(root, 'dist')) {
  mkdirSync(outdir, { recursive: true });
  await build({
    entryPoints: { emu: path.join(root, 'src/main.ts'), worker: path.join(root, 'src/worker.ts') },
    outdir,
    outExtension: { '.js': '.mjs' },
    bundle: true,
    platform: 'node',
    target: 'node22',
    format: 'esm',
    sourcemap: true,
    logLevel: 'warning',
  });
  return outdir;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await buildCli();
  console.log('built apps/cli/dist');
}
