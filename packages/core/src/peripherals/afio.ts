// AFIO: alternate function remapping and EXTI line mapping (TRM chapter 7.3.2; ZADANI.md §8.1, §8.2).
//   PCFR1  (+0x04) remap register 1: USART1_RM bit 2, USART1_RM1 bit 21, I2C1_RM bit 1, I2C1_RM1 bit 22,
//          SPI1_RM bit 0, TIM1_RM [7:6], TIM2_RM [9:8], PA12_RM bit 15, ADC trigger remaps 17/18, SWCFG [26:24] (WO)
//   EXTICR (+0x08) EXTIx[1:0] at bits 2x+1:2x, x = 0…7: 00 = PA, 10 = PC, 11 = PD (01 reserved)
// CH32V00x (RM CH32V00x 7.3.2): EXTICR is the same (+0x08, port codes 00 PA, 01 PB, 10 PC, 11 PD), PCFR1 is at +0x0C: SPI1_RM [2:0], I2C1_RM [5:3], USART1_RM [9:6], TIM1_RM [13:10],
// TIM2_RM [16:14], PA1PA2_RM bit 17, ADC_ETRGINJ_RM 18, ADC_ETRGREG_RM 19, USART2_RM [22:20], SWCFG [26:24] (WO).
// Reset values 0. The registers must be accessed as words (TRM).
//
// CH32V003 as measured (M16, docs/GPIO.md, firmware/probe_gpio_a, PA): a byte or halfword is written to all parts of the register (PA w.pcfr1, w.exticr); without AFIOEN
// writes are lost and a read gives again what the last read gave, the mapping stays (PA clock.afio, remap.clock); AFIORST clears both registers (PA rst.afio). PA12_RM takes PA1
// and PA2 away from all functions (PA pa12.1), TIM1_IREMAP puts the LSI on the input of TIM1 CH1 (PA lsi.*). The CH32V00x has not been measured and keeps the former model.
import { BusStatus } from '../bus/bus';
import { Peripheral32 } from '../bus/peripheral';
import type { ChipContext } from './context';
import type { StateArchive } from '../snapshot/state';
import type { PeriphDesc } from '../chips/chip';

/** Bits of PCFR1 that exist (reserved ones read 0): TRM 7.3.2.1. */
const PCFR1_MASK = (7 << 24) | (1 << 23) | (3 << 21) | (3 << 17) | (1 << 15) | (3 << 8) | (3 << 6) | 7;
/** Bits of PCFR1 on the CH32V00x: RM CH32V00x 7.3.2.2. */
const PCFR1_MASK_V00X = (7 << 24) | (7 << 20) | (7 << 17) | (7 << 14) | (0xf << 10) | (0xf << 6) | (7 << 3) | 7;
const EXTICR_MASK = 0xffff;
/** PCFR1 of the CH32V003 (TRM 7.3.2.1): PA1 and PA2 without a function; the LSI as the input of TIM1 CH1. */
const PA12_RM = 1 << 15;
const TIM1_IREMAP = 1 << 23;

export class Afio extends Peripheral32 {
  readonly name: string;
  readonly base: number;
  readonly size: number;
  private pcfr1 = 0;
  private exticr = 0;
  /** Offset of PCFR1: +0x04 on the CH32V003, +0x0C on the CH32V00x. */
  private readonly pcfrOff: number;
  private readonly pcfrMask: number;
  /** A CH32V00x: the pins, EXTI and the timers keep the model from before the survey of the CH32V003 (nothing has been measured). */
  readonly v00x: boolean;
  /** What the last read gave (PA clock.afio). */
  private lastRead = 0;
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
    const v00x = def.variant === 'v00x';
    this.v00x = v00x;
    this.pcfrOff = v00x ? 0x0c : 0x04;
    this.pcfrMask = v00x ? PCFR1_MASK_V00X : PCFR1_MASK;
  }

  /** Code of the port of EXTI line `line` (0…7); the ports of the chip have their codes in the description (`exticr`). */
  exticrPort(line: number): number {
    return (this.exticr >>> (2 * line)) & 3;
  }

  /** PA1 and PA2 have no function (PA12_RM). */
  get pa12Taken(): boolean {
    return !this.v00x && (this.pcfr1 & PA12_RM) !== 0;
  }

  /** The input of TIM1 CH1 is the LSI (TIM1_IREMAP). */
  get lsiOnTim1(): boolean {
    return !this.v00x && (this.pcfr1 & TIM1_IREMAP) !== 0;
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

  /** The mapping and EXTICR move the inputs of the receivers to other pins (docs/CAUSAL.md rule 5). */
  touchesInputs(off: number): boolean {
    const o = off & ~3;
    return o === this.pcfrOff || o === 0x08;
  }

  peek32(off: number): number {
    const o = off & ~3;
    if (o === this.pcfrOff) return this.pcfr1 >>> 0;
    return o === 0x08 ? this.exticr >>> 0 : 0;
  }

  read32(off: number): number {
    this.checkClock();
    if (this.v00x) return this.peek32(off);
    if (this.ctx.clockOn(this.def)) this.lastRead = this.peek32(off);
    return this.lastRead;
  }

  override write8(off: number, value: number): void {
    if (this.v00x) super.write8(off, value);
    else this.write32(off, Math.imul(value & 0xff, 0x01010101));
  }
  override write16(off: number, value: number): void {
    if (this.v00x) super.write16(off, value);
    else this.write32(off, Math.imul(value & 0xffff, 0x00010001));
  }

  write32(off: number, value: number): void {
    this.checkClock();
    if (!this.v00x && (!this.ctx.clockOn(this.def) || this.ctx.inReset(this.def))) return; // lost (PA clock.afio)
    const v = value >>> 0;
    const o = off & ~3;
    if (o === this.pcfrOff) {
      // SWCFG [26:24] is write-only (reads 0): 100 turns the SWD pin function off, which has no effect in the emulator
      this.pcfr1 = v & this.pcfrMask & ~(7 << 24);
      for (const l of this.listeners) l();
    } else if (o === 0x08) {
      this.beforeExticr?.();
      this.exticr = v & EXTICR_MASK;
      for (const l of this.listeners) l();
    }
  }

  reset(): void {
    this.pcfr1 = 0;
    this.exticr = 0;
    this.lastRead = 0;
  }

  /** The reset by RCC_APB2PRSTR while the chip runs: who depends on the mapping is told (PA rst.afio, PB false.afio-reset). */
  resetByRcc(): void {
    if (this.pcfr1 === 0 && this.exticr === 0) return;
    this.beforeExticr?.();
    this.pcfr1 = 0;
    this.exticr = 0;
    for (const l of this.listeners) l();
  }

  visitState(a: StateArchive): void {
    this.pcfr1 = a.num('pcfr1', this.pcfr1);
    this.exticr = a.num('exticr', this.exticr);
    this.lastRead = a.num('lastRead', this.lastRead);
  }
}
