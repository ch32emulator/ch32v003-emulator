// PFIC (QingKe V2 manual chapter 3.1, table 3-2). M2: register file, pending/enable
// bookkeeping and the "something to take" flag for the CPU. VTF, nesting and HPE are M6.
import type { Peripheral } from '../bus/peripheral';
import type { ChipContext } from './context';

const IRQS = 256;
const WORDS = IRQS / 32;
/** `PFIC_CFGR` key (KEY3) that must accompany the SYSRESET bit (ch32fun.h:610–612, manual table PFIC_CFGR). */
const KEY3 = 0xbeef;

export interface PficState {
  enabled: number[];
  pending: number[];
  active: number[];
  prior: number[];
  ithresdr: number;
  cfgr: number;
  vtfidr: number;
  vtfaddr: number[];
  sctlr: number;
  activeIrq: number;
}

export class Pfic implements Peripheral {
  readonly name = 'PFIC';
  readonly base = 0xe000e000;
  readonly size = 0x1000;

  private enabled = new Uint32Array(WORDS);
  private pending = new Uint32Array(WORDS);
  private active = new Uint32Array(WORDS);
  private prior = new Uint8Array(IRQS);
  private ithresdr = 0;
  private cfgr = 0;
  private vtfidr = 0;
  private vtfaddr = new Uint32Array(2);
  private sctlr = 0;
  /** Interrupt number being served (single level in M2; nesting is M6), or −1. */
  private activeIrq = -1;

  constructor(private readonly ctx: ChipContext) {
    this.reset();
  }

  reset(): void {
    this.enabled.fill(0);
    this.enabled[0] = 0xc; // NMI and EXC are enabled by default (manual note under table 3-2)
    this.pending.fill(0);
    this.active.fill(0);
    this.prior.fill(0);
    this.ithresdr = 0;
    this.cfgr = 0;
    this.vtfidr = 0;
    this.vtfaddr.fill(0);
    this.sctlr = 0;
    this.activeIrq = -1;
    this.recompute();
  }

  // ------------------------------------------------- interface for peripherals

  setPending(n: number): void {
    this.pending[n >> 5] = (this.pending[n >> 5]! | (1 << (n & 31))) >>> 0;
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

  /** The CPU took interrupt `n`: it becomes active and its pending bit is cleared. */
  onInterruptTaken(n: number): void {
    this.pending[n >> 5] = (this.pending[n >> 5]! & ~(1 << (n & 31))) >>> 0;
    this.active[n >> 5] = (this.active[n >> 5]! | (1 << (n & 31))) >>> 0;
    this.activeIrq = n;
    this.recompute();
  }

  /** `mret` ended the service routine. */
  onMret(): void {
    if (this.activeIrq >= 0) {
      const n = this.activeIrq;
      this.active[n >> 5] = (this.active[n >> 5]! & ~(1 << (n & 31))) >>> 0;
      this.activeIrq = -1;
    }
    this.recompute();
  }

  /** Recompute the flags the CPU tests between instructions (ZADANI.md §5.9 "Kontrola přerušení"). */
  recompute(): void {
    const cpu = this.ctx.cpu;
    const sevonpend = (this.sctlr & 0x10) !== 0;
    let best = -1;
    let bestPrio = 0x100;
    let wake = false;
    for (let w = 0; w < WORDS; w++) {
      const pend = this.pending[w]!;
      if (pend === 0) continue;
      const mask = sevonpend ? pend : (pend & this.enabled[w]!) >>> 0;
      if (mask !== 0) wake = true;
      const en = (pend & this.enabled[w]!) >>> 0;
      if (en === 0) continue;
      for (let b = 0; b < 32; b++) {
        if (((en >>> b) & 1) === 0) continue;
        const n = (w << 5) | b;
        const prio = this.prior[n]! & 0xc0;
        if (this.ithresdr !== 0 && prio >= this.ithresdr) continue; // priority value ≥ threshold: not executed
        if (this.activeIrq >= 0 && n >= 4 && prio >= (this.prior[this.activeIrq]! & 0xc0)) continue; // no nesting in M2
        if (prio < bestPrio || (prio === bestPrio && n < best)) {
          best = n;
          bestPrio = prio;
        }
      }
    }
    cpu.irqPending = best >= 0;
    cpu.irqNumber = best >= 0 ? best : 0;
    cpu.wakePending = wake;
  }

  // ----------------------------------------------------------- bus interface

  private readWord(off: number): number {
    if (off < 0x20) return this.enabled[off >> 2]!; // ISR
    if (off < 0x40) return this.pending[(off - 0x20) >> 2]!; // IPR
    switch (off) {
      case 0x40: return this.ithresdr;
      case 0x48: return 0; // CFGR: write only (reads 0, KEYCODE is WO)
      case 0x4c: // GISR
        return ((this.pending.some((x) => x !== 0) ? 1 : 0) << 9) | ((this.activeIrq >= 0 ? 1 : 0) << 8) | (this.activeIrq >= 0 ? 1 : 0);
      case 0x50: return this.vtfidr;
      case 0x60: return this.vtfaddr[0]!;
      case 0x64: return this.vtfaddr[1]!;
      case 0xd10: return this.sctlr & ~(1 << 31);
    }
    if (off >= 0x100 && off < 0x120) return 0; // IENR: write only
    if (off >= 0x180 && off < 0x1a0) return 0; // IRER: write only
    if (off >= 0x200 && off < 0x220) return 0; // IPSR: write only
    if (off >= 0x280 && off < 0x2a0) return 0; // IPRR: write only
    if (off >= 0x300 && off < 0x320) return this.active[(off - 0x300) >> 2]!;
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
      this.enabled[w] = (this.enabled[w]! | value) >>> 0;
      this.recompute();
    } else if (off >= 0x180 && off < 0x1a0) {
      const w = (off - 0x180) >> 2;
      let clear = value;
      if (w === 0) clear &= ~0xc; // NMI and EXC cannot be disabled
      this.enabled[w] = (this.enabled[w]! & ~clear) >>> 0;
      this.recompute();
    } else if (off >= 0x200 && off < 0x220) {
      const w = (off - 0x200) >> 2;
      this.pending[w] = (this.pending[w]! | value) >>> 0;
      this.recompute();
    } else if (off >= 0x280 && off < 0x2a0) {
      const w = (off - 0x280) >> 2;
      this.pending[w] = (this.pending[w]! & ~value) >>> 0;
      this.recompute();
    } else if (off >= 0x400 && off < 0x500) {
      const i = off - 0x400;
      for (let k = 0; k < 4; k++) this.prior[i + k] = (value >>> (8 * k)) & 0xc0; // [7:6] only, [5:0] fixed to 0
      this.recompute();
    } else if (off === 0x40) {
      this.ithresdr = value & 0xc0;
      this.recompute();
    } else if (off === 0x48) {
      this.cfgr = 0;
      if (value >>> 16 === KEY3 && (value & 0x80) !== 0) this.ctx.requestReset('software');
    } else if (off === 0x50) {
      this.vtfidr = value & 0xffff;
    } else if (off === 0x60 || off === 0x64) {
      this.vtfaddr[(off - 0x60) >> 2] = value & ~0; // bit 0 = channel enable, [31:1] address
    } else if (off === 0xd10) {
      this.sctlr = value & 0x3e; // WFITOWFE(3) SLEEPDEEP(2) SLEEPONEXIT(1) SEVONPEND(4) SETEVENT(5)
      this.recompute();
      if (value & 0x80000000) this.ctx.requestReset('software'); // SYSRESET, no key (manual)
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
      this.prior[off - 0x400] = v & 0xc0; // IPRIOR is a byte array (ch32v003hw.h:3696)
      this.recompute();
      return;
    }
    if (off >= 0x50 && off < 0x52) {
      // VTFIDR bytes (ch32v003hw.h:3682)
      const sh = (off & 1) << 3;
      this.vtfidr = (this.vtfidr & ~(0xff << sh)) | ((v & 0xff) << sh);
      return;
    }
    const sh = (off & 3) << 3;
    const w = off & ~3;
    if ((off >= 0x100 && off < 0x1a0) || (off >= 0x200 && off < 0x2a0)) this.write32(w, ((v & 0xff) << sh) >>> 0);
    else this.write32(w, ((this.peek32(w) & ~(0xff << sh)) | ((v & 0xff) << sh)) >>> 0);
  }

  saveState(): PficState {
    return {
      enabled: Array.from(this.enabled),
      pending: Array.from(this.pending),
      active: Array.from(this.active),
      prior: Array.from(this.prior),
      ithresdr: this.ithresdr,
      cfgr: this.cfgr,
      vtfidr: this.vtfidr,
      vtfaddr: Array.from(this.vtfaddr),
      sctlr: this.sctlr,
      activeIrq: this.activeIrq,
    };
  }

  loadState(state: unknown): void {
    const s = state as PficState;
    this.enabled.set(s.enabled);
    this.pending.set(s.pending);
    this.active.set(s.active);
    this.prior.set(s.prior);
    this.ithresdr = s.ithresdr;
    this.cfgr = s.cfgr;
    this.vtfidr = s.vtfidr;
    this.vtfaddr.set(s.vtfaddr);
    this.sctlr = s.sctlr;
    this.activeIrq = s.activeIrq;
    this.recompute();
  }
}
