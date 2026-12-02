import { computed, markRaw, ref, shallowRef } from 'vue';
import { defineStore } from 'pinia';
import { LineTable } from '@ch32v003/core';
import type { ChipInfoEvent, ChipStateEvent, ComponentInfo, EmuEvent, NetInfo, PinInfo, WarningInfo } from '@ch32v003/core';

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
  const decoders = new Map<string, TextDecoder>();
  const selected = ref<string | null>(null);

  const chipIds = computed(() => views.value.map((v) => v.chipId));
  const current = computed(() => views.value.find((v) => v.chipId === selected.value) ?? views.value[0] ?? null);

  function update(chipId: string, f: (v: ChipView) => ChipView): void {
    const i = views.value.findIndex((v) => v.chipId === chipId);
    const next = views.value.slice();
    if (i < 0) next.push(f(emptyView(chipId)));
    else next[i] = f(next[i]!);
    views.value = next;
    if (selected.value === null) selected.value = chipId;
  }

  /** Console text received but not yet in the views (see `CONSOLE_FLUSH_MS`). */
  const pending = new Map<string, string>();
  let flushTimer: ReturnType<typeof setTimeout> | null = null;

  /** Put the collected console text into the views (one update for all chips). */
  function flushConsole(): void {
    if (flushTimer !== null) clearTimeout(flushTimer);
    flushTimer = null;
    if (pending.size === 0) return;
    const next = views.value.slice();
    for (const [chipId, text] of pending) {
      let i = next.findIndex((v) => v.chipId === chipId);
      if (i < 0) i = next.push(emptyView(chipId)) - 1;
      let c = next[i]!.console + text;
      if (c.length > CONSOLE_LIMIT) {
        c = c.slice(c.length - CONSOLE_LIMIT / 2);
        const nl = c.indexOf('\n');
        if (nl >= 0) c = c.slice(nl + 1); // keep whole lines
      }
      next[i] = { ...next[i]!, console: c };
    }
    pending.clear();
    views.value = next;
  }

  function onEvent(e: EmuEvent): void {
    switch (e.type) {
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
        let d = decoders.get(e.chipId);
        if (!d) decoders.set(e.chipId, (d = new TextDecoder('utf-8')));
        // a chatty firmware sends many small pieces: they are collected and put into the views at most every CONSOLE_FLUSH_MS (every
        // change of `views` re-renders the panels of the chip; one per piece saturated the window, Q-014)
        pending.set(e.chipId, (pending.get(e.chipId) ?? '') + d.decode(e.bytes, { stream: true }));
        if (flushTimer === null) flushTimer = setTimeout(flushConsole, CONSOLE_FLUSH_MS);
        break;
      }
      case 'warnings':
        warnings.value = e.warnings;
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
    update(chipId, (v) => ({ ...v, console: '' }));
  }

  /** Wires between chips: nets that join pins of at least two different chips. */
  const wires = computed(() =>
    nets.value
      .map((n) => ({ name: n.name, pins: n.members.filter((m) => chipIds.value.includes(m.slice(0, m.indexOf('.')))), others: n.members.filter((m) => !chipIds.value.includes(m.slice(0, m.indexOf('.')))) }))
      .filter((n) => new Set(n.pins.map((p) => p.slice(0, p.indexOf('.')))).size >= 2),
  );

  return { views, warnings, pins, components, nets, wires, selected, chipIds, current, onEvent, clearConsole, flushConsole };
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
