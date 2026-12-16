// EXTEN (extended configuration register at 0x40023800): stored only. ch32fun sets
// EXTEN_PLL_HSI_PRE during SystemInit on some variants (ch32fun.c:2164). Its effect on
// the PLL input is not modelled (the PLL input is always the 24 MHz HSI or the HSE).
import { Peripheral32 } from '../bus/peripheral';
import type { StateArchive } from '../snapshot/state';
import type { PeriphDesc } from '../chips/chip';

export class Exten extends Peripheral32 {
  readonly name: string;
  readonly base: number;
  readonly size: number;

  /** Reset value: 0 on the CH32V003 (as measured by the SDK users, A-053), 0x40 on the CH32V00x (LKUPEN, RM CH32V00x chapter 20, ch32x00xhw.h:2842). */
  private readonly resetValue: number;

  constructor(def: PeriphDesc) {
    super();
    this.name = def.name;
    this.base = def.base;
    this.size = def.size;
    this.resetValue = def.variant === 'v00x' ? 0x40 : 0;
    this.ctr = this.resetValue;
  }

  /** Told after a change of the register (the OPA of the CH32V003). */
  onChange: (() => void) | null = null;
  private ctr = 0;
  /** EXTEN_CTR (the bits of the OPA of the CH32V003 are read from it, `ExtenOpa`). */
  get value(): number {
    return this.ctr >>> 0;
  }
  peek32(off: number): number {
    return off === 0 ? this.ctr >>> 0 : 0;
  }
  read32(off: number): number {
    return this.peek32(off);
  }
  write32(off: number, v: number): void {
    if (off !== 0) return;
    this.ctr = v | 0;
    this.onChange?.();
  }
  reset(): void {
    this.ctr = this.resetValue;
    this.onChange?.();
  }
  visitState(a: StateArchive): void {
    this.ctr = a.num('ctr', this.ctr);
  }
}
