// Import of a calibration protocol (ZADANI.md §5.11.3):
//   node scripts/calibration-import.mjs calibration/<date>-<uid>.log [--out calibration]
// Verifies the format and version, stores calibration/<date>-<uid>.json (parsed protocol) and a
// proposed timing table calibration/<date>-<uid>.timing.json with `source: measured` for every
// derived parameter. Mismatches between cases that should agree are reported as a structure
// mismatch (ZADANI.md §5.11.4) and make the exit code non-zero.
import { build } from 'esbuild';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { deriveParameters, parseProtocol, proposeTable } from './lib/calibration.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const log = args.find((a) => !a.startsWith('--'));
if (!log) {
  console.error('usage: node scripts/calibration-import.mjs <protocol.log> [--out <dir>]');
  process.exit(2);
}
const outDir = path.resolve(args.includes('--out') ? args[args.indexOf('--out') + 1] : path.join(root, 'calibration'));

const protocol = parseProtocol(readFileSync(log, 'utf8'));

// Validate the proposal with the real schema validator of core (bundled on the fly).
const tmp = path.join(root, 'node_modules/.bench');
mkdirSync(tmp, { recursive: true });
const bundled = path.join(tmp, 'timing-validate.mjs');
await build({ entryPoints: [path.join(root, 'packages/core/src/timing/index.ts')], outfile: bundled, bundle: true, format: 'esm', platform: 'node', logLevel: 'silent' });
const timing = await import(pathToFileURL(bundled).href);

// the table the protocol belongs to: `target=CH32V00x` in the header of the V00x firmware (M21), the CH32V003 otherwise
const tableName = protocol.header.target === 'CH32V00x' ? 'ch32v00x' : 'ch32v003';
const baseTable = timing.defaultTimingTable(tableName);
const derived = deriveParameters(protocol.cases, baseTable);
const today = new Date().toISOString().slice(0, 10);
const name = path.basename(log).replace(/\.log$/, '');
const table = proposeTable(baseTable, derived, protocol.header, path.basename(log), today);
timing.validateTimingTable(table);

mkdirSync(outDir, { recursive: true });
writeFileSync(path.join(outDir, `${name}.json`), JSON.stringify({ header: protocol.header, cases: protocol.cases, hwchecks: protocol.hwchecks }, null, 1) + '\n');
writeFileSync(path.join(outDir, `${name}.timing.json`), JSON.stringify(table, null, 2) + '\n');

console.log(`protocol ${path.basename(log)}: uid=${protocol.header.uid} fw=${protocol.header.fw}, ${protocol.cases.length} measurements, ${protocol.hwchecks.length} HWCHECK lines`);
console.log(`derived ${Object.keys(derived.params).length} parameters:`);
for (const [id, d] of Object.entries(derived.params)) console.log(`  ${id} = ${d.value}${d.tolerance ? ` (±${d.tolerance})` : ''}   ${d.ref}`);
for (const n of derived.notes) console.log(`note: ${n}`);
for (const p of protocol.problems) console.log(`warning: ${p}`);
if (derived.mismatches.length) {
  console.error('STRUCTURE MISMATCH (ZADANI.md §5.11.4: stop and present the analysis to the requester):');
  for (const m of derived.mismatches) console.error(`  ${m}`);
  process.exit(1);
}
console.log(`wrote ${path.join(outDir, name + '.json')} and ${name}.timing.json (proposal: replace the shipped table only after the requester agrees)`);
