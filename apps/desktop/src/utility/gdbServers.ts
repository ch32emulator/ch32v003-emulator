// The GDB servers of the board's chips in the utility process (ZADANI.md §10.3, §3.1 bod 6 and 7): one server per chip on
// 127.0.0.1 (port from `board.json` `gdbPort`, else 3333 + chip index), closed when the process shuts down.
import { BoardTarget, startServers } from '@ch32v003/gdb';
import type { GdbServer } from '@ch32v003/gdb';
import type { BoardController } from './controller';

export const DEFAULT_GDB_BASE_PORT = 3333;

export class GdbServers {
  private servers: GdbServer[] = [];
  /** One start or stop after another: two boards opened right after each other want the same ports. */
  private last: Promise<unknown> = Promise.resolve();

  get running(): readonly GdbServer[] {
    return this.servers;
  }

  /**
   * Start a server for every chip of the controller's board. Returns an error message for the UI when a port is
   * taken (the board itself keeps working without GDB), or null.
   */
  start(controller: BoardController, ports: ReadonlyMap<string, number> = new Map()): Promise<string | null> {
    return this.next(() => this.startNow(controller, ports));
  }

  stop(): Promise<void> {
    return this.next(() => this.stopNow());
  }

  private next<T>(what: () => Promise<T>): Promise<T> {
    const done = this.last.then(what);
    this.last = done.catch(() => undefined);
    return done;
  }

  private async startNow(controller: BoardController, ports: ReadonlyMap<string, number>): Promise<string | null> {
    await this.stopNow();
    const board = controller.board;
    const wanted = board.chips.map((chip, i) => ({
      chipId: chip.config.chipId!,
      port: ports.get(chip.config.chipId!) ?? DEFAULT_GDB_BASE_PORT + i,
    }));
    try {
      this.servers = await startServers(wanted.map((w) => ({ target: new BoardTarget(board, w.chipId, controller.runControl), port: w.port })));
    } catch (e) {
      controller.gdbPorts.clear();
      return e instanceof Error ? e.message : String(e);
    }
    this.servers.forEach((s, i) => controller.gdbPorts.set(wanted[i]!.chipId, s.port));
    return null;
  }

  private async stopNow(): Promise<void> {
    const list = this.servers;
    this.servers = [];
    await Promise.all(list.map((s) => s.close()));
  }
}
