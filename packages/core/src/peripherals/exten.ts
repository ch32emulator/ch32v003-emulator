// EXTEN (extended configuration register at 0x40023800): stored only. ch32fun sets
// EXTEN_PLL_HSI_PRE during SystemInit on some variants (ch32fun.c:2164). Its effect on
// the PLL input is not modelled (the PLL input is always the 24 MHz HSI or the HSE).
import { Peripheral32 } from '../bus/peripheral';

export class Exten extends Peripheral32 {
  readonly name = 'EXTEN';
  readonly base = 0x40023800;
  readonly size = 0x400;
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
  saveState(): unknown {
    return { ctr: this.ctr };
  }
  loadState(s: unknown): void {
    this.ctr = (s as { ctr: number }).ctr;
  }
}
