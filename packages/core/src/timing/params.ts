// Identifiers of the timing parameters known to the model (ZADANI.md §5.11.2).
// The numbers live ONLY in tables/ch32v003.timing.json; this file lists the IDs
// the model structure uses. An unknown or missing ID in a table is an error.

export interface ParamInfo {
  readonly id: string;
  readonly doc: string;
  /** Only a table of this core has the parameter (`header.core`, ZADANI.md §5.11.6); a table of another core must not have it. */
  readonly core?: string;
  /** A table measured before the model had the parameter is still good: it takes the value of the shipped table (`withShippedDefaults`). */
  readonly optional?: true;
}

const p = (id: string, doc: string): ParamInfo => ({ id, doc });
const v2c = (id: string, doc: string): ParamInfo => ({ id, doc, core: 'V2C' });

export const TIMING_PARAMS: readonly ParamInfo[] = [
  // §5.11.1 bod 1: execution cycles by operation class and instruction form
  p('exec.alu.c16', 'ALU operation, 16-bit (compressed) form'),
  p('exec.alu.c32', 'ALU operation, 32-bit form'),
  p('exec.shift.c16', 'shift, 16-bit form'),
  p('exec.shift.c32', 'shift, 32-bit form'),
  p('exec.upper.c16', 'lui/auipc, 16-bit form (c.lui)'),
  p('exec.upper.c32', 'lui/auipc, 32-bit form'),
  p('exec.branch.nt.c16', 'conditional branch not taken, 16-bit form'),
  p('exec.branch.nt.c32', 'conditional branch not taken, 32-bit form'),
  p('exec.branch.t.c16', 'conditional branch taken (without pipeline refill), 16-bit form'),
  p('exec.branch.t.c32', 'conditional branch taken (without pipeline refill), 32-bit form'),
  p('exec.jal.c16', 'jal (c.j / c.jal), 16-bit form, without pipeline refill'),
  p('exec.jal.c32', 'jal, 32-bit form, without pipeline refill'),
  p('exec.jalr.c16', 'jalr (c.jr / c.jalr), 16-bit form, without pipeline refill'),
  p('exec.jalr.c32', 'jalr, 32-bit form, without pipeline refill'),
  p('exec.load.c16', 'load, 16-bit form, without data-access wait states'),
  p('exec.load.c32', 'load, 32-bit form, without data-access wait states'),
  p('exec.store.c16', 'store, 16-bit form, without data-access wait states'),
  p('exec.store.c32', 'store, 32-bit form, without data-access wait states'),
  p('exec.csr.c32', 'CSR instruction'),
  p('exec.mret.c32', 'mret, without pipeline refill'),
  p('exec.fence.c32', 'fence'),
  p('exec.wfi.c32', 'wfi'),
  // §5.11.1 bod 2: instruction fetch (propustnost, předvýběr)
  p('fetch.flash.word.l0', 'cycles per 32-bit word delivered from flash, FLASH_ACTLR.LATENCY = 0'),
  p('fetch.flash.word.l1', 'cycles per 32-bit word delivered from flash, FLASH_ACTLR.LATENCY = 1'),
  p('fetch.sram.word', 'cycles per 32-bit word delivered from SRAM'),
  p('fetch.depth', 'prefetch buffer depth in 32-bit words (1..4)'),
  p('fetch.sram.enter', 'extra cycles of a jump from code in flash to a target in SRAM (jalr; measured 2026-12-12, ANALYZA-Q024 J1)'),
  // §5.11.1 bod 4: data accesses, extra cycles beyond the instruction itself
  p('data.sram.load', 'extra cycles of a load from SRAM'),
  p('data.sram.store', 'extra cycles of a store to SRAM'),
  // Q1 (format 3, 2026-12-19): a data access to the memory the code runs from holds its bus so many cycles; the prefetcher waits (not the instruction itself).
  // A core without the rule (`core.timingRules.busData` false: CH32V00x) keeps the meaning of format 2 (J2): extra cycles per code word the instruction starts
  p('data.sram.load.same', 'cycles for which a load from SRAM by code in SRAM holds the bus of the SRAM (the prefetcher waits)'),
  p('data.sram.store.same', 'cycles for which a store to SRAM by code in SRAM holds the bus of the SRAM (the prefetcher waits)'),
  p('data.flash.load.same.l0', 'cycles for which a load from flash by code in flash holds the flash, LATENCY = 0 (the prefetcher waits)'),
  p('data.flash.load.same.l1', 'cycles for which a load from flash by code in flash holds the flash, LATENCY = 1 (the prefetcher waits)'),
  p('data.flash.load.l0', 'extra cycles of a load from flash, LATENCY = 0'),
  p('data.flash.load.l1', 'extra cycles of a load from flash, LATENCY = 1'),
  p('data.apb.load', 'extra cycles of a load from APB1/APB2 peripherals'),
  p('data.apb.store', 'extra cycles of a store to APB1/APB2 peripherals'),
  p('data.ahb.load', 'extra cycles of a load from AHB peripherals (RCC, FLASH, DMA, EXTEN)'),
  p('data.ahb.store', 'extra cycles of a store to AHB peripherals'),
  p('data.core.load', 'extra cycles of a load from PFIC / SysTick'),
  p('data.core.store', 'extra cycles of a store to PFIC / SysTick'),
  p('data.debug.load', 'extra cycles of a load from the debug module registers'),
  p('data.debug.store', 'extra cycles of a store to the debug module registers'),
  // §5.11.1 bod 3: control transfers
  p('ctrl.trap', 'cycles of the entry into a synchronous exception (illegal instruction, fault, ecall, ebreak), without the vector read and HPE; it enters like an interrupt (Q4): + max(irq.entry.vector.abs, irq.hpe.push), the first word of the handler comes meanwhile (a core without the rule Q4, CH32V00x: charged after the entry, + irq.hpe.push)'),
  // §5.11.1 bod 6: inputs (A-010)
  p('sync.gpio.indr', 'cycles between a change of the level on a pin and its visibility in GPIOx_INDR (input synchronizer)'),
  p('ctrl.flush', 'extra cycles of every taken branch / jal / jalr / mret (pipeline refill); the new stream waits for a word the prefetcher is reading (Q2, the CH32V003)'),
  // §5.11.1 bod 5: interrupts (M6)
  p('irq.entry.base', 'cycles from taking an interrupt to the first instruction of the handler (every entry mode), without vector read and HPE; the fetch of the handler runs meanwhile (ANALYZA-Q024 J3)'),
  p('irq.entry.vector.abs', 'extra cycles when the vector table holds absolute addresses (mtvec MODE1 = 1): the table read'),
  p('irq.entry.vtf', 'extra cycles of an interrupt entered through a VTF channel'),
  p('irq.hpe.push', 'cycles of the hardware prologue (HPE stacking of 10 registers); it overlaps the vector read (ANALYZA-Q024 J3)'),
  p('irq.hpe.pop', 'extra cycles of the hardware epilogue (HPE restore of 10 registers) in mret'),
  p('irq.pend.delay', 'cycles from an interrupt request (a flag of a peripheral, a write to PFIC) until the core can take it (ANALYZA-Q024 J4)'),
  p('irq.wake', 'cycles from the end of the wake-up (`wake.start`) to the first action of the core after wfi'),
  // Sleep (A-037, measured 2026-12-12, docs/PROGRAMATOR.md): the core looks for a wake-up condition only at fixed moments. In cycles of the HSI, not of HCLK.
  p('wake.hang', 'HCLK cycles after falling asleep in which a wake-up condition hangs the core (until a reset)'),
  p('wake.near', 'HSI cycles after falling asleep in which a wake-up condition still ends the sleep early'),
  p('wake.near.start', 'HSI cycles from falling asleep until the core runs again after such an early end'),
  p('wake.first', 'HSI cycles from falling asleep to the first moment at which the core looks for a wake-up condition'),
  p('wake.period', 'HSI cycles between two such moments'),
  p('wake.start', 'HSI cycles from the moment that found a wake-up condition until the core runs again'),
  // Standby of the CH32V003 (P18 a, measured 2026-12-17, docs/PWR.md): no grid of moments, always the same time
  { id: 'wake.standby', doc: 'HSI cycles from the request that wakes the chip from the standby until the core runs again', core: 'V2A', optional: true },
  // §5.11.1 bod 6: inputs (M6)
  p('sync.exti', 'cycles between a change of the level on a pin and the setting of the EXTI flag'),
  // §5.11.1 bod 7: DMA (M12, A-026)
  p('dma.transfer', 'HCLK cycles of one DMA transfer of a data unit (read of the source and write of the destination on the bus)'),
  p('dma.cpu.stall', 'cycles by which an access of the CPU to SRAM (data, or code fetched from SRAM) is delayed per DMA transfer; other accesses are not delayed (ANALYZA-Q024 J5)'),
  p('dma.req.delay', 'HCLK cycles from a request of a peripheral (a pulse), or from the enable of a memory-to-memory channel, to its first transfer (Q7)'),
  p('dma.tc.delay', 'HCLK cycles from a transfer to the setting of its flags HTIF / TCIF (Q7)'),
  // Core V2C of CH32V00x (M21): Zmmul and the third flash latency (RM CH32V00x 18.3.1: LATENCY = 10 for SYSCLK above 24 MHz)
  v2c('exec.mul.c32', 'mul / mulh / mulhsu / mulhu (Zmmul), 32-bit form: cycles of the instruction itself'),
  v2c('fetch.flash.word.l2', 'cycles per 32-bit word delivered from flash, FLASH_ACTLR.LATENCY = 2'),
  v2c('data.flash.load.l2', 'extra cycles of a load from flash, LATENCY = 2'),
  v2c('data.flash.load.same.l2', 'cycles for which a load from flash by code in flash holds the flash, LATENCY = 2 (the prefetcher waits)'),
];

export const TIMING_PARAM_IDS: ReadonlySet<string> = new Set(TIMING_PARAMS.map((x) => x.id));

/** The parameters a table of `core` has: the common ones and those of its core. */
export function paramsOfCore(core: string): ReadonlySet<string> {
  return new Set(TIMING_PARAMS.filter((x) => x.core === undefined || x.core === core).map((x) => x.id));
}
