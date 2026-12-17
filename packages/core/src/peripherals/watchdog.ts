// IWDG (TRM chapter 4) and WWDG (TRM chapter 5) of the CH32V003; ZADANI.md §8.6, A-011. As measured on two chips 2026-12-17 (docs/PWR.md; lines of firmware/probe_pwr_a, PA, in
// calibration/2026-12-17/). The CH32V00x has not been measured and keeps the former model (watchdog-v00x.ts).
//
// IWDG (APB1, 0x40003000): CTLR (keys) +0: 0x5555 opens the write access to PSCR and RLDR, every other key closes it, 0xAAAA loads the counter, 0xCCCC starts the watchdog; PSCR +4 (3 bits,
// divider 4 · 2^PR, PR = 7 acts like 6), RLDR +8 (12 bits), STATR +0xC (PVU 0, RVU 1). Everything behind the registers happens at rising edges of the LSI (`LsiSignal.count`), independent of
// HCLK; `f` is the number of the last edge before the access:
//  - a new PSCR or RLDR is in force at edge f + 2 and its flag in STATR falls then; with the LSI off it waits (PA iwdg.upd.*, iwdg.nolsi). RLDR reads its old value until then, PSCR the new one
//    (PA iwdg.upd.twice). A new PSCR starts the prescaler anew, whatever its value (PA iwdg.live.4, .12 to .14);
//  - 0xCCCC starts the prescaler at edge f + 1 and the counter with the value of the reset, 0xFFF, NOT with RLDR (PA iwdg.order.0 to .2, iwdg.live.0). Once more it does nothing, it does not
//    feed (PA iwdg.live.7, .11);
//  - 0xAAAA loads the counter at edge f + 3 (PA iwdg.late.*) with what RLDR holds then (PA iwdg.live.15 to .17), also before 0xCCCC (PA iwdg.order.3, iwdg.live.17); the prescaler runs on;
//  - every turn of the prescaler takes one from the counter, the one that finds it 0 resets the chip: RLDR + 1 turns from a start with 0xAAAA before it (PA iwdg.period), between RLDR and
//    RLDR + 1 turns behind a feed.
// The counter is not ticked: the edge of the reset follows from the state and one event of the chip scheduler resets the chip then (SYSRESET with the IWDGRSTF flag, A-027: SRAM survives).
// Because board time stands while the board is stopped (A-011) the watchdog stands with it. It cannot be stopped once started (only a reset does) and runs on in the standby (PB dog.*).
//
// WWDG (APB1, 0x40002C00): CTLR +0 (T[6:0] counter, WDGA 7), CFGR +4 (W[6:0] window, WDGTB[8:7], EWI 9), STATR +8 (EWIF 0). With WDGA = 0 the counter stands, against TRM 5.2.1 (PA
// wwdg.dec.off, wwdg.stands). From the write that sets WDGA a prescaler of 15 bits counts HCLK to 4096 · 2^WDGTB and takes one from T; a write of T or WDGTB does not touch it, so the first step
// behind a feed is a shorter one (PA wwdg.dec.*), and a WDGTB whose end has been passed goes round the 15 bits (PA wwdg.tb.*). Without RCC_APB1PCENR.WWDGEN everything stands (PA
// wwdg.clock.*), writes are lost and a read returns what the last access found (PA wwdg.noclock). The chip is reset when T[6] falls, or when CTLR is written while T is above W (PA
// wwdg.window, wwdg.cycle). EWIF is set by the step to 0x40 (not by a write of 0x40) whether EWI is set or not; EWI can only be set, and the interrupt 16 is a level (PA wwdg.ewi.*). WWDGRST in
// RCC_APB1PRSTR switches a running watchdog off (PA wwdg.rst).
import { BusStatus } from '../bus/bus';
import { Peripheral32 } from '../bus/peripheral';
import { EventKind } from './context';
import type { ChipContext } from './context';
import type { LsiSignal } from './lsi';
import type { Pfic } from './pfic';
import type { StateArchive } from '../snapshot/state';
import type { PeriphDesc } from '../chips/chip';

const KEY_UNLOCK = 0x5555;
const KEY_RELOAD = 0xaaaa;
const KEY_START = 0xcccc;
const RLDR_RESET = 0xfff;
/** Edges of the LSI from the last one before the access: the new register, the load of the counter at the earliest. */
const UPDATE_EDGES = 2;
const LOAD_EDGES = 3;
const NONE = -1;

export class Iwdg extends Peripheral32 {
  readonly name: string;
  readonly base: number;
  readonly size: number;
  private pscr = 0;
  private rldr = RLDR_RESET;
  /** What is in force behind the LSI: the divider, the reload value. */
  private div = 4;
  private reload = RLDR_RESET;
  /** Edges at which a new PSCR and RLDR come into force (NONE: no update under way). */
  private pscrAt = NONE;
  private rldrAt = NONE;
  private unlocked = false;
  private running = false;
  /** The turns of the prescaler end at edges `ref + k · div`; the counter behind edge `ref`. */
  private ref = 0;
  private counter = RLDR_RESET;
  /** Edges at which the counter is loaded: the next one and the last one (several feeds can be on their way). */
  private loadAt = NONE;
  private loadLast = NONE;
  /** The watchdog starts (key 0xCCCC, or by hardware at a reset): the LSI is forced on (M14, TRM 3.3.5.3). */
  onStart: ((atReset: boolean) => void) | null = null;

  constructor(
    private readonly ctx: ChipContext,
    def: PeriphDesc,
    private readonly lsi: LsiSignal,
  ) {
    super();
    this.name = def.name;
    this.base = def.base;
    this.size = def.size;
    ctx.sched.setHandler(EventKind.IWDG_EXPIRE, () => this.onExpire());
    ctx.sched.setHandler(EventKind.IWDG_UPD, () => { this.sync(this.next()); this.plan(); });
    lsi.listeners.push(() => this.plan());
  }

  get active(): boolean {
    return this.running;
  }

  /** The last edge before this access; behind a stopped LSI the first edge is lost (PA iwdg.order.0, .4, .8, iwdg.nolsi). */
  private edge(): number {
    return this.lsi.count(this.ctx.keyTimeNs()) + (this.lsi.running ? 0 : 1);
  }

  /** The next edge at which something written comes into force (Infinity: nothing is on its way). */
  private next(): number {
    let m = Infinity;
    for (const x of [this.pscrAt, this.rldrAt, this.loadAt]) if (x !== NONE && x < m) m = x;
    return m;
  }

  /** Bring the state to edge `e`: what comes into force at or before it and the turns of the prescaler that end at or before it. */
  private sync(e: number): void {
    for (let u = this.next(); u <= e; u = this.next()) {
      if (u === this.pscrAt) {
        this.advance(u); // a turn that ends with this edge still counts (PA iwdg.live.4)
        this.pscrAt = NONE;
        this.div = 4 << Math.min(this.pscr, 6);
        this.ref = u; // the prescaler begins anew
      } else this.advance(u - 1);
      if (u === this.rldrAt) {
        this.rldrAt = NONE;
        this.reload = this.rldr;
      }
      if (u === this.loadAt) {
        this.counter = this.reload;
        this.loadAt = this.loadLast > u ? this.loadLast : NONE;
      }
    }
    this.advance(e);
  }

  private advance(e: number): void {
    if (!this.running || e < this.ref + this.div) return;
    const turns = Math.floor((e - this.ref) / this.div);
    this.ref += turns * this.div;
    this.counter -= turns;
  }

  private plan(): void {
    const { sched, time, cpu } = this.ctx;
    sched.cancel(EventKind.IWDG_EXPIRE);
    sched.cancel(EventKind.IWDG_UPD);
    if (!this.lsi.running) return;
    const at = (e: number, kind: number): void => sched.schedule(Math.max(time.firstCycleAtOrAfter(this.lsi.timeOfEdge(e)), cpu.cycles), kind);
    const u = this.next();
    if (u !== Infinity) at(u, EventKind.IWDG_UPD);
    if (!this.running) return;
    const reset = this.ref + (this.counter + 1) * this.div;
    if (reset < u) at(reset, EventKind.IWDG_EXPIRE);
  }

  onClockChange(): void {
    this.plan();
  }

  private onExpire(): void {
    this.ctx.warn('W-IWDG', 'IWDG expired: the chip is reset (IWDGRSTF)');
    this.ctx.requestReset('watchdog');
  }

  peek32(off: number): number {
    switch (off & ~3) {
      case 0x04: return this.pscr;
      case 0x08: return this.rldrAt !== NONE ? this.reload : this.rldr;
      case 0x0c: return (this.pscrAt !== NONE ? 1 : 0) | (this.rldrAt !== NONE ? 2 : 0);
      default: return 0;
    }
  }

  read32(off: number): number {
    return this.peek32(off);
  }

  override write8(off: number, value: number): void {
    this.write32(off, Math.imul(value & 0xff, 0x0101));
  }
  override write16(off: number, value: number): void {
    this.write32(off, value);
  }

  write32(off: number, value: number): void {
    const v = value & 0xffff;
    const f = this.edge();
    if (this.lsi.running) this.sync(f);
    switch (off & ~3) {
      case 0x00:
        this.unlocked = v === KEY_UNLOCK;
        if (v === KEY_RELOAD) {
          this.loadLast = f + LOAD_EDGES;
          if (this.loadAt === NONE) this.loadAt = this.loadLast;
        } else if (v === KEY_START) this.startNow(f);
        break;
      case 0x04:
        if (!this.unlocked) return;
        this.pscr = v & 7;
        this.pscrAt = f + UPDATE_EDGES;
        break;
      case 0x08:
        if (!this.unlocked) return;
        this.rldr = v & 0xfff;
        this.rldrAt = f + UPDATE_EDGES;
        break;
      default:
        return;
    }
    this.plan();
  }

  /** The watchdog runs from now on and cannot be stopped (only a reset does). */
  private startNow(f: number, atReset = false): void {
    if (this.running) return;
    if (!atReset && this.loadAt === NONE && this.rldr !== RLDR_RESET) {
      this.ctx.warn('W-IWDG-START', 'IWDG started with 0xCCCC but without 0xAAAA: the first period is 4096 counts, RLDR is loaded only by the key 0xAAAA; see docs/PWR.md');
    }
    this.running = true;
    this.ref = f + 1;
    this.onStart?.(atReset);
  }

  /** IWDG_SW = 0 in the option bytes: the watchdog starts by itself at the reset (TRM 16.5, M14). */
  startHardware(): void {
    this.startNow(this.edge(), true);
    this.plan();
  }

  reset(): void {
    this.pscr = 0;
    this.rldr = this.reload = RLDR_RESET;
    this.div = 4;
    this.pscrAt = this.rldrAt = this.loadAt = this.loadLast = NONE;
    this.unlocked = false;
    this.running = false;
    this.ref = 0;
    this.counter = RLDR_RESET;
    this.ctx.sched.cancel(EventKind.IWDG_EXPIRE);
    this.ctx.sched.cancel(EventKind.IWDG_UPD);
  }

  visitState(a: StateArchive): void {
    this.pscr = a.num('pscr', this.pscr);
    this.rldr = a.num('rldr', this.rldr);
    this.div = a.num('div', this.div);
    this.reload = a.num('reload', this.reload);
    this.pscrAt = a.num('pscrAt', this.pscrAt);
    this.rldrAt = a.num('rldrAt', this.rldrAt);
    this.unlocked = a.bool('unlocked', this.unlocked);
    this.running = a.bool('running', this.running);
    this.ref = a.num('ref', this.ref);
    this.counter = a.num('counter', this.counter);
    this.loadAt = a.num('loadAt', this.loadAt);
    this.loadLast = a.num('loadLast', this.loadLast);
  }
}

const WDGA = 0x80;
const EWI = 0x200;
const EWIF = 1;
/** The prescaler of the WWDG goes round at 2^15 (PA wwdg.tb.3-0). */
const WWDG_PRESCALER = 0x8000;
/** Cycles from the store, or from the step, until the chip is reset (PA wwdg.cycle): T[6] = 0 is seen one cycle later than a write outside the window. */
const RESET_T6 = 2;
const RESET_WINDOW = 2;

const enum Step { COUNT = 0, RESET = 1 }

export class Wwdg extends Peripheral32 {
  readonly name: string;
  readonly base: number;
  readonly size: number;
  /** T[6:0] and WDGA; T is the counter at cycle `at`. */
  private ctlr = 0x7f;
  private cfgr = 0x7f;
  private statr = 0;
  /** The prescaler had counted `pre` at cycle `at`. It runs while WDGA is set and the module has its clock. */
  private at = 0;
  private pre = 0;
  private clocked = false;
  private irqHigh = 0;
  /** What a read without WWDGEN returns: the value of the last access. */
  private latch = 0x7f;

  constructor(
    private readonly ctx: ChipContext,
    private readonly pfic: Pfic,
    private readonly def: PeriphDesc,
  ) {
    super();
    this.name = def.name;
    this.base = def.base;
    this.size = def.size;
    ctx.sched.setHandler(EventKind.WWDG_STEP, (cycle, what) => this.onStep(cycle, what));
  }

  /** Cycles per decrement of the counter: 4096 · 2^WDGTB (TRM 5.2.1). */
  private stepCycles(): number {
    return 4096 << ((this.cfgr >>> 7) & 3);
  }

  private counts(): boolean {
    return this.clocked && (this.ctlr & WDGA) !== 0;
  }

  /** Cycles from `at` to the next decrement. */
  private first(): number {
    const step = this.stepCycles();
    return this.pre < step ? step - this.pre : WWDG_PRESCALER - this.pre + step;
  }

  /** The counter T[6:0] at `cycle`; with `keep` the state moves there. */
  private counterAt(cycle: number, keep = false): number {
    let t = this.ctlr & 0x7f;
    let pre = this.pre;
    const n = cycle - this.at;
    if (this.counts() && n > 0) {
      const first = this.first();
      if (n < first) pre = (pre + n) % WWDG_PRESCALER;
      else {
        const step = this.stepCycles();
        t = (t - 1 - Math.floor((n - first) / step)) & 0x7f;
        pre = (n - first) % step;
      }
    }
    if (keep && n > 0) {
      this.ctlr = (this.ctlr & WDGA) | t;
      this.pre = pre;
      this.at = cycle;
    }
    return t;
  }

  /** The next decrement that does something: to 0x40 (EWIF) or to 0x3F (reset). */
  private plan(): void {
    const s = this.ctx.sched;
    s.cancel(EventKind.WWDG_STEP, Step.COUNT);
    if (!this.counts()) return;
    const t = this.ctlr & 0x7f;
    if (t < 0x40) return; // the reset is on its way
    s.schedule(this.at + this.first() + Math.max(0, t - 0x41) * this.stepCycles(), EventKind.WWDG_STEP, Step.COUNT);
  }

  private onStep(cycle: number, what: number): void {
    if (what === Step.RESET) {
      this.ctx.requestReset('wwdg');
      return;
    }
    const t = this.counterAt(cycle, true);
    if (t === 0x40) {
      this.statr |= EWIF;
      this.updateIrq();
      this.plan();
    } else if (t < 0x40) this.expire('WWDG expired: the chip is reset (WWDGRSTF)', cycle + RESET_T6);
  }

  private expire(why: string, cycle: number): void {
    this.ctx.warn('W-WWDG', why);
    this.ctx.sched.schedule(cycle, EventKind.WWDG_STEP, Step.RESET);
  }

  private updateIrq(): void {
    const h = (this.statr & EWIF) !== 0 && (this.cfgr & EWI) !== 0 ? 1 : 0;
    if (h === 1 && this.irqHigh === 0) this.pfic.setPending(this.def.irq['GLOBAL']!);
    this.irqHigh = h;
  }

  onInterruptReturn(irq: number): void {
    if (irq !== this.def.irq['GLOBAL']!) return;
    this.irqHigh = 0;
    this.updateIrq();
  }

  /** WWDGEN was written: without the clock the counter and its prescaler stand. */
  onClockGate(): void {
    const on = this.ctx.clockOn(this.def);
    if (on === this.clocked) return;
    this.counterAt(this.ctx.cpu.cycles, true);
    this.at = this.ctx.cpu.cycles;
    this.clocked = on;
    this.plan();
  }

  private checkClock(): boolean {
    if (this.clocked) return true;
    this.ctx.warn('W-CLK', 'WWDG accessed while its clock is disabled (RCC_APB1PCENR.WWDGEN): a write is lost');
    if (this.ctx.strict) this.ctx.bus.status = BusStatus.FAULT;
    return false;
  }

  peek32(off: number): number {
    switch (off & ~3) {
      case 0x00: return (this.ctlr & WDGA) | this.counterAt(this.ctx.cpu.cycles);
      case 0x04: return this.cfgr;
      case 0x08: return this.statr;
      default: return 0;
    }
  }

  read32(off: number): number {
    if (this.checkClock()) this.latch = this.peek32(off);
    return this.latch;
  }

  override write8(off: number, value: number): void {
    this.write32(off, Math.imul(value & 0xff, 0x01010101));
  }
  override write16(off: number, value: number): void {
    this.write32(off, Math.imul(value & 0xffff, 0x00010001));
  }

  write32(off: number, value: number): void {
    if (!this.checkClock()) return;
    const v = value >>> 0;
    const { cycles } = this.ctx.cpu;
    switch (off & ~3) {
      case 0x00: {
        const wasOn = (this.ctlr & WDGA) !== 0;
        const t = this.counterAt(cycles + 1, true);
        if (!wasOn) {
          this.at = cycles + 1; // the prescaler starts with WDGA, one cycle behind the store
          this.pre = 0;
        }
        // WDGA can be set by software, cleared only by a reset; the write that sets it has no window
        const on = wasOn || (v & WDGA) !== 0;
        this.ctlr = (on ? WDGA : 0) | (v & 0x7f);
        if (wasOn && t > (this.cfgr & 0x7f)) this.expire('WWDG refreshed while the counter is above the window: the chip is reset (WWDGRSTF)', cycles + RESET_WINDOW);
        else if (on && (v & 0x40) === 0) this.expire('WWDG: CTLR written with T[6] = 0: the chip is reset (WWDGRSTF)', cycles + 1 + RESET_T6);
        this.plan();
        break;
      }
      case 0x04:
        this.counterAt(cycles + 1, true);
        this.cfgr = (v & 0x3ff) | (this.cfgr & EWI);
        this.updateIrq();
        this.plan();
        break;
      case 0x08:
        this.statr &= v; // EWIF clears by writing 0
        this.updateIrq();
        break;
      default: break;
    }
    this.latch = this.peek32(off);
  }

  reset(): void {
    this.ctlr = 0x7f;
    this.cfgr = 0x7f;
    this.statr = 0;
    this.at = this.ctx.cpu.cycles;
    this.pre = 0;
    this.clocked = this.ctx.clockOn(this.def);
    this.irqHigh = 0;
    this.latch = 0x7f;
    this.ctx.sched.cancel(EventKind.WWDG_STEP);
  }

  visitState(a: StateArchive): void {
    this.ctlr = a.num('ctlr', this.ctlr);
    this.cfgr = a.num('cfgr', this.cfgr);
    this.statr = a.num('statr', this.statr);
    this.at = a.num('at', this.at);
    this.pre = a.num('pre', this.pre);
    this.clocked = a.bool('clocked', this.clocked);
    this.irqHigh = a.u8('irqHigh', this.irqHigh);
    this.latch = a.num('latch', this.latch);
  }
}
