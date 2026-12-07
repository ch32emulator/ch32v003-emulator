// Rules of a run (`--expect`) and metrics (`--measure`), ZADANI.md §6.9. A rule is a short text; the evaluation looks at the
// board after the run (and at every batch boundary when the run may end early or a time of the first success is wanted).
//
//   console:<chip>:<text>[@time]          the text appeared in the debug console (printf) of the chip, by the time
//   uart:<chip>:<pin>:<baud>:<text>[@t]   the text was sent on the pin (decoded from the history of its net, 8N1)
//   var:<chip>.<symbol><op><number>[@t]   32-bit variable of the firmware (op: == != < <= > >=) at the time (default: end)
//   net:<net>=<0|1>@<time>                level of the net at the time
//   edges:<net><op><n>[@t]                number of changes of the level of the net by the time
//   nofault | nohalt | nowarning[:<id>]   no exception taken / no stop of the board / no warning
//   noerc                                 no finding of the electrical rule check (ERC-xxx, M20)
//   nowatchdogreset                       no chip was reset by the IWDG or the WWDG (M14)
import type { Board } from '@ch32v003/core';
import { HaltReason, isErc, utf8Decode } from '@ch32v003/core';
import { parseDuration } from './duration';

export type Op = '==' | '!=' | '<' | '<=' | '>' | '>=';
const OPS: readonly Op[] = ['==', '!=', '<=', '>=', '<', '>'];

export type Rule =
  | { readonly kind: 'console'; readonly chip: string; readonly text: string; readonly atNs?: number }
  | { readonly kind: 'uart'; readonly chip: string; readonly pin: string; readonly baud: number; readonly text: string; readonly atNs?: number }
  | { readonly kind: 'var'; readonly chip: string; readonly symbol: string; readonly op: Op; readonly value: number; readonly atNs?: number }
  | { readonly kind: 'net'; readonly net: string; readonly level: 0 | 1; readonly atNs: number }
  | { readonly kind: 'edges'; readonly net: string; readonly op: Op; readonly value: number; readonly atNs?: number }
  | { readonly kind: 'nofault' }
  | { readonly kind: 'nohalt' }
  | { readonly kind: 'nowatchdogreset' }
  | { readonly kind: 'noerc' }
  | { readonly kind: 'nowarning'; readonly id?: string };

export type Metric =
  | { readonly kind: 'var'; readonly chip: string; readonly symbol: string }
  | { readonly kind: 'edges'; readonly net: string }
  | { readonly kind: 'first'; readonly rule: Rule }
  | { readonly kind: 'console-time'; readonly chip: string; readonly text: string };

export class RuleError extends Error {}

function splitTime(text: string): { body: string; atNs?: number } {
  const at = text.lastIndexOf('@');
  if (at < 0) return { body: text };
  const t = text.slice(at + 1);
  if (!/^\s*\d+(\.\d+)?\s*(ns|us|µs|ms|s)?\s*$/.test(t)) return { body: text }; // an '@' inside the text
  return { body: text.slice(0, at), atNs: parseDuration(t) };
}

function parseCondition(body: string, what: string): { left: string; op: Op; value: number } {
  for (const op of OPS) {
    const i = body.indexOf(op);
    if (i > 0) {
      const v = Number(body.slice(i + op.length).trim());
      if (!Number.isFinite(v)) throw new RuleError(`${what}: "${body.slice(i + op.length)}" is not a number`);
      return { left: body.slice(0, i).trim(), op, value: v };
    }
  }
  throw new RuleError(`${what}: expected a comparison (== != < <= > >=)`);
}

export function parseRule(text: string): Rule {
  const colon = text.indexOf(':');
  const head = colon < 0 ? text : text.slice(0, colon);
  const rest = colon < 0 ? '' : text.slice(colon + 1);
  switch (head) {
    case 'nofault': return { kind: 'nofault' };
    case 'nohalt': return { kind: 'nohalt' };
    case 'nowatchdogreset': return { kind: 'nowatchdogreset' };
    case 'noerc': return { kind: 'noerc' };
    case 'nowarning': return rest === '' ? { kind: 'nowarning' } : { kind: 'nowarning', id: rest };
    case 'console': {
      const { body, atNs } = splitTime(rest);
      const c = body.indexOf(':');
      if (c <= 0) throw new RuleError(`${text}: expected console:<chip>:<text>`);
      return { kind: 'console', chip: body.slice(0, c), text: body.slice(c + 1), ...(atNs !== undefined ? { atNs } : {}) };
    }
    case 'uart': {
      const { body, atNs } = splitTime(rest);
      const parts = body.split(':');
      if (parts.length < 4) throw new RuleError(`${text}: expected uart:<chip>:<pin>:<baud>:<text>`);
      const baud = Number(parts[2]);
      if (!(baud > 0)) throw new RuleError(`${text}: bad baud rate "${parts[2]}"`);
      return { kind: 'uart', chip: parts[0]!, pin: parts[1]!, baud, text: parts.slice(3).join(':'), ...(atNs !== undefined ? { atNs } : {}) };
    }
    case 'var': {
      const { body, atNs } = splitTime(rest);
      const c = parseCondition(body, text);
      const dot = c.left.indexOf('.');
      if (dot <= 0) throw new RuleError(`${text}: expected var:<chip>.<symbol><op><number>`);
      return { kind: 'var', chip: c.left.slice(0, dot), symbol: c.left.slice(dot + 1), op: c.op, value: c.value, ...(atNs !== undefined ? { atNs } : {}) };
    }
    case 'net': {
      const { body, atNs } = splitTime(rest);
      const eq = body.indexOf('=');
      if (eq <= 0 || atNs === undefined || (body.slice(eq + 1) !== '0' && body.slice(eq + 1) !== '1')) throw new RuleError(`${text}: expected net:<net>=<0|1>@<time>`);
      return { kind: 'net', net: body.slice(0, eq), level: body.slice(eq + 1) === '1' ? 1 : 0, atNs };
    }
    case 'edges': {
      const { body, atNs } = splitTime(rest);
      const c = parseCondition(body, text);
      return { kind: 'edges', net: c.left, op: c.op, value: c.value, ...(atNs !== undefined ? { atNs } : {}) };
    }
    default:
      throw new RuleError(`unknown rule "${text}" (console, uart, var, net, edges, nofault, nohalt, nowatchdogreset, noerc, nowarning)`);
  }
}

export function parseMetric(text: string): Metric {
  const colon = text.indexOf(':');
  const head = colon < 0 ? text : text.slice(0, colon);
  const rest = colon < 0 ? '' : text.slice(colon + 1);
  switch (head) {
    case 'var': {
      const dot = rest.indexOf('.');
      if (dot <= 0) throw new RuleError(`${text}: expected var:<chip>.<symbol>`);
      return { kind: 'var', chip: rest.slice(0, dot), symbol: rest.slice(dot + 1) };
    }
    case 'edges': return { kind: 'edges', net: rest };
    case 'first': return { kind: 'first', rule: parseRule(rest) };
    case 'console-time': {
      const c = rest.indexOf(':');
      if (c <= 0) throw new RuleError(`${text}: expected console-time:<chip>:<text>`);
      return { kind: 'console-time', chip: rest.slice(0, c), text: rest.slice(c + 1) };
    }
    default: throw new RuleError(`unknown metric "${text}" (var, edges, first, console-time)`);
  }
}

export function compare(a: number, op: Op, b: number): boolean {
  switch (op) {
    case '==': return a === b;
    case '!=': return a !== b;
    case '<': return a < b;
    case '<=': return a <= b;
    case '>': return a > b;
    default: return a >= b;
  }
}

/** What the evaluation of the rules sees of a run in progress. */
export class RunWatch {
  /** Console text per chip with the board time of every chunk. */
  private readonly console = new Map<string, { text: string; marks: Array<{ end: number; timeNs: number }> }>();
  halts: Array<{ chipId: string; timeNs: number; reason: number }> = [];

  constructor(readonly board: Board) {}

  /** Collect the confirmed console output (call after every batch). */
  collect(): void {
    for (const o of this.board.takeConfirmedOutput()) {
      let c = this.console.get(o.chipId);
      if (!c) this.console.set(o.chipId, (c = { text: '', marks: [] }));
      c.text += utf8Decode(o.bytes);
      c.marks.push({ end: c.text.length, timeNs: o.timeNs });
    }
  }

  consoleText(chip: string): string {
    return this.console.get(chip)?.text ?? '';
  }

  /** Board time at which `needle` was complete in the console of `chip` (−1: not there). */
  consoleTimeOf(chip: string, needle: string): number {
    const c = this.console.get(chip);
    if (!c) return -1;
    const i = c.text.indexOf(needle);
    if (i < 0) return -1;
    const end = i + needle.length;
    for (const m of c.marks) if (m.end >= end) return m.timeNs;
    return -1;
  }

  word(chip: string, symbol: string): number {
    const m = this.board.chip(chip);
    const a = m.symbolAddress(symbol);
    if (a === undefined) throw new RuleError(`chip "${chip}" has no symbol "${symbol}" (is the firmware loaded and not stripped?)`);
    return m.bus.peek(a, 4) >>> 0;
  }

  netEdges(net: string, byNs: number): number {
    const n = this.board.nets.net(net);
    if (!n) throw new RuleError(`no net "${net}"`);
    let count = 0;
    let level = this.board.nets.levelBefore(n, 0);
    this.board.nets.levelChanges(n, 0, byNs + 1, level, (_t, lv) => {
      if (lv !== level) count++;
      level = lv;
    });
    return count;
  }

  /** UART text decoded from the history of a pin (8N1), independent of the emulated USART. */
  uartText(chip: string, pin: string, baud: number, byNs: number): string {
    const idx = this.board.chip(chip).config.index;
    const net = this.board.nets.pinNet(idx, pin);
    const bit = 1e9 / baud;
    const wf = this.board.nets.waveform(net, 0, byNs).filter((e) => e.code >> 1 === 0);
    const levelAt = (t: number): number => {
      let lv = wf[0]?.code ?? 1;
      for (const e of wf) {
        if (e.timeNs > t) break;
        lv = e.code;
      }
      return lv & 1;
    };
    const bytes: number[] = [];
    let until = 0;
    for (let k = 1; k < wf.length; k++) {
      const e = wf[k]!;
      if (e.timeNs < until || (e.code & 1) !== 0) continue;
      let b = 0;
      for (let i = 0; i < 8; i++) b |= levelAt(e.timeNs + (1.5 + i) * bit) << i;
      bytes.push(b);
      until = e.timeNs + 9.5 * bit;
    }
    return utf8Decode(bytes);
  }
}

export interface Verdict {
  readonly ok: boolean;
  readonly message: string;
  /** Board time at which the condition was met for the first time, when it is known (ns). */
  readonly metAtNs?: number;
}

/** Evaluate a rule at the end of a run (`endNs` = board time reached). */
export function evaluate(rule: Rule, w: RunWatch, endNs: number): Verdict {
  const board = w.board;
  switch (rule.kind) {
    case 'console': {
      const t = w.consoleTimeOf(rule.chip, rule.text);
      const late = t >= 0 && rule.atNs !== undefined && t > rule.atNs;
      return t >= 0 && !late
        ? { ok: true, message: `console:${rule.chip} has "${rule.text}"`, metAtNs: t }
        : { ok: false, message: `the console of ${rule.chip} ${late ? `showed "${rule.text}" only at ${t} ns (deadline ${rule.atNs} ns)` : `never showed "${rule.text}"`}; it ends with ${JSON.stringify(w.consoleText(rule.chip).slice(-60))}` };
    }
    case 'uart': {
      const by = rule.atNs ?? endNs;
      const text = w.uartText(rule.chip, rule.pin, rule.baud, Math.min(by, endNs));
      return text.includes(rule.text) ? { ok: true, message: `uart:${rule.chip}.${rule.pin} carries "${rule.text}"` } : { ok: false, message: `${rule.chip}.${rule.pin} at ${rule.baud} Bd carried ${JSON.stringify(text.slice(-60))}, not "${rule.text}"` };
    }
    case 'var': {
      const v = w.word(rule.chip, rule.symbol);
      return compare(v, rule.op, rule.value) ? { ok: true, message: `${rule.chip}.${rule.symbol} = ${v}` } : { ok: false, message: `${rule.chip}.${rule.symbol} = ${v}, expected ${rule.op} ${rule.value}` };
    }
    case 'net': {
      const n = board.nets.net(rule.net);
      if (!n) throw new RuleError(`no net "${rule.net}"`);
      const lv = board.nets.levelBefore(n, rule.atNs);
      return lv === rule.level ? { ok: true, message: `net ${rule.net} = ${lv} at ${rule.atNs} ns` } : { ok: false, message: `net ${rule.net} is ${lv} at ${rule.atNs} ns, expected ${rule.level}` };
    }
    case 'edges': {
      const n = w.netEdges(rule.net, Math.min(rule.atNs ?? endNs, endNs));
      return compare(n, rule.op, rule.value) ? { ok: true, message: `net ${rule.net} had ${n} edges` } : { ok: false, message: `net ${rule.net} had ${n} edges, expected ${rule.op} ${rule.value}` };
    }
    case 'nofault': {
      const bad = board.chips.filter((c) => c.cpu.exceptions > 0 || w.halts.some((h) => h.chipId === c.config.chipId && h.reason === HaltReason.FAULT));
      return bad.length === 0 ? { ok: true, message: 'no exception' } : { ok: false, message: `exceptions taken: ${bad.map((c) => `${c.config.chipId} ×${c.cpu.exceptions} (mcause ${c.cpu.mcause}, mepc 0x${c.cpu.mepc.toString(16)})`).join(', ')}` };
    }
    case 'nohalt':
      return w.halts.length === 0 ? { ok: true, message: 'the board never stopped' } : { ok: false, message: `the board stopped: ${w.halts.map((h) => `${h.chipId} at ${h.timeNs} ns (reason ${h.reason})`).join(', ')}` };
    case 'nowatchdogreset': {
      const bad = board.chips.filter((c) => (c.resetCounts['watchdog'] ?? 0) + (c.resetCounts['wwdg'] ?? 0) > 0);
      return bad.length === 0 ? { ok: true, message: 'no watchdog reset' } : { ok: false, message: `reset by a watchdog: ${bad.map((c) => `${c.config.chipId} (IWDG ×${c.resetCounts['watchdog'] ?? 0}, WWDG ×${c.resetCounts['wwdg'] ?? 0})`).join(', ')}` };
    }
    case 'noerc': {
      const found = board.warnings().filter((x) => isErc(x.id));
      return found.length === 0 ? { ok: true, message: 'no finding of the electrical rule check' } : { ok: false, message: `electrical rules: ${found.map((x) => `${x.id} ${x.chipId !== undefined ? `${x.chipId}: ` : ''}${x.message}`).join('; ')}` };
    }
    case 'nowarning': {
      const ws = board.warnings().filter((x) => rule.id === undefined || x.id === rule.id);
      return ws.length === 0 ? { ok: true, message: 'no warnings' } : { ok: false, message: `warnings: ${ws.slice(0, 3).map((x) => `${x.id} ${x.chipId ?? ''} ${x.message}`).join('; ')}` };
    }
  }
}

/** Time of the first success of a rule that can be monitored while the run goes on (console, var, edges ≥). */
export function monitorable(rule: Rule): boolean {
  return rule.kind === 'console' || rule.kind === 'var' || (rule.kind === 'edges' && (rule.op === '>=' || rule.op === '>'));
}

/** Deadline of the rule (ns) or Infinity. */
export function deadlineOf(rule: Rule): number {
  return 'atNs' in rule && rule.atNs !== undefined ? rule.atNs : Infinity;
}

export function describeRule(rule: Rule): string {
  return JSON.stringify(rule);
}
