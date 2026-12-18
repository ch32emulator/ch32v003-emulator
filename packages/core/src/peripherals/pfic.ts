// PFIC (QingKe V2 manual chapter 3, tables 3-1 … 3-3; TRM 6.3 and 6.5.2; ZADANI.md §5.9, §5.10, §8.1).
//
// Registers: ISR (enable state), IPR (pending), ITHRESDR (threshold), CFGR (reset key), GISR (global state), VTFIDR /
// VTFADDRR (two direct vector channels), IENR / IRER (enable set / clear), IPSR / IPRR (pending set / clear), IACTR
// (active), IPRIOR (priorities), SCTLR (sleep control, events).
//
// Priority model (manual 3.1 IPRIOR, 3.3; A-035):
//  - IPRIOR[7:6] is the priority, a smaller value is more urgent. Pending interrupts are served in the order
//    (value, number). NMI (2) and EXC (3) are fixed at −2 and −1: above every programmable interrupt, no threshold.
//  - ITHRESDR[7:6] ≠ 0: interrupts with a priority value ≥ threshold are not served.
//  - Nesting needs INTSYSCR.INESTEN: bit 7 is then the preemption bit, an interrupt preempts the running one only
//    when its preemption bit is smaller; at most two levels (exceptions count as levels). Without INESTEN nothing
//    preempts (the core clears MIE on entry anyway).
//
// The CPU only tests the flags this class maintains in `Cpu` (`irqPending`, `irqNumber`), ZADANI.md §5.9.
import type { Peripheral } from '../bus/peripheral';
import { INTSYSCR_INESTEN } from '../cpu/csr';
import { EventKind } from './context';
import type { ChipContext } from './context';
import { applyState, describeState } from '../snapshot/state';
import type { StateArchive, StateObject } from '../snapshot/state';
import type { CoreMeasured, PeriphDesc } from '../chips/chip';

const IRQS = 256;
const WORDS = IRQS / 32;
/** `PFIC_CFGR` key (KEY3) that must accompany the SYSRESET bit (ch32fun.h:610–612, manual table PFIC_CFGR). */
const KEY3 = 0xbeef;

const SCTLR_SLEEPONEXIT = 1 << 1;
const SCTLR_SLEEPDEEP = 1 << 2;
const SCTLR_WFITOWFE = 1 << 3;
const SCTLR_SEVONPEND = 1 << 4;
const SCTLR_SETEVENT = 1 << 5;
const SCTLR_SYSRESET = 0x8000_0000;

export class Pfic implements Peripheral {
  readonly name: string;
  readonly base: number;
  readonly size: number;

  private enabled = new Uint32Array(WORDS);
  private pending = new Uint32Array(WORDS);
  private active = new Uint32Array(WORDS);
  private prior = new Uint8Array(IRQS);
  /**
   * Requests that the core cannot take yet, as pairs [interrupt, cycle from which it can]: a request becomes takeable `irq.pend.delay`
   * cycles after it arrives (measured 2026-12-12, docs/ANALYZA-Q024.md J4). The pending bit itself is visible in the registers at once.
   * A short list instead of a time per interrupt keeps the state small (ZADANI.md §1.2 bod 3).
   */
  private delayed: number[] = [];
  /** Cycle of the scheduled `PFIC_VISIBLE` event (Infinity: none). */
  private visibleEvent = Infinity;
  private ithresdr = 0;
  private cfgr = 0;
  private vtfidr = 0;
  private vtfaddr = new Uint32Array(2);
  private sctlr = 0;
  /** Software cleared the pending bit of interrupt `n` (IPRR): a source whose request is a level raises it again (EXTI, A-036). */
  onPendingCleared: ((n: number) => void) | null = null;
  /** Interrupts being served, innermost last (at most 2 with nesting). */
  private levels: number[] = [];
  /** What the PFIC of the chip does as measured (docs/CORE.md); null: as the manual says. */
  private readonly measured: CoreMeasured | null;
  /** The interrupts that exist (CH32V003: 2, 3, 12, 14 and 16 to 38; the other bits read 0, probe_core_a c1). */
  private readonly exists = new Uint32Array(WORDS);
  /**
   * P20 a (probe_core_a c6): an interrupt that the core could take when a store to IRER or ITHRESDR took that away is still taken until `lingerUntil`: the change needs as long as a
   * request to reach the core (`irq.pend.delay`). −1: none.
   */
  private linger = -1;
  private lingerUntil = 0;

  constructor(
    private readonly ctx: ChipContext,
    def: PeriphDesc,
  ) {
    this.name = def.name;
    this.base = def.base;
    this.size = def.size;
    this.measured = ctx.chip.core.measured;
    if (this.measured?.pficOnlyListed === true) {
      for (const n of Object.values(ctx.chip.irq)) if (n >= 2 && n < IRQS) this.exists[n >> 5] = (this.exists[n >> 5]! | (1 << (n & 31))) >>> 0;
    } else this.exists.fill(0xffffffff);
    ctx.sched.setHandler(EventKind.PFIC_VISIBLE, () => {
      this.visibleEvent = Infinity;
      this.recompute();
    });
    this.reset();
  }

  reset(): void {
    this.enabled.fill(0);
    this.enabled[0] = 0xc; // NMI and EXC are enabled by default (manual note under table 3-2)
    this.pending.fill(0);
    this.delayed = [];
    this.visibleEvent = Infinity;
    this.ctx.sched.cancel(EventKind.PFIC_VISIBLE);
    this.active.fill(0);
    this.prior.fill(0);
    this.ithresdr = 0;
    this.cfgr = 0;
    this.vtfidr = 0;
    this.vtfaddr.fill(0);
    this.sctlr = 0;
    this.levels = [];
    this.linger = -1;
    this.lingerUntil = 0;
    this.applySctlr();
    this.recompute();
  }

  // ------------------------------------------------- interface for peripherals

  /** An interrupt request arrives (a peripheral sets its flag, or software writes IPSR). */
  setPending(n: number): void {
    const bit = 1 << (n & 31);
    if ((this.exists[n >> 5]! & bit) === 0) return; // an interrupt the chip does not have
    const was = (this.pending[n >> 5]! & bit) !== 0;
    this.pending[n >> 5] = (this.pending[n >> 5]! | bit) >>> 0;
    if (!was) {
      // the time of the request: the event that raises it, or the bus access of the instruction that writes it (J4)
      const sched = this.ctx.sched;
      const now = sched.runningCycle !== Infinity ? sched.runningCycle : this.ctx.cpu.cycles;
      const delay = this.ctx.cpu.getTimingModel().irqPendDelay;
      if (delay > 0) this.delayed.push(n, now + delay);
    }
    // SEVONPEND: a NEW pending signal is an event, also of a disabled interrupt (manual 5.2, WFE wake-up (3))
    if (!was && (this.sctlr & SCTLR_SEVONPEND) !== 0) this.ctx.cpu.eventLatch = true;
    this.recompute();
  }

  clearPending(n: number): void {
    this.pending[n >> 5] = (this.pending[n >> 5]! & ~(1 << (n & 31))) >>> 0;
    this.recompute();
  }

  isPending(n: number): boolean {
    return ((this.pending[n >> 5]! >>> (n & 31)) & 1) !== 0;
  }

  isEnabled(n: number): boolean {
    return ((this.enabled[n >> 5]! >>> (n & 31)) & 1) !== 0;
  }

  /** PFIC_SCTLR.SLEEPDEEP: with PWR_CTLR.PDDS the sleep is the standby (M14). */
  get sleepDeep(): boolean {
    return (this.sctlr & SCTLR_SLEEPDEEP) !== 0;
  }

  /** An event reaches the core (EXTI event line, SETEVENT): wakes a WFE (manual 5.2). */
  signalEvent(): void {
    this.ctx.cpu.eventLatch = true;
    this.recompute();
  }

  /** The CPU took interrupt `n`: it becomes active and its pending bit is cleared. */
  onInterruptTaken(n: number): void {
    this.pending[n >> 5] = (this.pending[n >> 5]! & ~(1 << (n & 31))) >>> 0;
    this.active[n >> 5] = (this.active[n >> 5]! | (1 << (n & 31))) >>> 0;
    this.levels.push(n);
    this.recompute();
  }

  /**
   * `mret` ended the innermost context: interrupt `n`, or −1 for an exception handler. Returns true when the
   * core must sleep now (SLEEPONEXIT after the last interrupt level, manual 5.2).
   */
  onMret(n: number): boolean {
    let sleep = false;
    if (n >= 0) {
      this.active[n >> 5] = (this.active[n >> 5]! & ~(1 << (n & 31))) >>> 0;
      const k = this.levels.lastIndexOf(n);
      if (k >= 0) this.levels.splice(k, 1);
      sleep = this.levels.length === 0 && (this.sctlr & SCTLR_SLEEPONEXIT) !== 0 && this.ctx.cpu.trapStack.length === 0;
    }
    this.recompute();
    return sleep;
  }

  /** Handler address of a VTF channel that serves interrupt `n`, or −1 (manual 3.5, ZADANI.md §5.9 bod 6). */
  vtfTarget(n: number): number {
    let to = -1;
    for (let ch = 0; ch < 2; ch++) {
      const addr = this.vtfaddr[ch]!;
      if ((addr & 1) !== 0 && ((this.vtfidr >>> (8 * ch)) & 0xff) === n) {
        if (to < 0) to = (addr & ~1) >>> 0;
        else if (this.measured?.vtfSameIdOr === true) to = (to | (addr & ~1)) >>> 0; // two channels with the same number: the OR of both (probe_core_a c10)
      }
    }
    return to;
  }

  /** Number of interrupts being served (0…2), for the UI and GISR. */
  get nestLevel(): number {
    return this.levels.length;
  }

  /** Priority of interrupt `n` as two bits (the value compared by priority and threshold). */
  priorityOf(n: number): number {
    return (this.prior[n]! & 0xc0) >> 6;
  }

  /** Recompute the flags the CPU tests between instructions (ZADANI.md §5.9 "Kontrola přerušení"). */
  recompute(): void {
    const cpu = this.ctx.cpu;
    const nesting = (cpu.intsyscr & INTSYSCR_INESTEN) !== 0;
    // The bar an interrupt must pass to preempt the innermost context (only while a context is active).
    const stack = cpu.trapStack;
    const depth = stack.length;
    let canPreempt = true;
    let topKey = Infinity;
    if (depth > 0) {
      const top = stack[depth - 1]!;
      topKey = top < 0 ? -1 : top === 2 || top === 3 ? top - 4 : this.preemptKey(top, nesting);
      canPreempt = nesting && depth < 2; // 2 levels at most, and only with INESTEN (manual 3.3, 3.4)
    }
    let best = -1;
    let bestKey = 0x100;
    const now = cpu.cycles;
    let nextVisible = Infinity;
    const delayed = this.delayed;
    if (delayed.length > 0) {
      // forget the requests that became takeable or are no longer pending
      let k = 0;
      for (let i = 0; i < delayed.length; i += 2) {
        const n = delayed[i]!;
        const t = delayed[i + 1]!;
        if (t > now && ((this.pending[n >> 5]! >>> (n & 31)) & 1) !== 0) {
          delayed[k++] = n;
          delayed[k++] = t;
        }
      }
      delayed.length = k;
    }
    for (let w = 0; w < WORDS; w++) {
      const pend = this.pending[w]!;
      if (pend === 0) continue;
      const en = (pend & this.enabled[w]!) >>> 0;
      if (en === 0) continue;
      for (let b = 0; b < 32; b++) {
        if (((en >>> b) & 1) === 0) continue;
        const n = (w << 5) | b;
        if (delayed.length > 0) {
          const vis = this.visibleFrom(n);
          if (vis > now) {
            // requested, but not yet takeable (J4)
            if (vis < nextVisible) nextVisible = vis;
            continue;
          }
        }
        const fixed = n === 2 || n === 3; // NMI and EXC: above everything, no threshold (manual table 3-1)
        const prio = this.prior[n]! & 0xc0;
        if (!fixed && this.ithresdr !== 0 && prio >= this.ithresdr) continue; // priority value ≥ threshold: not served
        if (depth > 0) {
          if (!canPreempt && !(n === 2 && topKey > -2)) continue;
          const key = fixed ? n - 4 : this.preemptKey(n, nesting);
          if (!(key < topKey)) continue;
        }
        const order = fixed ? n - 4 : prio;
        const total = order * 256 + n; // (priority, number) lexicographically; fixed ones are negative
        if (best < 0 || total < bestKey) {
          best = n;
          bestKey = total;
        }
      }
    }
    if (this.linger >= 0) {
      if (now >= this.lingerUntil || !this.isPending(this.linger)) this.linger = -1;
      else {
        // switched off a moment ago: the core still sees it, once its own request has reached the core (P20 a)
        const vis = delayed.length > 0 ? this.visibleFrom(this.linger) : 0;
        if (vis > now) {
          if (vis < nextVisible) nextVisible = vis;
        } else if (best < 0) best = this.linger;
        if (this.lingerUntil < nextVisible) nextVisible = this.lingerUntil;
      }
    }
    cpu.irqPending = best >= 0;
    cpu.irqNumber = best >= 0 ? best : 0;
    if (nextVisible !== this.visibleEvent && nextVisible < this.visibleEvent) {
      this.ctx.sched.cancel(EventKind.PFIC_VISIBLE);
      this.visibleEvent = nextVisible;
      this.ctx.sched.schedule(nextVisible, EventKind.PFIC_VISIBLE);
    }
  }

  /**
   * The interrupt the core would take now, or as soon as its request reaches the core (the delay of the requests not counted): what a store that switches it off may still be overtaken
   * by (P20 a). −1: none.
   */
  private candidate(): number {
    if (this.measured?.irqDisableLinger !== true) return -1;
    const cpu = this.ctx.cpu;
    const nesting = (cpu.intsyscr & INTSYSCR_INESTEN) !== 0;
    const depth = cpu.trapStack.length;
    let topKey = Infinity;
    let canPreempt = true;
    if (depth > 0) {
      const top = cpu.trapStack[depth - 1]!;
      topKey = top < 0 ? -1 : top === 2 || top === 3 ? top - 4 : this.preemptKey(top, nesting);
      canPreempt = nesting && depth < 2;
    }
    let best = -1;
    let bestKey = 0x100;
    for (let w = 0; w < WORDS; w++) {
      const en = (this.pending[w]! & this.enabled[w]!) >>> 0;
      if (en === 0) continue;
      for (let b = 0; b < 32; b++) {
        if (((en >>> b) & 1) === 0) continue;
        const n = (w << 5) | b;
        const fixed = n === 2 || n === 3;
        const prio = this.prior[n]! & 0xc0;
        if (!fixed && this.ithresdr !== 0 && prio >= this.ithresdr) continue;
        if (depth > 0) {
          if (!canPreempt && !(n === 2 && topKey > -2)) continue;
          if (!((fixed ? n - 4 : this.preemptKey(n, nesting)) < topKey)) continue;
        }
        const total = (fixed ? n - 4 : prio) * 256 + n;
        if (best < 0 || total < bestKey) {
          best = n;
          bestKey = total;
        }
      }
    }
    return best;
  }

  /** The cycle from which the core can take the pending interrupt `n` (0: at once). */
  private visibleFrom(n: number): number {
    const d = this.delayed;
    for (let i = 0; i < d.length; i += 2) if (d[i] === n) return d[i + 1]!;
    return 0;
  }

  /** Preemption level of an interrupt: bit 7 with nesting (manual IPRIOR), else the whole 2-bit priority. */
  private preemptKey(n: number, nesting: boolean): number {
    const p = this.prior[n]!;
    return nesting ? (p >> 7) & 1 : (p & 0xc0) >> 6;
  }

  /**
   * A store took the interrupt the core could take now away (IRER, ITHRESDR): it stays takeable as long as a new request needs to reach the core (P20 a, probe_core_a c6; the
   * number of cycles is `irq.pend.delay`, the order is what the chip does: the handler may start behind the store that switched it off).
   */
  private lingerAfter(was: number): void {
    const cpu = this.ctx.cpu;
    if (was < 0 || this.measured?.irqDisableLinger !== true || (cpu.irqPending && cpu.irqNumber === was) || !this.isPending(was) || this.candidate() === was) return;
    const delay = cpu.getTimingModel().irqPendDelay;
    if (delay <= 0) return;
    this.linger = was;
    this.lingerUntil = cpu.cycles + delay;
    this.recompute(); // (it plans PFIC_VISIBLE for the end)
  }

  private applySctlr(): void {
    const cpu = this.ctx.cpu;
    cpu.wfiToWfe = (this.sctlr & SCTLR_WFITOWFE) !== 0;
  }

  // ----------------------------------------------------------- bus interface

  private readWord(off: number): number {
    if (off < 0x20) return this.enabled[off >> 2]!; // ISR
    if (off < 0x40) return this.pending[(off - 0x20) >> 2]!; // IPR
    switch (off) {
      case 0x40: return this.ithresdr;
      case 0x48: return 0; // CFGR: write only (reads 0, KEYCODE is WO)
      case 0x4c: {
        // GISR: GPENDSTA bit 9, GACTSTA bit 8, NESTSTA [7:0] = 0x01 (level 1) / 0x03 (level 2) (manual 3.1); the CH32V003 counts the exception handlers too and shows 0x07 at a third
        // level (an NMI, probe_core_a c3, c4)
        const lv = this.measured?.pficSeesExceptions === true ? this.ctx.cpu.trapStack.length : this.levels.length;
        return ((this.pending.some((x) => x !== 0) ? 1 : 0) << 9) | ((lv > 0 ? 1 : 0) << 8) | (lv >= 3 ? 7 : lv >= 2 ? 3 : lv);
      }
      case 0x50: return this.vtfidr;
      case 0x60: return this.vtfaddr[0]!;
      case 0x64: return this.vtfaddr[1]!;
      case 0xd10: return this.sctlr & (SCTLR_SLEEPONEXIT | SCTLR_SLEEPDEEP | SCTLR_WFITOWFE | SCTLR_SEVONPEND); // SETEVENT and SYSRESET are WO
    }
    if (off >= 0x100 && off < 0x120) return 0; // IENR: write only
    if (off >= 0x180 && off < 0x1a0) return 0; // IRER: write only
    if (off >= 0x200 && off < 0x220) return 0; // IPSR: write only
    if (off >= 0x280 && off < 0x2a0) return 0; // IPRR: write only
    if (off >= 0x300 && off < 0x320) {
      const w = (off - 0x300) >> 2;
      // a running exception handler is active interrupt 3 on the CH32V003 (probe_core_a c3)
      const exc = w === 0 && this.measured?.pficSeesExceptions === true && this.ctx.cpu.trapStack.includes(-1) ? 8 : 0;
      return (this.active[w]! | exc) >>> 0;
    }
    if (off >= 0x400 && off < 0x500) {
      const i = off - 0x400;
      return (this.prior[i]! | (this.prior[i + 1]! << 8) | (this.prior[i + 2]! << 16) | (this.prior[i + 3]! << 24)) >>> 0;
    }
    return 0;
  }

  peek32(off: number): number {
    return this.readWord(off & ~3) >>> 0;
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
    if (off >= 0x100 && off < 0x120) {
      const w = (off - 0x100) >> 2;
      this.enabled[w] = (this.enabled[w]! | (value & this.exists[w]!)) >>> 0;
      this.recompute();
    } else if (off >= 0x180 && off < 0x1a0) {
      const w = (off - 0x180) >> 2;
      let clear = value;
      if (w === 0) clear &= ~0xc; // NMI and EXC cannot be disabled
      const was = this.candidate();
      this.enabled[w] = (this.enabled[w]! & ~clear) >>> 0;
      this.recompute();
      this.lingerAfter(was);
    } else if (off >= 0x200 && off < 0x220) {
      const w = (off - 0x200) >> 2;
      for (let b = 0; b < 32; b++) if ((value >>> b) & 1) this.setPending((w << 5) | b);
    } else if (off >= 0x280 && off < 0x2a0) {
      const w = (off - 0x280) >> 2;
      this.pending[w] = (this.pending[w]! & ~value) >>> 0;
      for (let b = 0; b < 32; b++) if ((value >>> b) & 1) this.onPendingCleared?.((w << 5) | b);
      this.recompute();
    } else if (off >= 0x400 && off < 0x500) {
      const i = off - 0x400;
      for (let k = 0; k < 4; k++) this.prior[i + k] = this.priorityHeld(i + k) ? (value >>> (8 * k)) & 0xc0 : 0; // [7:6] only, [5:0] fixed to 0
      this.recompute();
    } else if (off === 0x40) {
      const was = this.candidate();
      this.ithresdr = value & 0xc0;
      this.recompute();
      this.lingerAfter(was);
    } else if (off === 0x48) {
      this.cfgr = 0;
      if (value >>> 16 === KEY3 && (value & 0x80) !== 0) this.ctx.requestReset('software');
    } else if (off === 0x50) {
      const id = this.measured !== null ? this.measured.vtfIdMask : 0xff; // CH32V003: 6 bits a channel (probe_core_a c1)
      this.vtfidr = value & (id | (id << 8));
    } else if (off === 0x60 || off === 0x64) {
      this.vtfaddr[(off - 0x60) >> 2] = this.measured !== null ? value & this.measured.vtfAddrMask : value; // bit 0 = channel enable, [31:1] address (CH32V003: [31:28] and [19:1])
    } else if (off === 0xd10) {
      this.sctlr = value & (SCTLR_SLEEPONEXIT | SCTLR_SLEEPDEEP | SCTLR_WFITOWFE | SCTLR_SEVONPEND); // SETEVENT is a command, not a state
      if (value & SCTLR_SETEVENT) this.ctx.cpu.eventLatch = true; // sets the event register (manual 3.1 SCTLR bit 5)
      this.applySctlr();
      this.recompute();
      if (value & SCTLR_SYSRESET) this.ctx.requestReset('software'); // SYSRESET, no key (manual)
    }
    // other registers (ISR, IPR, IACTR, GISR) are read-only
  }

  write16(off: number, v: number): void {
    const sh = (off & 2) << 3;
    const w = off & ~3;
    // write-only set/clear registers must not be read-modify-written
    if ((off >= 0x100 && off < 0x1a0) || (off >= 0x200 && off < 0x2a0)) this.write32(w, ((v & 0xffff) << sh) >>> 0);
    else this.write32(w, ((this.peek32(w) & ~(0xffff << sh)) | ((v & 0xffff) << sh)) >>> 0);
  }

  write8(off: number, v: number): void {
    if (off >= 0x400 && off < 0x500) {
      this.prior[off - 0x400] = this.priorityHeld(off - 0x400) ? v & 0xc0 : 0; // IPRIOR is a byte array (ch32v003hw.h:3696)
      this.recompute();
      return;
    }
    if (off >= 0x50 && off < 0x52) {
      // VTFIDR bytes (ch32v003hw.h:3682)
      const sh = (off & 1) << 3;
      const id = this.measured !== null ? this.measured.vtfIdMask : 0xff;
      this.vtfidr = (this.vtfidr & ~(0xff << sh)) | ((v & id) << sh);
      return;
    }
    if (off >= 0x52 && off < 0x54) return; // there are two channels (VTFIDR[2], [3] of the header)
    const sh = (off & 3) << 3;
    const w = off & ~3;
    if ((off >= 0x100 && off < 0x1a0) || (off >= 0x200 && off < 0x2a0)) this.write32(w, ((v & 0xff) << sh) >>> 0);
    else this.write32(w, ((this.peek32(w) & ~(0xff << sh)) | ((v & 0xff) << sh)) >>> 0);
  }

  /** Does the priority byte of interrupt `n` exist? (CH32V003: only for the interrupts with a priority, probe_core_a c1.) */
  private priorityHeld(n: number): boolean {
    return this.measured?.pficOnlyListed !== true || (n >= 4 && ((this.exists[n >> 5]! >>> (n & 31)) & 1) !== 0);
  }

  visitState(a: StateArchive): void {
    a.u32s('enabled', this.enabled);
    a.u32s('pending', this.pending);
    a.u32s('active', this.active);
    a.u8s('prior', this.prior);
    this.delayed = a.list('delayed', this.delayed);
    const ve = a.num('visibleEvent', this.visibleEvent === Infinity ? -1 : this.visibleEvent);
    if (a.loading) this.visibleEvent = ve < 0 ? Infinity : ve;
    this.ithresdr = a.num('ithresdr', this.ithresdr);
    this.cfgr = a.num('cfgr', this.cfgr);
    this.vtfidr = a.num('vtfidr', this.vtfidr);
    a.u32s('vtfaddr', this.vtfaddr);
    this.sctlr = a.num('sctlr', this.sctlr);
    this.levels = a.list('levels', this.levels);
    this.linger = a.num('linger', this.linger);
    this.lingerUntil = a.num('lingerUntil', this.lingerUntil);
    if (!a.loading) return;
    this.applySctlr();
    this.recompute();
  }

  /** Readable state (tests, debugging). */
  saveState(): StateObject {
    return describeState(this);
  }
  loadState(state: unknown): void {
    applyState(this, state);
  }
}
