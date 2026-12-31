// USART1 and, as a second instance of the same class (`params.instance` = 1, own event kinds), USART2 of the CH32V005 / 006 / 007 (RM CH32V00x chapter 14, M22)
// (TRM chapter 12; ZADANI.md §6.4, §8.2). Registers (APB2, 0x40013800): STATR +0 (reset 0xC0), DATAR +4, BRR +8, CTLR1 +0xC, CTLR2 +0x10, CTLR3 +0x14, GPR +0x18.
//
// The behaviour is the one measured on two CH32V003 (firmware/probe_usart_a, probe_usart_b, calibration/2026-12-16/probe-usart-*.log; A-017, A-039, Q-031).
// Names in brackets are lines of the probes: PA = probe_usart_a, PB = probe_usart_b. docs/USART.md describes the model as a whole.
//
// Pins (AFIO_PCFR1 USART1_RM1 bit 21, USART1_RM bit 2; TRM 7.3.2.1): TX, RX, CTS and CK per mapping in the chip description. TX and CK are alternate functions
// (`Gpio.setAfLevel`); a pin the USART does not drive floats, or has the level of another peripheral. The receiver reads its NET, whatever the mode of the pin is.
//
// TIME. One generator makes the ticks of the transmitter and of the receiver: 16 ticks are one bit of BRR cycles. The fraction adds its cycles behind ticks in the
// order `EXTRA` (PA parts). It runs while UE and TE or RE are set, keeps its place when they are cleared and goes on from there (PA te-off-on, ue-off-on).
// A tick has a number N; `tickTime(N)` is its cycle. An edge on a pin is seen by a tick that comes 4 cycles later (`SYNC`).
//
// TRANSMITTER. It moves at the boundaries of its bits: the first one after TE starts an idle frame, then a boundary takes what waits: a break (SBK) before
// the data register. Events USART_TX_BIT (a boundary; a change of the pin) and USART_TX_END (end of SBK, edges of CK).
//
// RECEIVER (decoded from the HISTORY of its net, ZADANI.md §6.4): it waits for three high ticks and a low one, checks the start bit, decides every bit from its
// samples 6, 7 and 8 and delivers the byte at the end of the stop bit. Events USART_RX_PLAN (look at the next change of the net), USART_RX_DONE (stages of a frame),
// USART_RX_FLAG (flags that come a little later, the idle line, the break). An event that samples a net waits for its other drivers (`setSyncCheck`).
// SYNCHRONOUS RECEPTION (CLKEN and RE, CH32V003: `params.syncRx` of the description; measured between two boards: docs/USART.md, probe_link `sync.*`, Q-038
// point 13): the receiver takes RX at the capturing edge of each pulse of the CK of its own transmitter (CPHA = 0: the first edge, CPHA = 1: the second; both
// lie in the middle of the data bit) and nothing else: no start bit, no stop bit (no FE), no IDLE, no break. The word is complete with its last bit, which has a
// pulse only with LBCL: without it no byte arrives. Event USART_RX_DONE (stage SYNC, one per bit).
//
// Not emulated (warning `W-USART`): smart card, IrDA.
// RTS (CTLR3.RTSE, measured between two boards: docs/USART.md, probe_link `rts`): the pin rises when the data bits of a frame are complete (one bit before
// RXNE) and falls when RXNE is cleared; after RE and UE it stays high until the receiver looks for a start bit (the first bit boundary).
import { BusStatus } from '../bus/bus';
import type { Bus } from '../bus/bus';
import { Peripheral32 } from '../bus/peripheral';
import type { Net } from '../nets/netset';
import type { SensitiveInput, SensitiveSource } from '../nets/sensitive';
import { EventKind } from './context';
import type { ChipContext } from './context';
import { AF_HIGH_Z, AfSource } from './gpio';
import type { Afio } from './afio';
import type { PeriphDesc, Pin } from '../chips/chip';
import type { Pfic } from './pfic';
import { dmaSourceUsart } from './dma';
import type { Dma } from './dma';
import type { StateArchive } from '../snapshot/state';

// STATR (TRM 12.10.1)
const PE = 1 << 0;
const FE = 1 << 1;
const NE = 1 << 2;
const ORE = 1 << 3;
const IDLE = 1 << 4;
const RXNE = 1 << 5;
const TC = 1 << 6;
const TXE = 1 << 7;
const LBD = 1 << 8;
const CTS = 1 << 9;
const ERR_FLAGS = PE | FE | NE | ORE | IDLE;
const STATR_RESET = TC | TXE;

// CTLR1 (TRM 12.10.4)
const SBK = 1 << 0;
const RWU = 1 << 1;
const RE = 1 << 2;
const TE = 1 << 3;
const IDLEIE = 1 << 4;
const RXNEIE = 1 << 5;
const TCIE = 1 << 6;
const TXEIE = 1 << 7;
const PEIE = 1 << 8;
const PS = 1 << 9;
const PCE = 1 << 10;
const WAKE = 1 << 11;
const M9 = 1 << 12;
const UE = 1 << 13;
// CTLR2 (12.10.5)
const LBDL = 1 << 5;
const LBDIE = 1 << 6;
const LBCL = 1 << 8;
const CPHA = 1 << 9;
const CPOL = 1 << 10;
const CLKEN = 1 << 11;
const LINEN = 1 << 14;
const CTLR2_MASK = 0x7f6f; // PA regs.ones: bits 4 and 7 are not there
// CTLR3 (12.10.6)
const EIE = 1;
const IREN = 1 << 1;
const HDSEL = 1 << 3;
const SCEN = 1 << 5;
const DMAR = 1 << 6;
const DMAT = 1 << 7;
const RTSE = 1 << 8;
const CTSE = 1 << 9;
const CTSIE = 1 << 10;

/** The highest HCLK the lookahead is computed for (a lower bound of a duration in ns uses the fastest clock, 48 MHz + HSI tolerance). */
const MAX_HCLK_HZ = 50_000_000;
/** The order in which the 16 ticks of a bit get the extra cycles of DIV_Fraction (PA parts.0 … parts.15): fraction f lengthens the first f of them. */
const EXTRA = [16, 8, 12, 4, 14, 6, 10, 2, 15, 7, 11, 3, 13, 5, 9, 1] as const;
/** A tick sees the pin as it was this many cycles before (PB align.rxne, PA cts.go, cts.flag). */
const SYNC = 4;
/** Cycles of three bits of the slowest rate (BRR has 16 bits): how far back the samples lie that are still to be taken (`historyNeeds`). */
const REACH = 3 * 0x10000;
/** A bit from its samples 6, 7, 8 (index s6 s7 s8): s8 ^ (s7 & ~s6). Two against one is NOT decided by the majority (PB glitch.low, glitch.high). */
const BIT_OF = 0b1010_0110;
/** No tick (ticks before the first one of the generator are negative). */
const NONE = -(2 ** 52);

const enum Tx {
  /** TE or UE was never set, or TE is off. */
  OFF = 0,
  /** TE was set: the next boundary starts the idle frame. */
  START = 1,
  IDLE = 2,
  /** Nothing on the way; a boundary takes what waits. */
  READY = 3,
  DATA = 4,
  STOP = 5,
  /** M was cleared behind the eighth data bit: the frame never ends (PA mid.m-lost). */
  LOST = 6,
}

const enum Rx {
  OFF = 0,
  /** Looking for a start bit; the idle line is counted. */
  WAIT = 1,
  /** The line went low: the start bit is checked at tick 9. */
  START = 2,
  FRAME = 3,
  /** Synchronous mode: the bits are taken at the edges of the own CK (`syncBit`). */
  SYNC = 4,
}

/** Targets of USART_TX_BIT. */
const enum TxEv {
  BOUNDARY = 0,
  /** TE was written: the pin follows. */
  PIN = 1,
  /** UE was cleared while nothing was sent: the pin is released. */
  RELEASE = 2,
  /** UE was set again: the pin is driven from the next boundary on. */
  DRIVE = 3,
}
/** Targets of USART_TX_END. */
const enum EndEv {
  SBK = 0,
  CK = 1,
  CK_ON = 2,
}
/** Targets of USART_RX_DONE: the stages of a frame. */
const enum RxEv {
  START = 0,
  /** End of the word: parity, address. */
  WORD = 1,
  DONE = 2,
  /** Synchronous mode: a bit at the capturing edge of CK (payload: its index in the word). */
  SYNC = 3,
}
/** Targets of USART_RX_FLAG. */
const enum FlagEv {
  SET = 0,
  IDLE = 1,
  BREAK = 2,
  /** The receiver looks for a start bit from now on: RTS may fall. */
  RTS = 3,
}

/** The event kinds of one instance of the USART (USART1, USART2): `params.instance` of the description. */
const KINDS = [
  { txBit: EventKind.USART_TX_BIT, txEnd: EventKind.USART_TX_END, rxPlan: EventKind.USART_RX_PLAN, rxDone: EventKind.USART_RX_DONE, rxFlag: EventKind.USART_RX_FLAG },
  { txBit: EventKind.USART2_TX_BIT, txEnd: EventKind.USART2_TX_END, rxPlan: EventKind.USART2_RX_PLAN, rxDone: EventKind.USART2_RX_DONE, rxFlag: EventKind.USART2_RX_FLAG },
] as const;

export class Usart extends Peripheral32 implements SensitiveSource {
  readonly name: string;
  readonly base: number;
  readonly size: number;

  private statr = STATR_RESET;
  private rdr = 0;
  private tdr = 0;
  private brr = 0;
  private ctlr1 = 0;
  private ctlr2 = 0;
  private ctlr3 = 0;
  private gpr = 0;
  /** STATR was read: the next read of DATAR clears the error flags, the next write of DATAR clears TC (PB clear, PA tc). Two latches. */
  private srErr = false;
  private srTc = false;
  /** The clock of the peripheral runs; what a read without it returns (PA clock-off). */
  private clk = false;
  private lastRead = 0;

  // ---- the generator: `genBase` is the cycle of tick `genN` (the beginning of a bit); while it stands it is `genPos` cycles behind it
  private genOn = false;
  private genBase = 0;
  private genN = 0;
  private genPos = 0;
  /** The first boundary behind the last setting of UE: the receiver is not there before it. */
  private syncN = 16;
  /** Cycles of a bit and of its first i ticks (derived from BRR). */
  private bit = 16;
  private readonly pre = new Float64Array(17);

  // ---- transmitter
  private tx: number = Tx.OFF;
  /** Tick of the last boundary (the beginning of the bit on the way). */
  private txN = 0;
  /** Index of the bit on the way (0 = start bit). */
  private txBit = 0;
  /** Bits of the word, the parity bit in its place. */
  private txShift = 0;
  /** A break is being sent: how many bits are low (0: data). */
  private txBreak = 0;
  /** SBK cannot be set during the stop bit of a break. */
  private sbkHold = false;
  /** Cycle of the boundary that is planned (Infinity: none). */
  private txAt = Infinity;
  private tdrAt = -Infinity;
  private sbkAt = -Infinity;
  /** UE was cleared in a frame: it is finished first (TRM 12.10.4 UE). */
  private txHalt = false;
  /** The output stage is on (since a boundary with TE). */
  private oe = false;
  private txLevel = 1;
  private ckOn = false;
  private ckPulse = 0;

  // ---- receiver
  private rx: number = Rx.OFF;
  private netId = -1;
  /** The changes of the net before this time are done with; `level` is what the last tick saw. */
  private scanNs = 0;
  private level = 1;
  /** First tick of the present run of high ticks (NONE: the line is low). */
  private highFrom = NONE;
  /** The receiver looks for a start bit since this tick. */
  private armN = 0;
  /** Tick of the start bit of the frame; the bits of the idle line are counted on from it. */
  private zeroN = 0;
  /** The frame under way: the bits decided so far, noise. */
  private rxNext = 0;
  private rxVal = 0;
  private rxNoise = false;
  /** The switched-off receiver still delivers the byte that is complete within the next cycles. */
  private rxLast = false;
  /** Ticks since `zeroN` while the receiver is off. */
  private held = 0;
  /** A byte was received since the reset (RWU can be set, PB rwu.before); IDLE is allowed (once per byte). */
  private seen = false;
  /** RTS: the data bits of a frame are complete, RXNE comes at the end of its stop bit. */
  private rtsWord = false;
  /** RTS: the receiver was switched on and does not look for a start bit yet. */
  private rtsWait = false;
  private armed = false;
  /** Idle line: index of the first bit that counts, ticks at which the line was low meanwhile. */
  private idleBit = 0;
  private lowFrom = NONE;
  private lowTo = NONE;
  /** A break was recognized, LBD waits for the line to go up; in LIN mode bytes are received only behind a break. */
  private brk = false;
  private linOk = false;
  private rxLin = false;

  // ---- CTS
  private ctsNetId = -1;
  private ctsScanNs = 0;
  private ctsLevel = 0;

  private irqHigh = false;
  private txReq = false;
  private rxReq = false;
  private remap = 0;
  /** Event kinds of this instance. */
  private readonly k: (typeof KINDS)[number];
  /** Bit of this instance in the pulse requests of the DMA. */
  private readonly dmaSource: number;
  /** The receiver takes its bits at the edges of CK with CLKEN (measured on the CH32V003, `params.syncRx`); without it (CH32V00x, not measured) it receives as asynchronously. */
  private readonly syncRx: boolean;
  /** The DMA controller and the channels of the requests (TRM table 8-2: channel 4 = USART1_TX, channel 5 = USART1_RX); set by the machine. */
  dma: Dma | null = null;

  constructor(
    private readonly ctx: ChipContext,
    private readonly pfic: Pfic,
    private readonly afio: Afio,
    private readonly def: PeriphDesc,
  ) {
    super();
    this.name = def.name;
    this.base = def.base;
    this.size = def.size;
    const instance = def.params['instance'] ?? 0;
    this.k = KINDS[instance]!;
    this.dmaSource = dmaSourceUsart(instance);
    this.syncRx = (def.params['syncRx'] ?? 0) !== 0;
    const s = ctx.sched;
    s.setHandler(this.k.txBit, (cycle, what) => this.onTx(cycle, what));
    s.setHandler(this.k.txEnd, (cycle, what, payload) => this.onTxEnd(cycle, what, payload));
    s.setHandler(this.k.rxPlan, (cycle) => this.onPlan(cycle));
    s.setHandler(this.k.rxDone, (cycle, stage, bit) => this.onStage(cycle, stage, bit));
    s.setHandler(this.k.rxFlag, (cycle, what, mask) => this.onRxFlag(cycle, what, mask));
    // an event that samples a net waits until the other drivers of the net have come so far (§6.4 pravidlo 1)
    s.setSyncCheck(this.k.txBit, (cycle, what) => what === TxEv.BOUNDARY && this.tx === Tx.READY && (this.ctlr3 & CTSE) !== 0 && this.missing(this.ctsNet(), cycle));
    s.setSyncCheck(this.k.rxDone, (cycle) => this.missing(this.rxNet(), cycle));
    s.setSyncCheck(this.k.rxFlag, (cycle, what) => what !== FlagEv.SET && this.missing(this.rxNet(), cycle));
    afio.listeners.push(() => this.applyRemap());
    this.setRate(0);
  }

  // ------------------------------------------------------------------ pins

  private pinOf(signal: string, remap = this.remap): Pin | undefined {
    return this.def.pins[signal]?.[remap];
  }
  private netOf(signal: string): Net | null {
    const pin = this.pinOf(signal);
    return pin === undefined ? null : this.ctx.ports[pin[0]].inputNet(pin[1]);
  }
  /** The pins of the line this USART sends on (and the one it would receive on) by the mapping in force; null while it does not send. */
  get line(): { readonly tx: Pin; readonly rx: Pin | null } | null {
    const tx = this.pinOf('TX');
    if (tx === undefined || !this.clk || (this.ctlr1 & (UE | TE)) !== (UE | TE) || (this.ctlr2 & CLKEN) !== 0 || this.ctx.ports[tx[0]].pinMode(tx[1]) !== 'af') return null;
    return { tx, rx: (this.ctlr3 & HDSEL) !== 0 ? null : (this.pinOf('RX') ?? null) };
  }
  /** In half duplex the receiver listens on TX; LIN mode takes RX again (PB lin.half-duplex). */
  private rxSignal(): 'TX' | 'RX' {
    return (this.ctlr3 & HDSEL) !== 0 && (this.ctlr2 & LINEN) === 0 ? 'TX' : 'RX';
  }
  private rxNet(): Net | null {
    return this.netOf(this.rxSignal());
  }
  private ctsNet(): Net | null {
    return this.netOf('CTS');
  }
  private sending(): boolean {
    return this.tx === Tx.DATA || this.tx === Tx.STOP || this.tx === Tx.LOST;
  }

  /** A pin nobody drives floats without a warning; the idle level of another peripheral on the same pin stays. */
  private claim(signal: 'TX' | 'CK' | 'RTS'): void {
    const pin = this.pinOf(signal);
    if (pin === undefined) return;
    const port = this.ctx.ports[pin[0]];
    if (port.afIdleOf(pin[1], AfSource.USART) === -1) port.setAfIdle(pin[1], AF_HIGH_Z, undefined, AfSource.USART);
  }

  /** What TX and CK put on their pins now (PA levels, te-off, ue-off, half-duplex, ck.*). */
  private output(cycle: number): void {
    const on = this.clk && (this.ctlr1 & TE) !== 0 && this.oe && ((this.ctlr3 & HDSEL) === 0 || this.sending());
    this.put('TX', on ? this.txLevel : -1, cycle);
    if ((this.ctlr2 & CLKEN) === 0 && !this.ckOn) return;
    const ck = this.clk && this.ckOn && (this.ctlr2 & CLKEN) !== 0;
    const idle = (this.ctlr2 & CPOL) !== 0 ? 1 : 0;
    this.put('CK', !ck ? -1 : (this.ctlr1 & TE) === 0 ? 0 : idle ^ this.ckPulse, cycle);
  }
  /** RTS: high while the receiver cannot take a byte (RTSE, UE, RE; measured). */
  private rtsOut(cycle: number): void {
    if (this.pinOf('RTS') === undefined) return;
    const on = this.clk && (this.ctlr3 & RTSE) !== 0 && (this.ctlr1 & (UE | RE)) === (UE | RE);
    const busy = this.rx === Rx.OFF || this.rtsWord || this.rtsWait || (this.statr & RXNE) !== 0;
    this.put('RTS', on ? (busy ? 1 : 0) : -1, cycle);
  }
  private put(signal: 'TX' | 'CK' | 'RTS', level: number, cycle: number): void {
    const pin = this.pinOf(signal);
    if (pin === undefined) return;
    const port = this.ctx.ports[pin[0]];
    if (port.afLevelOf(pin[1], AfSource.USART) !== level) port.setAfLevel(pin[1], level as -1 | 0 | 1, this.ctx.time.timeOf(cycle), AfSource.USART);
  }

  private applyRemap(): void {
    const remap = this.afio.mapping(this.def);
    if (remap === this.remap) return;
    const cycle = this.accessCycle();
    this.put('TX', -1, cycle);
    this.put('CK', -1, cycle);
    this.put('RTS', -1, cycle);
    this.remap = remap;
    this.claim('TX');
    if ((this.ctlr3 & RTSE) !== 0) this.claim('RTS');
    if ((this.ctlr2 & CLKEN) !== 0) this.claim('CK');
    this.output(cycle);
    this.listen(cycle);
    this.watchCts();
  }

  // ------------------------------------------------------------- generator

  /** The ticks of a bit for a value of BRR; below 16 the generator runs as with 16 (PA brr-small). */
  private setRate(brr: number): void {
    const whole = brr >>> 4;
    const fraction = whole === 0 ? 0 : brr & 15;
    this.bit = whole === 0 ? 16 : brr;
    const len = whole === 0 ? 1 : whole;
    const pre = this.pre;
    for (let i = 1; i <= 16; i++) pre[i] = len;
    for (let i = 0; i < fraction; i++) pre[EXTRA[i]!]! += 1;
    pre[0] = 0;
    for (let i = 1; i <= 16; i++) pre[i]! += pre[i - 1]!;
  }
  private tickTime(n: number): number {
    const d = n - this.genN;
    const bits = Math.floor(d / 16);
    return this.genBase + bits * this.bit + this.pre[d - 16 * bits]!;
  }
  /** The last tick at or before `cycle`. */
  private lastTick(cycle: number): number {
    const bits = Math.floor((cycle - this.genBase) / this.bit);
    const rest = cycle - this.genBase - bits * this.bit;
    let i = 15;
    while (this.pre[i]! > rest) i--;
    return this.genN + 16 * bits + i;
  }
  private firstTick(cycle: number): number {
    const n = this.lastTick(cycle);
    return this.tickTime(n) === cycle ? n : n + 1;
  }
  private genStart(cycle: number): void {
    this.genBase = cycle + 2 - this.genPos;
    this.genOn = true;
  }
  private genStop(at: number): void {
    const bits = Math.floor((at - this.genBase) / this.bit);
    this.genN += 16 * bits;
    this.genBase += bits * this.bit;
    this.genPos = at - this.genBase;
    this.genOn = false;
  }
  /** BRR written: the tick under way starts anew with the new length 3 cycles later (PA mid.brr-up, mid.brr-down, parts). */
  private changeRate(brr: number, cycle: number): void {
    if (this.rx === Rx.FRAME) this.collect(this.lastTick(cycle + 3));
    const at = this.genOn ? cycle + 3 : this.genBase + this.genPos;
    const bits = Math.floor((at - this.genBase) / this.bit);
    const rest = at - this.genBase - bits * this.bit;
    // a tick is over before the extra cycle that may follow it
    const len = this.bit >>> 4;
    let done = 0;
    while (done < 16 && this.pre[done]! + len <= rest) done++;
    this.genN += 16 * bits;
    this.setRate(brr);
    this.genBase = at - this.pre[done]!;
    this.genPos = this.pre[done]!;
  }

  // ------------------------------------------------------------ transmitter

  private wordBits(): number {
    return (this.ctlr1 & M9) !== 0 ? 9 : 8;
  }
  /** Duration of the stop bits in half bit times (STOP: 00 → 1, 01 → 0.5, 10 → 2, 11 → 1.5 bits). */
  private stopHalves(): number {
    return [2, 1, 4, 3][(this.ctlr2 >>> 12) & 3]!;
  }
  private waiting(): boolean {
    return (this.ctlr1 & SBK) !== 0 || (this.statr & TXE) === 0;
  }
  private ctsAsserted(cycle: number): boolean {
    if ((this.ctlr3 & CTSE) === 0) return true;
    const net = this.ctsNet();
    return net === null || this.seenAt(net, cycle) === 0;
  }

  /** Plan the next boundary of the transmitter; `after`: not before this cycle. */
  private planTx(after: number): void {
    const s = this.ctx.sched;
    s.cancel(this.k.txBit, TxEv.BOUNDARY);
    this.txAt = Infinity;
    if (!this.genOn) return;
    let n: number;
    switch (this.tx) {
      case Tx.START:
        n = this.boundary(after);
        break;
      case Tx.READY:
        if (!this.waiting()) return;
        n = this.boundary(after);
        break;
      case Tx.IDLE:
        n = this.txN + 16 * (this.wordBits() + 2); // 10 bits, 11 with M (PA start.m9)
        break;
      case Tx.DATA:
        n = this.txN + 16;
        break;
      case Tx.STOP:
        // STOP counts as it is now; the halves that are over stay (PA mid.stop, mid.until.2)
        n = this.txN + 8 * this.stopHalves();
        while (this.tickTime(n) < after) n += 8;
        break;
      default:
        return;
    }
    this.txAt = this.tickTime(n);
    s.schedule(this.txAt, this.k.txBit, TxEv.BOUNDARY, n);
  }
  /** The first boundary of the transmitter at or behind `cycle`. */
  private boundary(cycle: number): number {
    const n = this.firstTick(cycle);
    return n + ((((this.txN - n) % 16) + 16) % 16);
  }

  private onTx(cycle: number, what: number): void {
    if (what === TxEv.BOUNDARY) {
      this.txBoundary(cycle);
      return;
    }
    if (what === TxEv.RELEASE) { this.oe = false; this.ckOn = false; }
    if (what === TxEv.DRIVE) this.oe = true;
    this.output(cycle);
  }

  private txBoundary(cycle: number): void {
    const n = this.lastTick(cycle);
    switch (this.tx) {
      case Tx.START:
        this.txN = n;
        this.tx = Tx.IDLE;
        this.oe = true;
        this.txLevel = 1;
        this.output(cycle);
        break;
      case Tx.IDLE:
      case Tx.READY:
        this.txN = n;
        this.takeNext(cycle);
        break;
      case Tx.DATA:
        this.txN = n;
        this.txBit++;
        this.dataBit(cycle);
        break;
      case Tx.STOP:
        this.txN = n;
        this.sbkHold = false;
        this.frameEnd(cycle);
        break;
      default:
        break;
    }
    this.planTx(cycle + 1);
  }

  /** A boundary with nothing on the way: a break goes before the data register (PA sbk.then-byte, sbk.before-byte). A byte has to be there 2 cycles before (PA phase), SBK 3 (PA sbk). */
  private takeNext(cycle: number): boolean {
    this.tx = Tx.READY;
    const sbk = (this.ctlr1 & SBK) !== 0 && this.sbkAt <= cycle - 3;
    const data = (this.statr & TXE) === 0 && this.tdrAt <= cycle - 2;
    if ((!sbk && !data) || !this.ctsAsserted(cycle)) return false;
    this.tx = Tx.DATA;
    this.txBit = 0;
    if (sbk) this.txBreak = (this.ctlr2 & LINEN) !== 0 ? 13 : this.wordBits() + 2; // PA sbk, sbk.m9, sbk.lin
    else {
      this.txBreak = 0;
      const word = this.wordBits();
      let v = this.tdr & ((1 << word) - 1);
      if ((this.ctlr1 & PCE) !== 0) {
        // the parity bit takes the place of the last bit of the word; PS = 0: the number of ones becomes even (PA format)
        v &= (1 << (word - 1)) - 1;
        let ones = (this.ctlr1 & PS) !== 0 ? 1 : 0;
        for (let i = 0; i < word - 1; i++) ones += (v >>> i) & 1;
        v |= (ones & 1) << (word - 1);
      }
      this.txShift = v;
      this.statr |= TXE;
      this.update(cycle);
    }
    this.txLevel = 0;
    this.output(cycle);
    if (this.clocked(1)) this.pulseAhead();
    return true;
  }

  private dataBit(cycle: number): void {
    const done = this.txBit - 1; // bits of the word that are over
    const word = this.wordBits();
    if (this.txBreak > 0) {
      if (this.txBit === this.txBreak) this.stopBit(cycle);
      return;
    }
    if (done === word) {
      this.stopBit(cycle);
      return;
    }
    if (done > word) {
      this.tx = Tx.LOST;
      this.txLevel = 1;
    } else {
      this.txLevel = (this.txShift >>> done) & 1;
      if (this.clocked(this.txBit)) {
        this.pulse();
        // the synchronous receiver takes the bit at the capturing edge of this pulse: the middle of the bit for both CPHA (probe_link sync.*)
        if (this.rx === Rx.SYNC) this.ctx.sched.schedule(this.tickTime(this.txN + 8) - 1, this.k.rxDone, RxEv.SYNC, done);
      }
      if (this.clocked(this.txBit + 1)) this.pulseAhead();
    }
    this.output(cycle);
  }

  private stopBit(cycle: number): void {
    this.tx = Tx.STOP;
    this.txLevel = 1;
    if (this.txBreak > 0) {
      this.sbkHold = true;
      this.ctx.sched.schedule(cycle + 1, this.k.txEnd, EndEv.SBK); // PA sbk.c1
    }
    this.output(cycle);
  }

  private frameEnd(cycle: number): void {
    const more = this.takeNext(cycle);
    if (!more && (this.statr & TXE) !== 0) {
      this.statr |= TC;
      this.update(cycle);
    }
    if (this.txHalt) {
      // UE is off: what comes next is loaded and stands (PA ue-off-waiting), the pin is released
      this.txHalt = false;
      this.oe = false;
      this.ckOn = false;
      this.genStop(cycle + 1);
    }
    this.output(cycle);
  }

  // ---- the clock output: one pulse per data bit, a cycle ahead of the data (PA ck.*)

  private clocked(bit: number): boolean {
    if ((this.ctlr2 & CLKEN) === 0 || this.txBreak > 0) return false;
    const word = this.wordBits();
    return bit < word || (bit === word && (this.ctlr2 & LBCL) !== 0);
  }
  /** The pulse of the bit that begins now: from its middle to its end, or with CPHA from its beginning (`pulseAhead`) to its middle. */
  private pulse(): void {
    const s = this.ctx.sched;
    const late = (this.ctlr2 & CPHA) === 0;
    s.schedule(this.tickTime(this.txN + 8) - 1, this.k.txEnd, EndEv.CK, late ? 1 : 0);
    if (late) s.schedule(this.tickTime(this.txN + 16) - 1, this.k.txEnd, EndEv.CK, 0);
  }
  /** With CPHA the pulse of the next bit rises a cycle before the bit begins. */
  private pulseAhead(): void {
    if ((this.ctlr2 & CPHA) !== 0) this.ctx.sched.schedule(this.tickTime(this.txN + 16) - 1, this.k.txEnd, EndEv.CK, 1);
  }
  /** CK is driven from the first boundary of the generator on, also for the receiver alone (PA ck.idle, ck.re1). */
  private planClock(cycle: number): void {
    this.ctx.sched.cancel(this.k.txEnd, EndEv.CK_ON);
    if ((this.ctlr2 & CLKEN) === 0 || this.ckOn || !this.genOn || this.txHalt) return;
    const n = this.firstTick(cycle + 3);
    this.ctx.sched.schedule(this.tickTime(n + ((((this.genN - n) % 16) + 16) % 16)) - 1, this.k.txEnd, EndEv.CK_ON);
  }

  private onTxEnd(cycle: number, what: number, payload: number): void {
    if (what === EndEv.SBK) this.ctlr1 &= ~SBK;
    else {
      if (what === EndEv.CK_ON) this.ckOn = true;
      else this.ckPulse = payload;
      this.output(cycle);
    }
  }

  // ------------------------------------------------------------------- CTS

  /** CTSE was written or the mapping changed: edges from now on count. */
  private watchCts(): void {
    const net = (this.ctlr3 & CTSE) !== 0 ? this.ctsNet() : null;
    if (net === null) this.ctsNetId = -1;
    else if (this.ctsNetId !== net.id) {
      const t = this.ctx.keyTimeNs();
      this.ctsNetId = net.id;
      this.ctsScanNs = t;
      this.ctsLevel = this.ctx.nets.levelBefore(net, t);
    }
    this.plan();
  }
  /** Both edges set the flag (PA cts.flag), `SYNC` cycles later. */
  private lookCts(toNs: number, clamp = true): void {
    if (this.ctsNetId < 0) return;
    const ctx = this.ctx;
    const net = this.ctsNet()!;
    const covered = ctx.nets.coveredUntil(net, ctx.index);
    const upTo = clamp && covered < toNs ? covered : toNs;
    if (upTo <= this.ctsScanNs) return;
    this.ctsLevel = ctx.nets.levelChanges(net, this.ctsScanNs, upTo, this.ctsLevel as 0 | 1, (te) => {
      ctx.sched.schedule(ctx.time.firstCycleAtOrAfter(te) + SYNC, this.k.rxFlag, FlagEv.SET, CTS);
    });
    this.ctsScanNs = upTo;
  }

  /** The clocks run again at `t` (the standby). The receiver samples the line at its ticks, which went on from where they stood; CTS is another edge when its level is another one now. */
  onClockRestart(t: number): void {
    if (this.ctsNetId >= 0) {
      const level = this.ctx.nets.levelBefore(this.ctsNet()!, t);
      this.ctsScanNs = t;
      if (level !== this.ctsLevel) this.ctx.sched.schedule(this.ctx.cpu.cycles + SYNC, this.k.rxFlag, FlagEv.SET, CTS);
      this.ctsLevel = level;
    }
    this.plan();
  }

  // --------------------------------------------------------------- receiver

  private rxActive(): boolean {
    return this.clk && (this.ctlr1 & (UE | RE)) === (UE | RE);
  }
  /** Does the receiver take its bits at the edges of CK (synchronous mode, measured on the CH32V003)? */
  private clockedMode(): boolean {
    return this.syncRx && (this.ctlr2 & CLKEN) !== 0;
  }
  /** The line as a tick (or another reader behind the synchronizer) sees it at `cycle`: the changes up to `SYNC` cycles before. */
  private seenAt(net: Net, cycle: number): 0 | 1 {
    return this.ctx.nets.levelBefore(net, this.seenNs(cycle));
  }
  private seenNs(cycle: number): number {
    return this.ctx.time.timeOf(Math.max(0, cycle - SYNC + 1));
  }
  /** Is the history of `net`, as far as `cycle` sees it, still incomplete? (a sync check: no state is changed) */
  private missing(net: Net | null, cycle: number): boolean {
    if (net === null) return false;
    const ctx = this.ctx;
    const t = this.seenNs(cycle);
    if (ctx.nets.firstInvalid(net, t, -1, -1) === null) return false;
    ctx.bus.syncNetId = net.id;
    ctx.bus.syncTimeNs = t;
    return true;
  }
  private sample(n: number): 0 | 1 {
    return this.seenAt(this.rxNet()!, this.tickTime(n));
  }
  /** The samples 6, 7, 8 of the bit that begins at tick `n`, the first one in bit 2. */
  private samples(n: number): number {
    return (this.sample(n + 6) << 2) | (this.sample(n + 7) << 1) | this.sample(n + 8);
  }

  /** (Re)start looking for a start bit: the receiver was switched on, its line is another one. */
  private listen(cycle: number): void {
    const ctx = this.ctx;
    if (!this.rxActive()) return;
    const net = this.rxNet()!;
    const sync = this.clockedMode();
    if (this.rx !== Rx.OFF && this.netId === net.id && (this.rx === Rx.SYNC) === sync) return;
    this.stopFrame();
    if (sync) {
      // no start bit is looked for: the bits come with the pulses of CK (the next word of the transmitter)
      ctx.sched.cancel(this.k.rxPlan);
      ctx.sched.cancel(this.k.rxFlag, FlagEv.RTS);
      this.rx = Rx.SYNC;
      this.netId = net.id;
      this.rxNext = -1;
      this.rtsWait = false;
      this.rtsOut(cycle);
      return;
    }
    const t = ctx.keyTimeNs();
    this.rx = Rx.WAIT;
    this.netId = net.id;
    this.scanNs = t;
    this.level = ctx.nets.levelBefore(net, t);
    this.armN = Math.max(this.lastTick(cycle), this.syncN);
    this.highFrom = this.level === 1 ? Math.min(this.armN, this.lastTick(cycle)) : NONE;
    // the idle line is counted anew, in the bits of the last frame (PB idle.re-off, idle.ue-off)
    this.idleBit = Math.ceil((Math.max(this.held, this.syncN - this.zeroN) - 8) / 16);
    this.lowFrom = this.lowTo = NONE;
    if (this.level === 0) this.lowFrom = this.armN;
    this.plan();
    this.planIdle(cycle);
    // RTS falls when the receiver looks for a start bit (the first bit boundary)
    this.rtsWait = true;
    this.ctx.sched.cancel(this.k.rxFlag, FlagEv.RTS);
    this.ctx.sched.schedule(Math.max(cycle, this.tickTime(this.armN)), this.k.rxFlag, FlagEv.RTS, 0);
  }
  private stopFrame(): void {
    const s = this.ctx.sched;
    s.cancel(this.k.rxDone);
    s.cancel(this.k.rxFlag, FlagEv.IDLE);
    s.cancel(this.k.rxFlag, FlagEv.BREAK);
    this.rxLast = false;
    this.brk = false;
  }
  /** RE or UE was cleared: the receiver stops `delay` cycles later; a byte that is complete by then still comes (PB off.re, off.ue). */
  private rxOff(cycle: number, delay: number): void {
    if (this.rx === Rx.OFF) return;
    const s = this.ctx.sched;
    this.look(cycle);
    s.cancel(this.k.rxPlan);
    this.held = this.lastTick(cycle + delay) - this.zeroN;
    const last = this.rx === Rx.FRAME && this.tickTime(this.doneTick()) <= cycle + delay;
    if (!last) this.stopFrame();
    this.rxLast = last;
    this.rx = last ? Rx.FRAME : Rx.OFF;
    s.cancel(this.k.rxFlag, FlagEv.IDLE);
    this.linOk = false;
    if (this.ctsNetId >= 0) this.plan();
  }

  /** Work through the ticks up to `cycle` that see a change of the line. */
  private look(cycle: number, clamp = true): void {
    if (this.rx !== Rx.WAIT) return;
    const ctx = this.ctx;
    const net = this.rxNet()!;
    const covered = clamp ? ctx.nets.coveredUntil(net, ctx.index) : Infinity;
    while (this.rx === Rx.WAIT) {
      const change = ctx.nets.nextChange(net, this.scanNs);
      if (change === Infinity) return;
      const n = this.tickOf(change);
      const at = this.tickTime(n);
      const t = this.seenNs(at);
      if (at > cycle || t > covered) return;
      const v = ctx.nets.levelBefore(net, t);
      this.scanNs = t;
      if (v === this.level) continue;
      this.level = v;
      if (v === 1) {
        this.highFrom = n;
        this.lowTo = n - 1;
        if (this.brk) this.sendLbd(n);
        this.planIdle(at); // at the time of the tick: the state must not depend on how far this look goes
      } else {
        // 1 1 1 0 (PB on, on.low, false-start, next-start); in half duplex the own transmitter is not heard (PB half-duplex.own)
        const high = this.highFrom === NONE ? 0 : n - Math.max(this.highFrom, this.armN);
        this.highFrom = NONE;
        if (high >= 3 && !((this.ctlr3 & HDSEL) !== 0 && this.sending())) {
          this.rx = Rx.START;
          this.rxNext = n;
          ctx.sched.schedule(this.tickTime(n + 9), this.k.rxDone, RxEv.START);
        }
        if (this.lowFrom === NONE) this.lowFrom = n;
        this.lowTo = NONE;
      }
    }
  }
  /** The first tick that sees a change at board time `t`. */
  private tickOf(t: number): number {
    return this.firstTick(this.ctx.time.firstCycleAtOrAfter(t + 1) + SYNC - 1);
  }

  private plan(): void {
    const ctx = this.ctx;
    ctx.sched.cancel(this.k.rxPlan);
    let at = Infinity;
    // `act`: the cycle that deals with a change at a time; it needs the history up to what it sees then
    const consider = (net: Net, scanNs: number, act: (t: number) => number): void => {
      const known = ctx.nets.nextChange(net, scanNs);
      const covered = ctx.nets.coveredUntil(net, ctx.index);
      if (known < covered) {
        const cycle = act(known);
        if (this.seenNs(cycle) <= covered) {
          at = Math.min(at, cycle);
          return;
        }
      }
      if (covered === Infinity) return;
      const cycle = ctx.time.firstCycleAtOrAfter(covered) + 1;
      // waiting for coverage that cannot arrive during this run: the next run looks again (`onRunStart`), see EXTI
      if (cycle > ctx.cpu.cycles) at = Math.min(at, cycle);
    };
    if (this.rx === Rx.WAIT) consider(this.rxNet()!, this.scanNs, (t) => this.tickTime(this.tickOf(t)));
    if (this.ctsNetId >= 0) consider(this.ctsNet()!, this.ctsScanNs, (t) => ctx.time.firstCycleAtOrAfter(t) + 1);
    if (at < Infinity) ctx.sched.schedule(at, this.k.rxPlan);
  }
  private onPlan(cycle: number): void {
    this.look(cycle);
    this.lookCts(this.ctx.time.timeOf(cycle));
    this.plan();
  }

  // ---- a frame

  private doneTick(): number {
    // the end of the stop bits: of the first one when there are two (PB stop.when)
    const halves = this.stopHalves();
    return this.zeroN + 16 * (1 + this.wordBits()) + 8 * (halves === 4 ? 2 : halves);
  }
  private planStage(stage: number): void {
    const s = this.ctx.sched;
    s.cancel(this.k.rxDone);
    if (stage === RxEv.WORD) s.schedule(this.tickTime(this.zeroN + 16 * (1 + this.wordBits())), this.k.rxDone, RxEv.WORD);
    else s.schedule(this.tickTime(this.doneTick()), this.k.rxDone, RxEv.DONE);
  }

  private onStage(cycle: number, stage: number, bit: number): void {
    if (stage === RxEv.SYNC) this.syncBit(cycle, bit);
    else if (stage === RxEv.START) this.checkStart(cycle);
    else if (stage === RxEv.WORD) {
      this.wordEnd(cycle);
      this.planStage(RxEv.DONE);
    } else this.frameDone(cycle);
  }

  /**
   * The start bit: of its samples 2, 4, 6 and of 7, 8, 9 at most one each may be high, which is noise (PB glitch.start). The second high one ends
   * the check; three high ticks and a low one behind it are the next start bit (PB false-start).
   */
  private checkStart(cycle: number): void {
    const n = this.rxNext;
    let a = 0;
    let b = 0;
    for (let i = 2; i <= 9; i++) {
      if (i === 3 || i === 5 || this.sample(n + i) === 0) continue;
      if (i <= 6 ? ++a === 2 : ++b === 2) {
        this.rx = Rx.WAIT;
        this.armN = n + i + 1;
        this.level = 1;
        this.highFrom = n + i;
        this.lowTo = n + i - 1;
        this.scanNs = this.seenNs(this.tickTime(n + i));
        this.look(cycle);
        this.planIdle(cycle);
        this.plan();
        return;
      }
    }
    this.rx = Rx.FRAME;
    this.ctx.sched.cancel(this.k.rxFlag, FlagEv.IDLE);
    this.zeroN = n;
    this.rxNext = 1;
    this.rxVal = 0;
    this.rxNoise = a + b > 0;
    this.rxLin = (this.ctlr2 & LINEN) === 0 || this.linOk;
    if (this.earlyBreak()) this.planBreak();
    this.planStage(RxEv.WORD);
  }

  /** Decide the bits of the word whose samples lie at or before tick `n`. */
  private collect(n: number): void {
    const word = this.wordBits();
    while (this.rxNext <= word && this.zeroN + 16 * this.rxNext + 8 <= n) {
      const s = this.samples(this.zeroN + 16 * this.rxNext);
      if (s !== 0 && s !== 7) this.rxNoise = true;
      this.rxVal |= ((BIT_OF >>> s) & 1) << (this.rxNext - 1);
      this.rxNext++;
    }
  }
  /** Does a byte that is being received count? Not in LIN mode before a break (PB lin.byte), not in mute mode (PB rwu.bytes). */
  private heard(): boolean {
    return this.rxLin && (this.ctlr1 & RWU) === 0;
  }

  private wordEnd(cycle: number): void {
    const n = this.lastTick(cycle);
    const word = this.wordBits();
    this.collect(n);
    this.address(word);
    if ((this.ctlr1 & PCE) !== 0 && this.heard() && this.parityWrong()) this.ctx.sched.schedule(cycle + 1, this.k.rxFlag, FlagEv.SET, PE); // before RXNE (PB when.pe)
    if (this.rxVal === 0 && !this.earlyBreak()) this.planBreak();
    // RTS rises with the end of the data bits, a bit before RXNE (measured: rts)
    if (this.heard()) {
      this.rtsWord = true;
      this.rtsOut(cycle);
    }
  }
  /** With WAKE the highest data bit marks an address; another one than ADD mutes the receiver, the own one wakes it (PB address.*). */
  private address(word: number): void {
    if ((this.ctlr1 & WAKE) === 0) return;
    const top = (this.ctlr1 & PCE) !== 0 ? word - 2 : word - 1;
    if (((this.rxVal >>> top) & 1) !== 0) this.ctlr1 = (this.rxVal & 15) === (this.ctlr2 & 15) ? this.ctlr1 & ~RWU : this.ctlr1 | RWU;
  }
  private parityWrong(): boolean {
    let ones = (this.ctlr1 & PS) !== 0 ? 1 : 0;
    for (let i = 0; i < this.wordBits(); i++) ones += (this.rxVal >>> i) & 1;
    return (ones & 1) !== 0;
  }

  private frameDone(cycle: number): void {
    const halves = this.stopHalves();
    const stop = this.zeroN + 16 * (1 + this.wordBits());
    const word = this.wordBits();
    this.collect(this.lastTick(cycle));
    let flags = 0;
    // the stop bit: not looked at with 0.5 stop bits, in the middle of the second half with 1.5 (PB stop.next, stop.rise)
    if (halves !== 1) {
      const s = this.samples(stop + (halves === 3 ? 10 : 0));
      if (s !== 0 && s !== 7) this.rxNoise = true;
      if (((BIT_OF >>> s) & 1) === 0) flags |= FE;
    }
    if (this.rxNoise) flags |= NE;
    this.rtsWord = false; // RXNE (or the old byte with ORE) keeps RTS high now
    if (this.heard()) {
      if ((this.statr & RXNE) !== 0) flags = (flags & ~FE) | ORE; // the data register keeps the old byte; no FE (PB overrun.fe)
      else {
        this.rdr = this.rxVal; // with the parity bit (PB word)
        flags |= RXNE;
      }
      this.armed = true;
      this.setFlags(flags, cycle);
    }
    this.seen = true;
    if (this.rxLast) {
      this.rxLast = false;
      this.rx = Rx.OFF;
      return;
    }
    // the next start bit and the idle line
    this.rx = Rx.WAIT;
    this.armN = stop + Math.max(0, 8 * halves - 13);
    const from = stop + Math.min(3, this.armN - stop);
    this.level = this.sample(from);
    this.scanNs = this.seenNs(this.tickTime(from));
    this.highFrom = this.level === 1 ? from : NONE;
    this.idleBit = 1 + word + (halves >> 1);
    this.lowFrom = this.level === 0 ? from : NONE;
    this.lowTo = NONE;
    if (this.level === 1 && this.brk) this.sendLbd(from);
    this.look(cycle);
    this.planIdle(cycle);
    this.plan();
  }

  // ---- synchronous mode (probe_link sync.*)

  /**
   * Bit `bit` of the word at the capturing edge of CK: the line as the receiver sees it then (the other board sets RX 10 µs behind an edge; the same edge
   * gives the bit before, the other edge of the pulse the new one: sync. 0 to 7). The last bit completes the word at once; the stop bit is not looked at.
   * Not measured (A-017): the moment of RXNE within the frame, parity, ORE, M = 1, mute mode; they are taken as in the asynchronous receiver.
   */
  private syncBit(cycle: number, bit: number): void {
    if (this.rx !== Rx.SYNC) return;
    if (bit === 0) {
      this.rxVal = 0;
      this.rxNext = 0;
    }
    if (bit !== this.rxNext) return; // switched on within a word: it waits for the next one
    this.rxVal |= this.seenAt(this.rxNet()!, cycle) << bit;
    this.rxNext = bit + 1;
    const word = this.wordBits();
    if (this.rxNext < word) return;
    this.rxNext = -1;
    this.address(word);
    this.seen = true;
    if ((this.ctlr1 & RWU) !== 0) return;
    let flags = (this.ctlr1 & PCE) !== 0 && this.parityWrong() ? PE : 0;
    if ((this.statr & RXNE) !== 0) flags |= ORE; // the data register keeps the old byte
    else {
      this.rdr = this.rxVal; // with the parity bit
      flags |= RXNE;
    }
    this.setFlags(flags, cycle);
  }

  // ---- break (LIN): 10 or 11 low bits (LBDL) from the start edge; LBD comes when the line is high again, also without LINEN (PB lin.*)

  /** With 9 data bits the 10 low bits are over before the word is. */
  private earlyBreak(): boolean {
    return (this.ctlr1 & M9) !== 0 && (this.ctlr2 & LBDL) === 0;
  }
  private planBreak(): void {
    if (this.rxSignal() !== 'RX') return; // it is looked for on RX only, not in half duplex (PB when.low-high)
    const n = this.zeroN + 16 * ((this.ctlr2 & LBDL) !== 0 ? 10 : 9) + 10;
    this.ctx.sched.schedule(this.tickTime(n), this.k.rxFlag, FlagEv.BREAK, n);
  }
  private onBreak(n: number): void {
    if (!this.brk) {
      if (this.rx === Rx.FRAME) this.collect(n);
      const last = (this.ctlr2 & LBDL) !== 0 ? 10 : 9;
      if (this.rxVal !== 0) return;
      for (let k = 9; k <= last; k++) if (((BIT_OF >>> this.samples(this.zeroN + 16 * k)) & 1) !== 0) return;
      this.linOk = true;
      this.brk = true;
    }
    if (this.sample(n) === 1) this.sendLbd(n);
    else if (this.rx === Rx.FRAME) this.ctx.sched.schedule(this.tickTime(n + 1), this.k.rxFlag, FlagEv.BREAK, n + 1); // the end of the frame is near: `look` goes on then
  }
  private sendLbd(n: number): void {
    this.brk = false;
    this.ctx.sched.schedule(this.tickTime(n + 1), this.k.rxFlag, FlagEv.SET, LBD);
  }

  // ---- idle line: 11 bits in a row that read 1, the first one behind the stop bits (10 bits of silence); also with 9 data bits (PB when.byte9, idle.sample)

  private bitOf(n: number): number {
    return Math.floor((n - this.zeroN) / 16);
  }
  /** Take in the ticks with a low line up to bit `k`: the count starts behind the last bit that reads 0. */
  private settleIdle(k: number): void {
    if (this.lowFrom === NONE) return;
    const end = this.lowTo === NONE ? k : Math.min(k, this.bitOf(this.lowTo));
    for (let i = end; i >= Math.max(this.idleBit, this.bitOf(this.lowFrom)); i--) {
      if (((BIT_OF >>> this.samples(this.zeroN + 16 * i)) & 1) === 0) {
        this.idleBit = i + 1;
        break;
      }
    }
    if (this.lowTo !== NONE && this.bitOf(this.lowTo) <= k) this.lowFrom = NONE;
    else if (k >= this.bitOf(this.lowFrom)) this.lowFrom = this.zeroN + 16 * (k + 1);
  }
  private muted(): boolean {
    return (this.ctlr1 & (RWU | WAKE)) === RWU;
  }
  private idleCycle(): number {
    return this.tickTime(this.zeroN + 16 * (this.idleBit + 10) + 10);
  }
  private planIdle(cycle: number): void {
    const s = this.ctx.sched;
    s.cancel(this.k.rxFlag, FlagEv.IDLE);
    if ((this.rx !== Rx.WAIT && this.rx !== Rx.START) || this.level === 0 && this.rx === Rx.WAIT || (!this.armed && !this.muted())) return;
    if (this.idleCycle() <= cycle) {
      this.settleIdle(this.bitOf(this.lastTick(cycle) - 8));
      while (this.idleCycle() <= cycle) this.idleBit += 11;
    }
    s.schedule(this.idleCycle(), this.k.rxFlag, FlagEv.IDLE);
  }
  private onIdle(cycle: number): void {
    const from = this.idleBit;
    this.look(cycle);
    if (this.rx !== Rx.WAIT && this.rx !== Rx.START) return;
    this.settleIdle(from + 10);
    if (this.idleBit === from) {
      if (this.muted()) {
        this.ctlr1 &= ~RWU; // without IDLE; the next one comes 11 bits later (PB rwu.idle)
      } else if (this.armed && (this.ctlr1 & RWU) === 0) {
        this.armed = false; // not again before the next byte (TRM 12.10.1 IDLE; PB idle.again)
        this.setFlags(IDLE, cycle);
      }
      this.idleBit += 11;
    }
    this.planIdle(cycle);
  }

  private onRxFlag(cycle: number, what: number, payload: number): void {
    if (what === FlagEv.SET) this.setFlags(payload, cycle);
    else if (what === FlagEv.IDLE) this.onIdle(cycle);
    else if (what === FlagEv.RTS) {
      this.rtsWait = false;
      this.rtsOut(cycle);
    } else this.onBreak(payload);
  }
  private setFlags(mask: number, cycle: number): void {
    this.statr |= mask;
    this.update(cycle);
  }

  // ---- the receiver and the scheduler of the board

  /** Board time of the look the chip still owes at a recorded change of a watched net (see `Exti.unscannedNs`). */
  unscannedNs(): number {
    const ctx = this.ctx;
    let m = Infinity;
    if (this.rx === Rx.WAIT) {
      const c = ctx.nets.nextChange(this.rxNet()!, this.scanNs);
      if (c < Infinity) m = ctx.time.timeOf(this.tickTime(this.tickOf(c)));
    }
    if (this.ctsNetId >= 0) {
      const c = ctx.nets.nextChange(this.ctsNet()!, this.ctsScanNs);
      if (c < Infinity) m = Math.min(m, ctx.time.timeOf(ctx.time.firstCycleAtOrAfter(c) + 1));
    }
    return m;
  }
  /**
   * How far back the receiver still reads the histories (`HistoryNeeds`): `out` gets net ids and times. `cycle` is the cycle where the clock of the peripheral
   * stands; `stoodNs` is the board time at which HCLK stopped in a standby (Infinity: it runs), `nowNs` the present.
   *
   * A frame is sampled when it is over (`collect`), the start bit at its ninth tick, a break up to 21 ticks later, the bits of the idle line when its time is up.
   * The samples that are not taken yet lie up to `REACH` behind the present also when BRR is written meanwhile: the ticks that are over then move back.
   */
  historyNeeds(cycle: number, stoodNs: number, nowNs: number, out: number[]): void {
    const { time, nets } = this.ctx;
    const cts = (this.ctlr3 & CTSE) !== 0 ? this.ctsNet() : null;
    if (cts !== null) out.push(cts.id, time.timeOf(Math.max(0, cycle - 2 * SYNC)));
    const net = this.rxNet();
    if (net === null || (!this.clk && this.rx === Rx.OFF && this.genPos === 0)) return;
    if (this.rx === Rx.SYNC) {
      // the next bit is taken at an edge that is still to come
      out.push(net.id, time.timeOf(Math.max(0, cycle - 2 * SYNC)));
      return;
    }
    const standing = stoodNs !== Infinity;
    // (a receiver that only waits samples nothing from before a standby: the history need not grow while it lasts)
    let from = standing && (this.rx === Rx.OFF || this.rx === Rx.WAIT) ? Infinity : time.timeOf(Math.max(0, cycle - REACH));
    const tick = (n: number): void => {
      from = Math.min(from, this.seenNs(this.tickTime(n)));
    };
    if (this.rx === Rx.START) tick(this.rxNext);
    else if (this.rx === Rx.FRAME) tick(this.zeroN + 16 * Math.min(this.rxNext, 9));
    else if (this.rx === Rx.WAIT) {
      // the first change that no tick has seen; in a standby the last one, they are all seen by the first tick behind it
      const c = nets.nextChange(net, this.scanNs);
      from = Math.min(from, c >= stoodNs && c < Infinity ? Math.max(c, nets.lastChange(net, nowNs)) : c);
    }
    if ((this.rx === Rx.WAIT || this.rx === Rx.START) && this.lowFrom !== NONE) {
      // `settleIdle` goes back to the last bit that reads 0, at most to the first one it counts
      const first = Math.max(this.idleBit, this.bitOf(this.lowFrom));
      let i = this.bitOf(this.lastTick(cycle) - 8);
      if (this.lowTo !== NONE) i = Math.min(i, this.bitOf(this.lowTo));
      while (i > first && ((BIT_OF >>> this.samples(this.zeroN + 16 * i)) & 1) !== 0) i--;
      tick(this.zeroN + 16 * Math.max(i, first));
    }
    if (from < Infinity) out.push(net.id, from);
  }
  /** The chip's own pins changed (its TX, a GPIO on the same net): look again. */
  onLocalChange(): void {
    if (this.rx === Rx.WAIT || this.ctsNetId >= 0) this.plan();
  }
  /** At a cut of the board the histories are final up to `toNs`: look at all of it, drop the planned look (see `Exti.settle`). */
  settle(toNs: number): void {
    const ctx = this.ctx;
    ctx.sched.cancel(this.k.rxPlan);
    const cycle = ctx.time.firstCycleAtOrAfter(toNs) - 1;
    this.look(cycle, false);
    this.lookCts(toNs, false);
  }
  onClockChange(): void {
    this.plan();
  }
  onRunStart(): void {
    if (this.rx === Rx.WAIT || this.ctsNetId >= 0) this.plan();
  }

  /** The clock enable bit in the RCC may have changed: without its clock the peripheral stands still, its pins are released (PA clock-off). */
  onClockGate(): void {
    const on = this.ctx.clockOn(this.def);
    if (on === this.clk) return;
    const cycle = this.ctx.cpu.cycles;
    if (!on) {
      if (this.rx === Rx.FRAME) this.collect(this.lastTick(cycle));
      this.look(cycle);
      this.clk = false;
      if (this.genOn) this.genStop(cycle);
      this.cancelAll();
      this.output(cycle);
      return;
    }
    this.clk = true;
    if ((this.ctlr1 & UE) === 0 || (this.ctlr1 & (TE | RE)) === 0) return;
    this.genStart(cycle - 2);
    this.output(cycle);
    this.planTx(cycle + 1);
    this.planClock(cycle);
    if (this.rx === Rx.START) {
      this.rx = Rx.WAIT;
      this.highFrom = NONE;
    }
    if (this.rx === Rx.FRAME) this.planStage(RxEv.WORD);
    else if (this.rx === Rx.WAIT) {
      this.scanNs = this.ctx.keyTimeNs();
      this.level = this.ctx.nets.levelBefore(this.rxNet()!, this.scanNs);
      this.highFrom = this.level === 1 ? this.lastTick(cycle) : NONE;
      this.planIdle(cycle);
      this.plan();
    }
  }

  // ------------------------------------------------------- interrupt and DMA

  private irqLevel(): boolean {
    const s = this.statr;
    const c1 = this.ctlr1;
    return (
      ((s & TXE) !== 0 && (c1 & TXEIE) !== 0) ||
      ((s & TC) !== 0 && (c1 & TCIE) !== 0) ||
      ((s & (RXNE | ORE)) !== 0 && (c1 & RXNEIE) !== 0) ||
      ((s & IDLE) !== 0 && (c1 & IDLEIE) !== 0) ||
      ((s & PE) !== 0 && (c1 & PEIE) !== 0) ||
      ((s & LBD) !== 0 && (this.ctlr2 & LBDIE) !== 0) ||
      ((s & CTS) !== 0 && (this.ctlr3 & CTSIE) !== 0) ||
      ((s & (FE | NE | ORE)) !== 0 && (this.ctlr3 & EIE) !== 0 && (this.ctlr3 & DMAR) !== 0)
    );
  }

  /** A flag or an enable bit changed: the interrupt is a level; TXE with DMAT and RXNE with DMAR make a request that waits for its channel (PA, PB dma.wait). */
  private update(cycle: number): void {
    this.rtsOut(cycle);
    const tx = (this.ctlr3 & DMAT) !== 0 && (this.statr & TXE) !== 0 && (this.ctlr1 & (UE | TE)) === (UE | TE); // PA dma.before-te
    const rx = (this.ctlr3 & DMAR) !== 0 && (this.statr & RXNE) !== 0;
    const dma = this.dma;
    if (tx && !this.txReq) dma?.request((this.def.dma['TX'] ?? 0) - 1, this.dmaSource, cycle);
    if (rx && !this.rxReq) dma?.request((this.def.dma['RX'] ?? 0) - 1, this.dmaSource, cycle);
    this.txReq = tx;
    this.rxReq = rx;
    const h = this.irqLevel();
    if (h && !this.irqHigh) this.pfic.setPending(this.def.irq['GLOBAL']!);
    this.irqHigh = h;
  }

  /** `mret` left interrupt `irq`: a flag that is still set requests it again (level-sensitive). */
  onInterruptReturn(irq: number): void {
    if (irq !== this.def.irq['GLOBAL']!) return;
    this.irqHigh = false;
    this.update(this.ctx.cpu.cycles);
  }

  // -------------------------------------------------- sensitive input, lookahead

  /**
   * The RX net and the CTS net as sensitive inputs, with their semantic lookahead as a function of the state (docs/USART.md):
   *  - receiver off: none; no asynchronous consumer of a receiver flag (RXNEIE, PEIE, IDLEIE, LBDIE, DMA): only reads of the CPU see the line
   *    (§6.4 pravidlo 1), lookahead ∞;
   *  - waiting for a start bit: an edge shows as PE, RXNE or ORE after `1 + word` bit times at the earliest; with IDLEIE the ABSENCE of an edge sets IDLE at
   *    a known time: a second entry;
   *  - a frame is being received: nothing happens before the next event that samples the line (`notBeforeNs`);
   *  - CTS: an edge sets a flag or lets a frame go.
   */
  sensitiveInputs(): readonly SensitiveInput[] {
    const out: SensitiveInput[] = [];
    if (this.ctsNetId >= 0) {
      const asynchronous = (this.ctlr3 & CTSIE) !== 0 || ((this.ctlr1 & TE) !== 0 && this.waiting());
      out.push({ netId: this.ctsNetId, source: `${this.name}.CTS`, lookaheadNs: asynchronous ? 0 : Infinity, notBeforeNs: 0 });
    }
    if (this.rx === Rx.OFF) return out;
    const net = this.rxNet()!;
    if (this.rx === Rx.SYNC) {
      // the line counts only at the edges of the own CK, events that wait for the other drivers (pravidlo 1, like MISO of the master in spi.ts): a chip that
      // drives RX by the edges of this CK is not bounded by it
      out.push({ netId: net.id, source: `${this.name}.RX`, lookaheadNs: Infinity, notBeforeNs: 0 });
      return out;
    }
    const c1 = this.ctlr1;
    const asyncData = (c1 & (RXNEIE | PEIE)) !== 0 || (this.ctlr3 & DMAR) !== 0;
    const asyncIdle = (c1 & IDLEIE) !== 0;
    const asyncLbd = (this.ctlr2 & LBDIE) !== 0;
    const source = `${this.name}.RX`;
    if (!asyncData && !asyncIdle && !asyncLbd) {
      out.push({ netId: net.id, source, lookaheadNs: Infinity, notBeforeNs: 0 });
      return out;
    }
    const time = this.ctx.time;
    if (this.rx !== Rx.WAIT) {
      const n = this.rx === Rx.START ? this.rxNext + 9 : this.zeroN + 16 * (1 + this.wordBits());
      out.push({ netId: net.id, source, lookaheadNs: 0, notBeforeNs: time.timeOf(this.tickTime(n)) });
      return out;
    }
    const bits = asyncData || !asyncLbd ? 1 + this.wordBits() : 9;
    out.push({ netId: net.id, source, lookaheadNs: Math.floor((bits * this.bit * 1e9) / MAX_HCLK_HZ), notBeforeNs: 0 });
    if (asyncIdle && this.armed && this.level === 1) out.push({ netId: net.id, source: `${source}.IDLE`, lookaheadNs: 0, notBeforeNs: time.timeOf(this.idleCycle()) });
    return out;
  }

  // ------------------------------------------------------------------ bus

  /** Cycle of the access: of the transfer when the DMA is the master, not of the instruction under way. */
  private accessCycle(): number {
    const ctx = this.ctx;
    return ctx.busTimeNs !== null ? ctx.time.firstCycleAtOrAfter(ctx.busTimeNs) : ctx.cpu.cycles;
  }

  /**
   * Interruptible read (§5.4, §6.4 pravidlo 1): STATR, DATAR and CTLR1 (RWU) depend on the receiver, which decodes its net up to the chip's time, and STATR
   * on CTS; when another driver of the net is behind, the read has to wait.
   */
  syncCheck(offset: number, _width: number, bus: Bus): boolean {
    const r = offset & ~3;
    if (r > 0x0c || r === 0x08 || !this.clk) return false;
    const ctx = this.ctx;
    const t = ctx.keyTimeNs();
    const behind = (net: Net | null): boolean => {
      if (net === null || ctx.nets.firstInvalid(net, t, ctx.index, ctx.netSeq.value) === null) return false;
      bus.syncNetId = net.id;
      bus.syncTimeNs = t;
      return true;
    };
    // (the synchronous receiver changes only at the edges of CK, whose events wait themselves)
    if (this.rx !== Rx.OFF && this.rx !== Rx.SYNC && (r !== 0x0c || (this.ctlr1 & (RWU | WAKE)) !== 0) && behind(this.rxNet())) return true;
    return r === 0 && this.ctsNetId >= 0 && behind(this.ctsNet());
  }

  /**
   * Writes that start, move or stop the receiver or the watch of CTS, or that judge what they have seen up to now (STATR clears flags): docs/CAUSAL.md rule 5.
   * A transmitter alone does not wait. (A byte is written to both halves of the register, RE is in the low one.)
   */
  touchesInputs(offset: number, _width: number, value: number): boolean {
    const r = offset & ~3;
    if (r === 0x14) return true;
    if (r === 0x04 || r > 0x14) return false;
    return this.rx !== Rx.OFF || this.ctsNetId >= 0 || (r === 0x0c && (value & RE) !== 0);
  }

  private checkClock(): void {
    if (this.clk) return; // USARTxEN (TRM 3.4.7)
    this.ctx.warn('W-CLK', `${this.name} accessed while its clock is disabled (RCC_${this.def.clock?.bus ?? 'APB2'}PCENR.${this.name}EN)`);
    if (this.ctx.strict) this.ctx.bus.status = BusStatus.FAULT;
  }

  peek32(off: number): number {
    switch (off & ~3) {
      case 0x00: return this.statr;
      case 0x04: return this.rdr;
      case 0x08: return this.brr;
      case 0x0c: return this.ctlr1;
      case 0x10: return this.ctlr2;
      case 0x14: return this.ctlr3;
      case 0x18: return this.gpr;
      default: return 0;
    }
  }

  read32(off: number): number {
    this.checkClock();
    if (!this.clk) return this.lastRead;
    const r = off & ~3;
    const v = this.peek32(r);
    this.lastRead = v;
    if (r === 0x00) {
      this.srErr = true;
      this.srTc = true;
    } else if (r === 0x04) {
      // RXNE by the read alone; PE, FE, NE, ORE and IDLE when STATR was read before, also the flags that came after that read (PB clear.flag-behind-sr)
      this.statr &= this.srErr ? ~(RXNE | ERR_FLAGS) : ~RXNE;
      this.srErr = false;
      this.update(this.accessCycle());
    }
    return v;
  }

  /** A byte is written to both halves of the 16-bit register, at any of the four addresses; so is the upper halfword (PA regs.byte). */
  override write8(off: number, value: number): void {
    this.write32(off & ~3, (value & 0xff) * 0x101);
  }
  override write16(off: number, value: number): void {
    this.write32(off & ~3, value & 0xffff);
  }

  write32(off: number, value: number): void {
    this.checkClock();
    if (!this.clk) return;
    const v = value & 0xffff;
    const cycle = this.accessCycle();
    switch (off & ~3) {
      case 0x00:
        // TC, RXNE and LBD are cleared by writing 0 (TRM: RW0). CTS is not: a 0 SETS it, and only the reset of the peripheral clears it (PA statr.write, cts.clear)
        this.statr &= v | ~(TC | RXNE | LBD);
        if ((v & CTS) === 0) this.statr |= CTS;
        this.update(cycle);
        break;
      case 0x04:
        // the byte waits, also without UE or TE (PA dr-early); one that still waits is replaced (PA overwrite); TC only goes when STATR was read before (PA tc)
        this.tdr = v & 0x1ff;
        this.tdrAt = cycle;
        this.statr &= this.srTc ? ~(TXE | TC) : ~TXE;
        this.srTc = false;
        this.update(cycle);
        if (this.tx === Tx.READY) this.planTx(cycle + 2);
        break;
      case 0x08:
        this.brr = v;
        this.look(cycle);
        this.changeRate(v, cycle);
        this.replan(cycle);
        break;
      case 0x0c:
        this.writeCtlr1(v & 0x3fff, cycle);
        break;
      case 0x10:
        this.writeCtlr2(v & CTLR2_MASK, cycle);
        break;
      case 0x14: {
        this.look(cycle);
        this.ctlr3 = v & 0x7ff;
        if ((v & (SCEN | IREN)) !== 0) this.unsupported('smart card or IrDA');
        if ((v & RTSE) !== 0) this.claim('RTS');
        if ((v & CTSE) !== 0 && this.ctsNet() === null) this.unsupported('CTS');
        this.output(cycle);
        this.listen(cycle);
        this.watchCts();
        if (this.tx === Tx.READY) this.planTx(cycle + 2);
        this.update(cycle);
        break;
      }
      case 0x18:
        this.gpr = v;
        break;
      default:
        break;
    }
  }

  private unsupported(what: string): void {
    this.ctx.warn('W-USART', `${this.name}: ${what} is not emulated`);
  }

  /** The ticks or the format changed: everything that is planned by them moves. */
  private replan(cycle: number): void {
    if (this.txAt > cycle + 3) this.planTx(cycle + 1); // a boundary within the next cycles is not moved any more (PA parts)
    if (this.rx === Rx.START) {
      this.ctx.sched.cancel(this.k.rxDone);
      this.ctx.sched.schedule(Math.max(cycle, this.tickTime(this.rxNext + 9)), this.k.rxDone, RxEv.START);
    } else if (this.rx === Rx.FRAME) this.planStage(this.rxNext > this.wordBits() ? RxEv.DONE : RxEv.WORD);
    this.planIdle(cycle);
    this.plan();
  }

  private writeCtlr2(v: number, cycle: number): void {
    const old = this.ctlr2;
    this.look(cycle);
    this.ctlr2 = v;
    if ((v & CLKEN) !== 0) {
      if (this.pinOf('CK') === undefined) this.unsupported('synchronous mode (CK)');
      this.claim('CK');
    } else {
      this.ckOn = false;
      this.put('CK', -1, cycle);
    }
    this.planClock(cycle);
    this.output(cycle);
    if (this.tx === Tx.STOP) this.planTx(cycle + 1);
    if (((old ^ v) & LINEN) !== 0) this.linOk = false;
    if (((old ^ v) & (LINEN | CLKEN)) !== 0) this.listen(cycle);
    if (this.rx === Rx.FRAME && ((old ^ v) & 0x3000) !== 0) this.replan(cycle);
    this.update(cycle);
  }

  private writeCtlr1(value: number, cycle: number): void {
    const s = this.ctx.sched;
    const old = this.ctlr1;
    let v = value;
    this.look(cycle);
    // RWU is taken only by a receiver that is on and has received a byte; in address mode not while RXNE is set (TRM 12.10.4 notes 1 and 2; PB rwu.*, address.*)
    if ((v & RWU) !== 0 && (old & RWU) === 0) {
      const ready = (old & v & (UE | RE)) === (UE | RE) && this.seen && ((v & WAKE) === 0 || (this.statr & RXNE) === 0);
      if (!ready) v &= ~RWU;
    }
    if (this.sbkHold && cycle < this.txAt - 1) v &= ~SBK; // PA sbk.again
    if ((v & SBK) !== 0 && (old & SBK) === 0) this.sbkAt = cycle;
    this.ctlr1 = v;
    const ue = (v & UE) !== 0;
    const ueChanged = ((old ^ v) & UE) !== 0;

    // ---- switching off: the generator keeps its place (PA te-off-on, ue-off-on; PB idle.re-off, on.re-again, on.ue-again)
    if ((old & UE) !== 0) {
      const teOff = (old & TE) !== 0 && (v & TE) === 0;
      if ((old & RE) !== 0 && (!ue || (v & RE) === 0)) this.rxOff(cycle, ue ? 1 : 3);
      if (teOff) {
        // the frame is gone at once, the byte that waits stays (PA te-off-*)
        this.tx = Tx.OFF;
        this.txLevel = 1;
        this.txHalt = false;
        this.sbkHold = false;
        s.cancel(this.k.txBit, TxEv.BOUNDARY);
        this.txAt = Infinity;
        s.cancel(this.k.txEnd);
        this.ckPulse = 0;
        this.txBreak = 0;
        s.schedule(cycle + 1, this.k.txBit, TxEv.PIN);
        if (this.ckOn) this.put('CK', 0, cycle); // PA ck.te-off
      }
      if (!ue && ueChanged) {
        if (this.sending()) this.txHalt = true;
        else {
          s.cancel(this.k.txBit, TxEv.BOUNDARY);
          s.schedule(cycle + 2, this.k.txBit, TxEv.RELEASE);
        }
      }
      if (this.genOn && !this.txHalt && (!ue || (v & (TE | RE)) === 0)) this.genStop(cycle + (ue ? 2 : 3));
    }

    // ---- switching on
    if (ue) {
      if (ueChanged) {
        if (this.txHalt) this.txHalt = false;
        this.syncN = this.genOn ? this.genN + 16 * (Math.floor((cycle + 2 - this.genBase) / this.bit) + 1) : this.genN + 16;
      }
      if (!this.genOn && (v & (TE | RE)) !== 0) {
        this.genStart(cycle);
        if (ueChanged) s.schedule(Math.max(cycle + 3, this.tickTime(this.boundary(cycle + 3))), this.k.txBit, TxEv.DRIVE);
      }
      if ((v & TE) !== 0 && this.tx === Tx.OFF) {
        this.tx = Tx.START;
        s.schedule(cycle + 1, this.k.txBit, TxEv.PIN);
      }
      if (((old ^ v) & (UE | TE | RE)) !== 0) {
        this.planTx(cycle + 3);
        this.planClock(cycle);
      }
      if (this.rxActive() && this.rx === Rx.OFF) {
        this.zeroN = this.lastTick(cycle + 2) - this.held;
        this.listen(cycle);
        const [port, pin] = this.pinOf(this.rxSignal())!;
        this.ctx.erc?.inputEnabled(port, pin, `${this.name} RX`); // ERC-007: a receiver on a net nothing drives
      }
    }
    if (this.tx === Tx.READY) this.planTx(cycle + 2);
    if (this.rx === Rx.FRAME && !this.rxLast && ((old ^ v) & (M9 | PCE | WAKE)) !== 0) this.replan(cycle);
    if (((old ^ v) & RWU) !== 0) this.planIdle(cycle);
    this.update(cycle);
  }

  private cancelAll(): void {
    const s = this.ctx.sched;
    for (const kind of [this.k.txBit, this.k.txEnd, this.k.rxPlan, this.k.rxDone, this.k.rxFlag]) s.cancel(kind);
  }

  reset(): void {
    const cycle = this.ctx.cpu.cycles;
    this.cancelAll();
    this.dma?.dropRequests(this.dmaSource);
    this.statr = STATR_RESET;
    this.rdr = this.tdr = this.brr = 0;
    this.ctlr1 = this.ctlr2 = this.ctlr3 = this.gpr = 0;
    this.srErr = this.srTc = false;
    this.lastRead = 0;
    this.genOn = false;
    this.genBase = this.genN = this.genPos = 0;
    this.syncN = 16;
    this.setRate(0);
    this.tx = Tx.OFF;
    this.txN = this.txBit = this.txShift = this.txBreak = 0;
    this.sbkHold = this.txHalt = this.oe = this.ckOn = false;
    this.tdrAt = this.sbkAt = -Infinity;
    this.txAt = Infinity;
    this.txLevel = 1;
    this.ckPulse = 0;
    this.rx = Rx.OFF;
    this.netId = this.ctsNetId = -1;
    this.scanNs = this.ctsScanNs = 0;
    this.level = 1;
    this.ctsLevel = 0;
    this.highFrom = this.lowFrom = this.lowTo = NONE;
    this.armN = this.zeroN = this.held = this.idleBit = 0;
    this.rxNext = this.rxVal = 0;
    this.rxNoise = this.rxLast = this.seen = this.armed = this.brk = this.linOk = this.rxLin = this.rtsWord = this.rtsWait = false;
    this.irqHigh = this.txReq = this.rxReq = false;
    this.put('TX', -1, cycle);
    this.put('CK', -1, cycle);
    this.remap = this.afio.mapping(this.def);
    this.claim('TX');
    this.clk = this.ctx.clockOn(this.def);
  }

  visitState(a: StateArchive): void {
    this.statr = a.num('statr', this.statr);
    this.rdr = a.num('rdr', this.rdr);
    this.tdr = a.num('tdr', this.tdr);
    this.brr = a.num('brr', this.brr);
    this.ctlr1 = a.num('ctlr1', this.ctlr1);
    this.ctlr2 = a.num('ctlr2', this.ctlr2);
    this.ctlr3 = a.num('ctlr3', this.ctlr3);
    this.gpr = a.num('gpr', this.gpr);
    this.srErr = a.bool('srErr', this.srErr);
    this.srTc = a.bool('srTc', this.srTc);
    this.clk = a.bool('clk', this.clk);
    this.lastRead = a.num('lastRead', this.lastRead);
    this.genOn = a.bool('genOn', this.genOn);
    this.genBase = a.num('genBase', this.genBase);
    this.genN = a.num('genN', this.genN);
    this.genPos = a.num('genPos', this.genPos);
    this.syncN = a.num('syncN', this.syncN);
    this.tx = a.u8('tx', this.tx);
    this.txN = a.num('txN', this.txN);
    this.txBit = a.num('txBit', this.txBit);
    this.txShift = a.num('txShift', this.txShift);
    this.txBreak = a.num('txBreak', this.txBreak);
    this.sbkHold = a.bool('sbkHold', this.sbkHold);
    this.tdrAt = a.num('tdrAt', this.tdrAt);
    this.sbkAt = a.num('sbkAt', this.sbkAt);
    this.txAt = a.num('txAt', this.txAt);
    this.txHalt = a.bool('txHalt', this.txHalt);
    this.oe = a.bool('oe', this.oe);
    this.txLevel = a.u8('txLevel', this.txLevel);
    this.ckOn = a.bool('ckOn', this.ckOn);
    this.ckPulse = a.u8('ckPulse', this.ckPulse);
    this.rx = a.u8('rx', this.rx);
    this.netId = a.num('netId', this.netId);
    this.scanNs = a.num('scanNs', this.scanNs);
    this.level = a.u8('level', this.level);
    this.highFrom = a.num('highFrom', this.highFrom);
    this.armN = a.num('armN', this.armN);
    this.zeroN = a.num('zeroN', this.zeroN);
    this.rxNext = a.num('rxNext', this.rxNext);
    this.rxVal = a.num('rxVal', this.rxVal);
    this.rxNoise = a.bool('rxNoise', this.rxNoise);
    this.rxLast = a.bool('rxLast', this.rxLast);
    this.held = a.num('held', this.held);
    this.seen = a.bool('seen', this.seen);
    this.rtsWord = a.bool('rtsWord', this.rtsWord);
    this.rtsWait = a.bool('rtsWait', this.rtsWait);
    this.armed = a.bool('armed', this.armed);
    this.idleBit = a.num('idleBit', this.idleBit);
    this.lowFrom = a.num('lowFrom', this.lowFrom);
    this.lowTo = a.num('lowTo', this.lowTo);
    this.brk = a.bool('brk', this.brk);
    this.linOk = a.bool('linOk', this.linOk);
    this.rxLin = a.bool('rxLin', this.rxLin);
    this.ctsNetId = a.num('ctsNetId', this.ctsNetId);
    this.ctsScanNs = a.num('ctsScanNs', this.ctsScanNs);
    this.ctsLevel = a.u8('ctsLevel', this.ctsLevel);
    this.irqHigh = a.bool('irqHigh', this.irqHigh);
    this.txReq = a.bool('txReq', this.txReq);
    this.rxReq = a.bool('rxReq', this.rxReq);
    this.remap = a.u8('remap', this.remap);
    this.setRate(this.brr); // derived
    // the levels of the pins are restored with the GPIO ports; events with the scheduler
  }
}
