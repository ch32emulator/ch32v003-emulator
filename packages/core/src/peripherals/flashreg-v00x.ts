// FLASH controller of the CH32V00x (variant `v00x`): the model from before the CH32V003 was measured (`flashreg.ts`); this chip has not been measured.
// FLASH controller (TRM chapter 16; ZADANI.md §8.1, §8.6, M14, A-025): ACTLR.LATENCY goes to the timing model; programming and erasing of the main flash:
//  - unlocking: KEYR KEY1, KEY2 clears CTLR.LOCK (bit 7); MODEKEYR KEY1, KEY2 clears CTLR.FLOCK (bit 15, the fast mode); a wrong sequence locks again;
//  - standard programming (PG, bit 0): a halfword store to the flash programs it (new = old AND data: a program clears bits), BSY for `PROGRAM_HALFWORD_NS`;
//  - standard erase (PER, bit 1: 1 KB page at ADDR; MER, bit 2: the whole main flash) and the fast erase (FTER, bit 17: 64 B page), started by STRT (bit 6), BSY while it runs;
//  - fast page programming (FTPG, bit 16): BUFRST (bit 19) clears the 64 B buffer, each word stored to the flash goes into the buffer, BUFLOAD (bit 18) latches it, STRT programs the page
//    (the words that were not loaded stay as they were); EOP (STATR bit 5, cleared by writing 1) is set at the end of every operation.
// Times (estimates, A-025): fast page erase 3 ms (the comment of examples/flashtest), 1 KB erase 3 ms, mass erase 10 ms, page program 1 ms, halfword program 100 µs. The CPU is not stalled
// while the flash is busy.
// Option bytes (M14, TRM 16.5, A-045): OBKEYR KEY1, KEY2 sets CTLR.OBWRE; with LOCK = 0 and OBWRE = 1 OBER + STRT erases the 64 B block, OBPG lets a halfword store to 0x1FFFF800… program
// a setting (low byte; the controller writes the inverse code itself); the settings take effect at the next system reset (`reset` loads FLASH_OBR and FLASH_WPR). Write protection:
// sectors of 1 KB (WRPR bit = 0: protected; a read protected flash protects its first 2 KB as well): programming or erasing there sets STATR.WRPRTERR and changes nothing; the mass erase
// is always possible. Writing the unprotect code 0xA5 into RDPR of a read protected chip erases the whole main flash first (TRM 16.5.2). The read protection itself (blocking the debugger)
// is not emulated. Boot mode: BOOT_MODEKEYR KEY1, KEY2 clears STATR.LOCK, then STATR.MODE = 1 selects the boot loader at the next SOFTWARE reset; the boot loader is not
// emulated (`bootSelected`: `Machine` holds the chip, A-045). OB USER.START_MODE = 1: the boot loader runs after a power-on and goes on to the user program (`powerOnViaBootLoader`).
import type { Peripheral } from '../bus/peripheral';
import { EventKind } from './context';
import type { ChipContext } from './context';
import type { LoadedOptions, OptionBytes } from './optionbytes';
import type { StateArchive } from '../snapshot/state';
import { flashOffset } from '../bus/memmap';
import type { FlashMemory, PeriphDesc } from '../chips/chip';

const KEY1 = 0x45670123;
const KEY2 = 0xcdef89ab;
const PG = 1 << 0;
const PER = 1 << 1;
const MER = 1 << 2;
const OBPG = 1 << 4;
const OBER = 1 << 5;
const OBWRE = 1 << 9;
const STRT = 1 << 6;
const LOCK = 1 << 7;
const FLOCK = 1 << 15;
const FTPG = 1 << 16;
const FTER = 1 << 17;
const BUFLOAD = 1 << 18;
const BUFRST = 1 << 19;
/** CH32V00x: fast block erase of 32 KB at 0x08000000 (BER32, FLASH_CTLR bit 23; ch32x00xhw.h:1506, RM CH32V00x 18.4). */
const BER32 = 1 << 23;
const BER32_BYTES = 32768;
const BSY = 1;
const WRPRTERR = 1 << 4;
const EOP = 1 << 5;
/** STATR bit 14 MODE and bit 15 LOCK of the boot zone (TRM 16.3.4; ch32v003hw.h:1361). */
const BOOT_MODE = 1 << 14;
const BOOT_LOCK = 1 << 15;
const ERASE_PAGE_NS = 3_000_000;
const MASS_ERASE_NS = 10_000_000;
const PROGRAM_PAGE_NS = 1_000_000;
const PROGRAM_HALFWORD_NS = 100_000;

export class FlashRegsV00x implements Peripheral {
  readonly name: string;
  readonly base: number;
  readonly size: number;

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
  private obStage = 0;
  private bootStage = 0;
  /** STATR.MODE: the boot loader is chosen for the next software reset; cleared by a power-on only. */
  private bootLatch = false;
  /** What the controller loaded from the option bytes at the last system reset. */
  private loaded: LoadedOptions;
  /** The words of the fast programming buffer (one page) (0xFFFFFFFF: not loaded) and the page they belong to (the ADDR of the last store). */
  private readonly buf: number[];
  private pendingOp = 0;
  /** Size, page and sector of the main flash (chip description). */
  private readonly flash: FlashMemory;
  /** Highest valid FLASH_ACTLR.LATENCY: 1 on the CH32V003 (TRM 16.3.1), 2 on the CH32V00x (RM CH32V00x 18.3.1: 00 / 01 / 10, 11 reserved; ch32fun uses 2 above 25 MHz). */
  private readonly maxLatency: number;
  /** Size of the unit of FLASH_WPR: one bit = 1 KB on the CH32V003 (TRM 16.3.8), 2 KB = 8 pages of 256 B on the CH32V00x (RM CH32V00x 18.3.8). */
  private readonly protUnit: number;

  constructor(
    private readonly ctx: ChipContext,
    def: PeriphDesc,
    private readonly options: OptionBytes,
  ) {
    this.name = def.name;
    this.base = def.base;
    this.size = def.size;
    this.flash = ctx.chip.memory.flash;
    this.maxLatency = def.variant === 'v00x' ? 2 : 1;
    this.protUnit = def.variant === 'v00x' ? 2048 : this.flash.sectorSize;
    this.buf = new Array<number>(this.flash.pageSize / 4).fill(0xffffffff);
    ctx.sched.setHandler(EventKind.FLASH_DONE, () => this.onDone());
    ctx.bus.flashWrite = (addr, width, value) => this.busWrite(addr, width, value);
    options.program = (off, value, width) => this.optionWrite(off, value, width);
    this.loaded = options.load();
  }

  /** The settings of the option bytes as loaded at the last reset (`IWDG_SW`, `STANDBY_RST`, `START_MODE`, protection). */
  get loadedOptions(): LoadedOptions {
    return this.loaded;
  }

  /** IWDG_SW = 0: the independent watchdog starts by itself at every reset (TRM 16.5). */
  get iwdgHardware(): boolean {
    return (this.loaded.user & 1) === 0;
  }

  /** Does entering standby reset the chip instead (low-power management reset)? USER bit 2 = 0, the SDK's `OB_STDBY_RST` (A-045). */
  get standbyReset(): boolean {
    return (this.loaded.user & 4) === 0;
  }

  /** Does the chip stay in the boot loader after a reset of kind `source` (STATR.MODE before a software reset)? */
  bootSelected(source: string): boolean {
    return this.bootLatch && source === 'software';
  }

  /** OB START_MODE ("power-on startup mode", RM V1.9 16.5): after a power-on the boot loader runs and then starts the user program (A-045). */
  get powerOnViaBootLoader(): boolean {
    return (this.loaded.user & 0x20) !== 0;
  }

  /** Is the unit (1 KB, CH32V00x: 2 KB) of flash offset `off` write protected (WRPR, or the first 2 KB of a read protected chip)? */
  private writeProtected(off: number): boolean {
    if (this.loaded.protectedRead && off < 2 * this.flash.sectorSize) return true;
    const sector = Math.floor(off / this.protUnit);
    return sector < 32 && ((this.loaded.wrpr >>> sector) & 1) === 0;
  }

  /** A store of the CPU to the option bytes (OBPG programming; the halfword is the unit, TRM 16.5.2). */
  private optionWrite(off: number, value: number, width: number): void {
    if ((this.ctlr & LOCK) !== 0 || (this.ctlr & OBWRE) === 0 || (this.ctlr & OBPG) === 0) {
      this.ctx.warn('W-FLASH', 'FLASH: store to the option bytes ignored (unlock FLASH_KEYR and FLASH_OBKEYR and set CTLR.OBPG first)');
      return;
    }
    if (width !== 2) {
      this.ctx.warn('W-FLASH', 'FLASH: the option bytes are programmed by halfwords: the store is ignored');
      return;
    }
    // the RDPR byte at offset 0: the unprotect code on a read protected chip erases the whole main flash first (TRM 16.5.2)
    if ((off & ~1) === 0 && (value & 0xff) === 0xa5 && this.loaded.protectedRead) {
      this.ctx.warn('W-FLASH', 'FLASH: the read protection is removed: the main flash is erased (TRM 16.5.2)');
      this.erase(0, this.flash.size);
    }
    this.options.programHalfword(off, value);
    this.startOp(PROGRAM_HALFWORD_NS);
  }

  /** A store of the CPU to the flash: a programming mode takes it. */
  private busWrite(addr: number, width: number, value: number): boolean {
    const off = flashOffset(this.ctx.bus.mem, addr);
    if ((this.ctlr & LOCK) !== 0) return false;
    if ((this.ctlr & FTPG) !== 0 && (this.ctlr & FLOCK) === 0 && width === 4) {
      this.addr = addr >>> 0;
      this.buf[(off % this.flash.pageSize) >> 2] = value >>> 0;
      return true;
    }
    if ((this.ctlr & PG) !== 0 && width === 2) {
      if (this.writeProtected(off)) {
        this.statr |= WRPRTERR;
        return true;
      }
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
    if (off < 0 || off + data.length > this.flash.size) return;
    const out = new Uint8Array(data.length);
    for (let i = 0; i < data.length; i++) out[i] = this.ctx.bus.flash8[off + i]! & data[i]!;
    this.ctx.bus.writeFlashDirect(off, out);
  }

  private erase(off: number, len: number): void {
    const start = Math.max(0, off);
    this.ctx.bus.writeFlashDirect(start, new Uint8Array(Math.min(len, this.flash.size - start)).fill(0xff));
  }

  /** STRT: start the selected operation (TRM 16.2). */
  private strt(): void {
    const c = this.ctlr;
    const off = flashOffset(this.ctx.bus.mem, this.addr);
    const { pageSize, sectorSize } = this.flash;
    if ((c & FLOCK) !== 0 && (c & (FTPG | FTER)) !== 0) return; // the fast mode needs MODEKEYR
    if (off < 0 && (c & (FTER | PER | FTPG)) !== 0) {
      this.ctx.warn('W-FLASH', `FLASH: ADDR 0x${this.addr.toString(16)} is not in the main flash: the operation is ignored`);
      return;
    }
    if ((c & (FTER | PER)) !== 0 && this.writeProtected(off)) {
      this.statr |= WRPRTERR;
      return;
    }
    if ((c & FTER) !== 0) { this.erase(off - (off % pageSize), pageSize); this.startOp(ERASE_PAGE_NS); }
    else if ((c & PER) !== 0) { this.erase(off - (off % sectorSize), sectorSize); this.startOp(ERASE_PAGE_NS); }
    else if ((c & MER) !== 0) { this.erase(0, this.flash.size); this.startOp(MASS_ERASE_NS); }
    else if ((c & BER32) !== 0 && this.maxLatency === 2) { this.erase(0, Math.min(BER32_BYTES, this.flash.size)); this.startOp(MASS_ERASE_NS); }
    else if ((c & OBER) !== 0) {
      if ((c & OBWRE) === 0) {
        this.ctx.warn('W-FLASH', 'FLASH: option byte erase without FLASH_OBKEYR unlock ignored');
        return;
      }
      this.options.erase();
      this.startOp(ERASE_PAGE_NS);
    } else if ((c & FTPG) !== 0) {
      const page = off - (off % pageSize);
      if (this.writeProtected(page)) {
        this.statr |= WRPRTERR;
        return;
      }
      for (let w = 0; w < this.buf.length; w++) {
        const v = this.buf[w]!;
        if (v !== 0xffffffff) this.programBytes(page + 4 * w, [v & 0xff, (v >>> 8) & 0xff, (v >>> 16) & 0xff, (v >>> 24) & 0xff]);
      }
      this.buf.fill(0xffffffff);
      this.startOp(PROGRAM_PAGE_NS);
    }
  }

  /** ACTLR.LATENCY: 0 = 0 wait states (0–24 MHz), 1 = 1 wait state (24–48 MHz), others invalid. */
  get latency(): number {
    return this.actlr & 3;
  }

  /** Power-on: the boot loader latch is cleared as well. */
  powerOn(): void {
    this.bootLatch = false;
    this.reset();
  }

  reset(): void {
    this.actlr = 0;
    this.keyr = this.obkeyr = this.addr = this.modekeyr = this.bootModekeyr = 0;
    this.statr = this.bootLatch ? BOOT_LOCK | BOOT_MODE : BOOT_LOCK;
    this.ctlr = LOCK | FLOCK;
    this.keyStage = this.modeStage = this.obStage = this.bootStage = this.pendingOp = 0;
    this.loaded = this.options.load(); // FLASH_OBR and FLASH_WPR are loaded from the option bytes at every system reset (TRM 16.3.7, 16.3.8)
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
      case 0x1c: return this.obr();
      case 0x20: return this.loaded.wrpr;
      default: return 0; // KEYR, OBKEYR, MODEKEYR, BOOT_MODEKEYR are write only
    }
  }
  /** FLASH_OBR (TRM 16.3.7): OBERR, RDPRT, USER[5:0] at bits 7:2 (bit 7 = START_MODE), bits 9:8 = 11, DATA0 at 17:10, DATA1 at 25:18. */
  /** Is PD7 the reset pin (USER bits 4:3, RST_MODE other than 11; TRM 16.5)? */
  get resetPinOn(): boolean {
    return ((this.loaded.user >>> 3) & 3) !== 3;
  }

  private obr(): number {
    const l = this.loaded;
    return ((l.error ? 1 : 0) | (l.protectedRead ? 2 : 0) | ((l.user & 0x3f) << 2) | (3 << 8) | (l.data0 << 10) | (l.data1 << 18)) >>> 0;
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
        if (lat > this.maxLatency) this.ctx.warn('W-FLASH-LATENCY', `FLASH_ACTLR.LATENCY = ${lat} is invalid (TRM 16.3.1)`);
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
      case 0x08:
        this.obkeyr = value;
        if (this.obStage === 0 && value === KEY1) this.obStage = 1;
        else if (this.obStage === 1 && value === KEY2) { this.obStage = 0; this.ctlr |= OBWRE; }
        else this.obStage = 0;
        break;
      case 0x0c:
        this.statr &= ~(value & (EOP | WRPRTERR)); // EOP and WRPRTERR are cleared by writing 1
        if ((value & BOOT_LOCK) !== 0) this.statr |= BOOT_LOCK; // locks the boot zone again
        if ((this.statr & BOOT_LOCK) === 0) {
          // unlocked: MODE chooses the boot loader (1) or the user flash (0) for the next software reset
          this.bootLatch = (value & BOOT_MODE) !== 0;
          this.statr = (this.statr & ~BOOT_MODE) | (this.bootLatch ? BOOT_MODE : 0);
        }
        break;
      case 0x10: {
        if ((this.ctlr & LOCK) !== 0) { if ((value & LOCK) !== 0) this.ctlr |= LOCK; break; } // locked: the register does not accept anything but LOCK
        let c = value & ~(STRT | BUFLOAD | BUFRST | OBWRE);
        if ((value & LOCK) !== 0) c |= LOCK; // LOCK set by software locks again
        if ((this.ctlr & FLOCK) !== 0) c = (c & ~FLOCK) | FLOCK; // FLOCK is cleared by MODEKEYR only
        if ((this.ctlr & OBWRE) !== 0 && (value & OBWRE) !== 0) c |= OBWRE; // OBWRE is set by OBKEYR only, cleared by writing 0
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
      case 0x28:
        this.bootModekeyr = value;
        if (this.bootStage === 0 && value === KEY1) this.bootStage = 1;
        else if (this.bootStage === 1 && value === KEY2) { this.bootStage = 0; this.statr &= ~BOOT_LOCK; }
        else this.bootStage = 0;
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
    this.actlr = a.num('actlr', this.actlr);
    this.keyr = a.num('keyr', this.keyr);
    this.obkeyr = a.num('obkeyr', this.obkeyr);
    this.statr = a.num('statr', this.statr);
    this.ctlr = a.num('ctlr', this.ctlr);
    this.addr = a.num('addr', this.addr);
    this.modekeyr = a.num('modekeyr', this.modekeyr);
    this.bootModekeyr = a.num('bootModekeyr', this.bootModekeyr);
    this.keyStage = a.u8('keyStage', this.keyStage);
    this.modeStage = a.u8('modeStage', this.modeStage);
    this.obStage = a.u8('obStage', this.obStage);
    this.bootStage = a.u8('bootStage', this.bootStage);
    this.bootLatch = a.bool('bootLatch', this.bootLatch);
    const o = this.loaded;
    this.loaded = {
      user: a.num('loadedUser', o.user),
      protectedRead: a.bool('loadedProtectedRead', o.protectedRead),
      data0: a.num('loadedData0', o.data0),
      data1: a.num('loadedData1', o.data1),
      wrpr: a.num('loadedWrpr', o.wrpr),
      error: a.bool('loadedError', o.error),
    };
    a.f64s('buf', this.buf);
    this.pendingOp = a.num('pendingOp', this.pendingOp);
    if (a.loading) this.onLatency?.(this.actlr & 3);
  }
}
