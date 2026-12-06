// SysTick (TRM chapter 6.5.4; ZADANI.md §8.1). The counter is NOT incremented per cycle:
// CNT is derived from the chip cycle counter at every access, and the match event
// "CNT == CMP" is a scheduler event (ZADANI.md §5.2 bod 3).
//
// Model (A-032): counting starts from the current CNT when STE is set; one tick per HCLK
// (STCLK = 1) or per 8 HCLK (STCLK = 0), the phase of the /8 prescaler is relative to the
// last write of CTLR/CNT. CNTIF is set when CNT reaches CMP; with STRE = 1 the counter
// then restarts from 0 (period CMP + 1 ticks), otherwise it keeps counting (wrapping at 2^32).
// CNTIF is cleared by writing 0 (RW0). Registers: CTLR +0, SR +4, CNT +8, CMP +0x10.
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

export class SysTick implements Peripheral {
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
