// Decoder of an asynchronous serial line (ZADANI.md §12, faze/F16-arduino.md M42), the only one: the serial monitor on a board (`components/serial.ts`), the
// logic analyzer of the window and the rule `uart:` of `emu run` use it. It reads a line by TIME, independently of the emulated USART: a falling edge begins
// a frame, the middle of every bit decides.

export interface UartFormat {
  /** Data bits (8). */
  readonly bits?: number;
  readonly parity?: 'none' | 'even' | 'odd';
}

export interface UartFrame {
  readonly startNs: number;
  readonly endNs: number;
  readonly byte: number;
  /** The stop bit was 1 (and the parity right, when there is one). */
  readonly ok: boolean;
}

/** Time of the middle of bit `k` of a frame that began at `startNs` (0 the start bit, 1 the lowest data bit). */
export const bitMiddleNs = (startNs: number, baud: number, k: number): number => Math.round(startNs + ((k + 0.5) * 1e9) / baud);

/** One frame while it comes in: `take` gets the level in the middle of every bit in turn. */
export class UartFramer {
  startNs = 0;
  baud = 0;
  /** The bit whose level is needed next; −1: no frame under way. */
  bit = -1;
  value = 0;
  private readonly bits: number;
  private readonly parity: 'none' | 'even' | 'odd';
  private ones = 0;

  constructor(format: UartFormat = {}) {
    this.bits = format.bits ?? 8;
    this.parity = format.parity ?? 'none';
  }

  /** A falling edge at `t`: a frame begins, the speed is the one of now. */
  begin(t: number, baud: number): void {
    this.startNs = t;
    this.baud = baud;
    this.bit = 0;
    this.value = 0;
    this.ones = 0;
  }

  /** When the level is needed next. */
  get nextNs(): number {
    return bitMiddleNs(this.startNs, this.baud, this.bit);
  }

  /** The level at `nextNs`; the frame when it was the last bit, `glitch` when the start bit was only a short pulse, else null. */
  take(level: 0 | 1): UartFrame | 'glitch' | null {
    const k = this.bit++;
    if (k === 0) {
      if (level === 0) return null;
      this.bit = -1;
      return 'glitch';
    }
    if (k <= this.bits) {
      this.value |= level << (k - 1);
      this.ones += level;
      return null;
    }
    if (this.parity !== 'none' && k === this.bits + 1) {
      this.ones += level;
      return null;
    }
    this.bit = -1;
    const right = this.parity === 'none' || (this.ones & 1) === (this.parity === 'even' ? 0 : 1);
    return { startNs: this.startNs, endNs: this.startNs + ((k + 1) * 1e9) / this.baud, byte: this.value, ok: level === 1 && right };
  }

  /** The state as numbers (a snapshot of the board). */
  pack(): number[] {
    return [this.startNs, this.baud, this.bit, this.value, this.ones];
  }
  unpack(s: readonly number[]): void {
    [this.startNs = 0, this.baud = 0, this.bit = -1, this.value = 0, this.ones = 0] = s;
  }
}

/** The frames of a recorded line: its level at the beginning and every change `[time, level]` in order. A frame that is not complete at the end reads the last level. */
export function decodeUart(line: { readonly initial: 0 | 1; readonly edges: ReadonlyArray<readonly [timeNs: number, level: 0 | 1]> }, baud: number, format: UartFormat = {}): UartFrame[] {
  const out: UartFrame[] = [];
  const framer = new UartFramer(format);
  const { edges } = line;
  let level = line.initial;
  for (let i = 0; i < edges.length; ) {
    const [t, now] = edges[i++]!;
    const fell = now === 0 && level === 1;
    level = now;
    if (!fell) continue;
    framer.begin(t, baud);
    for (;;) {
      const at = framer.nextNs;
      // (a change at the very time of the sample is seen)
      while (i < edges.length && edges[i]![0] <= at) level = edges[i++]![1];
      const r = framer.take(level);
      if (r === null) continue;
      if (r !== 'glitch') out.push(r);
      break;
    }
  }
  return out;
}
