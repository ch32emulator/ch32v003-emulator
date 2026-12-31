// Services of one chip used by its peripherals (decouples peripherals from Machine).
import type { WarningLog } from '../assumptions';
import type { Bus } from '../bus/bus';
import type { ChipDesc, PeriphDesc } from '../chips/chip';
import type { Cpu } from '../cpu/cpu';
import type { Ports } from './gpio';
import type { NetSet } from '../nets/netset';
import type { ErcHooks } from '../board/erc';
import type { ChipVariations } from '../board/variations';
import type { Scheduler } from '../scheduler/scheduler';
import type { TimeBase } from '../time/timebase';

export interface ChipContext {
  /** The description the chip is built from (ZADANI.md §5.13). */
  readonly chip: ChipDesc;
  /** The GPIO ports by letter (a port the chip does not have is missing). */
  readonly ports: Ports;
  /** Is the clock of the peripheral enabled in the RCC (`def.clock`)? A peripheral without a gate always has one. */
  clockOn(def: PeriphDesc): boolean;
  /** Does the RCC hold the peripheral in reset (`def.reset`, TRM 3.4.4, 3.4.5)? */
  inReset(def: PeriphDesc): boolean;
  readonly chipId: string | undefined;
  readonly index: number;
  readonly bus: Bus;
  readonly cpu: Cpu;
  readonly sched: Scheduler;
  readonly time: TimeBase;
  readonly warnings: WarningLog;
  readonly strict: boolean;
  /** HCLK changed: starts a new time-base segment at the current cycle (ZADANI.md §6.2, §5.11.5). */
  setHclk(hz: number): void;
  /** Reset the chip (SYSRESET) after the current instruction; `source` selects the reset flag. */
  requestReset(source: 'software' | 'watchdog' | 'wwdg' | 'lowpower'): void;
  /** Cycle at which `ns` nanoseconds from now have elapsed (exact, via the time base). */
  cycleAfterNs(ns: number): number;
  warn(id: string, message: string): void;
  /** Supply voltage VDD of the chip in volts (config `vdd`, A-024). */
  vdd: number;
  /** Board time override for accesses made by a bus master other than the CPU (DMA): its transfer time instead of the instruction start (null: none). */
  busTimeNs: number | null;
  /** The nets of the board (the chip's pins are nets too, ZADANI.md §6.3). */
  readonly nets: NetSet;
  /** Order counter of the chip's net accesses (part of the key of §6.2; saved with the chip). */
  readonly netSeq: { value: number };
  /** Board time (ns) of the instruction that is accessing the bus: the time of its start (§6.2). */
  keyTimeNs(): number;
  /** Board time up to which this chip's outputs are final (§6.4): the validity of its pin histories for other chips. */
  progressNs(): number;
  /** Variation mode of the chip (§6.8): the draws for start-up times, latencies and delays; all nominal when off. */
  readonly vary: ChipVariations;
  /** The electrical rule check of the board (§6.10), null for a lone chip. */
  erc: ErcHooks | null;
  /** A short circuit was found: a warning (A-016), in strict mode the chip halts (§6.3, §11). */
  shortCircuit(message: string): void;
  /**
   * A peripheral began to watch a net (or shortened its lookahead) in the middle of a slice of the board's scheduler: the slice ends after
   * the current instruction so that the horizons are computed again (§6.4 pravidlo 2). No effect outside a run of the board.
   */
  endSlice(): void;
  /** A pin that a cluster of components reads changed: ends the slice when its horizon counted on no such change (docs/CAUSAL.md, own changes). */
  ownChange(): void;
}

/** Event kinds in the chip scheduler (numbers are part of snapshots: never renumber). */
export const EventKind = {
  SYSTICK_MATCH: 1,
  RCC_HSI_READY: 2,
  RCC_HSE_READY: 3,
  RCC_PLL_READY: 4,
  RCC_LSI_READY: 5,
  CHIP_RESET: 6,
  /** The emulated debug host fetches the printf data and acknowledges (ZADANI.md §8.1). */
  DEBUG_HOST_ACK: 7,
  /** EXTI: look at the history of the watched nets up to now and plan the next edge (M6). */
  EXTI_PLAN: 8,
  /** EXTI: the flag of line `targetId` is set (an edge has passed the input synchronizer). */
  EXTI_FLAG: 9,
  /** USART1 transmitter: level of bit `targetId` of the frame starts (0 = start bit). */
  USART_TX_BIT: 10,
  /** USART1 transmitter: the frame (stop bit) ends. */
  USART_TX_END: 11,
  /** USART1 receiver: look at the history of the RX net up to now (start bit search, idle window). */
  USART_RX_PLAN: 12,
  /** USART1 receiver: the stop bit of the frame in progress has been sampled. */
  USART_RX_DONE: 13,
  /** USART1 receiver: a flag (payload mask) is set (IDLE). */
  USART_RX_FLAG: 14,
  /** TIM1 / TIM2: run the timeline of the timer (ticks, dead time, input edges) up to this cycle (M11). */
  TIM1_RUN: 15,
  TIM2_RUN: 16,
  /** TIM1 / TIM2: look at the history of the watched input nets up to now and plan the next look (M11, like EXTI_PLAN). */
  TIM1_PLAN: 17,
  TIM2_PLAN: 18,
  /** DMA1: one transfer of the ready channel with the highest priority (M12). */
  DMA_RUN: 19,
  /** ADC1: the conversion of one channel ends (target: 0 regular, 1 injected), M12. */
  ADC_DONE: 20,
  /** ADC1: the calibration / power-up delay ends, M12. */
  ADC_CAL_DONE: 21,
  /** IWDG: the down-counter reaches 0 (reset of the chip) / the update flags PVU, RVU clear, M14. */
  IWDG_EXPIRE: 22,
  IWDG_UPD: 23,
  /** WWDG: the next step of the window watchdog (early wake-up interrupt, reset), M14. */
  WWDG_STEP: 24,
  /** FLASH: the programming / erase operation under way ends (BSY clears, EOP is set), M14. */
  FLASH_DONE: 25,
  /** I2C1 master: the next step of the clock generator (payload: the phase), M13. */
  I2C1_RUN: 26,
  /** I2C1 slave / bus monitor: a reaction to an edge of SDA / SCL, a few cycles after it (payload: action), M13. */
  I2C1_ACT: 27,
  /** I2C1 bus monitor: look at the history of SDA / SCL up to now and plan the next look (like EXTI_PLAN), M13. */
  I2C1_PLAN: 28,
  /** SPI1: the next clock edge of the master / a reaction of the slave (payload: phase), M13. */
  SPI1_RUN: 29,
  /** SPI1 slave: look at the history of SCK / NSS up to now and plan the next look (like EXTI_PLAN), M13. */
  SPI1_PLAN: 30,
  /** PWR: the auto-wakeup counter reaches the window (M14). */
  AWU_EVENT: 31,
  /** USART2 (CH32V005 / 006 / 007, M22): the same five kinds as USART1, one set per instance. */
  USART2_TX_BIT: 32,
  USART2_TX_END: 33,
  USART2_RX_PLAN: 34,
  USART2_RX_DONE: 35,
  USART2_RX_FLAG: 36,
  /** TIM3, the streamlined timer (CH32V006 / 007, M22): the next compare or update event. */
  TIM3_RUN: 37,
  /** CPU: the sleeping core continues (`Cpu.planWake`, A-037). */
  CPU_WAKE: 38,
  /** PFIC: a pending interrupt becomes takeable for the core (`irq.pend.delay` after the request, ANALYZA-Q024 J4). */
  PFIC_VISIBLE: 39,
  /** `PinWatch` (triggers of the ADC from a pin, inputs of the OPA): look at the history of the watched nets up to now (like EXTI_PLAN). */
  PIN_PLAN: 40,
  /** RCC of the CH32V003: the reset of the PWR stops the clock of the chip (docs/RCC.md). */
  RCC_STOP: 41,
  /** FLASH of the CH32V003: the array can be read again, a moment behind the end of an operation (docs/FLASH.md). */
  FLASH_READY: 42,
  /** PWR of the CH32V003: the clocks stop a moment after the core fell asleep (the standby, docs/PWR.md). */
  PWR_STANDBY: 43,
  /** DMA1: the flags of a finished transfer (HTIF, TCIF) are set, `dma.tc.delay` after it (Q7, docs/TIMING.md). */
  DMA_FLAG: 44,
} as const;
