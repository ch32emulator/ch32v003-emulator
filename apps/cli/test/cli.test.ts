// M8 step 4: `apps/cli` (ZADANI.md §6.9, §13): series, exploration of combinations, rules, determinism independent of --jobs.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { drawHsiHz, drawLsiHz } from '@ch32v003/core';
import { UsageError, parseArgs, parseSeeds } from '../src/args';
import { openBoardSource } from '../src/boardSource';
import { formatDuration, parseDuration } from '../src/duration';
import { pathArg, reportRows, shellArg } from '../src/report';
import { executeRun } from '../src/run';
import type { RunOutcome, RunTask } from '../src/run';
import { RuleError, parseMetric, parseRule } from '../src/rules';
import { buildTasks, combinations, runSeries, sampleIndices } from '../src/series';
import { isMeasuredPart, unmeasuredParts } from '../src/measured';
import type { SeriesPlan } from '../src/series';
import { buildCli } from '../scripts/build.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const boards = path.resolve(here, '../../../docs/boards');
const emuBin = path.resolve(here, '../bin/emu.mjs');
let dist: string;
let worker: URL;

beforeAll(async () => {
  dist = mkdtempSync(path.join(tmpdir(), 'emu-cli-test-'));
  await buildCli(dist);
  worker = pathToFileURL(path.join(dist, 'worker.mjs'));
});
afterAll(() => rmSync(dist, { recursive: true, force: true }));

async function plan(file: string, over: Partial<SeriesPlan> = {}): Promise<SeriesPlan> {
  return { source: await openBoardSource(path.join(boards, file)), params: [], seeds: [1], sampleSeed: 0, untilNs: 10_000_000, expect: [], measure: [], stopWhenMet: false, ...over };
}

/** What must not depend on --jobs: everything except the real time. */
const stable = (o: RunOutcome): unknown => ({ ...o, realMs: 0 });

describe('command line', () => {
  it('times, seeds, options', () => {
    expect(parseDuration('1500ns')).toBe(1500);
    expect(parseDuration('20us')).toBe(20_000);
    expect(parseDuration('50ms')).toBe(50_000_000);
    expect(parseDuration('2s')).toBe(2_000_000_000);
    // minutes: `emu calibrate --timeout 3m` as its help and docs/CALIBRATION.md say (found on the chip, U3 2026-12-19)
    expect(parseDuration('3m')).toBe(180_000_000_000);
    expect(parseDuration('1.5m')).toBe(90_000_000_000);
    expect(parseDuration('7')).toBe(7_000_000);
    expect(formatDuration(50_000_000)).toBe('50ms');
    expect(() => parseDuration('soon')).toThrow(/not a time/);
    expect(parseSeeds('1..4')).toEqual([1, 2, 3, 4]);
    expect(parseSeeds('5,9,2')).toEqual([5, 9, 2]);
    expect(() => parseSeeds('4..1')).toThrow(UsageError);
    const o = parseArgs(['sweep', '--board', 'b.mjs', '--param', 'n=2,5,10', '--param', 'fw=a.elf,b.elf', '--seeds', '1..3', '--until', '20ms', '--expect', 'nofault', '--jobs', '3', '--sample', '4'], 8);
    expect(o).toMatchObject({ command: 'sweep', board: 'b.mjs', seeds: [1, 2, 3], untilNs: 20_000_000, jobs: 3, sample: 4 });
    expect(o.params).toEqual([['n', ['2', '5', '10']], ['fw', ['a.elf', 'b.elf']]]);
    expect(() => parseArgs(['run', '--board', 'b', '--param', 'n=2,3'], 4)).toThrow(/takes one value/);
    expect(() => parseArgs(['run'], 4)).toThrow(/--board is required/);
    expect(() => parseArgs(['fly'], 4)).toThrow(/unknown command/);
    expect(parseArgs(['run', '--board', 'x'], 6).jobs).toBe(6);
  });

  it('rules and metrics are parsed; a mistake is a clear error', () => {
    expect(parseRule('var:A.g_done==1')).toEqual({ kind: 'var', chip: 'A', symbol: 'g_done', op: '==', value: 1 });
    expect(parseRule('var:A.cnt>=10@5ms')).toEqual({ kind: 'var', chip: 'A', symbol: 'cnt', op: '>=', value: 10, atNs: 5_000_000 });
    expect(parseRule('console:A:A: done ok=5@20ms')).toEqual({ kind: 'console', chip: 'A', text: 'A: done ok=5', atNs: 20_000_000 });
    expect(parseRule('console:A:mail@home')).toMatchObject({ text: 'mail@home' });
    expect(parseRule('uart:c0:PD5:115200:Count')).toMatchObject({ kind: 'uart', baud: 115200, text: 'Count' });
    expect(parseRule('net:LED=1@100ms')).toEqual({ kind: 'net', net: 'LED', level: 1, atNs: 100_000_000 });
    expect(parseRule('edges:LED>=4')).toEqual({ kind: 'edges', net: 'LED', op: '>=', value: 4 });
    expect(parseRule('nowarning:A-015')).toEqual({ kind: 'nowarning', id: 'A-015' });
    expect(parseMetric('first:console:A:ok')).toMatchObject({ kind: 'first' });
    for (const bad of ['var:A.x', 'net:LED=1', 'laser:1', 'console:A', 'var:x==1']) expect(() => parseRule(bad)).toThrow(RuleError);
  });
});

describe('exploration of combinations', () => {
  it('the Cartesian product, in the order of the options', () => {
    const c = combinations([['n', ['2', '5']], ['fw', ['a.elf', 'b.elf']]]);
    expect(c).toEqual([{ n: 2, fw: 'a.elf' }, { n: 2, fw: 'b.elf' }, { n: 5, fw: 'a.elf' }, { n: 5, fw: 'b.elf' }]);
  });

  it('--sample with the same seed chooses the same combinations, another seed (usually) others', () => {
    const a = sampleIndices(60, 7, 11);
    expect(a).toEqual(sampleIndices(60, 7, 11));
    expect(new Set(a).size).toBe(7);
    expect(a).toEqual([...a].sort((x, y) => x - y));
    expect(sampleIndices(60, 7, 12)).not.toEqual(a);
    expect(sampleIndices(5, 9, 1)).toEqual([0, 1, 2, 3, 4]);
  });

  it('uart_ring through the generator with --param n=2,5,10,20: every ring finds its size and finishes', async () => {
    const p = await plan('uart-ring.gen.mjs', {
      params: [['n', ['2', '5', '10', '20']]],
      seeds: [1],
      untilNs: 45_000_000,
      expect: ['var:c0.g_done==1', 'var:c0.g_rounds==3', 'nofault'],
      measure: ['var:c0.g_chips'],
      profile: 'standalone',
    });
    const { tasks, combos } = await buildTasks(p);
    expect(combos).toBe(4);
    const res = await runSeries(tasks, 4, worker);
    expect(res.map((o) => o.ok)).toEqual([true, true, true, true]);
    expect(res.map((o) => o.metrics['var:c0.g_chips'])).toEqual([2, 5, 10, 20]);
    expect(res.map((o) => o.params['n'])).toEqual([2, 5, 10, 20]);
  });

  it('I2C bus with one master and 10 slave chips (M13, docs/boards/i2c-bus.gen.mjs): every slave answers with what was written', async () => {
    const p = await plan('i2c-bus.gen.mjs', {
      params: [['n', ['10']]],
      seeds: [1],
      untilNs: 60_000_000,
      expect: ['var:m.g_done==1', 'var:m.g_found==10', 'var:m.g_ok==10', 'nofault'],
      measure: ['var:m.g_found'],
      profile: 'standalone',
    });
    const { tasks } = await buildTasks(p);
    const res = await runSeries(tasks, 1, null);
    expect(res[0]!.ok).toBe(true);
    expect(res[0]!.metrics['var:m.g_found']).toBe(10);
  }, 300_000);
});

describe('rule noerc (M20)', () => {
  it('two outputs on the shared pin 8 of a CH32V003J4M6 fail with the explanation; the board without a conflict passes', async () => {
    const run = async (board: string): ReturnType<typeof runSeries> => runSeries((await buildTasks(await plan(board, { seeds: [1], untilNs: 20_000_000, expect: ['noerc'] }))).tasks, 1, null);
    const bad = (await run('j4m6-conflict.json'))[0]!;
    expect(bad.ok).toBe(false);
    expect(bad.failures.join()).toContain('ERC-002 chip0: pin 8 of the package SOP8 of the CH32V003J4M6 is PD1 + PD4 + PD5');
    expect((await run('j4m6-shared-pins.json'))[0]!.ok).toBe(true);
  }, 60_000);
});

describe('rule nowatchdogreset (M14)', () => {
  it('a firmware that feeds the IWDG with a 1 ms margin fails exactly for the seeds whose HSI is too slow for their LSI (variation mode, firmware/wdg_margin)', async () => {
    const seeds = Array.from({ length: 100 }, (_, i) => i + 1);
    const p = await plan('wdg-margin.json', { seeds, untilNs: 300_000_000, expect: ['nowatchdogreset'], measure: ['var:c0.g_loops'] });
    const { tasks } = await buildTasks(p);
    const res = await runSeries(tasks, 4, worker);
    // the program waits 99 ms by its HSI, the watchdog times out after 3200 · 4 cycles of the LSI (100 ms at 128 kHz; P11 a: the LSI is drawn as well): what is left in ms
    const margin = (seed: number): number => 12_800_000 / drawLsiHz(seed, 0) - (99 * 24_000_000) / drawHsiHz(seed, 0, 'room', 24_000_000);
    const failing = res.filter((o) => !o.ok).map((o) => o.seed);
    // (aside: a few µs of the loop, the 3 edges of the LSI until a feed is in force and the part of a turn of the prescaler behind it, docs/PWR.md: up to 0.06 ms)
    const expectedFail = seeds.filter((s) => margin(s) < -0.02);
    const expectedPass = seeds.filter((s) => margin(s) > 0.07);
    expect(expectedFail.length).toBeGreaterThan(20);
    expect(expectedPass.length).toBeGreaterThan(40);
    expect(expectedFail.length + expectedPass.length).toBeGreaterThan(95);
    for (const s of expectedFail) expect(failing).toContain(s);
    for (const s of expectedPass) expect(failing).not.toContain(s);
    // the verdict names the cause
    const bad = res.find((o) => !o.ok)!;
    expect(JSON.stringify(bad)).toMatch(/reset by a watchdog/);
  }, 300_000);
});

describe('the result of a series does not depend on --jobs', () => {
  it('seeds of uart_ping: --jobs 1 and --jobs 4 give identical outcomes (drawn values, metrics, verdicts)', async () => {
    const p = await plan('uart-ping.json', { seeds: [1, 2, 3, 4, 5, 6], untilNs: 10_000_000, expect: ['var:A.g_ok==5'], measure: ['var:B.g_ok', 'edges:AB'] });
    const { tasks } = await buildTasks(p);
    const one = await runSeries(tasks, 1, null);
    const many = await runSeries(tasks, 4, worker);
    expect(many.map(stable)).toEqual(one.map(stable));
    expect(one.every((o) => o.ok)).toBe(true);
    expect(new Set(one.map((o) => o.drawn.join('|'))).size).toBe(6); // the seeds do change the drawn clocks
  });

  it('--sample picks the same combinations for the same seed', async () => {
    const mk = (seed: number) => plan('uart-ring.gen.mjs', { params: [['n', ['2', '3', '4', '5', '6', '7', '8']]], sample: 3, sampleSeed: seed, untilNs: 1_000_000 });
    const a = (await buildTasks(await mk(5))).tasks.map((t) => t.params['n']);
    const b = (await buildTasks(await mk(5))).tasks.map((t) => t.params['n']);
    expect(a).toEqual(b);
    expect(a).toHaveLength(3);
  });
});

describe('scheduler of the board', () => {
  it('--scheduler lockstep and causal give the same outcomes (metrics, drawn values, verdicts)', async () => {
    const mk = (scheduler: 'causal' | 'lockstep') => plan('uart-ping.json', { seeds: [1, 2, 3], untilNs: 10_000_000, expect: ['var:A.g_ok==5'], measure: ['var:B.g_ok', 'edges:AB', 'edges:BA'], scheduler });
    const a = await runSeries((await buildTasks(await mk('lockstep'))).tasks, 1, null);
    const b = await runSeries((await buildTasks(await mk('causal'))).tasks, 1, null);
    expect(b.map(stable)).toEqual(a.map(stable));
    expect(parseArgs(['run', '--board', 'x', '--scheduler', 'lockstep'], 1).scheduler).toBe('lockstep');
    expect(() => parseArgs(['run', '--board', 'x', '--scheduler', 'warp'], 1)).toThrow(/causal or lockstep/);
  });
});

describe('race_demo: a failure that shows for some seeds', () => {
  const rules = ['var:chip0.g_done==1', 'var:chip0.g_lost==0'];

  it('among 100 seeds at least one fails and not all; repeating a seed gives the same failure; the failure can be repeated from its board.json', async () => {
    const p = await plan('race-demo.json', { seeds: Array.from({ length: 100 }, (_, i) => i + 1), untilNs: 4_000_000, expect: rules });
    const { tasks } = await buildTasks(p);
    const res = await runSeries(tasks, 4, worker);
    const failed = res.filter((o) => !o.ok);
    expect(failed.length).toBeGreaterThanOrEqual(1);
    expect(failed.length).toBeLessThan(100);
    const first = failed[0]!;
    expect(first.failures[0]).toMatch(/chip0\.g_lost = \d+, expected == 0/);
    // the same seed again: the same failure, bit for bit
    const again = executeRun(tasks[first.index]!);
    expect(stable(again)).toEqual(stable(first));
    // the passing seeds pass again
    const good = res.find((o) => o.ok)!;
    expect(executeRun(tasks[good.index]!).ok).toBe(true);
  });

  it('the arguments of the repeat command are quoted for bash, PowerShell and cmd.exe', () => {
    expect(shellArg('var:chip0.g_lost==0')).toBe('var:chip0.g_lost==0');
    expect(shellArg('edges:LED>=2')).toBe('"edges:LED>=2"');
    expect(shellArg('console:ok, done')).toBe('"console:ok, done"');
    expect(shellArg('console:5 $')).toBe("'console:5 $'");
    expect(pathArg(path.join('My Documents', 'board.json'))).toBe('"My Documents/board.json"');
  });

  it('the CLI writes the report and, for every failure, board.json and repeat.md; the repeat command fails the same way', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'emu-fail-'));
    try {
      const r = spawnSync('node', [emuBin, 'run', '--board', path.join(boards, 'race-demo.json'), '--seeds', '1..20', '--until', '4ms', '--expect', rules[0]!, '--expect', rules[1]!, '--jobs', '2', '--report', path.join(dir, 'out.csv'), '--quiet'], { encoding: 'utf8' });
      expect(r.status).toBe(1);
      expect(r.stdout).toMatch(/20 runs: \d+ passed, \d+ failed/);
      const csv = readFileSync(path.join(dir, 'out.csv'), 'utf8').split('\n');
      expect(csv[0]).toBe('run,seed,profile,parts,result,failures,emu_ns,real_ms');
      expect(csv.length).toBe(22);
      const m = /failure (\d+) \(seed (\d+)\): (.+)/.exec(r.stdout)!;
      const sub = m[3]!;
      expect(existsSync(path.join(sub, 'board.json'))).toBe(true);
      const repeat = readFileSync(path.join(sub, 'repeat.md'), 'utf8');
      expect(repeat).toContain('## Repeat in the CLI');
      expect(repeat).toContain('Open board');
      // the command as it stands in the file, run by the shell of the system (sh, on Windows cmd.exe)
      const cmd = /```bash\n(node .+)\n```/.exec(repeat)![1]!;
      expect(cmd).not.toContain('\\');
      const again = spawnSync(cmd, { shell: true, encoding: 'utf8' });
      expect(again.status, again.stderr + again.stdout).toBe(1);
      expect(again.stdout).toMatch(/chip0\.g_lost = \d+, expected == 0/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('the other boards of the milestone in profile standalone', () => {
  it('blink: all 100 seeds pass (the chip runs on an HSI drawn from the datasheet range and still blinks)', async () => {
    const p = await plan('blink-standalone.json', { seeds: Array.from({ length: 100 }, (_, i) => i + 1), untilNs: 300_000_000, expect: ['edges:LED>=2', 'nofault', 'nohalt'] });
    const { tasks } = await buildTasks(p);
    const res = await runSeries(tasks, 4, worker);
    expect(res.filter((o) => !o.ok).map((o) => `${o.seed}: ${o.failures.join('; ')}`)).toEqual([]);
  });

  it('uart_ping: all 100 seeds pass although the HSI of the chips differs by up to ±1.6 %', async () => {
    const p = await plan('uart-ping.json', { seeds: Array.from({ length: 100 }, (_, i) => i + 1), untilNs: 12_000_000, expect: ['var:A.g_ok==5', 'var:A.g_err==0', 'nofault', 'nohalt'], measure: ['first:var:A.g_done==1'] });
    const { tasks } = await buildTasks(p);
    const res = await runSeries(tasks, 4, worker);
    expect(res.filter((o) => !o.ok).map((o) => `${o.seed}: ${o.failures.join('; ')}`)).toEqual([]);
    const firsts = res.map((o) => Number(o.metrics[`first:${JSON.stringify(parseRule('var:A.g_done==1'))}`]));
    expect(firsts.every((t) => t > 0 && t < 12_000_000)).toBe(true);
    console.log(`uart_ping (standalone, 100 seeds): done at ${Math.min(...firsts) / 1e6}…${Math.max(...firsts) / 1e6} ms of emulated time`);
  });
});

describe('exit codes', () => {
  it('0 when all runs pass, 1 on a failed rule, 2 on a mistake of the command line', () => {
    const base = ['run', '--board', path.join(boards, 'uart-ping.json'), '--until', '12ms', '--quiet'];
    expect(spawnSync('node', [emuBin, ...base, '--expect', 'var:A.g_ok==5'], { encoding: 'utf8' }).status).toBe(0);
    expect(spawnSync('node', [emuBin, ...base, '--expect', 'var:A.g_ok==6', '--fail-dir', path.join(tmpdir(), 'emu-fail-x')], { encoding: 'utf8' }).status).toBe(1);
    const bad = spawnSync('node', [emuBin, 'run', '--bogus'], { encoding: 'utf8' });
    expect(bad.status).toBe(2);
    expect(bad.stderr).toContain('unknown option');
    rmSync(path.join(tmpdir(), 'emu-fail-x'), { recursive: true, force: true });
  });
});

export type { RunTask };

describe('parts of a board (M23, docs/boards/mixed-ping.gen.mjs)', () => {
  it('--param part=… over two parts (CH32V003 and CH32V006): every run passes, the outcomes name the parts, --jobs 1 and --jobs 4 give identical outcomes', async () => {
    const p = await plan('mixed-ping.gen.mjs', { params: [['part', ['CH32V003F4P6', 'CH32V006F8P7']]], seeds: [1, 2, 3], untilNs: 20_000_000, expect: ['var:A.g_ok==5', 'var:B.g_ok==5', 'noerc'], measure: ['edges:AB'] });
    const { tasks, combos } = await buildTasks(p);
    expect(combos).toBe(2);
    expect(tasks).toHaveLength(6);
    const one = await runSeries(tasks, 1, null);
    const many = await runSeries(tasks, 4, worker);
    expect(many.map(stable)).toEqual(one.map(stable));
    expect(one.every((o) => o.ok), one.map((o) => o.failures.join()).join()).toBe(true);
    expect(new Set(one.map((o) => o.parts.join(' ')))).toEqual(new Set(['A=CH32V003F4P6 B=CH32V003F4P6', 'A=CH32V003F4P6 B=CH32V006F8P7']));
    // the traffic is the same bytes on both: the same number of edges on the wire A → B
    const edges = (part: string): number[] => one.filter((o) => o.params['part'] === part).map((o) => o.metrics['edges:AB'] as number);
    expect(edges('CH32V006F8P7')).toEqual(edges('CH32V003F4P6'));
  }, 240_000);

  it('the report has a column with the parts; a supply of 5 V on the CH32V003 against the CH32V006 fails noerc with ERC-008 and ERC-005', async () => {
    const run = async (extra: Array<[string, string[]]>): ReturnType<typeof runSeries> => runSeries((await buildTasks(await plan('mixed-ping.gen.mjs', { params: [['part', ['CH32V006F8P7']], ...extra], untilNs: 20_000_000, expect: ['noerc'] }))).tasks, 1, null);
    const ok = (await run([['vddA', ['3.3']], ['vddB', ['3.3']]]))[0]!;
    expect(ok.ok, ok.failures.join()).toBe(true);
    const bad = (await run([['vddA', ['5']], ['vddB', ['3.3']]]))[0]!;
    expect(bad.ok).toBe(false);
    expect(bad.failures.join()).toContain('ERC-008');
    expect(bad.failures.join()).toContain('ERC-005');
    const rows = reportRows([ok, bad]);
    expect(rows[0]!['parts']).toBe('A=CH32V003F4P6 B=CH32V006F8P7');
  }, 120_000);
});

describe('unmeasured parts (ZADANI.md §1.1, P33 a)', () => {
  it('only the CH32V003 is measured; the parts of a board each once, in order', async () => {
    expect(['CH32V003F4P6', 'CH32V003J4M6'].map(isMeasuredPart)).toEqual([true, true]);
    expect(['CH32V002F4P6', 'CH32V006F8P7', 'CH32V007E8R6'].map(isMeasuredPart)).toEqual([false, false, false]);
    const { tasks } = await buildTasks(await plan('mixed-ping.gen.mjs', { params: [['part', ['CH32V003F4P6', 'CH32V006F8P7']]], seeds: [1, 2] }));
    expect(unmeasuredParts(tasks.map((t) => t.spec))).toEqual(['CH32V006F8P7']);
    expect(unmeasuredParts((await buildTasks(await plan('uart-ping.json'))).tasks.map((t) => t.spec))).toEqual([]);
  });

  it('emu run warns once on stderr; stdout, the report and the exit code are those of a board without the warning', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'emu-parts-'));
    try {
      const run = (board: string, report: string) =>
        spawnSync('node', [emuBin, 'run', '--board', path.join(boards, board), '--seeds', '1,2', '--until', '20ms', '--expect', 'var:A.g_ok==5', '--report', path.join(dir, report)], { encoding: 'utf8' });
      const mixed = run('mixed-ping.json', 'mixed.csv');
      expect(mixed.status, mixed.stderr + mixed.stdout).toBe(0);
      expect(mixed.stderr.split('\n').filter((l) => l.includes('unmeasured'))).toEqual(['emu: warning: unmeasured chip (CH32V006F8P7): behaviour and timing come from the datasheet, not from measurement']);
      expect(mixed.stdout).not.toContain('unmeasured');
      expect(readFileSync(path.join(dir, 'mixed.csv'), 'utf8')).not.toContain('unmeasured');
      const measured = run('uart-ping.json', 'measured.csv');
      expect(measured.status, measured.stderr + measured.stdout).toBe(0);
      expect(measured.stderr).not.toContain('unmeasured');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 120_000);
});
