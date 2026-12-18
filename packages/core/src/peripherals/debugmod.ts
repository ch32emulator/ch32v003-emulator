// Debug module data registers and the emulated debug host (ZADANI.md §8.1 "Debug schránka").
//
// Firmware side (ch32fun.c:1704–1826): printf writes up to 7 characters into DMDATA0 (bytes 1–3) and
// DMDATA1 (bytes 0–3), the status byte of DMDATA0 is `0x80 | (n + 4)`. Bit 7 means "data waiting for
// the host"; the host acknowledges by clearing it. `SetupDebugPrintf` writes 0x80 (ch32fun.c:1821–1826),
// `poll_input` writes 0x84 (ch32fun.c:1725), a printf that waited too long ORs in 0xC0 (ch32fun.c:1744–1764).
//
// Host side (minichlink/minichlink.c:3167–3209, input 571–593): whenever DMDATA0 has bit 7 set, the host
//   1. takes n = (DMDATA0 & 0xF) − 4; for 1 ≤ n ≤ 7 the characters are bytes 1–3 of DMDATA0 followed by
//      the bytes of DMDATA1 (the first three characters are in DMDATA0, the rest in DMDATA1),
//   2. writes DMDATA1 = 0 and then DMDATA0 = pending input (bytes 1–3, status byte = count + 4, bit 7
//      clear) when the console has input waiting, otherwise DMDATA0 = 0.
// So EVERY state with bit 7 is acknowledged: 0x80 (after SetupDebugPrintf), 0x84 (poll_input) and 0xC0/0xCx
// (printf timeout), exactly like minichlink — otherwise `while( !DebugPrintfBufferFree() )` would hang.
//
// The host is part of the chip model and runs on the chip's scheduler: the acknowledgement comes a fixed
// number of cycles after the firmware's write (A-018: much faster than a real programmer that polls with
// millisecond granularity). The data registers survive a chip reset (A-020).
//
// Without a debugger (`debuggerAttached = false`: the chip runs since its power-on without a programmer) the debug module is not
// active: DMDATA0, DMDATA1 and DMSTATUS_SENTINEL all read one random word of the chip and writes are lost (measured, docs/PROGRAMATOR.md,
// A-019). `DidDebuggerAttach()` (ch32fun.h:1104, sentinel = 0) is false. The low byte of that word, so the piece and the seed, decides what
// the firmware does: with bit 7 `while( !DebugPrintfBufferFree() )` never ends; with bits 7:6 = 10 every `printf` waits for its whole
// timeout, with the other values it returns at once (ch32fun.c:1744–1790).
import { Peripheral32 } from '../bus/peripheral';
import { EventKind } from './context';
import type { ChipContext } from './context';
import type { StateArchive } from '../snapshot/state';
import type { PeriphDesc } from '../chips/chip';

/** Default delay of the emulated host, in chip cycles ("tens of cycles", ZADANI.md §8.1, A-018). */
export const DEFAULT_DEBUG_HOST_DELAY_CYCLES = 64;

const STATUS_VALID = 0x80;

export class DebugModule extends Peripheral32 {
  readonly name: string;
  readonly base: number;
  readonly size: number;
  dmdata0 = 0;
  dmdata1 = 0;
  /** What the registers read without a debugger: never 0, drawn at the power-on (A-019). */
  private floating = 1;
  /** DMSTATUS_SENTINEL reads 0 when a debugger is attached (ch32fun.h:1104, A-019). */
  debuggerAttached = true;
  /** Cycles between the firmware's write and the host's acknowledgement (A-018). */
  hostDelayCycles = DEFAULT_DEBUG_HOST_DELAY_CYCLES;
  /** Receives the characters printed by the firmware, with the chip cycle of the acknowledgement. */
  onOutput: ((cycle: number, bytes: Uint8Array) => void) | null = null;

  private ackPending = false;
  private input: number[] = [];

  constructor(
    private readonly ctx: ChipContext,
    def: PeriphDesc,
  ) {
    super();
    this.name = def.name;
    this.base = def.base;
    this.size = def.size;
    ctx.sched.setHandler(EventKind.DEBUG_HOST_ACK, (cycle) => this.hostAck(cycle));
  }

  peek32(off: number): number {
    if (!this.debuggerAttached) return off === 0x4 || off === 0x8 || off === 0xc ? this.floating >>> 0 : 0;
    if (off === 0x4) return this.dmdata0 >>> 0;
    if (off === 0x8) return this.dmdata1 >>> 0;
    return 0; // DMSTATUS_SENTINEL: a debugger is attached
  }
  read32(off: number): number {
    return this.peek32(off);
  }
  /** A write of a byte or a half word is lost (CH32V003, probe_core_b e2: DMDATA1 keeps its word). */
  override write8(off: number, value: number): void {
    if (this.ctx.chip.core.measured === null) super.write8(off, value);
  }
  override write16(off: number, value: number): void {
    if (this.ctx.chip.core.measured === null) super.write16(off, value);
  }
  write32(off: number, value: number): void {
    if (!this.debuggerAttached) return; // the write is lost (A-019)
    if (off === 0x4) {
      this.dmdata0 = value | 0;
      this.armHost();
    } else if (off === 0x8) this.dmdata1 = value | 0;
  }

  /** Console input for the firmware (text typed in the UI), delivered with the next acknowledgement. */
  pushInput(bytes: ArrayLike<number>): void {
    for (let i = 0; i < bytes.length; i++) this.input.push(bytes[i]! & 0xff);
    // the firmware may already be waiting in `poll_input`-style code: nothing to do until it writes bit 7
  }

  get pendingInput(): number {
    return this.input.length;
  }

  /** A write with bit 7 set makes the host come by (once). */
  private armHost(): void {
    if (!this.debuggerAttached) return;
    if ((this.dmdata0 & STATUS_VALID) === 0 || this.ackPending) return;
    this.ackPending = true;
    // variation mode: the delay is drawn from the key of the write that made the host come (A-018, A-028)
    const vary = this.ctx.vary;
    const at = vary.debugHostActive ? this.ctx.cycleAfterNs(vary.debugHostDelayNs(this.ctx.keyTimeNs(), 0)) : this.ctx.cpu.cycles + this.hostDelayCycles;
    this.ctx.sched.schedule(at, EventKind.DEBUG_HOST_ACK);
  }

  /** The host's poll (minichlink.c `DefaultPollTerminal`). */
  private hostAck(cycle: number): void {
    this.ackPending = false;
    if (!this.debuggerAttached) return;
    const rr = this.dmdata0 >>> 0;
    if ((rr & STATUS_VALID) === 0) return;
    const n = (rr & 0xf) - 4;
    if (n >= 1 && n <= 7) {
      const out = new Uint8Array(n);
      const first = n > 3 ? 3 : n;
      for (let i = 0; i < first; i++) out[i] = (rr >>> (8 + 8 * i)) & 0xff;
      const r2 = this.dmdata1 >>> 0;
      for (let i = 3; i < n; i++) out[i] = (r2 >>> (8 * (i - 3))) & 0xff;
      this.onOutput?.(cycle, out);
    }
    if (this.input.length > 0) {
      // minichlink.c:571–593: up to three bytes into bytes 1–3, count + 4 in the status byte, bit 7 clear
      let w = 0;
      let i = 0;
      while (i < 3 && this.input.length > 0) w |= this.input.shift()! << (8 + 8 * i++);
      this.dmdata1 = 0;
      this.dmdata0 = (w | (i + 4)) | 0;
    } else {
      this.dmdata0 = 0;
    }
  }

  /** A chip reset does not clear DMDATA0/1 (A-020). */
  reset(): void {
    // a pending acknowledgement belonged to the scheduler queue, which the chip reset dropped
    this.ackPending = false;
    // data waiting in the registers is acknowledged again right away
    this.armHost();
  }
  /** Power-on clears them (and the console input queue); `floating`: the random word the chip shows without a debugger. */
  powerOn(floating: number): void {
    this.floating = floating | 0 || 1;
    this.dmdata0 = 0;
    this.dmdata1 = 0;
    this.ackPending = false;
    this.input = [];
  }
  visitState(a: StateArchive): void {
    this.dmdata0 = a.num('dmdata0', this.dmdata0);
    this.dmdata1 = a.num('dmdata1', this.dmdata1);
    this.floating = a.num('floating', this.floating);
    this.ackPending = a.bool('ackPending', this.ackPending);
    this.input = a.byteList('input', this.input);
  }
}
