// SPI1 (ZADANI.md §8.5, M13; TRM chapter 14, registers 14.3; `SPI_TypeDef` ch32v003hw.h). Master and slave, CPOL / CPHA, 8 / 16 bits,
// NSS by hardware or software (SSM / SSI, SSOE), one-line bidirectional transmit (BIDIMODE + BIDIOE), CRC (CRCEN, CRCNEXT, CRCERR), the
// flags TXE, RXNE, BSY, OVR, MODF and the DMA requests (TRM table 8-2: SPI1_RX = channel 2, SPI1_TX = channel 3). The model follows the
// STM32F1 SPI (same registers); what the TRM leaves open is in docs/ASSUMPTIONS.md A-044.
//
// Pins (TRM 7.3.2.1, SPI1RM): 0 → NSS PC1, SCK PC5, MISO PC7, MOSI PC6; 1 → NSS PC0, the others the same.
//
//  - MASTER: a clock of its own (`SPI1_RUN`), SCK = PCLK / 2^(BR+1): an edge every 2^BR cycles. CPHA = 0: the first bit is on MOSI when
//    the word starts, the odd edges sample MISO (a read of the net, §6.4 pravidlo 1: the event waits for a lagging driver), the even edges
//    shift; CPHA = 1: the odd edges shift, the even edges sample. A word written while the shifter works follows without a gap.
//  - SLAVE: a receiver that looks at the history of SCK and NSS (§6.4 pravidlo 4, `SPI1_PLAN`); it samples MOSI at the sampling edges and
//    drives MISO a synchronizer delay after the shifting edges (`SPI1_RUN` actions). MISO is driven only while the slave is selected.
import { BusStatus } from '../bus/bus';
import type { Bus } from '../bus/bus';
import { Peripheral32 } from '../bus/peripheral';
import type { Net } from '../nets/netset';
import type { SensitiveInput, SensitiveSource } from '../nets/sensitive';
import { EventKind } from './context';
import type { ChipContext } from './context';
import type { Afio } from './afio';
import { AF_HIGH_Z, AfSource } from './gpio';
import type { PeriphDesc, Pin } from '../chips/chip';
import type { Pfic } from './pfic';
import type { Dma } from './dma';
import type { StateArchive } from '../snapshot/state';

// CTLR1 (TRM 14.3.1)
const CPHA = 1 << 0;
const CPOL = 1 << 1;
const MSTR = 1 << 2;
const SPE = 1 << 6;
const SSI = 1 << 8;
const SSM = 1 << 9;
const RXONLY = 1 << 10;
const DFF = 1 << 11;
const CRCNEXT = 1 << 12;
const CRCEN = 1 << 13;
const BIDIOE = 1 << 14;
const BIDIMODE = 1 << 15;
// CTLR2 (TRM 14.3.2)
const RXDMAEN = 1 << 0;
const TXDMAEN = 1 << 1;
const SSOE = 1 << 2;
const ERRIE = 1 << 5;
const RXNEIE = 1 << 6;
const TXEIE = 1 << 7;
// STATR (TRM 14.3.3)
const RXNE = 1 << 0;
const TXE = 1 << 1;
const CRCERR = 1 << 4;
const MODF = 1 << 5;
const OVR = 1 << 6;
const BSY = 1 << 7;

/** Signals by the numbers the code uses (`pin(k)`). */
const SIGNALS = ['NSS', 'SCK', 'MISO', 'MOSI'] as const;
const NSS = 0;
const SCK = 1;
const MISO = 2;
const MOSI = 3;

/** Cycles between an edge on SCK / NSS and the reaction of a slave (input synchronizer, A-044); the lookahead is 1 cycle at 50 MHz. */
const SYNC_CYCLES = 2;
const LOOKAHEAD_NS = Math.floor(1e9 / 50_000_000);

/** Payload of `SPI1_RUN`: kind in the low byte, argument above. */
const enum K {
  /** Master: SCK edge number `arg` (1 … 2·bits) of the word. */
  EDGE = 1,
  /** Slave: MISO = bit `arg` of the shift register (arg 255: release, high impedance). */
  MISO_BIT = 2,
  /** Slave: a received word (arg) goes to the data register. */
  RX_WORD = 3,
  /** Slave: the next word is loaded into the shift register (TXE), its MSB driven when CPHA = 0. */
  LOAD = 4,
}

export class Spi extends Peripheral32 implements SensitiveSource {
  readonly name: string;
  readonly base: number;
  readonly size: number;

  private ctlr1 = 0;
  private ctlr2 = 0;
  private statr = TXE;
  private crcpoly = 7;
  private rxcrc = 0;
  private txcrc = 0;
  private rxDr = 0;
  private txBuf = 0;
  private txFull = false;
  /** OVR / MODF clearing sequences: what the last read of STATR saw. */
  private srSeen = 0;

  // master shifter
  private mBusy = false;
  /** The master has sent a word since SPE was set (NSS is low from then on). */
  private begun = false;
  private mTx = 0;
  private mRx = 0;
  private mEdge = 0;
  private mBits = 8;
  /** The word being shifted is the CRC (CRCNEXT). */
  private mCrc = false;

  // slave
  private dOn = 0;
  private scanNs = 0;
  private sck = 0;
  private nss: 0 | 1 = 1;
  private sel = false;
  private sEdge = 0;
  private sTx = 0;
  private sRx = 0;
  private sBits = 8;
  private sLoaded = false;
  /** The receiver was just started: the levels at `scanNs` are not taken yet. */
  private dFresh = false;

  private irqHigh = false;
  private remap = 0;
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
    const s = ctx.sched;
    s.setHandler(EventKind.SPI1_RUN, (cycle, _t, p) => this.onRun(cycle, p & 0xff, p >>> 8));
    s.setHandler(EventKind.SPI1_PLAN, (cycle) => this.onPlan(cycle));
    // the master samples MISO at its sampling edges: the event waits for the other drivers of MISO (§6.4 pravidlo 1)
    s.setSyncCheck(EventKind.SPI1_RUN, (cycle, _t, p) => ((p & 0xff) === K.EDGE && this.isSampleEdge(p >>> 8) && this.receives() ? this.invalid(MISO, cycle) : false));
    afio.listeners.push(() => this.applyRemap());
  }

  // ------------------------------------------------------------------ pins

  private pin(k: number, remap = this.remap): Pin {
    return this.def.pins[SIGNALS[k]!]![remap]!;
  }
  private net(k: number): Net {
    const [p, i] = this.pin(k);
    return this.ctx.ports[p].inputNet(i);
  }
  private out(k: number, level: -1 | 0 | 1 | typeof AF_HIGH_Z, timeNs?: number): void {
    const [p, i] = this.pin(k);
    this.ctx.ports[p].setAfLevel(i, level, timeNs, AfSource.SPI);
  }
  /** Idle levels of the pins of a mapping: SCK at CPOL, MOSI low, MISO and NSS high impedance (−1: give the pins up). */
  private claim(remap: number, on: boolean): void {
    // without its clock nothing of the peripheral reaches the pins (CH32V003, measured for NSS: GPIOPROBE z.silent; TIM1 and USART1 alike)
    const off = !this.afio.v00x && !this.ctx.clockOn(this.def);
    const idle = off ? ([AF_HIGH_Z, AF_HIGH_Z, AF_HIGH_Z, AF_HIGH_Z] as const) : ([AF_HIGH_Z, (this.ctlr1 & CPOL) !== 0 ? 1 : 0, AF_HIGH_Z, 0] as const);
    for (let k = 0; k < 4; k++) {
      const [p, i] = this.pin(k, remap);
      this.ctx.ports[p].setAfIdle(i, on ? idle[k]! : -1, undefined, AfSource.SPI);
    }
  }
  /** The clock enable bit in the RCC may have changed. */
  onClockGate(): void {
    if (!this.afio.v00x) this.claim(this.remap, true);
  }
  private applyRemap(): void {
    const remap = this.afio.mapping(this.def);
    if (remap === this.remap) return;
    if (this.mBusy || this.sel) this.ctx.warn('W-SPI', 'SPI1: the pins were remapped during a transfer');
    this.advanceToNow();
    for (let k = 0; k < 4; k++) this.out(k, -1);
    this.claim(this.remap, false);
    this.remap = remap;
    this.claim(remap, true);
    this.applyOutputs();
    this.rearm();
  }

  private level(k: number, t: number): 0 | 1 {
    return (this.ctx.nets.read(this.net(k), t, this.ctx.index, this.ctx.netSeq.value) & 1) as 0 | 1;
  }

  private invalid(k: number, cycle: number): boolean {
    const ctx = this.ctx;
    const t = ctx.time.timeOf(cycle);
    const net = this.net(k);
    if (ctx.nets.firstInvalid(net, t, ctx.index, ctx.netSeq.value) === null) return false;
    ctx.bus.syncNetId = net.id;
    ctx.bus.syncTimeNs = t;
    return true;
  }

  // ---------------------------------------------------------------- common

  private enabled(): boolean {
    return (this.ctlr1 & SPE) !== 0;
  }
  private master(): boolean {
    return this.enabled() && (this.ctlr1 & MSTR) !== 0;
  }
  private slave(): boolean {
    return this.enabled() && (this.ctlr1 & MSTR) === 0;
  }
  private bits(): number {
    return (this.ctlr1 & DFF) !== 0 ? 16 : 8;
  }
  /** Does this interface receive (two lines, or one line with the output off)? A one-line transmitter does not. */
  private receives(): boolean {
    return !((this.ctlr1 & BIDIMODE) !== 0 && (this.ctlr1 & BIDIOE) !== 0);
  }
  private isSampleEdge(k: number): boolean {
    return (this.ctlr1 & CPHA) === 0 ? (k & 1) === 1 : (k & 1) === 0;
  }
  private nowCycle(): number {
    const ctx = this.ctx;
    return ctx.busTimeNs !== null ? ctx.time.firstCycleAtOrAfter(ctx.busTimeNs) : ctx.cpu.cycles;
  }

  /** CRC of one word with the polynomial CRCR, MSB first (TRM 14.2.5; the STM32F1 CRC calculator). */
  private crc(crc: number, word: number, bits: number): number {
    const mask = bits === 16 ? 0xffff : 0xff;
    const poly = this.crcpoly & mask;
    for (let b = bits - 1; b >= 0; b--) {
      const fb = ((crc >>> (bits - 1)) ^ (word >>> b)) & 1;
      crc = (crc << 1) & mask;
      if (fb !== 0) crc ^= poly;
    }
    return crc;
  }

  /** The outputs the configuration asks for: the master drives SCK (CPOL), MOSI, NSS (SSOE); a slave MISO only while selected. */
  private applyOutputs(timeNs?: number): void {
    const m = this.master();
    this.out(SCK, m ? ((this.ctlr1 & CPOL) !== 0 ? 1 : 0) : -1, timeNs);
    if (!m) this.out(MOSI, -1, timeNs);
    // NSS of a master with SSOE: high, low from the first word until SPE is cleared (CH32V003, measured: GPIOPROBE nss); the CH32V00x low as soon as it is enabled (TRM 14.2.1, not measured)
    if (this.afio.v00x) this.out(NSS, m && (this.ctlr2 & SSOE) !== 0 ? 0 : -1, timeNs);
    else this.out(NSS, (this.ctlr1 & MSTR) === 0 || (this.ctlr2 & SSOE) === 0 ? -1 : m && this.begun ? 0 : 1, timeNs);
    if (!this.slave() || !this.sel) this.out(MISO, -1, timeNs);
  }

  // ---------------------------------------------------------------- master

  private startWord(cycle: number): void {
    const t = this.ctx.time.timeOf(cycle);
    this.mBits = this.bits();
    this.mCrc = (this.ctlr1 & (CRCEN | CRCNEXT)) === (CRCEN | CRCNEXT) && !this.txFull;
    if (this.mCrc) {
      this.mTx = this.txcrc;
      this.ctlr1 &= ~CRCNEXT;
    } else {
      this.mTx = this.txBuf;
      this.txFull = false;
      this.statr |= TXE;
      if ((this.ctlr1 & CRCEN) !== 0) this.txcrc = this.crc(this.txcrc, this.mTx, this.mBits);
    }
    this.mRx = 0;
    this.mEdge = 0;
    this.mBusy = true;
    if (!this.begun) { this.begun = true; this.applyOutputs(t); }
    if ((this.ctlr1 & CPHA) === 0) this.out(MOSI, ((this.mTx >>> (this.mBits - 1)) & 1) as 0 | 1, t);
    this.updateIrq();
    this.ctx.sched.schedule(cycle + this.halfCycles(), EventKind.SPI1_RUN, 0, K.EDGE | (1 << 8));
  }

  private halfCycles(): number {
    return 1 << ((this.ctlr1 >>> 3) & 7);
  }

  private onEdge(cycle: number, k: number): void {
    if (!this.master() || !this.mBusy) return;
    const t = this.ctx.time.timeOf(cycle);
    const cpol = (this.ctlr1 & CPOL) !== 0 ? 1 : 0;
    // edge k leaves SCK at the active level after odd edges, at the idle level after even ones
    this.out(SCK, ((k & 1) === 1 ? 1 - cpol : cpol) as 0 | 1, t);
    const n = this.mBits;
    if (this.isSampleEdge(k)) {
      if (this.receives()) this.mRx = ((this.mRx << 1) | this.level(MISO, t)) & (n === 16 ? 0xffff : 0xff);
    } else {
      const b = (this.ctlr1 & CPHA) === 0 ? k >>> 1 : (k - 1) >>> 1; // index of the bit from the MSB
      if (b < n) this.out(MOSI, ((this.mTx >>> (n - 1 - b)) & 1) as 0 | 1, t);
    }
    if (k < 2 * n) {
      this.ctx.sched.schedule(cycle + this.halfCycles(), EventKind.SPI1_RUN, 0, K.EDGE | ((k + 1) << 8));
      return;
    }
    // the word is done
    this.mBusy = false;
    if (this.receives()) this.received(this.mRx, n, this.mCrc);
    if (this.txFull || ((this.ctlr1 & (CRCEN | CRCNEXT)) === (CRCEN | CRCNEXT))) {
      this.startWord(cycle);
      return;
    }
    this.updateIrq();
  }

  /** A received word (master or slave): DATAR, RXNE, OVR, the CRC. */
  private received(word: number, bits: number, isCrc: boolean): void {
    if ((this.ctlr1 & CRCEN) !== 0) {
      if (isCrc) {
        if (word !== this.rxcrc) this.statr |= CRCERR;
      } else this.rxcrc = this.crc(this.rxcrc, word, bits);
    }
    if ((this.statr & RXNE) !== 0) this.statr |= OVR; // the new word is lost (TRM 14.2.7)
    else {
      this.rxDr = word;
      this.statr |= RXNE;
    }
    this.updateIrq();
  }

  // ----------------------------------------------------------------- slave

  /** Start / stop the receiver of the slave after a change of the configuration. */
  private rearm(): void {
    const ctx = this.ctx;
    if (!this.slave()) {
      ctx.sched.cancel(EventKind.SPI1_PLAN);
      if (this.dOn === 1) {
        this.dOn = 0;
        this.scanNs = 0;
        this.sEdge = 0;
        this.sel = false;
        this.out(MISO, -1);
      }
      return;
    }
    if (this.dOn === 0) {
      const t = ctx.keyTimeNs();
      this.dOn = 1;
      ctx.endSlice(); // SCK / NSS are sensitive inputs from now on
      this.scanNs = t;
      // the levels of SCK / NSS at this instant are taken when the history before it is complete (the first look, `advance`)
      this.dFresh = true;
      this.sEdge = 0;
      this.sBits = this.bits();
      this.sel = false;
    }
    this.plan();
  }

  private advanceToNow(): void {
    if (this.dOn === 1) this.advance(this.ctx.keyTimeNs());
  }

  private watched(): Net[] {
    return (this.ctlr1 & SSM) !== 0 ? [this.net(SCK)] : [this.net(SCK), this.net(NSS)];
  }

  private covered(): number {
    let m = Infinity;
    for (const n of this.watched()) m = Math.min(m, this.ctx.nets.coveredUntil(n, this.ctx.index));
    return m;
  }

  private known(): number {
    let m = Infinity;
    for (const n of this.watched()) m = Math.min(m, this.ctx.nets.nextChange(n, this.scanNs));
    return m;
  }

  private plan(): void {
    const ctx = this.ctx;
    ctx.sched.cancel(EventKind.SPI1_PLAN);
    if (this.dOn === 0) return;
    const known = this.known();
    const covered = this.covered();
    const want = known < covered ? known : covered;
    if (want === Infinity) return;
    const cycle = ctx.time.firstCycleAtOrAfter(want) + 1;
    if (known >= covered && cycle <= ctx.cpu.cycles) return;
    ctx.sched.schedule(cycle, EventKind.SPI1_PLAN);
  }

  private onPlan(cycle: number): void {
    this.advance(this.ctx.time.timeOf(cycle));
    this.plan();
  }

  unscannedNs(): number {
    if (this.dOn === 0) return Infinity;
    const c = this.known();
    return c === Infinity ? Infinity : this.ctx.time.timeOf(this.ctx.time.firstCycleAtOrAfter(c) + 1);
  }

  onLocalChange(): void {
    if (this.dOn === 1) {
      this.advance(this.ctx.keyTimeNs());
      this.plan();
    }
  }

  settle(toNs: number): void {
    this.ctx.sched.cancel(EventKind.SPI1_PLAN);
    if (this.dOn === 1) this.advance(toNs, false);
  }

  onClockChange(): void {
    if (this.dOn === 1) this.plan();
  }

  onRunStart(): void {
    if (this.dOn === 1) this.plan();
  }

  private advance(toNs: number, clamp = true): void {
    const ctx = this.ctx;
    if (this.dOn === 0) return;
    const covered = this.covered();
    if (clamp && covered < toNs) toNs = covered;
    if (toNs <= this.scanNs) return;
    const sck = this.net(SCK);
    const nss = this.net(NSS);
    const soft = (this.ctlr1 & SSM) !== 0;
    if (this.dFresh) {
      const t0 = this.scanNs;
      this.dFresh = false;
      this.sck = ctx.nets.levelBefore(sck, t0);
      this.nss = soft ? ((this.ctlr1 & SSI) !== 0 ? 1 : 0) : ctx.nets.levelBefore(nss, t0);
      if (this.nss === 0) {
        this.sel = true;
        this.select(t0);
      }
    }
    const keys: Array<[number, number, number]> = [];
    for (const n of this.watched()) ctx.nets.forEachChange(n, this.scanNs, toNs, (t, i, s) => keys.push([t, i, s]));
    keys.sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2]);
    for (const [t, i, s] of keys) this.lines(t, i, s, (ctx.nets.read(sck, t, i, s + 1) & 1) as 0 | 1, soft ? this.nss : ((ctx.nets.read(nss, t, i, s + 1) & 1) as 0 | 1));
    this.scanNs = toNs;
  }

  /** SCK and NSS have the levels `c` and `n` behind the key (t, i, s). */
  private lines(t: number, i: number, s: number, c: 0 | 1, n: 0 | 1): void {
    if (n !== this.nss) {
      this.nss = n;
      if (n === 0 && !this.sel) {
        this.sel = true;
        this.select(t);
      } else if (n === 1 && this.sel) {
        this.sel = false;
        this.sEdge = 0;
        this.act(t, K.MISO_BIT, 255);
      }
    }
    if (c !== this.sck) {
      this.sck = c;
      if (this.sel) this.slaveEdge(t, i, s);
    }
  }

  /** The clocks run again at `t` (the standby): what happened meanwhile was not seen, a level that is another one now is an edge. */
  onClockRestart(t: number): void {
    if (this.dOn === 0) return;
    const { nets } = this.ctx;
    if (this.dFresh) this.advance(t, false);
    else {
      this.scanNs = t;
      this.lines(t, -1, -1, nets.levelBefore(this.net(SCK), t), (this.ctlr1 & SSM) !== 0 ? this.nss : nets.levelBefore(this.net(NSS), t));
    }
    this.plan();
  }

  private act(t: number, kind: number, arg: number): void {
    const ctx = this.ctx;
    // A reaction may fall inside the instruction the chip executed when the edge came (the horizon stops the chip at the first instruction
    // that starts after edge + lookahead, lookahead < reaction): like every event inside an instruction it then runs right after it, with
    // its own cycle; the history of the pin gets its own time, and the chip's progress (the look it owed at the edge) covered it (§6.4).
    const cycle = ctx.time.firstCycleAtOrAfter(t) + SYNC_CYCLES;
    ctx.sched.schedule(cycle, EventKind.SPI1_RUN, 0, kind | (arg << 8));
  }

  /** The slave is selected (NSS low, or SSI = 0 with SSM): the first word is loaded. */
  private select(t: number): void {
    this.sEdge = 0;
    this.sRx = 0;
    this.sBits = this.bits();
    this.act(t, K.LOAD, 0);
  }

  private slaveEdge(t: number, i: number, s: number): void {
    const k = ++this.sEdge;
    const n = this.sBits;
    if (this.isSampleEdge(k)) {
      if (this.receives()) {
        const bit = this.ctx.nets.read(this.net(MOSI), t, i, s) & 1;
        this.sRx = ((this.sRx << 1) | bit) & (n === 16 ? 0xffff : 0xff);
      }
      const last = (this.ctlr1 & CPHA) === 0 ? k === 2 * n - 1 : k === 2 * n;
      if (last && this.receives()) this.act(t, K.RX_WORD, this.sRx);
    } else {
      const b = (this.ctlr1 & CPHA) === 0 ? k >>> 1 : (k - 1) >>> 1;
      if (b < n) this.act(t, K.MISO_BIT, n - 1 - b);
    }
    if (k === 2 * n) {
      this.sEdge = 0;
      this.sRx = 0;
      this.act(t, K.LOAD, 1);
    }
  }

  private onRun(cycle: number, kind: number, arg: number): void {
    const t = this.ctx.time.timeOf(cycle);
    switch (kind) {
      case K.EDGE:
        this.onEdge(cycle, arg);
        return;
      case K.MISO_BIT:
        if (arg === 255) this.out(MISO, AF_HIGH_Z, t);
        else if (this.slave() && this.sel && (this.ctlr1 & BIDIMODE) === 0) this.out(MISO, ((this.sTx >>> arg) & 1) as 0 | 1, t);
        return;
      case K.RX_WORD:
        this.received(arg, this.sBits, false);
        return;
      case K.LOAD:
        if (!this.slave() || !this.sel) return;
        this.loadSlave(t);
        return;
      default:
        return;
    }
  }

  /** The next word of a selected slave goes to the shift register (TXE); with CPHA = 0 its MSB appears on MISO. */
  private loadSlave(t?: number): void {
    const n = this.bits();
    if (this.txFull) {
      this.sTx = this.txBuf;
      this.txFull = false;
      this.statr |= TXE;
      this.sLoaded = true;
      if ((this.ctlr1 & CRCEN) !== 0) this.txcrc = this.crc(this.txcrc, this.sTx, n);
    } else {
      this.sLoaded = false; // nothing written: the shift register sends what it holds (A-044), a word written before the first edge is taken
    }
    if ((this.ctlr1 & CPHA) === 0 && (this.ctlr1 & BIDIMODE) === 0) this.out(MISO, ((this.sTx >>> (n - 1)) & 1) as 0 | 1, t);
    this.updateIrq();
  }

  // -------------------------------------------------------------- interrupt

  /** STATR with BSY: a master that shifts or has a word waiting, a selected slave inside a word (TRM 14.3.3). */
  private status(): number {
    const busy = this.master() ? this.mBusy || this.txFull : this.slave() && this.sel && (this.sEdge > 0 || this.txFull);
    return busy ? this.statr | BSY : this.statr & ~BSY;
  }

  private irqLevel(): boolean {
    const s = this.statr;
    const c2 = this.ctlr2;
    return ((s & TXE) !== 0 && (c2 & TXEIE) !== 0) || ((s & RXNE) !== 0 && (c2 & RXNEIE) !== 0) || ((s & (OVR | MODF | CRCERR)) !== 0 && (c2 & ERRIE) !== 0);
  }

  dmaTxLevel(): boolean {
    return (this.ctlr2 & TXDMAEN) !== 0 && (this.statr & TXE) !== 0 && this.enabled();
  }

  dmaRxLevel(): boolean {
    return (this.ctlr2 & RXDMAEN) !== 0 && (this.statr & RXNE) !== 0;
  }

  private updateIrq(): void {
    this.dma?.poke();
    const h = this.irqLevel();
    if (h && !this.irqHigh) this.pfic.setPending(this.def.irq['GLOBAL']!);
    this.irqHigh = h;
  }

  onInterruptReturn(irq: number): void {
    if (irq !== this.def.irq['GLOBAL']!) return;
    this.irqHigh = false;
    this.updateIrq();
  }

  /** SCK and NSS of a slave (docs/SPI.md): its reactions come a synchronizer delay after an edge; the lookahead is shorter. */
  sensitiveInputs(): readonly SensitiveInput[] {
    if (this.dOn === 0) return [];
    return this.watched().map((n) => ({ netId: n.id, source: n === this.net(SCK) ? 'SPI1.SCK' : 'SPI1.NSS', lookaheadNs: LOOKAHEAD_NS, notBeforeNs: 0 }));
  }

  // ------------------------------------------------------------------ bus

  syncCheck(offset: number, _width: number, bus: Bus): boolean {
    const o = offset & ~3;
    if (this.dOn === 0 || (o !== 0x08 && o !== 0x0c)) return false;
    const ctx = this.ctx;
    const t = ctx.keyTimeNs();
    for (const net of this.watched()) {
      if (ctx.nets.firstInvalid(net, t, ctx.index, ctx.netSeq.value) !== null) {
        bus.syncNetId = net.id;
        bus.syncTimeNs = t;
        return true;
      }
    }
    return false;
  }

  /** CTLR1 switches the slave on and off, and a master with the hardware NSS looks at it; DATAR of a slave depends on its selection up to now (docs/CAUSAL.md rule 5). */
  touchesInputs(offset: number): boolean {
    const o = offset & ~3;
    return o === 0x00 || (o === 0x0c && this.dOn === 1);
  }

  private checkClock(): void {
    if (this.ctx.clockOn(this.def)) return; // SPI1EN (TRM 3.4.7)
    this.ctx.warn('W-CLK', 'SPI1 accessed while its clock is disabled (RCC_APB2PCENR.SPI1EN)');
    if (this.ctx.strict) this.ctx.bus.status = BusStatus.FAULT;
  }

  peek32(off: number): number {
    switch (off & ~3) {
      case 0x00: return this.ctlr1;
      case 0x04: return this.ctlr2;
      case 0x08: return this.status();
      case 0x0c: return this.rxDr;
      case 0x10: return this.crcpoly;
      case 0x14: return this.rxcrc;
      case 0x18: return this.txcrc;
      default: return 0;
    }
  }

  read32(off: number): number {
    this.checkClock();
    switch (off & ~3) {
      case 0x08: {
        this.advanceToNow();
        const v = this.status();
        // OVR: DATAR read, then STATR read (TRM 14.2.7)
        if ((this.srSeen & 0x100) !== 0 && (this.statr & OVR) !== 0) this.statr &= ~OVR;
        this.srSeen = v & (OVR | MODF);
        this.updateIrq();
        return v;
      }
      case 0x0c: {
        this.advanceToNow();
        const v = this.rxDr;
        this.statr &= ~RXNE;
        this.srSeen |= 0x100;
        this.updateIrq();
        return v;
      }
      default:
        return this.peek32(off);
    }
  }

  write32(off: number, value: number): void {
    this.checkClock();
    const v = value & 0xffff;
    switch (off & ~3) {
      case 0x00:
        this.writeCtlr1(v);
        return;
      case 0x04:
        this.ctlr2 = v & 0xe7;
        this.applyOutputs();
        this.updateIrq();
        return;
      case 0x08:
        // CRCERR is cleared by writing 0 (RW0)
        if ((v & CRCERR) === 0) this.statr &= ~CRCERR;
        this.srSeen |= 0x200;
        this.updateIrq();
        return;
      case 0x0c:
        this.advanceToNow();
        this.writeData(v);
        return;
      case 0x10:
        this.crcpoly = v;
        return;
      case 0x24:
        return; // HSCR.HSRXEN: high-speed read at PCLK / 2, no effect on the model
      default:
        return;
    }
  }

  private writeCtlr1(v: number): void {
    const old = this.ctlr1;
    this.advanceToNow();
    if ((this.statr & MODF) !== 0 && (this.srSeen & (MODF | 0x200)) !== 0) this.statr &= ~MODF; // MODF: STATR accessed, then CTLR1 written
    if ((old & SPE) !== 0 && (this.mBusy || this.sel) && ((old ^ v) & (CPOL | CPHA | MSTR | DFF | (7 << 3))) !== 0) this.ctx.warn('W-SPI', 'SPI1: CPOL, CPHA, MSTR, DFF or BR changed during a transfer');
    if ((v & CRCEN) !== 0 && (old & CRCEN) === 0) {
      this.rxcrc = 0;
      this.txcrc = 0;
    }
    if ((v & RXONLY) !== 0 && (v & MSTR) !== 0) this.ctx.warn('W-SPI', 'SPI1: RXONLY in master mode (the master clocks without data) is not emulated');
    if ((v & BIDIMODE) !== 0 && (v & BIDIOE) === 0 && (v & MSTR) !== 0) this.ctx.warn('W-SPI', 'SPI1: one-line receive in master mode is not emulated');
    if ((v & BIDIMODE) !== 0 && (v & MSTR) === 0 && (v & SPE) !== 0) this.ctx.warn('W-SPI', 'SPI1: one-line bidirectional mode of a slave is not emulated');
    this.ctlr1 = v;
    // NSS managed by software in master mode with SSI = 0: mode fault (TRM 14.2.7)
    if ((v & (SPE | MSTR | SSM)) === (SPE | MSTR | SSM) && (v & SSI) === 0) this.modeFault();
    else if ((v & (SPE | MSTR | SSM)) === (SPE | MSTR) && (this.ctlr2 & SSOE) === 0 && this.level(NSS, this.ctx.keyTimeNs()) === 0) this.modeFault();
    if ((old & SPE) !== 0 && (v & SPE) === 0) {
      this.ctx.sched.cancel(EventKind.SPI1_RUN);
      this.mBusy = false;
      this.begun = false;
      this.sel = false;
    }
    if (((old ^ v) & CPOL) !== 0) this.claim(this.remap, true);
    // a slave selected by software (SSM): SSI = 0 selects it at the time of the write
    if (this.dOn === 1 && !this.dFresh && (v & SSM) !== 0 && (v & SPE) !== 0 && (v & MSTR) === 0) {
      const selNow = (v & SSI) === 0;
      if (selNow && !this.sel) {
        this.sel = true;
        this.nss = 0;
        this.select(this.ctx.keyTimeNs());
      } else if (!selNow && this.sel) {
        this.sel = false;
        this.nss = 1;
        this.sEdge = 0;
        this.out(MISO, AF_HIGH_Z);
      }
    }
    this.applyOutputs();
    this.rearm();
    // a word that waited for the master to be enabled starts now
    if (this.master() && !this.mBusy && this.txFull) this.startWord(this.nowCycle());
    this.updateIrq();
  }

  private modeFault(): void {
    this.statr |= MODF;
    this.ctlr1 &= ~(SPE | MSTR);
    this.ctx.warn('W-SPI', 'SPI1: mode fault (MODF): NSS is low in master mode; the interface becomes a disabled slave (TRM 14.2.7)');
  }

  private writeData(v: number): void {
    const n = this.bits();
    this.txBuf = n === 16 ? v & 0xffff : v & 0xff;
    this.txFull = true;
    this.statr &= ~TXE;
    if (this.master() && !this.mBusy) this.startWord(this.nowCycle());
    else if (this.slave() && this.sel && this.sEdge === 0 && !this.sLoaded) this.loadSlave();
    this.updateIrq();
  }

  reset(): void {
    this.ctx.sched.cancel(EventKind.SPI1_RUN);
    this.ctx.sched.cancel(EventKind.SPI1_PLAN);
    for (let k = 0; k < 4; k++) this.out(k, -1);
    this.ctlr1 = this.ctlr2 = 0;
    this.statr = TXE;
    this.crcpoly = 7;
    this.rxcrc = this.txcrc = 0;
    this.rxDr = this.txBuf = 0;
    this.txFull = false;
    this.srSeen = 0;
    this.mBusy = false;
    this.begun = false;
    this.mTx = this.mRx = this.mEdge = 0;
    this.mBits = 8;
    this.mCrc = false;
    this.dOn = 0;
    this.scanNs = 0;
    this.sck = 0;
    this.nss = 1;
    this.sel = false;
    this.sEdge = 0;
    this.sTx = this.sRx = 0;
    this.sBits = 8;
    this.sLoaded = false;
    this.dFresh = false;
    this.irqHigh = false;
    const remap = this.afio.mapping(this.def);
    if (remap !== this.remap) this.claim(this.remap, false);
    this.remap = remap;
    this.claim(remap, true);
  }

  visitState(a: StateArchive): void {
    this.ctlr1 = a.num('ctlr1', this.ctlr1);
    this.ctlr2 = a.num('ctlr2', this.ctlr2);
    this.statr = a.num('statr', this.statr);
    this.crcpoly = a.num('crcpoly', this.crcpoly);
    this.rxcrc = a.num('rxcrc', this.rxcrc);
    this.txcrc = a.num('txcrc', this.txcrc);
    this.rxDr = a.num('rxDr', this.rxDr);
    this.txBuf = a.num('txBuf', this.txBuf);
    this.srSeen = a.num('srSeen', this.srSeen);
    this.txFull = a.bool('txFull', this.txFull);
    // master
    this.mTx = a.num('mTx', this.mTx);
    this.mRx = a.num('mRx', this.mRx);
    this.mEdge = a.i8('mEdge', this.mEdge);
    this.mBits = a.i8('mBits', this.mBits);
    this.mBusy = a.bool('mBusy', this.mBusy);
    this.mCrc = a.bool('mCrc', this.mCrc);
    this.begun = a.bool('begun', this.begun);
    // slave
    this.scanNs = a.num('scanNs', this.scanNs);
    this.sTx = a.num('sTx', this.sTx);
    this.sRx = a.num('sRx', this.sRx);
    this.dOn = a.i8('dOn', this.dOn);
    this.sck = a.i8('sck', this.sck);
    this.nss = a.i8('nss', this.nss) as 0 | 1;
    this.sEdge = a.i8('sEdge', this.sEdge);
    this.sBits = a.i8('sBits', this.sBits);
    this.sel = a.bool('sel', this.sel);
    this.sLoaded = a.bool('sLoaded', this.sLoaded);
    this.dFresh = a.bool('dFresh', this.dFresh);
    this.irqHigh = a.bool('irqHigh', this.irqHigh);
    this.remap = a.u8('remap', this.remap);
  }
}
