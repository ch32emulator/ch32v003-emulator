// RCC: clocks and resets (TRM chapter 3; ZADANI.md §8.1). Minimum for the ch32fun start:
// oscillator/PLL ready flags with start-up delays in NANOSECONDS (converted to chip cycles
// through the time base, so a frequency change cannot stretch them), clock switching,
// HCLK computation and the peripheral clock enable registers (stored). M14 adds: HSE bypass (ready after 6 HSE cycles), the clock security system
// (`failHse`: an HSE failure switches to the HSI, turns the HSE and the PLL off, sets CSSF and requests the NMI, TRM 3.3.6), the clock output MCO
// (`mcoSource`, `mcoHz`; the pin is driven by `Mco`), the low-power reset flag (LPWRRSTF), the LSI that the IWDG forces on, the standby entry that stops the HSE and the PLL and puts
// the system on the HSI (TRM 2.3.3, 3.4.1), and the variation of the HSE frequency and start-up time (§6.8).
//
// The CH32V003 behaves as measured on two chips (docs/RCC.md, `RCCPROBE` of firmware/probe_rcc_a and probe_rcc_b, differences from the TRM: Q-034). The CH32V00x (`v00x`) has not been
// measured and keeps the model made from its manual.
import { Peripheral32 } from '../bus/peripheral';
import { EventKind } from './context';
import type { ChipContext } from './context';
import type { Pfic } from './pfic';
import type { StateArchive } from '../snapshot/state';
import type { BusBit, PeriphDesc } from '../chips/chip';

/**
 * RCC_CFGR0 reset value. ZADANI.md §5.8/§6.2/§8.1 state 0x00000020 (HPRE = 0010: HSI/3 = 8 MHz
 * after reset); the TRM V1.3 (table 3-1) and the datasheet (clock section) say 0x00000000
 * (24 MHz HSI directly). The conflict is recorded in docs/QUESTIONS.md Q-004 and A-031;
 * the zadání value is used until `HWCHECK.RESET_STATE` shows the real chip.
 */
export const RCC_CFGR0_RESET = 0x0000_0020;

// RCC_CTLR bits (TRM 3.4.1)
const HSION = 1 << 0;
const HSIRDY = 1 << 1;
const HSEON = 1 << 16;
const HSERDY = 1 << 17;
const HSEBYP = 1 << 18;
const CSSON = 1 << 19;
const PLLON = 1 << 24;
const PLLRDY = 1 << 25;
const CTLR_WRITABLE = HSION | (0x1f << 3) | HSEON | HSEBYP | CSSON | PLLON;
/** CH32V00x (RM CH32V00x 3.4.1): HSI_LP bit 2, HSE_LP bit 20, SYSCM_EN bit 21, HSE_SI [23:22] are stored; reset value 0x0050XX83 (HSE_SI = 01, HSE_LP = 1). */
const CTLR_V00X_EXTRA = (1 << 2) | (1 << 20) | (1 << 21) | (3 << 22);
const CTLR_V00X_RESET = (1 << 20) | (1 << 22);

// RCC_CFGR0 (TRM 3.4.2)
const CFGR0_WRITABLE = (7 << 24) | (1 << 16) | (0x1f << 11) | (7 << 8) | (0xf << 4) | 3;
/** CH32V00x (RM CH32V00x 3.4.2): ADC_CLK_MODE bit 31 and ADC_CLK_ADJ bit 28; bits [10:8] are reserved there (the register is the V003 one otherwise). */
const CFGR0_V00X_WRITABLE = ((1 << 31) | (1 << 28) | (7 << 24) | (1 << 16) | (0x1f << 11) | (0xf << 4) | 3);
// RCC_INTR flags / enables (TRM 3.4.3, table 3-1 gives the offset 0x08)
const INTR_FLAGS = (1 << 0) | (1 << 2) | (1 << 3) | (1 << 4) | (1 << 7);
const INTR_ENABLES = (1 << 8) | (1 << 10) | (1 << 11) | (1 << 12);
const HPRE_DIV = [1, 2, 3, 4, 5, 6, 7, 8, 2, 4, 8, 16, 32, 64, 128, 256];
/** HSI frequency step of one HSITRIM unit (TRM 3.4.1: "about 60 KHz per step"). */
const HSITRIM_STEP_HZ = 60_000;
const HSITRIM_DEFAULT = 16;
/** CH32V003: HSERDY comes after this many cycles of the HSI with a clock at OSC_IN, whatever its frequency: 1.024 ms (measured with 1 to 12 MHz, `val.hse.up*`). */
const HSE_READY_HSI_CYCLES = 24_576;
/** CH32V003: RCC_APB1PRSTR.PWRRST stops the clock of the chip when it is still set this many cycles behind the store (`pwrrst.*`: a store of 0 right behind it, 2 cycles later, saves it, one with a nop between does not). */
const PWR_RESET_STOPS = 3;
const PWRRST = 1 << 28;
/** CH32V003: cycles of HCLK from the store to SW to the first read of the new SWS (`sw.up.sws`, `sw.down.sws`). */
const SWS_DELAY = 3;
/** The interrupt flags of RCC_INTR by source, the enable bits lie 8 above (TRM 3.4.3). */
const READY_FLAG = { lsi: 1 << 0, hsi: 1 << 2, hse: 1 << 3, pll: 1 << 4 } as const;
const CSSF = 1 << 7;

export interface ClockConfig {
  /** Actual HSI frequency at the default trim, Hz (nominal 24 MHz; the variation mode changes it, ZADANI.md §6.8). */
  hsiHz: number;
  /** HSE frequency in Hz. */
  hseHz: number;
  /** Does an HSE oscillator oscillate? When false HSERDY never comes (ZADANI.md §8.1). */
  hseAvailable: boolean;
  /** Tolerance of the crystal in ppm: the range of the HSE frequency drawn by the variation mode (§6.8, A-028). */
  hseTolerancePpm: number;
  /** Actual LSI frequency, Hz (nominal 128 kHz, datasheet table 3-12: 100 to 150 kHz; the variation mode draws it, P11 a). */
  lsiHz: number;
  /** Start-up times (datasheet 3.3.6: tSU(HSI) 10 µs, tSU(HSE) ≤ 2 ms; CH32V003: LSI and PLL as measured, `val.lsi.on`, `pll.on*`; CH32V00x: tSU(LSI) 80 µs, PLL an estimate, A-028). */
  hsiStartupNs: number;
  hseStartupNs: number;
  pllStartupNs: number;
  lsiStartupNs: number;
}

const NOT_PENDING = -1;

export class Rcc extends Peripheral32 {
  readonly name: string;
  readonly base: number;
  readonly size: number;

  /** Is the enable bit of `b` set (HBPCENR, PB1PCENR, PB2PCENR; TRM 3.4.6–3.4.8)? */
  enabled(b: BusBit): boolean {
    return (((b.bus === 'AHB' ? this.ahbpcenr : b.bus === 'APB1' ? this.apb1pcenr : this.apb2pcenr) >>> b.bit) & 1) !== 0;
  }

  /** Is the reset bit of `b` set (TRM 3.4.4, 3.4.5)? */
  heldInReset(b: BusBit): boolean {
    return (((b.bus === 'APB1' ? this.apb1prstr : this.apb2prstr) >>> b.bit) & 1) !== 0;
  }

  /** CH32V00x variant of the register set (the clock tree is the same, RM CH32V00x chapter 3). */
  private readonly v00x: boolean;
  private ctlr = 0;
  private cfgr0 = 0;
  private intr = 0;
  apb2prstr = 0;
  apb1prstr = 0;
  ahbpcenr = 0;
  apb2pcenr = 0;
  apb1pcenr = 0;
  private rstsckr = 0;
  /** Board time at which each source becomes ready, or NOT_PENDING. */
  private readyAt = { hsi: NOT_PENDING, hse: NOT_PENDING, pll: NOT_PENDING, lsi: NOT_PENDING };
  private hclk = 0;
  /** The IWDG is running: the LSI is forced on and cannot be turned off (TRM 3.3.5.3). */
  private lsiForced = false;
  /** Was the LSI running when the reset came? (used during the reset only) */
  private lsiRan = false;
  /** CH32V003: SWS reads its former value up to this cycle (`sw.up.sws`: the read right behind the write of SW). */
  private swsOld = 0;
  private swsAt = 0;
  /** Does the HSE get a clock (crystal or OSC_IN)? It is the one of the board until the oscillator fails. */
  private hseClock: boolean;
  /** The clock of the chip stands (P12 a): the core and the peripherals stop, only a reset helps. */
  stopped = false;
  /** The clocks stand in the standby (the state is `Machine.standing`). */
  standing = false;
  /** The request levels the PFIC knows about: 1 a ready flag, 2 CSSF. */
  private irqHigh = 0;
  /** The machine stops the chip (`Machine.stopClock`). */
  onStop: (() => void) | null = null;
  /** MCO selection or the clock behind it changed (the `Mco` unit follows, M14). */
  readonly mcoListeners: Array<() => void> = [];
  /** The NMI of the clock security system is requested through the PFIC (set by the machine). */
  pfic: Pfic | null = null;
  /** Peripheral reset registers written (APB2PRSTR / APB1PRSTR value): a set bit holds the peripheral in reset (TRM 3.4.4, 3.4.5). */
  readonly resetListeners: Array<(apb2: number, apb1: number) => void> = [];

  /** The clock enable bits of the peripherals on APB1 and APB2 were written (the timers stand and release their pins without a clock). */
  readonly gateListeners: Array<() => void> = [];

  /** RCC_CFGR0 (ADCPRE for the ADC). */
  get cfgr0Value(): number {
    return this.cfgr0;
  }

  constructor(
    private readonly ctx: ChipContext,
    private readonly def: PeriphDesc,
    readonly clock: ClockConfig,
  ) {
    super();
    this.name = def.name;
    this.base = def.base;
    this.size = def.size;
    this.v00x = def.variant === 'v00x';
    const s = ctx.sched;
    s.setHandler(EventKind.RCC_HSI_READY, () => this.becomeReady('hsi'));
    s.setHandler(EventKind.RCC_HSE_READY, () => this.becomeReady('hse'));
    s.setHandler(EventKind.RCC_PLL_READY, () => this.becomeReady('pll'));
    s.setHandler(EventKind.RCC_LSI_READY, () => this.becomeReady('lsi'));
    s.setHandler(EventKind.RCC_STOP, () => this.stopClock('RCC_APB1PRSTR.PWRRST is set: the reset of the power control'));
    this.hseClock = clock.hseAvailable;
    this.powerOn();
  }

  /**
   * Power-on reset. With the option byte START_MODE = 1 (the factory state) the boot loader runs first and starts the user program with
   * a software reset: the program finds SFTRSTF alone and cannot tell a power-on from a software reset (measured, docs/PROGRAMATOR.md,
   * A-045). Without the boot loader: PORRSTF alone (measured, `power.mode0`; the CH32V00x keeps PINRSTF | PORRSTF of TRM 3.4.9).
   */
  powerOn(viaBootLoader = false): void {
    this.resetRegs();
    this.rstsckr = viaBootLoader ? 0x10000000 : this.v00x ? 0x0c000000 : 1 << 27;
    this.applyHclk();
  }

  /** Chip reset (SYSRESET, watchdog, low-power management): registers to reset values, the reset source flag is set. */
  reset(source: 'software' | 'watchdog' | 'wwdg' | 'pin' | 'lowpower' | 'lockup' = 'software'): void {
    const flags = this.rstsckr & 0xfc000000;
    this.lsiRan = this.lsiReady;
    this.resetRegs();
    // the lockup leaves no flag either, only LKUPRST in EXTEN_CTR (probe_core_b d1)
    const flag = source === 'software' ? 0x10000000 : source === 'watchdog' ? 0x20000000 : source === 'wwdg' ? 0x40000000 : source === 'lowpower' ? (this.v00x ? 0x80000000 : 0) : source === 'lockup' ? 0 : 0x04000000; // the reset at the entry into the standby leaves no flag (`standby.user-f1`)
    this.rstsckr = (flags | flag) >>> 0;
    this.applyHclk();
    for (const f of this.mcoListeners) f();
  }

  /** LSI running (RSTSCKR.LSIRDY): the AWU and the IWDG count it. */
  get lsiReady(): boolean {
    return (this.rstsckr & 2) !== 0;
  }

  /** The IWDG started: the LSI is on and stays on until a reset (TRM 3.3.5.3). `atReset`: by the option byte IWDG_SW; an LSI that ran before the reset never stopped (`iwdg.reset.iwdg`). */
  forceLsi(atReset = false): void {
    this.lsiForced = true;
    if (!this.v00x) {
      // LSION keeps what the program wrote, LSIRDY shows the oscillator (hold.rstsckr with the watchdog running)
      if (atReset && this.lsiRan) this.rstsckr |= 2;
      else if (!this.lsiReady && this.readyAt.lsi === NOT_PENDING) this.startup('lsi', this.clock.lsiStartupNs);
    } else if ((this.rstsckr & 1) === 0) {
      this.rstsckr |= 1;
      this.startup('lsi', this.clock.lsiStartupNs);
    }
  }

  /** What the MCO pin shows: 0 = nothing, 4 = SYSCLK, 5 = HSI, 6 = HSE, 7 = PLL (TRM 3.4.2, MCO[2:0]). */
  get mcoSource(): number {
    const m = (this.cfgr0 >>> 24) & 7;
    return m >= 4 ? m : 0;
  }

  /** Frequency of the MCO output in Hz (0: none; the HSE counts only while it is running; the PLL output is the doubled PLL input, TRM 3.3.5.4). */
  mcoHz(): number {
    if (this.stopped || this.standing) return 0;
    switch (this.mcoSource) {
      case 4: return this.sysclkHz();
      case 5: return (this.ctlr & HSIRDY) !== 0 ? this.hsiFreq() : 0;
      case 6: return (this.ctlr & HSERDY) !== 0 && this.hseClock ? this.clock.hseHz : 0;
      case 7: return (this.ctlr & PLLRDY) !== 0 && this.pllInput() ? (((this.cfgr0 >>> 16) & 1) !== 0 ? this.clock.hseHz * 2 : this.hsiFreq() * 2) : 0;
      default: return 0;
    }
  }

  /** Is there a clock at the input of the PLL? (The output stops with it at once: `val.pll.dead-hse`.) */
  private pllInput(): boolean {
    return ((this.cfgr0 >>> 16) & 1) === 0 || this.hseClock;
  }

  /** The clocks of the chip stopped or run again (the standby): what the MCO shows follows. */
  clockSwitched(): void {
    this.rescheduleStartups(); // of the LSI: real time
    this.mcoChanged();
  }

  private mcoChanged(): void {
    for (const f of this.mcoListeners) f();
  }

  /**
   * The standby stops the HSE and the PLL (HSEON, PLLON cleared by hardware; on the CH32V003 HSEBYP too, PWRPROBE rcc.5) and the system clock is the HSI from the wake-up on (TRM 2.3.3, 3.4.1,
   * 3.4.2; PWRPROBE rcc.*: HPRE, HSITRIM, PLLSRC, MCO, CSSON, ADCPRE and the latency of the flash stay).
   */
  enterStandby(): void {
    this.ctlr = (this.ctlr & ~(HSEON | HSERDY | PLLON | PLLRDY | (this.v00x ? 0 : HSEBYP))) | HSION | HSIRDY;
    for (const w of ['hse', 'pll'] as const) {
      this.readyAt[w] = NOT_PENDING;
      this.ctx.sched.cancel(this.kindOf(w));
    }
    this.cfgr0 &= ~0xf; // SW = SWS = HSI
    this.applyHclk();
    this.mcoChanged();
  }

  /**
   * The HSE oscillator fails (a board input, `Board.failHse`): the clock security system, when it is on and the HSE was ready, turns the HSE off, switches the system clock to the HSI
   * when it came from the HSE (directly or through the PLL, which is turned off), sets CSSF and requests the NMI (TRM 3.3.6). Without it only HSERDY drops (A-047).
   */
  failHse(): void {
    if (!this.v00x) {
      this.setHseInput(0);
      return;
    }
    if ((this.ctlr & HSEON) === 0) return;
    const css = (this.ctlr & CSSON) !== 0 && (this.ctlr & HSERDY) !== 0;
    this.ctlr &= ~(HSEON | HSERDY);
    this.readyAt.hse = NOT_PENDING;
    this.ctx.sched.cancel(EventKind.RCC_HSE_READY);
    if (!css) {
      this.ctx.warn('W-RCC-HSEFAIL', 'the HSE failed while the clock security system is off: the clock of the chip is not stopped in the model (A-047)');
      this.mcoChanged();
      return;
    }
    const viaHse = this.sysclkSource() === 1 || (this.sysclkSource() === 2 && ((this.cfgr0 >>> 16) & 1) !== 0);
    if (viaHse) {
      this.ctlr = (this.ctlr & ~(PLLON | PLLRDY)) | HSION | HSIRDY;
      this.readyAt.pll = NOT_PENDING;
      this.ctx.sched.cancel(EventKind.RCC_PLL_READY);
      this.cfgr0 &= ~0xf;
    } else if (((this.cfgr0 >>> 16) & 1) !== 0 && (this.ctlr & PLLON) !== 0) {
      // the PLL fed by the HSE loses its input
      this.ctlr &= ~(PLLON | PLLRDY);
      this.readyAt.pll = NOT_PENDING;
      this.ctx.sched.cancel(EventKind.RCC_PLL_READY);
    }
    this.intr |= 1 << 7; // CSSF
    this.pfic?.setPending(this.def.irq['CSS']!);
    this.applyHclk();
    this.mcoChanged();
  }

  /**
   * CH32V003: the clock at OSC_IN (a crystal or an external source) runs with `hz` or stops (0). HSERDY falls only when the program switches the HSE off; a clock that comes back is
   * taken again at once (`hse.gone`). With CSSON the loss is noticed (1 to 2 µs on the chip, here at once) and answered as in TRM 3.3.6; a switch of SYSCLK from the HSE back to the
   * HSI could not be measured (the clock of the bench stopped with HCLK, `css.sys-hse`). Without CSSON a chip that runs from the HSE stands (`hse.sys*`, P12 a).
   */
  setHseInput(hz: number): void {
    const on = hz > 0;
    if (on) this.clock.hseHz = hz;
    if (on === this.hseClock) {
      if (on) this.applyHclk();
      return;
    }
    this.hseClock = on;
    if ((this.ctlr & HSEON) === 0) return;
    if ((this.ctlr & HSERDY) === 0) {
      // the count to HSERDY begins with the clock and again behind a gap (val.hse.up.late, val.hse.up.gap)
      this.readyAt.hse = NOT_PENDING;
      this.ctx.sched.cancel(EventKind.RCC_HSE_READY);
      if (on) this.startup('hse', this.hseReadyNs());
      return;
    }
    if (!on) this.hseLost();
    this.applyHclk();
  }

  /** The HSE is ready but has no clock: the clock security system, or a chip that stands. */
  private hseLost(): void {
    const viaHse = this.sysclkSource() === 1 || (this.sysclkSource() === 2 && ((this.cfgr0 >>> 16) & 1) !== 0);
    if ((this.ctlr & CSSON) === 0) {
      if (viaHse) this.stopClock('the HSE that drives the system clock has no clock and the clock security system is off');
      else this.ctx.warn('W-RCC-HSEFAIL', 'the HSE has no clock any more while the clock security system is off: HSERDY stays 1');
      return;
    }
    this.ctlr &= ~(HSEON | HSERDY);
    if (((this.cfgr0 >>> 16) & 1) !== 0) {
      // the PLL fed by the HSE goes off as well, also when SYSCLK is the HSI (css.pll)
      this.ctlr &= ~(PLLON | PLLRDY);
      this.readyAt.pll = NOT_PENDING;
      this.ctx.sched.cancel(EventKind.RCC_PLL_READY);
    }
    if (viaHse) {
      this.ctlr |= HSION | HSIRDY;
      this.cfgr0 &= ~0xf;
      this.swsAt = 0;
    }
    this.intr |= CSSF;
    this.updateIrq();
  }

  /** Time from HSEON to HSERDY of the CH32V003: the counter of the chip; a crystal needs the rest of its start-up time before it oscillates (datasheet table 3-10). */
  private hseReadyNs(): number {
    const count = Math.round((HSE_READY_HSI_CYCLES * 1e9) / this.hsiFreq());
    return (this.ctlr & HSEBYP) !== 0 ? count : Math.max(count, this.ctx.vary.hseStartupNs(this.ctx.keyTimeNs(), this.clock.hseStartupNs, count));
  }

  /** The clock of the chip stands: nothing of it works any more until a reset (P12 a; `pwrrst.*`, `hse.sys*`). */
  private stopClock(why: string): void {
    if (this.stopped) return;
    this.stopped = true;
    this.ctx.warn('W-RCC-STOP', `${why}: the clock of the chip stops, the core and the peripherals stand and only a reset helps (IWDG, NRST, power)`);
    this.onStop?.();
    this.mcoChanged();
  }

  /** CH32V003: the requests are levels (`flag.level`, `flag.pend`, `css.keep`): pending again while a flag stands. */
  private updateIrq(): void {
    const ready = (this.intr & (this.intr >>> 8) & 0x1d) !== 0 ? 1 : 0;
    const css = (this.intr & CSSF) !== 0 ? 2 : 0;
    const now = ready | css;
    const rise = now & ~this.irqHigh;
    this.irqHigh = now;
    if ((rise & 1) !== 0) this.pfic?.setPending(this.def.irq['READY']!);
    if ((rise & 2) !== 0) this.pfic?.setPending(this.def.irq['CSS']!);
  }

  onInterruptReturn(irq: number): void {
    if (this.v00x) return;
    const bit = irq === this.def.irq['READY'] ? 1 : irq === this.def.irq['CSS'] ? 2 : 0;
    if (bit === 0) return;
    this.irqHigh &= ~bit;
    this.updateIrq();
  }

  private resetRegs(): void {
    this.ctlr = HSION | HSIRDY | (HSITRIM_DEFAULT << 3) | (0x80 << 8) | (this.v00x ? CTLR_V00X_RESET : 0); // 0x0000xx83 (V00x: 0x0050xx83); HSICAL (factory) = 0x80
    this.cfgr0 = RCC_CFGR0_RESET;
    this.intr = 0;
    this.apb2prstr = this.apb1prstr = 0;
    this.ahbpcenr = 0x4; // SRAMEN: RM CH32V00x 3.4.6, measured on the CH32V003 (reset.*; the TRM says 0x14)
    this.apb2pcenr = this.apb1pcenr = 0;
    this.readyAt = { hsi: NOT_PENDING, hse: NOT_PENDING, pll: NOT_PENDING, lsi: NOT_PENDING };
    this.lsiForced = false;
    this.swsAt = 0;
    this.stopped = false;
    this.irqHigh = 0;
    for (const k of [EventKind.RCC_HSI_READY, EventKind.RCC_HSE_READY, EventKind.RCC_PLL_READY, EventKind.RCC_LSI_READY, EventKind.RCC_STOP]) this.ctx.sched.cancel(k);
  }

  // --------------------------------------------------------------- clocks

  /** HSI frequency in Hz with the trim applied (it also paces the wake-up from sleep, A-037). */
  hsiFreq(): number {
    const trim = (this.ctlr >>> 3) & 0x1f;
    return this.clock.hsiHz + (trim - HSITRIM_DEFAULT) * HSITRIM_STEP_HZ;
  }

  private sysclkSource(): number {
    return (this.cfgr0 >>> 2) & 3; // SWS
  }

  /** SYSCLK in Hz from SWS (TRM 3.3.5.1); the PLL multiplies its source by 2 (TRM 3.3.4). */
  sysclkHz(): number {
    switch (this.sysclkSource()) {
      case 1: return this.clock.hseHz;
      case 2: return ((this.cfgr0 >>> 16) & 1) !== 0 ? this.clock.hseHz * 2 : this.hsiFreq() * 2;
      default: return this.hsiFreq();
    }
  }

  /** HCLK in Hz (integer, floor of SYSCLK / HPRE divider, TRM 3.4.2). */
  hclkHz(): number {
    return Math.floor(this.sysclkHz() / HPRE_DIV[(this.cfgr0 >>> 4) & 0xf]!);
  }

  private applyHclk(): void {
    const hz = this.hclkHz();
    if (hz !== this.hclk) {
      this.hclk = hz;
      this.ctx.setHclk(hz);
      this.rescheduleStartups(); // start-up times are real time: keep them when the frequency changes
    }
    this.mcoChanged();
  }

  // ------------------------------------------------------------ start-up

  private startup(which: 'hsi' | 'hse' | 'pll' | 'lsi', delayNs: number): void {
    const ctx = this.ctx;
    const nowNs = ctx.time.timeOf(ctx.cpu.cycles);
    this.readyAt[which] = nowNs + delayNs;
    this.scheduleReady(which);
  }

  private kindOf(which: 'hsi' | 'hse' | 'pll' | 'lsi'): number {
    return which === 'hsi' ? EventKind.RCC_HSI_READY : which === 'hse' ? EventKind.RCC_HSE_READY : which === 'pll' ? EventKind.RCC_PLL_READY : EventKind.RCC_LSI_READY;
  }

  private scheduleReady(which: 'hsi' | 'hse' | 'pll' | 'lsi'): void {
    const ctx = this.ctx;
    ctx.sched.cancel(this.kindOf(which));
    const t = this.readyAt[which];
    if (t === NOT_PENDING) return;
    // CH32V003: PLLRDY is read two cycles of HCLK behind the moment, whatever HCLK is (pll.on, pll.on.2, .4, .8)
    const sync = which === 'pll' && !this.v00x ? 2 : 0;
    ctx.sched.schedule(Math.max(ctx.time.firstCycleAtOrAfter(t) + sync, ctx.cpu.cycles), this.kindOf(which));
  }

  private rescheduleStartups(): void {
    for (const w of ['hsi', 'hse', 'pll', 'lsi'] as const) if (this.readyAt[w] !== NOT_PENDING) this.scheduleReady(w);
  }

  private becomeReady(which: 'hsi' | 'hse' | 'pll' | 'lsi'): void {
    this.readyAt[which] = NOT_PENDING;
    if (!this.v00x) {
      if (which === 'lsi') this.rstsckr |= 2;
      else this.ctlr |= which === 'hsi' ? HSIRDY : which === 'hse' ? HSERDY : PLLRDY;
      // the flag is kept only when its interrupt is enabled at this moment (flag.ie)
      if ((this.intr & (READY_FLAG[which] << 8)) !== 0) this.intr |= READY_FLAG[which];
      this.updateIrq();
      if (which === 'hse') this.maybeStartPll();
      if (this.switchClock()) this.applyHclk(); // SW chose it before it was ready (sw.early, sw.never)
      this.mcoChanged();
      return;
    }
    switch (which) {
      case 'hsi': this.ctlr |= HSIRDY; this.intr |= 1 << 2; break;
      case 'hse': this.ctlr |= HSERDY; this.intr |= 1 << 3; this.maybeStartPll(); break;
      case 'pll': this.ctlr |= PLLRDY; this.intr |= 1 << 4; break;
      case 'lsi': this.rstsckr |= 2; this.intr |= 1 << 0; break;
    }
    this.mcoChanged(); // a source that was not running before may be on the MCO pin
  }

  /** CH32V003: SYSCLK follows SW as soon as the chosen source is ready; until then the old source runs the chip. True when it changed. */
  private switchClock(): boolean {
    const sw = this.cfgr0 & 3;
    const ready = sw === 0 ? (this.ctlr & HSIRDY) !== 0 : sw === 1 ? (this.ctlr & HSERDY) !== 0 : (this.ctlr & PLLRDY) !== 0;
    if (!ready || sw === this.sysclkSource()) return false;
    this.swsOld = this.cfgr0 & 0xc;
    this.swsAt = this.ctx.cpu.cycles + SWS_DELAY;
    this.cfgr0 = (this.cfgr0 & ~0xc) | (sw << 2);
    if ((sw === 1 || (sw === 2 && ((this.cfgr0 >>> 16) & 1) !== 0)) && !this.hseClock) this.hseLost(); // HSERDY = 1, but the clock is gone (hse.sys-dead)
    return true;
  }

  /** The PLL locks after its input is stable (TRM 3.3.4). */
  private maybeStartPll(): void {
    if ((this.ctlr & PLLON) === 0 || (this.ctlr & PLLRDY) !== 0 || this.readyAt.pll !== NOT_PENDING) return;
    const srcReady = ((this.cfgr0 >>> 16) & 1) !== 0 ? (this.ctlr & HSERDY) !== 0 : (this.ctlr & HSIRDY) !== 0;
    if (srcReady) this.startup('pll', this.ctx.vary.pllStartupNs(this.ctx.keyTimeNs(), this.clock.pllStartupNs, this.v00x));
  }

  // ------------------------------------------------------------ registers

  /** The resets and the clocks of the peripherals: one that gets its clock back goes on listening, the reset of AFIO moves the lines of EXTI (docs/CAUSAL.md rule 5). */
  touchesInputs(off: number): boolean {
    const o = off & ~3;
    return o === 0x0c || o === 0x10 || o === 0x18 || o === 0x1c;
  }

  peek32(off: number): number {
    switch (off) {
      case 0x00: return this.ctlr >>> 0;
      case 0x04: return this.ctx.cpu.cycles < this.swsAt ? ((this.cfgr0 & ~0xc) | this.swsOld) >>> 0 : this.cfgr0 >>> 0;
      case 0x08: return (this.intr & (INTR_FLAGS | INTR_ENABLES)) >>> 0;
      case 0x0c: return this.apb2prstr;
      case 0x10: return this.apb1prstr;
      case 0x14: return this.ahbpcenr;
      case 0x18: return this.apb2pcenr;
      case 0x1c: return this.apb1pcenr;
      case 0x24: return this.rstsckr >>> 0;
      default: return 0;
    }
  }
  read32(off: number): number {
    return this.peek32(off);
  }

  write32(off: number, v: number): void {
    const value = v >>> 0;
    switch (off) {
      case 0x00: return this.writeCtlr(value);
      case 0x04: return this.writeCfgr0(value);
      case 0x08: {
        this.intr = (this.intr & ~INTR_ENABLES) | (value & INTR_ENABLES); // the flags themselves cannot be written (flag.clear)
        if (value & (1 << 16)) this.intr &= ~(1 << 0);
        if (value & (1 << 18)) this.intr &= ~(1 << 2);
        if (value & (1 << 19)) this.intr &= ~(1 << 3);
        if (value & (1 << 20)) this.intr &= ~(1 << 4);
        if (value & (1 << 23)) this.intr &= ~(1 << 7);
        if (!this.v00x) this.updateIrq();
        return;
      }
      case 0x0c:
        this.apb2prstr = value & (this.v00x ? 0x00007a3d : 0x00005a35); // implemented module bits (TRM 3.4.4; RM CH32V00x 3.4.4: IOPBRST bit 3, USART2RST bit 13)
        for (const f of this.resetListeners) f(this.apb2prstr, 0);
        return;
      case 0x10:
        this.apb1prstr = value & (this.v00x ? 0x10200805 : 0x10200801); // TRM 3.4.5 (RM CH32V00x 3.4.5: TIM3RST bit 2)
        if (!this.v00x) {
          // the reset of the PWR stops the clock of the whole chip; the bit itself can no longer be cleared then (pwrrst.*)
          this.ctx.sched.cancel(EventKind.RCC_STOP);
          if ((this.apb1prstr & PWRRST) !== 0) this.ctx.sched.schedule(this.ctx.cpu.cycles + PWR_RESET_STOPS, EventKind.RCC_STOP);
        }
        for (const f of this.resetListeners) f(0, this.apb1prstr);
        return;
      case 0x14: this.ahbpcenr = value & 0x5; return; // DMA1EN, SRAMEN (TRM 3.4.6)
      case 0x18: this.apb2pcenr = value & (this.v00x ? 0x00007a3d : 0x00005a35); for (const f of this.gateListeners) f(); return;
      case 0x1c: this.apb1pcenr = value & (this.v00x ? 0x10200805 : 0x10200801); for (const f of this.gateListeners) f(); return;
      case 0x24: {
        if (value & (1 << 24)) this.rstsckr &= 0x03ffffff; // RMVF clears the reset flags
        if (!this.v00x) {
          // RMVF keeps its value until it is written 0 or a reset (rmvf); LSIRDY falls at once (val.lsi.off), but not while the watchdog holds the LSI
          const on = (value & 1) !== 0 || this.lsiForced;
          this.rstsckr = ((this.rstsckr & ~0x01000001) | (value & 0x01000001)) >>> 0;
          if (on && !this.lsiReady && this.readyAt.lsi === NOT_PENDING) this.startup('lsi', this.clock.lsiStartupNs);
          if (!on) {
            this.rstsckr &= ~2;
            this.readyAt.lsi = NOT_PENDING;
            this.ctx.sched.cancel(EventKind.RCC_LSI_READY);
            this.mcoChanged(); // the LSI may be the input of TIM1 CH1
          }
          return;
        }
        const lsion = this.lsiForced ? 1 : value & 1; // the LSI cannot be turned off while the IWDG runs (TRM 3.3.5.3)
        if (lsion && !(this.rstsckr & 1)) this.startup('lsi', this.clock.lsiStartupNs);
        if (!lsion) this.rstsckr &= ~2;
        this.rstsckr = (this.rstsckr & ~1) | lsion;
        if (!lsion) this.mcoChanged(); // the LSI may be the input of TIM1 CH1
        return;
      }
    }
  }

  private writeCtlr(value: number): void {
    const old = this.ctlr;
    const writable = this.v00x ? CTLR_WRITABLE | CTLR_V00X_EXTRA : CTLR_WRITABLE;
    let nv = (old & ~writable) | (value & writable);
    // HSEBYP is written with HSEON = 0 (TRM 3.4.1, 3.3.2): a change while the HSE is on is ignored
    if (this.v00x && ((old ^ nv) & HSEBYP) !== 0 && (old & HSEON) !== 0) { // the CH32V003 takes it at any time (hse.byp)
      nv = (nv & ~HSEBYP) | (old & HSEBYP);
      this.ctx.warn('W-RCC-HSEBYP', 'HSEBYP written while the HSE is on: ignored (clear HSEON first)');
    }
    // HSI: "recommended not to turn off"; it cannot be switched off while it is SYSCLK or the PLL input.
    if ((value & HSION) === 0 && (old & HSION) !== 0) {
      if (this.sysclkSource() === 0 || (this.ctlr & PLLON) !== 0) {
        nv |= HSION;
        this.ctx.warn('W-RCC-HSIOFF', 'HSION cleared while the HSI is in use: ignored');
      } else nv &= ~HSIRDY;
    }
    if ((value & HSION) !== 0 && (old & HSION) === 0) this.ctlrApply(nv, 'hsi');
    // HSE
    if ((value & HSEON) !== 0 && (old & HSEON) === 0) {
      nv &= ~HSERDY;
      this.ctlr = nv;
      // a crystal needs its start-up time (varied per switch-on, §6.8); an external clock at OSC_IN (HSEBYP) is ready after 6 HSE cycles (TRM 3.4.1); otherwise HSERDY never comes (§8.1)
      if (!this.v00x) {
        if (this.hseClock) this.startup('hse', this.hseReadyNs());
      } else if (this.clock.hseAvailable) this.startup('hse', (nv & HSEBYP) !== 0 ? Math.max(1, Math.round((6 * 1e9) / this.clock.hseHz)) : this.ctx.vary.hseStartupNs(this.ctx.keyTimeNs(), this.clock.hseStartupNs));
    } else if ((value & HSEON) === 0 && (old & HSEON) !== 0) {
      if (this.sysclkSource() === 1 || (this.sysclkSource() === 2 && ((this.cfgr0 >>> 16) & 1) !== 0)) {
        nv |= HSEON;
        this.ctx.warn('W-RCC-HSEOFF', 'HSEON cleared while the HSE is in use: ignored');
      } else {
        nv &= ~HSERDY;
        this.readyAt.hse = NOT_PENDING;
        this.ctx.sched.cancel(EventKind.RCC_HSE_READY);
      }
    }
    // PLL
    if ((value & PLLON) === 0 && (old & PLLON) !== 0) {
      if (this.sysclkSource() === 2) {
        nv |= PLLON;
        this.ctx.warn('W-RCC-PLLOFF', 'PLLON cleared while the PLL is SYSCLK: ignored');
      } else {
        nv &= ~PLLRDY;
        this.readyAt.pll = NOT_PENDING;
        this.ctx.sched.cancel(EventKind.RCC_PLL_READY);
      }
    }
    this.ctlr = nv;
    if (!this.v00x && (nv & CSSON) !== 0 && (nv & HSERDY) !== 0 && !this.hseClock) this.hseLost(); // the security system comes on and finds no clock (css.late)
    if ((value & PLLON) !== 0 && (old & PLLON) === 0) this.maybeStartPll();
    this.applyHclk(); // HSITRIM may have changed the frequency
  }

  private ctlrApply(nv: number, _what: 'hsi'): void {
    this.ctlr = nv;
    this.startup('hsi', this.clock.hsiStartupNs);
  }

  private writeCfgr0(value: number): void {
    const old = this.cfgr0;
    const writable = this.v00x ? CFGR0_V00X_WRITABLE : CFGR0_WRITABLE;
    let nv = (old & ~writable) | (value & writable);
    if (((old >>> 16) & 1) !== ((nv >>> 16) & 1) && (this.ctlr & PLLON) !== 0) {
      nv = (nv & ~(1 << 16)) | (old & (1 << 16)); // PLLSRC is write-only while the PLL is off (TRM 3.4.2)
      this.ctx.warn('W-RCC-PLLSRC', 'PLLSRC written while the PLL is on: ignored');
    }
    // system clock switch: SWS follows SW once the target is ready (TRM 3.3.5.1)
    const sw = nv & 3;
    if (!this.v00x) {
      if (sw === 3) {
        this.ctx.warn('W-RCC-SW', 'SW = 3 is not available (TRM 3.4.2): SW keeps its value');
        nv = (nv & ~3) | (old & 3); // sw.3, sw.3-pll
      }
      this.cfgr0 = nv;
      this.switchClock();
      if ((this.cfgr0 & 3) !== this.sysclkSource() && !this.stopped) this.ctx.warn('W-RCC-SW', `system clock switched to a source that is not ready (SW = ${this.cfgr0 & 3}): the switch waits for it`);
      this.applyHclk();
      return;
    }
    const ready = sw === 0 ? (this.ctlr & HSIRDY) !== 0 : sw === 1 ? (this.ctlr & HSERDY) !== 0 : sw === 2 ? (this.ctlr & PLLRDY) !== 0 : false;
    if (sw === 3) {
      this.ctx.warn('W-RCC-SW', 'SW = 3 is not available (TRM 3.4.2)');
    } else if (!ready) {
      this.ctx.warn('W-RCC-SW', `system clock switched to a source that is not ready (SW = ${sw}); the switch does not happen`);
    } else {
      nv = (nv & ~(3 << 2)) | (sw << 2);
    }
    this.cfgr0 = nv;
    this.applyHclk();
  }

  visitState(a: StateArchive): void {
    this.ctlr = a.num('ctlr', this.ctlr);
    this.cfgr0 = a.num('cfgr0', this.cfgr0);
    this.intr = a.num('intr', this.intr);
    this.apb2prstr = a.num('apb2prstr', this.apb2prstr);
    this.apb1prstr = a.num('apb1prstr', this.apb1prstr);
    this.ahbpcenr = a.num('ahbpcenr', this.ahbpcenr);
    this.apb2pcenr = a.num('apb2pcenr', this.apb2pcenr);
    this.apb1pcenr = a.num('apb1pcenr', this.apb1pcenr);
    this.rstsckr = a.num('rstsckr', this.rstsckr);
    this.readyAt.hsi = a.num('hsiReadyAt', this.readyAt.hsi);
    this.readyAt.hse = a.num('hseReadyAt', this.readyAt.hse);
    this.readyAt.pll = a.num('pllReadyAt', this.readyAt.pll);
    this.readyAt.lsi = a.num('lsiReadyAt', this.readyAt.lsi);
    this.lsiForced = a.bool('lsiForced', this.lsiForced);
    this.hseClock = a.bool('hseClock', this.hseClock);
    this.stopped = a.bool('stopped', this.stopped);
    this.clock.hseHz = a.num('hseHz', this.clock.hseHz);
    this.swsOld = a.num('swsOld', this.swsOld);
    this.swsAt = a.num('swsAt', this.swsAt);
    this.irqHigh = a.u8('irqHigh', this.irqHigh);
    this.hclk = a.num('hclk', this.hclk); // the time base is restored by the machine; events by the scheduler
  }
}
