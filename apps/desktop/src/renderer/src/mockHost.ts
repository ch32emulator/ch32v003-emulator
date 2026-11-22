// Browser-only demo host (`?mock&elf=blink.elf`): the board runs inside the page instead of the
// utility process. Used to look at and test the UI in a plain browser (no Electron); the Electron app
// never loads this module. The controller is the very same code as in the utility process.
import { Board } from '@ch32v003/core';
import type { EmuCommand, EmuEvent } from '@ch32v003/core';
import { BoardController } from '../../utility/controller';
import type { DriverEnv } from '../../utility/boardDriver';
import type { PortLike } from './emuLink';

const elfUrls = import.meta.glob('../../../../../firmware/prebuilt/*.elf', { query: '?url', import: 'default' }) as Record<string, () => Promise<string>>;

const browserEnv: DriverEnv = {
  now: () => performance.now(),
  yieldThen: (fn) => void setTimeout(fn, 0),
  later: (fn, ms) => {
    const t = setTimeout(fn, ms);
    return () => clearTimeout(t);
  },
};

export async function startMock(attach: (port: PortLike) => void, elf: string | null): Promise<BoardController> {
  const port: PortLike = {
    onmessage: null,
    postMessage(m) {
      const c = m as EmuCommand;
      if (c.type === 'ping') deliver({ type: 'pong', seq: c.seq, host: 'in-page mock' });
      controller.handle(c, deliver);
    },
    close() {},
  };
  const deliver = (e: EmuEvent): void => port.onmessage?.({ data: e });
  const board = new Board({ chips: [{ chipId: 'chip0' }], seed: 0, profile: 'dev' });
  const controller = new BoardController(board, browserEnv, deliver);
  if (elf) {
    const key = Object.keys(elfUrls).find((k) => k.endsWith(`/${elf}`));
    if (key) {
      const url = await elfUrls[key]!();
      controller.loadElf('chip0', new Uint8Array(await (await fetch(url)).arrayBuffer()), elf);
    }
  }
  attach(port);
  for (const e of controller.snapshotEvents()) deliver(e);
  return controller;
}
