// FLASH controller (TRM chapter 16; ZADANI.md §8.1, §8.6, M14, A-025): ACTLR.LATENCY goes to the timing model; programming and erasing of the main flash:
//  - unlocking: KEYR KEY1, KEY2 clears CTLR.LOCK (bit 7); MODEKEYR KEY1, KEY2 clears CTLR.FLOCK (bit 15, the fast mode); a wrong sequence locks again;
//  - standard programming (PG, bit 0): a halfword store to the flash programs it (new = old AND data: a program clears bits), BSY for `PROGRAM_HALFWORD_NS`;
//  - standard erase (PER, bit 1: 1 KB page at ADDR; MER, bit 2: the whole main flash) and the fast erase (FTER, bit 17: 64 B page), started by STRT (bit 6), BSY while it runs;
//  - fast page programming (FTPG, bit 16): BUFRST (bit 19) clears the 64 B buffer, each word stored to the flash goes into the buffer, BUFLOAD (bit 18) latches it, STRT programs the page
//    (the words that were not loaded stay as they were); EOP (STATR bit 5, cleared by writing 1) is set at the end of every operation.
// Times (estimates, A-025): fast page erase 3 ms (the comment of examples/flashtest), 1 KB erase 3 ms, mass erase 10 ms, page program 1 ms, halfword program 100 µs. The CPU is not stalled
// while the flash is busy. Write protection (WPR), read protection and the option bytes (OBPG / OBER, `OBKEYR`) are not emulated yet (`W-FLASH`).
import type { Peripheral } from '../bus/peripheral';
import { EventKind } from './context';
import type { ChipContext } from './context';

const KEY1 = 0x45670123;
const KEY2 = 0xcdef89ab;
const PG = 1 << 0;
const PER = 1 << 1;
const MER = 1 << 2;
const OBPG = 1 << 4;
const OBER = 1 << 5;
const STRT = 1 << 6;
const LOCK = 1 << 7;
const FLOCK = 1 << 15;
const FTPG = 1 << 16;
const FTER = 1 << 17;
const BUFLOAD = 1 << 18;
const BUFRST = 1 << 19;
const BSY = 1;
const EOP = 1 << 5;
const FLASH_SIZE = 0x4000;
const ERASE_PAGE_NS = 3_000_000;
const MASS_ERASE_NS = 10_000_000;
const PROGRAM_PAGE_NS = 1_000_000;
const PROGRAM_HALFWORD_NS = 100_000;

export interface FlashRegState {
  actlr: number;
  keyr: number;
  obkeyr: number;
  statr: number;
  ctlr: number;
  addr: number;
  modekeyr: number;
  bootModekeyr: number;
  keyStage?: number;
  modeStage?: number;
  buf?: number[];
  pendingOp?: number;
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
  private ctlr = LOCK | FLOCK; // reset value 0x8080: locked and the fast mode locked (TRM table 16-1, examples/flashtest checks 0x8080)
  private addr = 0;
  private modekeyr = 0;
  private bootModekeyr = 0;
  private keyStage = 0;
  private modeStage = 0;
  /** The 16 words of the fast programming buffer (0xFFFFFFFF: not loaded) and the page they belong to (the ADDR of the last store). */
  private readonly buf = new Array<number>(16).fill(0xffffffff);
  private pendingOp = 0;

  constructor(private readonly ctx: ChipContext) {
    ctx.sched.setHandler(EventKind.FLASH_DONE, () => this.onDone());
    ctx.bus.flashWrite = (addr, width, value) => this.busWrite(addr, width, value);
  }

  /** A store of the CPU to the flash: a programming mode takes it. */
  private busWrite(addr: number, width: number, value: number): boolean {
    const off = addr < FLASH_SIZE ? addr : addr - 0x08000000;
    if ((this.ctlr & LOCK) !== 0) return false;
    if ((this.ctlr & FTPG) !== 0 && (this.ctlr & FLOCK) === 0 && width === 4) {
      this.addr = addr >>> 0;
      this.buf[(off & 63) >> 2] = value >>> 0;
      return true;
    }
    if ((this.ctlr & PG) !== 0 && width === 2) {
      this.programBytes(off, [value & 0xff, (value >>> 8) & 0xff]);
      this.startOp(PROGRAM_HALFWORD_NS);
      return true;
    }
    return false;
  }

  private startOp(ns: number): void {
    this.statr |= BSY;
    this.ctx.sched.cancel(EventKind.FLASH_DONE);
    this.ctx.sched.schedule(this.ctx.cycleAfterNs(ns), EventKind.FLASH_DONE);
  }

  private onDone(): void {
    this.statr = (this.statr & ~BSY) | EOP;
  }

  /** Flash cells can only be programmed from 1 to 0: new = old AND data. */
  private programBytes(off: number, data: readonly number[]): void {
    if (off < 0 || off + data.length > FLASH_SIZE) return;
    const out = new Uint8Array(data.length);
    for (let i = 0; i < data.length; i++) out[i] = this.ctx.bus.flash8[off + i]! & data[i]!;
    this.ctx.bus.writeFlashDirect(off, out);
  }

  private erase(off: number, len: number): void {
    const start = Math.max(0, off);
    this.ctx.bus.writeFlashDirect(start, new Uint8Array(Math.min(len, FLASH_SIZE - start)).fill(0xff));
  }

  /** STRT: start the selected operation (TRM 16.2). */
  private strt(): void {
    const c = this.ctlr;
    const off = (this.addr >= FLASH_SIZE ? this.addr - 0x08000000 : this.addr) >>> 0;
    if ((c & FLOCK) !== 0 && (c & (FTPG | FTER)) !== 0) return; // the fast mode needs MODEKEYR
    if ((c & FTER) !== 0) { this.erase(off & ~63, 64); this.startOp(ERASE_PAGE_NS); }
    else if ((c & PER) !== 0) { this.erase(off & ~1023, 1024); this.startOp(ERASE_PAGE_NS); }
    else if ((c & MER) !== 0) { this.erase(0, FLASH_SIZE); this.startOp(MASS_ERASE_NS); }
    else if ((c & FTPG) !== 0) {
      const page = off & ~63;
      for (let w = 0; w < 16; w++) {
        const v = this.buf[w]!;
        if (v !== 0xffffffff) this.programBytes(page + 4 * w, [v & 0xff, (v >>> 8) & 0xff, (v >>> 16) & 0xff, (v >>> 24) & 0xff]);
      }
      this.buf.fill(0xffffffff);
      this.startOp(PROGRAM_PAGE_NS);
    } else if ((c & (OBPG | OBER)) !== 0) this.ctx.warn('W-FLASH', 'FLASH: option byte programming / erase is not emulated yet');
  }

  /** ACTLR.LATENCY: 0 = 0 wait states (0–24 MHz), 1 = 1 wait state (24–48 MHz), others invalid. */
  get latency(): number {
    return this.actlr & 3;
  }

  reset(): void {
    this.actlr = 0;
    this.keyr = this.obkeyr = this.statr = this.addr = this.modekeyr = this.bootModekeyr = 0;
    this.ctlr = LOCK | FLOCK;
    this.keyStage = this.modeStage = this.pendingOp = 0;
    this.buf.fill(0xffffffff);
    this.ctx.sched.cancel(EventKind.FLASH_DONE);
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
      case 0x04:
        this.keyr = value;
        if (this.keyStage === 0 && value === KEY1) this.keyStage = 1;
        else if (this.keyStage === 1 && value === KEY2) { this.keyStage = 0; this.ctlr &= ~LOCK; }
        else this.keyStage = 0;
        break;
      case 0x08: this.obkeyr = value; break;
      case 0x0c: this.statr &= ~(value & EOP); break; // EOP is cleared by writing 1
      case 0x10: {
        if ((this.ctlr & LOCK) !== 0) { if ((value & LOCK) !== 0) this.ctlr |= LOCK; break; } // locked: the register does not accept anything but LOCK
        let c = value & ~(STRT | BUFLOAD | BUFRST);
        if ((value & LOCK) !== 0) c |= LOCK; // LOCK set by software locks again
        if ((this.ctlr & FLOCK) !== 0) c = (c & ~FLOCK) | FLOCK; // FLOCK is cleared by MODEKEYR only
        this.ctlr = c;
        if ((value & BUFRST) !== 0 && (c & FTPG) !== 0) this.buf.fill(0xffffffff);
        // BUFLOAD latches the word stored last: it is already in the buffer (see `busWrite`)
        if ((value & STRT) !== 0) this.strt();
        break;
      }
      case 0x14: this.addr = value; break;
      case 0x24:
        this.modekeyr = value;
        if (this.modeStage === 0 && value === KEY1) this.modeStage = 1;
        else if (this.modeStage === 1 && value === KEY2) { this.modeStage = 0; this.ctlr &= ~FLOCK; }
        else this.modeStage = 0;
        break;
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
    return { actlr: this.actlr, keyr: this.keyr, obkeyr: this.obkeyr, statr: this.statr, ctlr: this.ctlr, addr: this.addr, modekeyr: this.modekeyr, bootModekeyr: this.bootModekeyr, keyStage: this.keyStage, modeStage: this.modeStage, buf: [...this.buf], pendingOp: this.pendingOp };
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
    this.keyStage = s.keyStage ?? 0;
    this.modeStage = s.modeStage ?? 0;
    this.buf.splice(0, 16, ...(s.buf ?? new Array<number>(16).fill(0xffffffff)));
    this.pendingOp = s.pendingOp ?? 0;
    this.onLatency?.(this.actlr & 3);
  }
}
