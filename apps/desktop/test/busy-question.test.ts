// M33: the window's side of a board that is too busy: the question of the state of the board, the answer, the setting (R3) and whether the window
// can be seen.
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { BoardStateEvent, EmuCommand, EmuEvent } from '@ch32v003/core';
import type { PortLike } from '../src/renderer/src/emuLink';
import { busyText } from '../src/renderer/src/lib/strings';
import { useEmuStore } from '../src/renderer/src/stores/emu';
import { useSettingsStore } from '../src/renderer/src/stores/settings';

const g = globalThis as unknown as { window?: unknown; document?: unknown };

describe('the question in the window', () => {
  let sent: EmuCommand[];
  let port: PortLike;
  let stored: Record<string, unknown>;
  beforeEach(() => {
    sent = [];
    port = { onmessage: null, postMessage: (m) => sent.push(m as EmuCommand), close: () => {} };
    stored = {};
    g.window = { emuHost: { settings: { get: () => Promise.resolve({ ...stored }), set: (patch: Record<string, unknown>) => void (stored = { ...stored, ...patch }) } } };
    setActivePinia(createPinia());
  });
  afterEach(() => {
    delete g.window;
    delete g.document;
  });

  it('is there as long as the state of the board has it, also when nothing stands out as the cause', () => {
    const emu = useEmuStore();
    emu.attach(port);
    const show = (overload?: BoardStateEvent['overload']): void => port.onmessage!({ data: { type: 'boardState', running: false, timeNs: 0, holds: [], ...(overload ? { overload } : {}) } as unknown as EmuEvent });
    show();
    expect(emu.overload).toBeNull();
    show([]);
    expect(emu.overload).toEqual([]);
    emu.answerOverload('lessOutput');
    expect(sent).toEqual([{ type: 'overloadAnswer', answer: 'lessOutput' }]);
    show();
    expect(emu.overload).toBeNull();
  });

  it('the emulator hears the setting as soon as it is known, when it changes, and on a new connection; it is on by default and kept', async () => {
    const emu = useEmuStore();
    const settings = useSettingsStore();
    emu.attach(port);
    expect(sent).toEqual([]);
    await settings.load();
    settings.setAskWhenBusy(false);
    expect(sent).toEqual([{ type: 'askWhenBusy', enabled: true }, { type: 'askWhenBusy', enabled: false }]);
    expect(stored['askWhenBusy']).toBe(false);
    sent.length = 0;
    emu.attach({ ...port });
    expect(sent).toEqual([{ type: 'askWhenBusy', enabled: false }]);
    setActivePinia(createPinia());
    const again = useSettingsStore();
    await again.load();
    expect(again.askWhenBusy).toBe(false);
  });

  it('a window says when it is hidden and when it is seen again, until it is disconnected', () => {
    const page = Object.assign(new EventTarget(), { visibilityState: 'hidden' });
    g.document = page;
    const emu = useEmuStore();
    emu.attach(port);
    page.visibilityState = 'visible';
    page.dispatchEvent(new Event('visibilitychange'));
    expect(sent).toEqual([{ type: 'windowVisible', visible: false }, { type: 'windowVisible', visible: true }]);
    emu.attach({ ...port, postMessage: () => {} });
    page.dispatchEvent(new Event('visibilitychange'));
    expect(sent).toHaveLength(2);
  });

  it('the causes read as sentences', () => {
    expect(busyText.console('chip0', 1234, 7000)).toBe('Chip chip0 printed 1,234 lines (7,000 characters) to the console.');
    expect(busyText.console('A', 0, 1500)).toBe('Chip A printed 1,500 characters to the console.');
    expect(busyText.component('gen', 'Signal generator', 720)).toBe('gen (Signal generator) changed its wire 720 times.');
  });
});
