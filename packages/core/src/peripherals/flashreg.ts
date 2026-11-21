// FLASH controller registers (TRM chapter 16.3; ZADANI.md §8.1): M2 stores the registers
// and hands ACTLR.LATENCY to the timing model. Programming, erasing and option bytes are M14.
import type { Peripheral } from '../bus/peripheral';
import type { ChipContext } from './context';

export interface FlashRegState {
  actlr: number;
  keyr: number;
  obkeyr: number;
  statr: number;
  ctlr: number;
  addr: number;
  modekeyr: number;
  bootModekeyr: number;
}

export class FlashRegs implements Peripheral {
  readonly name = 'FLASH';
  readonly base = 0x40022000;
  readonly size = 0x400;

  /** Called when ACTLR changes (timing model). */
  onLatency: ((latency: number) => void) | null = null;

  private actlr = 0;
  private keyr = 0;
  private obkeyr = 0;
  private statr = 0;
  private ctlr = 0x80; // reset value, TRM table 16-1
  private addr = 0;
  private modekeyr = 0;
  private bootModekeyr = 0;

  constructor(private readonly ctx: ChipContext) {}

  /** ACTLR.LATENCY: 0 = 0 wait states (0–24 MHz), 1 = 1 wait state (24–48 MHz), others invalid. */
  get latency(): number {
    return this.actlr & 3;
  }

  reset(): void {
    this.actlr = 0;
    this.keyr = this.obkeyr = this.statr = this.addr = this.modekeyr = this.bootModekeyr = 0;
    this.ctlr = 0x80;
    this.onLatency?.(0);
  }

  peek32(off: number): number {
    switch (off) {
      case 0x00: return this.actlr;
      case 0x0c: return this.statr;
      case 0x10: return this.ctlr;
      case 0x14: return this.addr;
      case 0x1c: return 0x03fffffe; // OBR reset value
      case 0x20: return 0xffffffff; // WPR reset value
      default: return 0; // KEYR, OBKEYR, MODEKEYR, BOOT_MODEKEYR are write only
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
        const lat = value & 3;
        if (lat > 1) this.ctx.warn('W-FLASH-LATENCY', `FLASH_ACTLR.LATENCY = ${lat} is invalid (TRM 16.3.1)`);
        this.actlr = lat;
        this.onLatency?.(lat);
        break;
      }
      case 0x04: this.keyr = value; break;
      case 0x08: this.obkeyr = value; break;
      case 0x0c: this.statr &= ~(value & 0x20); break; // EOP is cleared by writing 1 (programming itself: M14)
      case 0x10: this.ctlr = value; break;
      case 0x14: this.addr = value; break;
      case 0x24: this.modekeyr = value; break;
      case 0x28: this.bootModekeyr = value; break;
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

  saveState(): FlashRegState {
    return { actlr: this.actlr, keyr: this.keyr, obkeyr: this.obkeyr, statr: this.statr, ctlr: this.ctlr, addr: this.addr, modekeyr: this.modekeyr, bootModekeyr: this.bootModekeyr };
  }
  loadState(state: unknown): void {
    const s = state as FlashRegState;
    this.actlr = s.actlr;
    this.keyr = s.keyr;
    this.obkeyr = s.obkeyr;
    this.statr = s.statr;
    this.ctlr = s.ctlr;
    this.addr = s.addr;
    this.modekeyr = s.modekeyr;
    this.bootModekeyr = s.bootModekeyr;
    this.onLatency?.(this.actlr & 3);
  }
}
