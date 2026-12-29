import { computed, markRaw, ref, shallowRef } from 'vue';
import { defineStore } from 'pinia';
import { LineTable } from '@ch32v003/core';
import { isMeasuredPart } from '../../../shared/measured';
import { consoleText } from '../lib/strings';
import type { BoardSpec, ChipInfoEvent, ChipStateEvent, ComponentInfo, EmuEvent, NetInfo, PinInfo, WarningInfo } from '@ch32v003/core';

/** Everything the panels of one chip show (ZADANI.md §12). */
export interface ChipView {
  readonly chipId: string;
  readonly info: ChipInfoEvent | null;
  /** Address ↔ source line of the firmware (ZADANI.md §9), rebuilt from `info.lines`; null without DWARF. */
  readonly lines: LineTable | null;
  readonly state: ChipStateEvent | null;
  /** Register values at the previous stop: what "changed since the last stop" is measured against. */
  readonly stopRegs: readonly number[] | null;
  /** Indices (0–15 = x0–x15, 16 = pc) that differ from `stopRegs`; only meaningful while halted. */
  readonly changedRegs: readonly number[];
  readonly changedCsrs: readonly string[];
  readonly stopCsrs: Readonly<Record<string, number>> | null;
  /** Console text, newest last (ZADANI.md §6.5: only confirmed output arrives here). */
  readonly console: string;
}

const CONSOLE_LIMIT = 100_000;
/** Console history kept per chip so that the console can be shown as of an earlier board time (characters). */
const LOG_LIMIT = 400_000;
/** The history may grow over the limit by this much before its oldest part is dropped at once (characters). */
const LOG_SLACK = 40_000;
/** Console text is put into the views at most this often (ms). */
const CONSOLE_FLUSH_MS = 100;

function emptyView(chipId: string): ChipView {
  return { chipId, info: null, lines: null, state: null, stopRegs: null, changedRegs: [], changedCsrs: [], stopCsrs: null, console: '' };
}

/** State of all chips as shown by the panels. Fed with events by the `emu` store (the only owner of the port). */
export const useChipsStore = defineStore('chips', () => {
  const views = shallowRef<readonly ChipView[]>([]);
  const warnings = shallowRef<readonly WarningInfo[]>([]);
  /** Pins of every chip and the components at the confirmed time (ZADANI.md §12). */
  const pins = shallowRef<ReadonlyArray<{ readonly chipId: string; readonly pins: readonly PinInfo[] }>>([]);
  const components = shallowRef<readonly ComponentInfo[]>([]);
  /** The nets of the board with their members (the wires between chips, ZADANI.md §12). */
  const nets = shallowRef<readonly NetInfo[]>([]);
  /** The description of the board that runs, for its drawing (M36); null until the host has sent it. */
  const spec = shallowRef<BoardSpec | null>(null);
  const decoders = new Map<string, TextDecoder>();
  const selected = ref<string | null>(null);

  const chipIds = computed(() => views.value.map((v) => v.chipId));
  const current = computed(() => views.value.find((v) => v.chipId === selected.value) ?? views.value[0] ?? null);
  /** Chips of the board whose part was not measured on a chip (CH32V00x): the window warns, whatever the setting (ZADANI.md §1.1, P30 a). */
  const unmeasured = computed(() => views.value.filter((v) => v.info !== null && !isMeasuredPart(v.info.part)).map((v) => v.chipId));

  function update(chipId: string, f: (v: ChipView) => ChipView): void {
    const i = views.value.findIndex((v) => v.chipId === chipId);
    const next = views.value.slice();
    if (i < 0) next.push(f(emptyView(chipId)));
    else next[i] = f(next[i]!);
    views.value = next;
    if (selected.value === null) selected.value = chipId;
  }

  /**
   * All console output received per chip with its board time (oldest first, about `LOG_LIMIT` characters). The console shows the output of the
   * time the board stands at: after a step back or a jump on the time axis the later output is hidden, and it is back when the board goes on (M15).
   */
  const logs = new Map<string, Array<{ t: number; text: string }>>();
  const logChars = new Map<string, number>();
  /** Chips whose console must be rebuilt from the log (history cut, display limit moved), and the text to append to the others. */
  const rebuild = new Set<string>();
  const pending = new Map<string, string>();
  /** Output at or after this board time is not shown (the board stands in the past); Infinity while it is live. */
  let displayLimit = Infinity;
  let flushTimer: ReturnType<typeof setTimeout> | null = null;

  function scheduleFlush(): void {
    if (flushTimer === null) flushTimer = setTimeout(flushConsole, CONSOLE_FLUSH_MS);
  }

  /** Record a piece of output; an output that is OLDER than what is stored belongs to another future (§7.3): the newer stored output is dropped. */
  function addPiece(chipId: string, t: number, text: string): void {
    let log = logs.get(chipId);
    if (!log) logs.set(chipId, (log = []));
    let chars = logChars.get(chipId) ?? 0;
    if (log.length > 0 && t < log[log.length - 1]!.t) {
      while (log.length > 0 && log[log.length - 1]!.t >= t) chars -= log.pop()!.text.length;
      rebuild.add(chipId);
    }
    log.push({ t, text });
    chars += text.length;
    if (chars > LOG_LIMIT + LOG_SLACK) {
      // the debug printf delivers single characters: hundreds of thousands of pieces, and `shift()` of such a list moves all of them
      let k = 0;
      while (chars > LOG_LIMIT && k < log.length - 1) chars -= log[k++]!.text.length;
      log.splice(0, k);
    }
    logChars.set(chipId, chars);
    if (!rebuild.has(chipId) && t < displayLimit) pending.set(chipId, (pending.get(chipId) ?? '') + text);
  }

  /** The text of a chip as of `displayLimit`: the tail (whole lines) of what was output before it. */
  function visibleText(chipId: string): string {
    const log = logs.get(chipId) ?? [];
    let end = log.length;
    if (displayLimit !== Infinity) {
      let lo = 0;
      let hi = log.length;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (log[mid]!.t < displayLimit) lo = mid + 1;
        else hi = mid;
      }
      end = lo;
    }
    let from = end;
    let n = 0;
    while (from > 0 && n < CONSOLE_LIMIT) n += log[--from]!.text.length;
    let c = '';
    for (let i = from; i < end; i++) c += log[i]!.text;
    if (c.length > CONSOLE_LIMIT) {
      c = c.slice(c.length - CONSOLE_LIMIT / 2);
      const nl = c.indexOf('\n');
      if (nl >= 0) c = c.slice(nl + 1); // keep whole lines
    }
    return c;
  }

  /** The board stands at `timeNs`; in the past the console shows only the output before it (M15). */
  function setBoardView(timeNs: number, inPast: boolean): void {
    const limit = inPast ? timeNs : Infinity;
    if (limit === displayLimit) return;
    displayLimit = limit;
    for (const id of logs.keys()) rebuild.add(id);
    scheduleFlush();
  }

  /** Put the collected console text into the views (one update for all chips). */
  function flushConsole(): void {
    if (flushTimer !== null) clearTimeout(flushTimer);
    flushTimer = null;
    if (pending.size === 0 && rebuild.size === 0) return;
    const next = views.value.slice();
    const touch = new Set<string>([...pending.keys(), ...rebuild]);
    for (const chipId of touch) {
      let i = next.findIndex((v) => v.chipId === chipId);
      if (i < 0) i = next.push(emptyView(chipId)) - 1;
      let c: string;
      if (rebuild.has(chipId)) c = visibleText(chipId);
      else {
        c = next[i]!.console + (pending.get(chipId) ?? '');
        if (c.length > CONSOLE_LIMIT) {
          c = c.slice(c.length - CONSOLE_LIMIT / 2);
          const nl = c.indexOf('\n');
          if (nl >= 0) c = c.slice(nl + 1);
        }
      }
      if (c !== next[i]!.console) next[i] = { ...next[i]!, console: c };
    }
    pending.clear();
    rebuild.clear();
    views.value = next;
  }

  /** Forget everything of the old board (another board was opened). */
  function resetBoard(): void {
    if (flushTimer !== null) clearTimeout(flushTimer);
    flushTimer = null;
    logs.clear();
    logChars.clear();
    rebuild.clear();
    pending.clear();
    decoders.clear();
    displayLimit = Infinity;
    views.value = [];
    warnings.value = [];
    pins.value = [];
    components.value = [];
    nets.value = [];
    spec.value = null;
    selected.value = null;
  }

  function onEvent(e: EmuEvent): void {
    switch (e.type) {
      case 'boardReplaced':
        resetBoard();
        break;
      case 'chipInfo':
        update(e.chipId, (v) => ({ ...v, info: e, lines: e.lines ? markRaw(LineTable.fromData(e.lines)) : null }));
        break;
      case 'chipState': {
        // A chip that has just stopped on a breakpoint / ebreak / step takes over the panels: what VS Code shows and what the
        // window shows must be the same chip (a manual choice is changed only by a new stop, not by repeated publications).
        const prev = views.value.find((v) => v.chipId === e.chipId)?.state ?? null;
        const fresh = e.state === 'halted' && (prev === null || prev.state !== 'halted' || prev.cycles !== e.cycles || prev.haltReason !== e.haltReason);
        update(e.chipId, (v) => applyState(v, e));
        if (fresh && (e.haltReason === 'breakpoint' || e.haltReason === 'ebreak' || e.haltReason === 'step')) selected.value = e.chipId;
        break;
      }
      case 'console': {
        if (e.skipped !== undefined) {
          // a line of its own in the place of what the emulator left out (M32); a character cut in two by it is not waited for
          decoders.delete(e.chipId);
          const before = logs.get(e.chipId)?.at(-1)?.text ?? '\n';
          addPiece(e.chipId, e.skipped.timeNs, `${before.endsWith('\n') ? '' : '\n'}${consoleText.skipped(e.skipped.lines, e.skipped.bytes)}\n`);
        }
        let d = decoders.get(e.chipId);
        if (!d) decoders.set(e.chipId, (d = new TextDecoder('utf-8')));
        // a chatty firmware sends many small pieces: they are collected and put into the views at most every CONSOLE_FLUSH_MS (every
        // change of `views` re-renders the panels of the chip; one per piece saturated the window, Q-014)
        if (e.parts !== undefined && e.parts.length > 0) {
          let off = 0;
          for (const [t, len] of e.parts) {
            addPiece(e.chipId, t, d.decode(e.bytes.subarray(off, off + len), { stream: true }));
            off += len;
          }
        } else addPiece(e.chipId, e.timeNs, d.decode(e.bytes, { stream: true }));
        scheduleFlush();
        break;
      }
      case 'warnings':
        warnings.value = e.warnings;
        break;
      case 'boardSpec':
        spec.value = e.spec;
        break;
      case 'boardNets':
        nets.value = e.nets;
        break;
      case 'pins':
        pins.value = e.chips;
        components.value = e.components;
        break;
      default:
        break;
    }
  }

  function clearConsole(chipId: string): void {
    pending.delete(chipId);
    rebuild.delete(chipId);
    logs.delete(chipId);
    logChars.delete(chipId);
    update(chipId, (v) => ({ ...v, console: '' }));
  }

  /** Wires between chips: nets that join pins of at least two different chips. */
  const wires = computed(() =>
    nets.value
      .map((n) => ({ name: n.name, joined: n.joined, pins: n.members.filter((m) => chipIds.value.includes(m.slice(0, m.indexOf('.')))), others: n.members.filter((m) => !chipIds.value.includes(m.slice(0, m.indexOf('.')))) }))
      .filter((n) => new Set(n.pins.map((p) => p.slice(0, p.indexOf('.')))).size >= 2),
  );

  return { views, warnings, pins, components, nets, spec, wires, selected, chipIds, current, unmeasured, onEvent, clearConsole, flushConsole, setBoardView };
});

/**
 * Take over a new chip state. Changes are measured between stops: when the chip halts (or steps while
 * halted) the registers are compared with the values at the previous stop (ZADANI.md §12).
 */
export function applyState(v: ChipView, s: ChipStateEvent): ChipView {
  if (s.state !== 'halted') {
    // running: keep the last stop as the reference, show no changes until the next stop
    return { ...v, state: s, changedRegs: [], changedCsrs: [] };
  }
  const prevWasHalted = v.state?.state === 'halted';
  const sameStop = prevWasHalted && v.state!.cycles === s.cycles && v.state!.regs[16] === s.regs[16] && v.state!.haltReason === s.haltReason;
  if (sameStop) return { ...v, state: s }; // a repeated publication of the same stop (e.g. after a breakpoint toggle)
  const ref = v.stopRegs;
  const changedRegs: number[] = [];
  if (ref) for (let i = 0; i < s.regs.length; i++) if (s.regs[i] !== ref[i]) changedRegs.push(i);
  const changedCsrs: string[] = [];
  if (v.stopCsrs) for (const k of Object.keys(s.csrs)) if (s.csrs[k] !== v.stopCsrs[k]) changedCsrs.push(k);
  return { ...v, state: s, stopRegs: s.regs, stopCsrs: s.csrs, changedRegs, changedCsrs };
}
