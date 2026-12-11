// Reads what ch32fun says about a chip (ZADANI.md §5.13.1): base addresses and interrupt numbers (`ch32fun/*hw.h`), memory sizes
// (`ch32fun.ld`), the instruction set the compiler is given (`ch32fun.mk`). Used by gen-chip.mjs and by the test of the chip descriptions.
import { readFileSync } from 'node:fs';
import path from 'node:path';

/** Where ch32fun describes a family: the header, `TARGET_MCU_LD` of the linker script (ch32fun.mk) and the name of the target. */
export const FAMILIES = {
  CH32V003: { header: 'ch32v003hw.h', ld: 0, target: 'CH32V003' },
  // the CH32V00x family: one header, TARGET_MCU_LD 5 (V002), 6 (V004, V005), 7 (V006, V007) in ch32fun.mk (M21)
  CH32V002: { header: 'ch32x00xhw.h', ld: 5, target: 'CH32V002' },
  CH32V004: { header: 'ch32x00xhw.h', ld: 6, target: 'CH32V004' },
  CH32V006: { header: 'ch32x00xhw.h', ld: 7, target: 'CH32V006' },
};

/** Commit of ch32fun the project is checked against (ZADANI.md §2.1). */
export const CH32FUN_COMMIT = '6fb28a82eaa47915455ba239a20692c90d2bb26d';

/** `#define X_BASE (expression of other bases and numbers)` of a header, evaluated. */
export function parseBases(text) {
  const raw = new Map();
  for (const m of text.matchAll(/^#define\s+(\w+_BASE)\s+(.+?)(?:\/\*.*)?$/gm)) raw.set(m[1], m[2].trim());
  const value = (name, depth = 0) => {
    if (depth > 8 || !raw.has(name)) throw new Error(`cannot evaluate ${name}`);
    const terms = raw.get(name).replace(/\(uint32_t\)|\(u32\)|[()]/g, ' ').split('+');
    return terms.reduce((sum, t) => {
      const x = t.trim();
      return sum + (/^0x[0-9a-fA-F]+$|^\d+$/.test(x) ? Number(x) : value(x, depth + 1));
    }, 0);
  };
  return Object.fromEntries([...raw.keys()].map((k) => [k.replace(/_BASE$/, ''), value(k)]));
}

/** `X_IRQn = 12` of the interrupt enumeration. */
export function parseIrqs(text) {
  return Object.fromEntries([...text.matchAll(/^\s+(\w+)_IRQn\s*=\s*(\d+)/gm)].map((m) => [m[1], Number(m[2])]));
}

/** FLASH and RAM of the branch `TARGET_MCU_LD == ld` (the first package variant). */
export function parseLd(text, ld) {
  const start = text.search(new RegExp(`TARGET_MCU_LD == ${ld}\\b`));
  if (start < 0) throw new Error(`ch32fun.ld has no branch for TARGET_MCU_LD == ${ld}`);
  const region = (name) => {
    const m = new RegExp(`${name}\\s*\\(\\w+\\)\\s*:\\s*ORIGIN = (0x[0-9a-fA-F]+), LENGTH = (\\d+)K`).exec(text.slice(start));
    return { origin: Number(m[1]), size: Number(m[2]) * 1024 };
  };
  return { flash: region('FLASH'), ram: region('RAM') };
}

/** `-march` for the CH32V00x branch of ch32fun.mk: the CH32V003 differs from the rest of the family (line 76). */
export function parseMarch(text, target) {
  // CH32V00x: the branch for GCC 13 or newer (zmmul is not a command line option of older compilers)
  const m = target === 'CH32V003'
    ? new RegExp(`ifeq \\(\\$\\(TARGET_MCU\\),${target}\\)\\s*\\n\\s*CFLAGS_ARCH\\+=-march=(\\S+)`).exec(text)
    : /GCCVERSION13\)" "1"\s*\n\s*CFLAGS_ARCH\+=-march=(\S+)/.exec(text);
  if (!m) throw new Error(`ch32fun.mk: no -march for ${target}`);
  return m[1];
}

/** Everything ch32fun in `dir` (the repository) says about `family`. */
export function chipFacts(dir, family) {
  const f = FAMILIES[family];
  if (!f) throw new Error(`unknown family ${family} (${Object.keys(FAMILIES).join(', ')})`);
  const read = (name) => readFileSync(path.join(dir, 'ch32fun', name), 'utf8');
  const hw = read(f.header);
  return { family, commit: CH32FUN_COMMIT, bases: parseBases(hw), irqs: parseIrqs(hw), memory: parseLd(read('ch32fun.ld'), f.ld), march: parseMarch(read('ch32fun.mk'), f.target) };
}
