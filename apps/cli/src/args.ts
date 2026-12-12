// Command line of `emu run` / `emu sweep` (ZADANI.md §6.9). No dependency: the options are few.
import { parseDuration } from './duration';

export interface CliOptions {
  readonly command: 'run' | 'sweep';
  readonly board: string;
  /** `--param name=v1,v2,…` (sweep: all values; run: exactly one). Order of the parameters is the order on the command line. */
  readonly params: ReadonlyArray<readonly [string, readonly string[]]>;
  readonly profile?: 'dev' | 'standalone';
  /** `causal` (default of the board) or `lockstep` (the reference, slower). */
  readonly scheduler?: 'causal' | 'lockstep';
  readonly seeds: readonly number[];
  readonly untilNs: number;
  readonly expect: readonly string[];
  readonly measure: readonly string[];
  readonly jobs: number;
  /** `--timing-table [chip=]<file|id>` (§5.11.6). */
  readonly timingTables?: readonly string[];
  readonly report?: string;
  /** Directory for the artifacts of failed runs (default: next to the report, or `emu-failures`). */
  readonly failDir?: string;
  readonly sample?: number;
  readonly sampleSeed: number;
  /** Stop a run as soon as every expectation is met. */
  readonly stopWhenMet: boolean;
  readonly quiet: boolean;
  readonly help: boolean;
}

export class UsageError extends Error {}

export const USAGE = `emu run|sweep --board <board.json|gen.mjs> [options]   (ZADANI.md §6.9, docs/CLI.md)

  --board <file>          board.json, or a generator gen.mjs exporting (params) => board
  --param name=v[,v…]     parameter of the generator (repeat); sweep: Cartesian product of the lists
  --profile dev|standalone
  --scheduler causal|lockstep   scheduler of the board (default: the board's, else causal); same result, lockstep is the slow reference
  --seeds 1..100          board seeds: 5, 1,4,9 or 1..100 (default 1)
  --until 50ms            emulated time of a run (ns, us, ms, s; default 100ms)
  --expect <rule>         pass/fail rule (repeat), see docs/CLI.md: console:, uart:, var:, net:, edges:, nofault, nohalt, nowatchdogreset, nowarning
  --measure <metric>      metric for the report (repeat): var:, edges:, first:, console-time:
  --jobs N                parallel runs in worker threads (default: number of cores)
  --report <file.csv|.json>   one row per run
  --fail-dir <dir>        board.json and the repeat command of every failed run (default: next to the report)
  --sample K [--sample-seed S]   sweep: K combinations chosen deterministically by the seed
  --stop-when-met         end a run as soon as all rules are met
  --timing-table [chip=]<file|id>   another timing table (§5.11.6): for every chip of its core, or for one chip (repeat)
  --quiet                 summary only

emu calibrate --part <part>   measure the timing table of your chip (emu calibrate --help)
`;

function takeList(v: string): string[] {
  return v.split(',').map((x) => x.trim()).filter((x) => x.length > 0);
}

/** `5`, `1,4,9`, `1..100` (inclusive). */
export function parseSeeds(text: string): number[] {
  const out: number[] = [];
  for (const part of takeList(text)) {
    const r = /^(-?\d+)\.\.(-?\d+)$/.exec(part);
    if (r) {
      const a = Number(r[1]);
      const b = Number(r[2]);
      if (b < a || b - a > 1_000_000) throw new UsageError(`seeds "${part}": the range is empty or too long`);
      for (let s = a; s <= b; s++) out.push(s);
    } else if (/^-?\d+$/.test(part)) out.push(Number(part));
    else throw new UsageError(`seeds "${part}": expected a number, a list 1,4,9 or a range 1..100`);
  }
  if (out.length === 0) throw new UsageError('--seeds is empty');
  return out;
}

export function parseArgs(argv: readonly string[], cores: number): CliOptions {
  const [command, ...rest] = argv;
  if (command === undefined || command === '--help' || command === '-h' || command === 'help') {
    return { command: 'run', board: '', params: [], seeds: [1], untilNs: 0, expect: [], measure: [], jobs: 1, sampleSeed: 0, stopWhenMet: false, quiet: false, help: true };
  }
  if (command !== 'run' && command !== 'sweep') throw new UsageError(`unknown command "${command}" (run, sweep, calibrate)`);
  const o = { board: '', params: [] as Array<[string, string[]]>, seeds: [1], untilNs: 100_000_000, expect: [] as string[], measure: [] as string[], jobs: Math.max(1, cores), sampleSeed: 0, stopWhenMet: false, quiet: false } as {
    board: string; params: Array<[string, string[]]>; profile?: 'dev' | 'standalone'; scheduler?: 'causal' | 'lockstep'; seeds: number[]; untilNs: number; expect: string[]; measure: string[]; jobs: number;
    report?: string; failDir?: string; sample?: number; sampleSeed: number; stopWhenMet: boolean; quiet: boolean; timingTables?: string[];
  };
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i]!;
    const value = (): string => {
      const v = rest[++i];
      if (v === undefined) throw new UsageError(`${a} needs a value`);
      return v;
    };
    switch (a) {
      case '--board': o.board = value(); break;
      case '--param': {
        const v = value();
        const eq = v.indexOf('=');
        if (eq <= 0) throw new UsageError(`--param ${v}: expected name=value`);
        const name = v.slice(0, eq);
        if (o.params.some(([n]) => n === name)) throw new UsageError(`--param ${name} given twice`);
        o.params.push([name, takeList(v.slice(eq + 1))]);
        break;
      }
      case '--profile': {
        const v = value();
        if (v !== 'dev' && v !== 'standalone') throw new UsageError('--profile must be dev or standalone');
        o.profile = v;
        break;
      }
      case '--scheduler': {
        const v = value();
        if (v !== 'causal' && v !== 'lockstep') throw new UsageError('--scheduler must be causal or lockstep');
        o.scheduler = v;
        break;
      }
      case '--seeds': o.seeds = parseSeeds(value()); break;
      case '--until': o.untilNs = parseDuration(value()); break;
      case '--expect': o.expect.push(value()); break;
      case '--measure': o.measure.push(value()); break;
      case '--jobs': {
        const n = Number(value());
        if (!Number.isInteger(n) || n < 1) throw new UsageError('--jobs must be a positive integer');
        o.jobs = n;
        break;
      }
      case '--timing-table': (o.timingTables ??= []).push(value()); break;
      case '--report': o.report = value(); break;
      case '--fail-dir': o.failDir = value(); break;
      case '--sample': {
        const n = Number(value());
        if (!Number.isInteger(n) || n < 1) throw new UsageError('--sample must be a positive integer');
        o.sample = n;
        break;
      }
      case '--sample-seed': o.sampleSeed = Number(value()); break;
      case '--stop-when-met': o.stopWhenMet = true; break;
      case '--quiet': o.quiet = true; break;
      case '--help': case '-h': return { ...o, command, seeds: o.seeds, help: true };
      default: throw new UsageError(`unknown option "${a}"`);
    }
  }
  if (o.board === '') throw new UsageError('--board is required');
  if (command === 'run') {
    for (const [n, v] of o.params) if (v.length !== 1) throw new UsageError(`--param ${n}: "run" takes one value (use "sweep" for a list)`);
  }
  if (o.sample !== undefined && command !== 'sweep') throw new UsageError('--sample belongs to "sweep"');
  return { ...o, command, help: false };
}
