// The hot switch uses literal case labels (jump table in V8). Verify that every
// label matches the operation table in ops.ts.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { Op } from '../src/cpu/ops';

const dir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../src/cpu');
const sources = ['dispatch.template.txt', 'cpuDispatchFast.ts', 'cpuDispatchCal.ts'].map((f) => readFileSync(path.join(dir, f), 'utf8'));

describe('hot loop case labels', () => {
  it.each([0, 1, 2])('every `case N: // NAME` matches Op.NAME (source %i)', (i) => {
    const src = sources[i]!;
    const re = /case (\d+):\s*\{?\s*\/\/\s*([A-Z0-9_]+)/g;
    const seen = new Map<string, number>();
    let m: RegExpExecArray | null;
    while ((m = re.exec(src))) {
      const [, n, name] = m;
      expect(Op[name as keyof typeof Op], `Op.${name}`).toBe(Number(n));
      seen.set(name!, Number(n));
    }
    // all operations except UNDECODED are handled
    for (const name of Object.keys(Op)) {
      if (name === 'UNDECODED') continue;
      expect(seen.has(name), `case for ${name}`).toBe(true);
    }
  });
});
