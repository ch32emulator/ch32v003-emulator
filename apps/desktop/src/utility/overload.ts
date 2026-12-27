// When a board is too busy for a window, and what keeps it busy (faze/F13-ochrana-pred-zahlcenim.md, M33). All limits are here; they were checked
// in the real window (docs/BENCHMARKS.md, "M33"). The time comes from the caller: no clock here, no Node, no DOM.
import type { Board, OverloadCause } from '@ch32v003/core';

/** A window that confirms a publication later than this is late (ms). */
export const LATE_MS = 500;
/** The window does not keep up when it was late for more than half of this time (ms). */
export const WATCH_MS = 3000;
/** Nothing is measured for this long after the board has started, the window has come into sight or the computer has woken up (ms). */
export const SETTLE_MS = 1000;
/** The emulator itself stood still when it did not look for this long: the computer slept, or a batch of the board takes that long (ms). */
export const GAP_MS = 1000;

/** "Less console output": a window gets at most this much of it (bytes, all chips together) in every period. Nobody reads faster. */
export const LESS_OUTPUT = 1000;
export const LESS_OUTPUT_PERIOD_MS = 1000;

/** The time before the pause in which the causes are looked for (ms). */
const CAUSE_MS = 1000;
/** From how much a second something stands out. Output below `LESS_OUTPUT` does not: leaving out would change nothing. */
const STANDS_OUT = { console: LESS_OUTPUT, component: 100, warnings: 20 } as const;
const MAX_CAUSES = 2;

/** How long one window takes to confirm its publications. */
export class ConfirmTimes {
  /** Measured from here on. */
  private since: number;
  /** When the publication went out that the window works on, or null. */
  private sent: number | null = null;
  /** The late publications of the last `WATCH_MS`: sent, confirmed. */
  private late: Array<readonly [from: number, to: number]> = [];
  /**
   * The last look and the one before. A confirmation that has come while the emulator was computing is read only after it, so the time a slow BOARD
   * takes would count as the window's (R4). What is certain is that it had not come by the look before the last one.
   */
  private look: number;
  private lookBefore: number;

  constructor(now: number) {
    this.since = now + SETTLE_MS;
    this.look = this.lookBefore = now;
  }

  restart(now: number): void {
    this.since = now + SETTLE_MS;
    this.look = this.lookBefore = now;
    this.late = [];
    if (this.sent !== null) this.sent = now;
  }

  published(now: number): void {
    this.sent = now;
  }

  confirmed(): void {
    if (this.sent !== null && this.lookBefore - this.sent > LATE_MS) this.late.push([this.sent, this.lookBefore]);
    this.sent = null;
  }

  /** To be asked regularly while the board runs. */
  overloaded(now: number): boolean {
    if (now - this.look > GAP_MS) {
      this.restart(now);
      return false;
    }
    this.lookBefore = this.look;
    this.look = now;
    const until = this.lookBefore;
    const from = Math.max(this.since, until - WATCH_MS);
    this.late = this.late.filter(([, to]) => to > from);
    const late = [...this.late];
    if (this.sent !== null && until - this.sent > LATE_MS) late.push([this.sent, until]);
    const time = late.reduce((sum, [a, b]) => sum + Math.max(0, b - Math.max(a, from)), 0);
    // once is not "does not keep up" (a panel that opens, a pause of the garbage collector), unless it takes the whole time
    return time > WATCH_MS / 2 && (late.length > 1 || time >= WATCH_MS);
  }
}

/** What the board did lately, publication by publication, to name what kept it busy. */
export class BusyLog {
  private readonly entries: Array<{ from: number; to: number; boardNs: number; warnings: number; output: ReadonlyMap<string, { lines: number; chars: number }> }> = [];
  private last: { wallMs: number; boardNs: number; warnings: number } | null = null;

  /** The board has come to `boardNs`, with this output since the last call and this many warnings in its list. */
  add(wallMs: number, boardNs: number, warnings: number, output: ReadonlyMap<string, { lines: number; chars: number }>): void {
    const { last } = this;
    if (last !== null && wallMs > last.wallMs) this.entries.push({ from: last.wallMs, to: wallMs, boardNs: last.boardNs, warnings: Math.max(0, warnings - last.warnings), output });
    this.last = { wallMs, boardNs, warnings };
    while (this.entries.length > 0 && this.entries[0]!.to <= wallMs - CAUSE_MS) this.entries.shift();
  }

  /** What stands out in the last second: at most one chip, one component and the warnings, the strongest first. */
  causes(board: Board): OverloadCause[] {
    const first = this.entries[0];
    if (first === undefined) return [];
    const perSecond = (n: number): number => Math.round((n * 1000) / (this.last!.wallMs - first.from));
    const output = new Map<string, { lines: number; chars: number }>();
    for (const e of this.entries) {
      for (const [chipId, o] of e.output) {
        const sum = output.get(chipId) ?? { lines: 0, chars: 0 };
        output.set(chipId, { lines: sum.lines + o.lines, chars: sum.chars + o.chars });
      }
    }
    const strongest = (list: ReadonlyArray<readonly [weight: number, cause: OverloadCause]>, max = 1): ReadonlyArray<readonly [number, OverloadCause]> => [...list].sort((a, b) => b[0] - a[0]).slice(0, max);
    const consoles = [...output].map(([chipId, o]) => [perSecond(o.chars) / STANDS_OUT.console, { kind: 'console', chipId, lines: perSecond(o.lines), chars: perSecond(o.chars) }] as const);
    const components = board.components.map((c) => {
      const drivers = new Set(c.terminals.map((t) => c.driver(t)).filter((d) => d !== null));
      let n = 0;
      for (const d of drivers) d.forEachChange(first.boardNs, board.confirmedTimeNs, () => n++);
      return [perSecond(n) / STANDS_OUT.component, { kind: 'component', id: c.id, component: c.type, changes: perSecond(n) }] as const;
    });
    const count = perSecond(this.entries.reduce((n, e) => n + e.warnings, 0));
    return strongest([...strongest(consoles), ...strongest(components), [count / STANDS_OUT.warnings, { kind: 'warnings', count }] as const].filter(([w]) => w >= 1), MAX_CAUSES).map(([, cause]) => cause);
  }
}
