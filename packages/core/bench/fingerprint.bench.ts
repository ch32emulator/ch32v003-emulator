// Fingerprint of what the boards do (faze/F16-arduino.md, "Dopady na emulátor"): every board of docs/boards in both profiles and every prebuilt program on a
// board of its own. A change that must not alter the behaviour (speed, new parts) gives the same fingerprints before and after, bit by bit.
//   node scripts/run-bench.mjs packages/core/bench/fingerprint.bench.ts <out.json> [shard/of]
//   node scripts/run-bench.mjs packages/core/bench/fingerprint.bench.ts --compare <before.json> <after.json>      (each may be several files: a.json,b.json)
// One entry: the edges of all nets, the console output, SRAM + registers + pc at the end, and apart from them the warnings.
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { Board, parseBoardJson, resolveTimingTables, specToBoardConfig } from '../src/index';
import type { BoardSpec } from '../src/index';

const MS = 1_000_000;
const BOARD_MS = 40;
const PROGRAM_MS = 10;
/** The step in which the histories are read: shorter than what the board keeps of them. */
const STEP_NS = MS;

type Entry = { edges: string; console: string; state: string; warnings: string; timeNs: number };
const boards = path.resolve('docs/boards');
const prebuilt = path.resolve('firmware/prebuilt');

function fingerprint(spec: BoardSpec, dir: string, untilNs: number): Entry {
  const b = new Board(specToBoardConfig(resolveTimingTables(spec, (t) => readFileSync(path.resolve(dir, t), 'utf8'))));
  spec.chips.forEach((c, i) => {
    if (c.firmware !== undefined) b.chips[i]!.loadFirmware(new Uint8Array(readFileSync(path.resolve(dir, c.firmware))), c.firmware);
  });
  const [edges, text, state, warnings] = [createHash('sha256'), createHash('sha256'), createHash('sha256'), createHash('sha256')];
  let from = 0;
  while (b.timeNs < untilNs) {
    const r = b.runUntilTime(Math.min(untilNs, b.timeNs + STEP_NS));
    for (const net of b.nets.nets) for (const e of b.nets.waveform(net, from, b.timeNs)) edges.update(`${net.name}@${e.timeNs}=${e.code};`);
    for (const o of b.takeConfirmedOutput()) text.update(`${o.chipId}@${o.timeNs}:`).update(o.bytes);
    if (r.reason === 'halted' || b.timeNs === from) break;
    from = b.timeNs;
  }
  for (const m of b.chips) {
    const { base, size } = m.bus.mem.sram;
    for (let a = base; a < base + size; a += 4) state.update(`${m.bus.peek(a, 4) >>> 0},`);
    state.update(`pc=${m.cpu.pc} x=${Array.from(m.cpu.regs).join(',')} cycles=${m.cpu.cycles}`);
  }
  for (const w of b.warnings()) warnings.update(`${w.chipId} ${w.id} ${w.pc} ${w.timeNs} ${w.message};`);
  const hex = (h: typeof edges): string => h.digest('hex').slice(0, 20);
  return { edges: hex(edges), console: hex(text), state: hex(state), warnings: hex(warnings), timeNs: b.timeNs };
}

const readAll = (files: string): Record<string, Entry> => Object.assign({}, ...files.split(',').map((f) => JSON.parse(readFileSync(f, 'utf8')) as Record<string, Entry>)) as Record<string, Entry>;

async function main(): Promise<void> {
  const [a, b, c] = process.argv.slice(2);
  if (a === '--compare') {
    const [before, after] = [readAll(b!), readAll(c!)];
    let differ = 0;
    for (const [name, x] of Object.entries(before)) {
      const y = after[name];
      const what = y === undefined ? ['missing'] : (['edges', 'console', 'state', 'warnings', 'timeNs'] as const).filter((k) => x[k] !== y[k]);
      if (what.length > 0) {
        differ++;
        console.log(`${name}: ${what.join(', ')}`);
      }
    }
    console.log(`${Object.keys(before).length} compared, ${differ} differ, ${Object.keys(after).filter((n) => before[n] === undefined).length} new`);
    process.exitCode = differ === 0 ? 0 : 1;
    return;
  }
  const [shard, of] = (b ?? '0/1').split('/').map(Number) as [number, number];
  const jobs: Array<{ name: string; run: () => Promise<Entry> }> = [];
  for (const f of readdirSync(boards).sort()) {
    const file = path.join(boards, f);
    for (const profile of ['dev', 'standalone'] as const) {
      jobs.push({
        name: `board ${f} ${profile}`,
        run: async () => {
          const data = f.endsWith('.mjs') ? ((await import(pathToFileURL(file).href)) as { default: (p: object) => unknown }).default({}) : JSON.parse(readFileSync(file, 'utf8'));
          return fingerprint({ ...parseBoardJson(data as never), profile, seed: 1 }, boards, BOARD_MS * MS);
        },
      });
    }
  }
  for (const f of readdirSync(prebuilt).sort()) {
    if (!f.endsWith('.elf')) continue;
    const part = /x00x.*v002/.test(f) ? 'CH32V002F4P6' : /v00x|v006/.test(f) ? 'CH32V006F8P7' : 'CH32V003F4P6';
    jobs.push({ name: `program ${f}`, run: () => Promise.resolve(fingerprint(parseBoardJson({ formatVersion: 3, seed: 1, profile: 'dev', chips: [{ id: 'chip0', part, firmware: f }] } as never), prebuilt, PROGRAM_MS * MS)) });
  }
  const out: Record<string, Entry> = {};
  for (const [i, j] of jobs.entries()) {
    if (i % of !== shard) continue;
    const t0 = performance.now();
    try {
      out[j.name] = await j.run();
    } catch (e) {
      process.exitCode = 1;
      out[j.name] = { edges: '', console: '', state: `error: ${(e as Error).message}`, warnings: '', timeNs: -1 };
    }
    const ms = performance.now() - t0;
    if (ms > 5000) console.log(`${j.name}: ${(ms / 1000).toFixed(1)} s`);
    writeFileSync(a!, JSON.stringify(out, null, 1));
  }
  console.log(`${Object.keys(out).length} fingerprints in ${a}`);
}
await main();
