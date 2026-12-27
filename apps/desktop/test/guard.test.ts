// M34 (faze/F13-ochrana-pred-zahlcenim.md): who does not answer is noticed, a window that is loaded again gets the console, a new emulator builds the same
// board, and what was asked of the old one does not stay open for ever.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, describe, expect, it } from 'vitest';
import type { EmuCommand, EmuEvent } from '@ch32v003/core';
import type { PortLike } from '../src/renderer/src/emuLink';
import { useEditorStore } from '../src/renderer/src/stores/editor';
import { useEmuStore } from '../src/renderer/src/stores/emu';
import { LOOK_MS, STUCK_MS, Silence } from '../src/shared/guard';
import type { KeptBoard } from '../src/shared/guard';
import { guardText } from '../src/shared/guardText';
import { defaultBoard } from '../src/utility/boardData';
import { BoardHost } from '../src/utility/boardHost';
import { LayeredSources } from '../src/utility/layeredSources';
import { WindowFeed } from '../src/utility/windowFeed';
import { createHarness, fakeClock, repoRoot } from './lessonHarness';
import { generatorExample } from './slowWindow';

const tick = (): Promise<void> => new Promise((r) => setTimeout(r, 0));

describe('silence', () => {
  it('counts only the time in which the one who watches was awake', () => {
    const s = new Silence(0);
    expect(s.look(1000)).toBe(1000);
    expect(s.look(3_600_000)).toBe(1000 + LOOK_MS); // the computer slept
    s.answered();
    expect(s.look(3_600_500)).toBe(500);
  });
});

describe('a window that does not answer', () => {
  function setup() {
    let now = 0;
    const posted: EmuEvent[] = [];
    const feed = new WindowFeed((e) => posted.push(e), () => now);
    const look = (times: number): boolean[] => Array.from({ length: times }, () => ((now += LOOK_MS), feed.stuck()));
    const confirm = (): void => feed.confirm((posted.at(-1) as Extract<EmuEvent, { type: 'publication' }>).seq);
    return { feed, posted, look, confirm };
  }

  it('is noticed also when the board stands and there is nothing to send', () => {
    const t = setup();
    t.look(1);
    expect(t.posted).toEqual([{ type: 'publication', seq: 1, events: [] }]);
    const seconds = STUCK_MS / LOOK_MS;
    expect(t.look(seconds - 1)).not.toContain(true);
    expect(t.look(1)).toEqual([true]);
    t.confirm();
    expect(t.look(3)).toEqual([false, false, false]);
  });

  it('a slow window, also a hidden one, answers and is not stuck', () => {
    const t = setup();
    t.feed.setVisible(false);
    for (let i = 0; i < 20; i++) {
      expect(t.look(STUCK_MS / LOOK_MS - 1)).not.toContain(true);
      t.confirm();
    }
  });
});

/** A host that keeps what a new process would get, through the boundary of the processes. */
function host() {
  const clock = fakeClock(5);
  let kept: KeptBoard | null = null;
  const h = new BoardHost(defaultBoard(), clock.env, new LayeredSources(null), { onKept: (k) => (kept = structuredClone(k)), onInstall: (c) => clock.wrap(c.board) });
  const run = async (ms: number): Promise<void> => {
    clock.advance(clock.wallNow() + ms);
    await tick();
  };
  /** A window that confirms everything; returns what it got. */
  const open = () => {
    const got: EmuEvent[] = [];
    const w = h.connect((e) => {
      got.push(...(e.type === 'publication' ? e.events : [e]));
      if (e.type === 'publication') queueMicrotask(() => w.receive({ type: 'published', seq: e.seq }));
    }, 'test');
    w.receive({ type: 'refresh' });
    const text = (): string => got.flatMap((e) => (e.type === 'console' ? [new TextDecoder().decode(e.bytes)] : [])).join('');
    return { send: (c: EmuCommand) => w.receive(c), text, got };
  };
  return { h, run, open, kept: () => kept! };
}

describe('after a restart', () => {
  it('a window that is connected later shows the console, too; another board starts without it', async () => {
    const t = host();
    const first = t.open();
    first.send({ type: 'openBoard', ...generatorExample() });
    first.send({ type: 'run' });
    await t.run(400);
    first.send({ type: 'pause' });
    await tick();
    expect(first.text()).toContain('PD3=1');
    const again = t.open();
    await tick();
    expect(again.text()).toBe(first.text());
    first.send({ type: 'openBoard', ...generatorExample() });
    const empty = t.open();
    await tick();
    expect(empty.text()).toBe('');
  });

  it('a new emulator has the same board, programs, sources and speed, and runs the same way from the time 0 (R6)', async () => {
    const old = host();
    const w = old.open();
    w.send({ type: 'openBoard', ...generatorExample(), sources: [{ name: 'button.c', text: 'int main;' }] });
    w.send({ type: 'setPart', chipId: 'chip0', part: 'CH32V003J4M6' });
    w.send({ type: 'setSpeed', mode: 'max' });
    await tick();
    const start = old.h.controller.board.saveState();

    const next = host();
    next.h.restore(old.kept());
    expect(next.h.controller.board.saveState()).toEqual(start);
    expect(next.h.controller.driver.state.mode).toBe('max');
    expect(next.h.sources.files()).toEqual([{ name: 'button.c', text: 'int main;' }]);
    expect(next.h.controller.chipInfo('chip0').firmware).toBe('button_input.elf');
    for (const t of [old, next]) t.h.controller.run();
    await old.run(300);
    await next.run(300);
    expect(next.h.controller.board.saveState()).toEqual(old.h.controller.board.saveState());
    await tick();
    expect(next.kept()).toEqual(old.kept()); // and it can be started again once more
  });

  it('keeps another program and the board of a session file', async () => {
    const t = host();
    const w = t.open();
    const bytes = new Uint8Array(readFileSync(path.join(repoRoot, 'firmware/prebuilt/blink.elf')));
    w.send({ type: 'loadElf', chipId: 'chip0', name: 'blink.elf', path: '/x/blink.elf', bytes: bytes.slice().buffer });
    await tick();
    expect(t.kept().board).toMatchObject({ programs: [{ chipId: 'chip0', name: 'blink.elf', path: '/x/blink.elf', bytes }] });
    w.send({ type: 'run' });
    await t.run(20);
    w.send({ type: 'pause' });
    w.send({ type: 'exportSession', embedFirmware: true });
    await tick();
    const session = (w.got.find((e) => e.type === 'sessionFile') as Extract<EmuEvent, { type: 'sessionFile' }>).text;
    w.send({ type: 'importSession', text: session });
    await tick();
    expect(t.kept().board).toEqual({ session });
    const next = host();
    next.h.restore(t.kept());
    expect(next.h.controller.board.chips).toHaveLength(1);
  });
});

describe('the window after a restart of the emulator', () => {
  afterEach(() => delete (globalThis as { window?: unknown }).window);
  const port = (): PortLike & { sent: EmuCommand[] } => {
    const sent: EmuCommand[] = [];
    return { sent, onmessage: null, postMessage: (m) => sent.push(m as EmuCommand), close: () => {} };
  };

  it('drops the old board, says what happened, and gives up what the old one was asked', async () => {
    (globalThis as { window?: unknown }).window = {};
    setActivePinia(createPinia());
    const emu = useEmuStore();
    emu.attach(port());
    emu.seek(5e6);
    const asked = [emu.readMemory('chip0', 0x2000_0000, 8), emu.readSource('chip0', 'x.c'), emu.readWaveforms(['a'], 0, 10), emu.boardGet()] as const;
    const generation = emu.boardGeneration;
    emu.attach(port(), 'restarted');
    expect(emu.busy).toBeNull();
    expect(emu.notice).toBe(guardText.restarted);
    expect(emu.boardGeneration).toBe(generation + 1);
    const [memory, source, waves, board] = await Promise.all(asked);
    expect(memory).toEqual(new Uint8Array(8));
    expect(source.message).toBe(guardText.noAnswer);
    expect(waves.nets).toEqual([]);
    expect(board.error).toBe(guardText.noAnswer);
  });

  it('a window that was loaded again only says so', () => {
    (globalThis as { window?: unknown }).window = {};
    setActivePinia(createPinia());
    const emu = useEmuStore();
    emu.attach(port(), 'reloaded');
    expect(emu.notice).toBe(guardText.reloaded);
    expect(emu.boardGeneration).toBe(0);
  });

  it('the editor gets its drawing back, with the program, the file and the changes (R7)', async () => {
    (globalThis as { window?: unknown }).window = { emuHost: { pathForFile: () => '/x/blink.elf' } };
    createHarness();
    const editor = useEditorStore();
    await editor.open('new');
    editor.add({ type: 'led' }, { x: 40, y: 10 }, false);
    await editor.openElf('chip0', new File([new Uint8Array(readFileSync(path.join(repoRoot, 'firmware/prebuilt/blink.elf')))], 'blink.elf'));
    const draft = structuredClone(editor.keptDraft)!;
    const doc = editor.doc;

    createHarness();
    const again = useEditorStore();
    expect(again.keptDraft).toBeNull();
    again.restore(draft);
    expect(again.doc).toEqual(doc);
    expect([again.dirty, again.running, again.ready]).toEqual([true, false, true]);
    expect(again.imageOf('chip0')).toMatchObject({ name: 'blink.elf', path: '/x/blink.elf' });
    // another program does not take the name of the one it had
    await again.openElf('chip0', new File([new Uint8Array(readFileSync(path.join(repoRoot, 'firmware/prebuilt/button_input.elf')))], 'button_input.elf'));
    expect(again.imageOf('chip0')!.name).toBe('button_input.elf');
    again.back();
    expect(again.imageOf('chip0')!.name).toBe('blink.elf');
  });
});
