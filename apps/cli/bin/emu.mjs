#!/usr/bin/env node
// Launcher of `emu run` / `emu sweep` (ZADANI.md §6.9). Builds the bundle first when it is missing or older than the sources.
import { existsSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dist = path.join(root, 'dist', 'emu.mjs');

function newest(dir) {
  let t = 0;
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    t = Math.max(t, e.isDirectory() ? newest(p) : statSync(p).mtimeMs);
  }
  return t;
}

const sources = Math.max(newest(path.join(root, 'src')), newest(path.join(root, '..', '..', 'packages', 'core', 'src')), newest(path.join(root, '..', '..', 'scripts', 'lib')));
if (!existsSync(dist) || statSync(dist).mtimeMs < sources) {
  const { buildCli } = await import(pathToFileURL(path.join(root, 'scripts', 'build.mjs')).href);
  await buildCli();
}
await import(pathToFileURL(dist).href);
