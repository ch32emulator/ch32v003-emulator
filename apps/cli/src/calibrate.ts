// `emu calibrate` (ZADANI.md §5.11.6, M24): a user with a chip and a WCH-LinkE measures the timing table of the chip. The command picks the calibration firmware of the family of
// the part, loads it with `minichlink` (an external program: no native module) and captures its terminal output as a log, derives the parameters (scripts/lib/calibration.mjs, the
// same formulas as the import of the requester), runs the VALIDATION TEST (the emulator with the new table runs the same firmware and must give the numbers of the log, §5.11.3)
// and prints a report: the parameters, the differences from the default table, the mismatches of the structure, the HWCHECK lines that differ from the emulator. `--merge` takes
// the median and the spread of several logs (pieces and runs). The import changes data only: a mismatch of the structure is reported and the table is marked invalid (5.11.4);
// the model is never extended here.
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Board, defaultTimingTable, flashOffset, parseElf, partOf, timingTableHash, validateTimingTable } from '@ch32v003/core';
import type { TimingTable } from '@ch32v003/core';
// @ts-expect-error plain JavaScript module (script library, no types)
import { deriveParameters, parseProtocol, proposeTable } from '../../../scripts/lib/calibration.mjs';
import { UsageError } from './args';
import { parseDuration } from './duration';
import { isMeasuredPart, unmeasuredWarning } from './measured';

export const CALIBRATE_USAGE = `emu calibrate --part <part> [options]        measure the timing table of your chip (ZADANI.md §5.11.6, docs/CALIBRATION.md)
emu calibrate --merge <log> <log> … [options]  combine the logs of several pieces and runs

  --part <part>           the part you have, e.g. CH32V003F4P6 (decides the calibration firmware and the table); CH32V006F8P7
                          and the other CH32V00x parts work too, but are unmeasured (their table is an estimate)
  --minichlink <path>     the programmer program (default: minichlink from PATH)
  --programmer <serial>   which WCH-LinkE, by its USB serial number, when more than one is connected (passed to minichlink as -l)
  --runs N                how many times the whole measurement runs (default 1; the logs are merged)
  --stages 1,2,…          which calibration images run, 1 to 4 (default: all of the part whose firmware exists)
  --timeout 3m            how long one image may take (default 3m)
  --anonymize-uid         write a hash of the UID of the chip instead of the UID into the logs and the table
  --out <dir>             where the logs and the tables go (default: calibration)
  --firmware-dir <dir>    the prebuilt calibration firmware (default: firmware/prebuilt of the repository)
  --json                  print the report as JSON
  --merge <log…>          do not measure: merge these logs
`;

export interface CalibrateOptions {
  readonly part: string | null;
  readonly minichlink: string | null;
  /** A script that stands in for `minichlink` (tests: it runs the emulator instead of a chip), started with `node`. */
  readonly minichlinkScript: string | null;
  /** USB serial number of the WCH-LinkE to use; null: minichlink chooses (the first one, or the one its environment variables name). */
  readonly programmer: string | null;
  readonly runs: number;
  /** The stages to measure; null: all of the family. */
  readonly stages: readonly number[] | null;
  readonly timeoutMs: number;
  readonly anonymizeUid: boolean;
  readonly out: string;
  readonly firmwareDir: string | null;
  readonly json: boolean;
  readonly merge: readonly string[];
  readonly help: boolean;
  /** Date of the files and of the table (tests); null: today. */
  readonly date: string | null;
}

export function parseCalibrateArgs(argv: readonly string[]): CalibrateOptions {
  const o = { part: null as string | null, minichlink: null as string | null, minichlinkScript: null as string | null, programmer: null as string | null, runs: 1, stages: null as number[] | null, timeoutMs: 180_000, anonymizeUid: false, out: 'calibration', firmwareDir: null as string | null, json: false, merge: [] as string[], help: false, date: null as string | null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    const value = (): string => {
      const v = argv[++i];
      if (v === undefined) throw new UsageError(`${a} needs a value`);
      return v;
    };
    switch (a) {
      case '--part': o.part = value(); break;
      case '--minichlink': o.minichlink = value(); break;
      case '--minichlink-script': o.minichlinkScript = value(); break;
      case '--programmer': {
        const serial = value();
        // no spaces: it becomes a field of the header of the log
        if (!/^[^\s-]\S*$/.test(serial)) throw new UsageError('--programmer takes the USB serial number of a WCH-LinkE, e.g. --programmer 0123456789AB');
        o.programmer = serial;
        break;
      }
      case '--runs': {
        const n = Number(value());
        if (!Number.isInteger(n) || n < 1 || n > 100) throw new UsageError('--runs must be a number from 1 to 100');
        o.runs = n;
        break;
      }
      case '--stages': {
        const list = value().split(',').map(Number);
        if (list.some((n) => ![1, 2, 3, 4].includes(n))) throw new UsageError('--stages takes numbers from 1 to 4, e.g. --stages 1 or --stages 1,2');
        o.stages = [...new Set(list)].sort((x, y) => x - y);
        break;
      }
      case '--timeout': o.timeoutMs = Math.round(parseDuration(value()) / 1e6); break;
      case '--anonymize-uid': o.anonymizeUid = true; break;
      case '--out': o.out = value(); break;
      case '--firmware-dir': o.firmwareDir = value(); break;
      case '--date': o.date = value(); break;
      case '--json': o.json = true; break;
      case '--merge':
        while (argv[i + 1] !== undefined && !argv[i + 1]!.startsWith('--')) o.merge.push(argv[++i]!);
        if (o.merge.length === 0) throw new UsageError('--merge needs the logs to merge');
        break;
      case '--help': case '-h': o.help = true; break;
      default: throw new UsageError(`unknown option "${a}"`);
    }
  }
  if (!o.help && o.merge.length === 0 && o.part === null) throw new UsageError('--part is required (or --merge <logs>)');
  if (o.part !== null) {
    try {
      partOf(o.part);
    } catch (e) {
      throw new UsageError(e instanceof Error ? e.message : String(e));
    }
  }
  return o;
}

// ------------------------------------------------------------------------------------------------ firmware of a part

interface Stage {
  readonly elf: string;
  /** The last line the firmware prints. */
  readonly done: string;
}

/**
 * The calibration images of the core of a part (firmware/calibration*, docs/CALIBRATION.md): the CH32V003 (V2A) has stages 1 to 4, the CH32V00x (V2C) stage 1. Stage N prints the
 * version `fw=N.x.y` in its header (stagesInLog). An image need not be built yet: a measurement skips it unless --stages asks for it. The calibration measures timing only;
 * the behaviour of the chip is checked by the probes of the peripheral survey (docs/PRUZKUM-PERIFERII.md), so stages 5 (behaviour) and 6 (two boards) are not written
 * (decision P26 a of the requester, 2026-12-19, docs/ukoly/U3-dve-desky.md).
 */
export function stagesOf(part: string): ReadonlyMap<number, Stage> {
  const core = partOf(part).chip.core.name;
  if (core === 'V2C') return new Map([[1, { elf: 'calibration-v00x.elf', done: 'HWCHECK done\n' }]]);
  if (core === 'V2A') {
    return new Map([
      [1, { elf: 'calibration.elf', done: 'HWCHECK done\n' }],
      [2, { elf: 'calibration2.elf', done: 'CAL done\n' }],
      [3, { elf: 'calibration3.elf', done: 'CAL.END stage3\n' }],
      [4, { elf: 'calibration4.elf', done: 'CAL.END stage4\n' }],
    ]);
  }
  throw new UsageError(`there is no calibration firmware for the core ${core}`);
}

/** The table a part uses without a measurement (the description of the chip names it). */
export function defaultTableOf(part: string): TimingTable {
  return defaultTimingTable(partOf(part).chip.timingTable);
}

/** The flash image of an ELF file from the start of the flash: what a programmer writes (minichlink takes a raw binary, not an ELF). Gaps are erased flash (0xFF). */
export function flashImage(part: string, elf: Uint8Array): Uint8Array {
  const { memory } = partOf(part).chip;
  const at = parseElf(elf).segments.filter((s) => s.data.length > 0).map((s) => ({ offset: flashOffset(memory, s.paddr), data: s.data })).filter((s) => s.offset >= 0);
  const size = Math.max(0, ...at.map((s) => s.offset + s.data.length));
  const image = new Uint8Array(size).fill(0xff);
  for (const s of at) image.set(s.data, s.offset);
  return image;
}

// ------------------------------------------------------------------------------------------------ the programmer

export class CalibrateError extends Error {}

/** Where `minichlink` is: the given path, or the first one in PATH (minichlink, minichlink.exe). */
export function findMinichlink(given: string | null, env: NodeJS.ProcessEnv = process.env): string {
  if (given !== null) {
    if (!existsSync(given)) throw new CalibrateError(`minichlink was not found at "${given}". Build it (make -C minichlink in ch32fun, docs/CALIBRATION.md) and give its path with --minichlink`);
    return given;
  }
  const dirs = (env['PATH'] ?? env['Path'] ?? '').split(path.delimiter).filter((d) => d !== '');
  for (const d of dirs) for (const name of ['minichlink', 'minichlink.exe']) if (existsSync(path.join(d, name))) return path.join(d, name);
  throw new CalibrateError('minichlink was not found in PATH. It is the programmer program of ch32fun: build it (make -C minichlink, docs/CALIBRATION.md) and put it in PATH or give its path with --minichlink');
}

/** What the output of minichlink tells about a failure (the texts of ch32fun/minichlink/minichlink.c and pgm-wch-linke.c). */
export function explainProgrammerOutput(text: string): string | null {
  const serial = /No matching WCH-LinkE \(serial '([^']*)'\) found\.(.*)/.exec(text);
  if (serial !== null) return `no WCH-LinkE with the serial number ${serial[1]!} is connected: check --programmer${serial[2]!.trim() === '' ? '' : `; minichlink sees${serial[2]!}`}`;
  if (/Unknown command l\b/.test(text)) return 'this minichlink does not know -l, which --programmer needs: build the ch32fun commit named in docs/CALIBRATION.md';
  if (/Could not initialize any supported programmers|Could not find|no programmer/i.test(text)) return 'no programmer was found: connect the WCH-LinkE (on Linux install the udev rules, on Windows the WinUSB driver, docs/CALIBRATION.md)';
  if (/couldn't open wch link device|LIBUSB_ERROR_ACCESS|Access denied|Permission denied|could not claim|Couldn't claim/i.test(text)) return 'the programmer cannot be opened: on Linux install the udev rules of minichlink and reconnect it; close other programs that use it (docs/CALIBRATION.md)';
  if (/link error, nothing connected|Failed to get chip ID|could not get part status|Error sending WCH command/i.test(text)) return 'the chip does not answer: check the three wires (SWIO, GND, 3V3), the power of the chip and that the part is the one given with --part';
  return null;
}

/** Run the programmer and capture its terminal until the firmware printed its last line, then stop it. */
export function captureLog(command: string, args: readonly string[], timeoutMs: number, doneMarker: string): Promise<string> {
  return new Promise((resolve, reject) => {
    let text = '';
    let finished = false;
    const child = spawn(command, [...args], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    let timer: NodeJS.Timeout | null = null;
    const finish = (error: Error | null): void => {
      if (finished) return;
      finished = true;
      if (timer !== null) clearTimeout(timer);
      child.kill();
      if (error !== null) reject(error);
      else resolve(text);
    };
    timer = setTimeout(() => {
      const why = explainProgrammerOutput(text);
      finish(new CalibrateError(`the measurement did not finish in ${Math.round(timeoutMs / 1000)} s: ${why ?? `the firmware did not print "${doneMarker.trim()}"; last output: ${JSON.stringify(text.slice(-200))}`}`));
    }, timeoutMs);
    const take = (d: Buffer): void => {
      text += d.toString('utf8').replace(/\r/g, '');
      if (text.includes(doneMarker)) finish(null);
    };
    child.stdout.on('data', take);
    child.stderr.on('data', take);
    child.on('error', (e: NodeJS.ErrnoException) => finish(new CalibrateError(e.code === 'ENOENT' ? `cannot start "${command}" (not found)` : `cannot start "${command}": ${e.message}`)));
    child.on('close', (code) => {
      if (finished) return;
      const why = explainProgrammerOutput(text);
      finish(new CalibrateError(`${path.basename(command)} ended with code ${code} before the measurement finished: ${why ?? `its output: ${JSON.stringify(text.slice(-300))}`}`));
    });
  });
}

// ------------------------------------------------------------------------------------------------ protocols

interface Case {
  readonly id: string;
  readonly config: string;
  readonly n: number;
  readonly min: number;
  readonly med: number;
  readonly max: number;
}

interface Protocol {
  readonly header: Record<string, string>;
  readonly cases: Case[];
  readonly hwchecks: string[];
  readonly problems: string[];
}

const sha = (s: string): string => createHash('sha256').update(s).digest('hex');
const hashedUid = (uid: string): string => (uid.startsWith('h-') ? uid : `h-${sha(uid).slice(0, 12)}`);

/** The part of the output from the first header on (the programmer prints its own lines before it). */
export function cleanLog(text: string): string {
  const at = text.search(/^CAL v\d/m);
  return at < 0 ? text : text.slice(at);
}

/** The UID of a log (header `uid=`), or null. */
export function uidOf(text: string): string | null {
  return /^CAL v\d+ .*?\buid=([0-9a-fA-F]+|h-[0-9a-f]+)/m.exec(text)?.[1] ?? null;
}

/** The UID of the chip and the serial number of the programmer replaced by hashes (12 characters of their SHA-256) in every header of the log. */
export function anonymizeLog(text: string): string {
  return text
    .replace(/^(CAL v\d+ .*?\buid=)([0-9a-fA-F]+)\b/gm, (_m, head: string, uid: string) => `${head}${hashedUid(uid)}`)
    .replace(/^(CAL v\d+ .*?\bprogrammer=)(\S+)/gm, (_m, head: string, serial: string) => `${head}${hashedUid(serial)}`);
}

/** The programmer of --programmer added to every header of the log (`programmer=`); the derivation does not read it. */
export function markProgrammer(text: string, serial: string): string {
  return text.replace(/^CAL v\d+ .*$/gm, (header) => `${header} programmer=${serial}`);
}

/** Which stages a log holds (the major version of `fw=` of its headers: stage N is `fw=N.x.y`). */
export function stagesInLog(text: string): number[] {
  return [...new Set([...text.matchAll(/^CAL v\d+ .*?\bfw=(\d+)\./gm)].map((m) => Number(m[1])))].sort((a, b) => a - b);
}

/** The text of the protocol of a run of the firmware in the emulator under `table`: the validation test (§5.11.3). */
export function emulatorProtocol(part: string, elf: Uint8Array, table: TimingTable, done: string, limitMs = 3000): string {
  const board = new Board({ chips: [{ chipId: 'chip0', part, timing: { model: 'calibrated', table } }] });
  board.loadElf('chip0', elf);
  const decoder = new TextDecoder();
  let text = '';
  for (let ms = 50; ms <= limitMs && !text.includes(done); ms += 50) {
    board.runUntilTime(ms * 1_000_000);
    for (const c of board.takeConfirmedOutput()) text += decoder.decode(c.bytes, { stream: true });
  }
  return text;
}

export interface Validation {
  readonly compared: number;
  readonly mismatches: readonly string[];
}

/** Deterministic sequences must give the measured median exactly, the others stay within the measured spread (§5.11.3). */
export function validate(measured: readonly Case[], emulated: readonly Case[]): Validation {
  const emu = new Map(emulated.map((c) => [`${c.id}|${c.config}|${c.n}`, c]));
  const mismatches: string[] = [];
  let compared = 0;
  for (const m of measured) {
    const e = emu.get(`${m.id}|${m.config}|${m.n}`);
    if (e === undefined) continue;
    compared++;
    if (Math.abs(e.med - m.med) > m.max - m.min) mismatches.push(`${m.id} ${m.config} n=${m.n}: measured ${m.med} (spread ${m.max - m.min}), emulator ${e.med}`);
  }
  return { compared, mismatches };
}

// ------------------------------------------------------------------------------------------------ merge

const median = (xs: readonly number[]): number => {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 === 1 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
};

export interface Merged {
  /** Every case: median of the medians, the extremes of min and max over the logs. */
  readonly cases: Case[];
  readonly header: Record<string, string>;
  /** The HWCHECK lines of all logs, without repetitions. */
  readonly hwchecks: string[];
  /** The UIDs (distinct pieces) and how many logs each piece has. */
  readonly pieces: ReadonlyMap<string, number>;
  readonly logs: number;
  /** Variation of the cases between the logs (max − min of the medians), only the cases that vary. */
  readonly spread: ReadonlyMap<string, number>;
  /** The parameters: median over the logs of what each log gives; tolerance: their spread. */
  readonly params: Record<string, { value: number; tolerance: number; ref: string }>;
  readonly notes: readonly string[];
  readonly structure: readonly string[];
}

/** Derive the parameters of every log with the formulas of docs/TIMING.md and take the median and the spread over the logs (§5.11.6). */
export function mergeLogs(texts: readonly string[], base: TimingTable): Merged {
  const parsed = texts.map((t, i) => {
    let p: Protocol;
    try {
      p = parseProtocol(t) as Protocol;
    } catch (e) {
      throw new CalibrateError(`log ${i + 1}: ${e instanceof Error ? e.message : String(e)}`);
    }
    if (p.problems.length > 0) throw new CalibrateError(`log ${i + 1}: ${p.problems.join('; ')}`);
    if (p.cases.length === 0) throw new CalibrateError(`log ${i + 1} has no measurement`);
    return p;
  });
  const groups = new Map<string, Case[]>();
  for (const p of parsed) {
    for (const c of p.cases) {
      const key = `${c.id}|${c.config}|${c.n}`;
      let g = groups.get(key);
      if (g === undefined) groups.set(key, (g = []));
      g.push(c);
    }
  }
  const cases: Case[] = [];
  const spread = new Map<string, number>();
  for (const [key, list] of groups) {
    const first = list[0]!;
    cases.push({ id: first.id, config: first.config, n: first.n, min: Math.min(...list.map((c) => c.min)), med: Math.round(median(list.map((c) => c.med))), max: Math.max(...list.map((c) => c.max)) });
    const meds = list.map((c) => c.med);
    const d = Math.max(...meds) - Math.min(...meds);
    if (d > 0) spread.set(key, d);
  }
  const derived = parsed.map((p) => deriveParameters(p.cases, base) as { params: Record<string, { value: number; tolerance: number; ref: string }>; notes: string[]; mismatches: string[] });
  const params: Record<string, { value: number; tolerance: number; ref: string }> = {};
  for (const id of new Set(derived.flatMap((d) => Object.keys(d.params)))) {
    const list = derived.flatMap((d) => (d.params[id] === undefined ? [] : [d.params[id]!]));
    const values = list.map((x) => x.value);
    const tolerance = Math.max(Math.max(...values) - Math.min(...values), ...list.map((x) => x.tolerance));
    params[id] = { value: Math.round(median(values)), tolerance, ref: texts.length > 1 ? `median of ${list.length} logs; ${list[0]!.ref}` : list[0]!.ref };
  }
  const structure = derived.flatMap((d, i) => d.mismatches.map((m) => (texts.length > 1 ? `log ${i + 1}: ${m}` : m)));
  const pieces = new Map<string, number>();
  for (const t of texts) {
    const uid = uidOf(t) ?? '?';
    pieces.set(uid, (pieces.get(uid) ?? 0) + 1);
  }
  return {
    cases,
    header: { ...parsed[0]!.header },
    hwchecks: [...new Set(parsed.flatMap((p) => p.hwchecks))],
    pieces,
    logs: texts.length,
    spread,
    params,
    notes: [...new Set(derived.flatMap((d) => d.notes))],
    structure,
  };
}

// ------------------------------------------------------------------------------------------------ the table

export interface Outcome {
  readonly table: TimingTable;
  readonly differences: ReadonlyArray<{ readonly id: string; readonly was: number; readonly now: number; readonly tolerance: number }>;
  readonly derived: number;
  readonly validation: Validation;
  /** HWCHECK lines of the chip that the emulator does not print (the assumptions of docs/ASSUMPTIONS.md that the chip does not confirm). */
  readonly hwcheckDiffers: readonly string[];
  readonly valid: boolean;
}

export interface TableRequest {
  readonly part: string;
  readonly merged: Merged;
  readonly date: string;
  /** The firmware images of the stages in the logs, for the validation test. */
  readonly images: ReadonlyArray<{ readonly elf: Uint8Array; readonly done: string }>;
  /** Name of the log(s), written into the references of the parameters. */
  readonly logName: string;
  readonly anonymize: boolean;
}

/** The table of the merged logs: the measured parameters replace those of the default table, the header says where it comes from (§5.11.6), then the validation test. */
export function buildTable(r: TableRequest): Outcome {
  const base = defaultTableOf(r.part);
  const { merged } = r;
  const proposal = proposeTable(base, { params: merged.params }, merged.header, r.logName, r.date) as { header: Record<string, unknown> };
  const uid = merged.header['uid'] ?? null;
  const pieces = merged.pieces.size;
  const header: Record<string, unknown> = {
    version: base.header.version,
    date: r.date,
    origin: `measured with emu calibrate on ${pieces} piece${pieces === 1 ? '' : 's'}, ${merged.logs} log${merged.logs === 1 ? '' : 's'} (${r.logName}); parameters without a measurement keep their previous source`,
    // a table of several pieces has no one UID
    chipUid: uid === null || pieces > 1 ? null : r.anonymize ? hashedUid(uid) : uid,
    calibrationFirmware: merged.header['fw'] ?? null,
    core: base.header.core,
    part: r.part,
    protocols: merged.logs,
    pieces,
  };
  proposal.header = header;
  let table = validateTimingTable(proposal);
  const emulated: Case[] = [];
  const emulatedChecks = new Set<string>();
  for (const image of r.images) {
    const p = parseProtocol(emulatorProtocol(r.part, image.elf, table, image.done)) as Protocol;
    emulated.push(...p.cases);
    for (const h of p.hwchecks) emulatedChecks.add(h);
  }
  const validation = validate(merged.cases, emulated);
  const hwcheckDiffers = r.images.length === 0 ? [] : merged.hwchecks.filter((h) => !emulatedChecks.has(h) && !h.includes('RESET_STATE'));
  const valid = merged.structure.length === 0 && validation.mismatches.length === 0 && validation.compared > 0;
  table = validateTimingTable({ ...proposal, header: { ...header, valid } });
  const was = new Map(base.params.map((p) => [p.id, p.value]));
  const differences = table.params.filter((p) => merged.params[p.id] !== undefined && was.get(p.id) !== p.value).map((p) => ({ id: p.id, was: was.get(p.id)!, now: p.value, tolerance: p.tolerance ?? 0 }));
  return { table, differences, derived: Object.keys(merged.params).length, validation, hwcheckDiffers, valid };
}

/** Text of the report. */
export function formatReport(part: string, merged: Merged, o: Outcome, files: readonly string[], programmer: string | null = null): string {
  const lines: string[] = [];
  lines.push(`emu calibrate: ${part}, ${merged.logs} log${merged.logs === 1 ? '' : 's'} of ${merged.pieces.size} piece${merged.pieces.size === 1 ? '' : 's'}, ${merged.cases.length} measurements`);
  if (programmer !== null) lines.push(`programmer: WCH-LinkE ${programmer}`);
  lines.push(`table of core ${o.table.header.core}, fingerprint ${timingTableHash(o.table).slice(0, 12)}: ${o.derived} parameters from the measurement, ${o.differences.length} differ from the default table`);
  for (const d of o.differences) lines.push(`  ${d.id}: ${d.was} -> ${d.now}${d.tolerance > 0 ? ` (±${d.tolerance})` : ''}`);
  for (const n of merged.notes) lines.push(`note: ${n}`);
  if (merged.logs > 1) {
    const worst = [...merged.spread.entries()].sort((a, b) => b[1] - a[1]);
    lines.push(`variation between the logs: ${worst.length === 0 ? 'none' : `${worst.length} measurements differ, the most: ${worst.slice(0, 3).map(([k, v]) => `${k.replaceAll('|', ' ')} by ${v}`).join(', ')}`}`);
  }
  if (merged.structure.length > 0) {
    lines.push('STRUCTURE MISMATCH: the model does not explain these measurements. The model is not extended by a calibration; please send the log (docs/CALIBRATION.md):');
    for (const m of merged.structure) lines.push(`  ${m}`);
  }
  lines.push(`validation: the emulator with the new table reproduces ${o.validation.compared - o.validation.mismatches.length} of ${o.validation.compared} measurements${o.validation.mismatches.length > 0 ? ':' : ''}`);
  for (const m of o.validation.mismatches.slice(0, 20)) lines.push(`  ${m}`);
  if (o.validation.mismatches.length > 20) lines.push(`  … and ${o.validation.mismatches.length - 20} more`);
  lines.push(`hwcheck: ${merged.hwchecks.length} lines, ${o.hwcheckDiffers.length} differ from the emulator${o.hwcheckDiffers.length > 0 ? ' (they are in the log):' : ''}`);
  for (const h of o.hwcheckDiffers.slice(0, 10)) lines.push(`  ${h}`);
  lines.push(o.valid ? 'result: the table is VALID' : 'result: the table is NOT valid (see above); the file says "valid": false');
  for (const f of files) lines.push(`wrote ${f}`);
  return lines.join('\n');
}

// ------------------------------------------------------------------------------------------------ the command

export interface CalibrateIo {
  readonly out: (s: string) => void;
  /** Warnings for people (stderr); they change neither the report nor the exit code. */
  readonly warn?: (s: string) => void;
}

/** The images a measurement runs, in the order of the stages: those of --stages, or all of the part whose firmware exists. */
function stagesToMeasure(opts: CalibrateOptions, firmwareDir: string): Array<Stage & { readonly stage: number; readonly file: string }> {
  const part = opts.part!;
  const registry = stagesOf(part);
  for (const s of opts.stages ?? []) if (!registry.has(s)) throw new UsageError(`stage ${s} of the calibration does not exist for the ${part} (it has: ${[...registry.keys()].join(', ')})`);
  const images = (opts.stages ?? [...registry.keys()]).map((s) => ({ stage: s, file: path.join(firmwareDir, registry.get(s)!.elf), ...registry.get(s)! }));
  if (opts.stages !== null) {
    const missing = images.find((i) => !existsSync(i.file));
    if (missing !== undefined) throw new CalibrateError(`there is no firmware for stage ${missing.stage} of the calibration: ${missing.file} does not exist. Not every stage may be part of this version (firmware/build.sh builds the images; --firmware-dir says where they are)`);
    return images;
  }
  const existing = images.filter((i) => existsSync(i.file));
  if (existing.length === 0) throw new CalibrateError(`there is no calibration firmware for the ${part} in ${firmwareDir} (it is in the repository; firmware/build.sh builds it, --firmware-dir says where it is)`);
  return existing;
}

/** Measure `runs` times; returns the logs (one per run, the stages in it one after another) and writes them. */
async function measure(opts: CalibrateOptions, io: CalibrateIo, firmwareDir: string, date: string, files: string[]): Promise<string[]> {
  const part = opts.part!;
  const wanted = stagesToMeasure(opts, firmwareDir);
  const program = opts.minichlinkScript !== null ? process.execPath : findMinichlink(opts.minichlink);
  // `-l` (minichlink.c: read with the other hints before the programmer is opened, so it holds for -w, -b and -T alike) rather than the variable
  // MINICHLINK_LINKE_SERIAL: it wins over the variables, and a minichlink that does not know it fails instead of silently taking the first programmer
  const select = opts.programmer === null ? [] : ['-l', opts.programmer];
  const using = opts.programmer === null ? '' : `, programmer ${opts.programmer}`;
  const tmp = mkdtempSync(path.join(tmpdir(), 'emu-calibrate-'));
  try {
    const images = wanted.map(({ stage, file, elf, done }) => {
      const bin = path.join(tmp, elf.replace(/\.elf$/, '.bin'));
      writeFileSync(bin, flashImage(part, new Uint8Array(readFileSync(file))));
      return { stage, bin, done };
    });
    const texts: string[] = [];
    for (let run = 0; run < opts.runs; run++) {
      let text = '';
      for (const image of images) {
        io.out(`run ${run + 1} of ${opts.runs}, stage ${image.stage}${using}: measuring …`);
        const args = [...(opts.minichlinkScript !== null ? [opts.minichlinkScript] : []), ...select, '-w', image.bin, 'flash', '-b', '-T'];
        const got = await captureLog(program, args, opts.timeoutMs, image.done);
        if (!/^CAL v\d/m.test(got)) throw new CalibrateError(`the output has no "CAL v1" header: the firmware did not start (check the wires and the part). ${explainProgrammerOutput(got) ?? `Output: ${JSON.stringify(got.slice(-300))}`}`);
        text += cleanLog(got);
      }
      if (opts.programmer !== null) text = markProgrammer(text, opts.programmer);
      if (opts.anonymizeUid) text = anonymizeLog(text);
      const file = path.join(opts.out, `${date}-${uidOf(text) ?? 'unknown'}${opts.runs > 1 ? `-run${run + 1}` : ''}.log`);
      writeFileSync(file, text);
      files.push(file);
      texts.push(text);
    }
    return texts;
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

/** `emu calibrate`: returns the exit code (0 a valid table, 1 an invalid one, 3 the measurement or a log failed). */
export async function runCalibrate(opts: CalibrateOptions, io: CalibrateIo, repoFirmwareDir: string): Promise<number> {
  const date = opts.date ?? new Date().toISOString().slice(0, 10);
  const firmwareDir = opts.firmwareDir ?? repoFirmwareDir;
  const files: string[] = [];
  // an unmeasured part (CH32V00x) is calibrated too, with one warning (ZADANI.md §1.1, P33 a)
  let warned = false;
  const warnUnmeasured = (part: string): void => {
    if (warned || isMeasuredPart(part)) return;
    warned = true;
    io.warn?.(unmeasuredWarning([part]));
  };
  if (opts.part !== null) warnUnmeasured(opts.part);
  try {
    mkdirSync(opts.out, { recursive: true });
    let texts: string[];
    if (opts.merge.length > 0) {
      texts = opts.merge.map((f) => {
        if (!existsSync(f)) throw new CalibrateError(`the log ${f} does not exist`);
        const text = cleanLog(readFileSync(f, 'utf8').replace(/\r/g, ''));
        return opts.anonymizeUid ? anonymizeLog(text) : text;
      });
    } else texts = await measure(opts, io, firmwareDir, date, files);
    const family = (t: string): string => (/^CAL v\d+ .*?\btarget=CH32V00x\b/m.test(t) ? 'V2C' : 'V2A');
    const families = [...new Set(texts.map(family))];
    if (families.length > 1) throw new CalibrateError('the logs are of different families (CH32V003 and CH32V00x): merge them separately');
    const part = opts.part ?? (families[0] === 'V2C' ? 'CH32V006F8P7' : 'CH32V003F4P6');
    warnUnmeasured(part);
    if (partOf(part).chip.core.name !== families[0]) throw new CalibrateError(`the log is of a core ${families[0]}, the part ${part} has the core ${partOf(part).chip.core.name}`);
    const merged = mergeLogs(texts, defaultTableOf(part));
    const available = stagesOf(part);
    const images = [...new Set(texts.flatMap(stagesInLog))].flatMap((s) => {
      const stage = available.get(s);
      if (stage === undefined) return [];
      const file = path.join(firmwareDir, stage.elf);
      if (!existsSync(file)) throw new CalibrateError(`the calibration firmware ${file} does not exist: the validation test needs it (--firmware-dir)`);
      return [{ elf: new Uint8Array(readFileSync(file)), done: stage.done }];
    });
    const name = opts.merge.length > 0 || opts.runs > 1 ? `${date}-merged-${texts.length}` : path.basename(files[0]!, '.log');
    io.out('validating the table in the emulator …');
    const outcome = buildTable({ part, merged, date, images, logName: name, anonymize: opts.anonymizeUid });
    const tableFile = path.join(opts.out, `${name}.timing.json`);
    writeFileSync(tableFile, JSON.stringify(outcome.table, null, 2) + '\n');
    files.push(tableFile);
    const programmer = opts.merge.length > 0 ? null : opts.programmer; // --merge measures nothing
    if (opts.json) {
      io.out(JSON.stringify({ part, programmer, logs: merged.logs, pieces: merged.pieces.size, measurements: merged.cases.length, valid: outcome.valid, derived: outcome.derived, differences: outcome.differences, notes: merged.notes, structure: merged.structure, validation: outcome.validation, hwcheckDiffers: outcome.hwcheckDiffers, files }, null, 2));
    } else io.out(formatReport(part, merged, outcome, files, programmer));
    return outcome.valid ? 0 : 1;
  } catch (e) {
    if (!(e instanceof CalibrateError)) throw e;
    io.out(`error: ${e.message}`);
    return 3;
  }
}
