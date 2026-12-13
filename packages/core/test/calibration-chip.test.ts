// M16: the calibrated model against the protocols measured on two CH32V003F4P6 (2026-12-12, calibration/2026-12-12/, four logs).
// After the extension J1–J5 (docs/ANALYZA-Q024.md, docs/TIMING.md "Rozšíření modelu") every case of the calibration stages 1–3 agrees with the
// chip within the spread the chip itself shows, except the residuals listed below: each is a constant offset of the whole case (the same for every
// N, so the cycles per instruction agree) that the structure does not explain yet; stage 4 measures them (docs/ukoly/U2A-etapa4-casovani.md).
// The offsets are asserted EXACTLY, so that any change of the model that moves one of them shows up here.
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain JavaScript module (script library)
import { parseProtocol } from '../../../scripts/lib/calibration.mjs';
import { firmwareBoard } from './helpers/firmwareUtil';

const here = path.dirname(fileURLToPath(import.meta.url));
const logDir = path.join(here, '../../../calibration/2026-12-12');
const MS = 1_000_000;

interface Case { id: string; config: string; n: number; min: number; med: number; max: number }

/** Console output of one calibration image in the emulator (calibrated model, the shipped table). */
function emulate(elf: string, done: string, msMax: number): string {
  const f = firmwareBoard([elf]);
  for (let ms = 20; ms <= msMax; ms += 20) {
    f.board.runUntilTime(ms * MS);
    const t = f.text();
    if (t.includes(done)) return t;
  }
  throw new Error(`${elf} did not finish within ${msMax} ms of board time`);
}

/** The stages of a measured log: one protocol per `CAL v1` header. */
function splitStages(text: string): string[] {
  const parts = text.split(/^(?=CAL v1 )/m).filter((p) => p.startsWith('CAL v1 '));
  return parts;
}

/** Residuals: emulator minus chip median, per case and configuration (all N unless `n` is given). docs/TIMING.md lists the reasons. */
const RESIDUALS: Array<{ id: RegExp; config: RegExp; n?: number[]; delta: number }> = [
  // code in SRAM: the chip is a cycle faster, depending on the last instructions before the return to flash
  { id: /^(LOAD\.FLASH\.|LOAD\.SYSTICK\.|STORE\.SYSTICK\.W32$|STORE\.SRAM\.)/, config: /\.RAM$/, delta: 1 },
  { id: /^ALU\.C16(\.COLD)?$/, config: /\.RAM$/, n: [8, 64], delta: 1 },
  // flash, LATENCY 1: a 32-bit instruction at 4k + 2 as the target of the call; c.lw from flash
  { id: /^ALU\.C32\.MISALIGNED$/, config: /ACTLR1\.FLASH$/, delta: -1 },
  { id: /^LOAD\.FLASH\.W32\.C16$/, config: /ACTLR1\.FLASH$/, n: [8, 64], delta: -1 },
  // stage 2
  { id: /^IRQ\.PHASE\.ALU$/, config: /./, delta: -2 },
  { id: /^IRQ\.RET\.DIRECT\.RAM\.HPE$/, config: /./, delta: 1 },
  // stage 3: from enabling the channel to the first transfer (the time per transfer agrees)
  { id: /^DMA\.M2M\./, config: /./, delta: -14 },
];

function residualOf(c: Case): number | null {
  for (const r of RESIDUALS) if (r.id.test(c.id) && r.config.test(c.config) && (r.n === undefined || r.n.includes(c.n))) return r.delta;
  return null;
}

describe('the calibrated model against the chip (calibration/2026-12-12)', () => {
  const emu = new Map<string, Case[]>();
  for (const [elf, done, ms] of [['calibration.elf', 'HWCHECK done', 1000], ['calibration2.elf', 'CAL done', 1000], ['calibration3.elf', 'CAL.END stage3', 200]] as const) {
    const p = parseProtocol(emulate(elf, done, ms));
    // stage 3 3.1.0 only ADDS cases to 3.0.0 (the code of the old ones is unchanged): the logs of 3.0.0 are compared with it
    const fw = p.header['fw'] === '3.1.0' ? '3.0.0' : (p.header['fw'] as string);
    emu.set(fw, p.cases as Case[]);
  }
  const logs = readdirSync(logDir).filter((f) => /^2026-12-12-[0-9a-f]{24}-.*\.log$/.test(f));

  it('has the four measured logs and the emulator protocols of the same firmware versions', () => {
    expect(logs.length).toBe(6); // two runs of stages 1–3 on two pieces, and two runs of stage 2 2.1.0 on the second piece
    expect([...emu.keys()].sort()).toEqual(['1.0.2', '2.1.0', '3.0.0']);
  });

  it('every case agrees with the chip within its spread, the listed residuals are exactly what they are', () => {
    const wrong: string[] = [];
    let compared = 0;
    const seenResidual = new Set<number>();
    for (const name of logs) {
      for (const stage of splitStages(readFileSync(path.join(logDir, name), 'utf8'))) {
        const m = parseProtocol(stage);
        const ours = emu.get(m.header['fw'] as string);
        if (!ours) continue; // a firmware version the emulator does not run any more (2.0.1)
        const byKey = new Map(ours.map((c) => [`${c.id}|${c.config}|${c.n}`, c.med]));
        for (const c of m.cases as Case[]) {
          const got = byKey.get(`${c.id}|${c.config}|${c.n}`);
          if (got === undefined) {
            wrong.push(`${name} ${c.id} ${c.config} n=${c.n}: not in the emulator protocol`);
            continue;
          }
          compared++;
          const r = residualOf(c);
          if (r !== null) {
            seenResidual.add(RESIDUALS.findIndex((x) => x.id.test(c.id) && x.config.test(c.config) && (x.n === undefined || x.n.includes(c.n))));
            if (got - c.med !== r) wrong.push(`${name} ${c.id} ${c.config} n=${c.n}: chip ${c.med}, emulator ${got}, listed residual ${r}`);
          } else if (got < c.min || got > c.max) wrong.push(`${name} ${c.id} ${c.config} n=${c.n}: chip ${c.med} [${c.min}–${c.max}], emulator ${got}`);
        }
      }
    }
    expect(wrong).toEqual([]);
    expect(compared).toBeGreaterThan(2000);
    // every listed residual still occurs (a residual that disappeared must be removed from the list and from docs/TIMING.md)
    expect([...seenResidual].sort((a, b) => a - b)).toEqual(RESIDUALS.map((_, i) => i));
  });
});
