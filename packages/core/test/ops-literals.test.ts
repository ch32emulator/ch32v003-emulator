// The hot switch uses literal case labels (jump table in V8). Verify that every
// label matches the operation table in ops.ts. The variants of the hot loop have the operations of the extensions of their core only (M21).
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { OP_EXTENSION, Op } from '../src/cpu/ops';

const dir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../src/cpu');
/** [file, extensions of the core]; the template has everything. */
const sources: ReadonlyArray<readonly [string, readonly string[]]> = [
  ['dispatch.template.txt', ['zmmul']],
  ['cpuDispatchFast.ts', []],
  ['cpuDispatchCal.ts', []],
  ['cpuDispatchFastV2C.ts', ['zmmul']],
  ['cpuDispatchCalV2C.ts', ['zmmul']],
];

describe('hot loop case labels', () => {
  it.each(sources.map(([f, e]) => [f, e] as const))('every `case N: // NAME` matches Op.NAME (%s)', (file, extensions) => {
    const src = readFileSync(path.join(dir, file), 'utf8');
    const re = /case (\d+):\s*\{?\s*\/\/\s*([A-Z0-9_]+)/g;
    const seen = new Map<string, number>();
    let m: RegExpExecArray | null;
    while ((m = re.exec(src))) {
      const [, n, name] = m;
      expect(Op[name as keyof typeof Op], `Op.${name}`).toBe(Number(n));
      seen.set(name!, Number(n));
    }
    // all operations of the core except UNDECODED are handled, and no operation of an extension the core does not have
    for (const name of Object.keys(Op)) {
      if (name === 'UNDECODED') continue;
      const ext = OP_EXTENSION[name];
      const has = ext === undefined || extensions.includes(ext);
      expect(seen.has(name), `${has ? 'case for' : 'no case for'} ${name}`).toBe(has);
    }
  });
});
