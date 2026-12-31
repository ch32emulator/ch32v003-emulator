// Serial monitor (faze/F16-arduino.md, M42; A-065): what an adapter from USB to a serial line and a terminal program are on a bench. It reads the text a chip
// sends and sends the text the user types, 8 data bits, no parity, 1 stop bit.
//   { "id": "monitor1", "type": "serial-monitor", "baud": 115200 }
// `rx` listens and belongs to the TX pin of the chip, `tx` drives and belongs to its RX pin; either may stay unwired. The text it receives goes the way of the
// console of a chip, under the name of the monitor (`BehaviourHost.output`). A frame with a wrong stop bit is shown as U+FFFD: with a wrong speed the
// user sees nonsense, as on a bench.
//
// The user acts through `Board.setDeviceValue` (values `send` and `baud`), so the journal and the session file need nothing new.
import { Drive } from '../nets/history';
import type { NetDriver } from '../nets/driver';
import type { StateArchive } from '../snapshot/state';
import { UartFramer } from '../util/uart';
import { ClusterDriver } from './cluster';
import type { Behaviour, BehaviourHost } from './cluster';
import type { ComponentEnv, ComponentSpec, ComponentView } from './component';

export const SERIAL_BAUD = 115_200;
export const SERIAL_BAUD_MIN = 300;
export const SERIAL_BAUD_MAX = 3_000_000;
/** Speeds a terminal program offers. */
export const SERIAL_BAUDS = [300, 1200, 2400, 4800, 9600, 19_200, 38_400, 57_600, 74_880, 115_200, 230_400, 250_000, 460_800, 500_000, 921_600, 1_000_000, 2_000_000] as const;
/** Most bytes of one text of the user. */
export const SERIAL_SEND_MAX = 16_384;

/** Bytes of a text packed for the value `send`: the number of them in the top byte, up to 3 below, the first one lowest. */
export function packSerial(bytes: ArrayLike<number>): number[] {
  const out: number[] = [];
  for (let i = 0; i < bytes.length; i += 3) {
    const n = Math.min(3, bytes.length - i);
    out.push(((n << 24) | ((bytes[i + 2] ?? 0) << 16) | ((bytes[i + 1] ?? 0) << 8) | bytes[i]!) >>> 0);
  }
  return out;
}

const EV_SAMPLE = 1;
const EV_SEND = 2;
const INPUTS = ['send', 'baud'] as const;
const EV_INPUT = 100;
/** U+FFFD in UTF-8. */
const BROKEN = Uint8Array.of(0xef, 0xbf, 0xbd);
/** Bits of a frame that is sent: start, 8 data, stop. */
const FRAME_BITS = 10;

export class SerialMonitor implements Behaviour {
  readonly behaviour = true;
  readonly type = 'serial-monitor';
  readonly terminals = [] as const; // (both are optional: the board adds those that are wired)
  readonly watched = ['rx'] as const;
  private readonly tx: ClusterDriver;
  private baud: number;
  private readonly framer = new UartFramer();
  /** Frames received since the speed was set, and those with a wrong stop bit. */
  private received = 0;
  private errors = 0;
  /** Time of the last edge, and the shortest pulse inside a frame since the speed was set (0: none yet). */
  private edgeNs = -1;
  private pulseNs = 0;
  /** Bytes to be sent; `sent` of them are gone already. */
  private queue: number[] = [];
  private sent = 0;
  /** The bit of the byte under way that comes next, −1: the line is idle; when the byte began and at which speed. */
  private bit = -1;
  private byte = 0;
  private startNs = 0;
  private sendBaud = 0;

  constructor(
    readonly id: string,
    env: ComponentEnv,
    spec: ComponentSpec,
  ) {
    const baud = spec['baud'] ?? SERIAL_BAUD;
    if (typeof baud !== 'number' || !Number.isInteger(baud) || baud < SERIAL_BAUD_MIN || baud > SERIAL_BAUD_MAX) {
      throw new Error(`serial-monitor "${id}": "baud" must be a whole number between ${SERIAL_BAUD_MIN} and ${SERIAL_BAUD_MAX}`);
    }
    this.baud = baud;
    this.tx = new ClusterDriver(`${id}.tx`, env.index);
  }

  driver(terminal: string): NetDriver | null {
    return terminal === 'tx' ? this.tx : null;
  }
  valueIndex(name: string): number {
    return INPUTS.indexOf(name as (typeof INPUTS)[number]);
  }
  /** Is `tx` wired? (Only then its driver belongs to a cluster.) */
  get canSend(): boolean {
    return this.tx.cluster !== null;
  }

  start(host: BehaviourHost): void {
    if (this.canSend) host.schedule(host.timeNs, EV_SEND); // an idle line is high
  }

  onNetChange(host: BehaviourHost, _terminal: string, level: 0 | 1): void {
    const inside = this.framer.bit >= 0;
    if (inside && this.edgeNs >= this.framer.startNs) {
      const pulse = host.timeNs - this.edgeNs;
      if (this.pulseNs === 0 || pulse < this.pulseNs) this.pulseNs = pulse;
    }
    this.edgeNs = host.timeNs;
    if (level === 1 || inside) return;
    this.framer.begin(host.timeNs, this.baud);
    host.schedule(Math.max(host.timeNs + 1, this.framer.nextNs), EV_SAMPLE);
  }

  onEvent(host: BehaviourHost, kind: number, arg: number): void {
    if (kind === EV_SAMPLE) {
      const r = this.framer.take(host.level('rx'));
      if (r === null) host.schedule(this.framer.nextNs, EV_SAMPLE);
      else if (r !== 'glitch') {
        this.received++;
        if (!r.ok) this.errors++;
        host.output(r.ok ? Uint8Array.of(r.byte) : BROKEN);
      }
      return;
    }
    if (kind === EV_SEND) return this.step(host);
    if (INPUTS[kind - EV_INPUT] === 'baud') {
      // (a byte under way in either direction keeps its speed)
      this.baud = Math.min(SERIAL_BAUD_MAX, Math.max(SERIAL_BAUD_MIN, arg));
      this.received = 0;
      this.errors = 0;
      this.pulseNs = 0;
      return;
    }
    if (!this.canSend) return;
    for (let k = 0; k < Math.min(3, arg >>> 24); k++) this.queue.push((arg >>> (8 * k)) & 0xff);
    if (this.bit < 0) {
      this.next(host.timeNs + 1);
      host.schedule(this.startNs, EV_SEND);
    }
  }

  /** Take the next byte of the queue; its start bit begins at `t`. */
  private next(t: number): void {
    this.byte = this.queue[this.sent++]!;
    this.bit = 0;
    this.startNs = t;
    this.sendBaud = this.baud;
    if (this.sent === this.queue.length) {
      this.queue = [];
      this.sent = 0;
    }
  }

  /** The bit `bit` begins (or, with no byte under way, the line is idle). */
  private step(host: BehaviourHost): void {
    if (this.bit === FRAME_BITS) {
      this.bit = -1;
      if (this.sent < this.queue.length) this.next(host.timeNs);
    }
    const level = this.bit < 0 || this.bit === FRAME_BITS - 1 ? 1 : this.bit === 0 ? 0 : (this.byte >> (this.bit - 1)) & 1;
    host.drive('tx', level === 1 ? Drive.HIGH : Drive.LOW);
    if (this.bit < 0) return;
    this.bit++;
    host.schedule(Math.max(host.timeNs + 1, Math.round(this.startNs + (this.bit * 1e9) / this.sendBaud)), EV_SEND);
  }

  /** The receiver answers nothing by itself; the bytes that are sent are events of the component. */
  reactionNs(): number {
    return Infinity;
  }

  /**
   * Is the speed the one of the sender, as far as the line tells? No pulse is much shorter than a bit, and in a text of some length the shortest one is a bit
   * long. (Damaged characters alone do not tell: with a wrong speed many of them have a right stop bit by chance.)
   */
  private get speedFits(): boolean {
    const bits = (this.pulseNs * this.baud) / 1e9;
    if (this.errors >= 3 && this.errors * 5 >= this.received) return false;
    return this.pulseNs === 0 || !((this.received >= 1 && bits < 0.7) || (this.received >= 16 && bits > 1.6));
  }

  /** `waiting`: bytes of the user that are not sent yet; `speedFits`: false when the text is sent at another speed. */
  view(): ComponentView {
    return { id: this.id, type: this.type, props: { baud: this.baud, received: this.received, errors: this.errors, waiting: this.queue.length - this.sent + (this.bit >= 0 ? 1 : 0), canSend: this.canSend, speedFits: this.speedFits } };
  }

  visitState(a: StateArchive): void {
    this.baud = a.num('baud', this.baud);
    const frame = a.list('frame', this.framer.pack());
    if (a.loading) this.framer.unpack(frame);
    this.received = a.num('received', this.received);
    this.errors = a.num('errors', this.errors);
    this.edgeNs = a.num('edgeNs', this.edgeNs);
    this.pulseNs = a.num('pulseNs', this.pulseNs);
    const queue = a.byteList('queue', this.queue.slice(this.sent));
    if (a.loading) {
      this.queue = queue;
      this.sent = 0;
    }
    this.bit = a.num('bit', this.bit);
    this.byte = a.num('byte', this.byte);
    this.startNs = a.num('startNs', this.startNs);
    this.sendBaud = a.num('sendBaud', this.sendBaud);
  }
}
