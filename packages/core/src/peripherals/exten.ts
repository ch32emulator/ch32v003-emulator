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

  constructor(def: PeriphDesc) {
    super();
    this.name = def.name;
    this.base = def.base;
    this.size = def.size;
  }

  private ctr = 0;
  peek32(off: number): number {
    return off === 0 ? this.ctr >>> 0 : 0;
  }
  read32(off: number): number {
    return this.peek32(off);
  }
  write32(off: number, v: number): void {
    if (off === 0) this.ctr = v | 0;
  }
  reset(): void {
    this.ctr = 0;
  }
  visitState(a: StateArchive): void {
    this.ctr = a.num('ctr', this.ctr);
  }
}
