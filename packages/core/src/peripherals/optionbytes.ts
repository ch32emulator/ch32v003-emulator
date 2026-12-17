// User option bytes (the "user-selected words", TRM 16.5; ZADANI.md §5.3, §8.6, M14, A-045) and the system flash (launcher / bootloader area).
//
// The option bytes live in the information block at `OB_BASE` 0x1FFFF800 (64 B, `OB_TypeDef` ch32v003hw.h:193–201). Every setting is a byte with its inverse code
// byte next to it (TRM table 16-4, little endian words): 0x800: RDPR, nRDPR, USER, nUSER · 0x804: Data0, nData0, Data1, nData1 · 0x808: WRPR0, nWRPR0, WRPR1, nWRPR1 ·
// 0x80C: WRPR2, nWRPR2, WRPR3, nWRPR3. The flash controller programs a halfword: it keeps the low byte and writes its inverse into the high byte (TRM 16.5.2). Erased
// (0xFF, 0xFF) a pair counts as 0xFF on the CH32V003 (`ob.pair`); a pair that does not match gives the default and OBERR. The controller loads the bytes into its registers (FLASH_OBR, FLASH_WPR) at every
// system reset (`load`): what the firmware writes takes effect at the next reset. USER (ch32v003hw.h:3226–3249): bit 0 IWDG_SW (0: the IWDG starts by itself), bit 1 STOP_RST,
// bit 2 STANDBY_RST (the ch32fun naming `OB_STDBY_NoRST = 0x0004`: 1 = no reset, A-045), bits 4:3 RST_MODE (PD7 as reset: 11 = off), bit 5 START_MODE (1 = power-on through the boot loader).
// The block is non-volatile: it survives resets and power cycles and is part of the snapshot of the chip.
import type { Peripheral } from '../bus/peripheral';
import type { ChipContext } from './context';
import type { StateArchive } from '../snapshot/state';
import type { PeriphDesc } from '../chips/chip';

/** What a board configuration may say about the option bytes (`board.json` `optionBytes`); everything else is the factory state. */
export interface OptionBytesConfig {
  readonly rdpr?: number;
  readonly user?: number;
  readonly data0?: number;
  readonly data1?: number;
  /** WRPR3..WRPR0 as one 32-bit value (bit k: 1K sector k is NOT write protected). */
  readonly wrpr?: number;
}

/** The settings the flash controller loaded at the last system reset. */
export interface LoadedOptions {
  /** USER byte, bit 5 START_MODE included. */
  readonly user: number;
  /** Is the flash read protected (RDPR ≠ 0xA5)? */
  readonly protectedRead: boolean;
  readonly data0: number;
  readonly data1: number;
  /** WRPR3..WRPR0: bit k = 0: 1K sector k is write protected. */
  readonly wrpr: number;
  /** A byte did not match its inverse code (FLASH_OBR.OBERR). */
  readonly error: boolean;
}

/** The factory state: USER = 0xF5 as read from a CH32V003F4P6 (FLASH_OBR = 0x03FFFFD4, docs/PROGRAMATOR.md; CH32V00x: not measured). */
export const OPTION_DEFAULTS = { rdpr: 0xa5, user: 0xf5, data0: 0xff, data1: 0xff, wrpr: 0xffff_ffff } as const;

export class OptionBytes implements Peripheral {
  readonly name: string;
  readonly base: number;
  readonly size: number;
  readonly inFlash = true;
  private readonly bytes: Uint8Array;
  /** CH32V003: an erased pair (0xFF, 0xFF) is the value 0xFF and no error (`ob.pair`); the CH32V00x has not been measured. */
  erasedIsValid = false;
  /** Programming goes through the flash controller (it checks the unlock state): set by `FlashRegs`. */
  program: ((off: number, value: number, width: number) => void) | null = null;

  constructor(def: PeriphDesc, cfg: OptionBytesConfig = {}) {
    this.name = def.name;
    this.base = def.base;
    this.size = def.size;
    this.bytes = new Uint8Array(def.size);
    this.factory(cfg);
  }

  /** The factory content (or the board's): every setting with its inverse code. */
  factory(cfg: OptionBytesConfig = {}): void {
    this.bytes.fill(0xff);
    const pair = (at: number, v: number): void => {
      this.bytes[at] = v & 0xff;
      this.bytes[at + 1] = ~v & 0xff;
    };
    pair(0, cfg.rdpr ?? OPTION_DEFAULTS.rdpr);
    pair(2, cfg.user ?? OPTION_DEFAULTS.user);
    pair(4, cfg.data0 ?? OPTION_DEFAULTS.data0);
    pair(6, cfg.data1 ?? OPTION_DEFAULTS.data1);
    const w = cfg.wrpr ?? OPTION_DEFAULTS.wrpr;
    for (let k = 0; k < 4; k++) pair(8 + 2 * k, (w >>> (8 * k)) & 0xff);
  }

  /** Decode the block as the controller does at a reset. */
  load(): LoadedOptions {
    let error = false;
    const get = (at: number, dflt: number): number => {
      const v = this.bytes[at]!;
      if (this.erasedIsValid && (v & this.bytes[at + 1]!) === 0xff) return v;
      if (((v ^ this.bytes[at + 1]!) & 0xff) !== 0xff) {
        error = true;
        return dflt;
      }
      return v;
    };
    const rdpr = get(0, 0xff);
    const user = get(2, OPTION_DEFAULTS.user);
    const data0 = get(4, 0xff);
    const data1 = get(6, 0xff);
    let wrpr = 0;
    for (let k = 0; k < 4; k++) wrpr |= get(8 + 2 * k, 0xff) << (8 * k);
    return { user, protectedRead: rdpr !== 0xa5, data0, data1, wrpr: wrpr >>> 0, error };
  }

  /** Erase the block (all 0xFF). */
  erase(): void {
    this.bytes.fill(0xff);
  }

  /** Program one halfword: the low byte `v & 0xff`, the high byte its inverse; a programmed cell only goes from 1 to 0 (new = old AND data). */
  programHalfword(off: number, v: number): void {
    const at = off & ~1;
    if (at < 0 || at + 1 >= this.size) return;
    this.bytes[at] = this.bytes[at]! & (v & 0xff);
    this.bytes[at + 1] = this.bytes[at + 1]! & (~v & 0xff);
  }

  /** Byte `at` of the block (tests, UI). */
  byte(at: number): number {
    return this.bytes[at]!;
  }

  peek8(off: number): number {
    return off >= 0 && off < this.size ? this.bytes[off]! : 0;
  }
  peek16(off: number): number {
    return this.peek8(off & ~1) | (this.peek8((off & ~1) + 1) << 8);
  }
  peek32(off: number): number {
    return (this.peek16(off & ~3) | (this.peek16((off & ~3) + 2) << 16)) >>> 0;
  }
  read8(off: number): number {
    return this.peek8(off);
  }
  read16(off: number): number {
    return this.peek16(off);
  }
  read32(off: number): number {
    return this.peek32(off);
  }
  write8(off: number, v: number): void {
    this.program?.(off, v, 1);
  }
  write16(off: number, v: number): void {
    this.program?.(off, v, 2);
  }
  write32(off: number, v: number): void {
    this.program?.(off, v, 4);
  }
  reset(): void {
    // non-volatile: nothing happens at a reset (the controller reloads its registers, `FlashRegs.reset`)
  }
  visitState(a: StateArchive): void {
    a.u8s('bytes', this.bytes);
  }
}

/**
 * System flash 0x1FFFF000…0x1FFFF77F (the launcher / boot loader, TRM table 16-1): read only, 0xFF (no image, A-045). Its content is not part of this model; the boot loader
 * is not emulated.
 */
export class SystemFlash implements Peripheral {
  readonly inFlash = true;
  readonly name: string;
  readonly base: number;
  readonly size: number;

  constructor(
    private readonly ctx: ChipContext,
    def: PeriphDesc,
  ) {
    this.name = def.name;
    this.base = def.base;
    this.size = def.size;
  }

  peek8(): number {
    return 0xff;
  }
  peek16(): number {
    return 0xffff;
  }
  peek32(): number {
    return 0xffff_ffff;
  }
  read8(): number {
    return 0xff;
  }
  read16(): number {
    return 0xffff;
  }
  read32(): number {
    return 0xffff_ffff;
  }
  private ignored(off: number): void {
    this.ctx.warn('W-SYSFLASH', `store to the system flash at 0x${(this.base + off).toString(16)} ignored (the boot loader area is read only)`);
  }
  write8(off: number): void {
    this.ignored(off);
  }
  write16(off: number): void {
    this.ignored(off);
  }
  write32(off: number): void {
    this.ignored(off);
  }
  reset(): void {}
  visitState(): void {} // constant content
}
