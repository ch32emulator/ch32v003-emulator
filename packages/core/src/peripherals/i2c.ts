// I2C1 (ZADANI.md §8.5, M13; TRM chapter 13, registers 13.11; `I2C_TypeDef` ch32v003hw.h:368–385). Master and slave, 7- and 10-bit
// addresses, standard / fast mode, ACK / NACK, clock stretching (both directions), flags and errors BERR, ARLO, AF, OVR, DMA requests
// (TRM table 8-2: I2C1_TX = channel 6, I2C1_RX = channel 7). The programming model is the one of the STM32F1 I2C (same registers and
// flag clearing sequences, TRM 13.3–13.6); what the TRM leaves open is in docs/ASSUMPTIONS.md A-042.
//
// Pins: SCL / SDA by AFIO_PCFR1 I2C1REMAP1:I2C1RM (TRM 7.3.2.1): 00 PC2 / PC1, 01 PD1 / PD0, 1x PC5 / PC6. The peripheral pulls a line
// low (`setAfLevel(pin, 0)`) or releases it (idle level 1: an open-drain alternate-function pin then does not drive, the pull-up of the
// board makes it high). Communication is exact at the level of the pins (§6.4): what the peripheral sees are the levels of the nets.
//
//  - MASTER: a clock generator driven by events of its own (`I2C1_RUN`): SCL low for T_low, released for T_high (CKCFGR, TRM 13.11.8;
//    Sm T_low = T_high = CCR, Fm DUTY=0 T_low = 2·CCR, T_high = CCR, DUTY=1 T_low = 16·CCR, T_high = 9·CCR cycles of PCLK1 = HCLK; CCR 0
//    counts as 4096). Measured on the CH32V003 (docs/I2C.md, `firmware/probe_i2c`, calibration/2026-12-18/probe-i2c-*.log, Q-038): the
//    high period is T_high + 1 cycles from the moment SCL is seen high (a slow rise or a stretching slave make the period longer); SDA
//    changes floor(FREQ/4) + 5 cycles after the falling edge of SCL (`hold`); START: SDA falls T_low after the write of START, SCL T_low + 3
//    after SDA; repeated START and STOP: SCL released T_low (STOP: T_low + 3 behind SDA pulled low) after the write, SDA falls (rises)
//    T_low + 1 after SCL is seen high; a START behind a STOP: T_low + 3 after SDA rose. A high period of 1 cycle (Sm CCR 1, Fm CCR 1 with
//    DUTY 0) stops the master behind the START (measured: no clock follows). SDA is sampled when SCL is seen high (a read of the net, §6.4
//    pravidlo 1).
//  - SLAVE and BUS MONITOR: a receiver that looks at the history of SDA and SCL (§6.4 pravidlo 4, like USART RX): START / STOP, the bits at
//    the rising edges of SCL, the address comparison. What the CPU can see of it (flags, the data register) and what the slave drives (ACK,
//    data bits, stretching of SCL) happens in events `I2C1_ACT` a synchronizer delay after the edge: deterministic times that do not
//    depend on when the history was looked at.
//
// The bus monitor runs whenever PE = 1 (measured: BUSY follows a master of another chip also without an own address, and a START asked for
// while the bus is busy waits for its STOP), and keeps running when PE is cleared in a transfer: PE = 0 does not stop the chip, the lines
// and the flags stay as they are (measured) and a stretched SCL is released only after PE = 1 again; STAR2 reads BUSY 0 while PE = 0.
// PEC (CRC-8 0x07 over the address and the data), POS and LAST (NACK of the last byte read by the DMA) as measured; a slave transmitter
// sends the PEC of the model, the chip sends a wrong one (Q-038).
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

// CTLR1 (TRM 13.11.1)
const PE = 1 << 0;
const SMBUS = 1 << 1;
const ENPEC = 1 << 5;
const ENGC = 1 << 6;
const NOSTRETCH = 1 << 7;
const START = 1 << 8;
const STOP = 1 << 9;
const ACK = 1 << 10;
const POS = 1 << 11;
const PEC = 1 << 12;
const SWRST = 1 << 15;
// CTLR2 (TRM 13.11.2)
const ITERREN = 1 << 8;
const ITEVTEN = 1 << 9;
const ITBUFEN = 1 << 10;
const DMAEN = 1 << 11;
const LAST = 1 << 12;
// STAR1 (TRM 13.11.6)
const SB = 1 << 0;
const ADDR = 1 << 1;
const BTF = 1 << 2;
const ADD10 = 1 << 3;
const STOPF = 1 << 4;
const RXNE = 1 << 6;
const TXE = 1 << 7;
const BERR = 1 << 8;
const ARLO = 1 << 9;
const AF = 1 << 10;
const OVR = 1 << 11;
const PECERR = 1 << 12;
const ERRORS = BERR | ARLO | AF | OVR | PECERR;
const EVENTS = SB | ADDR | BTF | ADD10 | STOPF;
// STAR2 (TRM 13.11.7)
const MSL = 1 << 0;
const BUSY = 1 << 1;
const TRA = 1 << 2;
const GENCALL = 1 << 4;
const DUALF = 1 << 7;
// CKCFGR (TRM 13.11.8)
const CCR_MASK = 0xfff;
const DUTY = 1 << 14;
const FS = 1 << 15;


/**
 * Cycles of PCLK1 between an edge on SDA / SCL and the reaction of the peripheral to it that changes no line (flags; A-042). What a slave
 * drives on SDA comes `hold` cycles after the falling edge of SCL (measured). The lookahead of the bus monitor is a lower bound at the
 * fastest clock.
 */
const SYNC_CYCLES = 3;
/** Cycles from the clearing access (ADDR, DATAR) to the release of a stretched SCL: floor(4·FREQ/3) + 8 (measured: FREQ 8, 24, 48). */
const releaseCycles = (freq: number): number => Math.floor((4 * freq) / 3) + 8;
const MAX_HCLK_HZ = 50_000_000;
const LOOKAHEAD_NS = Math.floor((2 * 1e9) / MAX_HCLK_HZ);

/** Phases of the master (payload of `I2C1_RUN`). */
const enum M {
  IDLE = 0,
  /** SDA was pulled low (START): pull SCL low after the hold time. */
  START_SCL = 1,
  /** SCL is held low: the master waits for the software (SB, ADDR, ADD10, BTF, AF) or for data. */
  HOLD = 2,
  /** Release SCL at the end of its low period. */
  RISE = 3,
  /** SCL is high: pull it low at the end of the high period. */
  FALL = 4,
  /** Waiting for a stretched SCL to rise (the bus monitor reports it). */
  WAIT_SCL = 5,
  /** Repeated START: SDA released while SCL low; release SCL next. */
  RS_RISE = 6,
  /** Repeated START: SCL high; pull SDA low next. */
  RS_SDA = 7,
  /** STOP: SDA low while SCL low; release SCL next. */
  STOP_RISE = 8,
  /** STOP: SCL high; release SDA next. */
  STOP_SDA = 9,
  /** START requested while the bus is busy: wait for a STOP. */
  WAIT_BUS = 10,
  /** START: pull SDA low (an event: pins never change in the future of the chip); SCL follows T_low + 3 later. */
  START_SDA = 11,
  /** STOP: SDA was pulled low, release SCL next. */
  STOP_SDA_LOW = 12,
}
/** What the high period that a WAIT_SCL ends belongs to. */
const enum W {
  BIT = 0,
  RS = 1,
  STOP = 2,
}

/** Actions of the slave / bus monitor (payload of `I2C1_ACT`: action | arg << 4). */
const enum A {
  SDA = 1,
  SCL = 2,
  ADDR_MATCH = 3,
  RX_BYTE = 4,
  TX_NEXT = 5,
  TX_BIT = 6,
  STOP_DET = 7,
  FLAGS = 8,
  MASTER_SCL_HIGH = 9,
  BUS_FREE = 10,
  START_DET = 11,
  /** The master drives SDA (arg 1: low, 0: release) `hold` cycles after the falling edge of SCL. */
  MSDA = 12,
  /** A stretched SCL of the slave is released (the delay behind the clearing access). */
  RELEASE = 13,
  /** BUSY by a low line without a START. */
  BUSY_SET = 14,
}

/** Slave states. */
const enum S {
  IDLE = 0,
  ADDR = 1,
  ADDR10 = 2,
  RX = 3,
  TX = 4,
  IGNORE = 5,
}

/** One byte into the PEC: CRC-8 with the polynomial x^8 + x^2 + x + 1 (TRM 13.10; measured: STAR2.PEC of probe_i2c `pec.*`). */
function crc8(c: number, v: number): number {
  c ^= v & 0xff;
  for (let i = 0; i < 8; i++) c = (c & 0x80) !== 0 ? ((c << 1) ^ 7) & 0xff : (c << 1) & 0xff;
  return c;
}

export class I2c extends Peripheral32 implements SensitiveSource {
  readonly name: string;
  readonly base: number;
  readonly size: number;

  private ctlr1 = 0;
  private ctlr2 = 0;
  private oaddr1 = 0;
  private oaddr2 = 0;
  private star1 = 0;
  private star2 = 0;
  private ckcfgr = 0;
  /** Event flags of STAR1 seen by the last read of STAR1 (the clearing sequences, TRM 13.11.6). */
  private sr1Seen = 0;
  private rxDr = 0;
  private txDr = 0;
  private txFull = false;

  // master
  private mPhase: number = M.IDLE;
  private mByte = 0;
  /** Bit of the byte being transferred, 0…7 data, 8 the acknowledge. */
  private mBit = 0;
  /** The byte is sent (address or data of a transmitter) or received. */
  private mTx = true;
  /** 0 data, 1 7-bit address, 2 10-bit header, 3 second byte of a 10-bit address. */
  private mWhat = 0;
  private mAck = 0;
  private mWait: number = W.BIT;
  /** The received byte waits in the shift register (BTF of a receiver). */
  private mRxPending = false;
  private mRxByte = 0;
  /** 10-bit address mode: the header with R/W = 1 after a repeated START gives ADDR directly (TRM 13.3). */
  private m10Done = false;
  /** The byte being sent is the PEC (CTLR1.PEC, master transmitter). */
  private mPec = false;
  /** POS: the ACK bit as it was at the acknowledge before (it decides the next byte). */
  private ackLatch = 0;
  /** The byte before was not acknowledged (by the slave, or by this master as the receiver): no further byte until STOP or START. */
  private mNacked = false;
  /** Board time of the byte the master clocks (from its start to its end, −1: none / not ended): a START of another master inside it is a bus error. */
  private mByteFromNs = -1;
  private mByteToNs = -1;
  /** CRC-8 (x^8 + x^2 + x + 1) of the bytes of the transfer since the START (STAR2.PEC, TRM 13.10). */
  private pec = 0;
  /** A release of a stretched SCL that waits for PE = 1. */
  private pendingRelease = false;
  /** The lazy monitor became an eager one at this board time: older edges change its state, but nothing reacts to them. */
  private eagerFromNs = 0;
  private wasEager = false;
  /** The slave was addressed in this transfer (until STOP or a NACK): STOPF follows a STOP (measured). */
  private sAddressedTxn = false;
  /** A (repeated) START came while the slave was addressed: a STOP after another address is a bus error (measured: sample.hold-fall). */
  private sRestarted = false;

  // bus monitor and slave
  /** 0 off, 1 on. */
  private dOn = 0;
  private scanNs = 0;
  private scl = 1;
  private sda = 1;
  private busy = false;
  private sState: number = S.IDLE;
  private sBit = 0;
  private sShift = 0;
  private sTxShift = 0;
  private sAck = false;
  private sNack = false;
  /** Address match of the current transfer: bit0 TRA, bit1 DUALF, bit2 GENCALL, bit3 10-bit header matched. */
  private sMatch = 0;
  private sStretch = false;
  /** The slave holds the received byte in its shift register (BTF). */
  private sRxPending = false;
  /** The byte the slave holds while BTF stretches SCL. */
  private sHeld = 0;
  /** The bus monitor is between a START and a STOP of this chip's own master. */
  private dOwn = false;
  /** The bus monitor was just started: the levels at `scanNs` are not taken yet. */
  private dFresh = false;

  private irqEv = false;
  private irqEr = false;
  private remap = 0;
  /** The DMA controller (channel 6 = I2C1_TX, channel 7 = I2C1_RX, TRM table 8-2); set by the machine. */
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
    s.setHandler(EventKind.I2C1_RUN, (cycle, _t, phase) => this.onMaster(cycle, phase));
    s.setHandler(EventKind.I2C1_ACT, (cycle, _t, p) => this.onAction(cycle, p & 15, p >>> 4));
    s.setHandler(EventKind.I2C1_PLAN, (cycle) => this.onPlan(cycle));
    // the master samples SDA / SCL in its own events: they wait until the other drivers have come so far (§6.4 pravidlo 1)
    s.setSyncCheck(EventKind.I2C1_RUN, (cycle, _t, phase) => (phase === M.RISE || phase === M.RS_RISE || phase === M.STOP_RISE ? this.linesInvalid(cycle) : false));
    s.setSyncCheck(EventKind.I2C1_ACT, (cycle, _t, p) => ((p & 15) === A.MASTER_SCL_HIGH ? this.linesInvalid(cycle) : false));
    afio.listeners.push(() => this.applyRemap());
  }

  // ------------------------------------------------------------------ pins

  private pinOf(k: 0 | 1, remap = this.remap): Pin {
    return this.def.pins[k === 0 ? 'SCL' : 'SDA']![remap]!;
  }
  /** SCL and SDA while the peripheral is enabled, else nothing (electrical rule check, §6.10). */
  activePins(): readonly Pin[] {
    return (this.ctlr1 & PE) !== 0 ? [this.pinOf(0), this.pinOf(1)] : [];
  }
  private netOf(k: 0 | 1): Net {
    const [p, i] = this.pinOf(k);
    return this.ctx.ports[p].inputNet(i);
  }
  /** Pull line k (0 SCL, 1 SDA) low or release it, at board time `timeNs` (default: the time of the current access). */
  private line(k: 0 | 1, low: boolean, timeNs?: number): void {
    const [p, i] = this.pinOf(k);
    // a released line is an output of 1 while PE is set (an open-drain pin then drives nothing, a push-pull one is high: GPIOPROBE z.silent, af.pd0.*-sda)
    this.ctx.ports[p].setAfLevel(i, low ? 0 : !this.afio.v00x && (this.ctlr1 & PE) !== 0 ? 1 : -1, timeNs, AfSource.I2C);
  }
  private claimPins(remap: number, on: boolean): void {
    for (const k of [0, 1] as const) {
      const [p, i] = this.pinOf(k, remap);
      this.ctx.ports[p].setAfIdle(i, !on ? -1 : this.afio.v00x ? 1 : AF_HIGH_Z, undefined, AfSource.I2C);
    }
  }
  private applyRemap(): void {
    const remap = this.afio.mapping(this.def);
    if (remap === this.remap) return;
    if ((this.ctlr1 & PE) !== 0 && (this.mPhase !== M.IDLE || this.sState !== S.IDLE)) this.ctx.warn('W-I2C', 'I2C1: the pins were remapped during a transfer: the transfer goes on on the new pins');
    this.advanceToNow();
    for (const k of [0, 1] as const) {
      const [p, i] = this.pinOf(k);
      this.ctx.ports[p].setAfLevel(i, -1, undefined, AfSource.I2C);
    }
    this.claimPins(this.remap, false);
    this.remap = remap;
    this.claimPins(remap, true);
    for (const k of [0, 1] as const) this.line(k, false);
    this.rearm();
    this.ctx.erc?.i2cLines(this.activePins());
  }

  /** Are SDA or SCL not yet valid at the time of cycle `cycle` (another driver is behind)? Sets the sync request of the bus. Pure. */
  private linesInvalid(cycle: number): boolean {
    const ctx = this.ctx;
    const t = ctx.time.timeOf(cycle);
    for (const k of [0, 1] as const) {
      const net = this.netOf(k);
      if (ctx.nets.firstInvalid(net, t, ctx.index, ctx.netSeq.value) !== null) {
        ctx.bus.syncNetId = net.id;
        ctx.bus.syncTimeNs = t;
        return true;
      }
    }
    return false;
  }

  /** Cycle of the current access (a DMA transfer has its own time). */
  private nowCycle(): number {
    const ctx = this.ctx;
    return ctx.busTimeNs !== null ? ctx.time.firstCycleAtOrAfter(ctx.busTimeNs) : ctx.cpu.cycles;
  }

  private levelNow(k: 0 | 1, t: number): 0 | 1 {
    // a read just behind everything the chip itself has done at this key (its own release / drive is seen)
    return (this.ctx.nets.read(this.netOf(k), t, this.ctx.index, this.ctx.netSeq.value) & 1) as 0 | 1;
  }

  // ---------------------------------------------------------------- timing

  /** The CH32V003, whose I2C1 is measured (docs/I2C.md); the CH32V00x keeps the model of before (not measured). */
  private get measured(): boolean {
    return !this.afio.v00x;
  }

  private clockCycles(): { low: number; high: number } {
    let ccr = this.ckcfgr & CCR_MASK;
    if (this.measured) ccr = ccr || 4096; // CCR 0 counts as 4096 (measured in fast mode; standard mode by analogy, A-042)
    else if ((this.ckcfgr & FS) === 0 && ccr < 4) {
      this.ctx.warn('W-I2C', `I2C1: CKCFGR.CCR = ${ccr} is below the minimum 4 of standard mode: 4 is used`);
      ccr = 4;
    } else if (ccr < 1) {
      this.ctx.warn('W-I2C', 'I2C1: CKCFGR.CCR = 0 in fast mode: 1 is used');
      ccr = 1;
    }
    if ((this.ckcfgr & FS) === 0) return { low: ccr, high: ccr };
    return (this.ckcfgr & DUTY) !== 0 ? { low: 16 * ccr, high: 9 * ccr } : { low: 2 * ccr, high: ccr };
  }
  /** Measured offsets of the master (docs/I2C.md): 0 on the CH32V00x, whose master keeps the model of before. */
  private get mOff(): { start: number; hold3: number; high1: number; setup: number; stop1: number } {
    const { low, high } = this.clockCycles();
    return this.measured ? { start: low, hold3: low + 3, high1: high + 1, setup: low + 1, stop1: 1 } : { start: 0, hold3: high, high1: high, setup: high, stop1: 0 };
  }

  /** A high period of 1 cycle: the master stops behind the START (measured with Sm CCR 1 and Fm CCR 1, DUTY 0). */
  private clockStuck(): boolean {
    if (!this.measured || this.clockCycles().high > 1) return false;
    this.ctx.warn('W-I2C', 'I2C1: CKCFGR gives a high period of 1 cycle: the master stops behind the START (measured on the CH32V003)');
    return true;
  }

  /** Cycles from a falling edge of SCL to the change of SDA: floor(FREQ/4) + 5 (measured, FREQ 2 to 48). */
  private hold(): number {
    return this.measured ? ((this.ctlr2 & 0x3f) >>> 2) + 5 : 0;
  }

  /** SDA of the master: pulled low or released `hold` cycles after the falling edge of SCL at cycle `f`. */
  private sdaAt(f: number, low: boolean): void {
    this.ctx.sched.schedule(f + this.hold(), EventKind.I2C1_ACT, 0, A.MSDA | ((low ? 1 : 0) << 4));
  }

  private enabled(): boolean {
    return (this.ctlr1 & PE) !== 0;
  }

  private schedMaster(cycle: number, phase: number): void {
    this.ctx.sched.cancel(EventKind.I2C1_RUN);
    this.mPhase = phase;
    this.ctx.sched.schedule(cycle, EventKind.I2C1_RUN, 0, phase);
  }

  // ---------------------------------------------------------------- master

  /** START requested (CTLR1.START): from idle a START condition, from a held SCL a repeated START (TRM 13.3). */
  private requestStart(): void {
    if (!this.enabled()) return;
    const now = this.nowCycle();
    if (this.mPhase === M.IDLE) {
      this.advanceBusy();
      if (this.dOn === 1 && this.busy) {
        this.mPhase = M.WAIT_BUS; // another master holds the bus: START after its STOP
        return;
      }
      this.schedMaster(now + this.mOff.start, M.START_SDA); // measured: SDA falls T_low after the write
      this.rearm();
    } else if (this.mPhase === M.HOLD) {
      if (this.stuck) return;
      this.beginRepeatedStart(now);
    }
    // (during a byte: the START is generated after it, `byteDone`)
  }

  /** The START condition: SDA falls now, SCL T_low + 3 cycles later (measured). */
  private beginStart(cycle: number): void {
    const t = this.ctx.time.timeOf(cycle);
    this.mNacked = false;
    this.line(1, true, t); // SDA falls while SCL is high: START
    this.star2 |= MSL | BUSY;
    this.mByte = 0;
    this.pec = 0;
    this.schedMaster(cycle + this.mOff.hold3, M.START_SCL);
  }

  private beginRepeatedStart(cycle: number): void {
    this.mNacked = false; // the NACK belongs to the transfer before (measured: probe_i2c_af `restart`)
    // SCL is low: release SDA, then SCL T_low later; SDA falls T_low + 1 after SCL is seen high
    this.line(1, false, this.ctx.time.timeOf(cycle));
    this.schedMaster(cycle + this.clockCycles().low, M.RS_RISE);
  }

  private beginStop(cycle: number): void {
    // SCL is low: SDA low one cycle after the write, SCL released T_low + 3 later, SDA released T_low + 1 after SCL is seen high (measured)
    if (this.mOff.stop1 === 0) this.onMaster(cycle, M.STOP_SDA_LOW);
    else this.schedMaster(cycle + 1, M.STOP_SDA_LOW);
  }

  /** The master stopped behind the START (a high period of 1 cycle). */
  private stuck = false;

  /** Start the transfer of `byte` at cycle `f` (SCL is low). */
  private beginByte(f: number, byte: number, tx: boolean, what: number): void {
    if (this.stuck) return;
    this.mByteFromNs = this.ctx.time.timeOf(f);
    this.mByteToNs = -1;
    this.mByte = byte & 0xff;
    this.mTx = tx;
    this.mWhat = what;
    this.mBit = 0;
    this.mRxByte = 0;
    this.driveBit(f);
    this.schedMaster(f + this.clockCycles().low, M.RISE);
  }

  /** The level of SDA for bit `mBit` of the current byte, `hold` cycles after the falling edge of SCL at cycle `f`. */
  private driveBit(f: number): void {
    if (this.mBit < 8) {
      this.sdaAt(f, this.mTx ? ((this.mByte >>> (7 - this.mBit)) & 1) === 0 : false);
    } else {
      // acknowledge position: a transmitter releases SDA, a receiver drives ACK or NACK; the acknowledge of the address latches ACK for POS
      if (this.mTx) this.ackLatch = (this.ctlr1 & ACK) !== 0 ? 1 : 0;
      this.sdaAt(f, !this.mTx && this.receiverAck());
    }
  }

  /**
   * The acknowledge of the byte the master receives now: CTLR1.ACK, with POS the value it had at the acknowledge before (TRM 13.11.1);
   * NACK with LAST when the DMA has this byte left as its last transfer, and for a PEC byte when PEC was asked for (TRM 13.10).
   */
  private receiverAck(): boolean {
    const now = (this.ctlr1 & ACK) !== 0 ? 1 : 0;
    let ack = (this.ctlr1 & POS) !== 0 ? this.ackLatch : now;
    this.ackLatch = now;
    if ((this.ctlr2 & (DMAEN | LAST)) === (DMAEN | LAST) && this.dma !== null && this.dma.remaining((this.def.dma['RX'] ?? 0) - 1) === 1) ack = 0;
    // a STOP or START asked for makes this the last byte: NACK (measured: dma.read)
    if (this.measured && (this.ctlr1 & (STOP | START)) !== 0) ack = 0;
    this.mNacked = this.measured && ack === 0;
    return ack === 1;
  }

  private onMaster(cycle: number, phase: number): void {
    const ctx = this.ctx;
    const t = ctx.time.timeOf(cycle);
    switch (phase) {
      case M.START_SDA:
        this.beginStart(cycle);
        return;
      case M.START_SCL:
        this.line(0, true, t);
        this.ctlr1 &= ~(START | PEC);
        this.star1 &= ~(TXE | BTF); // cleared by a start condition (TRM 13.11.6)
        this.txFull = false;
        this.mPhase = M.HOLD;
        this.stuck = this.clockStuck();
        this.setFlags1(SB);
        return;
      case M.STOP_SDA_LOW:
        this.line(1, true, t);
        this.schedMaster(cycle + (this.measured ? this.clockCycles().low + 3 : this.clockCycles().low), M.STOP_RISE);
        return;
      case M.RISE:
      case M.RS_RISE:
      case M.STOP_RISE: {
        this.line(0, false, t);
        const w = phase === M.RISE ? W.BIT : phase === M.RS_RISE ? W.RS : W.STOP;
        if (this.levelNow(0, t) === 0) {
          // a slave stretches the clock: the high period starts when SCL is seen high (bus monitor)
          this.mWait = w;
          this.mPhase = M.WAIT_SCL;
          this.rearm(t);
          return;
        }
        this.highPeriod(cycle, w);
        return;
      }
      case M.FALL:
        this.line(0, true, t);
        this.mBit++;
        if (this.mBit <= 8) {
          this.driveBit(cycle);
          this.schedMaster(cycle + this.clockCycles().low, M.RISE);
          return;
        }
        this.byteDone(cycle);
        return;
      case M.RS_SDA:
        this.line(1, true, t); // repeated START
        this.pec = 0;
        this.schedMaster(cycle + this.mOff.hold3, M.START_SCL);
        return;
      case M.STOP_SDA:
        this.line(1, false, t); // STOP
        this.ctlr1 &= ~(STOP | PEC);
        this.mPhase = M.IDLE;
        this.m10Done = false;
        this.star2 &= ~(MSL | TRA);
        if (this.dOn === 0) this.star2 &= ~BUSY;
        this.star1 &= ~(TXE | BTF);
        this.updateIrq();
        this.rearm(t);
        // a START requested meanwhile follows T_low + 3 after SDA rose (measured)
        if ((this.ctlr1 & START) !== 0) this.schedMaster(cycle + (this.measured ? this.clockCycles().low + 3 : this.clockCycles().high), M.START_SDA);
        return;
      default:
        return;
    }
  }

  /** SCL is high from cycle `h` on: sample SDA, plan the end of the high period. */
  /** `now`: the cycle of the event that calls (the high period may have begun a synchronizer delay before it). */
  private highPeriod(h: number, w: number, now = h): void {
    const ctx = this.ctx;
    const hi = this.mOff.high1;
    if (w === W.RS) {
      this.schedMaster(Math.max(h + this.mOff.setup, now), M.RS_SDA);
      return;
    }
    if (w === W.STOP) {
      this.schedMaster(Math.max(h + this.mOff.setup, now), M.STOP_SDA);
      return;
    }
    const sda = this.levelNow(1, ctx.time.timeOf(h));
    if (this.mBit < 8) {
      if (this.mTx) {
        const sent = (this.mByte >>> (7 - this.mBit)) & 1;
        const [sp, si] = this.pinOf(1);
        // arbitration is lost only while the own SDA is released (a change still `hold` cycles away does not count)
        if (sent === 1 && sda === 0 && this.ctx.ports[sp].afLevelOf(si, AfSource.I2C) !== 0) {
          this.arbitrationLost(h);
          return;
        }
      } else {
        this.mRxByte = ((this.mRxByte << 1) | sda) & 0xff;
      }
    } else {
      this.mAck = sda === 0 ? 1 : 0;
      if ((this.ctlr1 & ENPEC) !== 0) this.pec = crc8(this.pec, this.mTx ? this.mByte : this.mRxByte);
    }
    this.schedMaster(Math.max(h + hi, now), M.FALL);
  }

  private arbitrationLost(h: number): void {
    const t = this.ctx.time.timeOf(h);
    this.line(1, false, t);
    this.line(0, false, t);
    this.ctx.sched.cancel(EventKind.I2C1_RUN);
    this.mPhase = M.IDLE;
    this.star2 &= ~(MSL | TRA);
    this.star1 &= ~(TXE | BTF);
    this.ctlr1 &= ~(START | STOP);
    this.setFlags1(ARLO);
    // the peripheral is a slave again; it does not answer before the next START (TRM 13.5.3)
    this.dOwn = false;
    this.sState = S.IGNORE;
    this.rearm(t);
  }

  /** The 9th clock of a byte ended (SCL is low again at cycle `f`). */
  private byteDone(f: number): void {
    this.mByteToNs = this.ctx.time.timeOf(f);
    const acked = this.mAck === 1;
    if (this.mTx) {
      // the transmitter released SDA for the acknowledge; it stays released while SCL is held
      if (!acked) {
        this.mPhase = M.HOLD;
        this.mNacked = true;
        this.setFlags1(AF);
        this.pendingStopOrStart(f, true);
        return;
      }
      switch (this.mWhat) {
        case 1: {
          // 7-bit address (or the 10-bit header with R after a repeated START): ADDR, the direction from the R/W bit
          const read = (this.mByte & 1) === 1;
          if (read) this.star2 &= ~TRA;
          else this.star2 |= TRA;
          this.mPhase = M.HOLD;
          this.setFlags1(read ? ADDR : ADDR | TXE);
          return;
        }
        case 2:
          this.mPhase = M.HOLD;
          this.setFlags1(ADD10);
          return;
        case 3:
          this.m10Done = true;
          this.star2 |= TRA;
          this.mPhase = M.HOLD;
          this.setFlags1(ADDR | TXE);
          return;
        default:
          break;
      }
      // a data byte was sent and acknowledged
      if (this.mPec) {
        this.mPec = false;
        this.ctlr1 &= ~PEC; // cleared when the PEC was sent (TRM 13.11.1)
      }
      if (this.pendingStopOrStart(f, false)) return;
      if (!this.txFull && (this.ctlr1 & (ENPEC | PEC)) === (ENPEC | PEC)) {
        this.mPec = true;
        this.beginByte(f, this.pec, true, 0);
        return;
      }
      if (this.txFull) {
        const b = this.txDr;
        this.txFull = false;
        this.setFlags1(TXE);
        this.beginByte(f, b, true, 0);
        return;
      }
      this.mPhase = M.HOLD;
      this.setFlags1(TXE | BTF);
      return;
    }
    // receiver: the byte goes to DATAR, or waits in the shift register (BTF, SCL held); a PEC byte asked for is compared (TRM 13.10)
    if ((this.ctlr1 & (ENPEC | PEC)) === (ENPEC | PEC)) {
      if (this.pec !== 0) this.star1 |= PECERR;
      this.ctlr1 &= ~PEC;
    }
    if ((this.star1 & RXNE) === 0) {
      this.rxDr = this.mRxByte;
      this.setFlags1(RXNE);
    } else {
      this.mRxPending = true;
      this.mPhase = M.HOLD;
      this.setFlags1(BTF);
      return;
    }
    if (this.pendingStopOrStart(f, false)) return;
    if (this.mNacked) {
      this.mPhase = M.HOLD; // a NACKed byte ends the reception: SCL stays low until STOP or START (measured)
      return;
    }
    this.beginByte(f, 0xff, false, 0);
  }

  /** After a byte (SCL low at `f`): a STOP or START the software asked for. `hold`: SCL is held anyway. */
  private pendingStopOrStart(f: number, hold: boolean): boolean {
    if ((this.ctlr1 & STOP) !== 0) {
      this.beginStop(f);
      return true;
    }
    if ((this.ctlr1 & START) !== 0) {
      this.beginRepeatedStart(f);
      return true;
    }
    if (hold) this.mPhase = M.HOLD;
    return false;
  }

  /** The software released a held SCL (ADDR or BTF cleared, data written): the master goes on. */
  private masterResume(): void {
    // the byte waiting in the shift register (BTF) goes to DATAR as soon as DATAR is free, also behind a STOP (measured: txn.read2-pos, read3)
    if (this.mRxPending && (this.star1 & RXNE) === 0) {
      this.mRxPending = false;
      this.rxDr = this.mRxByte;
      this.star1 &= ~BTF;
      this.setFlags1(RXNE);
    }
    if (this.mPhase !== M.HOLD || (this.star2 & MSL) === 0 || this.stuck) return;
    const now = this.nowCycle();
    if ((this.star1 & (SB | ADDR | ADD10)) !== 0) return; // still waiting for the clearing sequence
    if ((this.ctlr1 & STOP) !== 0) return this.beginStop(now);
    if ((this.ctlr1 & START) !== 0) return this.beginRepeatedStart(now);
    // the byte was not acknowledged: the software must generate STOP / START (TRM 13.5.2). An AF left over from an earlier transfer does not matter:
    // the chip sends and receives with it (measured: probe_i2c_af, Q-055)
    if (this.mNacked && (this.star1 & AF) !== 0) return;
    if ((this.star2 & TRA) !== 0) {
      if (!this.txFull) return; // waits for data (TXE)
      const b = this.txDr;
      this.txFull = false;
      this.star1 &= ~BTF;
      this.setFlags1(TXE);
      this.beginByte(now, b, true, 0);
      return;
    }
    // receiver: after a NACK it waits for STOP or START (measured: txn.read2, dma.read-last)
    if (this.mRxPending || this.mNacked) return;
    this.beginByte(now, 0xff, false, 0);
  }

  /** DATAR written by the software (or the DMA). */
  private writeData(v: number): void {
    const b = v & 0xff;
    const seen = this.sr1Seen;
    this.sr1Seen = 0;
    if ((this.star2 & MSL) !== 0 && this.mPhase === M.HOLD) {
      if ((this.star1 & SB) !== 0 && (seen & SB) !== 0) {
        this.star1 &= ~SB;
        this.updateIrq();
        // the address byte (a 10-bit header 11110xx0 / 11110xx1, TRM 13.3)
        const header = (b & 0xf8) === 0xf0;
        const what = header ? ((b & 1) === 1 && this.m10Done ? 1 : (b & 1) === 0 ? 2 : 1) : 1;
        this.beginByte(this.nowCycle(), b, true, what);
        return;
      }
      if ((this.star1 & ADD10) !== 0 && (seen & ADD10) !== 0) {
        this.star1 &= ~ADD10;
        this.updateIrq();
        this.beginByte(this.nowCycle(), b, true, 3);
        return;
      }
    }
    if ((this.star2 & TRA) === 0) {
      this.ctx.warn('W-I2C', 'I2C1: DATAR written while the interface does not transmit: the byte waits in the data register');
    }
    this.txDr = b;
    if (this.measured) this.rxDr = b; // DATAR reads what was written last (measured: regs.ones)
    this.txFull = true;
    this.star1 &= ~TXE;
    if ((this.star1 & BTF) !== 0) this.star1 &= ~BTF;
    this.updateIrq();
    if ((this.star2 & MSL) !== 0) this.masterResume();
    else this.slaveTxData();
  }

  // ------------------------------------------------------------ bus monitor

  /** Can the peripheral be addressed (own address, second address or general call; A-042)? */
  private addressable(): boolean {
    return (this.oaddr1 & 0x3ff) !== 0 || (this.oaddr2 & 1) !== 0 || (this.ctlr1 & ENGC) !== 0;
  }

  /** The bus monitor runs when the peripheral is enabled and can be addressed, or the master waits for a stretched SCL. */
  private monitorWanted(): boolean {
    if (!this.measured) return this.enabled() && (this.addressable() || this.mPhase === M.WAIT_SCL || this.mPhase === M.WAIT_BUS);
    return this.enabled() || this.frozen();
  }

  /** PE was cleared in a transfer: the chip goes on watching the bus and keeps its state (measured). */
  private frozen(): boolean {
    return this.dOn === 1 && (this.mPhase !== M.IDLE || (this.sState !== S.IDLE && this.sState !== S.IGNORE) || this.sStretch);
  }

  /** Start / stop the bus monitor after a change of the configuration or of the master (at board time `atNs`, default: the current access). */
  private rearm(atNs?: number): void {
    const ctx = this.ctx;
    if (!this.monitorWanted()) {
      ctx.sched.cancel(EventKind.I2C1_PLAN);
      if (this.dOn === 1) {
        this.dOn = 0;
        if ((this.star2 & MSL) === 0) this.star2 &= ~BUSY;
        // what the monitor had looked at so far depends on the slicing of the run: an idle monitor keeps nothing of it (canonical state)
        this.scanNs = 0;
        this.scl = 1;
        this.sda = 1;
        this.busy = false;
        this.dOwn = false;
        this.dFresh = false;
        this.sState = S.IDLE;
        this.sBit = 0;
        this.sShift = 0;
        this.sAck = false;
        this.sNack = false;
      }
      return;
    }
    const eager = this.eager();
    if (this.dOn === 1 && eager && !this.wasEager) {
      // a lazy monitor becomes an eager one: the horizon must take the lines into account, and the history before now is only looked at
      this.eagerFromNs = atNs ?? ctx.keyTimeNs();
      ctx.endSlice();
    }
    this.wasEager = eager;
    if (this.dOn === 0) {
      const t = atNs ?? ctx.keyTimeNs();
      this.dOn = 1;
      ctx.endSlice(); // the lines are sensitive inputs from now on: the horizon must take them into account
      this.scanNs = t;
      // the levels of SCL / SDA at this instant are taken when the history before it is complete (the first look, `advance`)
      this.dFresh = true;
      this.dOwn = (this.star2 & MSL) !== 0;
      this.busy = this.dOwn;
      this.sState = S.IDLE;
    }
    this.plan();
  }

  private advanceToNow(): void {
    if (this.dOn === 1 && this.eager()) this.advance(this.ctx.keyTimeNs());
  }
  /** BUSY of a lazy monitor: the history up to now (STAR2, START). */
  private advanceBusy(): void {
    if (this.dOn === 1) this.advance(this.ctx.keyTimeNs());
  }

  /** Time up to which the other drivers of SDA and SCL are complete. */
  private covered(): number {
    const ctx = this.ctx;
    return Math.min(ctx.nets.coveredUntil(this.netOf(0), ctx.index), ctx.nets.coveredUntil(this.netOf(1), ctx.index));
  }

  private known(): number {
    const ctx = this.ctx;
    return Math.min(ctx.nets.nextChange(this.netOf(0), this.scanNs), ctx.nets.nextChange(this.netOf(1), this.scanNs));
  }

  /**
   * Does anything react to the bus by itself (a slave, a master waiting for SCL or for a free bus, a frozen transfer)? Otherwise the
   * monitor only keeps BUSY for the reads of STAR2 and for a START (they look at the history then): it is lazy, without events and without
   * sensitive inputs (§6.4 pravidlo 1).
   */
  private eager(): boolean {
    // the own master samples the lines in its own events (pravidlo 1); it needs the monitor only while it waits for SCL or for a free bus
    return this.addressable() || this.mPhase === M.WAIT_SCL || this.mPhase === M.WAIT_BUS || (!this.enabled() && this.frozen()) || this.sStretch;
  }

  private plan(): void {
    const ctx = this.ctx;
    ctx.sched.cancel(EventKind.I2C1_PLAN);
    if (this.dOn === 0 || !this.eager()) return;
    const known = this.known();
    const covered = this.covered();
    const want = known < covered ? known : covered;
    if (want === Infinity) return;
    const cycle = ctx.time.firstCycleAtOrAfter(want) + 1;
    if (known >= covered && cycle <= ctx.cpu.cycles) return; // the next run looks again (`onRunStart`)
    ctx.sched.schedule(cycle, EventKind.I2C1_PLAN);
  }

  private onPlan(cycle: number): void {
    this.advance(this.ctx.time.timeOf(cycle));
    this.plan();
  }

  /** Earliest change of SDA / SCL in the history that the bus monitor has not looked at yet (see `Exti.unscannedNs`). */
  unscannedNs(): number {
    if (this.dOn === 0 || !this.eager()) return Infinity;
    const c = this.known();
    return c === Infinity ? Infinity : this.ctx.time.timeOf(this.ctx.time.firstCycleAtOrAfter(c) + 1);
  }

  onLocalChange(): void {
    if (this.dOn === 1 && this.eager()) {
      this.advance(this.ctx.keyTimeNs());
      this.plan();
    }
  }

  settle(toNs: number): void {
    this.ctx.sched.cancel(EventKind.I2C1_PLAN);
    if (this.dOn === 1) this.advance(toNs, false);
  }

  onClockChange(): void {
    if (this.dOn === 1) this.plan();
  }

  onRunStart(): void {
    if (this.dOn === 1) this.plan();
  }

  /** Look at the changes of SDA and SCL up to `toNs` (exclusive) in key order. */
  private advance(toNs: number, clamp = true): void {
    const ctx = this.ctx;
    if (this.dOn === 0) return;
    const covered = this.covered();
    if (clamp && covered < toNs) toNs = covered;
    if (toNs <= this.scanNs) return;
    const nets = ctx.nets;
    const scl = this.netOf(0);
    const sda = this.netOf(1);
    if (this.dFresh) {
      this.dFresh = false;
      this.scl = nets.levelBefore(scl, this.scanNs);
      this.sda = nets.levelBefore(sda, this.scanNs);
      if (this.scl === 0 || this.sda === 0) this.busy = true;
    }
    const keys: Array<[number, number, number]> = [];
    nets.forEachChange(scl, this.scanNs, toNs, (t, i, s) => keys.push([t, i, s]));
    nets.forEachChange(sda, this.scanNs, toNs, (t, i, s) => keys.push([t, i, s]));
    keys.sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2]);
    // a change of this chip is the own master's only while it is a master (a pin put into the analog mode is not: measured analog)
    const ownMaster = !this.measured || (this.star2 & MSL) !== 0 || this.mPhase !== M.IDLE;
    for (const [t, i, s] of keys) this.lines(t, i === ctx.index && ownMaster, (nets.read(scl, t, i, s + 1) & 1) as 0 | 1, (nets.read(sda, t, i, s + 1) & 1) as 0 | 1);
    this.scanNs = toNs;
  }

  /** SCL and SDA have the levels `c` and `d` from `t` on; `own`: this chip made the change. */
  private lines(t: number, own: boolean, c: 0 | 1, d: 0 | 1): void {
    if (c === this.scl && d === this.sda) return;
    const pc = this.scl;
    const pd = this.sda;
    this.scl = c;
    this.sda = d;
    // BUSY: a low level on SCL or SDA (TRM 13.11.7; measured: analog, SCL alone low)
    if (this.measured && !this.busy && (c === 0 || d === 0) && !(pc === 1 && c === 1)) {
      this.busy = true;
      if (this.eager()) this.act(t, A.BUSY_SET);
    }
    if (pc === 1 && c === 1) {
      // START / STOP made by this chip's own master (the change has the chip's index) are not for the slave
      if (pd === 1 && d === 0) this.onStartSeen(t, own);
      else if (pd === 0 && d === 1) this.onStopSeen(t, own);
    } else if (pc !== c) {
      if (c === 1) this.onSclRise(t, d);
      else this.onSclFall(t);
    }
  }

  /** The clocks run again at `t` (the standby): what happened meanwhile was not seen, a level that is another one now is an edge. */
  onClockRestart(t: number): void {
    if (this.dOn === 0) return;
    const { nets } = this.ctx;
    if (this.dFresh) this.advance(t, false);
    else {
      this.scanNs = t;
      this.lines(t, false, nets.levelBefore(this.netOf(0), t), nets.levelBefore(this.netOf(1), t));
    }
    this.plan();
  }

  /** Schedule action `a` a synchronizer delay after the edge at board time `t` (what drives SDA: `hold` cycles after it, measured). */
  private act(t: number, a: number, arg = 0): void {
    const ctx = this.ctx;
    if (t < this.eagerFromNs) return; // an edge from the time the monitor was lazy
    const delay = this.measured && (a === A.SDA || a === A.TX_BIT || a === A.TX_NEXT) ? this.hold() : SYNC_CYCLES;
    // A reaction may fall inside the instruction the chip executed when the edge came (the horizon stops the chip at the first instruction
    // that starts after edge + lookahead, lookahead < reaction): like every event inside an instruction it then runs right after it, with
    // its own cycle; the history of the pin gets its own time, and the chip's progress (the look it owed at the edge) covered it (§6.4).
    const cycle = ctx.time.firstCycleAtOrAfter(t) + delay;
    ctx.sched.schedule(cycle, EventKind.I2C1_ACT, 0, (a & 15) | (arg << 4));
  }

  private onStartSeen(t: number, own: boolean): void {
    this.busy = true;
    // another master's START in the middle of a byte of this master: BERR, the master goes on (TRM 13.5.1, measured: arlo.1 to 3)
    if (this.measured && !own && (this.star2 & MSL) !== 0 && this.mByteFromNs >= 0 && t > this.mByteFromNs && (this.mByteToNs < 0 || t < this.mByteToNs)) this.setFlags1(BERR);
    if (!this.eager()) return; // a lazy monitor keeps BUSY only (STAR2 reads it from `busy`)
    if (own) this.dOwn = true;
    this.act(t, A.START_DET, this.dOwn ? 1 : 0);
    if (this.dOwn) return;
    if ((this.sState === S.RX || this.sState === S.TX) && this.sBit > (this.measured ? 1 : 0) && this.sBit < 9) this.act(t, A.FLAGS, BERR);
    if (this.sState === S.RX || this.sState === S.TX) this.sRestarted = true;
    // a (repeated) START: a new address follows; a slave that drove SDA lets go
    if (this.sAck || this.sState === S.TX) this.act(t, A.SDA, 1);
    this.sAck = false;
    this.sNack = false;
    this.sState = S.ADDR;
    this.sBit = 0;
    this.sShift = 0;
  }

  private onStopSeen(t: number, own: boolean): void {
    this.busy = false;
    if (!this.eager()) return;
    if (own || this.dOwn) {
      this.dOwn = false;
      this.act(t, A.STOP_DET, 0);
      this.sState = S.IDLE;
      this.sBit = 0;
      return;
    }
    const inByte = this.sState === S.RX || this.sState === S.TX || this.sState === S.ADDR || this.sState === S.ADDR10;
    // a STOP in the middle of a byte, or behind another address after a restart of an addressed transfer: BERR (measured: berr.stop, sample.hold-fall)
    if (!own && this.measured && ((inByte && this.sBit > 1 && this.sBit < 9) || (this.sState === S.IGNORE && this.sRestarted))) this.act(t, A.FLAGS, BERR);
    if (!own && !this.measured && (this.sState === S.RX || this.sState === S.TX) && this.sBit > 0 && this.sBit < 9) this.act(t, A.FLAGS, BERR);
    // STOPF behind a START without an address and behind an addressed transfer, not behind another address or a NACK (measured: analog, filter.sda,
    // berr.start, sample.hold-fall, txn.read1)
    const stopf = this.measured ? (this.sState !== S.IDLE && this.sState !== S.IGNORE) || this.sAddressedTxn : this.sState === S.RX || this.sState === S.TX;
    this.sAddressedTxn = false;
    this.sRestarted = false;
    this.act(t, A.STOP_DET, stopf && !own ? 1 : 0);
    this.sState = S.IDLE;
    this.sBit = 0;
    this.sAck = false;
    this.sMatch &= ~8;
  }

  private onSclRise(t: number, sda: 0 | 1): void {
    if (this.mPhase === M.WAIT_SCL) this.act(t, A.MASTER_SCL_HIGH);
    if (this.dOwn || this.sState === S.IDLE || this.sState === S.IGNORE) return;
    this.sBit++;
    if (this.sBit <= 8) {
      if (this.sState !== S.TX) this.sShift = ((this.sShift << 1) | sda) & 0xff;
    } else if (this.sState === S.TX) {
      this.sNack = sda === 1;
    }
  }

  private onSclFall(t: number): void {
    if (this.dOwn || this.sState === S.IDLE || this.sState === S.IGNORE) return;
    if (this.sBit === 8) {
      switch (this.sState) {
        case S.ADDR: {
          const m = this.matchAddress(this.sShift);
          if (m < 0) {
            this.sState = S.IGNORE;
            return;
          }
          this.sMatch = m;
          this.sAck = (this.ctlr1 & ACK) !== 0;
          if (this.sAck) this.act(t, A.SDA, 0);
          else this.sState = S.IGNORE;
          return;
        }
        case S.ADDR10: {
          const own = this.oaddr1 & 0xff;
          if (this.sShift !== own) {
            this.sState = S.IGNORE;
            return;
          }
          this.sAck = (this.ctlr1 & ACK) !== 0;
          if (this.sAck) this.act(t, A.SDA, 0);
          else this.sState = S.IGNORE;
          return;
        }
        case S.RX:
          this.sAck = (this.ctlr1 & ACK) !== 0;
          // a PEC byte asked for (CTLR1.PEC) that does not match is not acknowledged (TRM 13.10, measured: pec.2)
          if ((this.ctlr1 & (ENPEC | PEC)) === (ENPEC | PEC) && this.sShift !== this.pec) this.sAck = false;
          if (!this.sAck) this.sAddressedTxn = false; // no STOPF behind a byte the slave did not acknowledge (measured: pec.2)
          if (this.sAck) this.act(t, A.SDA, 0);
          return;
        case S.TX:
          this.act(t, A.SDA, 1); // the master acknowledges
          return;
        default:
          return;
      }
    }
    if (this.sBit === 9) {
      this.sBit = 0;
      const acked = this.sAck;
      this.sAck = false;
      switch (this.sState) {
        case S.ADDR: {
          if (acked) this.act(t, A.SDA, 1);
          // a 10-bit header (11110xx0) is followed by the second address byte; with R after a repeated START it addresses directly
          if ((this.sMatch & 8) !== 0 && (this.sShift & 1) === 0) {
            this.sState = S.ADDR10;
            return;
          }
          const tra = (this.sShift & 1) === 1 ? 1 : 0;
          this.sState = tra === 1 ? S.TX : S.RX;
          this.sAddressedTxn = true;
          this.sRestarted = false;
          this.act(t, A.ADDR_MATCH, tra | (this.sMatch & 6));
          return;
        }
        case S.ADDR10:
          if (acked) this.act(t, A.SDA, 1);
          this.sState = S.RX;
          this.sMatch |= 16; // a later header with R addresses this slave as a transmitter
          this.act(t, A.ADDR_MATCH, 0);
          return;
        case S.RX:
          if (acked) this.act(t, A.SDA, 1);
          this.act(t, A.RX_BYTE, this.sShift);
          if (!acked && this.measured) this.sState = S.IGNORE; // behind its own NACK the slave waits for a START (measured: pec.2, no STOPF)
          return;
        case S.TX:
          if (this.sNack) {
            this.act(t, A.FLAGS, AF);
            this.sState = S.IGNORE;
            this.sAddressedTxn = false;
            return;
          }
          this.act(t, A.TX_NEXT);
          return;
        default:
          return;
      }
    }
    // a data bit of a slave transmitter
    if (this.sState === S.TX && this.sBit >= 1 && this.sBit <= 7) this.act(t, A.TX_BIT, 7 - this.sBit);
  }

  /** −1: not addressed; else bit1 DUALF, bit2 GENCALL, bit3 a 10-bit header matched (TRM 13.4). */
  private matchAddress(b: number): number {
    const a7 = b >>> 1;
    if ((this.oaddr1 & (1 << 15)) !== 0) {
      // 10-bit mode: the header 11110xx carries bits 9:8 (TRM 13.11.3)
      if ((b & 0xf8) === 0xf0 && ((b >>> 1) & 3) === ((this.oaddr1 >>> 8) & 3)) {
        if ((b & 1) === 1 && (this.sMatch & 16) === 0) return -1; // a read needs the full address first
        return 8;
      }
    } else if (a7 === ((this.oaddr1 >>> 1) & 0x7f) && (this.oaddr1 & 0xfe) !== 0) return 0;
    if ((this.oaddr2 & 1) !== 0 && a7 === ((this.oaddr2 >>> 1) & 0x7f)) return 2;
    if ((this.ctlr1 & ENGC) !== 0 && b === 0) return 4;
    return -1;
  }

  // ------------------------------------------------------------ slave actions

  private stretch(t: number): void {
    if ((this.ctlr1 & NOSTRETCH) !== 0) return;
    this.sStretch = true;
    this.line(0, true, t);
  }

  /** Release the stretched SCL `releaseCycles` after the access that allows it (measured), or after PE = 1 when PE is 0 now. */
  private releaseStretch(): void {
    if (!this.sStretch) return;
    if (!this.enabled()) {
      this.pendingRelease = true;
      return;
    }
    if (!this.measured) return this.releaseNow();
    this.ctx.sched.schedule(this.nowCycle() + releaseCycles(this.ctlr2 & 0x3f), EventKind.I2C1_ACT, 0, A.RELEASE);
  }

  private releaseNow(): void {
    if (!this.sStretch) return;
    this.sStretch = false;
    this.line(0, false);
  }

  private onAction(cycle: number, a: number, arg: number): void {
    const t = this.ctx.time.timeOf(cycle);
    switch (a) {
      case A.SDA:
        this.line(1, arg === 0, t);
        return;
      case A.START_DET:
        if (arg === 0) {
          this.pec = 0;
          this.star2 &= ~(TRA | DUALF | GENCALL);
          this.star1 &= ~(TXE | BTF);
          // a byte prefetched for a read that the master ended with NACK is not sent in the next transfer (A-042)
          this.txFull = false;
          this.releaseNow();
        }
        this.star2 |= BUSY;
        this.updateIrq();
        return;
      case A.STOP_DET:
        if ((this.star2 & MSL) === 0) this.star2 &= ~(BUSY | TRA | DUALF | GENCALL); // cleared by a STOP (TRM 13.11.7; measured)
        if (arg === 1) {
          this.star2 &= ~TRA;
          this.star1 &= ~(TXE | BTF);
          this.txFull = false;
          this.releaseNow();
          this.line(1, false, t);
          this.setFlags1(STOPF);
        } else this.updateIrq();
        // a START asked for while the bus was busy: T_low + 3 after the STOP (measured)
        if (this.mPhase === M.WAIT_BUS) this.schedMaster(this.measured ? cycle - SYNC_CYCLES + this.clockCycles().low + 3 : cycle + this.clockCycles().high, M.START_SDA);
        return;
      case A.FLAGS:
        this.setFlags1(arg);
        if ((arg & AF) !== 0) this.line(1, false, t);
        return;
      case A.ADDR_MATCH: {
        if ((this.ctlr1 & ENPEC) !== 0) this.pec = crc8(0, ((this.sShift & 0xfe) | (arg & 1)) & 0xff);
        if ((arg & 1) !== 0) this.star2 |= TRA;
        else this.star2 &= ~TRA;
        if ((arg & 2) !== 0) this.star2 |= DUALF;
        if ((arg & 4) !== 0) this.star2 |= GENCALL;
        this.star2 |= BUSY;
        this.stretch(t);
        this.setFlags1((arg & 1) !== 0 ? ADDR | TXE : ADDR);
        return;
      }
      case A.RX_BYTE:
        if ((this.ctlr1 & ENPEC) !== 0) {
          if ((this.ctlr1 & PEC) !== 0) {
            if (arg !== this.pec) this.star1 |= PECERR;
            this.ctlr1 &= ~PEC;
          }
          this.pec = crc8(this.pec, arg & 0xff);
        }
        if ((this.star1 & RXNE) === 0) {
          this.rxDr = arg & 0xff;
          this.setFlags1(RXNE);
          return;
        }
        if ((this.ctlr1 & NOSTRETCH) !== 0) {
          this.setFlags1(OVR); // the new byte is lost (TRM 13.5.4)
          return;
        }
        this.sRxPending = true;
        this.sHeld = arg & 0xff;
        this.stretch(t);
        this.setFlags1(BTF);
        return;
      case A.TX_NEXT:
        if ((this.ctlr1 & ENPEC) !== 0) this.pec = crc8(this.pec, this.sTxShift);
        if (!this.txFull && (this.ctlr1 & (ENPEC | PEC)) === (ENPEC | PEC)) {
          // the PEC of the model; the chip sends another byte (Q-038)
          this.ctx.warn('W-I2C', 'I2C1: a slave transmitter sends the PEC: the CH32V003 sends a wrong byte (Q-038)');
          this.ctlr1 &= ~PEC;
          this.sTxShift = this.pec;
          this.line(1, (this.sTxShift & 0x80) === 0, t);
          return;
        }
        if (this.txFull) {
          this.sTxShift = this.txDr;
          this.txFull = false;
          this.line(1, (this.sTxShift & 0x80) === 0, t);
          this.setFlags1(TXE);
          return;
        }
        if ((this.ctlr1 & NOSTRETCH) !== 0) {
          // underrun: the shift register goes out again; it holds the byte that went through it last, the address of a read (measured: nostretch)
          if (this.measured) this.sTxShift = this.sShift;
          this.line(1, (this.sTxShift & 0x80) === 0, t);
          this.setFlags1(OVR);
          return;
        }
        this.stretch(t);
        this.setFlags1(TXE | BTF);
        return;
      case A.TX_BIT:
        this.line(1, ((this.sTxShift >>> arg) & 1) === 0, t);
        return;
      case A.MASTER_SCL_HIGH:
        if (this.mPhase === M.WAIT_SCL) {
          this.mPhase = M.IDLE;
          // the high period counts from the moment SCL rose (measured: as long as without stretching)
          this.highPeriod(this.measured ? cycle - SYNC_CYCLES : cycle, this.mWait, cycle);
          this.rearm(t);
        }
        return;
      case A.MSDA:
        this.line(1, arg === 1, t);
        return;
      case A.RELEASE:
        this.releaseNow();
        return;
      case A.BUSY_SET:
        this.star2 |= BUSY;
        return;
      default:
        return;
    }
  }

  /** Data for a slave transmitter (DATAR written): the first byte after ADDR, or the byte after BTF. */
  private slaveTxData(): void {
    if ((this.star2 & TRA) === 0 || (this.star2 & MSL) !== 0) return;
    if ((this.star1 & ADDR) !== 0) return; // SCL stays stretched until ADDR is cleared
    this.slaveTxGo();
  }

  /** A stretched slave transmitter with data goes on: bit 7 on SDA, SCL released. */
  private slaveTxGo(): void {
    if (!this.sStretch || !this.txFull) return;
    this.sTxShift = this.txDr;
    this.txFull = false;
    this.star1 &= ~BTF;
    this.line(1, (this.sTxShift & 0x80) === 0);
    this.setFlags1(TXE);
    this.releaseStretch();
  }

  /** ADDR cleared (STAR1 then STAR2 read). */
  private addrCleared(): void {
    if ((this.star2 & MSL) !== 0) {
      this.masterResume();
      return;
    }
    if ((this.star2 & TRA) !== 0) this.slaveTxGo();
    else this.releaseStretch();
  }

  /** DATAR read by the software (or the DMA). */
  private readData(): number {
    const v = this.rxDr;
    const seen = this.sr1Seen;
    this.sr1Seen = 0;
    this.star1 &= ~RXNE;
    if ((this.star2 & MSL) !== 0 || this.mRxPending) {
      if (this.mRxPending) this.masterResume();
    } else if (this.sRxPending) {
      // BTF: the byte of the shift register moves on, the stretched SCL is released
      this.sRxPending = false;
      this.rxDr = this.sHeld;
      this.star1 &= ~BTF;
      this.star1 |= RXNE;
      this.releaseStretch();
    }
    void seen;
    this.updateIrq();
    return v;
  }

  // ------------------------------------------------------------ interrupts

  private setFlags1(mask: number): void {
    this.star1 |= mask;
    this.updateIrq();
  }

  private evLevel(): boolean {
    const s = this.star1;
    if ((this.ctlr2 & ITEVTEN) === 0) return false;
    if ((s & EVENTS) !== 0) return true;
    return (this.ctlr2 & ITBUFEN) !== 0 && (s & (TXE | RXNE)) !== 0;
  }

  private erLevel(): boolean {
    return (this.ctlr2 & ITERREN) !== 0 && (this.star1 & ERRORS) !== 0;
  }

  /** DMA request of the transmitter: TXE with DMAEN (TRM 13.9, table 8-2: channel 6). */
  dmaTxLevel(): boolean {
    return (this.ctlr2 & DMAEN) !== 0 && (this.star1 & TXE) !== 0 && (this.star1 & (SB | ADDR | ADD10)) === 0;
  }

  /** DMA request of the receiver: RXNE with DMAEN (channel 7). */
  dmaRxLevel(): boolean {
    return (this.ctlr2 & DMAEN) !== 0 && (this.star1 & RXNE) !== 0;
  }

  private updateIrq(): void {
    this.dma?.poke();
    const ev = this.evLevel();
    if (ev && !this.irqEv) this.pfic.setPending(this.def.irq['EV']!);
    this.irqEv = ev;
    const er = this.erLevel();
    if (er && !this.irqEr) this.pfic.setPending(this.def.irq['ER']!);
    this.irqEr = er;
  }

  onInterruptReturn(irq: number): void {
    if (irq === this.def.irq['EV']!) this.irqEv = false;
    else if (irq === this.def.irq['ER']!) this.irqEr = false;
    else return;
    this.updateIrq();
  }

  // -------------------------------------------------- sensitive input, lookahead

  /**
   * SDA and SCL while the bus monitor runs (docs/I2C.md): the reactions of the slave (ACK, data bits, stretching, flags) and of the
   * master to a stretched clock come a synchronizer delay after an edge, so that is the lookahead (a lower bound at the fastest clock).
   */
  sensitiveInputs(): readonly SensitiveInput[] {
    if (this.dOn === 0 || !this.eager()) return [];
    if (this.mPhase === M.WAIT_SCL && !this.addressable()) return [{ netId: this.netOf(0).id, source: 'I2C1.SCL', lookaheadNs: LOOKAHEAD_NS, notBeforeNs: 0 }];
    return [
      { netId: this.netOf(0).id, source: 'I2C1.SCL', lookaheadNs: LOOKAHEAD_NS, notBeforeNs: 0 },
      { netId: this.netOf(1).id, source: 'I2C1.SDA', lookaheadNs: LOOKAHEAD_NS, notBeforeNs: 0 },
    ];
  }

  /** STAR2 as read: the PEC in bits 15:8 with ENPEC, BUSY 0 while PE = 0 (measured). */
  private star2Value(): number {
    let v = (this.ctlr1 & ENPEC) !== 0 ? this.star2 | (this.pec << 8) : this.star2;
    if (this.dOn === 1 && !this.eager()) v = this.busy || (this.star2 & MSL) !== 0 ? v | BUSY : v & ~BUSY;
    return this.enabled() || !this.measured ? v : v & ~BUSY;
  }

  // ------------------------------------------------------------------ bus

  /** Interruptible read (§5.4, §6.4 pravidlo 1): STAR1 / STAR2 / DATAR of a running bus monitor depend on the lines up to now. */
  syncCheck(offset: number, _width: number, bus: Bus): boolean {
    const o = offset & ~3;
    if (this.dOn === 0 || (o !== 0x10 && o !== 0x14 && o !== 0x18)) return false;
    if (!this.eager() && o !== 0x18) return false; // a lazy monitor: only BUSY in STAR2 depends on the lines
    const ctx = this.ctx;
    const t = ctx.keyTimeNs();
    for (const k of [0, 1] as const) {
      const net = this.netOf(k);
      if (ctx.nets.firstInvalid(net, t, ctx.index, ctx.netSeq.value) !== null) {
        bus.syncNetId = net.id;
        bus.syncTimeNs = t;
        return true;
      }
    }
    return false;
  }

  /** CTLR1 and the own addresses switch the bus monitor on and off; DATAR depends on what it has seen up to now (docs/CAUSAL.md rule 5). */
  touchesInputs(offset: number): boolean {
    const o = offset & ~3;
    return o === 0x00 || o === 0x08 || o === 0x0c || (o === 0x10 && this.dOn === 1 && this.eager());
  }

  private checkClock(): void {
    if (this.ctx.clockOn(this.def)) return; // I2C1EN (TRM 3.4.8)
    this.ctx.warn('W-CLK', 'I2C1 accessed while its clock is disabled (RCC_APB1PCENR.I2C1EN)');
    if (this.ctx.strict) this.ctx.bus.status = BusStatus.FAULT;
  }

  peek32(off: number): number {
    switch (off & ~3) {
      case 0x00: return this.ctlr1;
      case 0x04: return this.ctlr2;
      case 0x08: return this.oaddr1;
      case 0x0c: return this.oaddr2;
      case 0x10: return this.rxDr;
      case 0x14: return this.star1;
      case 0x18: return this.star2Value();
      case 0x1c: return this.ckcfgr;
      default: return 0;
    }
  }

  read32(off: number): number {
    this.checkClock();
    switch (off & ~3) {
      case 0x10:
        this.advanceToNow();
        return this.readData();
      case 0x14:
        if (this.measured && (this.star2 & MSL) !== 0) this.advanceBusy();
        else this.advanceToNow();
        this.sr1Seen = this.star1 & EVENTS;
        return this.star1;
      case 0x18: {
        this.advanceBusy();
        const v = this.star2Value();
        if ((this.sr1Seen & ADDR) !== 0 && (this.star1 & ADDR) !== 0) {
          this.star1 &= ~ADDR;
          this.sr1Seen &= ~ADDR;
          this.updateIrq();
          this.addrCleared();
        }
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
        if ((v & 0x3f) !== 0 && ((v & 0x3f) < 2 || (v & 0x3f) > 36)) this.ctx.warn('W-I2C', `I2C1: CTLR2.FREQ = ${v & 0x3f} is outside 2…36 MHz (TRM 13.11.2)`);
        this.ctlr2 = v & 0x1f3f;
        this.updateIrq();
        return;
      case 0x08:
        this.oaddr1 = v & 0x83ff;
        this.advanceToNow();
        this.rearm();
        return;
      case 0x0c:
        this.oaddr2 = v & 0xff;
        this.advanceToNow();
        this.rearm();
        return;
      case 0x10:
        this.advanceToNow();
        this.writeData(v);
        return;
      case 0x14:
        // the error flags are cleared by writing 0 (RW0), the others are read-only
        this.star1 &= ~(ERRORS & ~v);
        this.updateIrq();
        return;
      case 0x1c:
        this.ckcfgr = v & (CCR_MASK | DUTY | FS);
        return;
      default:
        return;
    }
  }

  private writeCtlr1(v: number): void {
    const old = this.ctlr1;
    this.advanceToNow();
    if ((v & SWRST) !== 0) {
      this.softReset();
      this.ctlr1 = SWRST;
      return;
    }
    if ((v & SMBUS) !== 0) this.ctx.warn('W-I2C', 'I2C1: SMBus is not emulated (the bits of SMBus do not hold on the CH32V003)');
    // bits 1 to 3 do not hold, bit 4 does (measured: regs.ones); ACK, POS and PEC hold only with PE = 1
    this.ctlr1 = v & (this.measured ? 0x9ff1 : 0x9fe1);
    if ((v & ENPEC) === 0) this.pec = 0;
    if ((old & PE) === 0 && (v & PE) !== 0) {
      this.ctx.erc?.i2cLines(this.activePins());
      if (!this.frozen()) {
        this.line(0, false);
        this.line(1, false);
      }
    }
    if ((this.sr1Seen & STOPF) !== 0 && (this.star1 & STOPF) !== 0) {
      this.star1 &= ~STOPF; // STOPF: STAR1 read, then CTLR1 written (TRM 13.11.6)
      this.sr1Seen &= ~STOPF;
    }
    if ((v & PE) === 0) {
      // PE = 0 stops nothing in a transfer: the lines and the flags stay, the clock of a master stands (measured: swrst.0, swrst.2)
      if ((old & PE) !== 0) {
        if (this.mPhase !== M.IDLE && this.mPhase !== M.HOLD && this.mPhase !== M.WAIT_SCL) this.ctx.warn('W-I2C', 'I2C1: PE cleared while the master clocks: its clock stands until PE = 1');
        this.ctx.sched.cancel(EventKind.I2C1_RUN);
        if (!this.measured || !this.frozen()) this.disable();
      }
      this.ctlr1 &= ~(START | STOP | ACK | POS | PEC);
      this.rearm();
      this.updateIrq();
      return;
    }
    if ((old & PE) === 0) this.resume();
    if ((v & START) !== 0 && (old & START) === 0) this.requestStart();
    if ((v & STOP) !== 0 && (old & STOP) === 0) {
      if ((this.star2 & MSL) !== 0) {
        if (this.mPhase === M.HOLD) this.masterResume();
      } else {
        // a slave: release the lines after the current byte (TRM 13.11.1); here at once. The bit stays on the CH32V003 (measured: arlo.0)
        this.releaseStretch();
        this.line(1, false);
        if (!this.measured) this.ctlr1 &= ~STOP;
      }
    }
    this.rearm();
    this.updateIrq();
  }

  /** PE = 1 again after a PE = 0 in a transfer: a deferred release, a clock that stood. */
  private resume(): void {
    if (this.pendingRelease) {
      this.pendingRelease = false;
      this.releaseStretch();
    }
    const now = this.nowCycle();
    if (this.mPhase === M.RISE || this.mPhase === M.FALL || this.mPhase === M.START_SCL || this.mPhase === M.START_SDA || this.mPhase === M.RS_RISE ||
      this.mPhase === M.RS_SDA || this.mPhase === M.STOP_RISE || this.mPhase === M.STOP_SDA || this.mPhase === M.STOP_SDA_LOW) this.schedMaster(now, this.mPhase);
  }

  /** PE cleared outside a transfer: the lines are released (TRM 13.11); the flags stay (measured). */
  private disable(): void {
    const ctx = this.ctx;
    ctx.sched.cancel(EventKind.I2C1_RUN);
    ctx.sched.cancel(EventKind.I2C1_ACT);
    if ((this.star2 & MSL) !== 0 && this.mPhase !== M.IDLE) ctx.warn('W-I2C', 'I2C1: PE cleared during a transfer: the lines are released');
    this.line(0, false);
    this.line(1, false);
    this.mPhase = M.IDLE;
    this.mRxPending = false;
    this.sRxPending = false;
    this.sStretch = false;
    this.sState = S.IDLE;
    this.ctlr1 &= ~(START | STOP | ACK);
    this.txFull = false;
    this.rearm();
    this.updateIrq();
  }

  private softReset(): void {
    const ctx = this.ctx;
    ctx.sched.cancel(EventKind.I2C1_RUN);
    ctx.sched.cancel(EventKind.I2C1_ACT);
    ctx.sched.cancel(EventKind.I2C1_PLAN);
    this.ctlr1 = 0;
    this.line(0, false);
    this.line(1, false);
    this.ctlr2 = this.oaddr1 = this.oaddr2 = this.star1 = this.star2 = this.ckcfgr = 0;
    this.sr1Seen = 0;
    this.rxDr = this.txDr = 0;
    this.txFull = false;
    this.mPhase = M.IDLE;
    this.mRxPending = false;
    this.m10Done = false;
    this.mPec = false;
    this.mNacked = false;
    this.mByteFromNs = -1;
    this.mByteToNs = -1;
    this.ackLatch = 0;
    this.pec = 0;
    this.pendingRelease = false;
    this.eagerFromNs = 0;
    this.wasEager = false;
    this.stuck = false;
    this.dOn = 0;
    this.sState = S.IDLE;
    this.sStretch = false;
    this.sRxPending = false;
    this.sMatch = 0;
    this.sHeld = 0;
    this.sShift = 0;
    this.sTxShift = 0;
    this.sAddressedTxn = false;
    this.sRestarted = false;
    this.dOwn = false;
    this.updateIrq();
  }

  reset(): void {
    this.softReset();
    this.irqEv = false;
    this.irqEr = false;
    const remap = this.afio.mapping(this.def);
    if (remap !== this.remap) this.claimPins(this.remap, false);
    this.remap = remap;
    // the lines of the current mapping are released (open drain: high through the pull-up of the board)
    this.claimPins(remap, true);
  }

  visitState(a: StateArchive): void {
    this.ctlr1 = a.num('ctlr1', this.ctlr1);
    this.ctlr2 = a.num('ctlr2', this.ctlr2);
    this.oaddr1 = a.num('oaddr1', this.oaddr1);
    this.oaddr2 = a.num('oaddr2', this.oaddr2);
    this.star1 = a.num('star1', this.star1);
    this.star2 = a.num('star2', this.star2);
    this.ckcfgr = a.num('ckcfgr', this.ckcfgr);
    this.sr1Seen = a.num('sr1Seen', this.sr1Seen);
    this.rxDr = a.num('rxDr', this.rxDr);
    this.txDr = a.num('txDr', this.txDr);
    this.txFull = a.bool('txFull', this.txFull);
    // master
    this.mByte = a.num('mByte', this.mByte);
    this.mRxByte = a.num('mRxByte', this.mRxByte);
    this.mPhase = a.i8('mPhase', this.mPhase);
    this.mBit = a.i8('mBit', this.mBit);
    this.mWhat = a.i8('mWhat', this.mWhat);
    this.mAck = a.i8('mAck', this.mAck);
    this.mWait = a.i8('mWait', this.mWait);
    this.mTx = a.bool('mTx', this.mTx);
    this.mRxPending = a.bool('mRxPending', this.mRxPending);
    this.m10Done = a.bool('m10Done', this.m10Done);
    this.mPec = a.bool('mPec', this.mPec);
    this.mNacked = a.bool('mNacked', this.mNacked);
    this.mByteFromNs = a.num('mByteFromNs', this.mByteFromNs);
    this.mByteToNs = a.num('mByteToNs', this.mByteToNs);
    this.ackLatch = a.i8('ackLatch', this.ackLatch);
    this.pec = a.u8('pec', this.pec);
    this.pendingRelease = a.bool('pendingRelease', this.pendingRelease);
    this.eagerFromNs = a.num('eagerFromNs', this.eagerFromNs);
    this.wasEager = a.bool('wasEager', this.wasEager);
    this.sAddressedTxn = a.bool('sAddressedTxn', this.sAddressedTxn);
    this.sRestarted = a.bool('sRestarted', this.sRestarted);
    this.stuck = a.bool('stuck', this.stuck);
    // slave and the monitor of the bus
    this.scanNs = a.num('scanNs', this.scanNs);
    this.sShift = a.num('sShift', this.sShift);
    this.sTxShift = a.num('sTxShift', this.sTxShift);
    this.sMatch = a.num('sMatch', this.sMatch);
    this.sHeld = a.num('sHeld', this.sHeld);
    this.dOn = a.i8('dOn', this.dOn);
    this.scl = a.i8('scl', this.scl);
    this.sda = a.i8('sda', this.sda);
    this.sState = a.i8('sState', this.sState);
    this.sBit = a.i8('sBit', this.sBit);
    this.busy = a.bool('busy', this.busy);
    this.sAck = a.bool('sAck', this.sAck);
    this.sNack = a.bool('sNack', this.sNack);
    this.sStretch = a.bool('sStretch', this.sStretch);
    this.sRxPending = a.bool('sRxPending', this.sRxPending);
    this.dOwn = a.bool('dOwn', this.dOwn);
    this.dFresh = a.bool('dFresh', this.dFresh);
    this.irqEv = a.bool('irqEv', this.irqEv);
    this.irqEr = a.bool('irqEr', this.irqEr);
    this.remap = a.u8('remap', this.remap);
  }
}
