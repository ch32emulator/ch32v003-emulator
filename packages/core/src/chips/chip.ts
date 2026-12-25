// Description of a chip as data (ZADANI.md §5.13, docs/CHIPS.md): memory, instruction set, instances of the peripherals with their base
// addresses, interrupts, clock gates, pins and DMA channels, ports, packages, electrical limits. `validateChip` checks untrusted data (a
// missing or unknown field is an error) and returns the typed form with numbers and pins resolved; a `Machine` is built from it.

/** Letter of a GPIO port of the chips this emulator aims at (WCH QingKe families have ports A to F). */
export type PortName = 'A' | 'B' | 'C' | 'D' | 'E' | 'F';
/** A pin of a port: `['D', 4]` is PD4. */
export type Pin = readonly [port: PortName, n: number];

export interface FlashMemory {
  readonly base: number;
  /** Address where the same flash also appears (the boot alias). */
  readonly alias: number;
  readonly size: number;
  /** Fast erase / programming page and the standard erase (and write protection) sector. */
  readonly pageSize: number;
  readonly sectorSize: number;
}

/** What the bus, the CPU and the timing model need to know about addresses. */
export interface MemoryMap {
  readonly flash: FlashMemory;
  readonly sram: { readonly base: number; readonly size: number };
  /** Address ranges `[from, to)` that the timing model distinguishes (§5.11.1 bod 4). */
  readonly regions: { readonly apb: Range; readonly ahb: Range; readonly core: Range; readonly debug: Range };
}
export type Range = readonly [from: number, to: number];

/** A bit of the RCC enable / reset registers of a bus. */
export interface BusBit {
  readonly bus: 'AHB' | 'APB1' | 'APB2';
  readonly bit: number;
}

/** One instance of a peripheral. */
export interface PeriphDesc {
  /** Selects the class in `peripherals/`. */
  readonly type: string;
  readonly name: string;
  /** Key of its state in snapshots. */
  readonly key: string;
  readonly base: number;
  readonly size: number;
  /** Differences between chips inside one type. */
  readonly variant: string;
  /** Interrupt number of every request of the peripheral. */
  readonly irq: Readonly<Record<string, number>>;
  readonly clock: BusBit | null;
  readonly reset: BusBit | null;
  /** Bits of AFIO_PCFR1 that make the number of the mapping, lowest first. */
  readonly remap: readonly number[];
  /** Pins of every signal by the number of the mapping. */
  readonly pins: Readonly<Record<string, readonly Pin[]>>;
  /** DMA channel (1…) of every request. */
  readonly dma: Readonly<Record<string, number>>;
  readonly params: Readonly<Record<string, number>>;
  /** False: the chip has the peripheral, this build does not model it yet; the address range answers with a warning (M21 → M22). */
  readonly supported: boolean;
}

export interface ClockDefaults {
  readonly hsiHz: number;
  readonly hseHz: number;
  readonly hseTolerancePpm: number;
  readonly hsiStartupNs: number;
  readonly hseStartupNs: number;
  readonly pllStartupNs: number;
  readonly lsiHz: number;
  readonly lsiStartupNs: number;
}

export interface Electrical {
  readonly vddMin: number;
  readonly vddMax: number;
  /** Absolute maximum of an input: 5 V tolerant pins, and how far above VDD the others may go (V). */
  readonly inputMax: { readonly fiveVoltTolerant: number; readonly othersAboveVdd: number };
  readonly fiveVoltTolerant: readonly string[];
}

/** One pin (lead) of a package. */
export interface PackagePin {
  readonly number: string;
  /** GPIO bonded to it (several: a shared pin), empty for a supply pin. */
  readonly gpio: readonly string[];
  readonly supply: string | null;
}

export interface PackageDesc {
  readonly name: string;
  /** Sides of the body with pins: 2 (SOP, TSSOP; when the description says nothing) or 4 (QFN). Numbered counter-clockwise from the top left corner. */
  readonly sides: 2 | 4;
  readonly pins: readonly PackagePin[];
}

/**
 * What the core of a chip does where the manual is silent or wrong, as measured (docs/CORE.md, docs/PRUZKUM-PERIFERII.md 8). A chip without it keeps the behaviour of the manual
 * (CH32V00x: not measured).
 */
export interface CoreMeasured {
  /** The bits of mcause that exist (CH32V003: bit 31 and the code in bits 7:0). */
  readonly mcauseMask: number;
  readonly dpcMask: number;
  /** dcsr as the program reads it (writes from the machine mode are lost): without a debugger, and once a debugger halted the core. */
  readonly dcsr: number;
  readonly dcsrAttached: number;
  /** ecall, ebreak, mret and wfi ignore the fields rd and rs1. */
  readonly systemIgnoresRegs: boolean;
  /** A reset keeps mscratch, mepc and mcause (it clears mstatus, mtvec and INTSYSCR). */
  readonly resetKeepsTrapCsrs: boolean;
  /** The NMI is taken with MIE = 0 and preempts every handler (a third level). */
  readonly nmiUnmaskable: boolean;
  /** A running exception handler counts in GISR and IACTR (as interrupt 3). */
  readonly pficSeesExceptions: boolean;
  /** Every entry into a handler sets the event register of WFE. */
  readonly trapSetsEvent: boolean;
  /** An exception in an exception handler locks the core: a reset (LKUPEN) or a stop. */
  readonly lockup: boolean;
  /** Code is fetched from every address a load can read; only `busFaults` raise the access fault. */
  readonly fetchAnywhere: boolean;
  /** Address ranges [from, to) where a fetch, a load or a store raises the access fault 1, 5 or 7. */
  readonly busFaults: readonly Range[];
  /** The stack frame of HPE wraps inside the SRAM for every address 0x2xxxxxxx. */
  readonly hpeWrap: boolean;
  /** The registers HPE stacks with INTSYSCR.EABIEN, from N−4 down. */
  readonly hpeEabi: readonly number[];
  /** Only the interrupts of `interrupts.numbers` exist in the PFIC. */
  readonly pficOnlyListed: boolean;
  readonly vtfIdMask: number;
  readonly vtfAddrMask: number;
  /** Two VTF channels with the same number: the core jumps to the OR of both addresses. */
  readonly vtfSameIdOr: boolean;
  /** An interrupt can still be taken a little after the store that disables it in the PFIC (IRER, ITHRESDR): P20 a. */
  readonly irqDisableLinger: boolean;
}

/**
 * Rules of the calibrated timing model that hold for the core of a chip (docs/TIMING.md "Rozšíření modelu" 2026-12-19). Measured on the CH32V003 and
 * decided for it only (2026-12-20, docs/QUESTIONS.md Q-039); a chip without them keeps the model of 2026-12-13 (CH32V00x: not measured, A-051).
 * `busData` and `redirectWait` choose the hot loop of the core (scripts/gen-dispatch.mjs), the others act in `Cpu.trap`.
 */
export interface CoreTimingRules {
  /** Q1: a data access to the memory the code runs from holds its bus (`busData`); without it J2: `data.*.same` per code word the instruction starts. */
  readonly busData: boolean;
  /** Q2: a redirect waits for the word the prefetcher of the old stream is reading. */
  readonly redirectWait: boolean;
  /** Q3: only the first word of the handler comes during the entry; without it J3: the fetch of the handler from the take, `fetch.depth` words. */
  readonly handlerFirstWord: boolean;
  /** Q4: a synchronous exception enters like an interrupt (`ctrl.trap` + max(vector read, HPE)); without it `ctrl.trap` after the entry, no vector read. */
  readonly trapAsInterrupt: boolean;
}

export interface ChipDesc {
  readonly family: string;
  readonly core: {
    readonly name: string;
    readonly extensions: readonly string[];
    readonly registers: number;
    readonly misa: number;
    readonly marchid: number;
    readonly mimpid: number;
    readonly measured: CoreMeasured | null;
    readonly timingRules: CoreTimingRules;
  };
  readonly memory: MemoryMap;
  readonly irq: Readonly<Record<string, number>>;
  /** Existing pins by port, in the order of the description. */
  readonly ports: ReadonlyMap<PortName, readonly number[]>;
  /** Pins with a fixed function (SWIO, NRST, MCO, OSCI, OSCO). */
  readonly signals: Readonly<Record<string, Pin>>;
  readonly peripherals: readonly PeriphDesc[];
  readonly clock: ClockDefaults;
  readonly timingTable: string;
  readonly electrical: Electrical;
  readonly packages: ReadonlyMap<string, PackageDesc>;
  readonly parts: ReadonlyMap<string, { readonly package: string }>;
  readonly defaultPart: string;
}

export class ChipDescError extends Error {
  constructor(message: string) {
    super(`chip description: ${message}`);
    this.name = 'ChipDescError';
  }
}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);

/** An object with exactly the given keys (a name with `?` is optional). */
function obj(v: unknown, what: string, keys: string): Obj {
  if (!isObj(v)) throw new ChipDescError(`${what} must be an object`);
  const all = keys.split(' ');
  const names = new Set(all.map((k) => k.replace('?', '')));
  for (const k of Object.keys(v)) if (!names.has(k)) throw new ChipDescError(`${what}: unknown field "${k}"`);
  for (const k of all) if (!k.endsWith('?') && v[k] === undefined) throw new ChipDescError(`${what}: "${k}" is missing`);
  return v;
}

function str(v: unknown, what: string): string {
  if (typeof v !== 'string' || v === '') throw new ChipDescError(`${what} must be a non-empty string`);
  return v;
}

function num(v: unknown, what: string): number {
  if (typeof v !== 'number' || !Number.isFinite(v) || v < 0) throw new ChipDescError(`${what} must be a non-negative number`);
  return v;
}

/** An address is written in hexadecimal. */
function hex(v: unknown, what: string): number {
  if (typeof v !== 'string' || !/^0x[0-9a-f]{8}$/.test(v)) throw new ChipDescError(`${what} must be an address like "0x40000000"`);
  return Number(v);
}

function range(v: unknown, what: string): Range {
  if (!Array.isArray(v) || v.length !== 2) throw new ChipDescError(`${what} must be [from, to]`);
  return [hex(v[0], what), hex(v[1], what)];
}

function record<T>(v: unknown, what: string, f: (x: unknown, what: string) => T): Record<string, T> {
  if (v === undefined) return {};
  if (!isObj(v)) throw new ChipDescError(`${what} must be an object`);
  return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, f(x, `${what}.${k}`)]));
}

function bit(v: unknown, what: string): BusBit | null {
  if (v === undefined) return null;
  const o = obj(v, what, 'bus bit');
  if (o['bus'] !== 'AHB' && o['bus'] !== 'APB1' && o['bus'] !== 'APB2') throw new ChipDescError(`${what}.bus must be AHB, APB1 or APB2`);
  return { bus: o['bus'], bit: num(o['bit'], `${what}.bit`) };
}

export const pinName = ([port, n]: Pin): string => `P${port}${n}`;

const POWER = new Set(['VSS', 'VDD']);

/**
 * A description file may describe several dies of a family (CH32V002 … CH32V007 differ in memory and in the peripherals they have, but share
 * everything else): `dies` maps the name of a die to what is its own (`memory` sizes, `ports`, `signals`, `electrical`, `clock`,
 * `timingTable`), a peripheral or package with `dies` belongs only to the dies listed, a part names its `die`. The result is one plain
 * description (the shape of a file without `dies`) per die, `family` = the name of the die.
 */
export function splitDies(data: unknown): unknown[] {
  if (!isObj(data) || data['dies'] === undefined) return [data];
  const dies = data['dies'];
  if (!isObj(dies)) throw new ChipDescError('dies must be an object');
  return Object.entries(dies).map(([name, v]) => {
    const own = obj(v, `dies.${name}`, 'memory? ports? signals? electrical? clock? timingTable? core? defaultPart? ref');
    str(own['ref'], `dies.${name}.ref`);
    const d = JSON.parse(JSON.stringify(data)) as Obj; // (a description is plain JSON)
    delete d['dies'];
    d['family'] = name;
    const { ref: _ref, ...over } = own;
    for (const [k, x] of Object.entries(over)) {
      const cur = d[k];
      d[k] = isObj(x) && isObj(cur) ? mergeObj(cur, x) : x;
    }
    const keep = (item: unknown, what: string): boolean => {
      if (!isObj(item) || item['dies'] === undefined) return true;
      const list = item['dies'];
      if (!Array.isArray(list)) throw new ChipDescError(`${what}.dies must be a list of dies`);
      delete item['dies'];
      return list.includes(name);
    };
    d['peripherals'] = (Array.isArray(d['peripherals']) ? d['peripherals'] : []).filter((x, i) => keep(x, `peripherals[${i}]`));
    if (isObj(d['packages'])) {
      // a package that differs between dies is written once per group of dies: the key `TSSOP20@CH32V005,CH32V006` is the package TSSOP20 of those dies
      d['packages'] = Object.fromEntries(
        Object.entries(d['packages'])
          .filter(([k, x]) => {
            const at = k.indexOf('@');
            return keep(x, `packages.${k}`) && (at < 0 || k.slice(at + 1).split(',').includes(name));
          })
          .map(([k, x]) => [k.split('@')[0]!, x]),
      );
    }
    if (isObj(d['parts'])) {
      d['parts'] = Object.fromEntries(
        Object.entries(d['parts']).filter(([k, x]) => {
          if (!isObj(x)) return true;
          const die = x['die'];
          delete x['die'];
          if (die === undefined) throw new ChipDescError(`parts.${k}: "die" is missing`);
          return die === name;
        }),
      );
    }
    return d;
  });
}

function mergeObj(a: Obj, b: Obj): Obj {
  const out: Obj = { ...a };
  for (const [k, v] of Object.entries(b)) out[k] = isObj(v) && isObj(a[k]) ? mergeObj(a[k] as Obj, v) : v;
  return out;
}

function flag(v: unknown, what: string): boolean {
  if (typeof v !== 'boolean') throw new ChipDescError(`${what} must be true or false`);
  return v;
}
function measured(v: unknown): CoreMeasured {
  const m = obj(v, 'core.measured', 'mcauseMask dpcMask dcsr dcsrAttached systemIgnoresRegs resetKeepsTrapCsrs nmiUnmaskable pficSeesExceptions trapSetsEvent lockup fetchAnywhere busFaults hpeWrap hpeEabi pficOnlyListed vtfIdMask vtfAddrMask vtfSameIdOr irqDisableLinger ref');
  str(m['ref'], 'core.measured.ref');
  const w = (k: string): number => hex(m[k], `core.measured.${k}`);
  const f = (k: string): boolean => flag(m[k], `core.measured.${k}`);
  if (!Array.isArray(m['busFaults'])) throw new ChipDescError('core.measured.busFaults must be a list');
  if (!Array.isArray(m['hpeEabi'])) throw new ChipDescError('core.measured.hpeEabi must be a list');
  return {
    mcauseMask: w('mcauseMask'), dpcMask: w('dpcMask'), dcsr: w('dcsr'), dcsrAttached: w('dcsrAttached'),
    systemIgnoresRegs: f('systemIgnoresRegs'), resetKeepsTrapCsrs: f('resetKeepsTrapCsrs'), nmiUnmaskable: f('nmiUnmaskable'), pficSeesExceptions: f('pficSeesExceptions'),
    trapSetsEvent: f('trapSetsEvent'), lockup: f('lockup'), fetchAnywhere: f('fetchAnywhere'),
    busFaults: (m['busFaults'] as unknown[]).map((r, i) => range(r, `core.measured.busFaults[${i}]`)),
    hpeWrap: f('hpeWrap'), hpeEabi: (m['hpeEabi'] as unknown[]).map((r, i) => num(r, `core.measured.hpeEabi[${i}]`)),
    pficOnlyListed: f('pficOnlyListed'), vtfIdMask: w('vtfIdMask'), vtfAddrMask: w('vtfAddrMask'), vtfSameIdOr: f('vtfSameIdOr'), irqDisableLinger: f('irqDisableLinger'),
  };
}

function timingRules(v: unknown): CoreTimingRules {
  const m = obj(v, 'core.timingRules', 'busData redirectWait handlerFirstWord trapAsInterrupt ref');
  str(m['ref'], 'core.timingRules.ref');
  const f = (k: string): boolean => flag(m[k], `core.timingRules.${k}`);
  return { busData: f('busData'), redirectWait: f('redirectWait'), handlerFirstWord: f('handlerFirstWord'), trapAsInterrupt: f('trapAsInterrupt') };
}

/** Validate untrusted data; every section must name its source (`ref`). */
export function validateChip(data: unknown): ChipDesc {
  const d = obj(data, 'root', 'formatVersion family core memory regions interrupts ports signals peripherals clock timingTable electrical packages parts defaultPart');
  if (d['formatVersion'] !== 1) throw new ChipDescError(`unsupported formatVersion ${String(d['formatVersion'])} (expected 1)`);
  const family = str(d['family'], 'family');

  const core = obj(d['core'], 'core', 'name isa misa marchid mimpid ref measured? timingRules');
  str(core['ref'], 'core.ref');
  const isa = obj(core['isa'], 'core.isa', 'base extensions');
  if (isa['base'] !== 'rv32e' && isa['base'] !== 'rv32i') throw new ChipDescError('core.isa.base must be rv32e or rv32i');
  if (!Array.isArray(isa['extensions'])) throw new ChipDescError('core.isa.extensions must be a list');

  const mem = obj(d['memory'], 'memory', 'flash sram');
  const fl = obj(mem['flash'], 'memory.flash', 'base alias size pageSize sectorSize ref');
  const ram = obj(mem['sram'], 'memory.sram', 'base size ref');
  for (const [n, o] of [['memory.flash', fl], ['memory.sram', ram]] as const) {
    str(o['ref'], `${n}.ref`);
    if (num(o['size'], `${n}.size`) % 1024 !== 0 || o['size'] === 0) throw new ChipDescError(`${n}.size must be a multiple of 1 KB`);
  }
  const rg = obj(d['regions'], 'regions', 'apb ahb core debug ref');
  str(rg['ref'], 'regions.ref');

  const ir = obj(d['interrupts'], 'interrupts', 'numbers ref');
  str(ir['ref'], 'interrupts.ref');
  const irq = record(ir['numbers'], 'interrupts.numbers', num);

  if (!isObj(d['ports'])) throw new ChipDescError('ports must be an object');
  str(d['ports']['ref'], 'ports.ref');
  const ports = new Map<PortName, readonly number[]>();
  for (const [p, v] of Object.entries(d['ports'])) {
    if (p === 'ref') continue;
    if (!/^[A-F]$/.test(p) || !Array.isArray(v) || !v.every((n) => Number.isInteger(n) && n >= 0 && n < 16)) throw new ChipDescError(`ports.${p} must be a list of pin numbers`);
    ports.set(p as PortName, v as number[]);
  }
  const pin = (v: unknown, what: string): Pin => {
    const m = typeof v === 'string' ? /^P([A-F])(\d+)$/.exec(v) : null;
    const port = m?.[1] as PortName;
    if (!m || !ports.get(port)?.includes(Number(m[2]))) throw new ChipDescError(`${what}: the chip has no pin "${String(v)}"`);
    return [port, Number(m[2])];
  };
  if (!isObj(d['signals'])) throw new ChipDescError('signals must be an object');
  const { ref: sigRef, ...sig } = d['signals'];
  str(sigRef, 'signals.ref');

  if (!Array.isArray(d['peripherals'])) throw new ChipDescError('peripherals must be a list');
  const names = new Set<string>();
  const peripherals = (d['peripherals'] as unknown[]).map((x, i): PeriphDesc => {
    const o = obj(x, `peripherals[${i}]`, 'type name key base size variant irq? clock? reset? remap? pins? dma? params? supported? ref');
    const name = str(o['name'], `peripherals[${i}].name`);
    const key = str(o['key'], `${name}.key`);
    for (const n of [name, `key ${key}`]) {
      if (names.has(n)) throw new ChipDescError(`duplicate peripheral "${n}"`);
      names.add(n);
    }
    str(o['ref'], `${name}.ref`);
    const remap = (o['remap'] ?? []) as unknown[];
    if (!Array.isArray(remap) || !remap.every((b) => Number.isInteger(b))) throw new ChipDescError(`${name}.remap must be a list of bits`);
    return {
      type: str(o['type'], `${name}.type`),
      name,
      key,
      base: hex(o['base'], `${name}.base`),
      size: num(o['size'], `${name}.size`),
      variant: str(o['variant'], `${name}.variant`),
      irq: record(o['irq'], `${name}.irq`, (v, what) => {
        const n = irq[str(v, what)];
        if (n === undefined) throw new ChipDescError(`${what}: unknown interrupt "${String(v)}"`);
        return n;
      }),
      clock: bit(o['clock'], `${name}.clock`),
      reset: bit(o['reset'], `${name}.reset`),
      remap: remap as number[],
      pins: record(o['pins'], `${name}.pins`, (v, what) => {
        if (!Array.isArray(v) || v.length !== 1 << remap.length) throw new ChipDescError(`${what} must have one pin for each of the ${1 << remap.length} mappings`);
        return v.map((p) => pin(p, what));
      }),
      dma: record(o['dma'], `${name}.dma`, num),
      params: record(o['params'], `${name}.params`, num),
      supported: o['supported'] === undefined ? true : o['supported'] === true,
    };
  });
  for (const p of ports.keys()) if (!peripherals.some((x) => x.type === 'gpio' && x.name === `GPIO${p}`)) throw new ChipDescError(`port ${p} has no GPIO peripheral`);

  const ck = obj(d['clock'], 'clock', 'hsiHz hseHz hseTolerancePpm hsiStartupNs hseStartupNs pllStartupNs lsiHz lsiStartupNs ref');
  const { ref: ckRef, ...clock } = ck;
  str(ckRef, 'clock.ref');
  const el = obj(d['electrical'], 'electrical', 'vddMin vddMax inputMax fiveVoltTolerant ref');
  str(el['ref'], 'electrical.ref');
  const im = obj(el['inputMax'], 'electrical.inputMax', 'fiveVoltTolerant othersAboveVdd');
  if (!Array.isArray(el['fiveVoltTolerant'])) throw new ChipDescError('electrical.fiveVoltTolerant must be a list of pins');

  const packages = new Map<string, PackageDesc>();
  for (const [name, v] of Object.entries(isObj(d['packages']) ? d['packages'] : {})) {
    const o = obj(v, `packages.${name}`, 'pins sides? ref');
    const sides = o['sides'] ?? 2;
    if (sides !== 2 && sides !== 4) throw new ChipDescError(`packages.${name}.sides must be 2 or 4`);
    str(o['ref'], `packages.${name}.ref`);
    const seen = new Set<string>();
    const pins = Object.entries(record(o['pins'], `packages.${name}.pins`, (x) => x)).map(([number, list]): PackagePin => {
      const what = `packages.${name}, pin ${number}`;
      if (!Array.isArray(list) || list.length === 0) throw new ChipDescError(`${what} must be a list of GPIO or a supply`);
      if (list.length === 1 && POWER.has(String(list[0]))) return { number, gpio: [], supply: String(list[0]) };
      const gpio = list.map((x) => pinName(pin(x, what)));
      for (const g of gpio) {
        if (seen.has(g)) throw new ChipDescError(`${what}: ${g} is on two pins`);
        seen.add(g);
      }
      return { number, gpio, supply: null };
    });
    packages.set(name, { name, sides, pins });
  }
  const parts = new Map<string, { readonly package: string }>();
  for (const [name, v] of Object.entries(isObj(d['parts']) ? d['parts'] : {})) {
    const pkg = str(obj(v, `parts.${name}`, 'package')['package'], `parts.${name}.package`);
    if (!packages.has(pkg)) throw new ChipDescError(`parts.${name}: unknown package "${pkg}"`);
    parts.set(name, { package: pkg });
  }
  const defaultPart = str(d['defaultPart'], 'defaultPart');
  if (!parts.has(defaultPart)) throw new ChipDescError(`defaultPart: unknown part "${defaultPart}"`);

  return {
    family,
    core: { name: str(core['name'], 'core.name'), extensions: (isa['extensions'] as unknown[]).map((x) => str(x, 'core.isa.extensions')), registers: isa['base'] === 'rv32e' ? 16 : 32, misa: hex(core['misa'], 'core.misa'), marchid: hex(core['marchid'], 'core.marchid'), mimpid: hex(core['mimpid'], 'core.mimpid'), measured: core['measured'] === undefined ? null : measured(core['measured']), timingRules: timingRules(core['timingRules']) },
    memory: {
      flash: { base: hex(fl['base'], 'memory.flash.base'), alias: hex(fl['alias'], 'memory.flash.alias'), size: fl['size'] as number, pageSize: num(fl['pageSize'], 'memory.flash.pageSize'), sectorSize: num(fl['sectorSize'], 'memory.flash.sectorSize') },
      sram: { base: hex(ram['base'], 'memory.sram.base'), size: ram['size'] as number },
      regions: { apb: range(rg['apb'], 'regions.apb'), ahb: range(rg['ahb'], 'regions.ahb'), core: range(rg['core'], 'regions.core'), debug: range(rg['debug'], 'regions.debug') },
    },
    irq,
    ports,
    signals: Object.fromEntries(Object.entries(sig).map(([k, v]) => [k, pin(v, `signals.${k}`)])),
    peripherals,
    clock: record(clock, 'clock', num) as unknown as ClockDefaults,
    timingTable: str(d['timingTable'], 'timingTable'),
    electrical: {
      vddMin: num(el['vddMin'], 'electrical.vddMin'),
      vddMax: num(el['vddMax'], 'electrical.vddMax'),
      inputMax: { fiveVoltTolerant: num(im['fiveVoltTolerant'], 'electrical.inputMax.fiveVoltTolerant'), othersAboveVdd: num(im['othersAboveVdd'], 'electrical.inputMax.othersAboveVdd') },
      fiveVoltTolerant: (el['fiveVoltTolerant'] as unknown[]).map((x) => pinName(pin(x, 'electrical.fiveVoltTolerant'))),
    },
    packages,
    parts,
    defaultPart,
  };
}

/** A chip in a package: what `part` in `board.json` selects (§5.13.2). */
export class PartDesc {
  readonly package: PackageDesc;
  private readonly byGpio = new Map<string, PackagePin>();
  constructor(
    readonly name: string,
    readonly chip: ChipDesc,
  ) {
    this.package = chip.packages.get(chip.parts.get(name)!.package)!;
    for (const p of this.package.pins) for (const g of p.gpio) this.byGpio.set(g, p);
  }

  /** Does the chip have this GPIO (bonded or not)? */
  hasGpio(pin: string): boolean {
    const m = /^P([A-F])(\d+)$/.exec(pin);
    return m !== null && this.chip.ports.get(m[1] as PortName)?.includes(Number(m[2])) === true;
  }

  /** The pin of the package that the GPIO is bonded to, or null: the GPIO is not brought out (§5.13.3). */
  pinOf(gpio: string): PackagePin | null {
    return this.byGpio.get(gpio) ?? null;
  }

  /** GPIO of the chip as text for messages: "PA1–PA2, PC0–PC7". */
  gpioText(): string {
    return [...this.chip.ports].map(([p, pins]) => (pins.length > 1 ? `P${p}${pins[0]}–P${p}${pins[pins.length - 1]}` : `P${p}${pins[0]}`)).join(', ');
  }
}
