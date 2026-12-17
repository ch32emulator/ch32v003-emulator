// One run of a board (ZADANI.md §6.9): build the board from data, run it to the time, evaluate the rules, measure.
import { readFileSync } from 'node:fs';
import { Board, flashText, specToBoardConfig } from '@ch32v003/core';
import type { BoardSpec } from '@ch32v003/core';
import type { Params } from './boardSource';
import { RuleError, RunWatch, compare, deadlineOf, evaluate, monitorable, parseMetric, parseRule } from './rules';
import type { Rule } from './rules';

export interface RunTask {
  readonly index: number;
  readonly params: Params;
  readonly seed: number;
  /** Board data with absolute firmware paths (the seed and the profile of the task are applied here). */
  readonly spec: BoardSpec;
  readonly profile?: 'dev' | 'standalone';
  readonly scheduler?: 'causal' | 'lockstep';
  readonly untilNs: number;
  readonly expect: readonly string[];
  readonly measure: readonly string[];
  readonly stopWhenMet: boolean;
}

export interface RunOutcome {
  readonly index: number;
  readonly params: Params;
  readonly seed: number;
  readonly ok: boolean;
  /** An error of the run itself (bad rule, missing firmware, internal error), not a failed rule. */
  readonly error?: string;
  readonly failures: readonly string[];
  readonly metrics: Readonly<Record<string, number | string>>;
  readonly emuNs: number;
  readonly realMs: number;
  /** What the variation mode drew (log of §6.8). */
  readonly drawn: readonly string[];
  readonly profile: string;
  /** The part of every chip, `id=PART` (M23: boards of several parts, `--param part=…`). */
  readonly parts: readonly string[];
}

const elfCache = new Map<string, Uint8Array>();
function elf(path: string): Uint8Array {
  let b = elfCache.get(path);
  if (!b) elfCache.set(path, (b = new Uint8Array(readFileSync(path))));
  return b;
}

const now = (): number => Number(process.hrtime.bigint()) / 1e6;

export function taskBoardData(task: RunTask): BoardSpec {
  return { ...task.spec, seed: task.seed, ...(task.profile !== undefined ? { profile: task.profile } : {}), ...(task.scheduler !== undefined ? { scheduler: task.scheduler } : {}) };
}

/** `id=PART` of every chip of the board. */
function partsOf(board: Board): string[] {
  return board.chips.map((c) => `${c.config.chipId}=${c.part.name}`);
}

export function formatDrawn(board: Board): string[] {
  return board.drawn.map((d) => {
    const fmt = (n: number): string => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
    const pct = (d.hsiDeviationPpm / 10_000).toFixed(2);
    const hse = d.hseHz !== undefined ? `, HSE ${fmt(d.hseHz)} Hz (${d.hseDeviationPpm! >= 0 ? '+' : ''}${d.hseDeviationPpm} ppm)` : '';
    return `${d.chipId}: HSI ${fmt(d.hsiHz)} Hz (${d.hsiDeviationPpm >= 0 ? '+' : ''}${pct} %), LSI ${fmt(d.lsiHz)} Hz (${d.lsiDeviationPpm >= 0 ? '+' : ''}${(d.lsiDeviationPpm / 10_000).toFixed(1)} %)${hse}${flashText(d)}, RAM pattern seed ${d.ramSeed}`;
  });
}

export function executeRun(task: RunTask): RunOutcome {
  const t0 = now();
  const spec = taskBoardData(task);
  const base = { index: task.index, params: task.params, seed: task.seed, profile: spec.profile ?? 'dev' };
  let board: Board | null = null;
  try {
    const rules = task.expect.map(parseRule);
    const metrics = task.measure.map(parseMetric);
    board = new Board(specToBoardConfig(spec));
    spec.chips.forEach((c, i) => {
      if (c.firmware !== undefined) board!.chips[i]!.loadFirmware(elf(c.firmware), c.firmware);
    });
    const watch = new RunWatch(board);
    const until = task.untilNs;
    const deadlines = [...new Set(rules.map(deadlineOf).filter((d) => d > 0 && d < until))].sort((a, b) => a - b);
    // values of variables at the deadline of their rule, and the first time a monitorable condition was met
    const captured = new Map<Rule, number>();
    const firstMet = new Map<object, number>();
    const monitors: Array<{ key: object; rule: Rule }> = [];
    for (const r of rules) if (monitorable(r)) monitors.push({ key: r, rule: r });
    for (const m of metrics) if (m.kind === 'first') monitors.push({ key: m, rule: m.rule });
    const allMonitorable = rules.length > 0 && rules.every((r) => monitorable(r) || r.kind === 'nofault' || r.kind === 'nohalt' || r.kind === 'nowatchdogreset' || r.kind === 'noerc' || r.kind === 'nowarning');

    while (board.timeNs < until) {
      let stop = until;
      for (const d of deadlines) if (d > board.timeNs && d < stop) stop = d;
      const r = board.runBatch(stop);
      watch.collect();
      if (r.reason === 'halted') {
        watch.halts.push({ chipId: r.chipId, timeNs: r.timeNs, reason: r.haltReason });
        break;
      }
      if (r.reason === 'timeRange') throw new Error(r.message);
      if (r.reason === 'held') break;
      for (const rule of rules) {
        if (rule.kind === 'var' && rule.atNs !== undefined && board.timeNs >= rule.atNs && !captured.has(rule)) captured.set(rule, watch.word(rule.chip, rule.symbol));
      }
      for (const m of monitors) {
        if (firstMet.has(m.key)) continue;
        const ev = evaluate(m.rule, watch, board.timeNs);
        if (ev.ok) firstMet.set(m.key, ev.metAtNs ?? board.timeNs);
      }
      if (task.stopWhenMet && allMonitorable && rules.every((rule) => (monitorable(rule) ? firstMet.has(rule) : true))) break;
    }
    watch.collect();
    const failures: string[] = [];
    for (const rule of rules) {
      let v = evaluate(rule, watch, board.timeNs);
      if (rule.kind === 'var' && captured.has(rule)) {
        const val = captured.get(rule)!;
        v = compare(val, rule.op, rule.value) ? { ok: true, message: `${rule.chip}.${rule.symbol} = ${val}` } : { ok: false, message: `${rule.chip}.${rule.symbol} = ${val} at ${rule.atNs} ns, expected ${rule.op} ${rule.value}` };
      }
      if (!v.ok) failures.push(v.message);
    }
    const out: Record<string, number | string> = {};
    for (const m of metrics) {
      switch (m.kind) {
        case 'var': out[`var:${m.chip}.${m.symbol}`] = watch.word(m.chip, m.symbol); break;
        case 'edges': out[`edges:${m.net}`] = watch.netEdges(m.net, board.timeNs); break;
        case 'first': out[`first:${JSON.stringify(m.rule)}`] = firstMet.get(m) ?? -1; break;
        case 'console-time': out[`console-time:${m.chip}:${m.text}`] = watch.consoleTimeOf(m.chip, m.text); break;
      }
    }
    return { ...base, ok: failures.length === 0, failures, metrics: out, emuNs: board.timeNs, realMs: now() - t0, drawn: formatDrawn(board), parts: partsOf(board) };
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    return { ...base, ok: false, error: message, failures: [e instanceof RuleError ? `rule: ${message}` : `error: ${message}`], metrics: {}, emuNs: board?.timeNs ?? 0, realMs: now() - t0, drawn: board ? formatDrawn(board) : [], parts: board ? partsOf(board) : [] };
  }
}
