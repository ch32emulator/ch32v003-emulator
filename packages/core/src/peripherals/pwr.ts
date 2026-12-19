// PWR of the CH32V003 (TRM chapter 2; ZADANI.md §8.6, §5.10, A-046): the standby, the auto-wakeup (AWU), the programmable voltage detector (PVD), as measured on two chips 2026-12-17
// (docs/PWR.md; lines of firmware/probe_pwr_a, PA, and probe_pwr_b, PB, in calibration/2026-12-17/). The CH32V00x has not been measured and keeps the former model (pwr-v00x.ts).
//
// Registers (APB1, 0x40007000): CTLR +0 (PDDS bit 1, PVDE bit 4, PLS[2:0] bits 7:5), CSR +4 (PVD0 bit 2, read only), AWUCSR +8 (AWUEN bit 1), AWUWR +0xC (window, 6 bits, reset 0x3F), AWUPSC
// +0x10 (prescaler code, 4 bits). Without RCC_APB1PCENR.PWREN a write is lost and a read returns what the last access found (PA noclock*); a byte or half word is copied to all parts of the
// register (PA w.*).
//
// STANDBY (TRM 2.3): `wfi` / `wfe` with PFIC_SCTLR.SLEEPDEEP = 1 and PWR_CTLR.PDDS = 1. The core falls asleep like in a plain sleep, with the same trap (PB race.*); about 24 µs later
// the flash is off and a wake-up takes `wake.standby` (PB val.race.4, 5), about 30 µs after falling asleep every clock but the LSI stops (PB val.race.6, 7): HCLK does not
// count any more, so the timers, the SysTick, the USART, the ADC, SPI, I2C, the WWDG and the DMA stand and go on where they were (PB val.wake.*, periph.*, P17 a). The machine does that
// with the cycles of the chip (`Machine.stopClocks`). HSE and PLL are off behind it, SYSCLK is the HSI (PB rcc.*).
// A flag of the EXTI that is set already keeps the clocks running, the chip only sleeps (PB before.1, before.2).
// What starts the clocks again: a flag of the EXTI (INTENR), or an event (EVENR) when the core sleeps with WFE (PB wake.clock.*). What wakes the core is the same as in a plain sleep: an
// interrupt that can be taken, or an event for a WFE (PB wake.awu.*, wake.pin.*); the AWU is nothing special, it needs its line 9 in EVENR or INTENR with the interrupt 21. A flag that the core
// does not wait for starts the clocks and the core sleeps on.
// SLEEPDEEP without PDDS is the stop mode, and the factory setting of the option bytes (bit 1 of USER = 0, the SDK's OB_STOP_RST) makes it a reset at the `wfi`, which leaves no flag in
// RSTSCKR (PB half.2 to half.4). The same happens when PDDS was written without PWREN. With STANDBY_RST = 0 the standby is such a reset as well (probe_flash_b, standby.user-f1).
//
// AWU (TRM 2.3.4, 2.4.3 to 2.4.5), counted in rising edges of the LSI (`LsiSignal.count`): AWUEN is taken by the next edge; from then on a 16-bit prescaler counts to its divider and a 6-bit
// counter counts the turns; the turn that finds it equal to AWUWR gives the event and sets it to 0. First event after 1 + (AWUWR + 1) · div edges, then every (AWUWR + 1) · div (PA awu.first.*,
// awu.period.*, awu.psc). Both compare for equality: AWUWR and AWUPSC written on the way are in force at once and restart nothing, a count that has passed the new end goes round (PA
// awu.rewrite*). AWUEN = 0 and 1 starts anew. With the LSI off it stands (PA awu.lsi.*). The signal on line 9 of the EXTI is 1 for one period of the LSI: both edges can be used (PA awu.edge*);
// with AWUWR = 0 and no prescaler it stays 1 after the first event (PA awu.period.0).
//
// PVD (TRM 2.2.2): with PVDE = 1 the comparator watches VDD (`ChipContext.vdd`, set by the board configuration or `Machine.setVdd`) against PLS, with the hysteresis also when PLS changes (PA
// pvd.level.*, pvd.on); PVD0 = 1 when VDD is below. Every change of the output is an edge of EXTI line 8, rising when VDD fell below the threshold; PVDE = 0 makes the falling edge (PA
// pvd.edge.*). The comparator of the chip needs 0.1 to 0.6 µs (PA val.pvd.time.*), here nothing.
import { Peripheral32 } from '../bus/peripheral';
import { CpuState } from '../cpu/cpu';
import { scaleCyclesToNs } from '../time/timebase';
import { EventKind } from './context';
import type { ChipContext } from './context';
import type { Exti } from './exti';
import type { FlashRegs } from './flashreg';
import type { LsiSignal } from './lsi';
import type { Pfic } from './pfic';
import type { Rcc } from './rcc';
import type { StateArchive } from '../snapshot/state';
import type { PeriphDesc } from '../chips/chip';

const PDDS = 1 << 1;
const PVDE = 1 << 4;
const PVD0 = 1 << 2;
const AWUEN = 1 << 1;
/** PLS[2:0] → [rising, falling] threshold in V (TRM 2.4.1). */
const PVD_THRESHOLDS: ReadonlyArray<readonly [number, number]> = [
  [2.85, 2.7],
  [3.05, 2.9],
  [3.3, 3.15],
  [3.5, 3.3],
  [3.7, 3.5],
  [3.9, 3.7],
  [4.1, 3.9],
  [4.4, 4.2],
];
/** AWUPSC code → divider (TRM 2.4.5; measured for all codes, PA awu.psc). */
const AWU_DIVIDER = [1, 1, 2, 4, 8, 16, 32, 64, 128, 256, 512, 1024, 2048, 4096, 0x2800, 0xf000] as const;
/** The prescaler of the AWU goes round at 2^16 (PA awu.rewrite16.4, .5). */
const AWU_PRESCALER = 0x10000;

/**
 * Times after falling asleep, in cycles of the HSI and ENTRY_HCLK cycles of HCLK more (the boundaries at 48 and 24 MHz, both boards, two runs each): from DEEP on a wake-up takes `wake.standby`
 * (PB val.race.4, val.race.5), at STOP the clocks stop, a request that comes at HANG or later before that hangs the core until a reset (PB val.race.6, val.race.7).
 */
const ENTRY_HCLK = 10;
const DEEP_HSI = 566;
const HANG_HSI = 719;
const STOP_HSI = 722;

const enum Awu { RISE = 0, FALL = 1 }

/** What the machine does for the standby. */
export interface StandbyMachine {
  /** Do the clocks stand? */
  readonly standing: boolean;
  stopClocks(): void;
  startClocks(): void;
}

export class Pwr extends Peripheral32 {
  readonly name: string;
  readonly base: number;
  readonly size: number;

  private ctlr = 0;
  private awucsr = 0;
  private awuwr = 0x3f;
  private awupsc = 0;
  private pvd = false;
  /** What a read without PWREN returns: the value of the last access. */
  private latch = 0;
  /** The core sleeps with SLEEPDEEP and PDDS. */
  private armed = false;
  /** The clocks have stopped since it fell asleep. */
  private stood = false;
  /** The counters of the AWU behind edge `awuRef` of the LSI: prescaler and turns; the level of the signal. */
  private awuRef = 0;
  private awuPre = 0;
  private awuTurns = 0;
  private awuLevel = 0;

  constructor(
    private readonly ctx: ChipContext,
    private readonly def: PeriphDesc,
    private readonly pfic: Pfic,
    private readonly exti: Exti,
    private readonly rcc: Rcc,
    private readonly flash: FlashRegs,
    private readonly lsi: LsiSignal,
    private readonly machine: StandbyMachine,
    /** Names of the peripherals that are running (for the warning of the standby). */
    private readonly activity: () => string[],
  ) {
    super();
    this.name = def.name;
    this.base = def.base;
    this.size = def.size;
    ctx.sched.setHandler(EventKind.AWU_EVENT, (_cycle, what) => this.onAwu(what));
    ctx.sched.setHandler(EventKind.PWR_STANDBY, () => this.onStandby());
    ctx.cpu.sleepHook = () => this.onSleep();
    exti.wake = (flag) => {
      if (machine.standing && (flag || ctx.cpu.sleepWfe)) machine.startClocks();
    };
    lsi.listeners.push(() => this.awuPlan());
  }

  // ----------------------------------------------------------------- sleep

  /** The core fell asleep (TRM 2.3.3). */
  private onSleep(): void {
    const ctx = this.ctx;
    if (!this.pfic.sleepDeep) return;
    if ((this.ctlr & PDDS) === 0) {
      if (this.flash.stopReset) {
        ctx.warn('W-PWR-RESET', 'wfi with PFIC_SCTLR.SLEEPDEEP but without PWR_CTLR.PDDS (was it written without RCC_APB1PCENR.PWREN?): the chip is reset at once and RSTSCKR shows no flag; see docs/PWR.md');
        ctx.requestReset('lowpower');
      } else ctx.warn('W-PWR-STOP', 'PFIC_SCTLR.SLEEPDEEP without PWR_CTLR.PDDS and USER bit 1 = 1: not measured, the core only sleeps');
      return;
    }
    if (this.flash.standbyReset) {
      ctx.warn('W-PWR-RESET', 'standby entered with the option byte STANDBY_RST: the chip is reset (RSTSCKR shows no flag of it on the CH32V003)');
      ctx.requestReset('lowpower');
      return;
    }
    this.armed = true;
    this.stood = false;
    // the instruction model has no times of the sleep: the clocks stop at once
    const at = ctx.cpu.planWake === null ? ctx.cpu.cycles : ctx.time.firstCycleAtOrAfter(this.sinceSleep(STOP_HSI));
    ctx.sched.schedule(at, EventKind.PWR_STANDBY);
  }

  /** Board time `n` cycles of the HSI (and ENTRY_HCLK of HCLK) after the core fell asleep; the clocks run. */
  private sinceSleep(n: number): number {
    const { ctx } = this;
    return ctx.time.timeOf(ctx.cpu.sleepSince + ENTRY_HCLK) + scaleCyclesToNs(n, this.rcc.hsiFreq());
  }

  /** The clocks stop, unless the core is about to wake up. */
  private onStandby(): void {
    const { cpu } = this.ctx;
    const asleep = cpu.state === CpuState.SLEEP || (cpu.state === CpuState.HALTED && cpu.resumeSleep); // (a debugger may have halted the sleeping core)
    if (!this.armed || !asleep || cpu.wakeAt >= 0 || cpu.hung) return;
    if (this.exti.flagged) {
      this.ctx.warn('W-PWR-PENDING', 'a flag of the EXTI is set (EXTI_INTFR): the clocks do not stop and the chip does not reach the standby, the core only sleeps; clear the flags first (docs/PWR.md)');
      return;
    }
    const running = this.activity();
    if (running.length > 0) this.ctx.warn('W-PWR-STANDBY', `standby entered while ${running.join(', ')} run: their clocks stop, they stand until the wake-up and go on from there (docs/PWR.md)`);
    this.stood = true;
    this.machine.stopClocks();
  }

  /**
   * A request to wake the core came now: cycles of the HSI until it runs again when the chip is in the standby or on the way to it (`standby`), null: like in a plain sleep, −1: the core
   * hangs.
   */
  wakeDelay(standby: number): number | null {
    if (!this.armed) return null;
    if (this.machine.standing || this.stood) return standby;
    const now = this.ctx.time.timeOf(this.ctx.cpu.cycles);
    // the window hangs the core at a request of the SysTick (PB val.race.6, .7); the event of a pin for WFE (EXTI_EVENR) in the same window does not, the chip wakes
    // as from the standby (firmware/probe_link part 5, E3, calibration/2026-12-18/probe-link-e3-*.log, docs/PWR.md)
    const event = this.ctx.cpu.sleepWfe && this.ctx.cpu.eventLatch;
    if (!event && now >= this.sinceSleep(HANG_HSI) && now < this.sinceSleep(STOP_HSI)) return -1;
    return now >= this.sinceSleep(DEEP_HSI) ? standby : null;
  }

  /** The core runs again. */
  onWake(): void {
    if (!this.armed) return;
    this.armed = false;
    this.ctx.sched.cancel(EventKind.PWR_STANDBY);
  }

  // ------------------------------------------------------------------- AWU

  private awuDiv(): number {
    return AWU_DIVIDER[this.awupsc & 15]!;
  }

  /** Edges from `awuRef` to the end of the turn of the prescaler that is under way. */
  private awuFirst(): number {
    const p = this.awuPre;
    const div = this.awuDiv();
    return p < div ? div - p : AWU_PRESCALER - p + div;
  }

  /** Number of the edge of the next event. */
  private awuNext(): number {
    return this.awuRef + this.awuFirst() + ((this.awuwr - this.awuTurns) & 0x3f) * this.awuDiv();
  }

  /** Bring the counters to edge `e`. */
  private awuSync(e: number): void {
    const n = e - this.awuRef;
    if (n <= 0) return;
    this.awuRef = e;
    const first = this.awuFirst();
    if (n < first) {
      this.awuPre = (this.awuPre + n) % AWU_PRESCALER;
      return;
    }
    const div = this.awuDiv();
    const turns = 1 + Math.floor((n - first) / div);
    this.awuPre = (n - first) % div;
    const toEvent = ((this.awuwr - this.awuTurns) & 0x3f) + 1;
    this.awuTurns = turns < toEvent ? (this.awuTurns + turns) & 0x3f : (turns - toEvent) % (this.awuwr + 1);
  }

  private awuNow(): number {
    return this.lsi.count(this.ctx.keyTimeNs());
  }

  private awuPlan(): void {
    const { sched, time, cpu } = this.ctx;
    sched.cancel(EventKind.AWU_EVENT);
    if (!this.lsi.running) return;
    const at = (e: number, what: Awu): void => sched.schedule(Math.max(time.firstCycleAtOrAfter(this.lsi.timeOfEdge(e)), cpu.cycles), EventKind.AWU_EVENT, what);
    if ((this.awucsr & AWUEN) === 0) return;
    const next = this.awuNext();
    if (this.awuLevel === 1) {
      if (this.awuwr === 0 && this.awuDiv() === 1 && next === this.awuRef + 1) return; // an event at every edge: the signal stays 1
      at(this.awuRef + 1, Awu.FALL);
    } else at(next, Awu.RISE);
  }

  private onAwu(what: number): void {
    // the edge that is due: the counters stand right behind it
    const e = what === Awu.FALL ? this.awuRef + 1 : this.awuNext();
    this.awuSync(e);
    this.awuLevel = what === Awu.FALL ? 0 : 1;
    this.awuPlan();
    this.exti.internalEdge(9, this.awuLevel === 1);
  }

  /** HCLK changed, or the clocks stand or run again: the planned event is the same instant under the new time base. */
  onClockChange(): void {
    this.awuPlan();
  }

  // ------------------------------------------------------------------- PVD

  /** The comparator with its hysteresis: VDD (`Machine.setVdd`), PLS or PVDE changed. */
  onVddChange(): void {
    const [rising, falling] = PVD_THRESHOLDS[(this.ctlr >>> 5) & 7]!;
    const { vdd } = this.ctx;
    const below = (this.ctlr & PVDE) !== 0 && (this.pvd ? vdd < rising : vdd < falling);
    if (below === this.pvd) return;
    this.pvd = below;
    this.exti.internalEdge(8, below);
  }

  // ------------------------------------------------------------------- bus

  private clocked(): boolean {
    if (this.ctx.clockOn(this.def)) return true;
    this.ctx.warn('W-CLK', 'PWR accessed while its clock is disabled (RCC_APB1PCENR.PWREN): a write is lost');
    return false;
  }

  peek32(off: number): number {
    switch (off & ~3) {
      case 0x00: return this.ctlr;
      case 0x04: return this.pvd ? PVD0 : 0;
      case 0x08: return this.awucsr;
      case 0x0c: return this.awuwr;
      case 0x10: return this.awupsc;
      default: return 0;
    }
  }

  read32(off: number): number {
    if (this.clocked()) this.latch = this.peek32(off);
    return this.latch;
  }

  override write8(off: number, value: number): void {
    this.write32(off, Math.imul(value & 0xff, 0x01010101));
  }
  override write16(off: number, value: number): void {
    this.write32(off, Math.imul(value & 0xffff, 0x00010001));
  }

  write32(off: number, value: number): void {
    if (!this.clocked()) return;
    const v = value >>> 0;
    switch (off & ~3) {
      case 0x00:
        this.ctlr = v & (0xe0 | PVDE | PDDS);
        this.onVddChange();
        break;
      case 0x08: {
        const was = this.awucsr;
        this.awucsr = v & AWUEN;
        if (this.awucsr === was) break;
        // the next edge of the LSI takes it
        this.awuRef = this.awuNow() + 1;
        this.awuPre = this.awuTurns = this.awuLevel = 0;
        if (this.awucsr !== 0 && !this.lsi.running) this.ctx.warn('W-PWR-AWU', 'AWUEN set while the LSI is not running (RCC_RSTSCKR.LSION / LSIRDY): the auto-wakeup waits for it');
        this.awuPlan();
        break;
      }
      case 0x0c:
        this.awuSync(this.awuNow());
        this.awuwr = v & 0x3f;
        this.awuPlan();
        break;
      case 0x10:
        this.awuSync(this.awuNow());
        this.awupsc = v & 15;
        this.awuPlan();
        break;
      default:
        break;
    }
    this.latch = this.peek32(off);
  }

  reset(): void {
    this.ctx.sched.cancel(EventKind.AWU_EVENT);
    this.ctx.sched.cancel(EventKind.PWR_STANDBY);
    this.ctlr = 0;
    this.awucsr = 0;
    this.awuwr = 0x3f;
    this.awupsc = 0;
    this.pvd = false;
    this.latch = 0;
    this.armed = this.stood = false;
    this.awuRef = this.awuPre = this.awuTurns = this.awuLevel = 0;
  }

  visitState(a: StateArchive): void {
    this.ctlr = a.num('ctlr', this.ctlr);
    this.awucsr = a.num('awucsr', this.awucsr);
    this.awuwr = a.num('awuwr', this.awuwr);
    this.awupsc = a.num('awupsc', this.awupsc);
    this.pvd = a.bool('pvd', this.pvd);
    this.latch = a.num('latch', this.latch);
    this.armed = a.bool('armed', this.armed);
    this.stood = a.bool('stood', this.stood);
    this.awuRef = a.num('awuRef', this.awuRef);
    this.awuPre = a.num('awuPre', this.awuPre);
    this.awuTurns = a.num('awuTurns', this.awuTurns);
    this.awuLevel = a.u8('awuLevel', this.awuLevel);
  }
}
