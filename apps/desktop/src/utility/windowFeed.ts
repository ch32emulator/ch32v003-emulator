// What one window gets, and when (faze/F13-ochrana-pred-zahlcenim.md, M32). States, warnings and console output go out in publications, and the next
// publication only after the window has confirmed the last one: a window that does not keep up is redrawn less often, and nothing piles up in front
// of it. Of a state only the newest one waits; console output waits in full up to a limit. Every window has a feed of its own, so a slow
// one does not hold back the others. Runs in the utility process, in the Web Worker of the documentation and in tests: no Node, no DOM.
import type { EmuEvent } from '@ch32v003/core';

type ConsoleEvent = Extract<EmuEvent, { type: 'console' }>;

/** Console output of one chip that waits for the window at most (bytes): as much as the console of the window shows (`CONSOLE_LIMIT`). */
export const CONSOLE_BACKLOG = 100_000;
/** What stays when it overflows: not the whole limit, so that it does not happen again with the next piece. */
const CONSOLE_KEPT = 75_000;

const NEWLINE = 10;

/** Console events of a chip in order as one. */
function merge(events: readonly ConsoleEvent[]): ConsoleEvent {
  const first = events[0]!;
  if (events.length === 1) return first;
  const bytes = new Uint8Array(events.reduce((n, e) => n + e.bytes.length, 0));
  const parts: Array<readonly [timeNs: number, length: number]> = [];
  let at = 0;
  for (const e of events) {
    bytes.set(e.bytes, at);
    at += e.bytes.length;
    for (const p of e.parts ?? [[e.timeNs, e.bytes.length] as const]) parts.push(p);
  }
  return { ...first, bytes, parts };
}

/** Leave out the oldest output so that about `keep` bytes stay, beginning with a whole line where there is one. */
function dropOldest(e: ConsoleEvent, keep: number): ConsoleEvent {
  let cut = e.bytes.length - keep;
  const end = e.bytes.indexOf(NEWLINE, cut);
  if (end >= 0 && end + 1 < e.bytes.length) cut = end + 1;
  else while (cut < e.bytes.length && (e.bytes[cut]! & 0xc0) === 0x80) cut++; // no line ends there: at least not inside a character
  let lines = e.skipped?.lines ?? 0;
  for (let i = 0; i < cut; i++) if (e.bytes[i] === NEWLINE) lines++;
  // the earliest time that is left out, not the first one: after a jump back the output starts again at an earlier time
  let timeNs = e.skipped?.timeNs ?? Infinity;
  const parts: Array<readonly [timeNs: number, length: number]> = [];
  let at = 0;
  for (const [t, length] of e.parts ?? [[e.timeNs, e.bytes.length] as const]) {
    if (at < cut) timeNs = Math.min(timeNs, t);
    if (at + length > cut) parts.push([t, Math.min(length, at + length - cut)]);
    at += length;
  }
  return { ...e, timeNs: parts[0]?.[0] ?? e.timeNs, bytes: e.bytes.slice(cut), parts, skipped: { timeNs, lines, bytes: (e.skipped?.bytes ?? 0) + cut } };
}

export class WindowFeed {
  /** The newest state of each kind that the window has not been sent. */
  private readonly states = new Map<string, EmuEvent>();
  private readonly output = new Map<string, { events: ConsoleEvent[]; size: number }>();
  private seq = 0;
  /** The publication the window works on, or null: it is ready for the next one. */
  private unconfirmed: number | null = null;
  private scheduled = false;

  constructor(private readonly post: (event: EmuEvent) => void) {}

  /** Send an event: a state or console output with the next publication, everything else (answers, a new board, errors) at once. */
  send(event: EmuEvent): void {
    switch (event.type) {
      case 'boardState':
      case 'boardNets':
      case 'pins':
      case 'warnings':
      case 'sourceRoots':
        this.states.set(event.type, event);
        break;
      case 'chipInfo':
      case 'chipState':
        this.states.set(`${event.type} ${event.chipId}`, event);
        break;
      case 'console':
        this.addOutput(event);
        break;
      default:
        if (event.type === 'boardReplaced') {
          // What waits is about the old board, and what the window still works on, too: it is empty until the state of the new one comes, which
          // therefore does not wait. This happens once for a board the user opens, so it cannot pile up.
          this.states.clear();
          this.output.clear();
          this.unconfirmed = null;
        }
        this.publish(); // an answer comes after the state it belongs to, when the window is ready for it
        this.post(event);
        return;
    }
    // everything the host sends in one go makes one publication
    if (this.scheduled) return;
    this.scheduled = true;
    queueMicrotask(() => {
      this.scheduled = false;
      this.publish();
    });
  }

  /** The window is done with the publication `seq`. */
  confirm(seq: number): void {
    if (seq !== this.unconfirmed) return;
    this.unconfirmed = null;
    this.publish();
  }

  private addOutput(event: ConsoleEvent): void {
    let o = this.output.get(event.chipId);
    if (!o) this.output.set(event.chipId, (o = { events: [], size: 0 }));
    o.events.push(event);
    o.size += event.bytes.length;
    if (o.size <= CONSOLE_BACKLOG) return;
    const rest = dropOldest(merge(o.events), CONSOLE_KEPT);
    o.events = [rest];
    o.size = rest.bytes.length;
  }

  private publish(): void {
    if (this.unconfirmed !== null || (this.states.size === 0 && this.output.size === 0)) return;
    const events = [...this.states.values(), ...[...this.output.values()].map((o) => merge(o.events))];
    this.states.clear();
    this.output.clear();
    this.unconfirmed = ++this.seq;
    this.post({ type: 'publication', seq: this.seq, events });
  }
}
