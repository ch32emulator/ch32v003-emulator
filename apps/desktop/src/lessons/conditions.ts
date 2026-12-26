// Evaluation of the conditions of a lesson (ZADANI.md §12.1): a pure function over `LessonState`, an abstract view of the state the
// application keeps in its stores (the guide store implements it over Pinia). No Vue, DOM or Node: the web documentation (M18) implements
// the same view over its own widget.
import type { ChipRunState, ComponentInfo, SymbolInfo, Timeline } from '@ch32v003/core';
import type { LineTable } from '@ch32v003/core';
import type { CompareOp, Condition, LineRef } from './format';

/** What a condition may ask about one chip. */
export interface ChipFacts {
  readonly state: ChipRunState;
  readonly haltReason: string | null;
  /** x0–x15 and the pc. */
  readonly regs: readonly number[];
  readonly breakpoints: readonly number[];
  /** Console text as the console shows it. */
  readonly console: string;
  readonly lines: LineTable | null;
  readonly symbols: readonly SymbolInfo[];
}

/** The state conditions are evaluated on. Values that need a request to the board (edges of a net, a variable) are read from a cache the owner fills (`needsOf`). */
export interface LessonState {
  chip(chipId: string): ChipFacts | null;
  boardRunning(): boolean;
  boardTimeNs(): number;
  speedMode(): 'realtime' | 'max';
  timeline(): Timeline | null;
  pinLevel(pin: string): 0 | 1 | null;
  component(id: string): ComponentInfo | null;
  /** The components of the type on the net of the pin. */
  componentsOn(type: string, pin: string): readonly ComponentInfo[];
  /** Edges of the net so far, or null while unknown. */
  netEdges(net: string): number | null;
  /** Value of a variable, or null while unknown. */
  variable(chipId: string, symbol: string, size: 1 | 2 | 4): number | null;
  panelOpen(panel: string): boolean;
  selectedChip(): string | null;
  analyzerNets(): readonly string[];
}

/** ABI names of x0–x15 of RV32E, and the pc as index 16. */
export const REGISTER_NAMES: readonly string[] = ['zero', 'ra', 'sp', 'gp', 'tp', 't0', 't1', 't2', 's0', 's1', 'a0', 'a1', 'a2', 'a3', 'a4', 'a5', 'pc'];

/** Index of a register in `ChipFacts.regs` (`x10`, `a0`, `fp`, `pc`), or -1. */
export function registerIndex(name: string): number {
  const n = name.toLowerCase();
  if (n === 'fp') return 8;
  const x = /^x(\d+)$/.exec(n);
  if (x) return Number(x[1]) < 16 ? Number(x[1]) : -1;
  return REGISTER_NAMES.indexOf(n);
}

export function compare(op: CompareOp, a: number, b: number): boolean {
  switch (op) {
    case 'eq': return a === b;
    case 'ne': return a !== b;
    case 'lt': return a < b;
    case 'le': return a <= b;
    case 'gt': return a > b;
    case 'ge': return a >= b;
  }
}

/** Is the file named by a condition (`debug_target.c`) the file of the line table (`/build/dir/debug_target.c`)? */
export const sameFile = (wanted: string, path: string): boolean => {
  const a = wanted.replace(/\\/g, '/');
  const b = path.replace(/\\/g, '/');
  return b === a || b.endsWith('/' + a);
};

/** Addresses of a source line in the line table of a chip (the file of the lesson is matched by the end of the path). */
export function lineAddresses(lines: LineTable | null, ref: LineRef): number[] {
  if (lines === null) return [];
  const file = lines.sourceFiles().find((f) => sameFile(ref.file, f));
  if (file === undefined) return [];
  return lines.lineToAddrs(file, ref.line, true)?.addresses ?? [];
}

/** The function symbol `name`: its address, or null. */
export function symbolAddress(symbols: readonly SymbolInfo[], name: string): SymbolInfo | null {
  return symbols.find((s) => s.name === name) ?? null;
}

/** Is the pc on `ref` (any of the instructions the line table assigns to that line)? */
function atLine(c: ChipFacts, ref: LineRef): boolean {
  if (c.lines === null) return false;
  const loc = c.lines.addrToLine(c.regs[16]!);
  return loc !== null && loc.line === ref.line && sameFile(ref.file, loc.file);
}

function inSymbol(c: ChipFacts, name: string): boolean {
  const s = c.symbols.find((x) => x.name === name);
  const pc = c.regs[16]!;
  return s !== undefined && pc >= s.addr && pc < s.addr + Math.max(s.size, 1);
}

function countOccurrences(text: string, what: string): number {
  let n = 0;
  for (let i = text.indexOf(what); i >= 0; i = text.indexOf(what, i + what.length)) n++;
  return n;
}

/** Does the condition hold? An unknown value (the answer of the board is not there yet) makes a condition false, never an error. */
export function evaluate(c: Condition, s: LessonState): boolean {
  switch (c.kind) {
    case 'all':
      return c.of.every((x) => evaluate(x, s));
    case 'any':
      return c.of.some((x) => evaluate(x, s));
    case 'not':
      return !evaluate(c.of, s);
    case 'boardRunning':
      return s.boardRunning() === c.running;
    case 'timeline': {
      const t = s.timeline();
      if (t === null || !t.enabled) return false;
      if (c.inPast !== undefined && t.inPast !== c.inPast) return false;
      if (c.atStart !== undefined && (t.nowNs <= t.startNs) !== c.atStart) return false;
      if (c.atEnd !== undefined && (t.nowNs >= t.endNs) !== c.atEnd) return false;
      return true;
    }
    case 'speed':
      return s.speedMode() === c.mode;
    case 'boardTime':
      return compare(c.op, s.boardTimeNs() / 1e6, c.ms);
    case 'chipState':
      return s.chip(c.chip)?.state === c.state;
    case 'chipStopped': {
      const chip = s.chip(c.chip);
      if (chip === null || chip.state !== 'halted') return false;
      if (c.reason !== undefined && chip.haltReason !== c.reason) return false;
      if (c.line !== undefined && !atLine(chip, c.line)) return false;
      if (c.symbol !== undefined && !inSymbol(chip, c.symbol)) return false;
      return true;
    }
    case 'breakpoint': {
      const chip = s.chip(c.chip);
      if (chip === null) return false;
      const wanted = c.line !== undefined ? lineAddresses(chip.lines, c.line) : [symbolAddress(chip.symbols, c.symbol!)?.addr ?? -1];
      return wanted.length > 0 && wanted.some((a) => chip.breakpoints.includes(a));
    }
    case 'console':
      return countOccurrences(s.chip(c.chip)?.console ?? '', c.text) >= (c.count ?? 1);
    case 'netEdges': {
      const n = s.netEdges(c.net);
      return n !== null && compare(c.op, n, c.value);
    }
    case 'pinLevel':
      return s.pinLevel(c.pin) === c.level;
    case 'register': {
      const i = registerIndex(c.reg);
      const chip = s.chip(c.chip);
      return i >= 0 && chip !== null && chip.regs.length > i && compare(c.op, chip.regs[i]! >>> 0, c.value >>> 0);
    }
    case 'variable': {
      const v = s.variable(c.chip, c.symbol, c.size ?? 4);
      return v !== null && compare(c.op, v, c.value);
    }
    case 'componentOn':
      return s.componentsOn(c.type, c.pin).some((x) => c.lit === undefined || (x.duty > 0) === c.lit);
    case 'buttonPressed':
      return s.component(c.component)?.props['pressed'] === c.pressed;
    case 'panelOpen':
      return s.panelOpen(c.panel);
    case 'chipSelected':
      return s.selectedChip() === c.chip;
    case 'analyzerShows': {
      const shown = s.analyzerNets();
      return c.nets.every((n) => shown.includes(n));
    }
  }
}

/** What a condition needs from the board that the stores do not hold: the owner asks for it (edges of a net, bytes of a variable). */
export interface Needs {
  readonly nets: Set<string>;
  readonly variables: Array<{ readonly chip: string; readonly symbol: string; readonly size: 1 | 2 | 4 }>;
}

export function needsOf(c: Condition, into: Needs = { nets: new Set(), variables: [] }): Needs {
  switch (c.kind) {
    case 'all':
    case 'any':
      for (const x of c.of) needsOf(x, into);
      break;
    case 'not':
      needsOf(c.of, into);
      break;
    case 'netEdges':
      into.nets.add(c.net);
      break;
    case 'variable':
      into.variables.push({ chip: c.chip, symbol: c.symbol, size: c.size ?? 4 });
      break;
    default:
      break;
  }
  return into;
}

/** Every name a condition refers to, for the checks of a lesson against its board (`chips`, `nets`, `pins`, `components`, `panels`). */
export interface Refs {
  readonly chips: Set<string>;
  readonly nets: Set<string>;
  readonly pins: Set<string>;
  readonly components: Set<string>;
  readonly panels: Set<string>;
  readonly symbols: Array<{ chip: string; symbol: string }>;
  readonly lines: Array<{ chip: string; line: LineRef }>;
}

export function refsOf(c: Condition, into: Refs = { chips: new Set(), nets: new Set(), pins: new Set(), components: new Set(), panels: new Set(), symbols: [], lines: [] }): Refs {
  switch (c.kind) {
    case 'all':
    case 'any':
      for (const x of c.of) refsOf(x, into);
      break;
    case 'not':
      refsOf(c.of, into);
      break;
    case 'chipState':
    case 'chipSelected':
      into.chips.add(c.chip);
      break;
    case 'chipStopped':
      into.chips.add(c.chip);
      if (c.line) into.lines.push({ chip: c.chip, line: c.line });
      if (c.symbol) into.symbols.push({ chip: c.chip, symbol: c.symbol });
      break;
    case 'breakpoint':
      into.chips.add(c.chip);
      if (c.line) into.lines.push({ chip: c.chip, line: c.line });
      if (c.symbol) into.symbols.push({ chip: c.chip, symbol: c.symbol });
      break;
    case 'console':
    case 'register':
      into.chips.add(c.chip);
      break;
    case 'variable':
      into.chips.add(c.chip);
      into.symbols.push({ chip: c.chip, symbol: c.symbol });
      break;
    case 'netEdges':
      into.nets.add(c.net);
      break;
    case 'pinLevel':
    case 'componentOn':
      into.pins.add(c.pin);
      break;
    case 'buttonPressed':
      into.components.add(c.component);
      break;
    case 'panelOpen':
      into.panels.add(c.panel);
      break;
    case 'analyzerShows':
      for (const n of c.nets) into.nets.add(n);
      break;
    default:
      break;
  }
  return into;
}
