// A series of runs (ZADANI.md §6.9): the Cartesian product of the parameters, a deterministic sample of it, the seeds; the runs are
// independent and run in worker threads. The result of a series does not depend on `--jobs` or on the order of completion: the
// outcomes are sorted by the number of the task, every run is a pure function of its task.
import { Worker } from 'node:worker_threads';
import { draw } from '@ch32v003/core';
import type { BoardSource, ParamValue, Params } from './boardSource';
import { parseParamValue } from './boardSource';
import { executeRun } from './run';
import type { RunOutcome, RunTask } from './run';
import { applyTimingTables } from './timingTables';
import type { TimingTableOption } from './timingTables';

/** Cartesian product of the parameter lists, in the order of the options (the first varies slowest). */
export function combinations(params: ReadonlyArray<readonly [string, readonly string[]]>): Params[] {
  let out: Array<Record<string, ParamValue>> = [{}];
  for (const [name, values] of params) {
    const next: Array<Record<string, ParamValue>> = [];
    for (const base of out) for (const v of values) next.push({ ...base, [name]: parseParamValue(v) });
    out = next;
  }
  return out;
}

const PURPOSE_SAMPLE = 0x5a;

/** `k` of `total` indices chosen by the seed (partial Fisher–Yates over the stateless draw), in ascending order. */
export function sampleIndices(total: number, k: number, seed: number): number[] {
  if (k >= total) return Array.from({ length: total }, (_, i) => i);
  const idx = Array.from({ length: total }, (_, i) => i);
  for (let i = 0; i < k; i++) {
    const j = i + (draw(seed, 0, PURPOSE_SAMPLE, i) % (total - i));
    const t = idx[i]!;
    idx[i] = idx[j]!;
    idx[j] = t;
  }
  return idx.slice(0, k).sort((a, b) => a - b);
}

export interface SeriesPlan {
  readonly source: BoardSource;
  readonly params: ReadonlyArray<readonly [string, readonly string[]]>;
  readonly seeds: readonly number[];
  readonly sample?: number;
  readonly sampleSeed: number;
  readonly profile?: 'dev' | 'standalone';
  readonly scheduler?: 'causal' | 'lockstep';
  readonly timingTables?: readonly TimingTableOption[];
  readonly untilNs: number;
  readonly expect: readonly string[];
  readonly measure: readonly string[];
  readonly stopWhenMet: boolean;
}

export async function buildTasks(plan: SeriesPlan): Promise<{ tasks: RunTask[]; combos: number }> {
  let combos = combinations(plan.params);
  const total = combos.length;
  if (plan.sample !== undefined) combos = sampleIndices(total, plan.sample, plan.sampleSeed).map((i) => combos[i]!);
  const tasks: RunTask[] = [];
  for (const params of combos) {
    const spec = applyTimingTables(await plan.source.instantiate(params), plan.timingTables ?? []);
    for (const seed of plan.seeds) {
      tasks.push({
        index: tasks.length,
        params,
        seed,
        spec,
        ...(plan.profile !== undefined ? { profile: plan.profile } : {}),
        ...(plan.scheduler !== undefined ? { scheduler: plan.scheduler } : {}),
        untilNs: plan.untilNs,
        expect: plan.expect,
        measure: plan.measure,
        stopWhenMet: plan.stopWhenMet,
      });
    }
  }
  return { tasks, combos: combos.length };
}

/**
 * Run the tasks with `jobs` workers (1 = in this thread). `workerFile` is the bundled worker (`dist/worker.mjs`).
 * `onResult` is called as the runs finish; the returned list is in the order of the tasks.
 */
export async function runSeries(tasks: readonly RunTask[], jobs: number, workerFile: URL | string | null, onResult?: (o: RunOutcome) => void): Promise<RunOutcome[]> {
  const results: RunOutcome[] = new Array<RunOutcome>(tasks.length);
  if (jobs <= 1 || tasks.length <= 1 || workerFile === null) {
    for (const t of tasks) {
      const o = executeRun(t);
      results[t.index] = o;
      onResult?.(o);
    }
    return results;
  }
  let next = 0;
  let done = 0;
  const workers: Worker[] = [];
  await new Promise<void>((resolve, reject) => {
    const n = Math.min(jobs, tasks.length);
    const feed = (w: Worker): void => {
      if (next < tasks.length) w.postMessage(tasks[next++]);
      else void w.terminate();
    };
    for (let k = 0; k < n; k++) {
      const w = new Worker(workerFile);
      workers.push(w);
      w.on('message', (o: RunOutcome) => {
        results[o.index] = o;
        onResult?.(o);
        if (++done === tasks.length) resolve();
        else feed(w);
      });
      w.on('error', reject);
      feed(w);
    }
  });
  await Promise.all(workers.map((w) => w.terminate()));
  return results;
}
