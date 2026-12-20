// The calibrated model against the final measurement of M16 (ZADANI.md §5.11.3; two CH32V003F4P6 with WCH-LinkE, two runs each, stages 1 to 4,
// 2026-12-19: calibration/2026-12-19-<UID>-run<k>.log, docs/ukoly/U3-nalezy.md). The four logs have the same median in every one of their
// 2054 measurements. Shared by calibration-chip.test.ts (all stages) and calibration-emulator.test.ts (the validation test of stage 1).
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
// @ts-expect-error plain JavaScript module (script library)
import { parseProtocol } from '../../../../scripts/lib/calibration.mjs';
import { firmwareBoard } from './firmwareUtil';

const here = path.dirname(fileURLToPath(import.meta.url));
export const LOG_DIR = path.join(here, '../../../../calibration');
export const RESIDUALS_PATH = path.join(here, '../vectors/calibration-residuals.json');
const MS = 1_000_000;

export interface Case { id: string; config: string; n: number; min: number; med: number; max: number }

/** A measurement the model does not reproduce: what the chip gave, what the emulator gives and why (docs/ukoly/U4-nalezy.md). */
export interface Residual { id: string; config: string; n: number; chip: number; spread: number; emulator: number; reason: string }

/** The final logs of the M16 measurement in calibration/ (2 pieces × 2 runs). */
export function finalLogs(): string[] {
  return readdirSync(LOG_DIR).filter((f) => /^2026-12-19-[0-9a-f]{24}-run\d\.log$/.test(f)).sort();
}

/** The stages of a log: one protocol per `CAL v1` header. */
export function splitStages(text: string): string[] {
  return text.split(/^(?=CAL v1 )/m).filter((p) => p.startsWith('CAL v1 '));
}

/** The images of the four stages, the line that ends each and the board time it needs at most. */
export const STAGES: ReadonlyArray<readonly [string, string, number]> = [
  ['calibration.elf', 'HWCHECK done', 1000],
  ['calibration2.elf', 'CAL done', 1000],
  ['calibration3.elf', 'CAL.END stage3', 200],
  ['calibration4.elf', 'CAL.END stage4', 2000],
];

/** Console output of one calibration image in the emulator (calibrated model, the shipped table). */
export function emulate(elf: string, done: string, msMax: number): string {
  const f = firmwareBoard([elf]);
  for (let ms = 20; ms <= msMax; ms += 20) {
    f.board.runUntilTime(ms * MS);
    const t = f.text();
    if (t.includes(done)) return t;
  }
  throw new Error(`${elf} did not finish within ${msMax} ms of board time`);
}

/** The protocols of the emulator by firmware version. */
export function emulatorStages(stages: ReadonlyArray<readonly [string, string, number]> = STAGES): Map<string, Case[]> {
  const out = new Map<string, Case[]>();
  for (const [elf, done, ms] of stages) {
    const p = parseProtocol(emulate(elf, done, ms));
    out.set(p.header['fw'] as string, p.cases as Case[]);
  }
  return out;
}

/** Why the model does not reproduce a measurement: the classes of docs/ukoly/U4-nalezy.md (decisions Q5, Q8 and the unexplained rest). */
export function reasonOf(id: string, config: string): string {
  if (id.startsWith('IRQ.PHASE.')) return 'phase: the latency of an interrupt that meets a running loop of 2-cycle instructions, 13-14 on the chip, 12-13 in the model';
  if (id.startsWith('J4.')) return 'Q5 (b): the instructions behind the triggering store before the entry (one more on the chip at the same entry time)';
  if (id.startsWith('DMA.M2M.')) return 'DMA: the polling loop (c.lw INTFR; c.andi; c.beqz) sees TCIF in another pass: 8 cycles per pass on the chip, 7 in the model';
  if (id === 'C5.M2M.LAST.K') return 'DMA: the chip writes the data of a transfer 3 cycles after its read, the model at the transfer';
  if (id === 'FETCH.AFTERSLOW' && config.endsWith('.FLASH')) return 'Q8: fetch.depth kept at 2, the chip saves 3 cycles behind a slow prefix, irregularly';
  if (/^(IRQ\.RET\.[A-Z_]+\.RAM|EXC\.[A-Z]+\.DIRECT\.RAM\.R|J3\.(VTF|TABLE)\.RAM(\.[A-Z0-9]+)?\.R|C4\.RT\.[A-Z]+\.RAM\.T)$/.test(id)) return 'the return from a handler in SRAM without HPE: a cycle more on the chip than from flash (with HPE not), the model has no such cost';
  if (/^J3\.[A-Z]+\.FLASH\.MIS\.HPE\.R$/.test(id)) return 'the return from a handler in flash that starts with a 32-bit instruction at 4k+2, with HPE: a cycle more on the chip';
  if (/^C1\.(LW\.SRAM|SW\.SRAM|LW\.GPIO)\.OUT$/.test(id)) return 'eight loads (SRAM, GPIO) or stores (SRAM) from code in SRAM before the return: a cycle more on the chip';
  if (config.endsWith('.RAM')) return 'Q8: the call into SRAM and back (fetch.sram.enter 1, decided 2026-12-20): the chip a cycle faster at LATENCY 1 (1 and 2 give the same there), a cycle faster or slower at LATENCY 0';
  return 'unexplained';
}

/**
 * Compare the emulator with the logs: a measurement the chip repeats exactly (min = max) must give its median, the others must lie within
 * the spread of the chip (max − min, §5.11.3). Returns the measurements compared and those that differ (one per case, configuration and N:
 * the logs agree).
 */
export function compareWithChip(logs: readonly string[], emu: ReadonlyMap<string, Case[]>, fwFilter?: (fw: string) => boolean): { compared: number; missing: string[]; residuals: Residual[] } {
  const seen = new Map<string, Residual>();
  const missing: string[] = [];
  let compared = 0;
  for (const name of logs) {
    for (const stage of splitStages(readFileSync(path.join(LOG_DIR, name), 'utf8'))) {
      const m = parseProtocol(stage);
      const fw = m.header['fw'] as string;
      if (fwFilter && !fwFilter(fw)) continue;
      const ours = emu.get(fw);
      if (!ours) {
        missing.push(`${name}: the emulator has no protocol of firmware ${fw}`);
        continue;
      }
      const byKey = new Map(ours.map((c) => [`${c.id}|${c.config}|${c.n}`, c.med]));
      for (const c of m.cases as Case[]) {
        const key = `${c.id}|${c.config}|${c.n}`;
        const got = byKey.get(key);
        if (got === undefined) {
          missing.push(`${name} ${c.id} ${c.config} n=${c.n}: not in the emulator protocol`);
          continue;
        }
        compared++;
        const ok = c.min === c.max ? got === c.med : Math.abs(got - c.med) <= c.max - c.min;
        if (!ok && !seen.has(key)) seen.set(key, { id: c.id, config: c.config, n: c.n, chip: c.med, spread: c.max - c.min, emulator: got, reason: reasonOf(c.id, c.config) });
      }
    }
  }
  return { compared, missing, residuals: [...seen.values()] };
}
