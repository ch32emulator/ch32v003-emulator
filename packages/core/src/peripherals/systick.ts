// SysTick (TRM chapter 6.5.4; ZADANI.md §8.1). The counter is NOT incremented per cycle:
// CNT is derived from the chip cycle counter at every access, and the match event
// "CNT == CMP" is a scheduler event (ZADANI.md §5.2 bod 3).
//
// Model of the CH32V003 as measured on two chips (A-032, docs/RCC.md, `RCCPROBE stk.*`, `div8.*`, `irq.*` of firmware/probe_rcc_b):
//  - A tick comes with each cycle of HCLK (STCLK = 1) or each eighth one: the prescaler runs freely, no register resets it. After STE the first tick of HCLK/8 is START_DIV8 cycles late.
//  - A store takes effect one cycle later: the tick at the end of its own cycle still follows the old values (stk.stop, stk.free).
//  - The tick that finds CNT = CMP sets CNTIF and makes CNT 0 (STRE) or CNT + 1. So the period is CMP + 1, CNTIF is read one tick behind the match, and a start with CNT = CMP sets it at
//    once (stk.zero, stk.same5). Nothing happens without a tick (stk.stopped); CNT above CMP counts on to 2^32 also with STRE (stk.above.re).
//  - SR = 0 in the cycle of that tick wins: no flag (stk.clear). Writing 1 does nothing.
//  - The interrupt 12 is a level (CNTIF and STIE): a handler that does not clear CNTIF is entered again, STIE set later requests it too (irq.level, irq.late); once pending it stays pending
//    without the flag (irq.pend). The request reaches the PFIC in the cycle before CNTIF is read: the parameters `irq.*` of the timing table are measured from CNT = CMP (docs/TIMING.md).
//  - Bytes and half words cannot be written (stk.w.*). A reset clears CTLR and SR, CNT and CMP keep their values (reset.*); after power-on they are random like the SRAM.
// CNTIF is RW0: cleared by writing 0. Registers: CTLR +0, SR +4, CNT +8, CMP +0x10.
// The CH32V00x has not been measured: the former model (the phase of the prescaler from the last write, CNTIF with CNT = CMP, an interrupt per match) stays in `SysTickV00x`.
import type { Peripheral } from '../bus/peripheral';
import { EventKind } from './context';
import type { ChipContext } from './context';
import type { Pfic } from './pfic';
import type { StateArchive } from '../snapshot/state';
import type { PeriphDesc } from '../chips/chip';

const STE = 1;
const STIE = 2;
const STCLK = 4;
const STRE = 8;
const SWIE = 0x80000000;

export class SysTickV00x implements Peripheral {
  readonly name: string;
  readonly base: number;
  readonly size: number;

  private ctlr = 0;
  private sr = 0;
  private cmp = 0;
  private baseCnt = 0;
  private baseCycle = 0;

  constructor(
    private readonly ctx: ChipContext,
    private readonly def: PeriphDesc,
    private readonly pfic: Pfic,
  ) {
    this.name = def.name;
    this.base = def.base;
    this.size = def.size;
    ctx.sched.setHandler(EventKind.SYSTICK_MATCH, (cycle) => this.onMatch(cycle));
  }

  /** Number of the software interrupt (SWIE). */
  get swIrq(): number {
    return this.def.irq['SW']!;
  }

  powerOn(): void {
    this.reset();
  }

  onInterruptReturn(): void {}
  onPendingCleared(): void {}
  freeze(): void {}

  reset(): void {
    this.ctlr = 0;
    this.sr = 0;
    this.cmp = 0;
    this.baseCnt = 0;
    this.baseCycle = this.ctx.cpu.cycles;
    this.ctx.sched.cancel(EventKind.SYSTICK_MATCH);
  }

  private div(): number {
    return (this.ctlr & STCLK) !== 0 ? 1 : 8;
  }

  /** CNT at chip cycle `c`. */
  private cntAt(c: number): number {
    if ((this.ctlr & STE) === 0) return this.baseCnt;
    const ticks = Math.floor((c - this.baseCycle) / this.div());
    return (this.baseCnt + ticks) >>> 0;
  }

  /** Re-anchor the counter at the current cycle and plan the next match. */
  private rebase(): void {
    const now = this.ctx.cpu.cycles;
    this.baseCnt = this.cntAt(now);
    this.baseCycle = now;
    this.schedule();
  }

  private schedule(): void {
    const sched = this.ctx.sched;
    sched.cancel(EventKind.SYSTICK_MATCH);
    if ((this.ctlr & STE) === 0) return;
    // ticks until CNT == CMP (a full period when it already equals CMP: that match has happened)
    let ticks = (this.cmp - this.baseCnt) >>> 0;
    if (ticks === 0) {
      ticks = (this.ctlr & STRE) !== 0 ? this.cmp + 1 : 0x100000000;
    }
    sched.schedule(this.baseCycle + ticks * this.div(), EventKind.SYSTICK_MATCH);
  }

  /** The core took the software interrupt: while SWIE is still set it triggers again (manual 4.2). */
  onSwiTaken(): void {
    if ((this.ctlr & SWIE) !== 0) this.pfic.setPending(this.swIrq);
  }

  private onMatch(cycle: number): void {
    this.sr |= 1;
    if ((this.ctlr & STIE) !== 0) this.pfic.setPending(this.def.irq['MATCH']!);
    if ((this.ctlr & STRE) !== 0) {
      // CNT == CMP at `cycle`; one tick later it restarts from 0
      this.baseCnt = 0;
      this.baseCycle = cycle + this.div();
    } else {
      this.baseCnt = this.cmp;
      this.baseCycle = cycle;
    }
    this.schedule();
  }

  // ----------------------------------------------------------------- bus

  peek32(off: number): number {
    switch (off) {
      case 0x00: return this.ctlr >>> 0;
      case 0x04: return this.sr;
      case 0x08: return this.cntAt(this.ctx.cpu.cycles);
      case 0x10: return this.cmp >>> 0;
      default: return 0;
    }
  }
  peek16(off: number): number {
    return (this.peek32(off & ~3) >>> ((off & 2) << 3)) & 0xffff;
  }
  peek8(off: number): number {
    return (this.peek32(off & ~3) >>> ((off & 3) << 3)) & 0xff;
  }
  read32(off: number): number {
    return this.peek32(off);
  }
  read16(off: number): number {
    return this.peek16(off);
  }
  read8(off: number): number {
    return this.peek8(off);
  }

  write32(off: number, v: number): void {
    const value = v >>> 0;
    switch (off) {
      case 0x00: {
        this.rebase(); // keep CNT continuous across a clock-source change
        const swieBefore = (this.ctlr & SWIE) !== 0;
        this.ctlr = value & (SWIE | STRE | STCLK | STIE | STE);
        // SWIE is a level: manual 4.2 "after entering the software interrupt, software must clear it, otherwise it is triggered continuously"
        if ((this.ctlr & SWIE) !== 0) this.pfic.setPending(this.swIrq);
        else if (swieBefore) this.pfic.clearPending(this.swIrq);
        this.baseCycle = this.ctx.cpu.cycles;
        this.schedule();
        break;
      }
      case 0x04:
        // CNTIF is RW0: writing 0 clears it, writing 1 has no effect
        if ((value & 1) === 0) this.sr &= ~1;
        break;
      case 0x08:
        this.baseCnt = value;
        this.baseCycle = this.ctx.cpu.cycles;
        this.schedule();
        break;
      case 0x10:
        this.rebase();
        this.cmp = value;
        this.schedule();
        break;
    }
  }

  write16(off: number, v: number): void {
    const sh = (off & 2) << 3;
    const w = off & ~3;
    this.write32(w, ((this.peek32(w) & ~(0xffff << sh)) | ((v & 0xffff) << sh)) >>> 0);
  }
  write8(off: number, v: number): void {
    const sh = (off & 3) << 3;
    const w = off & ~3;
    this.write32(w, ((this.peek32(w) & ~(0xff << sh)) | ((v & 0xff) << sh)) >>> 0);
  }

  visitState(a: StateArchive): void {
    this.ctlr = a.num('ctlr', this.ctlr);
    this.sr = a.num('sr', this.sr);
    this.cmp = a.num('cmp', this.cmp);
    this.baseCnt = a.num('baseCnt', this.baseCnt);
    this.baseCycle = a.num('baseCycle', this.baseCycle);
    // scheduler events are restored with the scheduler state, nothing to re-plan
  }
}

/** Cycles that the first tick of HCLK/8 is late behind STE (measured 2 to 3, `val.div8.start`). */
const START_DIV8 = 3;
const NEVER = -1;

export class SysTick implements Peripheral {
  readonly name: string;
  readonly base: number;
  readonly size: number;

  private ctlr = 0;
  private sr = 0;
  private cmp = 0;
  /** CNT was `baseCnt` at `baseCycle`; ticks come behind it while STE = 1. */
  private baseCnt = 0;
  private baseCycle = 0;
  /** CNTIF is set at this cycle (the event of the match ran one cycle before), NEVER: no match on its way. */
  private flagAt = NEVER;
  /** The request of that match raised the pending bit: a store of SR = 0 in the same cycle takes it back. */
  private raised = false;
  /** The level of the interrupt request has been told to the PFIC. */
  private irqHigh = 0;

  constructor(
    private readonly ctx: ChipContext,
    private readonly def: PeriphDesc,
    private readonly pfic: Pfic,
  ) {
    this.name = def.name;
    this.base = def.base;
    this.size = def.size;
    ctx.sched.setHandler(EventKind.SYSTICK_MATCH, (cycle) => this.onMatch(cycle));
  }

  /** Number of the software interrupt (SWIE). */
  get swIrq(): number {
    return this.def.irq['SW']!;
  }

  /** CNT and CMP after power-on (`ramInit` of the chip). */
  powerOn(cnt: number, cmp: number): void {
    this.ctlr = 0;
    this.baseCnt = cnt >>> 0;
    this.cmp = cmp >>> 0;
    this.reset();
  }

  reset(): void {
    this.baseCnt = this.cntAt(this.ctx.cpu.cycles);
    this.baseCycle = this.ctx.cpu.cycles;
    this.ctlr = 0;
    this.sr = 0;
    this.flagAt = NEVER;
    this.raised = false;
    this.irqHigh = 0;
    this.ctx.sched.cancel(EventKind.SYSTICK_MATCH);
  }

  /** The clock of the chip stops (P12 a): the counter stands, the registers keep their values. */
  freeze(): void {
    this.settle(this.ctx.cpu.cycles);
    this.baseCnt = this.cntAt(this.ctx.cpu.cycles);
    this.baseCycle = Infinity;
    this.ctx.sched.cancel(EventKind.SYSTICK_MATCH);
  }

  // ------------------------------------------------------------- counting

  /** Ticks in the cycles `baseCycle` < t ≤ `c`. The prescaler gives one at each multiple of 8 of the cycle counter. */
  private ticksTo(c: number): number {
    if ((this.ctlr & STE) === 0 || c <= this.baseCycle) return 0;
    return (this.ctlr & STCLK) !== 0 ? c - this.baseCycle : Math.floor(c / 8) - Math.floor(this.baseCycle / 8);
  }

  /** Cycle from which the value behind the `n`-th tick (n ≥ 1) after `baseCycle` is read. */
  private tickCycle(n: number): number {
    return (this.ctlr & STCLK) !== 0 ? this.baseCycle + n : (Math.floor(this.baseCycle / 8) + n) * 8;
  }

  /** CNT at chip cycle `c`. */
  private cntAt(c: number): number {
    const t = this.ticksTo(c);
    if (t === 0) return this.baseCnt;
    if ((this.ctlr & STRE) !== 0) {
      const toMatch = (this.cmp - this.baseCnt) >>> 0;
      if (t > toMatch) return (t - toMatch - 1) % (this.cmp + 1); // it restarted from 0
    }
    return (this.baseCnt + t) >>> 0;
  }

  /** The registers are about to change by a store in the present cycle: CNT as the next cycle finds it, under the old values. */
  private hold(): void {
    const next = this.ctx.cpu.cycles + 1;
    this.baseCnt = this.cntAt(next);
    if (this.baseCycle < next) this.baseCycle = next;
  }

  /** Take over a flag whose cycle has come. */
  private settle(c: number): void {
    if (this.flagAt === NEVER || this.flagAt > c) return;
    this.sr |= 1;
    this.flagAt = NEVER;
  }

  /** Plan the tick that finds CNT = CMP. While CNTIF stands the matches change nothing. */
  private schedule(): void {
    const sched = this.ctx.sched;
    sched.cancel(EventKind.SYSTICK_MATCH);
    if ((this.ctlr & STE) === 0 || this.sr !== 0 || this.flagAt !== NEVER || this.baseCycle === Infinity) return;
    sched.schedule(this.tickCycle(((this.cmp - this.baseCnt) >>> 0) + 1) - 1, EventKind.SYSTICK_MATCH);
  }

  /** The cycle before CNTIF is read. */
  private onMatch(cycle: number): void {
    this.flagAt = cycle + 1;
    this.raised = false;
    if ((this.ctlr & STIE) !== 0 && this.irqHigh === 0) {
      this.raised = !this.pfic.isPending(this.def.irq['MATCH']!);
      this.irqHigh = 1;
      this.pfic.setPending(this.def.irq['MATCH']!);
    }
  }

  private updateIrq(): void {
    const h = (this.sr !== 0 || this.flagAt !== NEVER) && (this.ctlr & STIE) !== 0 ? 1 : 0;
    if (h === 1 && this.irqHigh === 0) this.pfic.setPending(this.def.irq['MATCH']!);
    this.irqHigh = h;
  }

  /** The handler returned: the level asks again. */
  onInterruptReturn(irq: number): void {
    if (irq !== this.def.irq['MATCH']!) return;
    this.settle(this.ctx.cpu.cycles);
    this.irqHigh = 0;
    this.updateIrq();
  }

  onPendingCleared(irq: number): void {
    this.onInterruptReturn(irq);
  }

  /** The core took the software interrupt: while SWIE is still set it triggers again (manual 4.2). */
  onSwiTaken(): void {
    if ((this.ctlr & SWIE) !== 0) this.pfic.setPending(this.swIrq);
  }

  // ----------------------------------------------------------------- bus

  peek32(off: number): number {
    const c = this.ctx.cpu.cycles;
    switch (off) {
      case 0x00: return this.ctlr >>> 0;
      case 0x04: return this.flagAt !== NEVER && this.flagAt <= c ? 1 : this.sr;
      case 0x08: return this.cntAt(c);
      case 0x10: return this.cmp >>> 0;
      default: return 0;
    }
  }
  peek16(off: number): number {
    return (this.peek32(off & ~3) >>> ((off & 2) << 3)) & 0xffff;
  }
  peek8(off: number): number {
    return (this.peek32(off & ~3) >>> ((off & 3) << 3)) & 0xff;
  }
  read32(off: number): number {
    return this.peek32(off);
  }
  read16(off: number): number {
    return this.peek16(off);
  }
  read8(off: number): number {
    return this.peek8(off);
  }

  write32(off: number, v: number): void {
    const value = v >>> 0;
    const now = this.ctx.cpu.cycles;
    this.settle(now);
    switch (off) {
      case 0x00: {
        const before = this.ctlr;
        this.hold();
        this.ctlr = value & (SWIE | STRE | STCLK | STIE | STE);
        // a start with HCLK/8: the first ticks are lost
        if ((before & STE) === 0 && (this.ctlr & (STE | STCLK)) === STE) this.baseCycle += START_DIV8;
        // SWIE is a level: manual 4.2 "after entering the software interrupt, software must clear it, otherwise it is triggered continuously"
        if ((this.ctlr & SWIE) !== 0) this.pfic.setPending(this.swIrq);
        else if ((before & SWIE) !== 0) this.pfic.clearPending(this.swIrq);
        this.updateIrq();
        break;
      }
      case 0x04:
        if ((value & 1) !== 0) return;
        if (this.flagAt !== NEVER && this.raised) this.pfic.clearPending(this.def.irq['MATCH']!); // in the cycle of the match: it never was
        this.flagAt = NEVER;
        this.sr = 0;
        this.hold();
        this.irqHigh = 0;
        break;
      case 0x08:
        this.hold();
        this.baseCnt = value;
        break;
      case 0x10:
        this.hold();
        this.cmp = value;
        break;
      default:
        return;
    }
    this.schedule();
  }

  write16(): void {
    this.narrow();
  }
  write8(): void {
    this.narrow();
  }
  private narrow(): void {
    this.ctx.warn('W-SYSTICK', 'SysTick written by a byte or a half word: the chip ignores it, write whole words');
  }

  visitState(a: StateArchive): void {
    this.ctlr = a.num('ctlr', this.ctlr);
    this.sr = a.num('sr', this.sr);
    this.cmp = a.num('cmp', this.cmp);
    this.baseCnt = a.num('baseCnt', this.baseCnt);
    this.baseCycle = a.num('baseCycle', this.baseCycle);
    this.flagAt = a.num('flagAt', this.flagAt);
    this.raised = a.bool('raised', this.raised);
    this.irqHigh = a.u8('irqHigh', this.irqHigh);
    // scheduler events are restored with the scheduler state, nothing to re-plan
  }
}
