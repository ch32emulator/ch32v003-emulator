// AFIO: alternate function remapping and EXTI line mapping (TRM chapter 7.3.2; ZADANI.md §8.1, §8.2).
//   PCFR1  (+0x04) remap register 1: USART1_RM bit 2, USART1_RM1 bit 21, I2C1_RM bit 1, I2C1_RM1 bit 22,
//          SPI1_RM bit 0, TIM1_RM [7:6], TIM2_RM [9:8], PA12_RM bit 15, ADC trigger remaps 17/18, SWCFG [26:24] (WO)
//   EXTICR (+0x08) EXTIx[1:0] at bits 2x+1:2x, x = 0…7: 00 = PA, 10 = PC, 11 = PD (01 reserved)
// Reset values 0. The registers must be accessed as words (TRM); narrower accesses are composed like the base class does.
import { BusStatus } from '../bus/bus';
import { Peripheral32 } from '../bus/peripheral';
import type { ChipContext } from './context';
import type { StateArchive } from '../snapshot/state';
import type { PeriphDesc } from '../chips/chip';

/** Bits of PCFR1 that exist (reserved ones read 0): TRM 7.3.2.1. */
const PCFR1_MASK = (7 << 24) | (1 << 23) | (3 << 21) | (3 << 17) | (1 << 15) | (3 << 8) | (3 << 6) | 7;
const EXTICR_MASK = 0xffff;

export class Afio extends Peripheral32 {
  readonly name: string;
  readonly base: number;
  readonly size: number;
  private pcfr1 = 0;
  private exticr = 0;
  /** Called after a write that changed a register (EXTI, USART, GPIO alternate functions follow it). */
  readonly listeners: Array<() => void> = [];
  /** Called BEFORE EXTICR changes so that EXTI can finish what it has seen under the old mapping. */
  beforeExticr: (() => void) | null = null;

  constructor(
    private readonly ctx: ChipContext,
    private readonly def: PeriphDesc,
  ) {
    super();
    this.name = def.name;
    this.base = def.base;
    this.size = def.size;
  }

  /** Code of the port of EXTI line `line` (0…7); the ports of the chip have their codes in the description (`exticr`). */
  exticrPort(line: number): number {
    return (this.exticr >>> (2 * line)) & 3;
  }

  get pcfr1Value(): number {
    return this.pcfr1 >>> 0;
  }

  /** Number of the pin mapping of a peripheral: its bits of PCFR1 (`remap` of the description, lowest first; TRM 7.3.2.1). */
  mapping(def: PeriphDesc): number {
    let n = 0;
    for (let i = 0; i < def.remap.length; i++) n |= ((this.pcfr1 >>> def.remap[i]!) & 1) << i;
    return n;
  }

  private checkClock(): void {
    if (this.ctx.clockOn(this.def)) return;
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

  visitState(a: StateArchive): void {
    this.pcfr1 = a.num('pcfr1', this.pcfr1);
    this.exticr = a.num('exticr', this.exticr);
  }
}
