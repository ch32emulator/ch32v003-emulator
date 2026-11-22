// Helpers for the GDB tests: a board with a firmware, a simple run loop (the role of the board driver of the
// desktop app) and a session harness that exchanges RSP packets as plain data.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { Board, HaltReason } from '@ch32v003/core';
import type { BoardConfig } from '@ch32v003/core';
import { BoardTarget, GdbSession, PacketParser, encodePacket } from '../src';
import type { RunControl } from '../src';

const here = path.dirname(fileURLToPath(import.meta.url));
export const prebuilt = (name: string): string => path.resolve(here, '../../../firmware/prebuilt', name);
export const firmware = (name: string): Uint8Array => new Uint8Array(readFileSync(prebuilt(name)));

export function makeBoard(elf: string, cfg: Partial<BoardConfig> = {}): Board {
  const b = new Board({ chips: [{ chipId: 'chip0', timing: { model: 'instruction' } }], ...cfg });
  b.loadElf('chip0', firmware(elf));
  return b;
}

/** Runs the board in the background like the driver of the desktop app: batches until something holds a chip. */
export class SimpleRunner implements RunControl {
  running = false;
  private timer: ReturnType<typeof setImmediate> | null = null;
  constructor(private readonly board: Board) {}

  requestRun(): void {
    if (this.running) return;
    this.running = true;
    const tick = (): void => {
      if (!this.running) return;
      const r = this.board.runBatch();
      if (r.reason !== 'batch') {
        this.running = false;
        return;
      }
      this.timer = setImmediate(tick);
    };
    this.timer = setImmediate(tick);
  }

  requestPause(): void {
    this.running = false;
    if (this.timer) clearImmediate(this.timer);
    this.board.halt(HaltReason.PAUSE);
  }

  stop(): void {
    this.running = false;
    if (this.timer) clearImmediate(this.timer);
  }
}

/** A GDB session whose bytes are collected: `send` takes a payload, `expect` waits for the next reply. */
export class Harness {
  readonly session: GdbSession;
  readonly target: BoardTarget;
  readonly replies: string[] = [];
  readonly raw: number[] = [];
  closed = false;
  private readonly parser = new PacketParser();
  private waiters: Array<(p: string) => void> = [];
  readonly acks: string[] = [];

  constructor(
    readonly board: Board,
    readonly runner: SimpleRunner,
    chipId = 'chip0',
  ) {
    this.target = new BoardTarget(board, chipId, runner);
    this.session = new GdbSession({
      target: this.target,
      send: (bytes) => {
        this.raw.push(...bytes);
        for (const item of this.parser.push(bytes)) {
          if (item.kind === 'packet') {
            const text = String.fromCharCode(...item.payload);
            const w = this.waiters.shift();
            if (w) w(text);
            else this.replies.push(text);
          } else if (item.kind === 'ack') this.acks.push('+');
          else if (item.kind === 'nack') this.acks.push('-');
        }
      },
      close: () => {
        this.closed = true;
      },
    });
  }

  /** Send a packet (checksummed). */
  send(payload: string | Uint8Array): void {
    this.session.receive(encodePacket(payload));
  }

  /** The next reply payload (already queued, or awaited). */
  next(timeoutMs = 5000): Promise<string> {
    const queued = this.replies.shift();
    if (queued !== undefined) return Promise.resolve(queued);
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error(`no reply within ${timeoutMs} ms (waiting for a stop reply?)`)), timeoutMs);
      this.waiters.push((p) => {
        clearTimeout(t);
        resolve(p);
      });
    });
  }

  /** Send and return the single reply. */
  async ask(payload: string | Uint8Array): Promise<string> {
    this.send(payload);
    return this.next();
  }

  dispose(): void {
    this.runner.stop();
    this.session.dispose();
  }
}
