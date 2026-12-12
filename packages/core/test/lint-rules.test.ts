// Verifies that the ESLint hard rules for packages/core really fail
// (ZADANI.md §3.2, faze/F1 M0 "Hotovo, když").
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { ESLint } from 'eslint';
import { beforeAll, describe, expect, it } from 'vitest';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const eslint = new ESLint({ cwd: repoRoot });

async function lintCore(code: string, rel = 'packages/core/src/__virtual__.ts') {
  const [res] = await eslint.lintText(code, { filePath: path.join(repoRoot, rel) });
  return res!.messages.filter((m) => m.severity === 2);
}

describe('core lint hard rules', () => {
  // the first lint loads ESLint and its plugins: several seconds (on Windows more than the 5 s of a test)
  beforeAll(async () => {
    await lintCore('export const a = 1;\n');
  }, 60_000);

  it('accepts clean core code', async () => {
    expect(await lintCore('export const a = 1;\nexport function f(x: number) { return x + a; }\n')).toEqual([]);
  });

  it.each([
    ["import fs from 'node:fs';\nexport const x = fs;\n", 'node:fs'],
    ["import fs from 'fs';\nexport const x = fs;\n", 'fs without prefix'],
    ["import { join } from 'path';\nexport const x = join;\n", 'path without prefix'],
    ["import 'node:worker_threads';\n", 'node:worker_threads'],
    ["import { app } from 'electron';\nexport const x = app;\n", 'electron'],
  ])('rejects import: %s', async (code) => {
    const msgs = await lintCore(code);
    expect(msgs.some((m) => m.ruleId === 'no-restricted-imports')).toBe(true);
  });

  it.each([
    'setImmediate',
    'setTimeout',
    'setInterval',
    'performance',
    'process',
    'window',
    'document',
  ])('rejects global %s', async (name) => {
    const msgs = await lintCore(`export const x = typeof ${name};\nvoid ${name};\n`);
    expect(msgs.some((m) => m.ruleId === 'no-restricted-globals')).toBe(true);
  });

  it('rejects the call setImmediate(...)', async () => {
    const msgs = await lintCore('export function f() { setImmediate(() => {}); }\n');
    expect(msgs.some((m) => m.ruleId === 'no-restricted-globals')).toBe(true);
  });

  it('rejects Date.now() and Math.random()', async () => {
    const msgs = await lintCore('export const a = Date.now() + Math.random();\n');
    expect(msgs.filter((m) => m.ruleId === 'no-restricted-properties')).toHaveLength(2);
  });

  it('rejects mutable module-level state, allows const and function-local let', async () => {
    expect((await lintCore('let counter = 0;\nexport function f() { return counter++; }\n')).length).toBeGreaterThan(0);
    expect(await lintCore('export function f() { let c = 0; c++; return c; }\n')).toEqual([]);
  });

  it('does not apply core rules to the gdb package', async () => {
    const msgs = await lintCore("import net from 'node:net';\nexport const s = net;\n", 'packages/gdb/src/__virtual__.ts');
    expect(msgs).toEqual([]);
  });
});
