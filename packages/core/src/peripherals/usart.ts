// USART1 (TRM chapter 12; ZADANI.md §6.4, §8.2). Registers (APB2, 0x40013800): STATR +0 (reset 0xC0), DATAR +4,
// BRR +8, CTLR1 +0xC, CTLR2 +0x10, CTLR3 +0x14, GPR +0x18.
//
// Pins (AFIO_PCFR1 USART1_RM1 bit 21, USART1_RM bit 2; TRM 7.3.2.1): remap 0 TX PD5 / RX PD6, 1 PD0 / PD1, 2 PD6 / PD5,
// 3 PC0 / PC1. The TX pin is driven as an alternate function (`Gpio.setAfLevel`, idle high); the RX pin is READ from its net,
// whatever the GPIO mode of the pin is (a TX pin of the same chip on the same net gives a loop-back).
//
// TRANSMITTER (events of the chip scheduler, one per bit change): the baud rate generator divides PCLK2 = HCLK by BRR
// (DIV_Mantissa · 16 + DIV_Fraction): one bit lasts exactly BRR HCLK cycles (TRM 12.3: baud = fPCLK / (16 · USARTDIV)).
// A frame is start (0), the word (8 or 9 bits, LSB first, the parity bit is the last bit of the word when PCE), the stop bits
// (STOP: 1, 0.5, 2, 1.5). A write to DATAR while the shifter is idle starts the frame 1 cycle later (A-039), while it is busy
// the byte waits in the transmit data register and starts at the end of the frame. TXE, TC as in the TRM.
//
// RECEIVER (A-017; decoded from the HISTORY of the RX net, ZADANI.md §6.4): see `docs/USART.md`. The start bit is the first
// falling edge of the net after the receiver was enabled (found in the history like EXTI does, exact time). From it the
// receiver samples the line at 3 instants per bit, 8/16, 9/16 and 10/16 of the bit (majority decides, disagreement sets NE;
// TRM 12.3 states the tolerance), in ITS OWN HCLK cycles: a sender with another clock drifts away naturally. The frame is
// complete at the stop bit sample: RXNE (or ORE when RXNE was still set), FE, NE, PE are set then. IDLE is set one frame
// time (10 or 11 bit times) after the end of the last stop bit if no start bit came meanwhile, and only after a frame was received.
//
// Interrupt (IRQ 32): level = TXE·TXEIE | TC·TCIE | (RXNE | ORE)·RXNEIE | IDLE·IDLEIE | PE·PEIE | LBD·LBDIE | (FE|NE|ORE)·EIE·DMAR;
// asserted again after `mret` while it stays set.
//
// Not emulated (warning `W-USART`): synchronous mode (CK), LIN break generation by SBK with LINEN, smart card, IrDA,
// hardware flow control (CTS/RTS), single-wire half duplex, receiver wake-up (RWU/WAKE address mark: RXNE is set).
import { BusStatus } from '../bus/bus';
import type { Bus } from '../bus/bus';
import { Peripheral32 } from '../bus/peripheral';
import type { Net } from '../nets/netset';
import type { SensitiveInput, SensitiveSource } from '../nets/sensitive';
import { EventKind, Irq } from './context';
import type { ChipContext } from './context';
import type { Afio } from './afio';
import type { Gpio, PortName } from './gpio';
import type { Pfic } from './pfic';
import type { Dma } from './dma';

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
const RE = 1 << 2;
const TE = 1 << 3;
const IDLEIE = 1 << 4;
const RXNEIE = 1 << 5;
const TCIE = 1 << 6;
const TXEIE = 1 << 7;
const PEIE = 1 << 8;
const PS = 1 << 9;
const PCE = 1 << 10;
const M9 = 1 << 12;
const UE = 1 << 13;
// CTLR2 (12.10.5)
const LBDIE = 1 << 6;
const LBDL = 1 << 5;
const LINEN = 1 << 14;
// CTLR3 (12.10.6)
const EIE = 1;
const HDSEL = 1 << 3;
const SCEN = 1 << 5;
const DMAR = 1 << 6;
const DMAT = 1 << 7;
const CTSE = 1 << 9;
const RTSE = 1 << 8;
const IREN = 1 << 1;

/** Pins by remap: TX and RX (TRM 7.3.2.1). */
const TX_PINS: ReadonlyArray<readonly [PortName, number]> = [['D', 5], ['D', 0], ['D', 6], ['C', 0]];
const RX_PINS: ReadonlyArray<readonly [PortName, number]> = [['D', 6], ['D', 1], ['D', 5], ['C', 1]];
/** The highest HCLK the lookahead is computed for (a lower bound of a duration in ns uses the fastest clock, 48 MHz + HSI tolerance). */
const MAX_HCLK_HZ = 50_000_000;

const enum Rx {
  OFF = 0,
  /** Looking for a falling edge; the idle window may be open. */
  WAIT = 1,
  /** A start bit was found; the frame is decoded at the stop bit sample. */
  FRAME = 2,
}

export interface UsartState {
  statr: number;
  datar: number;
  tdr: number;
  brr: number;
  ctlr1: number;
  ctlr2: number;
  ctlr3: number;
  gpr: number;
  srRead: boolean;
  // transmitter
  txBusy: boolean;
  txBits: number[];
  txStart: number;
  txBrr: number;
  txEnd: number;
  txPending: boolean;
  // receiver
  rxMode: number;
  scanNs: number;
  level: number;
  netId: number;
  frameStart: number;
  frameBrr: number;
  idleArmed: boolean;
  idleDeadlineNs: number;
  irqHigh: boolean;
  remap: number;
}

export class Usart extends Peripheral32 implements SensitiveSource {
  readonly name = 'USART1';
  readonly base = 0x40013800;
  readonly size = 0x400;

  private statr = STATR_RESET;
  private datar = 0; // receive data register (read side)
  private tdr = 0; // transmit data register (write side)
  private brr = 0;
  private ctlr1 = 0;
  private ctlr2 = 0;
  private ctlr3 = 0;
  private gpr = 0;
  /** STATR was read since the error flags were set: the next DATAR read clears them (TRM 12.10.1). */
  private srRead = false;

  private txBusy = false;
  /** Levels of the frame being transmitted (start, word, stop; the stop part is one entry of the bit list). */
  private txBits: number[] = [];
  private txStart = 0;
  private txBrr = 0;
  private txEnd = 0;
  /** The byte in `tdr` waits for the shifter. */
  private txPending = false;

  private rxMode: number = Rx.OFF;
  /** The history of the RX net before this time has been examined; `level` is the level before it. */
  private scanNs = 0;
  private level = 1;
  private netId = -1;
  private frameStart = 0;
  private frameBrr = 0;
  private idleArmed = false;
  private idleDeadlineNs = Infinity;
  private irqHigh = false;
  private remap = 0;
  /** The DMA controller (channel 4 = USART1_TX, channel 5 = USART1_RX, TRM table 8-2); set by the machine. */
  dma: Dma | null = null;

  constructor(
    private readonly ctx: ChipContext,
    private readonly pfic: Pfic,
    private readonly afio: Afio,
    private readonly ports: Readonly<Record<PortName, Gpio>>,
    private readonly apb2enr: () => number,
  ) {
    super();
    const s = ctx.sched;
    s.setHandler(EventKind.USART_TX_BIT, (cycle, bit) => this.onTxBit(cycle, bit));
    s.setHandler(EventKind.USART_TX_END, (cycle) => this.onTxEnd(cycle));
    s.setHandler(EventKind.USART_RX_PLAN, (cycle) => this.onRxPlan(cycle));
    s.setHandler(EventKind.USART_RX_DONE, (cycle) => this.onRxDone(cycle));
    s.setHandler(EventKind.USART_RX_FLAG, (_cycle, _t, mask) => this.setFlags(mask));
    afio.listeners.push(() => this.applyRemap());
  }

  // ------------------------------------------------------------------ pins

  private rxNet(): Net | null {
    const [port, pin] = RX_PINS[this.remap]!;
    return this.ctx.nets.pinNet(this.ctx.index, `P${port}${pin}`);
  }

  private txPin(): readonly [PortName, number] {
    return TX_PINS[this.remap]!;
  }

  /** The TX pin of the current mapping idles high; the pin of the previous mapping is released. */
  private drive(level: 0 | 1 | -1, timeNs?: number, remap = this.remap): void {
    const [port, pin] = TX_PINS[remap]!;
    this.ports[port].setAfLevel(pin, level, timeNs);
  }

  private applyRemap(): void {
    const remap = this.afio.usart1Remap;
    if (remap === this.remap) return;
    this.advanceRxToNow();
    this.drive(-1, undefined, this.remap);
    this.remap = remap;
    this.drive(this.txBusy ? (this.currentTxLevel() as 0 | 1) : 1);
    this.rearm();
  }

  private currentTxLevel(): number {
    return this.ports[this.txPin()[0]].afLevelOf(this.txPin()[1]);
  }

  // ----------------------------------------------------------- frame format

  /** Bits of the word: 8, or 9 with M (the parity bit is the last bit of the word, TRM 12.2). */
  private wordBits(): number {
    return (this.ctlr1 & M9) !== 0 ? 9 : 8;
  }

  /** Duration of the stop bits in half bit times (STOP: 00 → 1, 01 → 0.5, 10 → 2, 11 → 1.5 bits). */
  private stopHalves(): number {
    return [2, 1, 4, 3][(this.ctlr2 >>> 12) & 3]!;
  }

  private enabled(): boolean {
    return (this.ctlr1 & UE) !== 0;
  }

  private unsupported(what: string): void {
    this.ctx.warn('W-USART', `USART1: ${what} is not emulated`);
  }

  // ------------------------------------------------------------ transmitter

  private writeData(v: number): void {
    if (!this.enabled() || (this.ctlr1 & TE) === 0) {
      this.ctx.warn('W-USART', 'USART1: DATAR written while the transmitter is not enabled (UE, TE): ignored');
      return;
    }
    if (this.brr === 0) {
      this.ctx.warn('W-USART', 'USART1: BRR = 0: the baud rate generator does not run, nothing is sent');
      return;
    }
    this.tdr = v & 0x1ff;
    this.statr &= ~(TXE | TC); // TXE: data waits; TC: cleared by writing DATAR (TRM 12.10.1)
    this.txPending = true;
    this.updateIrq();
    if (!this.txBusy) this.startFrame(this.ctx.cpu.cycles + 1); // idle shifter: the frame starts a cycle later (A-039)
  }

  /** Move the byte of the transmit data register into the shifter and begin the frame at cycle `at`. */
  private startFrame(at: number): void {
    const sched = this.ctx.sched;
    const word = this.wordBits();
    const parityBit = (this.ctlr1 & PCE) !== 0;
    const dataBits = parityBit ? word - 1 : word;
    const value = this.tdr & ((1 << dataBits) - 1);
    const bits: number[] = [0];
    let ones = 0;
    for (let i = 0; i < dataBits; i++) {
      const b = (value >>> i) & 1;
      ones += b;
      bits.push(b);
    }
    if (parityBit) bits.push(((this.ctlr1 & PS) !== 0 ? ones + 1 : ones) & 1); // PS = 0 even: the parity bit makes the number of ones even
    if ((this.ctlr1 & SBK) !== 0) {
      // break: the whole word low (TRM 12.2), SBK is cleared by hardware at the stop bit
      for (let i = 1; i < bits.length; i++) bits[i] = 0;
      this.ctlr1 &= ~SBK;
    }
    bits.push(1); // stop bits
    this.txBits = bits;
    this.txBrr = this.brr;
    this.txStart = at;
    this.txBusy = true;
    this.txPending = false;
    // the stop part lasts stopHalves / 2 bit times
    const stopCycles = Math.floor((this.txBrr * this.stopHalves()) / 2);
    this.txEnd = at + (bits.length - 1) * this.txBrr + stopCycles;
    for (let i = 0; i < bits.length; i++) sched.schedule(at + i * this.txBrr, EventKind.USART_TX_BIT, i);
    sched.schedule(this.txEnd, EventKind.USART_TX_END);
  }

  private onTxBit(cycle: number, bit: number): void {
    if (bit === 0) {
      this.statr |= TXE; // the byte has moved from the transmit data register into the shifter
      this.updateIrq();
    }
    this.drive(this.txBits[bit] as 0 | 1, this.ctx.time.timeOf(cycle));
  }

  private onTxEnd(cycle: number): void {
    this.txBusy = false;
    if (this.txPending) {
      this.startFrame(cycle); // the next byte follows without a gap
      return;
    }
    this.statr |= TC; // frame complete and TXE (TRM 12.10.1)
    this.updateIrq();
  }

  // --------------------------------------------------------------- receiver

  /** The receiver runs when the USART and the receiver are enabled and the baud rate generator has a value. */
  private rxActive(): boolean {
    return this.enabled() && (this.ctlr1 & RE) !== 0 && this.brr !== 0;
  }

  /** (Re)start the receiver after a change of the configuration; edges before this instant are not frames. */
  private rearm(): void {
    const ctx = this.ctx;
    ctx.sched.cancel(EventKind.USART_RX_PLAN);
    if (!this.rxActive()) {
      if (this.rxMode === Rx.FRAME) ctx.sched.cancel(EventKind.USART_RX_DONE);
      this.rxMode = Rx.OFF;
      this.netId = -1;
      return;
    }
    if (this.rxMode === Rx.FRAME) return; // a frame in progress is finished first
    const net = this.rxNet()!;
    if (this.rxMode === Rx.OFF || this.netId !== net.id) {
      const t = ctx.keyTimeNs();
      this.rxMode = Rx.WAIT;
      this.netId = net.id;
      this.scanNs = t;
      this.level = ctx.nets.levelBefore(net, t);
      this.idleArmed = false;
      this.idleDeadlineNs = Infinity;
    }
    this.planRx();
  }

  private advanceRxToNow(): void {
    if (this.rxMode === Rx.WAIT) this.advanceRx(this.ctx.keyTimeNs());
  }

  /** Schedule the next look at the history (like EXTI: the next known change, or the end of the covered range). */
  private planRx(): void {
    const ctx = this.ctx;
    ctx.sched.cancel(EventKind.USART_RX_PLAN);
    if (this.rxMode !== Rx.WAIT) return;
    const net = this.rxNet()!;
    const known = ctx.nets.nextChange(net, this.scanNs);
    const covered = ctx.nets.coveredUntil(net, ctx.index);
    const deadline = this.idleDeadlineNs;
    if (deadline < known && deadline <= covered) {
      // the idle window ends before anything can happen on the line: look exactly at its end (the flag belongs to that instant)
      ctx.sched.schedule(ctx.time.firstCycleAtOrAfter(deadline), EventKind.USART_RX_PLAN);
      return;
    }
    const want = known < covered ? known : covered;
    if (want === Infinity) return;
    const cycle = ctx.time.firstCycleAtOrAfter(want) + 1;
    // waiting for coverage that cannot arrive during this run: the next run looks again (`onRunStart`), see EXTI
    if (known >= covered && cycle <= ctx.cpu.cycles) return;
    ctx.sched.schedule(cycle, EventKind.USART_RX_PLAN);
  }

  /** Earliest change of the RX net that is in the history but has not been examined yet (see `Exti.unscannedNs`). */
  unscannedNs(): number {
    if (this.rxMode !== Rx.WAIT) return Infinity;
    const c = this.ctx.nets.nextChange(this.rxNet()!, this.scanNs);
    const edge = c === Infinity ? Infinity : this.ctx.time.timeOf(this.ctx.time.firstCycleAtOrAfter(c) + 1);
    // the end of the idle window is a deadline of the receiver itself (IDLE, §6.4 pravidlo 2)
    return this.idleDeadlineNs < edge ? this.idleDeadlineNs : edge;
  }

  private onRxPlan(cycle: number): void {
    this.advanceRx(this.ctx.time.timeOf(cycle));
    this.planRx();
  }

  /** The chip's own TX pin (loop-back) or the clock changed what the receiver sees: look again. */
  onLocalChange(): void {
    if (this.rxMode === Rx.WAIT) {
      this.advanceRx(this.ctx.keyTimeNs());
      this.planRx();
    }
  }

  /** At a cut of the board the histories are final up to `toNs`: look at all of it, drop the planned look (see `Exti.settle`). */
  settle(toNs: number): void {
    this.ctx.sched.cancel(EventKind.USART_RX_PLAN);
    if (this.rxMode === Rx.WAIT) this.advanceRx(toNs, false);
  }

  onClockChange(): void {
    if (this.rxMode === Rx.WAIT) this.planRx();
  }

  onRunStart(): void {
    if (this.rxMode === Rx.WAIT) this.planRx();
  }

  /**
   * Examine the history of the RX net up to `toNs` (exclusive): the idle window may end (IDLE), or a falling edge starts a
   * frame. Everything before `toNs` is final (the chip has executed all instructions that start before it).
   */
  private advanceRx(toNs: number, clamp = true): void {
    const ctx = this.ctx;
    if (this.rxMode !== Rx.WAIT) return;
    const net = this.rxNet()!;
    // never look beyond the range in which the other drivers' histories are complete (§6.4 pravidlo 4)
    const covered = ctx.nets.coveredUntil(net, ctx.index);
    if (clamp && covered < toNs) toNs = covered;
    if (toNs <= this.scanNs) return;
    let edge = Infinity;
    const end = ctx.nets.levelChanges(net, this.scanNs, toNs, this.level as 0 | 1, (te, lv) => {
      if (lv === 0 && edge === Infinity) edge = te;
    });
    // IDLE: the line stayed high for a whole frame after the last stop bit (no falling edge before the deadline)
    const deadline = this.idleDeadlineNs;
    if (deadline <= toNs && deadline < edge) {
      ctx.sched.schedule(ctx.time.firstCycleAtOrAfter(deadline), EventKind.USART_RX_FLAG, 0, IDLE);
      this.idleDeadlineNs = Infinity;
      this.idleArmed = false;
    }
    if (edge < Infinity) {
      // a falling edge: the start bit (TRM 12.2: the receiver "starts detecting the start bit on the RX pin")
      this.idleDeadlineNs = Infinity;
      this.idleArmed = false;
      this.beginFrame(edge);
      return;
    }
    this.level = end;
    this.scanNs = toNs;
  }

  /** Samples of bit `k`: cycle = start + ⌊(16 k + j) · BRR / 16⌋ for j = 8, 9, 10 (the receiver's own clock). */
  private sampleCycle(startCycle: number, brr: number, k: number, j: number): number {
    return startCycle + Math.floor(((16 * k + j) * brr) / 16);
  }

  private beginFrame(edgeNs: number): void {
    const ctx = this.ctx;
    this.rxMode = Rx.FRAME;
    this.frameBrr = this.brr;
    this.frameStart = ctx.time.firstCycleAtOrAfter(edgeNs);
    // the frame is decoded when its stop bit has been sampled: after 1 start + word bits, at 9/16 of the next bit
    const stopBit = 1 + this.wordBits();
    const doneCycle = this.sampleCycle(this.frameStart, this.frameBrr, stopBit, 10);
    ctx.sched.schedule(doneCycle, EventKind.USART_RX_DONE);
  }

  /** Majority of the three samples of bit `k` (value, and whether they disagree). */
  private sampleBit(net: Net, k: number): { v: number; noise: boolean } {
    const ctx = this.ctx;
    let ones = 0;
    for (let j = 8; j <= 10; j++) {
      const t = ctx.time.timeOf(this.sampleCycle(this.frameStart, this.frameBrr, k, j));
      // a read behind everything at time t (the receiver samples; changes at t are seen)
      ones += ctx.nets.read(net, t, ctx.index, ctx.netSeq.value) & 1;
    }
    return { v: ones >= 2 ? 1 : 0, noise: ones === 1 || ones === 2 };
  }

  private onRxDone(cycle: number): void {
    const ctx = this.ctx;
    const net = this.rxNet()!;
    const word = this.wordBits();
    // start bit: it must be low at its samples, else the "edge" was a glitch and the search goes on
    const start = this.sampleBit(net, 0);
    const stopSampleNs = ctx.time.timeOf(cycle);
    if (start.v === 1) {
      this.rxMode = Rx.WAIT;
      this.scanNs = ctx.time.timeOf(this.sampleCycle(this.frameStart, this.frameBrr, 0, 8));
      this.level = ctx.nets.levelBefore(net, this.scanNs);
      this.planRx();
      return;
    }
    let value = 0;
    let noise = start.noise;
    let ones = 0;
    for (let i = 0; i < word; i++) {
      const b = this.sampleBit(net, 1 + i);
      if (b.noise) noise = true;
      value |= b.v << i;
      ones += b.v;
    }
    const stop = this.sampleBit(net, 1 + word);
    if (stop.noise) noise = true;
    let flags = 0;
    if (noise) flags |= NE;
    if (stop.v === 0) flags |= FE;
    if ((this.ctlr1 & PCE) !== 0) {
      // the parity bit is part of the word: PS = 0 even → the number of ones in the whole word must be even
      const odd = (this.ctlr1 & PS) !== 0;
      if (((ones & 1) === 1) !== odd) flags |= PE;
    }
    const data = (this.ctlr1 & PCE) !== 0 ? value & ((1 << (word - 1)) - 1) : value;
    if ((this.statr & RXNE) !== 0) flags |= ORE; // the data register keeps its content, the new byte is lost
    else {
      this.datar = data;
      flags |= RXNE;
    }
    if (stop.v === 0 && value === 0 && (this.ctlr2 & LINEN) !== 0) flags |= LBD;
    this.setFlags(flags);
    // the receiver is free again; the idle window opens at the end of the stop bit
    const stopEnd = this.frameStart + Math.floor((this.frameBrr * (2 * (1 + word) + this.stopHalves())) / 2);
    const idleBits = word + 2; // 10 bit times (11 with M)
    this.idleArmed = true;
    this.idleDeadlineNs = ctx.time.timeOf(stopEnd + idleBits * this.frameBrr);
    this.rxMode = Rx.WAIT;
    this.scanNs = stopSampleNs;
    this.level = ctx.nets.levelBefore(net, stopSampleNs);
    this.planRx();
    // `stopEnd` may lie behind the chip's time: the deadline is simply later than the scan start
  }

  private setFlags(mask: number): void {
    this.statr |= mask;
    if ((mask & ERR_FLAGS) !== 0) this.srRead = false;
    this.updateIrq();
  }

  // ------------------------------------------------------------- interrupt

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
      ((s & (FE | NE | ORE)) !== 0 && (this.ctlr3 & EIE) !== 0 && (this.ctlr3 & DMAR) !== 0)
    );
  }

  /** DMA request of the transmitter: TXE with DMAT (TRM 12.3, table 8-2: DMA channel 4). */
  dmaTxLevel(): boolean {
    return (this.ctlr3 & DMAT) !== 0 && (this.statr & TXE) !== 0 && this.enabled() && (this.ctlr1 & TE) !== 0;
  }

  /** DMA request of the receiver: RXNE with DMAR (DMA channel 5). */
  dmaRxLevel(): boolean {
    return (this.ctlr3 & DMAR) !== 0 && (this.statr & RXNE) !== 0;
  }

  private updateIrq(): void {
    this.dma?.poke();
    const h = this.irqLevel();
    if (h && !this.irqHigh) this.pfic.setPending(Irq.USART1);
    this.irqHigh = h;
  }

  /** `mret` left interrupt `irq`: a flag that is still set requests it again (level-sensitive). */
  onInterruptReturn(irq: number): void {
    if (irq !== Irq.USART1) return;
    this.irqHigh = false;
    this.updateIrq();
  }

  // -------------------------------------------------- sensitive input, lookahead

  /**
   * The RX net as a sensitive input and its semantic lookahead as a function of the state (docs/USART.md):
   *  - receiver off: none;
   *  - no asynchronous consumer of any receiver flag (RXNEIE, PEIE, IDLEIE, LBDIE, EIE with DMAR): a change of the line is
   *    seen only by CPU reads of STATR / DATAR (§6.4 pravidlo 1): lookahead ∞;
   *  - a frame is being received: nothing happens before its stop bit sample (`notBeforeNs`), afterwards at once (0);
   *  - waiting for a start bit: an edge makes RXNE (and ORE, FE, NE, PE) after `1 + word` bit times (LBD of LIN mode after
   *    10 / 11 low bits, later), so that is the lookahead; with IDLEIE and an open idle window the ABSENCE of an edge sets IDLE
   *    at the deadline: a second entry with `notBeforeNs` = deadline.
   */
  sensitiveInputs(): readonly SensitiveInput[] {
    if (!this.rxActive() || this.rxMode === Rx.OFF) return [];
    const net = this.rxNet()!;
    const c1 = this.ctlr1;
    const asyncData = (c1 & (RXNEIE | PEIE)) !== 0 || (this.ctlr3 & DMAR) !== 0;
    const asyncIdle = (c1 & IDLEIE) !== 0;
    const asyncLbd = (this.ctlr2 & LBDIE) !== 0 && (this.ctlr2 & LINEN) !== 0;
    const out: SensitiveInput[] = [];
    if (!asyncData && !asyncIdle && !asyncLbd) return [{ netId: net.id, source: 'USART1.RX', lookaheadNs: Infinity, notBeforeNs: 0 }];
    if (this.rxMode === Rx.FRAME) {
      const word = this.wordBits();
      const done = this.sampleCycle(this.frameStart, this.frameBrr, 1 + word, 10);
      out.push({ netId: net.id, source: 'USART1.RX', lookaheadNs: 0, notBeforeNs: this.ctx.time.timeOf(done) });
      return out;
    }
    // waiting for a start bit
    if (asyncData || asyncLbd) {
      const bits = asyncLbd && !asyncData ? ((this.ctlr2 & LBDL) !== 0 ? 11 : 10) : 1 + this.wordBits();
      out.push({ netId: net.id, source: 'USART1.RX', lookaheadNs: Math.floor((bits * this.brr * 1e9) / MAX_HCLK_HZ), notBeforeNs: 0 });
    }
    if (asyncIdle) {
      // an edge also cancels the idle window: without an open window IDLE needs a frame first (→ the entry above or ∞)
      if (this.idleArmed) out.push({ netId: net.id, source: 'USART1.RX.IDLE', lookaheadNs: 0, notBeforeNs: this.idleDeadlineNs });
      else if (out.length === 0) out.push({ netId: net.id, source: 'USART1.RX', lookaheadNs: Math.floor(((1 + this.wordBits()) * this.brr * 1e9) / MAX_HCLK_HZ), notBeforeNs: 0 });
    }
    return out;
  }

  // ------------------------------------------------------------------ bus

  /**
   * Interruptible read (§5.4, §6.4 pravidlo 1): STATR and DATAR depend on the receiver, which decodes the RX net up to the
   * chip's time; when another driver of that net is behind, the read has to wait.
   */
  syncCheck(offset: number, _width: number, bus: Bus): boolean {
    if ((offset & ~3) > 4 || !this.rxActive()) return false;
    const net = this.rxNet();
    if (net === null) return false;
    const ctx = this.ctx;
    if (ctx.nets.firstInvalid(net, ctx.keyTimeNs(), ctx.index, ctx.netSeq.value) !== null) {
      bus.syncNetId = net.id;
      bus.syncTimeNs = ctx.keyTimeNs();
      return true;
    }
    return false;
  }

  private checkClock(): void {
    if ((this.apb2enr() & (1 << 14)) !== 0) return; // USART1EN (TRM 3.4.7)
    this.ctx.warn('W-CLK', 'USART1 accessed while its clock is disabled (RCC_APB2PCENR.USART1EN)');
    if (this.ctx.strict) this.ctx.bus.status = BusStatus.FAULT;
  }

  peek32(off: number): number {
    switch (off & ~3) {
      case 0x00: return this.statr;
      case 0x04: return this.datar;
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
    switch (off & ~3) {
      case 0x00:
        if ((this.statr & ERR_FLAGS) !== 0) this.srRead = true; // the first half of the clearing sequence
        return this.statr;
      case 0x04: {
        const v = this.datar;
        this.statr &= ~RXNE;
        if (this.srRead) {
          this.statr &= ~ERR_FLAGS; // the second half: read STATR, then read DATAR (TRM 12.10.1)
          this.srRead = false;
        }
        this.updateIrq();
        return v;
      }
      default:
        return this.peek32(off);
    }
  }

  write32(off: number, value: number): void {
    this.checkClock();
    const v = value >>> 0;
    switch (off & ~3) {
      case 0x00: {
        // CTS, LBD, TC and RXNE are cleared by writing 0 (RW0); TXE and the error flags are read-only
        const keep = (v & (CTS | LBD | TC | RXNE)) | ~(CTS | LBD | TC | RXNE);
        this.statr &= keep;
        this.updateIrq();
        break;
      }
      case 0x04:
        this.writeData(v);
        break;
      case 0x08:
        this.advanceRxToNow();
        this.brr = v & 0xffff;
        this.rearm();
        break;
      case 0x0c: {
        this.advanceRxToNow();
        const old = this.ctlr1;
        this.ctlr1 = v & 0x3fff;
        if ((this.ctlr1 & UE) === 0 && (old & UE) !== 0) {
          // switching the USART off stops what it does after the current byte; the flags return to their reset state
          this.statr = (this.statr & ~(RXNE | ERR_FLAGS)) | STATR_RESET;
        }
        if ((this.ctlr1 & (RE | UE)) !== (old & (RE | UE))) this.rearm();
        if ((this.ctlr1 & SBK) !== 0 && (old & SBK) === 0 && this.enabled() && (this.ctlr1 & TE) !== 0 && this.brr !== 0 && !this.txBusy) {
          // send break: a frame of zeros without a data write (TRM 12.10.4 SBK)
          this.tdr = 0;
          this.statr &= ~TC;
          this.startFrame(this.ctx.cpu.cycles + 1);
        }
        this.updateIrq();
        break;
      }
      case 0x10:
        this.ctlr2 = v & 0x7fff;
        if ((v & LINEN) !== 0) this.unsupported('LIN mode (break generation)');
        if ((v & (1 << 11)) !== 0) this.unsupported('synchronous mode (CK)');
        this.updateIrq();
        break;
      case 0x14:
        this.ctlr3 = v & 0x7ff;
        if ((v & (HDSEL | SCEN | IREN | CTSE | RTSE)) !== 0) this.unsupported('single-wire, smart card, IrDA or hardware flow control');
        this.updateIrq();
        break;
      case 0x18:
        this.gpr = v & 0xffff;
        break;
      default:
        break;
    }
  }

  reset(): void {
    this.drive(-1);
    this.ctx.sched.cancel(EventKind.USART_TX_BIT);
    this.ctx.sched.cancel(EventKind.USART_TX_END);
    this.ctx.sched.cancel(EventKind.USART_RX_PLAN);
    this.ctx.sched.cancel(EventKind.USART_RX_DONE);
    this.ctx.sched.cancel(EventKind.USART_RX_FLAG);
    this.statr = STATR_RESET;
    this.datar = 0;
    this.tdr = 0;
    this.brr = 0;
    this.ctlr1 = this.ctlr2 = this.ctlr3 = this.gpr = 0;
    this.srRead = false;
    this.txBusy = false;
    this.txPending = false;
    this.txBits = [];
    this.rxMode = Rx.OFF;
    this.netId = -1;
    this.idleArmed = false;
    this.idleDeadlineNs = Infinity;
    this.irqHigh = false;
    this.remap = 0;
    this.drive(1); // the TX pin idles high
  }

  saveState(): UsartState {
    return {
      statr: this.statr,
      datar: this.datar,
      tdr: this.tdr,
      brr: this.brr,
      ctlr1: this.ctlr1,
      ctlr2: this.ctlr2,
      ctlr3: this.ctlr3,
      gpr: this.gpr,
      srRead: this.srRead,
      txBusy: this.txBusy,
      txBits: [...this.txBits],
      txStart: this.txStart,
      txBrr: this.txBrr,
      txEnd: this.txEnd,
      txPending: this.txPending,
      rxMode: this.rxMode,
      scanNs: this.scanNs,
      level: this.level,
      netId: this.netId,
      frameStart: this.frameStart,
      frameBrr: this.frameBrr,
      idleArmed: this.idleArmed,
      idleDeadlineNs: this.idleDeadlineNs === Infinity ? -1 : this.idleDeadlineNs,
      irqHigh: this.irqHigh,
      remap: this.remap,
    };
  }

  loadState(state: unknown): void {
    const s = state as UsartState;
    this.statr = s.statr;
    this.datar = s.datar;
    this.tdr = s.tdr;
    this.brr = s.brr;
    this.ctlr1 = s.ctlr1;
    this.ctlr2 = s.ctlr2;
    this.ctlr3 = s.ctlr3;
    this.gpr = s.gpr;
    this.srRead = s.srRead;
    this.txBusy = s.txBusy;
    this.txBits = [...s.txBits];
    this.txStart = s.txStart;
    this.txBrr = s.txBrr;
    this.txEnd = s.txEnd;
    this.txPending = s.txPending;
    this.rxMode = s.rxMode;
    this.scanNs = s.scanNs;
    this.level = s.level;
    this.netId = s.netId;
    this.frameStart = s.frameStart;
    this.frameBrr = s.frameBrr;
    this.idleArmed = s.idleArmed;
    this.idleDeadlineNs = s.idleDeadlineNs < 0 ? Infinity : s.idleDeadlineNs;
    this.irqHigh = s.irqHigh;
    this.remap = s.remap;
    // the GPIO state (alternate-function level of the TX pin) is restored with the GPIO ports; events with the scheduler
  }
}
