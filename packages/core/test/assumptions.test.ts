// M16 (faze/F7-kalibrace.md): every assumption has the result of its verification on the chip, or the reason why it cannot be verified,
// in docs/ASSUMPTIONS.md and in the registry of packages/core/src/assumptions.ts (U3, docs/ukoly/U3-dve-desky.md task 6).
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { ASSUMPTIONS } from '../src/assumptions';

const here = path.dirname(fileURLToPath(import.meta.url));
const doc = readFileSync(path.join(here, '../../../docs/ASSUMPTIONS.md'), 'utf8');
/** The sections `### A-NNN: …` of the document (the template excluded) with the text of their line "Výsledek ověření". */
const sections = [...doc.split(/^### /m).slice(1)].filter((s) => /^A-\d{3}:/.test(s)).map((s) => ({ id: s.slice(0, 5), result: /^- \*\*Výsledek ověření:\*\*(.*)$/m.exec(s)?.[1]?.trim() ?? null }));

describe('assumptions (ZADANI.md §11, M16)', () => {
  it('the document and the registry have the same assumptions', () => {
    expect(sections.map((s) => s.id).sort()).toEqual([...ASSUMPTIONS.keys()].sort());
  });

  it('every assumption has a result of its verification or a reason why it cannot be verified', () => {
    const missing = sections.filter((s) => s.result === null || s.result === '' || s.result === '—' || /^neověřeno \(do M16\)/.test(s.result)).map((s) => s.id);
    expect(missing).toEqual([]);
    for (const a of ASSUMPTIONS.values()) expect(a.result.length, a.id).toBeGreaterThan(10);
  });
});
