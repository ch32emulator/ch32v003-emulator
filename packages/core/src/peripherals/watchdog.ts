// IWDG (TRM chapter 14) and WWDG (chapter 15); ZADANI.md §8.6, A-011.
//
// IWDG (APB1, 0x40003000): CTLR (key register) +0: 0x5555 opens the write access to PSCR and RLDR, 0xAAAA reloads the counter, 0xCCCC starts the watchdog; PSCR +4 (3 bits, divider
// 4 · 2^PR, PR = 7 acts like 6: /256), RLDR +8 (12 bits), STATR +0xC (PVU 0, RVU 1: an update of PSCR / RLDR is under way, they clear after 3 LSI cycles). The clock is the LSI (128 kHz,
// nominal, TRM 3.2.3), independent of HCLK. The counter is not ticked: the expiry time is a point of board time `deadlineNs = reload time + (RLDR + 1) · 4 · 2^PR / 128 kHz` and one event
// of the chip scheduler resets the chip then (SYSRESET with the IWDGRSTF flag, A-027: SRAM survives). Because board time stands while the board is stopped (A-011) the watchdog stands with
// it; a change of HCLK moves the event to the cycle of the same instant. The watchdog cannot be stopped once started (only a reset does).
//
// WWDG (APB1, 0x40002C00): CTLR +0 (T[6:0] counter, WDGA 7), CFGR +4 (W[6:0] window, WDGTB[8:7], EWI 9), STATR +8 (EWIF 0). The counter decrements every 4096 · 2^WDGTB cycles of
// PCLK1 (= HCLK) and is a function of the cycle counter (T at the cycle `base`); the chip is reset when T[6] falls (the counter goes from 0x40 to 0x3F) while WDGA is set, or when CTLR is
// written with WDGA set while the counter is still above the window (T[6:0] > W: refreshed too early). The early wake-up interrupt (EWI, IRQ 16) is requested when the counter reaches 0x40.
import { BusStatus } from '../bus/bus';
import { Peripheral32 } from '../bus/peripheral';
import { EventKind, Irq } from './context';
import type { ChipContext } from './context';
import type { Pfic } from './pfic';

const LSI_HZ = 128_000;
const KEY_UNLOCK = 0x5555;
const KEY_RELOAD = 0xaaaa;
const KEY_START = 0xcccc;

export interface IwdgState {
  pscr: number; rldr: number; statr: number; unlocked: boolean; running: boolean; deadlineNs: number; updAt: number;
}

export class Iwdg extends Peripheral32 {
  readonly name = 'IWDG';
  readonly base = 0x40003000;
  readonly size = 0x400;
  private pscr = 0;
  private rldr = 0xfff;
  private statr = 0;
  private unlocked = false;
  private running = false;
  private deadlineNs = Infinity;
  private updAt = -1;
  /** The watchdog starts (key 0xCCCC, or by hardware at a reset): the LSI is forced on (M14, TRM 3.3.5.3). */
  onStart: (() => void) | null = null;

  constructor(private readonly ctx: ChipContext) {
    super();
    ctx.sched.setHandler(EventKind.IWDG_EXPIRE, () => this.onExpire());
    ctx.sched.setHandler(EventKind.IWDG_UPD, () => { this.statr = 0; });
  }

  /** Divider of the prescaler (TRM 14.4.2: PR = 7 behaves like 6). */
  private divider(): number {
    return 4 << Math.min(this.pscr & 7, 6);
  }

  /** Timeout of one full count in ns: (RLDR + 1) · divider / 128 kHz. */
  timeoutNs(): number {
    return Math.round(((this.rldr + 1) * this.divider() * 1e9) / LSI_HZ);
  }

  get active(): boolean {
    return this.running;
  }

  private reload(): void {
    this.deadlineNs = this.ctx.keyTimeNs() + this.timeoutNs();
    this.plan();
  }

  private plan(): void {
    const s = this.ctx.sched;
    s.cancel(EventKind.IWDG_EXPIRE);
    if (!this.running || this.deadlineNs === Infinity) return;
    s.schedule(this.ctx.time.firstCycleAtOrAfter(this.deadlineNs), EventKind.IWDG_EXPIRE);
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
      case 0x08: return this.rldr;
      case 0x0c: return this.statr;
      default: return 0;
    }
  }

  read32(off: number): number {
    return this.peek32(off);
  }

  write32(off: number, value: number): void {
    const v = value & 0xffff;
    switch (off & ~3) {
      case 0x00:
        if (v === KEY_UNLOCK) this.unlocked = true;
        else if (v === KEY_RELOAD) { this.unlocked = false; if (this.running) this.reload(); }
        else if (v === KEY_START) { this.unlocked = false; this.startNow(); }
        else this.unlocked = false;
        break;
      case 0x04:
        if (this.unlocked) { this.pscr = v & 7; this.update(1); }
        break;
      case 0x08:
        if (this.unlocked) { this.rldr = v & 0xfff; this.update(2); }
        break;
      default: break;
    }
  }

  /** The watchdog runs from now on and cannot be stopped (only a reset does). */
  private startNow(): void {
    this.running = true;
    this.onStart?.();
    this.reload();
  }

  /** IWDG_SW = 0 in the option bytes: the watchdog starts by itself at the reset (TRM 16.5, M14). */
  startHardware(): void {
    this.startNow();
  }

  /** PVU / RVU are set while the new value crosses into the LSI domain: 3 LSI cycles (TRM 14.4.4). */
  private update(flag: number): void {
    this.statr |= flag;
    this.ctx.sched.cancel(EventKind.IWDG_UPD);
    this.ctx.sched.schedule(this.ctx.cycleAfterNs(Math.round((3 * 1e9) / LSI_HZ)), EventKind.IWDG_UPD);
  }

  reset(): void {
    this.pscr = 0;
    this.rldr = 0xfff;
    this.statr = 0;
    this.unlocked = false;
    this.running = false;
    this.deadlineNs = Infinity;
    this.ctx.sched.cancel(EventKind.IWDG_EXPIRE);
    this.ctx.sched.cancel(EventKind.IWDG_UPD);
  }

  saveState(): IwdgState {
    return { pscr: this.pscr, rldr: this.rldr, statr: this.statr, unlocked: this.unlocked, running: this.running, deadlineNs: this.deadlineNs === Infinity ? -1 : this.deadlineNs, updAt: this.updAt };
  }

  loadState(state: unknown): void {
    const s = state as IwdgState;
    this.pscr = s.pscr; this.rldr = s.rldr; this.statr = s.statr; this.unlocked = s.unlocked; this.running = s.running;
    this.deadlineNs = s.deadlineNs < 0 ? Infinity : s.deadlineNs;
    this.updAt = s.updAt;
  }
}

export interface WwdgState { ctlr: number; cfgr: number; statr: number; base: number; irqHigh: number }

export class Wwdg extends Peripheral32 {
  readonly name = 'WWDG';
  readonly base = 0x40002c00;
  readonly size = 0x400;
  private ctlr = 0x7f;
  private cfgr = 0x7f;
  private statr = 0;
  /** Cycle at which the counter had the value T (bits 6:0 of `ctlr`). */
  private baseCycle = 0;
  private irqHigh = 0;

  constructor(
    private readonly ctx: ChipContext,
    private readonly pfic: Pfic,
    private readonly apb1Enabled: () => boolean,
  ) {
    super();
    ctx.sched.setHandler(EventKind.WWDG_STEP, (cycle) => this.onStep(cycle));
  }

  /** Cycles per decrement of the counter: 4096 · 2^WDGTB (TRM 15.2). */
  private stepCycles(): number {
    return 4096 << ((this.cfgr >>> 7) & 3);
  }

  /** The counter T[6:0] at `cycle`. */
  private counterAt(cycle: number): number {
    const t = this.ctlr & 0x7f;
    const dec = Math.floor((cycle - this.baseCycle) / this.stepCycles());
    return Math.max(0, t - dec);
  }

  private enabled(): boolean {
    return (this.ctlr & 0x80) !== 0;
  }

  /** Plan the next step: the early wake-up at T = 0x40 (EWI) and the reset at 0x3F. */
  private plan(): void {
    const s = this.ctx.sched;
    s.cancel(EventKind.WWDG_STEP);
    if (!this.enabled()) return;
    const t = this.ctlr & 0x7f;
    const step = this.stepCycles();
    // the counter is T at baseCycle: it equals 0x40 after (T − 0x40) steps and 0x3F one step later
    const toEwi = t > 0x40 ? (t - 0x40) * step : t === 0x40 ? 0 : -1;
    const toReset = (t - 0x3f) * step;
    const next = (this.cfgr & 0x200) !== 0 && toEwi > 0 ? toEwi : toReset;
    if (t < 0x40) { s.schedule(this.ctx.cpu.cycles, EventKind.WWDG_STEP); return; } // the counter is already below 0x40: reset at once
    s.schedule(this.baseCycle + next, EventKind.WWDG_STEP);
  }

  onClockChange(): void {
    // the counter counts cycles of HCLK: a change of the frequency does not change the plan in cycles
  }

  private onStep(cycle: number): void {
    const t = this.counterAt(cycle);
    if (t <= 0x3f) {
      this.ctx.warn('W-WWDG', 'WWDG expired: the chip is reset (WWDGRSTF)');
      this.ctx.requestReset('wwdg');
      return;
    }
    if (t === 0x40 && (this.cfgr & 0x200) !== 0 && (this.statr & 1) === 0) {
      this.statr |= 1; // EWIF
      this.updateIrq();
      // the reset follows one step later
      this.ctx.sched.schedule(cycle + this.stepCycles(), EventKind.WWDG_STEP);
      return;
    }
    this.plan();
  }

  private updateIrq(): void {
    const h = (this.statr & 1) !== 0 && (this.cfgr & 0x200) !== 0 ? 1 : 0;
    if (h === 1 && this.irqHigh === 0) this.pfic.setPending(Irq.WWDG);
    this.irqHigh = h;
  }

  onInterruptReturn(irq: number): void {
    if (irq !== Irq.WWDG) return;
    this.irqHigh = 0;
    this.updateIrq();
  }

  private checkClock(): void {
    if (this.apb1Enabled()) return;
    this.ctx.warn('W-CLK', 'WWDG accessed while its clock is disabled (RCC_APB1PCENR.WWDGEN)');
    if (this.ctx.strict) this.ctx.bus.status = BusStatus.FAULT;
  }

  peek32(off: number): number {
    switch (off & ~3) {
      case 0x00: return (this.ctlr & 0x80) | this.counterAt(this.ctx.cpu.cycles);
      case 0x04: return this.cfgr;
      case 0x08: return this.statr;
      default: return 0;
    }
  }

  read32(off: number): number {
    this.checkClock();
    return this.peek32(off);
  }

  write32(off: number, value: number): void {
    this.checkClock();
    const v = value >>> 0;
    const cycle = this.ctx.cpu.cycles;
    switch (off & ~3) {
      case 0x00: {
        const wasOn = this.enabled();
        const on = wasOn || (v & 0x80) !== 0; // WDGA can be set by software, cleared only by a reset
        // a refresh while the counter is above the window is an error (TRM 15.2: reset), with WDGA set
        if (on && wasOn && this.counterAt(cycle) > (this.cfgr & 0x7f)) {
          this.ctx.warn('W-WWDG', 'WWDG refreshed while the counter is above the window: the chip is reset (WWDGRSTF)');
          this.ctx.requestReset('wwdg');
          return;
        }
        this.ctlr = (on ? 0x80 : 0) | (v & 0x7f);
        this.baseCycle = cycle;
        this.plan();
        break;
      }
      case 0x04:
        this.cfgr = v & 0x3ff;
        this.updateIrq();
        this.plan();
        break;
      case 0x08:
        this.statr &= v | ~1; // EWIF clears by writing 0
        this.updateIrq();
        break;
      default: break;
    }
  }

  reset(): void {
    this.ctlr = 0x7f;
    this.cfgr = 0x7f;
    this.statr = 0;
    this.baseCycle = this.ctx.cpu.cycles;
    this.irqHigh = 0;
    this.ctx.sched.cancel(EventKind.WWDG_STEP);
  }

  saveState(): WwdgState {
    return { ctlr: this.ctlr, cfgr: this.cfgr, statr: this.statr, base: this.baseCycle, irqHigh: this.irqHigh };
  }

  loadState(state: unknown): void {
    const s = state as WwdgState;
    this.ctlr = s.ctlr; this.cfgr = s.cfgr; this.statr = s.statr; this.baseCycle = s.base; this.irqHigh = s.irqHigh;
  }
}
