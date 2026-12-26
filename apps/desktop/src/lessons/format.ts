// Format of a lesson (ZADANI.md §12.1, docs/LESSONS.md). A lesson is DATA: the board (a `board.json` inline), the firmware and source files it
// uses, and a list of steps. A step has a text (Markdown, English), an anchor of the user interface, a condition that says it is done (a
// declarative expression over the state of the board, not code) and a reference solution (what the user would do, as data). The same data run in
// the application (M17) and on the web page (M18), and a test walks every lesson through its reference solution, so a lesson cannot get stale.
//
// This module has no Vue, DOM or Node dependency: the web documentation (M18) imports it as it is.
import { parseBoardJson } from '@ch32v003/core';
import type { BoardSpec } from '@ch32v003/core';

export const LESSON_FORMAT_VERSION = 1;

export type CompareOp = 'eq' | 'ne' | 'lt' | 'le' | 'gt' | 'ge';
export const COMPARE_OPS: readonly CompareOp[] = ['eq', 'ne', 'lt', 'le', 'gt', 'ge'];

/** A source line: `file` is the file name (or the end of its path) as the line table of the firmware names it. */
export interface LineRef {
  readonly file: string;
  readonly line: number;
}

/** Conditions; the set of kinds is FIXED and grows only with code and a test (§12.1). */
export type Condition =
  /** All / any of the conditions hold; `not` negates one. */
  | { readonly kind: 'all'; readonly of: readonly Condition[] }
  | { readonly kind: 'any'; readonly of: readonly Condition[] }
  | { readonly kind: 'not'; readonly of: Condition }
  /** The board runs / does not run (a stopped board has every chip halted). */
  | { readonly kind: 'boardRunning'; readonly running: boolean }
  /** The board stands in the past of the recording (reverse debugging) or in the present; `atStart` / `atEnd`: at the very beginning / end of the recording (the ends of the slider). */
  | { readonly kind: 'timeline'; readonly inPast?: boolean; readonly atStart?: boolean; readonly atEnd?: boolean }
  /** The speed mode of the board: `realtime` or `max`. */
  | { readonly kind: 'speed'; readonly mode: 'realtime' | 'max' }
  /** Board time compared with `ms`. */
  | { readonly kind: 'boardTime'; readonly op: CompareOp; readonly ms: number }
  /** The chip is running / sleeping / halted. */
  | { readonly kind: 'chipState'; readonly chip: string; readonly state: 'running' | 'sleeping' | 'halted' }
  /** The chip is halted, optionally for a reason (`breakpoint`, `step`, `pause`, `ebreak`, `reset`), on a source line or inside a function. */
  | { readonly kind: 'chipStopped'; readonly chip: string; readonly reason?: string; readonly line?: LineRef; readonly symbol?: string }
  /** A breakpoint is set on a source line (at least on one of its addresses) or at a function. */
  | { readonly kind: 'breakpoint'; readonly chip: string; readonly line?: LineRef; readonly symbol?: string }
  /** The console of the chip contains `text` (`count` times at least, default 1). */
  | { readonly kind: 'console'; readonly chip: string; readonly text: string; readonly count?: number }
  /** The number of edges of the net from the start of the board compared with `value`. */
  | { readonly kind: 'netEdges'; readonly net: string; readonly op: CompareOp; readonly value: number }
  /** The level of a pin (`chip.PD6`). */
  | { readonly kind: 'pinLevel'; readonly pin: string; readonly level: 0 | 1 }
  /** A register of a chip (`x0`…`x15`, ABI names, `pc`) compared with a number. */
  | { readonly kind: 'register'; readonly chip: string; readonly reg: string; readonly op: CompareOp; readonly value: number }
  /** A variable of the firmware (an object symbol; `size` 1, 2 or 4 bytes, unsigned, little endian) compared with a number. */
  | { readonly kind: 'variable'; readonly chip: string; readonly symbol: string; readonly size?: 1 | 2 | 4; readonly op: CompareOp; readonly value: number }
  /** A component of the type is wired to the pin (also through a resistor); `lit`: an LED that lights / does not. Its name does not matter: the user draws it. */
  | { readonly kind: 'componentOn'; readonly type: string; readonly pin: string; readonly lit?: boolean }
  /** A button is held / released. */
  | { readonly kind: 'buttonPressed'; readonly component: string; readonly pressed: boolean }
  /** The panel (`registers`, `console`, …: the ids of the fold arrows) is open. */
  | { readonly kind: 'panelOpen'; readonly panel: string }
  /** The panel of this chip is the one shown. */
  | { readonly kind: 'chipSelected'; readonly chip: string }
  /** The logic analyzer shows all these nets. */
  | { readonly kind: 'analyzerShows'; readonly nets: readonly string[] };

export type ConditionKind = Condition['kind'];

/** Commands of the protocol a reference solution may send (the ones a user triggers with a click). */
export const SOLUTION_COMMANDS = [
  'run', 'pause', 'step', 'stepOver', 'stepOut', 'stepBack', 'reverseContinue', 'reset', 'resetChip', 'setSpeed',
  'setButton', 'setAnalog', 'setTouch', 'setPin', 'setDeviceValue', 'consoleInput', 'seek',
] as const;

/** What the reference solution of a step does. */
export type SolutionAction =
  /** A command of the protocol, exactly as the window sends it (see `SOLUTION_COMMANDS`). */
  | { readonly do: 'send'; readonly command: { readonly type: string } & Readonly<Record<string, unknown>> }
  /** A breakpoint on a source line (all its addresses) or at a function, through the line table / symbols of the chip. */
  | { readonly do: 'breakAtLine'; readonly chip: string; readonly line: LineRef }
  | { readonly do: 'breakAtSymbol'; readonly chip: string; readonly symbol: string }
  /** Go to a point of the recording: `fraction` 0 = its start, 1 = its end (the slider). */
  | { readonly do: 'seek'; readonly fraction: number }
  | { readonly do: 'selectChip'; readonly chip: string }
  /** The board the user draws in this step, with the programs that are in the chips (the board editor, M31). */
  | { readonly do: 'applyBoard'; readonly board: BoardSpec }
  | { readonly do: 'openPanel'; readonly panel: string }
  | { readonly do: 'showNets'; readonly nets: readonly string[] };

export interface LessonStep {
  readonly id: string;
  readonly title: string;
  /** Markdown (a small subset, `markdown.ts`), English. */
  readonly text: string;
  /** What "Show me" highlights: the name of a `data-tour` anchor, optionally `name@id` for one of several elements (the `data-tour-id`). */
  readonly anchor: string;
  readonly done: Condition;
  /**
   * What happens when the condition holds: `auto` (default) the guide goes on by itself, `manual` the step shows it is done and waits for **Next**.
   * A step the user does not act in (the board does it: "wait until the console shows …", "watch the LED") is `manual`: it would be over
   * before it was read.
   */
  readonly advance: 'auto' | 'manual';
  readonly solution: readonly SolutionAction[];
}

export interface Lesson {
  readonly formatVersion: 1;
  readonly id: string;
  readonly title: string;
  readonly summary: string;
  /** The lesson needs a window that only the application has (the board editor): the web does not offer it. */
  readonly application: boolean;
  /** The board: the text of a `board.json`; a chip's `firmware` is a file name in `firmware/prebuilt` (the directory does not matter). */
  readonly board: BoardSpec;
  /** The same board as the text of a `board.json` (what `openBoard` carries). */
  readonly boardText: string;
  /** Source files for the source view: paths below `firmware/` (`debug_target/debug_target.c`). */
  readonly sources: readonly string[];
  /** Speed the board runs at in the lesson (default: real time). */
  readonly speed: 'realtime' | 'max';
  readonly steps: readonly LessonStep[];
}

export class LessonFormatError extends Error {
  constructor(message: string) {
    super(`lesson: ${message}`);
    this.name = 'LessonFormatError';
  }
}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const ID = /^[a-z0-9][a-z0-9-]*$/;
const ANCHOR = /^[a-z][a-z0-9-]*(@[A-Za-z0-9_.-]+)?$/;

function str(o: Obj, key: string, where: string): string {
  const v = o[key];
  if (typeof v !== 'string' || v === '') throw new LessonFormatError(`${where}: "${key}" must be a non-empty string`);
  return v;
}
function num(o: Obj, key: string, where: string): number {
  const v = o[key];
  if (typeof v !== 'number' || !Number.isFinite(v)) throw new LessonFormatError(`${where}: "${key}" must be a number`);
  return v;
}
function bool(o: Obj, key: string, where: string): boolean {
  const v = o[key];
  if (typeof v !== 'boolean') throw new LessonFormatError(`${where}: "${key}" must be true or false`);
  return v;
}
function oneOf<T extends string>(o: Obj, key: string, allowed: readonly T[], where: string): T {
  const v = o[key];
  if (typeof v !== 'string' || !(allowed as readonly string[]).includes(v)) throw new LessonFormatError(`${where}: "${key}" must be one of ${allowed.join(', ')}`);
  return v as T;
}
function pinOf(o: Obj, where: string): string {
  const pin = str(o, 'pin', where);
  if (!/^[A-Za-z][A-Za-z0-9_-]*\.P[A-Z][0-9]+$/.test(pin)) throw new LessonFormatError(`${where}: "pin" must look like chip0.PD6`);
  return pin;
}
function lineRef(v: unknown, where: string): LineRef {
  if (!isObj(v)) throw new LessonFormatError(`${where}: "line" must be {file, line}`);
  const line = num(v, 'line', where);
  if (!Number.isInteger(line) || line < 1) throw new LessonFormatError(`${where}: line number must be a whole number >= 1`);
  return { file: str(v, 'file', where), line };
}
const KNOWN = (o: Obj, allowed: readonly string[], where: string): void => {
  for (const k of Object.keys(o)) if (!allowed.includes(k)) throw new LessonFormatError(`${where}: unknown field "${k}"`);
};

/** Validate a condition (untrusted data) and return it typed; any problem is an error naming the place. */
export function parseCondition(raw: unknown, where: string): Condition {
  if (!isObj(raw)) throw new LessonFormatError(`${where}: a condition must be an object`);
  const kind = raw['kind'];
  const w = `${where} (${String(kind)})`;
  switch (kind) {
    case 'all':
    case 'any': {
      KNOWN(raw, ['kind', 'of'], w);
      const of = raw['of'];
      if (!Array.isArray(of) || of.length === 0) throw new LessonFormatError(`${w}: "of" must be a non-empty list`);
      return { kind, of: of.map((c, i) => parseCondition(c, `${where}.of[${i}]`)) };
    }
    case 'not':
      KNOWN(raw, ['kind', 'of'], w);
      return { kind, of: parseCondition(raw['of'], `${where}.of`) };
    case 'boardRunning':
      KNOWN(raw, ['kind', 'running'], w);
      return { kind, running: bool(raw, 'running', w) };
    case 'timeline': {
      KNOWN(raw, ['kind', 'inPast', 'atStart', 'atEnd'], w);
      if (raw['inPast'] === undefined && raw['atStart'] === undefined && raw['atEnd'] === undefined) throw new LessonFormatError(`${w}: give "inPast", "atStart" or "atEnd"`);
      return {
        kind,
        ...(raw['inPast'] !== undefined ? { inPast: bool(raw, 'inPast', w) } : {}),
        ...(raw['atStart'] !== undefined ? { atStart: bool(raw, 'atStart', w) } : {}),
        ...(raw['atEnd'] !== undefined ? { atEnd: bool(raw, 'atEnd', w) } : {}),
      };
    }
    case 'speed':
      KNOWN(raw, ['kind', 'mode'], w);
      return { kind, mode: oneOf(raw, 'mode', ['realtime', 'max'], w) };
    case 'boardTime':
      KNOWN(raw, ['kind', 'op', 'ms'], w);
      return { kind, op: oneOf(raw, 'op', COMPARE_OPS, w), ms: num(raw, 'ms', w) };
    case 'chipState':
      KNOWN(raw, ['kind', 'chip', 'state'], w);
      return { kind, chip: str(raw, 'chip', w), state: oneOf(raw, 'state', ['running', 'sleeping', 'halted'], w) };
    case 'chipStopped': {
      KNOWN(raw, ['kind', 'chip', 'reason', 'line', 'symbol'], w);
      return {
        kind,
        chip: str(raw, 'chip', w),
        ...(raw['reason'] !== undefined ? { reason: str(raw, 'reason', w) } : {}),
        ...(raw['line'] !== undefined ? { line: lineRef(raw['line'], w) } : {}),
        ...(raw['symbol'] !== undefined ? { symbol: str(raw, 'symbol', w) } : {}),
      };
    }
    case 'breakpoint': {
      KNOWN(raw, ['kind', 'chip', 'line', 'symbol'], w);
      if ((raw['line'] === undefined) === (raw['symbol'] === undefined)) throw new LessonFormatError(`${w}: give exactly one of "line" and "symbol"`);
      return { kind, chip: str(raw, 'chip', w), ...(raw['line'] !== undefined ? { line: lineRef(raw['line'], w) } : { symbol: str(raw, 'symbol', w) }) };
    }
    case 'console': {
      KNOWN(raw, ['kind', 'chip', 'text', 'count'], w);
      const count = raw['count'] === undefined ? undefined : num(raw, 'count', w);
      return { kind, chip: str(raw, 'chip', w), text: str(raw, 'text', w), ...(count !== undefined ? { count } : {}) };
    }
    case 'netEdges':
      KNOWN(raw, ['kind', 'net', 'op', 'value'], w);
      return { kind, net: str(raw, 'net', w), op: oneOf(raw, 'op', COMPARE_OPS, w), value: num(raw, 'value', w) };
    case 'pinLevel': {
      KNOWN(raw, ['kind', 'pin', 'level'], w);
      const pin = pinOf(raw, w);
      const level = num(raw, 'level', w);
      if (level !== 0 && level !== 1) throw new LessonFormatError(`${w}: "level" must be 0 or 1`);
      return { kind, pin, level };
    }
    case 'register':
      KNOWN(raw, ['kind', 'chip', 'reg', 'op', 'value'], w);
      return { kind, chip: str(raw, 'chip', w), reg: str(raw, 'reg', w), op: oneOf(raw, 'op', COMPARE_OPS, w), value: num(raw, 'value', w) };
    case 'variable': {
      KNOWN(raw, ['kind', 'chip', 'symbol', 'size', 'op', 'value'], w);
      const size = raw['size'] === undefined ? undefined : num(raw, 'size', w);
      if (size !== undefined && size !== 1 && size !== 2 && size !== 4) throw new LessonFormatError(`${w}: "size" must be 1, 2 or 4`);
      return { kind, chip: str(raw, 'chip', w), symbol: str(raw, 'symbol', w), ...(size !== undefined ? { size } : {}), op: oneOf(raw, 'op', COMPARE_OPS, w), value: num(raw, 'value', w) };
    }
    case 'componentOn':
      KNOWN(raw, ['kind', 'type', 'pin', 'lit'], w);
      return { kind, type: str(raw, 'type', w), pin: pinOf(raw, w), ...(raw['lit'] !== undefined ? { lit: bool(raw, 'lit', w) } : {}) };
    case 'buttonPressed':
      KNOWN(raw, ['kind', 'component', 'pressed'], w);
      return { kind, component: str(raw, 'component', w), pressed: bool(raw, 'pressed', w) };
    case 'panelOpen':
      KNOWN(raw, ['kind', 'panel'], w);
      return { kind, panel: str(raw, 'panel', w) };
    case 'chipSelected':
      KNOWN(raw, ['kind', 'chip'], w);
      return { kind, chip: str(raw, 'chip', w) };
    case 'analyzerShows': {
      KNOWN(raw, ['kind', 'nets'], w);
      const nets = raw['nets'];
      if (!Array.isArray(nets) || nets.length === 0 || !nets.every((n) => typeof n === 'string' && n !== '')) throw new LessonFormatError(`${w}: "nets" must be a non-empty list of net names`);
      return { kind, nets: nets as string[] };
    }
    default:
      throw new LessonFormatError(`${where}: unknown condition kind "${String(kind)}"`);
  }
}

function parseAction(raw: unknown, where: string): SolutionAction {
  if (!isObj(raw)) throw new LessonFormatError(`${where}: an action must be an object`);
  const what = raw['do'];
  const w = `${where} (${String(what)})`;
  switch (what) {
    case 'send': {
      KNOWN(raw, ['do', 'command'], w);
      const c = raw['command'];
      if (!isObj(c) || typeof c['type'] !== 'string') throw new LessonFormatError(`${w}: "command" must be a command of the protocol ({"type": …})`);
      if (!(SOLUTION_COMMANDS as readonly string[]).includes(c['type'])) throw new LessonFormatError(`${w}: the command "${c['type']}" is not one a lesson may send (${SOLUTION_COMMANDS.join(', ')})`);
      return { do: 'send', command: c as { type: string } };
    }
    case 'breakAtLine':
      KNOWN(raw, ['do', 'chip', 'line'], w);
      return { do: 'breakAtLine', chip: str(raw, 'chip', w), line: lineRef(raw['line'], w) };
    case 'breakAtSymbol':
      KNOWN(raw, ['do', 'chip', 'symbol'], w);
      return { do: 'breakAtSymbol', chip: str(raw, 'chip', w), symbol: str(raw, 'symbol', w) };
    case 'seek': {
      KNOWN(raw, ['do', 'fraction'], w);
      const f = num(raw, 'fraction', w);
      if (f < 0 || f > 1) throw new LessonFormatError(`${w}: "fraction" must be between 0 and 1`);
      return { do: 'seek', fraction: f };
    }
    case 'selectChip':
      KNOWN(raw, ['do', 'chip'], w);
      return { do: 'selectChip', chip: str(raw, 'chip', w) };
    case 'applyBoard':
      KNOWN(raw, ['do', 'board'], w);
      try {
        return { do: 'applyBoard', board: parseBoardJson(raw['board']) };
      } catch (e) {
        throw new LessonFormatError(`${w}: the board is wrong: ${e instanceof Error ? e.message : String(e)}`);
      }
    case 'openPanel':
      KNOWN(raw, ['do', 'panel'], w);
      return { do: 'openPanel', panel: str(raw, 'panel', w) };
    case 'showNets': {
      KNOWN(raw, ['do', 'nets'], w);
      const nets = raw['nets'];
      if (!Array.isArray(nets) || nets.length === 0 || !nets.every((n) => typeof n === 'string' && n !== '')) throw new LessonFormatError(`${w}: "nets" must be a non-empty list of net names`);
      return { do: 'showNets', nets: nets as string[] };
    }
    default:
      throw new LessonFormatError(`${where}: unknown action "${String(what)}"`);
  }
}

/** Validate a lesson (untrusted data, or its text) and return it typed. Every problem is an error that names the place. */
export function parseLesson(data: unknown): Lesson {
  const raw: unknown = typeof data === 'string' ? JSON.parse(data) : data;
  if (!isObj(raw)) throw new LessonFormatError('the root must be an object');
  KNOWN(raw, ['formatVersion', 'id', 'title', 'summary', 'application', 'board', 'sources', 'speed', 'steps'], 'lesson');
  if (raw['formatVersion'] !== LESSON_FORMAT_VERSION) throw new LessonFormatError(`unsupported formatVersion ${String(raw['formatVersion'])} (this version reads ${LESSON_FORMAT_VERSION})`);
  const id = str(raw, 'id', 'lesson');
  if (!ID.test(id)) throw new LessonFormatError(`"id" must be lower-case words and digits joined by - (got "${id}")`);
  let board: BoardSpec;
  try {
    board = parseBoardJson(raw['board']);
  } catch (e) {
    throw new LessonFormatError(`${id}: the board is wrong: ${e instanceof Error ? e.message : String(e)}`);
  }
  const sourcesRaw = raw['sources'] ?? [];
  if (!Array.isArray(sourcesRaw) || !sourcesRaw.every((s) => typeof s === 'string' && s !== '')) throw new LessonFormatError('"sources" must be a list of file names');
  const speed = raw['speed'] === undefined ? 'realtime' : oneOf(raw, 'speed', ['realtime', 'max'], 'lesson');
  const stepsRaw = raw['steps'];
  if (!Array.isArray(stepsRaw) || stepsRaw.length === 0) throw new LessonFormatError('"steps" must be a non-empty list');
  const seen = new Set<string>();
  const steps = stepsRaw.map((s: unknown, k): LessonStep => {
    const where = `${id} step ${k + 1}`;
    if (!isObj(s)) throw new LessonFormatError(`${where}: must be an object`);
    KNOWN(s, ['id', 'title', 'text', 'anchor', 'done', 'advance', 'solution'], where);
    const sid = str(s, 'id', where);
    if (!ID.test(sid)) throw new LessonFormatError(`${where}: "id" must be lower-case words joined by -`);
    if (seen.has(sid)) throw new LessonFormatError(`${where}: duplicate step id "${sid}"`);
    seen.add(sid);
    const anchor = str(s, 'anchor', where);
    if (!ANCHOR.test(anchor)) throw new LessonFormatError(`${where}: "anchor" must be the name of a data-tour anchor (optionally name@id)`);
    const sol = s['solution'];
    if (!Array.isArray(sol) || sol.length === 0) throw new LessonFormatError(`${where}: "solution" must be a non-empty list of actions`);
    return { id: sid, title: str(s, 'title', where), text: str(s, 'text', where), anchor, done: parseCondition(s['done'], `${where}.done`), advance: s['advance'] === undefined ? 'auto' : oneOf(s, 'advance', ['auto', 'manual'], where), solution: sol.map((a, i) => parseAction(a, `${where}.solution[${i}]`)) };
  });
  return { formatVersion: 1, id, title: str(raw, 'title', 'lesson'), summary: str(raw, 'summary', 'lesson'), application: raw['application'] !== undefined && bool(raw, 'application', 'lesson'), board, boardText: JSON.stringify(raw['board']), sources: sourcesRaw as string[], speed, steps };
}

/** The anchor name without the `@id` part. */
export const anchorName = (anchor: string): string => anchor.split('@')[0]!;
/** The `@id` part of an anchor, or null. */
export const anchorId = (anchor: string): string | null => {
  const i = anchor.indexOf('@');
  return i < 0 ? null : anchor.slice(i + 1);
};

/** The firmware of every chip of a lesson board: chip id → file name (`firmware` of the chip, without a directory). */
export function boardFirmware(spec: BoardSpec): Array<{ chipId: string; name: string }> {
  const out: Array<{ chipId: string; name: string }> = [];
  for (const c of spec.chips) if (c.firmware !== undefined) out.push({ chipId: c.id, name: c.firmware.replace(/\\/g, '/').split('/').pop()! });
  return out;
}
