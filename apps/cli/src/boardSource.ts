// Where a board comes from (ZADANI.md §6.9): a board.json, or a generator `gen.mjs` that exports `(params) => board`
// (Node ESM; N chips in a ring, firmware by role, deviations of clocks, variants of the wiring …). `core` receives only the
// resulting configuration as data; the firmware paths of the file are resolved here.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseBoardJson, resolveTimingTables } from '@ch32v003/core';
import type { BoardSpec } from '@ch32v003/core';

export type ParamValue = string | number;
export type Params = Readonly<Record<string, ParamValue>>;

export interface BoardSource {
  readonly path: string;
  /** Plain board data for the given parameters, firmware paths absolute. */
  instantiate(params: Params): Promise<BoardSpec>;
  readonly generated: boolean;
}

/** `5` → 5, `0x10` → 16, anything else stays a string. */
export function parseParamValue(text: string): ParamValue {
  if (/^-?\d+(\.\d+)?$/.test(text) || /^0x[0-9a-f]+$/i.test(text)) return Number(text);
  return text;
}

/** Firmware paths absolute; the `timing.table` files of the board (relative to it) read into the data. */
function absolutize(spec: BoardSpec, baseDir: string): BoardSpec {
  const withTables = resolveTimingTables(spec, (table) => readFileSync(path.resolve(baseDir, table), 'utf8'));
  return { ...withTables, chips: withTables.chips.map((c) => (c.firmware !== undefined ? { ...c, firmware: path.resolve(baseDir, c.firmware) } : c)) };
}

export async function openBoardSource(file: string): Promise<BoardSource> {
  const abs = path.resolve(file);
  const dir = path.dirname(abs);
  if (/\.(mjs|js|cjs)$/.test(abs)) {
    const mod = (await import(pathToFileURL(abs).href)) as Record<string, unknown>;
    const gen = (mod['default'] ?? mod['board'] ?? mod['generate']) as unknown;
    if (typeof gen !== 'function') throw new Error(`${file}: the generator must export a function (params) => board (default export)`);
    return {
      path: abs,
      generated: true,
      async instantiate(params) {
        const board = (await (gen as (p: Params) => unknown)({ ...params })) as unknown;
        return absolutize(parseBoardJson(typeof board === 'string' ? board : JSON.parse(JSON.stringify(board))), dir);
      },
    };
  }
  const text = readFileSync(abs, 'utf8');
  const spec = absolutize(parseBoardJson(text), dir);
  return { path: abs, generated: false, instantiate: () => Promise.resolve(spec) };
}

/** The board data with firmware paths relative to `dir` (a board.json that can be opened in the UI from there). */
export function relativizeBoard(spec: BoardSpec, dir: string): BoardSpec {
  return { ...spec, chips: spec.chips.map((c) => (c.firmware !== undefined ? { ...c, firmware: path.relative(dir, c.firmware).split(path.sep).join('/') } : c)) };
}
