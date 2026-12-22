// `emu run` / `emu sweep` (ZADANI.md §6.9): headless series and exploration of boards. See docs/CLI.md.
import { availableParallelism } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { USAGE, UsageError, parseArgs } from './args';
import { CALIBRATE_USAGE, parseCalibrateArgs, runCalibrate } from './calibrate';
import { openBoardSource } from './boardSource';
import { formatDuration } from './duration';
import { writeFailure, writeReport } from './report';
import { RuleError } from './rules';
import { buildTasks, runSeries } from './series';
import { loadTimingTables } from './timingTables';
import { unmeasuredParts, unmeasuredWarning } from './measured';

const out = (s: string): void => void process.stdout.write(s + '\n');
/** Warnings for people (stderr): the output for machines (stdout, --json, reports) stays as it is. */
const warn = (s: string): void => void process.stderr.write(s + '\n');

async function calibrate(argv: string[]): Promise<number> {
  const opts = parseCalibrateArgs(argv);
  if (opts.help) {
    out(CALIBRATE_USAGE);
    return 0;
  }
  // the prebuilt firmware of the repository, seen from the bundle (apps/cli/dist/emu.mjs)
  return runCalibrate(opts, { out, warn }, path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../firmware/prebuilt'));
}

async function main(argv: string[]): Promise<number> {
  if (argv[0] === 'calibrate') return calibrate(argv.slice(1));
  const opts = parseArgs(argv, availableParallelism());
  if (opts.help) {
    process.stdout.write(USAGE);
    return 0;
  }
  const source = await openBoardSource(opts.board);
  const plan = {
    source,
    params: opts.params,
    seeds: opts.seeds,
    ...(opts.sample !== undefined ? { sample: opts.sample } : {}),
    sampleSeed: opts.sampleSeed,
    ...(opts.profile !== undefined ? { profile: opts.profile } : {}),
    ...(opts.scheduler !== undefined ? { scheduler: opts.scheduler } : {}),
    ...(opts.timingTables !== undefined ? { timingTables: loadTimingTables(opts.timingTables) } : {}),
    untilNs: opts.untilNs,
    expect: opts.expect,
    measure: opts.measure,
    stopWhenMet: opts.stopWhenMet,
  };
  const { tasks, combos } = await buildTasks(plan);
  // a part that was not measured on a chip (CH32V00x) runs, with one warning (ZADANI.md §1.1, P33 a)
  const unmeasured = unmeasuredParts(tasks.map((t) => t.spec));
  if (unmeasured.length > 0) warn(unmeasuredWarning(unmeasured));
  if (!opts.quiet) out(`emu ${opts.command}: ${tasks.length} runs (${combos} combination${combos === 1 ? '' : 's'} × ${opts.seeds.length} seed${opts.seeds.length === 1 ? '' : 's'}), until ${formatDuration(opts.untilNs)}, jobs ${Math.min(opts.jobs, tasks.length)}`);
  const t0 = Date.now();
  const workerFile = new URL('./worker.mjs', import.meta.url);
  const results = await runSeries(tasks, opts.jobs, workerFile);
  // a board of parts other than the default one names them (M23): `parts A=CH32V003F4P6 B=CH32V006F8P7`
  const parts = (o: (typeof results)[number]): string => (o.parts.some((p) => !p.endsWith('=CH32V003F4P6')) ? ` parts ${o.parts.join(' ')}` : '');
  const label = (o: (typeof results)[number]): string => `${Object.entries(o.params).map(([k, v]) => `${k}=${v}`).join(' ')}${Object.keys(o.params).length > 0 ? ' ' : ''}seed=${o.seed}${parts(o)}`;
  let failed = 0;
  for (const o of results) {
    if (!o.ok) failed++;
    if (!opts.quiet || !o.ok) out(`${o.ok ? 'PASS' : o.error !== undefined ? 'ERROR' : 'FAIL'}  ${label(o)}  emu ${formatDuration(o.emuNs)}  real ${(o.realMs / 1000).toFixed(2)} s${o.ok ? '' : `\n      ${o.failures.join('\n      ')}`}`);
  }
  out(`${results.length} runs: ${results.length - failed} passed, ${failed} failed (${((Date.now() - t0) / 1000).toFixed(1)} s)`);
  if (opts.report !== undefined) {
    writeReport(opts.report, results);
    out(`report: ${opts.report}`);
  }
  if (failed > 0) {
    const dir = opts.failDir ?? (opts.report !== undefined ? path.join(path.dirname(opts.report), 'failures') : 'emu-failures');
    const here = fileURLToPath(import.meta.url);
    const emu = path.relative(process.cwd(), path.join(path.dirname(here), '..', 'bin', 'emu.mjs'));
    for (const o of results) {
      if (o.ok) continue;
      const sub = writeFailure(dir, tasks[o.index]!, o, emu);
      out(`failure ${o.index} (seed ${o.seed}): ${sub}`);
    }
    const first = results.find((o) => !o.ok)!;
    out(`repeat the first failure: see ${path.join(dir, `run${String(first.index).padStart(3, '0')}-seed${first.seed}`, 'repeat.md')}`);
  }
  return failed > 0 ? 1 : 0;
}

main(process.argv.slice(2)).then(
  (code) => {
    process.exitCode = code;
  },
  (e: unknown) => {
    const message = e instanceof Error ? e.message : String(e);
    process.stderr.write(`emu: ${message}\n`);
    if (e instanceof UsageError || e instanceof RuleError) process.stderr.write('\n' + (process.argv[2] === 'calibrate' ? CALIBRATE_USAGE : USAGE));
    process.exitCode = 2;
  },
);
