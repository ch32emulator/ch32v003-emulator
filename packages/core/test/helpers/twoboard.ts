// Two-board probes against the chip (docs/PRUZKUM-PERIFERII.md 9): a board of two chips wired like the boards A and B, the probes of firmware/probe_i2c,
// probe_spi and probe_link, the captures in calibration/2026-12-18/ and the rules for the lines that may differ.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { expect } from 'vitest';
import type { BoardConfig } from '../../src/board/board';
import { multiBoard } from './multi';

const here = path.dirname(fileURLToPath(import.meta.url));
const MS = 1_000_000;
export const UID = { A: 'e8f1abcd5331be73', B: 'db0dabcd454dbe73' } as const;
/** The HSI of the boards: board A counts 1 922 500 of its cycles in 1 920 000 of board B (`hsi` lines), 0.13 % faster. */
export const HSI = { A: 24_015_600, B: 23_984_400 };

/** The wires 1 to 8 and the pull-ups of board A (5.1 kOhm on PC1 and PC2); `wire9`: PC4 of A to PA1 of B (E6). */
export function twoBoardConfig(wire9 = false): Partial<BoardConfig> {
  const nets: Array<{ id: string; pins: string[] }> = [
    { id: 'W2', pins: ['A.PD5', 'B.PD6'] },
    { id: 'W3', pins: ['A.PD6', 'B.PD5'] },
    { id: 'W4', pins: ['A.PC1', 'B.PC1', 'r1.a'] },
    { id: 'W5', pins: ['A.PC2', 'B.PC2', 'r2.a'] },
    { id: 'W6', pins: ['A.PC5', 'B.PC5'] },
    { id: 'W7', pins: ['A.PC6', 'B.PC6'] },
    { id: 'W8', pins: ['A.PC7', 'B.PC7'] },
  ];
  if (wire9) nets.push({ id: 'W9', pins: ['A.PC4', 'B.PA1'] });
  return { nets, components: [{ id: 'r1', type: 'pullup', ohms: 5100 }, { id: 'r2', type: 'pullup', ohms: 5100 }] } as Partial<BoardConfig>;
}

const uidWords = (u: string): [number, number, number] => [parseInt(u.slice(0, 8), 16), parseInt(u.slice(8, 16), 16), 0];

/** Runs one image on both chips until both print `<prefix>.END`: the text of A and of B. */
export function runTwo(elf: string, prefix: string, opts: { wire9?: boolean; untilMs?: number } = {}): { A: string; B: string } {
  const cfg = twoBoardConfig(opts.wire9);
  const f = multiBoard(
    [
      { id: 'A', elf, cfg: { uid: uidWords(UID.A), clock: { hsiHz: HSI.A } } as never },
      { id: 'B', elf, cfg: { uid: uidWords(UID.B), clock: { hsiHz: HSI.B } } as never },
    ],
    cfg.nets,
    { components: cfg.components } as Partial<BoardConfig>,
  );
  const end = `${prefix}.END`;
  for (let ms = 50; ms <= (opts.untilMs ?? 400_000); ms += 50) {
    f.board.runUntilTime(ms * MS);
    if (f.text('A').includes(end) && f.text('B').includes(end)) break;
  }
  return { A: f.text('A'), B: f.text('B') };
}

/** The lines of a probe as name → values; `+` lines continue the one before (joined with a space); a name that repeats gets #2, #3 … */
export function cases(text: string, prefix: string): Map<string, string> {
  const out = new Map<string, string>();
  let name = '';
  for (const line of text.split(/\r?\n/)) {
    if (!line.startsWith(prefix) || line.includes('uid=') || line.includes(' role ') || line.startsWith(`${prefix}.END`)) continue;
    const [, what = '', ...values] = line.trimEnd().split(' ');
    // a continuation: "+" alone or glued to the first value ("+12=…")
    if (what.startsWith('+')) out.set(name, [out.get(name) ?? '', what.slice(1), ...values].filter((x) => x !== '').join(' '));
    else {
      let n = what;
      for (let k = 2; out.has(n); k++) n = `${what}#${k}`;
      out.set((name = n), values.join(' '));
    }
  }
  return out;
}

/** The sections of a capture (one per start of the probe: the `uid=` line), each as cases. */
export function chipRuns(file: string, prefix: string, day = '2026-12-18'): Array<Map<string, string>> {
  const text = readFileSync(path.join(here, '../../../../calibration', day, file), 'utf8');
  const parts = text.split(new RegExp(`^(?=${prefix} uid=)`, 'm')).filter((p) => p.includes('uid='));
  return parts.map((p) => cases(p, prefix));
}

/** How a line that is listed may differ, with the reason. */
export interface Allowed {
  readonly why: string;
  /** `rise`: same tokens, every number of the emulator smaller by 0 to 7 (one or two rising edges through the pull-up, or a period that counts from them) or larger
   * by 1 (the phase of the clocks); `near:n`: every number within ±n; `any`: not compared. */
  readonly rule: 'rise' | `near:${number}` | 'any';
}
/** The decimal numbers of a line (the lines with rules print their times and counts in decimal), and the line without them. */
const numbers = (s: string): number[] => (s.match(/-?\d+/g) ?? []).map(Number);
const shape = (s: string): string => s.replace(/-?\d+/g, '#');

/** A single number where the other side prints a range (lo..hi) counts as the range n..n. */
function alignRanges(a: string, b: string): [string, string] {
  const ta = a.split(' ');
  const tb = b.split(' ');
  const range = /-?\d+\.\.-?\d+$/;
  const one = (t: string): string => t.replace(/(-?\d+)$/, '$1..$1');
  for (let i = 0; i < Math.min(ta.length, tb.length); i++) {
    if (range.test(ta[i]!) && !range.test(tb[i]!)) tb[i] = one(tb[i]!);
    else if (range.test(tb[i]!) && !range.test(ta[i]!)) ta[i] = one(ta[i]!);
  }
  return [ta.join(' '), tb.join(' ')];
}

function fits(rule: Allowed['rule'], chip0: string, emu0: string): boolean {
  if (rule === 'any') return true;
  const [chip, emu] = alignRanges(chip0, emu0);
  if (shape(chip) !== shape(emu)) return false;
  const c = numbers(chip);
  const e = numbers(emu);
  const lo = rule === 'rise' ? -1 : -Number(rule.slice(5));
  const hi = rule === 'rise' ? 7 : Number(rule.slice(5));
  return c.every((v, i) => v - e[i]! >= lo && v - e[i]! <= hi);
}

/**
 * The lines of the emulator against the captures: every line equals the one of a capture, or it is listed in `allowed` (the first pattern that matches
 * its name) and fits its rule against one of them. Lines that differ between the runs of the chip have to be listed as well.
 */
export function compare(emulator: Map<string, string>, runs: ReadonlyArray<Map<string, string>>, allowed: ReadonlyArray<[RegExp, Allowed]>, side: string): void {
  const rule = (name: string): Allowed | undefined => allowed.find(([re]) => re.test(name))?.[1];
  const chip = runs[0]!;
  expect(chip.size, `${side}: the capture has lines`).toBeGreaterThan(0);
  for (const run of runs.slice(1)) {
    for (const [name, v] of run) {
      if (chip.get(name) !== v && rule(name) === undefined) expect.fail(`${side} ${name}: the runs of the chip differ and the line is not listed:\n ${chip.get(name)}\n ${v}`);
    }
  }
  const bad: string[] = [];
  for (const [name, v] of chip) {
    const e = emulator.get(name);
    if (e === undefined) {
      bad.push(`${name}: missing in the emulator`);
      continue;
    }
    if (runs.some((r) => r.get(name) === e)) continue;
    const a = rule(name);
    if (a === undefined || !runs.some((r) => r.get(name) !== undefined && fits(a.rule, r.get(name)!, e))) bad.push(`${name}${a ? ` (${a.rule}: ${a.why})` : ''}\n chip: ${v}\n emu:  ${e}`);
  }
  expect(bad, `${side}: lines of the emulator that differ from the chip`).toEqual([]);
}
