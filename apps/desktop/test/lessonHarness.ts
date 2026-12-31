// Test harness of the guide (M17): a board host with a fake clock behind a port, the Pinia stores of the window attached to it, and the guide
// store with the files read from the repository. It runs over the SAME protocol as the window (commands to the host, events back), so a lesson is
// walked through exactly as the user's clicks would, minus the DOM.
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createPinia, setActivePinia } from 'pinia';
import type { Board, EmuCommand } from '@ch32v003/core';
import type { DriverEnv } from '../src/utility/boardDriver';
import { defaultBoard } from '../src/utility/boardData';
import { BoardHost } from '../src/utility/boardHost';
import type { BoardHostOptions } from '../src/utility/boardHost';
import { LayeredSources } from '../src/utility/layeredSources';
import { LIBRARY_SOURCES, arduinoName } from '../src/lessons/assets';
import type { LessonAssets } from '../src/lessons/assets';
import type { PortLike } from '../src/renderer/src/emuLink';
import { useAnalyzerStore } from '../src/renderer/src/stores/analyzer';
import { useChipsStore } from '../src/renderer/src/stores/chips';
import { useEmuStore } from '../src/renderer/src/stores/emu';
import { useGuideStore } from '../src/renderer/src/stores/guide';
import type { Waiter } from '../src/renderer/src/stores/guide';
import { useSettingsStore } from '../src/renderer/src/stores/settings';

const here = path.dirname(fileURLToPath(import.meta.url));
export const repoRoot = path.resolve(here, '../../..');

/** The files of lessons and examples from the repository (what Vite supplies in the application). */
export const fsAssets: LessonAssets = {
  firmware: async (name) => new Uint8Array(readFileSync(path.join(repoRoot, 'firmware/prebuilt', name))),
  source: async (name) => readFileSync(path.join(repoRoot, 'firmware', name), 'utf8'),
  arduino: async (sketch) => {
    const core = readdirSync(path.join(repoRoot, 'firmware/vendor/arduino_core_ch32'), { recursive: true, encoding: 'utf8' }).filter((f) => /\.(c|cpp|h)$/.test(f)).map((f) => `vendor/arduino_core_ch32/${f.split(path.sep).join('/')}`);
    return [`arduino/${sketch}/${sketch}.ino`, ...core].map((file) => ({ name: arduinoName(file), text: readFileSync(path.join(repoRoot, 'firmware', file), 'utf8') }));
  },
  library: async () => LIBRARY_SOURCES.map((l) => ({ name: l.name, text: readFileSync(path.join(repoRoot, 'firmware', l.file), 'utf8') })),
};

/** Fake wall clock: it advances only by the work of the driver (a fixed cost per batch) and by timers; `advance(untilMs)` runs what is due. */
export function fakeClock(costPerBatchMs: number) {
  let wall = 0;
  const queue: Array<{ at: number; fn: () => void }> = [];
  const env: DriverEnv = {
    now: () => wall,
    yieldThen: (fn) => queue.push({ at: wall, fn }),
    later: (fn, ms) => {
      const item = { at: wall + ms, fn };
      queue.push(item);
      return () => {
        const i = queue.indexOf(item);
        if (i >= 0) queue.splice(i, 1);
      };
    },
  };
  /** Every batch of the board costs `costPerBatchMs` of wall time. */
  const wrap = (board: Board): void => {
    const orig = board.runBatch.bind(board);
    board.runBatch = (u) => {
      wall += costPerBatchMs;
      return orig(u);
    };
  };
  const advance = (untilMs: number): void => {
    for (let guard = 0; guard < 1e6; guard++) {
      queue.sort((a, b) => a.at - b.at);
      const next = queue[0];
      if (!next || next.at > untilMs) break;
      queue.shift();
      if (next.at > wall) wall = next.at;
      next.fn();
    }
    if (wall < untilMs) wall = untilMs;
  };
  /** The computer sleeps: the clock goes on, nothing runs. */
  const sleep = (ms: number): void => void (wall += ms);
  return { env, wrap, advance, sleep, wallNow: () => wall };
}

const tick = (): Promise<void> => new Promise((r) => setTimeout(r, 0));

export interface Harness {
  readonly emu: ReturnType<typeof useEmuStore>;
  readonly chips: ReturnType<typeof useChipsStore>;
  readonly guide: ReturnType<typeof useGuideStore>;
  readonly analyzer: ReturnType<typeof useAnalyzerStore>;
  readonly settings: ReturnType<typeof useSettingsStore>;
  readonly host: BoardHost;
  readonly clock: ReturnType<typeof fakeClock>;
  /** Every command the window sent, in order. */
  readonly commands: EmuCommand[];
  /** Let the board run (fake wall time) for `ms` and deliver what it published. */
  run(ms: number): Promise<void>;
  /** The window works through everything the host has for it (what a command changed comes with the next publication, M32). */
  settle(): Promise<void>;
  /** A waiter for `guide.fastForward`: moves the fake clock until the predicate holds. */
  waiter: Waiter;
  /** Send a command like a window does. */
  send(c: EmuCommand): void;
}

/** `options`: what the host of the application has besides (board files on disk). */
export function createHarness(options: Pick<BoardHostOptions, 'loadBoardFile' | 'saveBoardFile'> = {}): Harness {
  setActivePinia(createPinia());
  const clock = fakeClock(5);
  const sources = new LayeredSources(null);
  const commands: EmuCommand[] = [];
  /** The window has not confirmed the last publication yet. */
  let working = false;
  const port: PortLike = {
    onmessage: null,
    postMessage(m) {
      const c = m as EmuCommand;
      if (c.type === 'published') working = false;
      else commands.push(c);
      window.receive(c);
    },
    close() {},
  };
  const initial = defaultBoard();
  clock.wrap(initial.board);
  const host = new BoardHost(initial, clock.env, sources, { ...options, onInstall: (c) => clock.wrap(c.board) });
  const window = host.connect((e) => {
    if (e.type === 'publication') working = true;
    port.onmessage?.({ data: e });
  }, 'test host');
  const emu = useEmuStore();
  const chips = useChipsStore();
  const guide = useGuideStore();
  const analyzer = useAnalyzerStore();
  const settings = useSettingsStore();
  emu.attach(port);
  window.receive({ type: 'refresh' });
  guide.init(fsAssets);
  guide.autoAdvanceMs = 0;

  const settle = async (): Promise<void> => {
    do await tick();
    while (working);
    chips.flushConsole();
  };
  const run = async (ms: number): Promise<void> => {
    clock.advance(clock.wallNow() + ms);
    await settle();
  };
  const waiter: Waiter = async (pred, timeoutMs = 20_000) => {
    const end = clock.wallNow() + timeoutMs;
    for (;;) {
      await settle();
      if (pred()) return true;
      if (clock.wallNow() >= end) return false;
      clock.advance(clock.wallNow() + 20);
    }
  };
  return { emu, chips, guide, analyzer, settings, host, clock, commands, run, settle, waiter, send: (c) => emu.send(c) };
}
