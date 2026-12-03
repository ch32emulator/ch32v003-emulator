// PWR: power control (TRM chapter 2; ZADANI.md §8.6, §5.10, M14, A-046): sleep and standby, the auto-wakeup (AWU), the programmable voltage detector (PVD).
//
// Registers (APB1, 0x40007000; the clock gate PWREN is NOT checked: examples/standby_btn writes PWR_CTLR without enabling it and works on the chip, A-046): CTLR +0 (PDDS bit 1, PVDE bit 4, PLS[2:0] bits 7:5), CSR +4 (PVD0 bit 2, read only), AWUCSR +8 (AWUEN bit 1), AWUWR +0xC (window, 6 bits,
// reset 0x3F), AWUPSC +0x10 (prescaler code, 4 bits).
//
// SLEEP / STANDBY (TRM 2.3): the core goes to sleep with `wfi` / `wfe`. With PFIC_SCTLR.SLEEPDEEP = 1 and PWR_CTLR.PDDS = 1 that is STANDBY: HSE, HSI and the PLL stop, SRAM, registers and
// the pin states stay, the system wakes up on the EXTI (any enabled event or interrupt line, 8 = PVD and 9 = AWU included), on the AWU event, an IWDG reset or NRST, and goes on with the HSI
// as the system clock (no reset). With the option byte STANDBY_RST the entry is a system reset instead (RSTSCKR.LPWRRSTF, `FlashRegs.standbyReset`). SLEEPDEEP without PDDS would be a
// "stop" mode that the chip does not have: plain sleep, with a warning. In the model the other peripherals are NOT stopped in standby (their events go on and may fill flags), only the
// wake-up sources differ: `Cpu.standby` lets only EXTI and the AWU wake the core, pending interrupts of other peripherals wait. The clock of a peripheral that is running is reported
// with `W-PWR-STANDBY` (A-046).
//
// AWU (TRM 2.3.4, 2.4.3–2.4.5): a 6-bit counter counts the LSI (128 kHz) divided by the prescaler (AWUPSC: 0000, 0001 off = 1; 0010 = 2 … 1101 = 4096, 1110 = 0x2800, 1111 = 0xF000) from
// AWUEN = 1; it generates the AWU event when it equals the window AWUWR and runs on (period 64 counts). First event after (AWUWR + 1) counts, then every 64 (A-046). The event wakes the
// standby directly and is an edge of EXTI line 9. The LSI must be on (RCC_RSTSCKR.LSION): without it nothing counts (warning).
//
// PVD (TRM 2.2.2): with PVDE = 1 the comparator watches VDD (`ChipContext.vdd`, set by the board configuration or `Machine.setVdd`) against the threshold PLS (table below: rising / falling);
// PWR_CSR.PVD0 = 1 when VDD is below; every change of the output is an edge of EXTI line 8 (rising: VDD fell below the threshold).
import { Peripheral32 } from '../bus/peripheral';
import { EventKind } from './context';
import type { ChipContext } from './context';
import type { Exti } from './exti';
import type { FlashRegs } from './flashreg';
import type { Pfic } from './pfic';
import type { Rcc } from './rcc';

const PDDS = 1 << 1;
const PVDE = 1 << 4;
const PVD0 = 1 << 2;
const AWUEN = 1 << 1;
const LSI_HZ = 128_000;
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
/** AWUPSC code → divider (TRM 2.4.5). */
const AWU_DIVIDER = [1, 1, 2, 4, 8, 16, 32, 64, 128, 256, 512, 1024, 2048, 4096, 0x2800, 0xf000] as const;

export interface PwrState {
  ctlr: number;
  awucsr: number;
  awuwr: number;
  awupsc: number;
  pvd: boolean;
  /** Board time (ns) of the next AWU event, −1: none; and the time the counter was started (the phase). */
  awuNextNs: number;
  awuStartNs: number;
}

export class Pwr extends Peripheral32 {
  readonly name = 'PWR';
  readonly base = 0x40007000;
  readonly size = 0x400;

  private ctlr = 0;
  private awucsr = 0;
  private awuwr = 0x3f;
  private awupsc = 0;
  private pvd = false;
  private awuNextNs = Infinity;
  private awuStartNs = 0;

  constructor(
    private readonly ctx: ChipContext,
    private readonly pfic: Pfic,
    private readonly exti: Exti,
    private readonly rcc: Rcc,
    private readonly flash: FlashRegs,
    /** Registers whose bits tell that a peripheral is running (checked at the entry of the standby for the warning). */
    private readonly activity: () => string[],
  ) {
    super();
    ctx.sched.setHandler(EventKind.AWU_EVENT, () => this.onAwu());
    ctx.cpu.sleepHook = () => this.onSleep();
  }

  // ----------------------------------------------------------------- sleep

  /** The core went to sleep: decide whether it is standby (TRM 2.3.3). */
  private onSleep(): void {
    const cpu = this.ctx.cpu;
    if (!this.pfic.sleepDeep) return;
    if ((this.ctlr & PDDS) === 0) {
      this.ctx.warn('W-PWR-STOP', 'PFIC_SCTLR.SLEEPDEEP without PWR_CTLR.PDDS: the chip has no stop mode, the core only sleeps');
      return;
    }
    if (this.flash.standbyReset) {
      // the low-power management reset: a system reset instead of the standby (TRM 3.2.2)
      this.ctx.warn('W-PWR-RESET', 'standby entered with the option byte STANDBY_RST: the chip is reset (RSTSCKR.LPWRRSTF)');
      this.ctx.requestReset('lowpower');
      return;
    }
    const running = this.activity();
    if (running.length > 0) this.ctx.warn('W-PWR-STANDBY', `standby entered while ${running.join(', ')} run: in hardware their clocks stop, in the model they go on (A-046)`);
    cpu.standby = true;
    cpu.standbyWake = false;
    this.rcc.enterStandby();
  }

  /** The EXTI (event or interrupt) or the AWU wakes the standby. */
  wakeup(): void {
    if (this.ctx.cpu.standby) this.ctx.cpu.standbyWake = true;
  }

  // ------------------------------------------------------------------- AWU

  private awuDivider(): number {
    return AWU_DIVIDER[this.awupsc & 15]!;
  }

  private tickNs(): number {
    return (this.awuDivider() * 1e9) / LSI_HZ;
  }

  /** (Re)start the counter at the current time: the next event comes after (window + 1) counts. */
  private awuStart(): void {
    this.ctx.sched.cancel(EventKind.AWU_EVENT);
    if ((this.awucsr & AWUEN) === 0) {
      this.awuNextNs = Infinity;
      return;
    }
    if (!this.rcc.lsiReady) {
      this.ctx.warn('W-PWR-AWU', 'AWUEN set while the LSI is not running (RCC_RSTSCKR.LSION / LSIRDY): the auto-wakeup counter does not count');
      this.awuNextNs = Infinity;
      return;
    }
    this.awuStartNs = this.ctx.keyTimeNs();
    this.awuNextNs = this.awuStartNs + (((this.awuwr & 0x3f) + 1) * this.awuDivider() * 1e9) / LSI_HZ;
    this.awuPlan();
  }

  private awuPlan(): void {
    this.ctx.sched.cancel(EventKind.AWU_EVENT);
    if (this.awuNextNs === Infinity) return;
    this.ctx.sched.schedule(Math.max(this.ctx.time.firstCycleAtOrAfter(Math.round(this.awuNextNs)), this.ctx.cpu.cycles), EventKind.AWU_EVENT);
  }

  /** HCLK changed: the planned event is the same instant under the new time base. */
  onClockChange(): void {
    this.awuPlan();
  }

  private onAwu(): void {
    // the next event: the counter has gone round once more (64 counts)
    this.awuNextNs += 64 * this.tickNs();
    this.awuPlan();
    this.wakeup();
    this.exti.internalPulse(9);
  }

  // ------------------------------------------------------------------- PVD

  /** Thresholds of the selected level as [rising, falling] (V). */
  private thresholds(): readonly [number, number] {
    return PVD_THRESHOLDS[(this.ctlr >>> 5) & 7]!;
  }

  /** The detector is switched on or its level changed: the output is "VDD below the rising threshold" (A-046). */
  private pvdStart(): void {
    if ((this.ctlr & PVDE) === 0) {
      this.pvd = false;
      return;
    }
    this.pvdSet(this.ctx.vdd < this.thresholds()[0]);
  }

  /** VDD changed (`Machine.setVdd`): the hysteresis decides (falls below the falling threshold / rises to the rising one). */
  onVddChange(): void {
    if ((this.ctlr & PVDE) === 0) return;
    const [rising, falling] = this.thresholds();
    if (!this.pvd && this.ctx.vdd < falling) this.pvdSet(true);
    else if (this.pvd && this.ctx.vdd >= rising) this.pvdSet(false);
  }

  private pvdSet(below: boolean): void {
    if (below === this.pvd) return;
    this.pvd = below;
    this.exti.internalEdge(8, below);
  }

  // ------------------------------------------------------------------- bus

  peek32(off: number): number {
    switch (off & ~3) {
      case 0x00: return this.ctlr;
      case 0x04: return this.pvd && (this.ctlr & PVDE) !== 0 ? PVD0 : 0;
      case 0x08: return this.awucsr;
      case 0x0c: return this.awuwr;
      case 0x10: return this.awupsc;
      default: return 0;
    }
  }

  read32(off: number): number {
    return this.peek32(off);
  }

  write32(off: number, value: number): void {
    const v = value >>> 0;
    switch (off & ~3) {
      case 0x00: {
        const old = this.ctlr;
        this.ctlr = v & (0xe0 | PVDE | PDDS);
        if (((old ^ this.ctlr) & (0xe0 | PVDE)) !== 0) this.pvdStart();
        break;
      }
      case 0x08: {
        const was = this.awucsr;
        this.awucsr = v & AWUEN;
        if (this.awucsr !== was) this.awuStart();
        break;
      }
      case 0x0c:
        this.awuwr = v & 0x3f;
        if ((this.awucsr & AWUEN) !== 0) this.awuStart();
        break;
      case 0x10:
        this.awupsc = v & 15;
        if ((this.awucsr & AWUEN) !== 0) this.awuStart();
        break;
      default:
        break;
    }
  }

  reset(): void {
    this.ctx.sched.cancel(EventKind.AWU_EVENT);
    this.ctlr = 0;
    this.awucsr = 0;
    this.awuwr = 0x3f;
    this.awupsc = 0;
    this.pvd = false;
    this.awuNextNs = Infinity;
  }

  saveState(): PwrState {
    return { ctlr: this.ctlr, awucsr: this.awucsr, awuwr: this.awuwr, awupsc: this.awupsc, pvd: this.pvd, awuNextNs: this.awuNextNs === Infinity ? -1 : this.awuNextNs, awuStartNs: this.awuStartNs };
  }

  loadState(state: unknown): void {
    const s = state as PwrState;
    this.ctlr = s.ctlr;
    this.awucsr = s.awucsr;
    this.awuwr = s.awuwr;
    this.awupsc = s.awupsc;
    this.pvd = s.pvd;
    this.awuNextNs = s.awuNextNs < 0 ? Infinity : s.awuNextNs;
    this.awuStartNs = s.awuStartNs;
  }
}
