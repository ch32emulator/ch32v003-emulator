// Reference vectors for the DWARF line table test (ZADANI.md §9, §13): the address → file:line mapping of GNU addr2line for every
// halfword of the loaded code, and the statement rows of `objdump --dwarf=decodedline`, of the ELFs in firmware/prebuilt.
//   node scripts/gen-dwarf-vectors.mjs [--addr2line <tool>] [--objdump <tool>]
// Needs GNU binutils for RISC-V (riscv-none-elf-* of xPack, or riscv64-unknown-elf-* from apt). The result is versioned
// (packages/core/test/vectors/dwarf-<elf>.json): the test itself needs no toolchain.
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const opt = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
const which = (candidates) => {
  for (const c of candidates) {
    try {
      execFileSync(c, ['--version'], { stdio: 'ignore' });
      return c;
    } catch {
      /* next */
    }
  }
  throw new Error(`none of ${candidates.join(', ')} found in PATH`);
};
const addr2line = opt('--addr2line') ?? which(['riscv-none-elf-addr2line', 'riscv64-unknown-elf-addr2line']);
const objdump = opt('--objdump') ?? which(['riscv-none-elf-objdump', 'riscv64-unknown-elf-objdump']);

const ELFS = ['blink.elf', 'debug_target.elf', 'debug_target_dwarf4.elf', 'pio_blink.elf', 'hpe_test.elf'];

/** Executable PT_LOAD ranges [paddr, paddr + filesz) of an ELF32. */
function codeRanges(buf) {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const phoff = dv.getUint32(28, true);
  const phentsize = dv.getUint16(42, true);
  const phnum = dv.getUint16(44, true);
  const out = [];
  for (let i = 0; i < phnum; i++) {
    const o = phoff + i * phentsize;
    if (dv.getUint32(o, true) !== 1) continue;
    const flags = dv.getUint32(o + 24, true);
    if ((flags & 1) === 0) continue;
    out.push([dv.getUint32(o + 12, true), dv.getUint32(o + 12, true) + dv.getUint32(o + 16, true)]);
  }
  return out;
}

const normalize = (p) => {
  const abs = p.startsWith('/');
  const out = [];
  for (const seg of p.split('/')) {
    if (seg === '' || seg === '.') continue;
    if (seg === '..' && out.length && out[out.length - 1] !== '..') out.pop();
    else out.push(seg);
  }
  return (abs ? '/' : '') + out.join('/');
};

for (const name of ELFS) {
  const file = path.join(root, 'firmware/prebuilt', name);
  const buf = new Uint8Array(readFileSync(file));
  const addrs = [];
  for (const [a, b] of codeRanges(buf)) for (let x = a; x < b; x += 2) addrs.push(x);
  const out = execFileSync(addr2line, ['-e', file], { input: addrs.map((a) => '0x' + a.toString(16)).join('\n') + '\n', maxBuffer: 1 << 28, encoding: 'utf8' }).split('\n');
  // run-length coding: [start, end (exclusive), "path:line" | null]
  const ranges = [];
  addrs.forEach((a, i) => {
    const m = /^(.*):(\d+)(?: \(discriminator \d+\))?$/.exec(out[i]);
    const loc = m && m[1] !== '??' && Number(m[2]) !== 0 ? `${normalize(m[1])}:${m[2]}` : null;
    const last = ranges[ranges.length - 1];
    if (last && last[1] === a && last[2] === loc) last[1] = a + 2;
    else ranges.push([a, a + 2, loc]);
  });
  // statement rows of objdump --dwarf=decodedline: basename, line, address (rows at address 0 belong to dropped sections)
  const dump = execFileSync(objdump, ['--dwarf=decodedline', file], { encoding: 'utf8', maxBuffer: 1 << 28, stdio: ['ignore', 'pipe', 'ignore'] });
  const stmtRows = [];
  for (const line of dump.split('\n')) {
    const m = /^(\S+)\s+(\d+)\s+0x([0-9a-f]+)\s+(?:\d+\s+)?(x)?\s*$/.exec(line);
    if (m && m[4] === 'x') stmtRows.push([m[1], Number(m[2]), parseInt(m[3], 16)]);
  }
  writeFileSync(path.join(root, 'packages/core/test/vectors', `dwarf-${name.replace(/\.elf$/, '')}.json`), JSON.stringify({ elf: name, tool: execFileSync(addr2line, ['--version'], { encoding: 'utf8' }).split('\n')[0], ranges, stmtRows }) + '\n');
  console.log(`${name}: ${addrs.length} halfwords in ${ranges.length} runs, ${stmtRows.length} statement rows`);
}
