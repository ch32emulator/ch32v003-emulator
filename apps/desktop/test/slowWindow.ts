// A board behind a host with one window that is slow by a fake clock (M33).
import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { EmuCommand, EmuEvent, OverloadCause } from '@ch32v003/core';
import { loadBoardData } from '../src/utility/boardData';
import type { LoadedBoard } from '../src/utility/boardData';
import { BoardHost } from '../src/utility/boardHost';
import { LayeredSources } from '../src/utility/layeredSources';
import { fakeClock, repoRoot } from './lessonHarness';

type BoardState = Extract<EmuEvent, { type: 'boardState' }>;

/** A window that does not keep up is noticed within this time (ms). */
export const NOTICED_MS = 5000;

/** The window needs `ms` for every message, a batch of the board (1 ms) takes `cost` ms. */
export function start(loaded: LoadedBoard, ms: number, cost = 25) {
  const clock = fakeClock(cost); // little board time in much time of the window: emulating is what the test takes long for
  clock.wrap(loaded.board);
  const host = new BoardHost(loaded, clock.env, new LayeredSources(null), { onInstall: (c) => clock.wrap(c.board) });
  const seen: Array<{ at: number; event: EmuEvent }> = [];
  const queue: EmuEvent[] = [];
  const slow = { ms };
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
    }, slow.ms);
  };
  const window = host.connect((e) => {
    queue.push(e);
    if (!working) next();
  }, 'test');
  const send = (c: EmuCommand): void => window.receive(c);
  const run = async (time: number, until = (): boolean => false): Promise<void> => {
    for (const end = clock.wallNow() + time; clock.wallNow() < end && !until(); ) {
      clock.advance(clock.wallNow() + 5);
      await Promise.resolve();
    }
  };
  const question = (): readonly OverloadCause[] | undefined => host.controller.boardState().overload;
  const running = (): boolean => host.controller.driver.state.running;
  /** What the window shows. */
  const shown = (): BoardState => seen.filter((s) => s.event.type === 'boardState').at(-1)!.event as BoardState;
  return { host, clock, send, run, question, running, shown, seen, slow };
}

const firmware = (chipId: string, name: string) => ({ chipId, name, bytes: new Uint8Array(readFileSync(path.join(repoRoot, 'firmware/prebuilt', name))).buffer as ArrayBuffer });
/** `generator-input`: 1 kHz on PD3, the program prints a line for every edge. */
export const generatorExample = () => ({ board: readFileSync(path.join(repoRoot, 'docs/boards/generator-input.json'), 'utf8'), firmware: [firmware('chip0', 'button_input.elf')] });
export const generatorBoard = (): LoadedBoard => {
  const { board, firmware: images } = generatorExample();
  return loadBoardData(board, images);
};
