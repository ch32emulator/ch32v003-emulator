// TCP server of one chip (ZADANI.md §10.3, §3.1 bod 6): listens on 127.0.0.1 only, one GDB client at a time (a new
// connection replaces a stale one), an occupied port is reported with a message the UI can show.
import net from 'node:net';
import type { AddressInfo } from 'node:net';
import { GdbSession } from './session';
import type { GdbTarget } from './target';

export class GdbPortError extends Error {
  constructor(
    readonly port: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'GdbPortError';
  }
}

export interface GdbServerOptions {
  readonly target: GdbTarget;
  /** Port to listen on; 0 picks a free one (tests). */
  readonly port: number;
  readonly log?: (direction: '<' | '>', text: string) => void;
}

export class GdbServer {
  private readonly server: net.Server;
  private current: { socket: net.Socket; session: GdbSession } | null = null;
  private readonly sockets = new Set<net.Socket>();

  constructor(private readonly o: GdbServerOptions) {
    this.server = net.createServer((socket) => this.onConnection(socket));
  }

  /** Start listening on 127.0.0.1; rejects with `GdbPortError` when the port is taken. */
  listen(): Promise<number> {
    return new Promise((resolve, reject) => {
      const onError = (e: NodeJS.ErrnoException): void => {
        if (e.code === 'EADDRINUSE') reject(new GdbPortError(this.o.port, e.code, `GDB port ${this.o.port} of chip ${this.o.target.chipId} is already in use: change "gdbPort" in board.json or stop the other program`));
        else if (e.code === 'EACCES') reject(new GdbPortError(this.o.port, e.code, `GDB port ${this.o.port} of chip ${this.o.target.chipId} is not allowed: ${e.message}`));
        else reject(e);
      };
      this.server.once('error', onError);
      this.server.listen(this.o.port, '127.0.0.1', () => {
        this.server.off('error', onError);
        resolve((this.server.address() as AddressInfo).port);
      });
    });
  }

  get port(): number {
    return (this.server.address() as AddressInfo | null)?.port ?? this.o.port;
  }

  /** The address the server listens on (always the loopback interface, §3.1 bod 6), or null when it is closed. */
  address(): { host: string; port: number } | null {
    const a = this.server.address() as AddressInfo | null;
    return a ? { host: a.address, port: a.port } : null;
  }

  /** Is a GDB client connected? */
  get connected(): boolean {
    return this.current !== null;
  }

  private onConnection(socket: net.Socket): void {
    // a new client replaces a stale connection (a crashed GDB would otherwise lock the chip out)
    if (this.current) {
      this.current.session.dispose();
      this.current.socket.destroy();
    }
    socket.setNoDelay(true);
    this.sockets.add(socket);
    const session = new GdbSession({
      target: this.o.target,
      send: (bytes) => {
        if (!socket.destroyed) socket.write(bytes);
      },
      close: () => socket.end(),
      ...(this.o.log ? { log: this.o.log } : {}),
    });
    this.current = { socket, session };
    socket.on('data', (d) => session.receive(d));
    socket.on('error', () => socket.destroy());
    socket.on('close', () => {
      this.sockets.delete(socket);
      session.dispose();
      if (this.current?.socket === socket) this.current = null;
    });
  }

  /** Close the listener and every connection (process shutdown, §3.1 bod 7). */
  close(): Promise<void> {
    for (const s of this.sockets) s.destroy();
    this.current?.session.dispose();
    this.current = null;
    return new Promise((resolve) => {
      if (!this.server.listening) resolve();
      else this.server.close(() => resolve());
    });
  }
}

export interface ChipGdbPort {
  readonly chipId: string;
  readonly port: number;
}

/** Start one server per chip; on an error the ones already started are closed. */
export async function startServers(servers: ReadonlyArray<{ target: GdbTarget; port: number }>, log?: GdbServerOptions['log']): Promise<GdbServer[]> {
  const started: GdbServer[] = [];
  try {
    for (const s of servers) {
      const server = new GdbServer({ target: s.target, port: s.port, ...(log ? { log } : {}) });
      await server.listen();
      started.push(server);
    }
    return started;
  } catch (e) {
    await Promise.all(started.map((s) => s.close()));
    throw e;
  }
}
