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

  it('a long history made of single characters does not get slower once it is full (the debug printf; it froze the window after 15 s)', () => {
    const s = useChipsStore();
    s.onEvent(state({}));
    // 1000 lines per second of the board, one piece per character, in messages of 1000 pieces: more than twice the history (400 000 characters)
    const line = new TextEncoder().encode('button pressed 1234 times\n');
    const total = 900_000;
    const t0 = performance.now();
    for (let from = 0; from < total; from += 1000) {
      const bytes = Uint8Array.from({ length: 1000 }, (_, k) => line[(from + k) % line.length]!);
      s.onEvent({ type: 'console', chipId: 'chip0', timeNs: from, bytes, parts: Array.from(bytes, (_, k) => [from + k, 1] as const) });
    }
    // about 0.3 s; dropping the oldest pieces one by one took minutes
    expect(performance.now() - t0).toBeLessThan(10_000);
    s.flushConsole();
    expect(s.current!.console).toContain('button pressed 1234 times\n');
    // the history still reaches 400 000 characters back, and what is older is gone
    s.setBoardView(total - 390_000, true);
    s.flushConsole();
    expect(s.current!.console.length).toBeGreaterThan(5000);
    s.setBoardView(total - 450_000, true);
    s.flushConsole();
    expect(s.current!.console).toBe('');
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

  describe('the console follows the time axis (M15)', () => {
    const piece = (timeNs: number, text: string) => ({ type: 'console' as const, chipId: 'chip0', timeNs, bytes: new TextEncoder().encode(text), parts: [[timeNs, text.length] as const] });
    const settle = () => new Promise((r) => setTimeout(r, 150));

    it('in the past only the output before the time of the board is shown, and it comes back when the board goes on', async () => {
      const s = useChipsStore();
      s.onEvent(state({}));
      for (const [t, text] of [[10, 'one\n'], [20, 'two\n'], [30, 'three\n'], [40, 'four\n']] as const) s.onEvent(piece(t, text));
      await settle();
      expect(s.current?.console).toBe('one\ntwo\nthree\nfour\n');
      s.setBoardView(25, true); // the board went back to 25 ns
      await settle();
      expect(s.current?.console).toBe('one\ntwo\n');
      s.setBoardView(35, true); // forward in the past: three is back, four is not
      await settle();
      expect(s.current?.console).toBe('one\ntwo\nthree\n');
      s.setBoardView(5, true);
      await settle();
      expect(s.current?.console).toBe('');
      s.setBoardView(40, false); // the board is live again
      await settle();
      expect(s.current?.console).toBe('one\ntwo\nthree\nfour\n');
    });

    it('the pieces of one message keep their own times', async () => {
      const s = useChipsStore();
      s.onEvent(state({}));
      s.onEvent({ type: 'console', chipId: 'chip0', timeNs: 10, bytes: new TextEncoder().encode('aabbcc'), parts: [[10, 2], [20, 2], [30, 2]] });
      s.setBoardView(25, true);
      await settle();
      expect(s.current?.console).toBe('aabb');
    });

    it('output older than what is stored is another future: the newer output is dropped (an input in the past)', async () => {
      const s = useChipsStore();
      s.onEvent(state({}));
      s.onEvent(piece(10, 'a\n'));
      s.onEvent(piece(50, 'old future\n'));
      await settle();
      s.onEvent(piece(30, 'new future\n'));
      await settle();
      expect(s.current?.console).toBe('a\nnew future\n');
    });

    it('Clear forgets the history too', async () => {
      const s = useChipsStore();
      s.onEvent(state({}));
      s.onEvent(piece(10, 'a\n'));
      await settle();
      s.clearConsole('chip0');
      s.setBoardView(100, true);
      await settle();
      expect(s.current?.console).toBe('');
    });
  });
});
