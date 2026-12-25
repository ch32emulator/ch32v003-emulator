// Test harness of the guide (M17): a board host with a fake clock behind a port, the Pinia stores of the window attached to it, and the guide
// store with the files read from the repository. It runs over the SAME protocol as the window (commands to the host, events back), so a lesson is
// walked through exactly as the user's clicks would, minus the DOM.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createPinia, setActivePinia } from 'pinia';
import type { Board, EmuCommand, EmuEvent } from '@ch32v003/core';
import type { DriverEnv } from '../src/utility/boardDriver';
import { defaultBoard } from '../src/utility/boardData';
import { BoardHost } from '../src/utility/boardHost';
import type { BoardHostOptions } from '../src/utility/boardHost';
import { LayeredSources } from '../src/utility/layeredSources';
import { LIBRARY_SOURCES } from '../src/lessons/assets';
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
  return { env, wrap, advance, wallNow: () => wall };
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
  const port: PortLike = {
    onmessage: null,
    postMessage(m) {
      const c = m as EmuCommand;
      commands.push(c);
      if (c.type === 'ping') deliver({ type: 'pong', seq: c.seq, host: 'test host' });
      host.handle(c, deliver);
    },
    close() {},
  };
  const deliver = (e: EmuEvent): void => port.onmessage?.({ data: e });
  const initial = defaultBoard();
  clock.wrap(initial.board);
  const host = new BoardHost(initial, clock.env, deliver, sources, { ...options, onInstall: (c) => clock.wrap(c.board) });
  const emu = useEmuStore();
  const chips = useChipsStore();
  const guide = useGuideStore();
  const analyzer = useAnalyzerStore();
  const settings = useSettingsStore();
  emu.attach(port);
  for (const e of host.controller.snapshotEvents()) deliver(e);
  guide.init(fsAssets);
  guide.autoAdvanceMs = 0;

  const run = async (ms: number): Promise<void> => {
    clock.advance(clock.wallNow() + ms);
    chips.flushConsole();
    await tick();
  };
  const waiter: Waiter = async (pred, timeoutMs = 20_000) => {
    const end = clock.wallNow() + timeoutMs;
    for (;;) {
      chips.flushConsole();
      await tick();
      if (pred()) return true;
      if (clock.wallNow() >= end) return false;
      clock.advance(clock.wallNow() + 20);
    }
  };
  return { emu, chips, guide, analyzer, settings, host, clock, commands, run, waiter, send: (c) => emu.send(c) };
}
