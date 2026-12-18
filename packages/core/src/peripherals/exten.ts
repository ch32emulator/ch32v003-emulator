// EXTEN (extended configuration register at 0x40023800, TRM chapter 17). CH32V003 as measured (docs/RCC.md, `exten`): 0x40 (LKUPEN) after a reset, the program can write the bits of the
// amplifier, LKUPEN and LDOTRIM (the last one by the TRM, not tried), bits 0 to 5, 11 to 14 and 19 to 31 read 0. Bit 15 is not in the TRM: once set it stays set behind every reset until
// the power goes off, and the bits of the amplifier cannot be written any more (calibration/2026-12-16/probe-rcc-exten15.log, W-EXTEN).
// CH32V00x: stored only. ch32fun sets EXTEN_PLL_HSI_PRE during SystemInit on some variants (ch32fun.c:2164); its effect on the PLL input is not modelled.
import { Peripheral32 } from '../bus/peripheral';
import type { StateArchive } from '../snapshot/state';
import type { PeriphDesc } from '../chips/chip';

const LKUPEN = 1 << 6;
/** LKUPRST: set by the reset of a lockup, cleared by writing 1 (TRM 17, measured: probe_core_b d1); a reset keeps it. */
const LKUPRST = 1 << 7;
const LDOTRIM = 1 << 10;
const LOCK = 1 << 15;
const OPA = 7 << 16;

export class Exten extends Peripheral32 {
  readonly name: string;
  readonly base: number;
  readonly size: number;

  /** LKUPEN = 1 after a reset: measured on the CH32V003 (the TRM says 0xA00), RM CH32V00x chapter 20, ch32x00xhw.h:2842. */
  private readonly resetValue = 0x40;
  private readonly v00x: boolean;

  constructor(
    def: PeriphDesc,
    private readonly warn: (id: string, message: string) => void = () => {},
  ) {
    super();
    this.name = def.name;
    this.base = def.base;
    this.size = def.size;
    this.v00x = def.variant === 'v00x';
    this.ctr = this.resetValue;
  }

  /** Told after a change of the register (the OPA of the CH32V003). */
  onChange: (() => void) | null = null;
  private ctr = 0;
  /** EXTEN_CTR (the bits of the OPA of the CH32V003 are read from it, `ExtenOpa`). */
  get value(): number {
    return this.ctr >>> 0;
  }
  /** The amplifier looks at its inputs when it is switched on (docs/CAUSAL.md rule 5). */
  touchesInputs(off: number): boolean {
    return off === 0;
  }
  peek32(off: number): number {
    return off === 0 ? this.ctr >>> 0 : 0;
  }
  read32(off: number): number {
    return this.peek32(off);
  }
  write32(off: number, v: number): void {
    if (off !== 0) return;
    if (this.v00x) this.ctr = v | 0;
    else {
      const locked = (this.ctr & LOCK) !== 0;
      if (!locked && (v & LOCK) !== 0) this.warn('W-EXTEN', 'bit 15 of EXTEN_CTR is not in the manual: it stays set until the power goes off and locks the bits of the amplifier');
      this.ctr = (v & (LDOTRIM | LKUPEN)) | (locked ? this.ctr & (OPA | LOCK) : v & (OPA | LOCK)) | ((v & LKUPRST) !== 0 ? 0 : this.ctr & LKUPRST);
    }
    this.onChange?.();
  }
  powerOn(): void {
    this.ctr = 0;
    this.reset();
  }
  reset(): void {
    this.ctr = this.resetValue | (this.v00x ? 0 : this.ctr & (LOCK | LKUPRST));
    this.onChange?.();
  }
  /** Does a lockup of the core reset the chip (LKUPEN)? Otherwise the core stands until a reset. */
  get lockupResets(): boolean {
    return (this.ctr & LKUPEN) !== 0;
  }
  /** The reset of a lockup: the flag LKUPRST (CH32V003). */
  markLockup(): void {
    if (!this.v00x) this.ctr |= LKUPRST;
  }
  visitState(a: StateArchive): void {
    this.ctr = a.num('ctr', this.ctr);
  }
}
