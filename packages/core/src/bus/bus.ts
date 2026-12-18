// Bus: the only access path to memory for the CPU (ZADANI.md §5.2 bod 4, §5.4).
// Flash and SRAM are read directly from typed arrays by the CPU fast path;
// everything else goes through `read` / `write` / `peek` below.
import { WarningLog } from '../assumptions';
import { DecodeCache } from './decodeCache';
import type { MemoryMap } from '../chips/chip';
import { flashOffset, ramOffset } from './memmap';
import type { Peripheral } from './peripheral';
import { PagedMemory } from '../snapshot/pages';

/** `Bus.status` after a slow-path access. */
export const BusStatus = {
  OK: 0,
  FAULT: 1,
  /** A peripheral read must wait for the board to synchronize; nothing has been read or changed (ZADANI.md §5.4). */
  NEED_SYNC: 2,
  /** The flash does not answer (an operation of its controller runs): nothing has been read, the CPU waits and repeats the load (docs/FLASH.md). */
  WAIT: 3,
} as const;

// Typed-array views are host-endian; the emulator relies on little-endian hosts
// (every platform Electron runs on). Misaligned accesses never reach the views
// (they trap first, A-001), so naturally aligned 16/32-bit views are exact.
if (new Uint8Array(new Uint32Array([1]).buffer)[0] !== 1) {
  throw new Error('big-endian host is not supported');
}

/** What the bus has to know about the input nets of the chip (`Peripheral.touchesInputs`); the machine connects it. */
export interface BusInputs {
  /** Is another driver of one of the nets behind the time of the current access? Sets `bus.syncNetId` and `bus.syncTimeNs`; pure. */
  behind(): boolean;
  /** A write changed what the chip reacts to: the horizons of the board have to be computed again. */
  changed(): void;
}

export class Bus {
  readonly flashBuf: ArrayBuffer;
  readonly flash8: Uint8Array;
  readonly flash16: Uint16Array;
  readonly flash32: Uint32Array;
  readonly ramBuf: ArrayBuffer;
  readonly ram8: Uint8Array;
  readonly ram16: Uint16Array;
  readonly ram32: Uint32Array;
  readonly cache: DecodeCache;
  /**
   * Pages of both memories for the snapshots (ZADANI.md §7.1). A write marks its page where it drops the decoded instructions it overlaps:
   * for SRAM the dropped entry itself is the mark (the fast path of the CPU computes nothing new), flash writes set the flag.
   */
  readonly ramPages: PagedMemory;
  readonly flashPages: PagedMemory;
  readonly warnings: WarningLog;
  /** Strict mode: unmapped accesses fault instead of reading 0 (ZADANI.md §5.3, §11). */
  strict = false;
  chipId: string | undefined;
  /** Result of the last slow-path access (`BusStatus`). */
  status: number = BusStatus.OK;
  /** Set together with `NEED_SYNC`: the net whose history is not yet valid and the board time of the access. */
  syncNetId = -1;
  syncTimeNs = 0;
  /**
   * The flash array cannot be read (set by the FLASH controller of the CH32V003): 0 open, 1 an operation runs and an access waits for its end, 2 the moment behind the end in which an access
   * stops the core until a reset, 3 nothing reads it any more until a reset. The debugger (`peek`) sees the contents all the same.
   */
  flashClosed = 0;
  /** Bumped whenever flash contents change (ZADANI.md §5.6, §7.1). */
  flashGeneration = 0;
  /** A store to the flash: the FLASH controller (M14) takes it when a programming mode is on (returns true); otherwise the store is ignored with a warning. */
  flashWrite: ((addr: number, width: number, value: number) => boolean) | null = null;
  /**
   * Watch hook for watchpoints (ZADANI.md §5.4). While it is set the CPU sends
   * all SRAM accesses through the slow path (it shrinks its fast-path span to 0),
   * so a disabled hook costs nothing.
   */
  watch: ((addr: number, width: number, write: boolean, value: number) => void) | null = null;

  /** The clocks of the chip stand (the standby of the CH32V003): an access from outside looks at the peripherals through this (`Machine.withStoppedClocks`); null: they run. */
  standing: (<T>(p: Peripheral, f: () => T) => T) | null = null;

  /** The input nets of the chip (null: a bus without a machine). */
  inputs: BusInputs | null = null;
  /** Address ranges [from, to) where every access raises the access fault, in the tolerant mode too (`core.measured.busFaults`, the CH32V003: probe_core_a b4). */
  busFaults: readonly (readonly [number, number])[] = [];

  private readonly periph: Peripheral[] = [];

  constructor(
    /** Memory map of the chip (its description, ZADANI.md §5.13). */
    readonly mem: MemoryMap,
    warnings: WarningLog = new WarningLog(),
  ) {
    this.warnings = warnings;
    const flash = (this.flashBuf = new ArrayBuffer(mem.flash.size));
    this.flash8 = new Uint8Array(flash);
    this.flash16 = new Uint16Array(flash);
    this.flash32 = new Uint32Array(flash);
    const ram = (this.ramBuf = new ArrayBuffer(mem.sram.size));
    this.ram8 = new Uint8Array(ram);
    this.ram16 = new Uint16Array(ram);
    this.ram32 = new Uint32Array(ram);
    this.cache = new DecodeCache(mem.flash.size, mem.sram.size);
    this.ramPages = new PagedMemory(ram, (off, len) => this.cache.takeWritten(off, len));
    this.flashPages = new PagedMemory(flash);
  }

  addPeripheral(p: Peripheral): void {
    for (const q of this.periph) {
      if (p.base < q.base + q.size && q.base < p.base + p.size) {
        throw new Error(`peripheral ${p.name} overlaps ${q.name}`);
      }
    }
    this.periph.push(p);
    this.periph.sort((a, b) => a.base - b.base);
  }

  get peripherals(): readonly Peripheral[] {
    return this.periph;
  }

  /** Peripheral containing `addr` (binary search over the sorted list), or null. */
  findPeripheral(addr: number): Peripheral | null {
    const list = this.periph;
    let lo = 0;
    let hi = list.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const p = list[mid]!;
      if (addr < p.base) hi = mid - 1;
      else if (addr - p.base >= p.size) lo = mid + 1;
      else return p;
    }
    return null;
  }

  // ------------------------------------------------------------ slow path

  /** Read `width` (1/2/4) bytes at a naturally aligned address; result is unsigned. */
  read(addr: number, width: number): number {
    this.status = BusStatus.OK;
    if (this.watch) this.watch(addr, width, false, 0);
    const ro = ramOffset(this.mem, addr);
    if (ro >= 0) return this.readRam(ro, width);
    const fo = flashOffset(this.mem, addr);
    if (fo >= 0) {
      if (this.flashClosed === 0) return this.readFlash(fo, width);
      this.status = BusStatus.WAIT;
      return 0;
    }
    const p = this.findPeripheral(addr);
    if (p) {
      const off = addr - p.base;
      if (this.flashClosed !== 0 && p.inFlash === true) {
        this.status = BusStatus.WAIT;
        return 0;
      }
      // Interruptible read (ZADANI.md §5.4): the peripheral decides BEFORE any side effect
      // whether the board has to synchronize first. Only this slow path pays for it.
      if (p.syncCheck !== undefined && p.syncCheck(off, width, this)) {
        this.status = BusStatus.NEED_SYNC;
        return 0;
      }
      const read = (): number => (width === 4 ? p.read32(off) : width === 2 ? p.read16(off) : p.read8(off)) >>> 0;
      return this.standing === null ? read() : this.standing(p, read);
    }
    return this.unmapped(addr, width, false);
  }

  /** Does a read have to wait for other drivers (`Peripheral.syncCheck`)? Pure. */
  readWaits(addr: number, width: number): boolean {
    const p = this.findPeripheral(addr);
    return p !== null && p.syncCheck?.(addr - p.base, width, this) === true;
  }

  /** Does a store have to wait for the other drivers of the input nets (`Peripheral.touchesInputs`)? Pure. */
  writeWaits(addr: number, width: number, value: number): boolean {
    const p = this.findPeripheral(addr);
    return p !== null && p.touchesInputs?.(addr - p.base, width, value) === true && this.inputs !== null && this.inputs.behind();
  }

  /**
   * Write `width` bytes at a naturally aligned address. `master`: a store of the CPU or of the DMA; it may have to wait (`NEED_SYNC`, nothing is written) and may end the slice of the board.
   * A write from outside (debugger, test) never does: it comes when the chips stand at a cut.
   */
  write(addr: number, width: number, value: number, master = false): void {
    this.status = BusStatus.OK;
    if (this.watch) {
      if (master && this.writeWaits(addr, width, value)) { // a watchpoint sees the store once, when it is executed
        this.status = BusStatus.NEED_SYNC;
        return;
      }
      this.watch(addr, width, true, value);
    }
    const ro = ramOffset(this.mem, addr);
    if (ro >= 0) {
      this.writeRam(ro, width, value);
      return;
    }
    const fo = flashOffset(this.mem, addr);
    if (fo >= 0) {
      // The flash is programmed through the FLASH peripheral (M14) or by a
      // debugger (`writeFlashDirect`); CPU stores are ignored.
      if (this.flashWrite !== null && this.flashWrite(addr, width, value)) return;
      this.warnings.warn('W-FLASHWRITE', `store to flash address 0x${addr.toString(16)} ignored`, this.chipId);
      if (this.strict) this.status = BusStatus.FAULT;
      return;
    }
    const p = this.findPeripheral(addr);
    if (p) {
      const off = addr - p.base;
      const inputs = master && p.touchesInputs !== undefined && p.touchesInputs(off, width, value) ? this.inputs : null;
      if (inputs !== null && inputs.behind()) {
        this.status = BusStatus.NEED_SYNC;
        return;
      }
      if (this.standing !== null) this.standing(p, () => this.store(p, off, width, value));
      else this.store(p, off, width, value);
      if (inputs !== null) inputs.changed();
      return;
    }
    this.unmapped(addr, width, true);
  }

  private store(p: Peripheral, off: number, width: number, value: number): void {
    if (width === 4) p.write32(off, value | 0);
    else if (width === 2) p.write16(off, value & 0xffff);
    else p.write8(off, value & 0xff);
  }

  /** Debugger read without side effects (ZADANI.md §10.1). Never faults: 0 when unmapped. */
  peek(addr: number, width: number): number {
    const ro = ramOffset(this.mem, addr);
    if (ro >= 0) return this.readRam(ro, width);
    const fo = flashOffset(this.mem, addr);
    if (fo >= 0) return this.readFlash(fo, width);
    const p = this.findPeripheral(addr);
    if (!p) return 0;
    const off = addr - p.base;
    const peek = (): number => (width === 4 ? p.peek32(off) : width === 2 ? p.peek16(off) : p.peek8(off)) >>> 0;
    return this.standing === null ? peek() : this.standing(p, peek);
  }

  /** Byte-wise peek of an arbitrary range (alignment-free), for debugger and UI. */
  peekBytes(addr: number, len: number): Uint8Array {
    const out = new Uint8Array(len);
    for (let i = 0; i < len; i++) out[i] = this.peek((addr + i) >>> 0, 1);
    return out;
  }

  // ---------------------------------------------------- memory primitives

  private readRam(off: number, width: number): number {
    return width === 4 ? this.ram32[off >> 2]! : width === 2 ? this.ram16[off >> 1]! : this.ram8[off]!;
  }

  private readFlash(off: number, width: number): number {
    return width === 4 ? this.flash32[off >> 2]! : width === 2 ? this.flash16[off >> 1]! : this.flash8[off]!;
  }

  private writeRam(off: number, width: number, value: number): void {
    if (width === 4) this.ram32[off >> 2] = value;
    else if (width === 2) this.ram16[off >> 1] = value;
    else this.ram8[off] = value;
    this.cache.invalidateRam(off, width);
  }

  private unmapped(addr: number, width: number, isWrite: boolean): number {
    const fault = this.faults(addr);
    this.warnings.warn(
      'A-008',
      `${isWrite ? 'write to' : 'read of'} unmapped address 0x${addr.toString(16)} (width ${width})${fault ? ': the chip raises the access fault there' : ''}`,
      this.chipId,
    );
    if (this.strict || fault) this.status = BusStatus.FAULT;
    return 0;
  }

  /** Does an access to `addr` raise the access fault on the chip (`busFaults`)? */
  faults(addr: number): boolean {
    const f = this.busFaults;
    for (let i = 0; i < f.length; i++) if (((addr - f[i]![0]) >>> 0) < ((f[i]![1] - f[i]![0]) >>> 0)) return true;
    return false;
  }

  // ------------------------------------------------ programmer-style writes

  /**
   * Write into flash like a programmer / debugger does (no FLASH peripheral,
   * ZADANI.md §10.1, A-058): invalidates the cache and bumps the generation.
   * `off` is relative to the start of the flash.
   */
  writeFlashDirect(off: number, bytes: Uint8Array): void {
    if (off < 0 || off + bytes.length > this.flash8.length) {
      throw new RangeError(`flash write out of range: ${off}+${bytes.length}`);
    }
    this.flash8.set(bytes, off);
    this.flashPages.markRange(off, bytes.length);
    this.cache.invalidateFlash(off, bytes.length);
    if (bytes.length > 0) this.cache.invalidateFlash(off + bytes.length - 1, 1);
    this.flashGeneration++;
  }

  /** Write bytes to RAM without any side effect other than cache invalidation (debugger, tests). */
  writeRamDirect(off: number, bytes: Uint8Array): void {
    if (off < 0 || off + bytes.length > this.ram8.length) {
      throw new RangeError(`RAM write out of range: ${off}+${bytes.length}`);
    }
    this.ram8.set(bytes, off);
    this.cache.invalidateRam(off, Math.max(1, bytes.length));
  }
}
