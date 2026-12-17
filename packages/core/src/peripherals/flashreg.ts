// FLASH controller of the CH32V003 (TRM chapter 16; ZADANI.md §8.1, §8.6, A-025, A-045) as measured on two chips (M16, docs/FLASH.md; names in brackets are cases of firmware/probe_flash_a
// and probe_flash_b, docs/PRUZKUM-PERIFERII.md 6). The CH32V00x keeps the older model (`FlashRegsV00x`).
//  - Keys: a wrong KEYR key, or any other write to the controller between KEY1 and KEY2, keeps the controller locked until the next reset; no exception (`key.*`). MODEKEYR, OBKEYR and
//    BOOT_MODEKEYR may be tried again; the first two are heard only while CTLR.LOCK = 0 (`mode.*`, `ob.*`, `boot.*`).
//  - An operation starts only when its mode bit was in CTLR BEFORE the write of STRT / BUFRST / BUFLOAD (`strt.first`).
//  - While an operation runs nothing can read the flash array or the information block: the core stands at the next fetch or load from there, without taking interrupts, until shortly after
//    BSY = 0 (`core.*`, `read.*`, `irq.*`; P14 a). A half word store (PG, OBPG) stops the core at once, also when it runs from the SRAM (`busy.pg-*`).
//  - Two ways to stop the chip until a reset: a write that clears FTER while the page erase runs, from the SRAM or by one of the two instructions behind STRT that the prefetcher has already
//    (`busy.ctlr0*`, `clear.*`), and an access to the flash within about 0.9 µs behind BSY = 0 (`gap.*`).
//  - The contents change when the operation ends; a reset in the middle leaves what the cell has reached (`cut.*`).
// Option bytes: OBWRE, OBER, OBPG as in TRM 16.5, STRT is not needed for programming (`ob.*`). They are loaded at every system reset; OBERR stays until power-off (`ob.twice.reset`).
// Boot mode: STATR.MODE = 1 selects the boot loader for the next software reset; it is not emulated (`bootSelected`, A-045).
import type { Peripheral } from '../bus/peripheral';
import { EventKind } from './context';
import type { ChipContext } from './context';
import type { LoadedOptions, OptionBytes } from './optionbytes';
import type { Pfic } from './pfic';
import type { StateArchive } from '../snapshot/state';
import { flashOffset } from '../bus/memmap';
import type { FlashMemory, PeriphDesc } from '../chips/chip';
import type { FlashTime } from '../board/variations';

const KEY1 = 0x45670123;
const KEY2 = 0xcdef89ab;
const PG = 1 << 0;
const PER = 1 << 1;
const MER = 1 << 2;
const OBPG = 1 << 4;
const OBER = 1 << 5;
const STRT = 1 << 6;
const LOCK = 1 << 7;
const OBWRE = 1 << 9;
const ERRIE = 1 << 10;
const EOPIE = 1 << 12;
const FLOCK = 1 << 15;
const FTPG = 1 << 16;
const FTER = 1 << 17;
const BUFLOAD = 1 << 18;
const BUFRST = 1 << 19;
/** The bits CTLR holds by itself (`hold.ctlr`); OBPG and OBER only with OBWRE (`ob.locked`), LOCK, FLOCK and OBWRE have rules of their own. */
const HELD = PG | PER | MER | ERRIE | EOPIE | FTPG | FTER;
const FAST = FTPG | FTER;
const BSY = 1;
const WRPRTERR = 1 << 4;
const EOP = 1 << 5;
/** STATR bit 14 MODE and bit 15 LOCK of the boot zone (TRM 16.3.4; ch32v003hw.h:1361). */
const BOOT_MODE = 1 << 14;
const BOOT_LOCK = 1 << 15;

/** Operations of the controller. */
const Op = { NONE: 0, PAGE_ERASE: 1, SECTOR_ERASE: 2, MASS_ERASE: 3, PAGE_PROGRAM: 4, HALFWORD: 5, BUFFER_RESET: 6, BUFFER_LOAD: 7, OPTION_ERASE: 8, OPTION_HALFWORD: 9 } as const;

// Times: the controller counts the HSI whatever HCLK and HSITRIM are (`val.time.*`): cycles of the HSI, and a few of HCLK on top of them.
const PAGE_ERASE_HSI = 75_012; // 3.125 ms
const PAGE_PROGRAM_HSI = 67_080; // 2.795 ms
const HALFWORD_HSI = 67_182; // 2.799 ms
const MASS_ERASE_HSI = 81_134; // 3.381 ms (`val.mer.*`)
/** PER erases the 16 pages one after the other: 50 ms (`val.time.*.per`). */
const SECTOR_PAGE_HSI = 74_995;
const SECTOR_PAGE_HCLK = 19;
const BUFFER_RESET_HSI = 45;
const BUFFER_LOAD_HSI = 76;
const SYNC_HCLK = 10;
/** From BSY = 0 until the array can be read again (`gap.*`: behind an erase an access 40 `nop`s later stops the chip and 44 `nop`s later does not, behind BUFRST 32 and 40). */
const READY_HSI = 28;
const READY_BUFFER_HSI = 24;
/** STRT, BUFRST and BUFLOAD read 1 for this long (`val.strt`). */
const PULSE_HSI = 12;
/** FTER has to stand for this long behind STRT, otherwise the page stays as it was (somewhere between 4 cycles of HCLK, `clear.1`, and about 50, `busy.ctlr0-now`). */
const ERASE_LATCH_HSI = 12;
/** A reset cuts a page erase: before the first time the page is untouched, before the second one all its cells are programmed to 0 (an erase begins with that), later they are erased (`val.cut.erase.*`). */
const ERASE_TOUCHED_NS = 35_000;
const ERASE_DONE_NS = 400_000;

/** What `Bus.flashClosed` says about the array. */
const OPEN = 0, BUSY = 1, SETTLING = 2, DEAD = 3;

export class FlashRegs implements Peripheral {
  readonly name: string;
  readonly base: number;
  readonly size: number;

  /** Called when ACTLR changes (timing model). */
  onLatency: ((latency: number) => void) | null = null;
  /** The array can be read again: the DMA goes on. */
  onReady: (() => void) | null = null;

  private actlr = 0;
  private statr = 0;
  private ctlr = LOCK | FLOCK; // reset value 0x8080 (`reset.after`)
  private addr = 0;
  /** KEY1 was written last (KEYR), the sequence failed (until a reset); KEY1 was written last (the others). */
  private keyStage = 0;
  private keyDead = false;
  private modeStage = 0;
  private obStage = 0;
  private bootStage = 0;
  /** STATR.MODE: the boot loader is chosen for the next software reset; cleared by a power-on only. */
  private bootLatch = false;
  /** What the controller loaded from the option bytes at the last system reset. */
  private loaded: LoadedOptions;
  /** OBERR was seen at a reset: it stays until power-off, also behind a block that is right again. */
  private errorSeen = false;
  /** The page buffer: 16 words, BUFLOAD clears bits in it (the second word for the same place is ANDed, `fp.twice`), only BUFRST and a reset set them; programming keeps it (`fp.norst`). */
  private readonly buf: number[];
  /** The word the last store left for BUFLOAD and its place in the buffer (−1: none). */
  private latch = 0xffffffff;
  private latchAt = -1;
  /** The operation under way (`Op`), its place (offset in the flash or in the option bytes) and value, its times on the board. */
  private op: number = Op.NONE;
  private opOff = 0;
  private opValue = 0;
  private startNs = 0;
  private doneNs = 0;
  private readyNs = 0;
  private pulseNs = 0;
  /** FTER went away while the page erase ran: BSY stays 1, the flash does not answer any more. */
  private wedged = false;
  private irqHigh = 0;
  /** Size, page and sector of the main flash (chip description). */
  private readonly flash: FlashMemory;

  constructor(
    private readonly ctx: ChipContext,
    private readonly def: PeriphDesc,
    private readonly options: OptionBytes,
    private readonly pfic: Pfic,
    /** Frequency of the HSI with its trim, Hz. */
    private readonly hsiHz: () => number,
  ) {
    this.name = def.name;
    this.base = def.base;
    this.size = def.size;
    this.flash = ctx.chip.memory.flash;
    this.buf = new Array<number>(this.flash.pageSize / 4).fill(0xffffffff);
    ctx.sched.setHandler(EventKind.FLASH_DONE, () => this.onDone());
    ctx.sched.setHandler(EventKind.FLASH_READY, () => this.open());
    ctx.bus.flashWrite = (addr, width, value) => this.busWrite(addr, width, value);
    ctx.bus.flash8.fill(0xff); // a flash that nobody has programmed is erased (`mer.*`); the machine loads its image later
    options.erasedIsValid = true;
    options.program = (off, value, width) => this.optionWrite(off, value, width);
    this.loaded = options.load();
  }

  // ------------------------------------------------------------ option bytes

  /** The settings of the option bytes as loaded at the last reset (`IWDG_SW`, `STANDBY_RST`, `START_MODE`, protection). */
  get loadedOptions(): LoadedOptions {
    return this.loaded;
  }

  /** IWDG_SW = 0: the independent watchdog starts by itself at every reset (TRM 16.5; `iwdg.reset.*`). */
  get iwdgHardware(): boolean {
    return (this.loaded.user & 1) === 0;
  }

  /** USER bit 1 = 0 (the SDK's `OB_STOP_RST`, the factory setting): `wfi` with SLEEPDEEP but without PDDS resets the chip (PWRPROBE half.2 to half.4, docs/PWR.md). */
  get stopReset(): boolean {
    return (this.loaded.user & 2) === 0;
  }

  /** USER bit 2 = 0 (the SDK's `OB_STDBY_RST`): the entry into the standby resets the chip; with 1 the program goes on behind the wake-up (`standby.*`, Q-015; the TRM says the opposite). */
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

  /** Is PD7 the reset pin (USER bits 4:3, RST_MODE other than 11; TRM 16.5)? */
  get resetPinOn(): boolean {
    return ((this.loaded.user >>> 3) & 3) !== 3;
  }

  /** Is the 1 KB sector of flash offset `off` write protected (WRPR, or the first 2 KB of a read protected chip)? */
  private writeProtected(off: number): boolean {
    if (this.loaded.protectedRead && off < 2 * this.flash.sectorSize) return true;
    const sector = Math.floor(off / this.flash.sectorSize);
    return sector < 32 && ((this.loaded.wrpr >>> sector) & 1) === 0;
  }

  /** A store of the CPU to the option bytes: only half words, with OBPG (`ob.nomode`, `ob.byte*`, `ob.word`, `ob.mode-pg`). */
  private optionWrite(off: number, value: number, width: number): void {
    if ((this.ctlr & LOCK) !== 0 || (this.ctlr & OBPG) === 0) {
      this.ctx.warn('W-FLASH', 'FLASH: store to the option bytes ignored (unlock FLASH_KEYR and FLASH_OBKEYR and set CTLR.OBPG first)');
      return;
    }
    if (width !== 2) {
      this.ctx.warn('W-FLASH', 'FLASH: the option bytes are programmed by halfwords: the store is ignored');
      return;
    }
    if (this.busy()) return this.ignoredWhileBusy('store to the option bytes');
    this.startOp(Op.OPTION_HALFWORD, off, value & 0xffff);
  }

  // -------------------------------------------------------------- operations

  private busy(): boolean {
    return (this.statr & BSY) !== 0;
  }

  private ignoredWhileBusy(what: string): void {
    this.ctx.warn('W-FLASH', `FLASH: ${what} ignored while an operation runs (STATR.BSY = 1)`);
  }

  private hsiNs(cycles: number): number {
    return Math.round((cycles * 1e9) / this.hsiHz());
  }

  private opNs(op: number): number {
    const { vary } = this.ctx;
    const part = (kind: FlashTime, cycles: number): number => vary.flashNs(kind, this.hsiNs(cycles));
    const erase = (cycles: number): number => Math.round((this.hsiNs(cycles) * part('erase', PAGE_ERASE_HSI)) / this.hsiNs(PAGE_ERASE_HSI));
    const pages = this.flash.sectorSize / this.flash.pageSize;
    switch (op) {
      case Op.PAGE_ERASE: case Op.OPTION_ERASE: return part('erase', PAGE_ERASE_HSI);
      case Op.SECTOR_ERASE: return erase(pages * SECTOR_PAGE_HSI);
      case Op.MASS_ERASE: return erase(MASS_ERASE_HSI);
      case Op.PAGE_PROGRAM: return part('page', PAGE_PROGRAM_HSI);
      case Op.HALFWORD: case Op.OPTION_HALFWORD: return part('halfword', HALFWORD_HSI);
      case Op.BUFFER_RESET: return this.hsiNs(BUFFER_RESET_HSI);
      default: return this.hsiNs(BUFFER_LOAD_HSI);
    }
  }

  private startOp(op: number, off = 0, value = 0): void {
    const { ctx } = this;
    const fromCpu = ctx.busTimeNs === null;
    this.op = op;
    this.opOff = off;
    this.opValue = value;
    this.startNs = ctx.keyTimeNs();
    const hclk = SYNC_HCLK + (op === Op.SECTOR_ERASE ? (SECTOR_PAGE_HCLK * this.flash.sectorSize) / this.flash.pageSize : 0);
    this.doneNs = ctx.time.timeOf(ctx.time.firstCycleAtOrAfter(this.startNs + this.opNs(op)) + hclk);
    this.readyNs = this.doneNs + this.hsiNs(op === Op.BUFFER_RESET || op === Op.BUFFER_LOAD ? READY_BUFFER_HSI : READY_HSI);
    this.pulseNs = this.startNs + this.hsiNs(PULSE_HSI);
    this.statr |= BSY;
    ctx.bus.flashClosed = BUSY;
    this.plan();
    ctx.cpu.flashCloses(fromCpu, fromCpu && (op === Op.HALFWORD || op === Op.OPTION_HALFWORD));
  }

  /** The events of the operation under the present time base. */
  private plan(): void {
    const { sched, time, cpu } = this.ctx;
    sched.cancel(EventKind.FLASH_DONE);
    sched.cancel(EventKind.FLASH_READY);
    if (this.wedged) return;
    const at = (ns: number): number => Math.max(time.firstCycleAtOrAfter(ns), cpu.cycles);
    if (this.op !== Op.NONE) sched.schedule(at(this.doneNs), EventKind.FLASH_DONE);
    else if (this.ctx.bus.flashClosed === SETTLING) sched.schedule(at(this.readyNs), EventKind.FLASH_READY);
  }

  /** HCLK changed: the same instants under the new time base. */
  onClockChange(): void {
    this.plan();
  }

  private onDone(): void {
    this.apply(Infinity);
    this.op = Op.NONE;
    this.statr = (this.statr & ~BSY) | EOP;
    this.ctx.bus.flashClosed = SETTLING;
    this.plan();
    this.updateIrq();
  }

  /** The array answers again: the core and the DMA go on. */
  private open(): void {
    this.ctx.bus.flashClosed = OPEN;
    this.ctx.cpu.flashOpens();
    this.onReady?.();
  }

  /** The contents behind the operation when it ran for `ns` (Infinity: it ended; less: a reset cut it). */
  private apply(ns: number): void {
    const { pageSize, sectorSize, size } = this.flash;
    switch (this.op) {
      case Op.PAGE_ERASE: this.erase(this.opOff, pageSize, ns); break;
      case Op.SECTOR_ERASE: {
        const page = this.hsiNs(SECTOR_PAGE_HSI);
        for (let k = 0; k * pageSize < sectorSize && ns > k * page; k++) this.erase(this.opOff + k * pageSize, pageSize, ns - k * page);
        break;
      }
      case Op.MASS_ERASE: this.erase(0, size, ns); break;
      case Op.PAGE_PROGRAM:
        for (let w = 0; w < this.buf.length; w++) this.program(this.opOff + 4 * w, this.buf[w]!, 4);
        break;
      case Op.HALFWORD: this.program(this.opOff, this.opValue, 2); break;
      case Op.BUFFER_RESET:
        this.buf.fill(0xffffffff);
        this.latch = 0xffffffff;
        this.latchAt = -1;
        break;
      case Op.BUFFER_LOAD:
        if (this.latchAt >= 0) this.buf[this.latchAt] = (this.buf[this.latchAt]! & this.latch) >>> 0;
        break;
      case Op.OPTION_ERASE: this.options.erase(); break;
      case Op.OPTION_HALFWORD:
        // the unprotect code in RDPR of a read protected chip erases the whole main flash first (TRM 16.5.2, not measured)
        if ((this.opOff & ~1) === 0 && (this.opValue & 0xff) === 0xa5 && this.loaded.protectedRead) {
          this.ctx.warn('W-FLASH', 'FLASH: the read protection is removed: the main flash is erased (TRM 16.5.2)');
          this.erase(0, size, Infinity);
        }
        this.options.programHalfword(this.opOff, this.opValue);
        break;
      default: break;
    }
  }

  private erase(off: number, len: number, ns: number): void {
    if (ns < ERASE_TOUCHED_NS) return;
    this.ctx.bus.writeFlashDirect(off, new Uint8Array(len).fill(ns < ERASE_DONE_NS ? 0 : 0xff));
  }

  /** Flash cells can only be programmed from 1 to 0: new = old AND data (`pg.and`, `fp.over*`). */
  private program(off: number, value: number, width: number): void {
    const old = this.ctx.bus.flash8;
    const out = new Uint8Array(width);
    let changed = false;
    for (let i = 0; i < width; i++) {
      out[i] = old[off + i]! & (value >>> (8 * i));
      if (out[i] !== old[off + i]) changed = true;
    }
    if (changed) this.ctx.bus.writeFlashDirect(off, out);
  }

  /** The chip stands until a reset: nothing reads the flash any more. */
  private wedge(why: string): void {
    this.wedged = true;
    this.statr |= BSY;
    this.ctx.bus.flashClosed = DEAD;
    this.plan();
    this.ctx.cpu.flashCloses(false, false);
    this.ctx.warn('W-FLASH-HANG', `FLASH: ${why}: the flash does not answer any more and the core stops at its next access to it; only a reset helps (docs/FLASH.md)`);
  }

  /** Offset in the main flash of an address that the controller takes: the mirror at 0 does not count (`pg.mirror`, `fter.mirror`, `addr.beyond`). */
  private target(addr: number): number {
    const a = (addr - this.flash.base) >>> 0;
    return a < this.flash.size ? a : -1;
  }

  /** A store of the CPU or the DMA to the main flash: a programming mode takes it. */
  private busWrite(addr: number, width: number, value: number): boolean {
    if ((this.ctlr & LOCK) !== 0) return false;
    if (this.busy()) {
      this.ignoredWhileBusy('store to the flash');
      return true;
    }
    const off = flashOffset(this.ctx.bus.mem, addr);
    if ((this.ctlr & FTPG) !== 0) {
      if ((this.ctlr & PG) !== 0) { // `pg.fast-*`
        if (width === 2) {
          this.wedge('a half word was stored with PG and FTPG set together');
          this.ctx.cpu.flashCloses(false, true);
        } else this.ctx.warn('W-FLASH', 'FLASH: store with PG and FTPG set together ignored');
        return true;
      }
      // the word waits for BUFLOAD; of a narrow store only its half word counts, a byte fills both bytes of it (`ftpg.half`, `ftpg.byte`)
      this.addr = addr >>> 0;
      this.latchAt = (off % this.flash.pageSize) >> 2;
      const sh = (addr & 2) << 3;
      this.latch = width === 4 ? value >>> 0 : (~(0xffff << sh) | ((width === 2 ? value & 0xffff : (value & 0xff) * 0x101) << sh)) >>> 0;
      return true;
    }
    if ((this.ctlr & PG) !== 0) {
      if (width !== 2) { // no bus error, as TRM 16.4.3 says (`pg.byte`, `pg.word`)
        this.ctx.warn('W-FLASH', 'FLASH: standard programming takes half words only: the store is ignored');
        return true;
      }
      this.addr = addr >>> 0;
      const to = this.target(addr);
      if (to < 0) {
        this.ctx.warn('W-FLASH', `FLASH: the flash is programmed at 0x${this.flash.base.toString(16)}, a store to its mirror at 0 is ignored`);
        return true;
      }
      if (this.writeProtected(to)) this.protectionError();
      else this.startOp(Op.HALFWORD, to, value & 0xffff);
      return true;
    }
    return false;
  }

  private protectionError(): void {
    this.statr |= WRPRTERR; // neither BSY nor EOP (`wp.*`)
    this.updateIrq();
  }

  /** STRT: start the operation whose mode bit is set (TRM 16.2; `fter.*`, `per.*`, `both.*`). */
  private strt(c: number): void {
    const { pageSize, sectorSize } = this.flash;
    const at = (c & (FTER | PER | FTPG)) !== 0 ? this.target(this.addr) : 0;
    if (at < 0) {
      this.ctx.warn('W-FLASH', `FLASH: ADDR 0x${this.addr.toString(16)} is not in the main flash (0x${this.flash.base.toString(16)} …): the operation is ignored`);
      return;
    }
    const modes = [FTER, PER, MER, OBER, FTPG].filter((m) => (c & m) !== 0).length;
    if (modes > 1) this.ctx.warn('W-FLASH', 'FLASH: more than one mode is set in CTLR: the chip then does things that are not documented (docs/FLASH.md)');
    if ((c & (FTER | PER | FTPG)) !== 0 && this.writeProtected(at)) return this.protectionError();
    if ((c & FTER) !== 0) this.startOp(Op.PAGE_ERASE, (c & PER) !== 0 ? at - (at % sectorSize) : at - (at % pageSize)); // with PER the first page of the sector
    else if ((c & PER) !== 0) this.startOp(Op.SECTOR_ERASE, at - (at % sectorSize));
    else if ((c & MER) !== 0) this.startOp(Op.MASS_ERASE); // also the protected sectors (`wp.mer`)
    else if ((c & OBER) !== 0) this.startOp(Op.OPTION_ERASE);
    else if ((c & FTPG) !== 0) this.startOp(Op.PAGE_PROGRAM, at - (at % pageSize));
  }

  // --------------------------------------------------------------- interrupt

  /** Interrupt 18 is a level: EOP with EOPIE, WRPRTERR with ERRIE (`int.*`, `wp.int*`). */
  private updateIrq(): void {
    const now = ((this.statr & EOP) !== 0 && (this.ctlr & EOPIE) !== 0) || ((this.statr & WRPRTERR) !== 0 && (this.ctlr & ERRIE) !== 0) ? 1 : 0;
    const rise = now & ~this.irqHigh;
    this.irqHigh = now;
    if (rise !== 0) this.pfic.setPending(this.def.irq['GLOBAL']!);
  }

  onInterruptReturn(irq: number): void {
    if (irq !== this.def.irq['GLOBAL']) return;
    this.irqHigh = 0;
    this.updateIrq();
  }

  // ------------------------------------------------------------------- reset

  /** ACTLR.LATENCY: 0 = 0 wait states (0–24 MHz), 1 = 1 wait state (24–48 MHz), others invalid. */
  get latency(): number {
    return this.actlr & 3;
  }

  /** Power-on: the boot loader latch, ADDR and the sticky OBERR are cleared as well. */
  powerOn(): void {
    this.bootLatch = false;
    this.errorSeen = false;
    this.op = Op.NONE;
    this.reset();
    this.addr = 0;
  }

  reset(): void {
    // an operation under way is cut off (C7); ADDR keeps its value (`reset.after`)
    if (this.op !== Op.NONE) this.apply(this.ctx.keyTimeNs() - this.startNs);
    this.op = Op.NONE;
    this.wedged = false;
    this.actlr = 0;
    this.statr = this.bootLatch ? BOOT_LOCK | BOOT_MODE : BOOT_LOCK;
    this.ctlr = LOCK | FLOCK;
    this.keyStage = this.modeStage = this.obStage = this.bootStage = 0;
    this.keyDead = false;
    this.loaded = this.options.load(); // FLASH_OBR and FLASH_WPR are loaded from the option bytes at every system reset (TRM 16.3.7, 16.3.8; `ob.data.reset`)
    if (this.loaded.error) this.errorSeen = true;
    this.buf.fill(0xffffffff);
    this.latch = 0xffffffff;
    this.latchAt = -1;
    this.irqHigh = 0;
    this.ctx.bus.flashClosed = OPEN;
    this.ctx.sched.cancel(EventKind.FLASH_DONE);
    this.ctx.sched.cancel(EventKind.FLASH_READY);
    this.onLatency?.(0);
  }

  // ---------------------------------------------------------------- registers

  peek32(off: number): number {
    switch (off) {
      case 0x00: return this.actlr;
      case 0x0c: return this.statr;
      case 0x10: return this.ctlr | this.pulse();
      case 0x14: return this.addr;
      case 0x1c: return this.obr();
      case 0x20: return this.loaded.wrpr;
      default: return 0; // KEYR, OBKEYR, MODEKEYR, BOOT_MODEKEYR are write only; the chip has four more words from 0x2c on that nobody describes (`hold.other`)
    }
  }

  /** STRT, BUFRST, BUFLOAD: 1 for a moment behind the start (`eop.*`). */
  private pulse(): number {
    if (this.op === Op.NONE || this.ctx.keyTimeNs() >= this.pulseNs) return 0;
    switch (this.op) {
      case Op.HALFWORD: case Op.OPTION_HALFWORD: return 0;
      case Op.BUFFER_RESET: return BUFRST;
      case Op.BUFFER_LOAD: return BUFLOAD;
      default: return STRT;
    }
  }

  /** FLASH_OBR (TRM 16.3.7): OBERR, RDPRT, USER[5:0] at bits 7:2 (bit 7 = START_MODE), bits 9:8 = 11, DATA0 at 17:10, DATA1 at 25:18. */
  private obr(): number {
    const l = this.loaded;
    return ((this.errorSeen ? 1 : 0) | (l.protectedRead ? 2 : 0) | ((l.user & 0x3f) << 2) | (3 << 8) | (l.data0 << 10) | (l.data1 << 18)) >>> 0;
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
    // a write to any other register between the two keys breaks the sequence (`key.between-*`, `key.mixed`, `mode.between`)
    if (off !== 0x04 && this.keyStage === 1) this.keyFailed();
    if (off !== 0x08) this.obStage = 0;
    if (off !== 0x24) this.modeStage = 0;
    if (off !== 0x28) this.bootStage = 0;
    switch (off) {
      case 0x00: {
        const lat = value & 3;
        if (lat > 1) this.ctx.warn('W-FLASH-LATENCY', `FLASH_ACTLR.LATENCY = ${lat} is invalid (TRM 16.3.1)`);
        this.actlr = lat;
        this.onLatency?.(lat);
        break;
      }
      case 0x04:
        if ((this.ctlr & LOCK) === 0 || this.keyDead) break; // `key.open`, `key.again`
        if (this.keyStage === 0 && value === KEY1) this.keyStage = 1;
        else if (this.keyStage === 1 && value === KEY2) {
          this.keyStage = 0;
          this.ctlr &= ~LOCK;
        } else this.keyFailed();
        break;
      case 0x08:
        if ((this.ctlr & LOCK) !== 0) break;
        this.obStage = this.step(this.obStage, value, () => { this.ctlr |= OBWRE; });
        break;
      case 0x0c:
        this.statr &= ~(value & (EOP | WRPRTERR)); // EOP and WRPRTERR are cleared by writing 1
        if ((value & BOOT_LOCK) !== 0) this.statr |= BOOT_LOCK; // locks the boot zone again
        if ((this.statr & BOOT_LOCK) === 0) {
          // unlocked: MODE chooses the boot loader (1) or the user flash (0) for the next software reset
          this.bootLatch = (value & BOOT_MODE) !== 0;
          this.statr = (this.statr & ~BOOT_MODE) | (this.bootLatch ? BOOT_MODE : 0);
        }
        this.updateIrq();
        break;
      case 0x10: this.writeCtlr(value); break;
      case 0x14:
        if (this.busy()) this.ignoredWhileBusy('write to ADDR'); // `busy.addr`
        else this.addr = value;
        break;
      case 0x24:
        if ((this.ctlr & LOCK) !== 0) break;
        this.modeStage = this.step(this.modeStage, value, () => { this.ctlr &= ~FLOCK; });
        break;
      case 0x28: this.bootStage = this.step(this.bootStage, value, () => { this.statr &= ~BOOT_LOCK; }); break;
      default: break;
    }
  }

  private keyFailed(): void {
    this.keyStage = 0;
    this.keyDead = true;
    this.ctx.warn('W-FLASH-KEY', 'FLASH: wrong key sequence in FLASH_KEYR (KEY1 and KEY2 directly one after the other): the controller stays locked until the next reset');
  }

  /** One key of a sequence that may be tried again. */
  private step(stage: number, value: number, done: () => void): number {
    if (stage === 0) return value === KEY1 ? 1 : 0;
    if (value === KEY2) done();
    return 0;
  }

  private writeCtlr(value: number): void {
    const old = this.ctlr;
    if ((old & LOCK) !== 0) return; // locked: nothing is taken (`lock.write`)
    const fast = (old & FLOCK) !== 0 ? old & FAST : value & FAST; // with FLOCK = 1 the bits of the fast modes keep their value (`lock.flock-with`)
    if (this.busy()) {
      // only LOCK and FLOCK (setting) and the bits of the fast modes are taken (`busy.*`)
      this.ctlr = (old & ~FAST) | fast | (value & (LOCK | FLOCK));
      this.pulseNs = 0;
      if ((value & HELD & ~FAST) !== (old & HELD & ~FAST) || (value & STRT) !== 0) this.ignoredWhileBusy('write to CTLR');
      if (this.op === Op.PAGE_ERASE && (this.ctlr & FTER) === 0 && !this.wedged) {
        if (this.ctx.keyTimeNs() < this.startNs + this.hsiNs(ERASE_LATCH_HSI)) this.op = Op.NONE; // so early that the erase does not even begin (`clear.0`, `clear.1`)
        this.wedge('CTLR.FTER was cleared while the page erase ran');
      }
      return;
    }
    let c = (value & HELD & ~FAST) | fast | (value & LOCK) | ((old | value) & FLOCK);
    if ((old & value & OBWRE) !== 0) c |= OBWRE | (value & (OBPG | OBER)); // OBWRE is set by OBKEYR only, cleared by writing 0 (`lock.obwre`)
    this.ctlr = c;
    this.updateIrq();
    if ((value & (STRT | BUFRST | BUFLOAD)) === 0) return;
    const modes = c & old; // the mode bit has to be there already (`strt.first`)
    if ((value & BUFRST) !== 0 && (modes & FTPG) !== 0) this.startOp(Op.BUFFER_RESET);
    else if ((value & BUFLOAD) !== 0 && (modes & FTPG) !== 0) this.startOp(Op.BUFFER_LOAD);
    else if ((value & STRT) !== 0 && (modes & (FTER | PER | MER | OBER | FTPG)) !== 0) this.strt(modes);
    else if ((c & (FTER | PER | MER | OBER | FTPG)) !== 0) this.ctx.warn('W-FLASH', 'FLASH: the mode bit and STRT, BUFRST or BUFLOAD were written together: nothing starts, the mode has to be set by an earlier write');
  }

  /** A byte or half word goes to every lane of the register (`w.*`). */
  write16(off: number, v: number): void {
    this.write32(off & ~3, ((v & 0xffff) * 0x10001) >>> 0);
  }
  write8(off: number, v: number): void {
    this.write32(off & ~3, ((v & 0xff) * 0x01010101) >>> 0);
  }

  visitState(a: StateArchive): void {
    this.actlr = a.num('actlr', this.actlr);
    this.statr = a.num('statr', this.statr);
    this.ctlr = a.num('ctlr', this.ctlr);
    this.addr = a.num('addr', this.addr);
    this.keyStage = a.u8('keyStage', this.keyStage);
    this.keyDead = a.bool('keyDead', this.keyDead);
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
    this.errorSeen = a.bool('errorSeen', this.errorSeen);
    a.f64s('buf', this.buf);
    this.latch = a.num('latch', this.latch);
    this.latchAt = a.num('latchAt', this.latchAt);
    this.op = a.u8('op', this.op);
    this.opOff = a.num('opOff', this.opOff);
    this.opValue = a.num('opValue', this.opValue);
    this.startNs = a.num('startNs', this.startNs);
    this.doneNs = a.num('doneNs', this.doneNs);
    this.readyNs = a.num('readyNs', this.readyNs);
    this.pulseNs = a.num('pulseNs', this.pulseNs);
    this.wedged = a.bool('wedged', this.wedged);
    this.irqHigh = a.u8('irqHigh', this.irqHigh);
    this.ctx.bus.flashClosed = a.u8('closed', this.ctx.bus.flashClosed);
    if (a.loading) this.onLatency?.(this.actlr & 3);
  }
}
