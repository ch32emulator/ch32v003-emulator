// Chip descriptions from ch32fun (ZADANI.md §5.13.1, docs/CHIPS.md).
//   node scripts/gen-chip.mjs CH32V003 [--ch32fun <dir>]          print the skeleton of a description (what the headers know)
//   node scripts/gen-chip.mjs CH32V003 --facts [--ch32fun <dir>]  write the facts the test compares the description with
// The skeleton is completed by hand: packages, pins, variants of the peripherals, clock gates, electrical limits are not in the headers.
// <dir> is a checkout of ch32fun at the verified commit (default firmware/.deps/ch32fun, which firmware/build.sh makes).
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { FAMILIES, chipFacts } from './lib/ch32fun.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const at = args.indexOf('--ch32fun');
const dir = at >= 0 ? path.resolve(args[at + 1]) : path.join(root, 'firmware', '.deps', 'ch32fun');
const family = args[0];
if (!family || !(family in FAMILIES)) {
  console.error(`usage: node scripts/gen-chip.mjs <${Object.keys(FAMILIES).join('|')}> [--facts] [--ch32fun <dir>]`);
  process.exit(2);
}
const facts = chipFacts(dir, family);
if (args.includes('--facts')) {
  const out = path.join(root, 'packages', 'core', 'test', 'vectors', `ch32fun-${family.toLowerCase()}.json`);
  writeFileSync(out, `${JSON.stringify(facts, null, 1)}\n`);
  console.log(`wrote ${path.relative(root, out)}`);
} else {
  const hex = (n) => `0x${(n >>> 0).toString(16).padStart(8, '0')}`;
  const header = `ch32fun/${FAMILIES[family].header}@${facts.commit.slice(0, 7)}`;
  // the bases that are buses or parts of a peripheral, not a peripheral of their own
  const buses = /^(FLASH|SRAM|PERIPH|CORE_PERIPH|APB1PERIPH|APB2PERIPH|AHBPERIPH|INFO|VENDOR_CFG0|.*_Channel\d+)$/;
  const todo = 'TODO';
  const [base, ...exts] = facts.march.split('_');
  const skeleton = {
    formatVersion: 1,
    family,
    core: { name: todo, isa: { base: base.slice(0, 5), extensions: [...base.slice(5), ...exts] }, misa: todo, marchid: todo, mimpid: todo, ref: 'ch32fun.mk -march' },
    memory: {
      flash: { base: hex(facts.bases.FLASH), alias: hex(facts.memory.flash.origin), size: facts.memory.flash.size, pageSize: todo, sectorSize: todo, ref: 'ch32fun.ld' },
      sram: { base: hex(facts.memory.ram.origin), size: facts.memory.ram.size, ref: 'ch32fun.ld' },
    },
    interrupts: { numbers: facts.irqs, ref: header },
    peripherals: Object.entries(facts.bases).filter(([n]) => !buses.test(n)).map(([name, b]) => ({ type: todo, name, key: name.toLowerCase(), base: hex(b), size: 0x400, variant: todo, ref: header })),
  };
  console.log(JSON.stringify(skeleton, null, 2));
}
