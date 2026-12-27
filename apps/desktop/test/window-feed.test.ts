// M32 (faze/F13-ochrana-pred-zahlcenim.md): a window gets the next publication only after it has confirmed the last one. The feed alone, and a board
// with windows that need 300 ms of fake time for every message.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { createPinia, setActivePinia } from 'pinia';
import { beforeEach, describe, expect, it } from 'vitest';
import type { EmuCommand, EmuEvent } from '@ch32v003/core';
import { loadBoardData } from '../src/utility/boardData';
import { BoardHost } from '../src/utility/boardHost';
import { LayeredSources } from '../src/utility/layeredSources';
import { CONSOLE_BACKLOG, WindowFeed } from '../src/utility/windowFeed';
import { createEmuLink } from '../src/renderer/src/emuLink';
import type { PortLike } from '../src/renderer/src/emuLink';
import { useChipsStore } from '../src/renderer/src/stores/chips';
import { fakeClock, repoRoot } from './lessonHarness';

type Publication = Extract<EmuEvent, { type: 'publication' }>;
type Console = Extract<EmuEvent, { type: 'console' }>;

const tick = (): Promise<void> => new Promise((r) => setTimeout(r, 0));
const encode = (text: string): Uint8Array => new TextEncoder().encode(text);
const decode = (bytes: Uint8Array): string => new TextDecoder().decode(bytes);
const output = (timeNs: number, text: string, chipId = 'chip0'): Console => ({ type: 'console', chipId, timeNs, bytes: encode(text) });
const warnings = (count: number): EmuEvent => ({ type: 'warnings', warnings: [{ id: 'A-001', timeNs: 0, message: '', count }] });

describe('WindowFeed', () => {
  function feed() {
    const posted: EmuEvent[] = [];
    const f = new WindowFeed((e) => posted.push(e), () => 0);
    return { f, posted, publications: () => posted.filter((e): e is Publication => e.type === 'publication') };
  }

  it('what is sent in one go is one publication; the next one waits for the confirmation and has only the newest states', async () => {
    const { f, publications } = feed();
    f.send(warnings(1));
    f.send(output(10, 'a'));
    expect(publications()).toEqual([]);
    await tick();
    expect(publications()).toEqual([{ type: 'publication', seq: 1, events: [warnings(1), output(10, 'a')] }]);
    for (let n = 2; n < 50; n++) {
      f.send(warnings(n));
      f.send(output(n * 10, 'b'));
      await tick();
    }
    expect(publications()).toHaveLength(1);
    f.confirm(7); // not the one that waits
    expect(publications()).toHaveLength(1);
    f.confirm(1);
    expect(publications()).toHaveLength(2);
    const [state, text] = publications()[1]!.events;
    expect(state).toEqual(warnings(49));
    expect(decode((text as Console).bytes)).toBe('b'.repeat(48));
    expect((text as Console).parts).toHaveLength(48);
    f.confirm(2);
    await tick();
    expect(publications()).toHaveLength(2); // nothing new
  });

  it('answers go out at once: after the state they belong to when the window is ready, else before it', async () => {
    const { f, posted } = feed();
    f.send(warnings(1));
    f.send({ type: 'reverseDone', ok: true });
    expect(posted.map((e) => e.type)).toEqual(['publication', 'reverseDone']);
    f.send(warnings(2));
    f.send({ type: 'error', message: 'x' });
    await tick();
    expect(posted.map((e) => e.type)).toEqual(['publication', 'reverseDone', 'error']);
  });

  it('a new board drops what waits about the old one, and its state comes without waiting for the window', async () => {
    const { f, posted, publications } = feed();
    f.send(output(1, 'first'));
    await tick();
    f.send(output(2, 'old'));
    f.send(warnings(5));
    f.send({ type: 'boardReplaced', chipIds: ['u1'] });
    f.send(output(3, 'new', 'u1'));
    f.send({ type: 'boardReply', reqId: 1, error: null });
    expect(posted.map((e) => e.type)).toEqual(['publication', 'boardReplaced', 'publication', 'boardReply']);
    expect(publications()[1]!.events).toEqual([output(3, 'new', 'u1')]);
    f.send(output(4, 'more', 'u1'));
    f.confirm(1); // of the old board: the window still works on the publication of the new one
    await tick();
    expect(publications()).toHaveLength(2);
    f.confirm(2);
    expect(publications()).toHaveLength(3);
  });

  it('output that does not fit: the oldest whole lines are left out and counted, the rest is complete', async () => {
    const { f, publications } = feed();
    f.send(output(0, 'on its way\n'));
    await tick();
    const lines = Array.from({ length: 30_000 }, (_, n) => `line ${n} č\n`);
    lines.forEach((text, n) => f.send(output(1000 + n, text)));
    f.confirm(1);
    const e = publications()[1]!.events[0] as Console;
    expect(e.bytes.length).toBeLessThanOrEqual(CONSOLE_BACKLOG);
    expect(e.bytes.length).toBeGreaterThan(CONSOLE_BACKLOG / 2);
    const { lines: skipped, bytes, timeNs } = e.skipped!;
    expect(decode(e.bytes)).toBe(lines.slice(skipped).join(''));
    expect(bytes).toBe(encode(lines.slice(0, skipped).join('')).length);
    expect(timeNs).toBe(1000);
    expect(e.parts![0]).toEqual([1000 + skipped, encode(lines[skipped]!).length]);
    expect(e.parts!.reduce((n, [, length]) => n + length, 0)).toBe(e.bytes.length);
  });

  it('a text without ends of lines is not cut inside a character, and a jump back in the part left out keeps the earliest time', async () => {
    const { f, publications } = feed();
    f.send(output(0, '.'));
    await tick();
    f.send(output(500, 'x'));
    f.send(output(200, 'ž'.repeat(CONSOLE_BACKLOG)));
    f.confirm(1);
    const e = publications()[1]!.events[0] as Console;
    expect(decode(e.bytes)).toMatch(/^ž+$/);
    expect(e.skipped).toMatchObject({ timeNs: 200, lines: 0 });
  });
});

describe('the window', () => {
  beforeEach(() => setActivePinia(createPinia()));

  it('confirms a publication after it has passed on every event of it, also when one of them fails', async () => {
    const sent: unknown[] = [];
    const port: PortLike = { onmessage: null, postMessage: (m) => sent.push(m), close: () => {} };
    const seen: string[] = [];
    const link = createEmuLink(port, (e) => {
      seen.push(e.type);
      if (e.type === 'error') throw new Error('broken');
    });
    port.onmessage!({ data: { type: 'publication', seq: 4, events: [warnings(1), output(0, 'a')] } });
    expect(seen).toEqual(['warnings', 'console']);
    expect(sent).toEqual([]); // not before the page is updated
    await new Promise((r) => setTimeout(r, 20));
    expect(sent).toEqual([{ type: 'published', seq: 4 }]);
    expect(() => port.onmessage!({ data: { type: 'publication', seq: 5, events: [{ type: 'error', message: '' }] } })).toThrow('broken');
    await new Promise((r) => setTimeout(r, 20));
    expect(sent.at(-1)).toEqual({ type: 'published', seq: 5 });
    link.close();
  });

  it('the console shows a line in the place of the output left out', () => {
    const chips = useChipsStore();
    chips.onEvent(output(10, 'one\ntw'));
    chips.onEvent({ ...output(50, 'five\n'), skipped: { timeNs: 20, lines: 950, bytes: 9000 } });
    chips.flushConsole();
    expect(chips.current!.console).toBe('one\ntw\n… 950 lines skipped …\nfive\n');
    chips.onEvent({ ...output(90, 'six\n'), skipped: { timeNs: 60, lines: 1, bytes: 8 } });
    chips.flushConsole();
    expect(chips.current!.console).toBe('one\ntw\n… 950 lines skipped …\nfive\n… 1 line skipped …\nsix\n');
  });
});

describe('a board with slow windows', () => {
  /** A window that needs `ms` for every message; its messages are worked through one after another. */
  function connect(host: BoardHost, clock: ReturnType<typeof fakeClock>, ms: number) {
    const queue: EmuEvent[] = [];
    const seen: Array<{ at: number; event: EmuEvent }> = [];
    let longest = 0;
    let working = false;
    const next = (): void => {
      const event = queue[0];
      working = event !== undefined;
      if (event === undefined) return;
      clock.env.later(() => {
        queue.shift();
        for (const e of event.type === 'publication' ? event.events : [event]) seen.push({ at: clock.wallNow(), event: e });
        if (event.type === 'publication') window.receive({ type: 'published', seq: event.seq });
        next();
      }, ms);
    };
    const window = host.connect((e) => {
      queue.push(e);
      longest = Math.max(longest, queue.filter((x) => x.type === 'publication').length);
      if (!working) next();
    }, 'test');
    return { window, seen, longest: () => longest, send: (c: EmuCommand) => window.receive(c) };
  }

  function start(...slowness: number[]) {
    const text = readFileSync(path.join(repoRoot, 'docs/boards/generator-input.json'), 'utf8');
    const elf = readFileSync(path.join(repoRoot, 'firmware/prebuilt/button_input.elf'));
    const loaded = loadBoardData(text, [{ chipId: 'chip0', name: 'button_input.elf', bytes: new Uint8Array(elf).buffer }]);
    const clock = fakeClock(25); // little board time in much time of the window: emulating is what the test takes long for
    clock.wrap(loaded.board);
    const host = new BoardHost(loaded, clock.env, new LayeredSources(null));
    const windows = slowness.map((ms) => connect(host, clock, ms));
    /** Fake time in small steps, so that what the host sends in one pass of its loop goes out before the next pass. */
    const run = async (ms: number): Promise<void> => {
      for (const end = clock.wallNow() + ms; clock.wallNow() < end; ) {
        clock.advance(clock.wallNow() + 5);
        await Promise.resolve();
      }
    };
    return { host, clock, windows, run };
  }

  it('300 ms for every message: at most one publication waits, no output is lost, and Pause shows within a second', async () => {
    const t = start(300);
    const w = t.windows[0]!;
    w.send({ type: 'run' });
    await t.run(3000);
    expect(w.longest()).toBe(1);
    const paused = t.clock.wallNow();
    w.send({ type: 'pause' });
    expect(t.host.controller.driver.state.running).toBe(false);
    await t.run(1500);
    const shown = w.seen.find((s) => s.at >= paused && s.event.type === 'boardState' && !s.event.running)!;
    expect(shown.at - paused).toBeLessThanOrEqual(1000);
    // the console is complete: every line the program printed, in order
    const console = w.seen.flatMap(({ event }) => (event.type === 'console' ? [event] : []));
    expect(console.every((e) => e.skipped === undefined)).toBe(true);
    const levels = decode(Uint8Array.from(console.flatMap((e) => [...e.bytes]))).trim().split('\n').slice(2);
    expect(levels.length).toBeGreaterThan(150);
    levels.slice(1, -1).forEach((line, n) => expect(line).not.toBe(levels[n]));
  }, 30_000);

  it('a slow window and one that never confirms do not hold back the others', async () => {
    const t = start(5, 300, Infinity);
    const [fast, slow, dead] = t.windows as [ReturnType<typeof connect>, ReturnType<typeof connect>, ReturnType<typeof connect>];
    fast.send({ type: 'run' });
    await t.run(2000);
    const states = (w: ReturnType<typeof connect>): number => w.seen.filter((s) => s.event.type === 'boardState').length;
    expect(states(fast)).toBeGreaterThan(25);
    expect(states(slow)).toBeGreaterThan(4);
    expect(states(slow)).toBeLessThan(8);
    expect(dead.seen).toEqual([]);
    expect(dead.longest()).toBe(1);
    // a window that is gone gets nothing more
    const n = states(fast);
    fast.window.close();
    await t.run(500);
    expect(states(fast)).toBeLessThanOrEqual(n + 1);
    expect(t.host.controller.driver.state.running).toBe(true);
  }, 30_000);
});
