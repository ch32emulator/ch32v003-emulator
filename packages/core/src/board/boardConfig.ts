// Board configuration `board.json` (ZADANI.md §6.1): chips, components, nets. Core receives it as DATA; files
// (the JSON itself, the firmware images named in it) are read by the desktop app or `apps/cli`. The format is
// versioned (`formatVersion`) and documented in docs/BOARD-JSON.md.
import type { ComponentSpec } from '../components/component';
import { componentDesc, paramProblems } from '../components/catalog';
import { parseLayout } from './layout';
import type { BoardLayout } from './layout';
import type { MachineConfig, RamInit } from '../machine';
import type { ClockConfig } from '../peripherals/rcc';
import type { OptionBytesConfig } from '../peripherals/optionbytes';
import type { BoardConfig } from './board';
import type { ProfileName } from './profiles';
import { VARIATION_ITEMS } from './variations';
import type { VariationsSpec } from './variations';
import { partNames, partOf } from '../chips';
import { TIMING_TABLE_IDS, defaultTimingTable, validateTimingTable } from '../timing';
import type { TimingTable } from '../timing';

/**
 * 1: before M20; 2: `part` of a chip; 3 (M28): supply symbols, resistors, both terminals of LEDs and buttons, supply pins, `layout`.
 * All of them are read, version 3 is written.
 */
export const BOARD_FORMAT_VERSION = 3;

/** `timing` of a chip in its long form: a model and another table (a shipped id, a file the program reads, or the table as data). */
export interface TimingSpec {
  readonly model?: 'instruction' | 'calibrated';
  readonly table?: string | TimingTable;
}

export interface ChipSpec {
  readonly id: string;
  /** Part: the chip and its package (§5.13.2, since format version 2); default `CH32V003F4P6`. */
  readonly part?: string;
  readonly name?: string;
  /** Path of the firmware (ELF), resolved by the host application relative to the board file. */
  readonly firmware?: string;
  readonly clock?: Partial<ClockConfig>;
  readonly uid?: readonly [number, number, number];
  readonly gdbPort?: number;
  /** The timing model, or the model with another table (§5.11.6). */
  readonly timing?: 'instruction' | 'calibrated' | TimingSpec;
  readonly debuggerAttached?: boolean;
  readonly strict?: boolean;
  /** Supply voltage in volts (ADC reference, A-024), default 3.3. */
  readonly vdd?: number;
  /** Option bytes at power-on (M14): `{ rdpr, user, data0, data1, wrpr }`, every field a whole number; the factory state when absent. */
  readonly optionBytes?: OptionBytesConfig;
  readonly ramInit?: RamInit;
  readonly debugHostDelayCycles?: number;
}

export interface NetSpec {
  readonly id: string;
  /** Members: `chipId.PXn` (a chip pin), `chipId.VDD` / `chipId.VSS`, or `componentId.terminal`. */
  readonly pins: readonly string[];
}

export interface BoardSpec {
  readonly formatVersion: typeof BOARD_FORMAT_VERSION;
  readonly name?: string;
  readonly profile?: ProfileName;
  readonly seed?: number;
  readonly batchNs?: number;
  /** GDB settings: `stopAll` = mode "stop all sessions" (§10.4). */
  readonly gdb?: { readonly stopAll?: boolean };
  /** `causal` (default) or `lockstep` (§6.7). */
  readonly scheduler?: 'causal' | 'lockstep';
  /**
   * Recording for reverse debugging and the session file (§7.4, M15): `true` / `false`, or `{ "intervalMs": 10, "budgetMiB": 64 }` (the distance of the
   * checkpoints and the memory budget). Absent: the application's default (the desktop app records, `emu run` does not).
   */
  readonly reverse?: boolean | { readonly intervalMs?: number; readonly budgetMiB?: number };
  /** Variation mode (§6.8): `true` / `false`, or `{ items: {hsi: false, …}, hsiRange: "room" | "full" }`; the profile gives the default. */
  readonly variations?: VariationsSpec;
  readonly chips: readonly ChipSpec[];
  readonly components: readonly ComponentSpec[];
  readonly nets: readonly NetSpec[];
  /** The drawing of the board editor; it has no effect on the emulation, which knows only `nets`. */
  readonly layout?: BoardLayout;
}

export class BoardConfigError extends Error {
  constructor(message: string) {
    super(`board.json: ${message}`);
    this.name = 'BoardConfigError';
  }
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const ID = /^[A-Za-z][A-Za-z0-9_-]*$/;
/** `timing` of a chip: a model name, or `{ model?, table? }` where the table is a shipped id, a file, or the table itself. */
function checkTiming(id: string, timing: unknown): void {
  const models = ['instruction', 'calibrated'];
  if (typeof timing === 'string' && models.includes(timing)) return;
  if (!isObj(timing)) throw new BoardConfigError(`chip "${id}": timing must be "instruction", "calibrated" or { "model", "table" }`);
  for (const k of Object.keys(timing)) if (k !== 'model' && k !== 'table') throw new BoardConfigError(`chip "${id}": unknown timing setting "${k}"`);
  const { model, table } = timing;
  if (model !== undefined && !models.includes(model as string)) throw new BoardConfigError(`chip "${id}": timing.model must be "instruction" or "calibrated"`);
  if (table === undefined || (typeof table === 'string' && table !== '')) return;
  if (!isObj(table)) throw new BoardConfigError(`chip "${id}": timing.table must be an id, a path of a file or the table`);
  try {
    validateTimingTable(table);
  } catch (e) {
    throw new BoardConfigError(`chip "${id}": timing.table: ${e instanceof Error ? e.message : String(e)}`);
  }
}

/** Validate untrusted data and return the typed specification; any problem is an error with a precise message. */
export function parseBoardJson(data: unknown): BoardSpec {
  const raw: unknown = typeof data === 'string' ? JSON.parse(data) : data;
  if (!isObj(raw)) throw new BoardConfigError('the root must be an object');
  // version 1 (before M20) is version 2 without `part`: it stays readable for ever (ZADANI.md §1.2 bod 6)
  const version = raw['formatVersion'];
  if (version !== 1 && version !== 2 && version !== BOARD_FORMAT_VERSION) {
    throw new BoardConfigError(`unsupported formatVersion ${String(version)} (this version reads 1 to ${BOARD_FORMAT_VERSION})`);
  }
  /** What exists since version 3 in a file that says it is older: its writer meant something else, or the version is wrong. */
  const needs3 = (what: string): BoardConfigError => new BoardConfigError(`${what} needs formatVersion 3`);
  const chipsRaw = raw['chips'];
  if (!Array.isArray(chipsRaw) || chipsRaw.length < 1) throw new BoardConfigError('"chips" must be a non-empty array');
  const ids = new Set<string>();
  const chips: ChipSpec[] = (chipsRaw as unknown[]).map((c, k) => {
    if (!isObj(c)) throw new BoardConfigError(`chips[${k}] must be an object`);
    const id = c['id'];
    if (typeof id !== 'string' || !ID.test(id)) throw new BoardConfigError(`chips[${k}].id must be a name (letters, digits, - and _)`);
    if (ids.has(id)) throw new BoardConfigError(`duplicate id "${id}"`);
    ids.add(id);
    const part = c['part'];
    if (part !== undefined) {
      if (version === 1) throw new BoardConfigError(`chip "${id}": "part" needs formatVersion 2`);
      if (typeof part !== 'string' || !partNames().includes(part)) throw new BoardConfigError(`chip "${id}": unknown part "${String(part)}" (known: ${partNames().join(', ')})`);
    }
    const timing = c['timing'];
    if (timing !== undefined) checkTiming(id, timing);
    const port = c['gdbPort'];
    if (port !== undefined && !(Number.isInteger(port) && (port as number) > 0 && (port as number) < 65536)) throw new BoardConfigError(`chip "${id}": gdbPort must be a port number`);
    const uid = c['uid'];
    if (uid !== undefined && !(Array.isArray(uid) && uid.length === 3 && uid.every((x) => Number.isInteger(x)))) throw new BoardConfigError(`chip "${id}": uid must be three integers`);
    for (const flag of ['debuggerAttached', 'strict'] as const) {
      if (c[flag] !== undefined && typeof c[flag] !== 'boolean') throw new BoardConfigError(`chip "${id}": ${flag} must be true or false`);
    }
    const vdd = c['vdd'];
    if (vdd !== undefined && !(typeof vdd === 'number' && vdd >= 1.8 && vdd <= 5.5)) throw new BoardConfigError(`chip "${id}": vdd must be a voltage between 1.8 and 5.5`);
    const ob = c['optionBytes'];
    if (ob !== undefined) {
      if (!isObj(ob)) throw new BoardConfigError(`chip "${id}": optionBytes must be an object`);
      for (const [key, v] of Object.entries(ob)) {
        if (!['rdpr', 'user', 'data0', 'data1', 'wrpr'].includes(key)) throw new BoardConfigError(`chip "${id}": unknown optionBytes setting "${key}"`);
        const max = key === 'wrpr' ? 0xffff_ffff : 0xff;
        if (typeof v !== 'number' || !Number.isInteger(v) || v < 0 || v > max) throw new BoardConfigError(`chip "${id}": optionBytes.${key} must be a whole number 0…${max}`);
      }
    }
    const clock = c['clock'];
    if (clock !== undefined) {
      if (!isObj(clock)) throw new BoardConfigError(`chip "${id}": clock must be an object`);
      for (const [key, v] of Object.entries(clock)) {
        if (key === 'hseAvailable') {
          if (typeof v !== 'boolean') throw new BoardConfigError(`chip "${id}": clock.hseAvailable must be true or false`);
        } else if (key === 'hseTolerancePpm') {
          if (typeof v !== 'number' || !(v >= 0 && v <= 10_000)) throw new BoardConfigError(`chip "${id}": clock.hseTolerancePpm must be between 0 and 10000`);
        } else if (key === 'lsiHz') {
          // the limits of the datasheet (table 3-12) with some room for a test beyond them
          if (typeof v !== 'number' || !Number.isInteger(v) || v < 50_000 || v > 300_000) throw new BoardConfigError(`chip "${id}": clock.lsiHz must be a whole number between 50000 and 300000`);
        } else if (['hsiHz', 'hseHz', 'hsiStartupNs', 'hseStartupNs', 'pllStartupNs', 'lsiStartupNs'].includes(key)) {
          // frequencies are whole Hz (§6.2); start-up times whole nanoseconds
          if (typeof v !== 'number' || !Number.isInteger(v) || v <= 0 || v > 1e12) throw new BoardConfigError(`chip "${id}": clock.${key} must be a positive whole number`);
        } else throw new BoardConfigError(`chip "${id}": unknown clock setting "${key}"`);
      }
    }
    const ram = c['ramInit'];
    if (ram !== undefined && !(isObj(ram) && (ram['mode'] === 'zero' || ram['mode'] === 'random' || (ram['mode'] === 'fill' && Number.isInteger(ram['byte']))))) {
      throw new BoardConfigError(`chip "${id}": ramInit must be {"mode":"zero"|"random"} or {"mode":"fill","byte":n}`);
    }
    return c as unknown as ChipSpec;
  });
  // GDB ports (§10.3): explicit or 3333 + chip index; two chips must not share one
  const ports = new Map<number, string>();
  chips.forEach((c, k) => {
    const port = c.gdbPort ?? 3333 + k;
    const other = ports.get(port);
    if (other !== undefined) throw new BoardConfigError(`chips "${other}" and "${c.id}" use the same GDB port ${port}`);
    ports.set(port, c.id);
  });
  const components: ComponentSpec[] = [];
  const compRaw = raw['components'] ?? [];
  if (!Array.isArray(compRaw)) throw new BoardConfigError('"components" must be an array');
  for (const [k, c] of (compRaw as unknown[]).entries()) {
    if (!isObj(c)) throw new BoardConfigError(`components[${k}] must be an object`);
    const id = c['id'];
    if (typeof id !== 'string' || !ID.test(id)) throw new BoardConfigError(`components[${k}].id must be a name`);
    if (ids.has(id)) throw new BoardConfigError(`duplicate id "${id}"`);
    ids.add(id);
    if (typeof c['type'] !== 'string') throw new BoardConfigError(`component "${id}": "type" is required`);
    const desc = componentDesc(c['type']); // (an unknown type is an error of the board, which knows what it can create)
    if (version !== 3) {
      if (desc?.since === 3) throw needs3(`component "${id}": type "${c['type']}"`);
      // before version 3 the other side of an LED and of a button was on the ground when nothing else was said: say it (Q-044, K2)
      const short = (c['type'] === 'led' || c['type'] === 'button') && c['to'] === undefined;
      components.push((short ? { ...c, to: 'gnd' } : c) as unknown as ComponentSpec);
      continue;
    }
    for (const p of paramProblems(c as unknown as ComponentSpec)) throw new BoardConfigError(`component "${id}": "${p.param}" ${p.message}`);
    components.push(c as unknown as ComponentSpec);
  }
  const nets: NetSpec[] = [];
  const netRaw = raw['nets'] ?? [];
  if (!Array.isArray(netRaw)) throw new BoardConfigError('"nets" must be an array');
  const netIds = new Set<string>();
  const members = new Map<string, string>();
  for (const [k, n] of (netRaw as unknown[]).entries()) {
    if (!isObj(n)) throw new BoardConfigError(`nets[${k}] must be an object`);
    const id = n['id'];
    if (typeof id !== 'string' || id.length === 0) throw new BoardConfigError(`nets[${k}].id must be a non-empty string`);
    if (netIds.has(id)) throw new BoardConfigError(`duplicate net "${id}"`);
    netIds.add(id);
    const pins = n['pins'];
    if (!Array.isArray(pins) || pins.length < 1 || !pins.every((p) => typeof p === 'string')) throw new BoardConfigError(`net "${id}": "pins" must be a non-empty array of strings`);
    for (const ref of pins as string[]) {
      const dot = ref.indexOf('.');
      if (dot <= 0) throw new BoardConfigError(`net "${id}": "${ref}" is not of the form owner.pin`);
      const owner = ref.slice(0, dot);
      const pin = ref.slice(dot + 1);
      const chip = chips.find((c) => c.id === owner);
      if (chip !== undefined) {
        const part = partOf(chip.part);
        const isSupply = part.package.pins.some((p) => p.supply === pin);
        if (isSupply && version !== 3) throw needs3(`net "${id}": the supply pin "${ref}"`);
        if (!isSupply && !part.hasGpio(pin)) throw new BoardConfigError(`net "${id}": chip "${owner}" has no pin "${pin}" (${part.gpioText()})`);
        if (!isSupply && part.pinOf(pin) === null) throw new BoardConfigError(`net "${id}": ${pin} is not brought out in the package ${part.package.name} of the ${part.name} (chip "${owner}")`);
      } else {
        const comp = components.find((c) => c.id === owner);
        if (!comp) throw new BoardConfigError(`net "${id}": "${owner}" is neither a chip nor a component`);
        const terminal = componentDesc(comp.type)?.terminals.find((t) => t.name === pin); // (an unknown one is an error of the board)
        if (terminal?.since === 3 && version !== 3) throw needs3(`net "${id}": terminal "${ref}"`);
      }
      const prev = members.get(ref);
      if (prev !== undefined) throw new BoardConfigError(`"${ref}" is on two nets ("${prev}" and "${id}")`);
      members.set(ref, id);
    }
    nets.push({ id, pins: pins as string[] });
  }
  for (const c of components) {
    if (version !== 3) break;
    for (const { name, unlessWired: other } of componentDesc(c.type)?.params ?? []) {
      if (other !== undefined && c[name] !== undefined && members.has(`${c.id}.${other}`)) {
        throw new BoardConfigError(`component "${c.id}": "${name}" says where terminal "${other}" is, but it is wired to the net "${members.get(`${c.id}.${other}`)!}"; use one of them`);
      }
    }
  }
  if (raw['layout'] !== undefined && version !== 3) throw needs3('"layout"');
  const layout = parseLayout(raw['layout'], (m) => new BoardConfigError(m));
  const profile = raw['profile'];
  if (profile !== undefined && profile !== 'dev' && profile !== 'standalone') throw new BoardConfigError('profile must be "dev" or "standalone"');
  const seed = raw['seed'];
  if (seed !== undefined && !Number.isInteger(seed)) throw new BoardConfigError('seed must be an integer');
  const variations = parseVariations(raw['variations']);
  const gdbRaw = raw['gdb'];
  if (gdbRaw !== undefined && !(isObj(gdbRaw) && (gdbRaw['stopAll'] === undefined || typeof gdbRaw['stopAll'] === 'boolean') && Object.keys(gdbRaw).every((k) => k === 'stopAll'))) throw new BoardConfigError('gdb must be {"stopAll": true|false}');
  const scheduler = raw['scheduler'];
  if (scheduler !== undefined && scheduler !== 'causal' && scheduler !== 'lockstep') throw new BoardConfigError('scheduler must be "causal" or "lockstep"');
  const reverse = parseReverse(raw['reverse']);
  return {
    formatVersion: BOARD_FORMAT_VERSION,
    ...(typeof raw['name'] === 'string' ? { name: raw['name'] } : {}),
    ...(profile !== undefined ? { profile: profile as ProfileName } : {}),
    ...(seed !== undefined ? { seed: seed as number } : {}),
    ...(typeof raw['batchNs'] === 'number' ? { batchNs: raw['batchNs'] } : {}),
    ...(variations !== undefined ? { variations } : {}),
    ...(scheduler !== undefined ? { scheduler } : {}),
    ...(reverse !== undefined ? { reverse } : {}),
    ...(gdbRaw !== undefined ? { gdb: gdbRaw as { stopAll?: boolean } } : {}),
    chips,
    components,
    nets,
    ...(layout !== undefined ? { layout } : {}),
  };
}

function parseReverse(v: unknown): BoardSpec['reverse'] {
  if (v === undefined || typeof v === 'boolean') return v;
  if (!isObj(v)) throw new BoardConfigError('reverse must be true, false or {"intervalMs": …, "budgetMiB": …}');
  for (const [k, x] of Object.entries(v)) {
    if (k !== 'intervalMs' && k !== 'budgetMiB') throw new BoardConfigError(`reverse: unknown setting "${k}"`);
    if (typeof x !== 'number' || !(x > 0) || !Number.isFinite(x)) throw new BoardConfigError(`reverse.${k} must be a positive number`);
  }
  return v as BoardSpec['reverse'];
}

function parseVariations(v: unknown): VariationsSpec | undefined {
  if (v === undefined || typeof v === 'boolean') return v;
  if (!isObj(v)) throw new BoardConfigError('variations must be true, false or an object');
  for (const k of Object.keys(v)) if (!['enabled', 'items', 'hsiRange'].includes(k)) throw new BoardConfigError(`variations: unknown setting "${k}"`);
  if (v['enabled'] !== undefined && typeof v['enabled'] !== 'boolean') throw new BoardConfigError('variations.enabled must be true or false');
  if (v['hsiRange'] !== undefined && v['hsiRange'] !== 'room' && v['hsiRange'] !== 'full') throw new BoardConfigError('variations.hsiRange must be "room" or "full"');
  const items = v['items'];
  if (items !== undefined) {
    if (!isObj(items)) throw new BoardConfigError('variations.items must be an object');
    for (const [k, on] of Object.entries(items)) {
      if (!(VARIATION_ITEMS as readonly string[]).includes(k)) throw new BoardConfigError(`variations.items: unknown item "${k}" (${VARIATION_ITEMS.join(', ')})`);
      if (typeof on !== 'boolean') throw new BoardConfigError(`variations.items.${k} must be true or false`);
    }
  }
  return v as VariationsSpec;
}

/** A file named by `timing.table` is read by the program that opens the board (`core` has no file system); the ids of the shipped tables are looked up here. */
function machineTiming(id: string, t: NonNullable<ChipSpec['timing']>): NonNullable<MachineConfig['timing']> {
  if (typeof t === 'string') return { model: t };
  const model = t.model ?? 'calibrated';
  if (t.table === undefined) return { model };
  if (typeof t.table !== 'string') return { model, table: t.table };
  if (!TIMING_TABLE_IDS.includes(t.table)) throw new BoardConfigError(`chip "${id}": timing.table "${t.table}" is a file, and this program has not read it (known ids: ${TIMING_TABLE_IDS.join(', ')})`);
  return { model, table: defaultTimingTable(t.table) };
}

/** The board data with the tables of `timing.table` files put in as data: `read` returns the text of the file at the path the board names. */
export function resolveTimingTables(spec: BoardSpec, read: (file: string) => string): BoardSpec {
  return {
    ...spec,
    chips: spec.chips.map((c) => {
      const t = c.timing;
      if (typeof t !== 'object' || typeof t.table !== 'string' || TIMING_TABLE_IDS.includes(t.table)) return c;
      let table: TimingTable;
      try {
        table = validateTimingTable(JSON.parse(read(t.table)));
      } catch (e) {
        throw new BoardConfigError(`chip "${c.id}": timing.table "${t.table}": ${e instanceof Error ? e.message : String(e)}`);
      }
      return { ...c, timing: { ...t, table } };
    }),
  };
}

/** The chip part of a specification as machine configuration (everything except `firmware`, `name`, `gdbPort`). */
export function chipSpecToMachineConfig(c: ChipSpec): MachineConfig {
  return {
    chipId: c.id,
    ...(c.part !== undefined ? { part: c.part } : {}),
    ...(c.clock !== undefined ? { clock: c.clock } : {}),
    ...(c.uid !== undefined ? { uid: c.uid } : {}),
    ...(c.timing !== undefined ? { timing: machineTiming(c.id, c.timing) } : {}),
    ...(c.debuggerAttached !== undefined ? { debuggerAttached: c.debuggerAttached } : {}),
    ...(c.strict !== undefined ? { strict: c.strict } : {}),
    ...(c.vdd !== undefined ? { vdd: c.vdd } : {}),
    ...(c.optionBytes !== undefined ? { optionBytes: c.optionBytes } : {}),
    ...(c.ramInit !== undefined ? { ramInit: c.ramInit } : {}),
    ...(c.debugHostDelayCycles !== undefined ? { debugHostDelayCycles: c.debugHostDelayCycles } : {}),
  };
}

/**
 * Board configuration (as `Board` takes it) from a validated specification. `defaults.reverse` is what the host wants when the file says
 * nothing about the recording (the desktop app records, the CLI does not).
 */
export function specToBoardConfig(spec: BoardSpec, defaults: { readonly reverse?: boolean } = {}): BoardConfig {
  const rv = spec.reverse ?? defaults.reverse;
  return {
    ...(rv === undefined || typeof rv === 'boolean'
      ? rv === undefined ? {} : { reverse: rv }
      : { reverse: { ...(rv.intervalMs !== undefined ? { intervalNs: Math.round(rv.intervalMs * 1e6) } : {}), ...(rv.budgetMiB !== undefined ? { budgetBytes: Math.round(rv.budgetMiB * 1048576) } : {}) } }),
    chips: spec.chips.map(chipSpecToMachineConfig),
    ...(spec.seed !== undefined ? { seed: spec.seed } : {}),
    ...(spec.profile !== undefined ? { profile: spec.profile } : {}),
    ...(spec.batchNs !== undefined ? { batchNs: spec.batchNs } : {}),
    ...(spec.variations !== undefined ? { variations: spec.variations } : {}),
    ...(spec.scheduler !== undefined ? { scheduler: spec.scheduler } : {}),
    ...(spec.gdb !== undefined ? { gdb: spec.gdb } : {}),
    components: spec.components,
    nets: spec.nets,
    openTerminals: true, // (`parseBoardJson` has written the short form into the boards of the older versions)
  };
}
