// Timing parameter table: schema, validation, fingerprint (ZADANI.md §5.11.2).
import { fingerprint } from '../util/hash';
import { TIMING_PARAMS, TIMING_PARAM_IDS, paramsOfCore } from './params';

export type ParamSource = 'measured' | 'published' | 'estimate';

export interface TimingParam {
  readonly id: string;
  /** Cycles. */
  readonly value: number;
  readonly source: ParamSource;
  /** Measurement ID + protocol, or URL + commit + file:line, or justification of the estimate. */
  readonly ref: string;
  /** Spread observed on real hardware (also used by the variation mode, ZADANI.md §6.8). */
  readonly tolerance?: number;
  readonly note?: string;
}

export interface TimingTableHeader {
  readonly version: string;
  readonly date: string;
  readonly origin: string;
  /** ESIG UID of the measured chip, or null. */
  readonly chipUid: string | null;
  /** Version of the calibration firmware, or null. */
  readonly calibrationFirmware: string | null;
  /** Core the table is for (`V2A` when the table does not say, as in all tables before M21): it decides which parameters it has. */
  readonly core: string;
  /** Part the table was measured on (M24, §5.11.6); tables before M24 and the shipped ones do not say. */
  readonly part?: string;
  /** How many calibration logs and how many pieces (chips) the measured numbers come from. */
  readonly protocols?: number;
  readonly pieces?: number;
  /** `false`: the calibration found that the model does not explain the measurement, or the validation test failed (§5.11.3); a board that uses the table warns. */
  readonly valid?: boolean;
}

/** Version of the format of a table (§5.11.2): 2 (2026-12-13) the model after the measurement on the chip, 3 (2026-12-19) after the final measurement (Q1–Q7). */
export const TIMING_TABLE_FORMAT = 3;

export interface TimingTable {
  readonly formatVersion: typeof TIMING_TABLE_FORMAT;
  readonly header: TimingTableHeader;
  readonly params: readonly TimingParam[];
}

export class TimingTableError extends Error {
  constructor(message: string) {
    super(`invalid timing table: ${message}`);
    this.name = 'TimingTableError';
  }
}

const SOURCES: readonly string[] = ['measured', 'published', 'estimate'];

function isObj(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function str(v: unknown, what: string): string {
  if (typeof v !== 'string' || v.length === 0) throw new TimingTableError(`${what} must be a non-empty string`);
  return v;
}

function nullableStr(v: unknown, what: string): string | null {
  if (v === null) return null;
  return str(v, what);
}

function count(v: unknown, what: string): number {
  if (typeof v !== 'number' || !Number.isInteger(v) || v < 1) throw new TimingTableError(`${what} must be a positive whole number`);
  return v;
}

function flag(v: unknown, what: string): boolean {
  if (typeof v !== 'boolean') throw new TimingTableError(`${what} must be true or false`);
  return v;
}

/** Validate untrusted data and return a typed table; any problem is an error. */
export function validateTimingTable(data: unknown): TimingTable {
  if (!isObj(data)) throw new TimingTableError('root must be an object');
  if (data['formatVersion'] !== TIMING_TABLE_FORMAT) {
    // 2 (2026-12-13): the model after the measurement on the chip (docs/ANALYZA-Q024.md); 3 (2026-12-19): the model after the final measurement
    // (Q1–Q7, docs/TIMING.md): `data.*.same` mean something else, exec.ecall.* are gone, dma.req.delay and dma.tc.delay are new
    const v = data['formatVersion'];
    const hint = v === 1 || v === 2 ? `: a table of format ${String(v)} belongs to the timing model before ${v === 1 ? '2026-12-13' : '2026-12-19'}, measure it again with emu calibrate` : '';
    throw new TimingTableError(`unsupported formatVersion ${String(v)} (expected ${TIMING_TABLE_FORMAT})${hint}`);
  }
  const h = data['header'];
  if (!isObj(h)) throw new TimingTableError('header must be an object');
  const header: TimingTableHeader = {
    version: str(h['version'], 'header.version'),
    date: str(h['date'], 'header.date'),
    origin: str(h['origin'], 'header.origin'),
    chipUid: nullableStr(h['chipUid'], 'header.chipUid'),
    calibrationFirmware: nullableStr(h['calibrationFirmware'], 'header.calibrationFirmware'),
    core: h['core'] === undefined ? 'V2A' : str(h['core'], 'header.core'),
    ...(h['part'] !== undefined ? { part: str(h['part'], 'header.part') } : {}),
    ...(h['protocols'] !== undefined ? { protocols: count(h['protocols'], 'header.protocols') } : {}),
    ...(h['pieces'] !== undefined ? { pieces: count(h['pieces'], 'header.pieces') } : {}),
    ...(h['valid'] !== undefined ? { valid: flag(h['valid'], 'header.valid') } : {}),
  };
  const known = paramsOfCore(header.core);
  if (!TIMING_PARAMS.some((x) => x.core === header.core)) throw new TimingTableError(`header.core "${header.core}" is not a core with parameters of its own (V2A, V2C)`);
  const raw = data['params'];
  if (!Array.isArray(raw)) throw new TimingTableError('params must be an array');
  const seen = new Set<string>();
  const params: TimingParam[] = [];
  for (const item of raw as unknown[]) {
    if (!isObj(item)) throw new TimingTableError('every parameter must be an object');
    const id = str(item['id'], 'parameter id');
    if (!TIMING_PARAM_IDS.has(id)) throw new TimingTableError(`unknown parameter "${id}"`);
    if (!known.has(id)) throw new TimingTableError(`parameter "${id}" does not belong to a table of core ${header.core}`);
    if (seen.has(id)) throw new TimingTableError(`duplicate parameter "${id}"`);
    seen.add(id);
    const value = item['value'];
    if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) {
      throw new TimingTableError(`${id}: value must be a non-negative integer number of cycles`);
    }
    const source = item['source'];
    if (typeof source !== 'string' || !SOURCES.includes(source)) {
      throw new TimingTableError(`${id}: source must be one of ${SOURCES.join(', ')}`);
    }
    const ref = str(item['ref'], `${id}: ref`);
    const tol = item['tolerance'];
    if (tol !== undefined && (typeof tol !== 'number' || !Number.isInteger(tol) || tol < 0)) {
      throw new TimingTableError(`${id}: tolerance must be a non-negative integer`);
    }
    const note = item['note'];
    if (note !== undefined && typeof note !== 'string') throw new TimingTableError(`${id}: note must be a string`);
    const param: TimingParam = {
      id,
      value,
      source: source as ParamSource,
      ref,
      ...(tol !== undefined ? { tolerance: tol as number } : {}),
      ...(note !== undefined ? { note: note as string } : {}),
    };
    params.push(param);
  }
  for (const { id, optional } of TIMING_PARAMS) {
    if (known.has(id) && !seen.has(id) && optional !== true) throw new TimingTableError(`missing parameter "${id}"`);
  }
  return { formatVersion: TIMING_TABLE_FORMAT, header, params };
}

/** Fingerprint of everything that influences emulated timing (ids, values, tolerances). */
export function timingTableHash(table: TimingTable): string {
  const items = [...table.params]
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    .map((p) => `${p.id}=${p.value}±${p.tolerance ?? 0}`);
  return fingerprint(items.join(';'));
}

/** Lookup by ID (not for hot paths: values are copied into the decode cache). */
export class TimingValues {
  private readonly byId = new Map<string, TimingParam>();
  constructor(readonly table: TimingTable) {
    for (const p of table.params) this.byId.set(p.id, p);
  }
  value(id: string): number {
    const p = this.byId.get(id);
    if (!p) throw new TimingTableError(`unknown parameter "${id}"`);
    return p.value;
  }
  tolerance(id: string): number {
    const p = this.byId.get(id);
    if (!p) throw new TimingTableError(`unknown parameter "${id}"`);
    return p.tolerance ?? 0;
  }
}
