// What one window gets, and when (faze/F13-ochrana-pred-zahlcenim.md, M32). States, warnings and console output go out in publications, and the next
// publication only after the window has confirmed the last one: a window that does not keep up is redrawn less often, and nothing piles up in front
// of it. Of a state only the newest one waits; console output waits in full up to a limit. Every window has a feed of its own, so a slow
// one does not hold back the others. It also measures how long the window takes to confirm (`overload.ts`, M33). Runs in the utility process, in the Web Worker of the documentation and in tests: no Node, no DOM.
import type { EmuEvent } from '@ch32v003/core';
import { STUCK_MS, Silence } from '../shared/guard';
import { ConfirmTimes, LESS_OUTPUT, LESS_OUTPUT_PERIOD_MS } from './overload';

type ConsoleEvent = Extract<EmuEvent, { type: 'console' }>;

/** Console output of one chip that waits for the window at most (bytes): as much as the console of the window shows (`CONSOLE_LIMIT`). */
export const CONSOLE_BACKLOG = 100_000;
/** What stays when it overflows: not the whole limit, so that it does not happen again with the next piece. */
const CONSOLE_KEPT = 75_000;

const NEWLINE = 10;

/** Console events of a chip in order as one. */
export function merge(events: readonly ConsoleEvent[]): ConsoleEvent {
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
  private readonly times: ConfirmTimes;
  private readonly silence: Silence;
  private visible = true;
  /** "Less console output": it goes out once in `LESS_OUTPUT_PERIOD_MS`, at most `LESS_OUTPUT` of it. */
  private lessOutput = false;
  private lastOutput = -Infinity;
  /** The board runs, as the newest state says; the output of a board that stands does not wait. */
  private running = false;

  constructor(
    private readonly post: (event: EmuEvent) => void,
    /** Monotonic clock (ms, `DriverEnv.now`). */
    private readonly now: () => number,
  ) {
    this.times = new ConfirmTimes(now());
    this.silence = new Silence(now());
  }

  /** Can the user see the window? A hidden one is slowed down by the browser and is not measured. */
  setVisible(visible: boolean): void {
    this.visible = visible;
    this.restart();
  }

  /** Measure anew: the board starts. */
  restart(): void {
    this.times.restart(this.now());
  }

  /** Asked regularly while the board runs: has the window not kept up lately? */
  overloaded(): boolean {
    const late = this.times.overloaded(this.now());
    return this.visible && late;
  }

  /**
   * Asked every `LOOK_MS`, also while the board stands: has the window stopped answering (M34)? A window that has nothing to confirm gets a publication
   * without anything in it. A hidden window is asked, too: it is slow, but it answers.
   */
  stuck(): boolean {
    if (this.unconfirmed !== null) return this.silence.look(this.now()) >= STUCK_MS;
    this.silence.idle(this.now());
    this.publish(true);
    return false;
  }

  /** Leave out console output that nobody could read anyway (R2), or send all of it again. */
  setLessOutput(on: boolean): void {
    this.lessOutput = on;
  }

  /** Send an event: a state or console output with the next publication, everything else (answers, a new board, errors) at once. */
  send(event: EmuEvent): void {
    switch (event.type) {
      case 'boardState':
        this.running = event.running;
        this.states.set(event.type, event);
        break;
      case 'boardSpec':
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
          this.times.confirmed();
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
    this.times.confirmed();
    this.silence.answered();
    this.publish();
  }

  private addOutput(event: ConsoleEvent): void {
    let o = this.output.get(event.chipId);
    if (!o) this.output.set(event.chipId, (o = { events: [], size: 0 }));
    o.events.push(event);
    o.size += event.bytes.length;
    if (o.size > (this.lessOutput ? 2 * LESS_OUTPUT : CONSOLE_BACKLOG)) this.keepNewest(o, this.lessOutput ? LESS_OUTPUT : CONSOLE_KEPT);
  }

  private keepNewest(o: { events: ConsoleEvent[]; size: number }, keep: number): void {
    const rest = dropOldest(merge(o.events), keep);
    o.events = [rest];
    o.size = rest.bytes.length;
  }

  /** The console output that goes out now. */
  private takeOutput(): ConsoleEvent[] {
    if (this.output.size === 0) return [];
    if (this.lessOutput) {
      if (this.running && this.now() - this.lastOutput < LESS_OUTPUT_PERIOD_MS) return [];
      this.lastOutput = this.now();
      const share = Math.floor(LESS_OUTPUT / this.output.size); // the same for every chip: a loud one does not silence the others
      for (const o of this.output.values()) if (o.size > share) this.keepNewest(o, share);
    }
    const events = [...this.output.values()].map((o) => merge(o.events));
    this.output.clear();
    return events;
  }

  private publish(probe = false): void {
    if (this.unconfirmed !== null) return;
    const events = [...this.states.values(), ...this.takeOutput()];
    if (events.length === 0 && !probe) return;
    this.states.clear();
    this.unconfirmed = ++this.seq;
    this.times.published(this.now());
    this.post({ type: 'publication', seq: this.seq, events });
  }
}
