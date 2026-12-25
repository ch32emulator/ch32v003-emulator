// M20: the chip is described by data (ZADANI.md §5.13.1, §13): the description agrees with the headers of ch32fun at the verified commit, its
// format is checked, nothing outside chips/ contains the numbers of a chip, the hot loop is generated for every instruction set.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { CHIPS, DEFAULT_PART, partNames, partOf, validateChip } from '../src/chips';
import raw from '../src/chips/ch32v003.chip.json';
import { DISPATCH } from '../src/cpu/dispatch';
import { missingExtensions } from '../src/loader/elf';
import { Machine } from '../src/machine';
import { registerMaps } from '../src/peripherals/regmap';
import { defaultTimingTable } from '../src/timing';
import facts from './vectors/ch32fun-ch32v003.json';
// @ts-expect-error plain JavaScript module (script library)
import { chipFacts } from '../../../scripts/lib/ch32fun.mjs';
// @ts-expect-error plain JavaScript module (script library)
import { expand, variantsOf } from '../../../scripts/lib/dispatch.mjs';

const ROOT = path.resolve(import.meta.dirname, '../../..');
const SRC = path.join(ROOT, 'packages/core/src');

describe('the description of the CH32V003 against ch32fun', () => {
  const chip = partOf('CH32V003F4P6').chip;

  it('the stored facts are those of the headers (only where ch32fun is checked out)', () => {
    const dir = path.join(ROOT, 'firmware/.deps/ch32fun');
    if (!existsSync(path.join(dir, 'ch32fun/ch32v003hw.h'))) return;
    expect(chipFacts(dir, 'CH32V003')).toEqual(facts);
  });

  it('memory and instruction set (ch32fun.ld, ch32fun.mk)', () => {
    expect(facts.memory.flash).toEqual({ origin: chip.memory.flash.alias, size: chip.memory.flash.size });
    expect(facts.memory.ram).toEqual({ origin: chip.memory.sram.base, size: chip.memory.sram.size });
    expect(facts.bases.FLASH).toBe(chip.memory.flash.base);
    expect(facts.march).toBe('rv32ec');
    expect(chip.core.registers).toBe(16);
    expect(chip.core.extensions).toContain('c');
  });

  it('every interrupt number', () => {
    expect(chip.irq).toEqual(facts.irqs);
  });

  it('the base address of every peripheral; the headers have no peripheral the description does not know', () => {
    const alias: Record<string, string> = { FLASH_R: 'FLASH', OB: 'OPTION' };
    const known = new Map(chip.peripherals.map((p) => [p.name, p.base]));
    const notPeripherals = /^(FLASH|SRAM|PERIPH|CORE_PERIPH|APB1PERIPH|APB2PERIPH|AHBPERIPH|INFO|VENDOR_CFG0|DMA1_Channel\d)$/;
    const bases = Object.entries(facts.bases).filter(([n]) => !notPeripherals.test(n));
    expect(bases.length).toBeGreaterThan(18);
    for (const [name, base] of bases) expect(known.get(alias[name] ?? name), name).toBe(base);
    // what the headers do not call a base: the data registers of the debug module and the launcher area
    const extra = chip.peripherals.map((p) => p.name).filter((n) => !bases.some(([b]) => (alias[b] ?? b) === n));
    expect(extra.sort()).toEqual(['DebugModule', 'SYSFLASH']);
  });

  it('a Machine has exactly the peripherals of the description, at their addresses', () => {
    const m = new Machine();
    expect(m.bus.peripherals.map((p) => [p.name, p.base, p.size]).sort()).toEqual(chip.peripherals.map((p) => [p.name, p.base, p.size]).sort());
    expect(m.bus.flash8.length).toBe(chip.memory.flash.size);
    expect(m.bus.ram8.length).toBe(chip.memory.sram.size);
    expect(m.bus.peek(chip.peripherals.find((p) => p.type === 'esig')!.base, 2)).toBe(16); // FLACAP in KB
    for (const r of registerMaps(chip)) expect(chip.peripherals.find((p) => p.name === r.name)!.base).toBe(r.base);
  });

  it('names a timing table that exists', () => {
    for (const c of CHIPS) expect(defaultTimingTable(c.timingTable).params.length).toBeGreaterThan(10);
    expect(() => defaultTimingTable('nothing')).toThrow(/unknown timing table/);
  });
});

describe('format of a description', () => {
  const change = (f: (d: any) => void): unknown => {
    const d = structuredClone(raw) as unknown;
    f(d);
    return d;
  };
  it.each([
    ['another version', (d: any): void => void (d.formatVersion = 2), /unsupported formatVersion 2/],
    ['an unknown field', (d: any): void => void (d.memory.flash.colour = 'red'), /memory\.flash: unknown field "colour"/],
    ['a missing section', (d: any): void => void (delete d.electrical), /"electrical" is missing/],
    ['a section without its source', (d: any): void => void (delete d.memory.sram.ref), /memory\.sram: "ref" is missing/],
    ['a peripheral without its source', (d: any): void => void (delete d.peripherals[9].ref), /peripherals\[9\]: "ref" is missing/],
    ['an address that is not hexadecimal', (d: any): void => void (d.peripherals[0].base = 5), /PFIC\.base must be an address/],
    ['an unknown interrupt', (d: any): void => void (d.peripherals.find((p: any) => p.name === 'USART1').irq.GLOBAL = 'USART7'), /unknown interrupt "USART7"/],
    ['a pin the chip does not have', (d: any): void => void (d.peripherals.find((p: any) => p.name === 'USART1').pins.TX[0] = 'PA7'), /the chip has no pin "PA7"/],
    ['a mapping without a pin', (d: any): void => void d.peripherals.find((p: any) => p.name === 'USART1').pins.TX.pop(), /one pin for each of the 4 mappings/],
    ['two peripherals of one name', (d: any): void => void (d.peripherals[1].name = 'PFIC'), /duplicate peripheral "PFIC"/],
    ['a GPIO on two pins of a package', (d: any): void => void (d.packages.SOP8.pins['3'] = ['PD6']), /SOP8, pin 3: PD6 is on two pins/],
    ['a package with three sides', (d: any): void => void (d.packages.QFN20.sides = 3), /QFN20\.sides must be 2 or 4/],
    ['a part in an unknown package', (d: any): void => void (d.parts.CH32V003F4P6.package = 'BGA'), /unknown package "BGA"/],
  ] as const)('%s is an error', (_name, f, message) => {
    expect(() => validateChip(change(f))).toThrow(message);
  });

  it('the parts; an unknown one names the known ones', () => {
    expect(partNames().slice(0, 4)).toEqual(['CH32V003F4P6', 'CH32V003F4U6', 'CH32V003A4M6', 'CH32V003J4M6']); // the CH32V00x follow (chips-v00x.test.ts)
    expect(DEFAULT_PART).toBe('CH32V003F4P6');
    expect(() => partOf('CH32V999')).toThrow(/unknown part "CH32V999" \(known: CH32V003F4P6, /);
  });
});

describe('no numbers of a chip outside the descriptions (§1.2 bod 1)', () => {
  const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(path.join(dir, e.name)) : /\.(ts|txt|vue)$/.test(e.name) ? [path.join(dir, e.name)] : []));
  /** Code without comments. */
  const code = (f: string): string => readFileSync(f, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"])\/\/.*$/gm, '$1');
  // addresses of memories and peripherals, with or without separators
  const ADDRESS = /\b0x(?:08_?00_?[0-9a-f]{4}|0800_[0-9a-f]{4}|2000_?[0-9a-f]{4}|400[0-3]_?[0-9a-f]{4}|1fff_?[0-9a-f]{4}|e000_?[0-9a-f]{4})\b/gi;
  const NAMES = /\b(?:FLASH_SIZE|RAM_SIZE|RAM_BASE|FLASH_BASE|PORT_PINS|PORT_BASE|[A-Z0-9]+_IRQn)\b/g;

  it('in core, in the GDB server and in the applications', () => {
    const list = [SRC, path.join(ROOT, 'packages/gdb/src'), path.join(ROOT, 'apps/desktop/src'), path.join(ROOT, 'apps/cli/src')]
      .flatMap(files)
      .filter((f) => !f.startsWith(path.join(SRC, 'chips')) && !/cpuDispatch\w+\.ts$/.test(f) && !f.endsWith('sha256.ts')); // (the hot loop is generated from the descriptions; the hash has constants of its own)
    expect(list.length).toBeGreaterThan(80);
    const found = list.flatMap((f) => [...(code(f).match(ADDRESS) ?? []), ...(code(f).match(NAMES) ?? [])].map((x) => `${path.relative(ROOT, f)}: ${x}`));
    // RCC_RSTSCKR flags, not an address
    expect(found.filter((x) => !/rcc\.ts: 0x[1-8]0000000$/.test(x.replaceAll('\\', '/')))).toEqual([]);
  });
});

describe('hot loops by instruction set (§5.6)', () => {
  it('every core has its pair of functions', () => {
    for (const c of CHIPS) expect(DISPATCH[c.core.name], c.core.name).toBeDefined();
  });

  it('lines and blocks of an extension exist only for the cores that have it, with and without the timing costs', () => {
    const t = ['a', 'fetch //@cal', '//@isa-begin:zmmul', 'case MUL', 'mul cycles //@cal', '//@isa-end:zmmul', 'b //@isa:xw', 'base __B__'].join('\n');
    const run = (withCal: boolean, extensions: string[]): string[] => expand(t, { withCal, extensions, replace: { __B__: '0x1' } }).split('\n');
    expect(run(false, [])).toEqual(['a', 'base 0x1']);
    expect(run(true, ['xw'])).toEqual(['a', 'fetch', 'b', 'base 0x1']);
    expect(run(false, ['zmmul'])).toEqual(['a', 'case MUL', 'base 0x1']);
    expect(run(true, ['zmmul', 'xw'])).toEqual(['a', 'fetch', 'case MUL', 'mul cycles', 'b', 'base 0x1']);
    expect(() => expand('//@isa-begin:x\n//@cal-end', { withCal: true, extensions: [], replace: {} })).toThrow(/unbalanced/);
    expect(() => expand('//@cal-begin', { withCal: true, extensions: [], replace: {} })).toThrow(/does not end/);
  });

  it('lines and blocks of a timing rule exist only for the cores whose chip description has it (core.timingRules), also negated and as alternatives', () => {
    const t = ['a', 'q1 //@cal @rule:busData', 'j2 //@cal @rule:!busData', '//@rule-begin:redirectWait', 'q2', '//@rule-end:redirectWait', 'w //@rule:busData|redirectWait', 'b'].join('\n');
    const run = (withCal: boolean, rules: Record<string, boolean>): string[] => expand(t, { withCal, extensions: [], rules, replace: {} }).split('\n');
    expect(run(true, { busData: true, redirectWait: true })).toEqual(['a', 'q1', 'q2', 'w', 'b']);
    expect(run(true, { busData: false, redirectWait: false })).toEqual(['a', 'j2', 'b']);
    expect(run(false, { busData: true, redirectWait: false })).toEqual(['a', 'w', 'b']);
    expect(() => expand('x //@rule:nothing', { withCal: true, extensions: [], rules: { busData: true }, replace: {} })).toThrow(/unknown timing rule/);
  });

  it('the rules Q1 to Q4 hold for the CH32V003 only (decided 2026-12-20, Q-039): the CH32V00x keeps the timing model of 2026-12-13', () => {
    const on = { busData: true, redirectWait: true, handlerFirstWord: true, trapAsInterrupt: true };
    const off = { busData: false, redirectWait: false, handlerFirstWord: false, trapAsInterrupt: false };
    expect(CHIPS.length).toBeGreaterThan(1);
    for (const c of CHIPS) expect([c.family, c.core.timingRules]).toEqual([c.family, c.family === 'CH32V003' ? on : off]);
  });

  it('two chips with the same core share the functions and must agree in what they contain', () => {
    expect(variantsOf([raw, { ...raw, family: 'X' }])).toHaveLength(1);
    expect(variantsOf([raw, { ...raw, core: { ...raw.core, name: 'V2C', isa: { base: 'rv32e', extensions: ['c', 'zmmul', 'xw'] } } }]).map((v: { core: string }) => v.core)).toEqual(['V2A', 'V2C']);
    expect(() => variantsOf([raw, { ...raw, family: 'X', memory: { ...raw.memory, sram: { ...raw.memory.sram, base: '0x30000000' } } }])).toThrow(/X: core V2A differs/);
    expect(() => variantsOf([raw, { ...raw, family: 'X', core: { ...raw.core, timingRules: { ...raw.core.timingRules, redirectWait: false } } }])).toThrow(/X: core V2A differs/);
  });
});

describe('the ELF against the core (§5.13.2)', () => {
  const core = partOf().chip.core;
  it.each([
    ['rv32e2p0_c2p0_zca1p0', []],
    ['rv32e1p9_c2p0_xw2p2', []],
    ['rv32e2p0_c2p0_zicsr2p0_xwchc2p2', []],
    ['rv32e2p0_c2p0_zca1p0_zmmul1p0', ['zmmul']],
    ['rv32e2p0_m2p0_c2p0', ['m']],
    ['rv32emac', ['m', 'a']],
  ] as const)('%s', (arch, missing) => {
    expect(missingExtensions(arch, core)).toEqual(missing);
  });
});
