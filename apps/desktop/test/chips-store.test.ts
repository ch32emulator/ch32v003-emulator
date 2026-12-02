import { createPinia, setActivePinia } from 'pinia';
import { beforeEach, describe, expect, it } from 'vitest';
import type { ChipStateEvent } from '@ch32v003/core';
import { useChipsStore } from '../src/renderer/src/stores/chips';

function state(over: Partial<ChipStateEvent> & { regs?: number[] }): ChipStateEvent {
  const regs = Array.from({ length: 17 }, (_, i) => over.regs?.[i] ?? 0);
  return { type: 'chipState', chipId: 'chip0', state: 'halted', haltReason: 'step', csrs: { mstatus: 0, mepc: 0 }, cycles: 10, hclkHz: 48_000_000, timeNs: 100, breakpoints: [], debuggerAttached: true, heldBy: 'ui', ...over, regs };
}

describe('chips store', () => {
  beforeEach(() => setActivePinia(createPinia()));

  it('highlights registers that changed since the previous stop, and clears the highlight while running', () => {
    const s = useChipsStore();
    s.onEvent(state({ regs: [0, 1, 2], cycles: 10 }));
    expect(s.current?.changedRegs).toEqual([]); // nothing to compare with yet
    s.onEvent(state({ regs: [0, 1, 7, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 4], cycles: 12 }));
    expect(s.current?.changedRegs).toEqual([2, 16]);
    s.onEvent(state({ state: 'running', haltReason: null, cycles: 99, regs: [0, 5, 7] }));
    expect(s.current?.changedRegs).toEqual([]);
    // the reference is still the last stop: x1 differs from 1 in the next stop
    s.onEvent(state({ regs: [0, 5, 7, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 8], cycles: 120, haltReason: 'breakpoint' }));
    expect(s.current?.changedRegs).toEqual([1, 16]);
  });

  it('a repeated publication of the same stop does not move the reference', () => {
    const s = useChipsStore();
    s.onEvent(state({ regs: [0, 1], cycles: 10 }));
    s.onEvent(state({ regs: [0, 2], cycles: 11 }));
    expect(s.current?.changedRegs).toEqual([1]);
    s.onEvent(state({ regs: [0, 2], cycles: 11, breakpoints: [4] })); // e.g. a breakpoint was toggled
    expect(s.current?.changedRegs).toEqual([1]);
  });

  it('changed CSRs are tracked the same way', () => {
    const s = useChipsStore();
    s.onEvent(state({ csrs: { mstatus: 0, mepc: 0 }, cycles: 1 }));
    s.onEvent(state({ csrs: { mstatus: 8, mepc: 0 }, cycles: 2 }));
    expect(s.current?.changedCsrs).toEqual(['mstatus']);
  });

  it('console pieces do not touch the views one by one: they are collected and put in together (a chatty firmware saturated the window, Q-014)', async () => {
    const s = useChipsStore();
    s.onEvent(state({ chipId: 'chip0' }));
    const before = s.views;
    for (let i = 0; i < 1000; i++) s.onEvent({ type: 'console', chipId: 'chip0', timeNs: i, bytes: new TextEncoder().encode('id=a5 ') });
    expect(s.views).toBe(before);
    await new Promise((r) => setTimeout(r, 150));
    expect(s.views).not.toBe(before);
    expect(s.current!.console.length).toBe(6000);
  });

  it('the console keeps a bounded tail of whole lines (a chatty firmware must not grow it for ever, Q-011)', () => {
    const s = useChipsStore();
    const line = new TextEncoder().encode('capture 1 12345\n');
    for (let i = 0; i < 20_000; i++) s.onEvent({ type: 'console', chipId: 'chip0', timeNs: i, bytes: line });
    s.flushConsole();
    const c = s.current!.console;
    expect(c.length).toBeLessThanOrEqual(100_000);
    expect(c.length).toBeGreaterThan(40_000);
    expect(c.startsWith('capture 1 12345\n')).toBe(true); // it starts at a line boundary
    expect(c.endsWith('\n')).toBe(true);
  });

  it('console output is decoded as UTF-8 even when a character is split between chunks', () => {
    const s = useChipsStore();
    const euro = new TextEncoder().encode('€');
    s.onEvent({ type: 'console', chipId: 'chip0', timeNs: 1, bytes: Uint8Array.of(0x41, euro[0]!) });
    s.onEvent({ type: 'console', chipId: 'chip0', timeNs: 2, bytes: Uint8Array.of(euro[1]!, euro[2]!, 0x0a) });
    s.flushConsole();
    expect(s.current?.console).toBe('A€\n');
    s.clearConsole('chip0');
    expect(s.current?.console).toBe('');
  });

  it('keeps one view per chip and selects the first one', () => {
    const s = useChipsStore();
    s.onEvent(state({ chipId: 'a', haltReason: 'pause' }));
    s.onEvent(state({ chipId: 'b', haltReason: 'pause' }));
    expect(s.chipIds).toEqual(['a', 'b']);
    expect(s.current?.chipId).toBe('a');
    s.selected = 'b';
    expect(s.current?.chipId).toBe('b');
  });

  it('switches to the chip that has just stopped on a breakpoint or a step, but not on a pause or a repeated publication', () => {
    const s = useChipsStore();
    s.onEvent(state({ chipId: 'a', haltReason: 'pause', cycles: 1 }));
    s.onEvent(state({ chipId: 'b', state: 'running', haltReason: null, cycles: 1 }));
    expect(s.current?.chipId).toBe('a');
    s.onEvent(state({ chipId: 'b', haltReason: 'breakpoint', cycles: 50 }));
    expect(s.current?.chipId).toBe('b');
    s.selected = 'a'; // the user looks at A on purpose
    s.onEvent(state({ chipId: 'b', haltReason: 'breakpoint', cycles: 50, breakpoints: [4] })); // same stop again
    expect(s.current?.chipId).toBe('a');
    s.onEvent(state({ chipId: 'b', haltReason: 'pause', cycles: 50 })); // a pause stop of the other chip does not steal the view
    expect(s.current?.chipId).toBe('a');
  });
});
