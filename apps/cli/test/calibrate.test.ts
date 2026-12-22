// M24 (ZADANI.md §5.11.6, faze/F10): `emu calibrate` without hardware. A stand-in for `minichlink` (test/helpers/standinMinichlink.ts) runs the calibration firmware in the emulator
// and prints its protocol, so the whole way is tested: the firmware of the part, the raw image for the programmer, the capture, the derivation, the validation test, the report,
// `--merge`, the anonymised UID and the messages for the things that go wrong.
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { defaultTimingTable, parseBoardJson, parseElf, validateTimingTable } from '@ch32v003/core';
import { UsageError, parseArgs } from '../src/args';
import { openBoardSource } from '../src/boardSource';
import { executeRun } from '../src/run';
import { buildTasks } from '../src/series';
import { applyTimingTables, loadTimingTables } from '../src/timingTables';
import { CalibrateError, anonymizeLog, findMinichlink, flashImage, mergeLogs, parseCalibrateArgs, runCalibrate, stagesInLog, stagesOf } from '../src/calibrate';
import { buildCli } from '../scripts/build.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const firmwareDir = path.resolve(here, '../../../firmware/prebuilt');
const vectors = path.resolve(here, '../../../packages/core/test/vectors');
let tmp: string;
let standin: string;

beforeAll(async () => {
  tmp = mkdtempSync(path.join(tmpdir(), 'emu-calibrate-test-'));
  standin = path.join(tmp, 'minichlink-standin.mjs');
  await build({ entryPoints: [path.join(here, 'helpers/standinMinichlink.ts')], outfile: standin, bundle: true, platform: 'node', format: 'esm', target: 'node22', logLevel: 'warning' });
}, 60_000);
afterAll(() => rmSync(tmp, { recursive: true, force: true }));
afterEach(() => {
  for (const k of Object.keys(process.env)) if (k.startsWith('STANDIN_')) delete process.env[k];
});

async function calibrate(args: string[], env: Record<string, string> = {}): Promise<{ code: number; text: string; dir: string; warnings: string[] }> {
  Object.assign(process.env, env);
  const dir = mkdtempSync(path.join(tmp, 'out-'));
  const lines: string[] = [];
  const warnings: string[] = [];
  const code = await runCalibrate(parseCalibrateArgs([...args, '--out', dir, '--date', '2027-01-02', '--minichlink-script', standin]), { out: (s) => lines.push(s), warn: (s) => warnings.push(s) }, firmwareDir);
  return { code, text: lines.join('\n'), dir, warnings };
}

interface Table {
  header: { core: string; part: string; protocols: number; pieces: number; chipUid: string | null; valid: boolean; origin: string };
  params: Array<{ id: string; value: number; source: string; tolerance?: number }>;
}
const logIn = (dir: string): string => readFileSync(path.join(dir, readdirSync(dir).find((f) => f.endsWith('.log'))!), 'utf8');
const stagesIn = (dir: string): number[] => [...logIn(dir).matchAll(/^CAL v1 .*?\bfw=(\d+)\./gm)].map((m) => Number(m[1]));
/** A folder of firmware with the given images: copies of prebuilt ones under the given names. */
function firmwareWith(images: Record<string, string>): string {
  const dir = mkdtempSync(path.join(tmp, 'firmware-'));
  for (const [name, source] of Object.entries(images)) copyFileSync(path.join(firmwareDir, source), path.join(dir, name));
  return dir;
}
const tableIn = (dir: string): Table => JSON.parse(readFileSync(path.join(dir, readdirSync(dir).find((f) => f.endsWith('.timing.json'))!), 'utf8')) as Table;

describe('emu calibrate with the stand-in for minichlink', () => {
  it('CH32V003: all the images there are, a log with a protocol of each, a valid table with the measured parameters', async () => {
    const r = await calibrate(['--part', 'CH32V003F4P6']);
    expect(r.text).toContain('result: the table is VALID');
    expect(r.code).toBe(0);
    expect(r.warnings).toEqual([]); // the CH32V003 is measured: no warning (P33 a)
    const log = logIn(r.dir);
    const built = [...stagesOf('CH32V003F4P6')].filter(([, s]) => existsSync(path.join(firmwareDir, s.elf))).map(([n]) => n);
    expect(built.slice(0, 3)).toEqual([1, 2, 3]);
    expect([...log.matchAll(/^CAL v1 uid=[0-9a-f]{24} flash=16 fw=(\d)/gm)].map((m) => Number(m[1]))).toEqual(built);
    expect(log).not.toContain('programmer=');
    const t = tableIn(r.dir);
    expect(t.header).toMatchObject({ core: 'V2A', part: 'CH32V003F4P6', protocols: 1, pieces: 1, valid: true });
    expect(t.header.chipUid).toMatch(/^[0-9a-f]{24}$/);
    expect(t.params.filter((p) => p.source === 'measured').length).toBeGreaterThan(30);
    // the stand-in runs the emulator with the default table: the calibration gives it back
    const base = new Map(defaultTimingTable('ch32v003').params.map((p) => [p.id, p.value]));
    expect(t.params.filter((p) => p.value !== base.get(p.id)).map((p) => p.id)).toEqual([]);
    expect(() => validateTimingTable(t)).not.toThrow();
  }, 240_000);

  it('CH32V006: the image of the CH32V00x, a table of the core V2C', async () => {
    const r = await calibrate(['--part', 'CH32V006F8P7'], { STANDIN_PART: 'CH32V006F8P7' });
    expect(r.text).toContain('result: the table is VALID');
    expect(r.code).toBe(0);
    // an unmeasured part (P33 a): one warning for people, the report and the exit code stay as they were
    expect(r.warnings).toEqual(['emu: warning: unmeasured chip (CH32V006F8P7): behaviour and timing come from the datasheet, not from measurement']);
    expect(r.text).not.toContain('unmeasured');
    const t = tableIn(r.dir);
    expect(t.header).toMatchObject({ core: 'V2C', part: 'CH32V006F8P7', valid: true });
    expect(t.params.find((p) => p.id === 'exec.mul.c32')!.source).toBe('measured');
  }, 240_000);

  it('a phenomenon the structure of the model does not explain: reported, the table is not valid', async () => {
    const r = await calibrate(['--part', 'CH32V003F4P6', '--stages', '1'], { STANDIN_REPLACE: '^CAL ALU\\.C32 48M\\.ACTLR1\\.RAM n=1 .*$=>CAL ALU.C32 48M.ACTLR1.RAM n=1 min=999 med=999 max=999' });
    expect(r.code).toBe(1);
    expect(r.text).toContain('STRUCTURE MISMATCH');
    expect(r.text).toContain('ALU.C32 48M.ACTLR1.RAM: not linear in N');
    expect(r.text).toContain('result: the table is NOT valid');
    expect(tableIn(r.dir).header.valid).toBe(false);
  }, 240_000);

  it('--anonymize-uid: the UID of the chip is in no file', async () => {
    const uid = '0123456789abcdef01234567';
    const r = await calibrate(['--part', 'CH32V003F4P6', '--stages', '1', '--anonymize-uid'], { STANDIN_UID: uid });
    expect(r.code).toBe(0);
    for (const f of readdirSync(r.dir)) expect(readFileSync(path.join(r.dir, f), 'utf8') + f, f).not.toContain(uid);
    expect(tableIn(r.dir).header.chipUid).toMatch(/^h-[0-9a-f]{12}$/);
  }, 240_000);

  it('--programmer: the serial number goes to every call of minichlink, into the headers of the log and into the report', async () => {
    const dir = firmwareWith({ 'calibration.elf': 'calibration.elf', 'calibration2.elf': 'calibration2.elf' });
    const r = await calibrate(['--part', 'CH32V003F4P6', '--programmer', '0123456789AB', '--firmware-dir', dir], { STANDIN_SERIAL: '0123456789AB' });
    expect(r.code).toBe(0);
    expect(r.text).toContain('stage 2, programmer 0123456789AB: measuring');
    expect(r.text).toContain('programmer: WCH-LinkE 0123456789AB');
    expect(logIn(r.dir).match(/^CAL v1 uid=.* programmer=0123456789AB$/gm)).toHaveLength(2);
    expect(tableIn(r.dir).header.valid).toBe(true);
  }, 240_000);

  it('--programmer of a WCH-LinkE that is not connected: said so, with the ones that are', async () => {
    const r = await calibrate(['--part', 'CH32V003F4P6', '--stages', '1', '--programmer', 'FFFFFFFFFFFF'], { STANDIN_SERIAL: '0123456789AB' });
    expect(r.code).toBe(3);
    expect(r.text).toContain('no WCH-LinkE with the serial number FFFFFFFFFFFF is connected');
    expect(r.text).toContain("available RISC-V: '0123456789AB'");
    expect(readdirSync(r.dir)).toEqual([]);
  }, 60_000);

  it('stage 4: an image that is not there is skipped by default, one that is there runs', async () => {
    const without = await calibrate(['--part', 'CH32V003F4P6', '--firmware-dir', firmwareWith({ 'calibration.elf': 'calibration.elf' })]);
    expect(without.code).toBe(0);
    expect(stagesIn(without.dir)).toEqual([1]);
    // the image of stage 3 stands in for stage 4: the stand-in prints it with the version and the last line of stage 4
    const dir = firmwareWith({ 'calibration4.elf': 'calibration3.elf' });
    const fourth = await calibrate(['--part', 'CH32V003F4P6', '--firmware-dir', dir], { STANDIN_REPLACE: '(fw=|CAL\\.END stage)3=>$14' });
    expect(stagesIn(fourth.dir)).toEqual([4]);
    expect(logIn(fourth.dir)).toContain('CAL.END stage4');
    expect(fourth.text).toMatch(/reproduces (\d+) of \1 measurements/);
  }, 240_000);

  it('--stages 4 without its firmware: a message that names the file, exit code 3', async () => {
    const dir = firmwareWith({ 'calibration.elf': 'calibration.elf' });
    const r = await calibrate(['--part', 'CH32V003F4P6', '--stages', '1,4', '--firmware-dir', dir]);
    expect(r.code).toBe(3);
    expect(r.text).toContain(`there is no firmware for stage 4 of the calibration: ${path.join(dir, 'calibration4.elf')} does not exist`);
    expect(readdirSync(r.dir)).toEqual([]);
  }, 60_000);

  it('a folder without any calibration firmware is an error, not an empty measurement', async () => {
    const r = await calibrate(['--part', 'CH32V003F4P6', '--firmware-dir', firmwareWith({})]);
    expect(r.code).toBe(3);
    expect(r.text).toContain('there is no calibration firmware for the CH32V003F4P6');
    expect(readdirSync(r.dir)).toEqual([]);
  }, 60_000);

  it.each([
    ['noprogrammer', 'no programmer was found'],
    ['nochip', 'the chip does not answer'],
  ])('%s: a message that says what to do, exit code 3', async (fail, message) => {
    const r = await calibrate(['--part', 'CH32V003F4P6', '--stages', '1'], { STANDIN_FAIL: fail });
    expect(r.code).toBe(3);
    expect(r.text).toContain(message);
    expect(readdirSync(r.dir)).toEqual([]);
  }, 60_000);

  it('a firmware that says nothing ends at the timeout', async () => {
    const r = await calibrate(['--part', 'CH32V003F4P6', '--stages', '1', '--timeout', '2s'], { STANDIN_FAIL: 'silent' });
    expect(r.code).toBe(3);
    expect(r.text).toContain('did not finish in 2 s');
  }, 60_000);
});

describe('--merge', () => {
  const protocol = readFileSync(path.join(vectors, 'emulator-protocol.log'), 'utf8');
  /** A piece that needs `k` cycles more for every load from SRAM by code in SRAM (data.sram.load.same, J2), with another UID. */
  const piece = (k: number, uid: string): string =>
    protocol
      .replace(/uid=[0-9a-f]+/, `uid=${uid}`)
      .replace(/^(CAL LOAD\.SRAM\.W32 48M\.ACTLR1\.RAM n=(\d+)) min=(\d+) med=(\d+) max=(\d+)$/gm, (_m, head: string, n: string, a: string, b: string, c: string) => `${head} min=${+a + k * +n} med=${+b + k * +n} max=${+c + k * +n}`);
  const logs = [piece(0, 'a'.repeat(24)), piece(1, 'b'.repeat(24)), piece(3, 'c'.repeat(24))];
  const base = defaultTimingTable('ch32v003');
  const was = base.params.find((p) => p.id === 'data.sram.load.same')!.value;

  it('gives the median and the spread of the pieces', () => {
    const m = mergeLogs(logs, base);
    expect(m.logs).toBe(3);
    expect(m.pieces.size).toBe(3);
    expect(m.params['data.sram.load.same']).toMatchObject({ value: was + 1, tolerance: 3 });
    expect(m.params['data.sram.store']).toMatchObject({ tolerance: 0 });
    expect(m.structure).toEqual([]);
    expect([...m.spread.keys()].every((k) => k.startsWith('LOAD.SRAM.W32|48M.ACTLR1.RAM|'))).toBe(true);
  });

  it('writes the table with the number of logs and pieces and reports the variation', async () => {
    const files = logs.map((text, i) => {
      const f = path.join(tmp, `piece${i}.log`);
      writeFileSync(f, text);
      return f;
    });
    const r = await calibrate(['--merge', ...files]);
    expect(r.text).toContain('3 logs of 3 pieces');
    expect(r.text).toContain('variation between the logs');
    const t = tableIn(r.dir);
    expect(t.header).toMatchObject({ protocols: 3, pieces: 3, chipUid: null, part: 'CH32V003F4P6' });
    expect(t.params.find((p) => p.id === 'data.sram.load.same')).toMatchObject({ value: was + 1, tolerance: 3, source: 'measured' });
  }, 120_000);

  it('logs of different families or a file that is no protocol are refused', async () => {
    const a = path.join(tmp, 'v003.log');
    const b = path.join(tmp, 'v00x.log');
    const c = path.join(tmp, 'noise.log');
    writeFileSync(a, protocol);
    writeFileSync(b, readFileSync(path.join(vectors, 'emulator-protocol-v00x.log')));
    writeFileSync(c, 'hello\n');
    const two = await calibrate(['--merge', a, b]);
    expect(two.code).toBe(3);
    expect(two.text).toContain('different families');
    const noise = await calibrate(['--merge', c]);
    expect(noise.code).toBe(3);
    expect(noise.text).toContain('not a calibration protocol');
  }, 60_000);
});

describe('parts of emu calibrate', () => {
  it('the images of a part; the raw image of an ELF starts at the reset address and holds every segment of the flash', () => {
    // stages 5 and 6 are not written (P26 a): the behaviour is checked by the probes of the peripheral survey
    expect([...stagesOf('CH32V003J4M6').keys()]).toEqual([1, 2, 3, 4]);
    expect(stagesOf('CH32V003J4M6').get(4)).toEqual({ elf: 'calibration4.elf', done: 'CAL.END stage4\n' });
    expect(stagesOf('CH32V006F8P7').get(1)!.elf).toBe('calibration-v00x.elf');
    const elf = new Uint8Array(readFileSync(path.join(firmwareDir, 'calibration.elf')));
    const image = flashImage('CH32V003F4P6', elf);
    expect(image.length).toBeLessThanOrEqual(16 * 1024);
    for (const s of parseElf(elf).segments) if (s.data.length > 0) expect(image.subarray(s.paddr & 0xffffff, (s.paddr & 0xffffff) + s.data.length)).toEqual(s.data);
  });

  it('the stages of a log are the major versions of fw= of its headers', () => {
    const header = (fw: string): string => `CAL v1 uid=00ff00ff flash=16 fw=${fw} ch32fun=abc\n`;
    expect(stagesInLog(['1.0.2', '4.0.0', '3.1.0', '2.1.0', '4.0.1'].map(header).join('CAL ALU.C16 48M.ACTLR1.RAM n=1 min=1 med=1 max=1\n'))).toEqual([1, 2, 3, 4]);
  });

  it('the UID of every header is replaced by a hash', () => {
    const text = 'CAL v1 uid=00ff00ff flash=16 fw=1.0.1\nCAL v1 uid=00ff00ff flash=16 fw=2.0.0\n';
    const out = anonymizeLog(text);
    expect(out).not.toContain('00ff00ff');
    expect(out.match(/uid=h-[0-9a-f]{12}/g)).toHaveLength(2);
    expect(anonymizeLog(out)).toBe(out);
    // the serial number of the programmer (--programmer) identifies hardware too
    const marked = anonymizeLog('CAL v1 uid=00ff00ff flash=16 fw=1.0.1 programmer=0123456789AB\n');
    expect(marked).not.toContain('0123456789AB');
    expect(marked).toMatch(/programmer=h-[0-9a-f]{12}$/m);
    expect(anonymizeLog(marked)).toBe(marked);
  });

  it('minichlink that is not there is said so', () => {
    expect(() => findMinichlink(null, { PATH: '' })).toThrow(CalibrateError);
    expect(() => findMinichlink(path.join(tmp, 'nothing'))).toThrow(/minichlink was not found/);
  });

  it('mistakes of the command line', () => {
    expect(() => parseCalibrateArgs([])).toThrow(UsageError);
    expect(() => parseCalibrateArgs(['--part', 'CH32V999'])).toThrow(UsageError);
    for (const stage of ['5', '6', '7']) expect(() => parseCalibrateArgs(['--part', 'CH32V003F4P6', '--stages', stage]), stage).toThrow(/from 1 to 4/);
    expect(() => parseCalibrateArgs(['--part', 'CH32V003F4P6', '--stages', '0'])).toThrow(UsageError);
    for (const bad of [[], [''], ['-w'], ['a b']]) expect(() => parseCalibrateArgs(['--part', 'CH32V003F4P6', '--programmer', ...bad]), JSON.stringify(bad)).toThrow(UsageError);
    expect(parseCalibrateArgs(['--part', 'CH32V003F4P6', '--programmer', '0123456789AB']).programmer).toBe('0123456789AB');
    expect(parseCalibrateArgs(['--merge', 'a.log', 'b.log', '--json']).merge).toEqual(['a.log', 'b.log']);
  });

  it('the command line of the built CLI: help and the exit code of a mistake', async () => {
    const dist = path.join(tmp, 'dist');
    await buildCli(dist);
    const run = (args: string[]): { status: number | null; stdout: string; stderr: string } => spawnSync(process.execPath, [path.join(dist, 'emu.mjs'), ...args], { encoding: 'utf8' });
    expect(run(['calibrate', '--help']).stdout).toContain('emu calibrate --part');
    const bad = run(['calibrate']);
    expect(bad.status).toBe(2);
    expect(bad.stderr).toContain('--part is required');
  }, 60_000);
});

describe('--timing-table of emu run / sweep', () => {
  const spec = parseBoardJson({ formatVersion: 2, chips: [{ id: 'A', part: 'CH32V003F4P6' }, { id: 'B', part: 'CH32V006F8P7', timing: 'calibrated' }], nets: [] });
  const tableOf = (s: ReturnType<typeof applyTimingTables>, id: string): unknown => {
    const t = s.chips.find((c) => c.id === id)!.timing;
    return typeof t === 'object' ? (t.table as { header: { core: string } }).header.core : null;
  };

  it('a table goes to every chip of its core, or to the chip named', () => {
    const all = applyTimingTables(spec, loadTimingTables(['ch32v00x']));
    expect([tableOf(all, 'A'), tableOf(all, 'B')]).toEqual([null, 'V2C']);
    const one = applyTimingTables(spec, loadTimingTables(['A=ch32v003']));
    expect([tableOf(one, 'A'), tableOf(one, 'B')]).toEqual(['V2A', null]);
  });

  it('a table that fits no chip, a chip that is not there and a file that is not a table are mistakes of the command line', () => {
    expect(() => applyTimingTables(spec, loadTimingTables(['B=ch32v003']))).toThrow(/chip "B" \(CH32V006F8P7\) has the core V2C/);
    expect(() => applyTimingTables(spec, loadTimingTables(['C=ch32v003']))).toThrow(/the board has no chip "C"/);
    expect(() => loadTimingTables(['nothing.json'])).toThrow(UsageError);
    expect(parseArgs(['run', '--board', 'b.json', '--timing-table', 'ch32v003', '--timing-table', 'B=x.json'], 1).timingTables).toEqual(['ch32v003', 'B=x.json']);
  });

  it('a series runs with the table of a file', async () => {
    const base = defaultTimingTable('ch32v003');
    const file = path.join(tmp, 'mine.timing.json');
    writeFileSync(file, JSON.stringify(base));
    const source = await openBoardSource(path.resolve(here, '../../../docs/boards/uart-ping.json'));
    const { tasks } = await buildTasks({ source, params: [], seeds: [1], sampleSeed: 0, untilNs: 12_000_000, expect: ['var:A.g_ok==5', 'nofault'], measure: [], stopWhenMet: false, timingTables: loadTimingTables([file]) });
    expect(typeof tasks[0]!.spec.chips[0]!.timing).toBe('object');
    expect(executeRun(tasks[0]!)).toMatchObject({ ok: true });
  }, 120_000);
});
