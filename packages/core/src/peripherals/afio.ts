// AFIO: alternate function remapping and EXTI line mapping (TRM chapter 7.3.2; ZADANI.md §8.1, §8.2).
//   PCFR1  (+0x04) remap register 1: USART1_RM bit 2, USART1_RM1 bit 21, I2C1_RM bit 1, I2C1_RM1 bit 22,
//          SPI1_RM bit 0, TIM1_RM [7:6], TIM2_RM [9:8], PA12_RM bit 15, ADC trigger remaps 17/18, SWCFG [26:24] (WO)
//   EXTICR (+0x08) EXTIx[1:0] at bits 2x+1:2x, x = 0…7: 00 = PA, 10 = PC, 11 = PD (01 reserved)
// Reset values 0. The registers must be accessed as words (TRM); narrower accesses are composed like the base class does.
import { BusStatus } from '../bus/bus';
import { Peripheral32 } from '../bus/peripheral';
import type { ChipContext } from './context';

/** RCC_APB2PCENR.AFIOEN (TRM 3.4.7). */
const AFIOEN = 1 << 0;
/** Bits of PCFR1 that exist (reserved ones read 0): TRM 7.3.2.1. */
const PCFR1_MASK = (7 << 24) | (1 << 23) | (3 << 21) | (3 << 17) | (1 << 15) | (3 << 8) | (3 << 6) | 7;
const EXTICR_MASK = 0xffff;

export interface AfioState {
  pcfr1: number;
  exticr: number;
}

export class Afio extends Peripheral32 {
  readonly name = 'AFIO';
  readonly base = 0x40010000;
  readonly size = 0x400;
  private pcfr1 = 0;
  private exticr = 0;
  /** Called after a write that changed a register (EXTI, USART, GPIO alternate functions follow it). */
  readonly listeners: Array<() => void> = [];
  /** Called BEFORE EXTICR changes so that EXTI can finish what it has seen under the old mapping. */
  beforeExticr: (() => void) | null = null;

  constructor(
    private readonly ctx: ChipContext,
    private readonly apb2enr: () => number,
  ) {
    super();
  }

  /** Port of EXTI line `line` (0…7): 0 = A, 2 = C, 3 = D, 1 = reserved (no pin). */
  exticrPort(line: number): number {
    return (this.exticr >>> (2 * line)) & 3;
  }

  get pcfr1Value(): number {
    return this.pcfr1 >>> 0;
  }

  /** USART1 mapping 0…3 = USART1_RM1 (bit 21) · 2 + USART1_RM (bit 2) (TRM 7.3.2.1). */
  get usart1Remap(): number {
    return (((this.pcfr1 >>> 21) & 1) << 1) | ((this.pcfr1 >>> 2) & 1);
  }

  /** I2C1 mapping 0…3 = I2C1REMAP1 (bit 22) · 2 + I2C1RM (bit 1); 2 and 3 are the same mapping (TRM 7.3.2.1). */
  get i2c1Remap(): number {
    return (((this.pcfr1 >>> 22) & 1) << 1) | ((this.pcfr1 >>> 1) & 1);
  }

  /** SPI1 mapping 0 / 1 = SPI1RM (bit 0, TRM 7.3.2.1). */
  get spi1Remap(): number {
    return this.pcfr1 & 1;
  }

  /** TIM1 mapping 0…3 = TIM1RM [7:6] (TRM 7.3.2.1). */
  get tim1Remap(): number {
    return (this.pcfr1 >>> 6) & 3;
  }

  /** TIM2 mapping 0…3 = TIM2RM [9:8] (TRM 7.3.2.1). */
  get tim2Remap(): number {
    return (this.pcfr1 >>> 8) & 3;
  }

  private checkClock(): void {
    if ((this.apb2enr() & AFIOEN) !== 0) return;
    this.ctx.warn('W-CLK', 'AFIO accessed while its clock is disabled (RCC_APB2PCENR.AFIOEN)');
    if (this.ctx.strict) this.ctx.bus.status = BusStatus.FAULT;
  }

  peek32(off: number): number {
    switch (off & ~3) {
      case 0x04: return this.pcfr1 >>> 0;
      case 0x08: return this.exticr >>> 0;
      default: return 0;
    }
  }

  read32(off: number): number {
    this.checkClock();
    return this.peek32(off);
  }

  write32(off: number, value: number): void {
    this.checkClock();
    const v = value >>> 0;
    switch (off & ~3) {
      case 0x04:
        // SWCFG [26:24] is write-only (reads 0): 100 turns the SWD pin function off, which has no effect in the emulator
        this.pcfr1 = v & PCFR1_MASK & ~(7 << 24);
        for (const l of this.listeners) l();
        break;
      case 0x08:
        this.beforeExticr?.();
        this.exticr = v & EXTICR_MASK;
        for (const l of this.listeners) l();
        break;
      default:
        break;
    }
  }

  reset(): void {
    this.pcfr1 = 0;
    this.exticr = 0;
  }

  saveState(): AfioState {
    return { pcfr1: this.pcfr1, exticr: this.exticr };
  }

  loadState(state: unknown): void {
    const s = state as AfioState;
    this.pcfr1 = s.pcfr1;
    this.exticr = s.exticr;
  }
}
