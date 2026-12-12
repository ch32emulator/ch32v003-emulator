// Report of a series (CSV or JSON, one row per run) and the artifacts of the failures (ZADANI.md §6.9): the board.json of the
// run and the exact commands to repeat it in the CLI, in the UI and with GDB.
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { BoardSpec } from '@ch32v003/core';
import { relativizeBoard } from './boardSource';
import { formatDuration } from './duration';
import { taskBoardData } from './run';
import type { RunOutcome, RunTask } from './run';

function csvCell(v: unknown): string {
  const s = v === undefined || v === null ? '' : String(v);
  return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function reportRows(outcomes: readonly RunOutcome[]): Array<Record<string, string | number>> {
  return outcomes.map((o) => ({
    run: o.index,
    seed: o.seed,
    ...Object.fromEntries(Object.entries(o.params).map(([k, v]) => [`param.${k}`, v])),
    profile: o.profile,
    parts: o.parts.join(' '),
    result: o.ok ? 'pass' : o.error !== undefined ? 'error' : 'fail',
    failures: o.failures.join(' | '),
    ...o.metrics,
    emu_ns: o.emuNs,
    real_ms: Math.round(o.realMs * 10) / 10,
  }));
}

export function writeReport(file: string, outcomes: readonly RunOutcome[]): void {
  mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
  if (file.endsWith('.json')) {
    writeFileSync(file, JSON.stringify(outcomes.map((o) => ({ ...o, params: { ...o.params } })), null, 2) + '\n');
    return;
  }
  const rows = reportRows(outcomes);
  const columns: string[] = [];
  for (const r of rows) for (const k of Object.keys(r)) if (!columns.includes(k)) columns.push(k);
  const lines = [columns.map(csvCell).join(',')];
  for (const r of rows) lines.push(columns.map((c) => csvCell(r[c])).join(','));
  writeFileSync(file, lines.join('\n') + '\n');
}

/** One argument of a command the user pastes into a shell. Double quotes are read the same by bash, PowerShell and cmd.exe; a text they would change there (`$`, `` ` ``,
 *  `\`, `!`, `"`) takes the single quotes of a POSIX shell. A comma is quoted, PowerShell makes a list of it. */
export function shellArg(s: string): string {
  if (/^[A-Za-z0-9_./:@=+-]+$/.test(s)) return s;
  return /["$`\\!]/.test(s) ? `'${s.replace(/'/g, `'\\''`)}'` : `"${s}"`;
}

/** A path in such a command: with `/`, which Node takes on Windows too (`\` is an escape in bash). */
export function pathArg(p: string): string {
  return shellArg(p.split(path.sep).join('/'));
}

/** The files of one failure: `<dir>/run<N>-seed<S>/board.json` and `repeat.md`. Returns the directory. */
export function writeFailure(dir: string, task: RunTask, outcome: RunOutcome, emuScript: string): string {
  const sub = path.join(dir, `run${String(task.index).padStart(3, '0')}-seed${task.seed}`);
  mkdirSync(sub, { recursive: true });
  const data: BoardSpec = relativizeBoard(taskBoardData(task), sub);
  writeFileSync(path.join(sub, 'board.json'), JSON.stringify(data, null, 2) + '\n');
  const rules = task.expect.map((e) => `--expect ${shellArg(e)}`);
  const measures = task.measure.map((e) => `--measure ${shellArg(e)}`);
  // joined argument by argument: the spaces inside a quoted argument stay as they are
  const cli = [
    `node ${pathArg(emuScript)} run --board ${pathArg(path.join(sub, 'board.json'))} --seeds ${task.seed} --until ${formatDuration(task.untilNs)}`,
    ...(task.profile ? [`--profile ${task.profile}`] : []),
    ...(task.scheduler ? [`--scheduler ${task.scheduler}`] : []),
    ...rules,
    ...measures,
  ].join(' ');
  const lines = [
    `# Failed run ${task.index}, seed ${task.seed}`,
    '',
    ...outcome.failures.map((f) => `- ${f}`),
    '',
    ...(outcome.drawn.length > 0 ? ['Drawn values (variation mode):', ...outcome.drawn.map((d) => `- ${d}`), ''] : []),
    '## Repeat in the CLI (the same failure)',
    '',
    '```bash',
    cli,
    '```',
    '',
    '## Open in the UI and debug with GDB',
    '',
    '1. Start the application (`pnpm dev`) and choose **Open board…** → this `board.json` (seed, profile and the variations are inside).',
    '2. The board starts with the same seed: the same drawn values and the same failure. Attach GDB to the chips on the ports of the file',
    '   (default 3333 + the index of the chip), see docs/GDB.md, "From a failure of apps/cli to the UI and GDB".',
    '',
  ];
  writeFileSync(path.join(sub, 'repeat.md'), lines.join('\n'));
  return sub;
}
