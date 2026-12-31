// Registry of assumptions about undocumented / uncertain hardware behaviour,
// tolerant / strict mode and warning de-duplication (ZADANI.md §11).
// Every entry has a counterpart in docs/ASSUMPTIONS.md.

import type { StateArchive } from './snapshot/state';

export interface AssumptionInfo {
  readonly id: string;
  readonly title: string;
  /** ID of the hwcheck / CAL case that verifies it on hardware (ZADANI.md §5.11.3). */
  readonly hwCase: string;
  /** The result of the verification with a reference, or why it cannot be verified (docs/ASSUMPTIONS.md, M16). */
  readonly result: string;
}

const defs: readonly AssumptionInfo[] = [
  { id: 'A-001', title: 'Misaligned load/store raises exception 4/6', hwCase: 'HWCHECK.MISALIGNED', result: 'confirmed: measured on two CH32V003 2026-12-12 (docs/MERENI-2026-12-12.md)' },
  { id: 'A-002', title: 'mtval reads 0 (measured)', hwCase: 'HWCHECK.MTVAL', result: 'refuted and fixed: measured on two CH32V003 2026-12-12 (docs/MERENI-2026-12-12.md)' },
  { id: 'A-003', title: 'Unknown CSR read 0, fence.i is a no-op, c.slli/srli/srai with shamt[5]=1 are illegal (measured)', hwCase: 'HWCHECK.ILLEGAL', result: 'fence.i refuted and fixed, the rest confirmed: measured on two CH32V003 2026-12-12 (docs/MERENI-2026-12-12.md)' },
  { id: 'A-004', title: 'INTSYSCR holds bits 2:0 only (measured)', hwCase: 'HWCHECK.INTSYSCR', result: 'refuted and fixed: measured on two CH32V003 2026-12-12 (docs/MERENI-2026-12-12.md)' },
  { id: 'A-005', title: 'Timing model structure and values; SRAM writes visible to fetch at once', hwCase: 'CAL.*, COREPROBE (firmware/probe_core_a, probe_core_b)', result: 'structure extended by measurement with the approval of the requester 2026-12-13 (docs/ANALYZA-Q024.md) and 2026-12-19 (Q1 to Q8, docs/ukoly/U4-nalezy.md); fetch.sram.enter 1 by the decision of 2026-12-20 (table ch32v003 2.0.1): 1701 of the 2054 measurements of the final measurement agree, the rest is listed in test/vectors/calibration-residuals.json (Q-039); the rules Q1 to Q4 hold for the CH32V003 only (core.timingRules, decided 2026-12-20); SRAM writes visible to fetch measured 2026-12-18 (docs/CORE.md)' },
  { id: 'A-006', title: 'Access fault is precise (manual: imprecise asynchronous)', hwCase: 'HWCHECK.ACCESSFAULT', result: 'confirmed 2026-12-18: the access faults of the ranges busFaults are precise (docs/CORE.md b4, core-chip.test.ts)' },
  { id: 'A-007', title: 'Values of mimpid / mvendorid / mhartid', hwCase: 'HWCHECK.IDREGS', result: 'mimpid refuted and fixed, the rest confirmed: measured on two CH32V003 2026-12-12 (docs/MERENI-2026-12-12.md)' },
  { id: 'A-008', title: 'Read of an unmapped address returns 0, write is ignored; the CH32V003 raises the access fault 5 / 7 in the ranges core.measured.busFaults (docs/CORE.md)', hwCase: 'HWCHECK.UNMAPPED, COREPROBE (firmware/probe_core_a, probe_core_b)', result: 'confirmed 2026-12-12, extended and fixed 2026-12-18 (docs/CORE.md, core-chip.test.ts)' },
  { id: 'A-011', title: 'The whole board stands while it is stopped, whatever DBGMCU_CR says (timers, watchdogs)', hwCase: '—', result: 'convention of the emulator; what the chip does with a halted core could not be measured with minichlink (docs/CORE.md E4)' },
  { id: 'A-012', title: 'A stop of the board is a cut in the key of the stopping chip (§6.2, §7.2)', hwCase: '—', result: 'convention of the emulator (board.test.ts, causal-align.test.ts)' },
  { id: 'A-014', title: 'Stop reply signal of the sessions of chips that did not cause the stop (mode stop all sessions): SIGINT', hwCase: '—', result: 'gdb-multiarch verified (packages/gdb/test/gdb-multi.test.ts); VS Code and PlatformIO wait for the requester (Q-010)' },
  { id: 'A-013', title: 'Board time resolution 1 ns, floor rounding, ordering key', hwCase: '—', result: 'convention of the emulator (timebase.test.ts, scheduler.test.ts)' },
  { id: 'A-028', title: 'Variation ranges and nominal start-up times (HSI, HSE, LSI, PLL)', hwCase: 'RCCPROBE pll.*, val.lsi.*, val.hse.up* (measured)', result: 'measured 2026-12-16 (docs/RCC.md); the start-up of a crystal is not verifiable without hardware the requester does not have (Q-027)' },
  { id: 'A-021', title: 'mtvec: the core drops bits 9:2 of the base (measured); MODE1 interpretation', hwCase: 'HWCHECK.MTVEC', result: 'refuted and fixed: measured on two CH32V003 2026-12-12 (docs/MERENI-2026-12-12.md)' },
  { id: 'A-022', title: 'Debug CSRs (dcsr, dpc, dscratch0/1) accessed from M-mode', hwCase: 'HWCHECK.DEBUGCSR, COREPROBE (firmware/probe_core_a, probe_core_b)', result: 'measured and fixed 2026-12-18 (docs/CORE.md)' },
  { id: 'A-023', title: 'XW encodings and semantics (LLVM, not the manual)', hwCase: 'HWCHECK.XW', result: 'confirmed: measured on two CH32V003 2026-12-12 (docs/MERENI-2026-12-12.md)' },
  { id: 'A-031', title: 'RCC_CFGR0 reset value: 0x20 (HCLK 8 MHz) per ZADANI.md vs 0 (24 MHz) per TRM V1.3', hwCase: 'HWCHECK.RESET_STATE', result: 'confirmed: measured on two CH32V003 2026-12-12 (docs/MERENI-2026-12-12.md)' },
  { id: 'A-032', title: 'SysTick: CNTIF set by the tick that finds CNT == CMP, STRE period CMP+1, free prescaler, interrupt as a level', hwCase: 'RCCPROBE stk.*, div8.*, irq.* (measured)', result: 'measured and fixed 2026-12-16 (docs/RCC.md, rcc-chip.test.ts)' },
  { id: 'A-029', title: 'mret sets MPIE to 1 (standard RISC-V; manual silent)', hwCase: 'HWCHECK.MRET', result: 'confirmed: measured on two CH32V003 2026-12-12 (docs/MERENI-2026-12-12.md)' },
  { id: 'A-018', title: 'Emulated debug host acknowledges printf data after tens of cycles (a real programmer polls in ms)', hwCase: 'HWCHECK.DEBUGHOST, COREPROBE (firmware/probe_core_a, probe_core_b)', result: 'measured 2026-12-18: 1.5 to 4.4 ms (docs/CORE.md e1)' },
  { id: 'A-019', title: 'DMSTATUS_SENTINEL reads 0 with a debugger attached; without one it and DMDATA0/1 read one random word and ignore writes', hwCase: 'HWCHECK.SENTINEL', result: 'confirmed and fixed 2026-12-12 (docs/PROGRAMATOR.md, Q-025)' },
  { id: 'A-020', title: 'DMDATA0/1 survive a chip reset', hwCase: 'HWCHECK.DMDATA_RESET, COREPROBE (firmware/probe_core_a, probe_core_b)', result: 'confirmed 2026-12-18 (docs/CORE.md d5)' },
  { id: 'A-027', title: 'SRAM and registers after power-on and after chip reset', hwCase: 'HWCHECK.RESET_STATE, COREPROBE (firmware/probe_core_a, probe_core_b)', result: 'measured and fixed 2026-12-18 (docs/CORE.md d3, d6)' },
  { id: 'A-033', title: 'Debugger semantics: resume after ebreak skips it, halting a sleeping core keeps the sleep', hwCase: '—', result: 'convention of the emulator (debug-api.test.ts); ebreak on the chip measured 2026-12-18 (docs/CORE.md b3)' },
  { id: 'A-010', title: 'Input synchronizer GPIO → INDR and → EXTI flag, 2 cycles each, SWIEVR too (measured; the share of the output of the timer that makes the edge is estimated)', hwCase: 'CAL.SYNC.*, GPIOPROBE (firmware/probe_gpio_b)', result: 'measured 2026-12-16 (docs/GPIO.md, gpio-chip.test.ts)' },
  { id: 'A-034', title: 'HPE stacks interrupts and exceptions, N-44 and N-48 untouched; one hidden copy of mepc and mcause for nesting (measured)', hwCase: 'HWCHECK.HPE_FRAME, COREPROBE (firmware/probe_core_a, probe_core_b)', result: 'refuted and fixed 2026-12-12 and 2026-12-18 (docs/MERENI-2026-12-12.md, docs/CORE.md)' },
  { id: 'A-035', title: 'Priorities, threshold and nesting: preemption bit 7 with INESTEN, two levels, NMI/EXC fixed', hwCase: 'HWCHECK.NEST, COREPROBE (firmware/probe_core_a, probe_core_b)', result: 'confirmed 2026-12-12 and 2026-12-18 (docs/MERENI-2026-12-12.md, core-chip.test.ts)' },
  { id: 'A-036', title: 'EXTI: INTFR only with INTENR, EVENR gives an event, SWIEVR is a level, a setting that changes the level of a line is an edge; INTFR alone requests the interrupt, whatever INTENR says (measured)', hwCase: 'HWCHECK.EXTI, GPIOPROBE (firmware/probe_gpio_a, probe_gpio_b)', result: 'the request refuted and fixed 2026-12-12, the rest confirmed (docs/MERENI-2026-12-12.md, gpio-chip.test.ts)' },
  { id: 'A-037', title: 'Event register: SETEVENT / EXTI event / SEVONPEND; wfi as WFE consumes it; SLEEPONEXIT; nothing wakes a wfi with MIE = 0; the moments of the wake-up (wake.* parameters), from the standby a fixed time (wake.standby, A-046)', hwCase: 'HWCHECK.WFE, PWRPROBE wake.*, COREPROBE (firmware/probe_core_a, probe_core_b)', result: 'measured and fixed 2026-12-12 to 2026-12-18 (docs/PROGRAMATOR.md, sleep-chip.test.ts, pwr-chip.test.ts); the CH32V00x is not verifiable without hardware the requester does not have (Q-027)' },
  { id: 'A-017', title: 'USART receiver: start bit, samples 6, 7, 8 of 16, flags and IDLE as measured (also between two chips), the synchronous reception at the edges of the own CK as well; estimated: parity, ORE and M = 1 in the synchronous mode, the format or the rate changed within a received frame, the CH32V00x', hwCase: 'USARTPROBE (firmware/probe_usart_b)', result: 'measured 2026-12-16 and 2026-12-18 (usart-chip.test.ts, twoboard-link-chip.test.ts)' },
  { id: 'A-040', title: 'TIM1/TIM2: counter, delays, filter and outputs as measured; estimated: the share of the input synchronizer (2 cycles), the CH32V00x', hwCase: 'TIMPROBE (firmware/probe_tim_a, probe_tim_b)', result: 'measured 2026-12-16 (tim-chip.test.ts)' },
  { id: 'A-041', title: 'TIM1/TIM2: encoder, slave modes, break, LOCK and idle levels as measured; estimated: the delay of BKIN; CAPLVL has no effect', hwCase: 'TIMPROBE (firmware/probe_tim_b)', result: 'measured 2026-12-14 and 2026-12-16 (tim-chip.test.ts, dma-chip.test.ts)' },
  { id: 'A-024', title: 'ADC of the CH32V003 as measured (time, groups, triggers, calibration, watchdog); the converter itself is ideal: code = round(V / VDD · 1023)', hwCase: 'ADCPROBE (firmware/probe_adc_a, probe_adc_b)', result: 'measured 2026-12-16 (adc-chip.test.ts)' },
  { id: 'A-026', title: 'DMA: transfer time, CPU stall, registers and pulse requests as measured', hwCase: 'CAL.DMA.* (stage 3)', result: 'transfer time, registers and requests measured (dma-chip.test.ts); no CPU stall, the delay of a request (3) and of the flags (5) measured 2026-12-19 and modelled (Q6, Q7, docs/ukoly/U4-nalezy.md); the data of a transfer come 3 cycles later on the chip (not modelled)' },
  { id: 'A-025', title: 'FLASH: times, unlock sequences, the core stands while the flash works; CH32V003 measured (docs/FLASH.md), CH32V00x estimates', hwCase: 'FLASHPROBE (firmware/probe_flash_a)', result: 'measured 2026-12-17 (docs/FLASH.md, flash-chip.test.ts)' },
  { id: 'A-039', title: 'USART transmitter, rate generator, CK, CTS, RTS, LIN, half duplex and mute mode as measured; not emulated: IrDA, smart card', hwCase: 'USARTPROBE (firmware/probe_usart_a, probe_usart_b)', result: 'measured 2026-12-16 and 2026-12-18 (usart-chip.test.ts); the delay of the DMA request is dma.req.delay since 2026-12-19 (Q7), the USART rows dma.sr stay a known difference (docs/ukoly/U4-nalezy.md)' },
  { id: 'A-038', title: 'Interrupt entry / return timing (irq.* parameters) as measured by the calibration stages 2 and 4 (structure J3, J4)', hwCase: 'CAL.IRQ.*', result: 'structure extended by measurement 2026-12-13 (docs/ANALYZA-Q024.md J3, J4) and 2026-12-19 (Q1, Q3, Q4: the first word of the handler, exceptions like interrupts, docs/ukoly/U4-nalezy.md); the rest (the return from a handler in SRAM without HPE, the phase, Q5 b) is listed in test/vectors/calibration-residuals.json (Q-039)' },
  { id: 'A-030', title: 'Fetch outside the flash and the SRAM: the CH32V003 executes what a load reads there, only the ranges core.measured.busFaults raise exception 1 (docs/CORE.md)', hwCase: 'HWCHECK.FETCHFAULT, COREPROBE (firmware/probe_core_a, probe_core_b)', result: 'refuted and fixed 2026-12-18 (docs/CORE.md)' },
  { id: 'A-042', title: 'I2C1 as measured between two chips (CH32V003): SCL high period from the rise seen, START / STOP by T_low, data hold floor(FREQ/4) + 5, delayed release of a stretched SCL, BUSY always with PE, PE = 0 freezes, PEC, POS, LAST; no rise time of the lines', hwCase: 'I2CPROBE (firmware/probe_i2c, two boards)', result: 'measured 2026-12-18 between two boards (twoboard-i2c-chip.test.ts)' },
  { id: 'A-045', title: 'Option bytes (blok s inverzními kódy, načtení při resetu), ochrana proti zápisu, boot režim a systémová flash; STANDBY_RST polarita podle SDK, tovární OBR a STATR', hwCase: 'FLASHPROBE (firmware/probe_flash_b)', result: 'verified 2026-12-17 (docs/FLASH.md)' },
  { id: 'A-046', title: 'PWR, standby, AWU, PVD, IWDG and WWDG as measured on the CH32V003 (docs/PWR.md); derived: I2C and receivers over a standby, MCO, the hang window for an interrupt of a pin and the AWU (an event of a pin does not hang, measured); the CH32V00x keeps the former model', hwCase: 'PWRPROBE (firmware/probe_pwr_a, probe_pwr_b), LINKPROBE e3.* (firmware/probe_link part 5)', result: 'measured 2026-12-17 and 2026-12-18 (docs/PWR.md, pwr-chip.test.ts); the thresholds of the PVD and the current are not measurable with the supply of the programmer' },
  { id: 'A-047', title: 'MCO jako funkce času, CSS (selhání HSE z desky, NMI), HSERDY po 24 576 taktech HSI, zastavené hodiny čipu, LSI vynucené IWDG, variace HSE (frekvence, náběh)', hwCase: 'RCCPROBE hse.*, css.*, mco.*, pwrrst.* (measured; CSS with SYSCLK = HSE not)', result: 'measured 2026-12-16 and 2026-12-18 (docs/RCC.md, PRUZKUM-PERIFERII.md 9 E6); a crystal is not verifiable without hardware the requester does not have (Q-027)' },
  { id: 'A-048', title: 'Reverse debugging: input journal kept whole, a step back of a sleeping chip returns to the wfi it fell asleep with, later hit = larger chip index, silent replay delivers no output twice', hwCase: 'none (emulator function)', result: 'no hardware (a function of the emulator: reverse.test.ts, gdb-reverse.test.ts)' },
  { id: 'A-049', title: 'Packages: a GPIO that is not brought out is a pad of its own, GPIO bonded to one pin are one net, the debug interface is not disturbed by outputs on the SWIO pin', hwCase: 'HWCHECK.PACKAGE (M16, needs a CH32V003J4M6)', result: 'not verifiable without hardware the requester does not have (Q-027): needs a CH32V003J4M6' },
  { id: 'A-044', title: 'SPI1 as measured between two chips (CH32V003): word one cycle after the write, RXNE behind the last edge, SCK from MSTR, MOSI idle 1, MISO a cycle behind SCK, LSBFIRST, RXONLY and one-line receive clock on, slave CRC; not: the shift register of an unwritten slave, standby reception', hwCase: 'SPIPROBE (firmware/probe_spi, two boards)', result: 'measured 2026-12-18 between two boards (twoboard-spi-chip.test.ts)' },
  { id: 'A-050', title: 'Core V2C: misa 0x40801014 and marchid 0xDC68D843 derived, XW present, mul* legal and div* / rem* illegal', hwCase: 'HWCHECK.V2C (needs a CH32V00x)', result: 'not verifiable without hardware the requester does not have (Q-027): needs a CH32V00x' },
  { id: 'A-051', title: 'Timing of the core V2C: the V2A table of 2026-12-13 as estimates, mul = 1 cycle, flash latency 2 = 3 cycles per word; the rules Q1 to Q4 of the CH32V003 not taken over', hwCase: 'CAL.MUL.C32, CAL.FETCH.L2 (M24)', result: 'not verifiable without hardware the requester does not have (Q-027): needs a CH32V00x; the model of the final measurement of the CH32V003 holds for it only (decided 2026-12-20, Q-039), the V2C keeps the model and the values of 2026-12-13 (table ch32v00x 1.0.1)' },
  { id: 'A-052', title: 'ADC of the CH32V00x: round(V / VDD · 4095), (sampling + 12.5) ADC cycles, ADC_LP sampling times, channel 9 = OPA (0 V), ADON = 1 starts a conversion even when other bits change', hwCase: 'HWCHECK.ADC_V00X (needs a CH32V00x)', result: 'not verifiable without hardware the requester does not have (Q-027): needs a CH32V00x' },
  { id: 'A-053', title: 'Other registers of the CH32V00x: RCC / PWR / EXTEN reset values, flash latency 2, 256 B pages, BER32, WPR = 2 KB, ATRLR reset 0xFFFF; peripherals not emulated yet warn', hwCase: 'HWCHECK.V00X_REGS (needs a CH32V00x)', result: 'not verifiable without hardware the requester does not have (Q-027): needs a CH32V00x' },
  { id: 'A-054', title: 'A remapping to a pin the die does not have (CH32V002, CH32V004) and a reserved code keep the default mapping', hwCase: 'none (not on hardware)', result: 'no hardware (a pin the die does not have)' },
  { id: 'A-055', title: 'Touch key unit: the pad is an RC element, V = VDD · tCHG / (tCHG + τ) with τ = 30 cycles untouched, 90 touched; TKEY_DISCHG starts the conversion', hwCase: 'HWCHECK.TKEY (needs a CH32V006)', result: 'not verifiable without hardware the requester does not have (Q-027): needs a CH32V006' },
  { id: 'A-056', title: 'TIM3 (streamlined timer): counts HCLK, matches of CH1/CH2 trigger the ADC, CH3/CH4 request the DMA, no slave modes', hwCase: 'HWCHECK.TIM3 (needs a CH32V006)', result: 'not verifiable without hardware the requester does not have (Q-027): needs a CH32V006' },
  { id: 'A-057', title: 'OPA, CMP1 and CMP2 as ideal elements (PGA gain, follower or open loop, VBCMP, hysteresis ±24 mV); OPA of the CH32V003 (EXTEN_CTR) as a comparator measured', hwCase: 'HWCHECK.OPA (needs a CH32V006 / V007); ADCPROBE opa.* (firmware/probe_adc_b)', result: 'the OPA of the CH32V003 measured 2026-12-16 (adc-chip.test.ts); the CH32V00x is not verifiable without hardware the requester does not have (Q-027)' },
  { id: 'A-058', title: 'Flash writes of the debugger go straight into the array, only while the chip is halted; contents of the system flash', hwCase: 'none (convention of the emulator)', result: 'convention of the emulator (debug-api.test.ts, packages/gdb/test/session.test.ts)' },
  { id: 'A-059', title: 'Resistors and supply symbols without currents: a pull to the supply or the ground, a wire between two signals; no voltage dividers', hwCase: 'none (convention of the emulator)', result: 'convention of the emulator, agreed in Q-044 (wiring.test.ts)' },
  { id: 'A-060', title: 'An LED lights only while its anode is driven high and its cathode is driven low; its brightness is the part of the time', hwCase: 'none (convention of the emulator)', result: 'convention of the emulator, agreed in Q-044 (wiring.test.ts)' },
  { id: 'A-061', title: 'WS2812 strip: a high level up to 550 ns is 0, from 580 ns 1; the colours change after 50 µs; DOUT 300 ns behind DIN for the whole strip, pulses not reshaped', hwCase: 'none (no strip was measured)', result: 'not verified on a strip; the datasheets of 2013, 2016 and V6 (ws2812.test.ts); the LEDs the driver of ch32fun leaves out agree with a report from a real chip (cnlohr/ch32fun issue 236)' },
  { id: 'A-062', title: 'Seven-segment displays: every segment lights like an LED (A-060); buzzer: a passive one plays the frequency it gets, an active one its own tone while it has a voltage the right way round; the last 50 ms decide', hwCase: 'none (convention of the emulator)', result: 'convention of the emulator, agreed in F15 (observers.test.ts)' },
  { id: 'A-063', title: 'Rotary encoder: a detent is 2 or 4 edges spread evenly over its time, clockwise A closes first; bounces are 2 to 8 more changes within the given time, drawn from the seed', hwCase: 'none (convention of the emulator)', result: 'convention of the emulator, agreed in F15 (encoder.test.ts)' },
  { id: 'A-064', title: 'DS18B20: a write slot is sampled after 30 µs, a 0 is held for 30 µs, presence after 30 µs for 120 µs; the longest conversion times; alarm registers 75 and 70 at the start', hwCase: 'none (no sensor was measured)', result: 'not verified on a sensor; the datasheets of Dallas (2002) and UMW (onewire.test.ts)' },
  { id: 'A-065', title: 'Serial monitor: 8N1, every bit read in its middle, a frame with a wrong stop bit is U+FFFD, no pauses between the characters that are sent, an exact clock', hwCase: 'none (convention of the emulator)', result: 'convention of the emulator, agreed in F16 (serial-monitor.test.ts)' },
  { id: 'A-009', title: 'Target description of the RV32E for GDB (16 registers)', hwCase: 'none (GDB only)', result: 'no chip involved: gdb-multiarch 17.1 verified (packages/gdb/test/gdb-batch.test.ts); other clients by hand (Q-007)' },
  { id: 'A-015', title: 'A floating input reads 0 (the level it had stays), an alternate function without a peripheral floats', hwCase: 'GPIOPROBE val.float.*, val.pull.* (firmware/probe_gpio_b)', result: 'measured 2026-12-16 (docs/GPIO.md, gpio-chip.test.ts); the charge a pin keeps is not emulated (decision P7 a)' },
  { id: 'A-016', title: 'Short of two strong drivers: a warning, the net reads low', hwCase: 'none (a short would harm the chips)', result: 'not tried on purpose: a short could damage the chips (rule of the drivers, docs/PRUZKUM-PERIFERII.md 9); the emulator: nets.test.ts, gpio.test.ts' },
  { id: 'A-043', title: 'I2C / SPI device models: hold time, reaction 1 ns, 24C02 write committed at STOP, SSD1306 subset (no scrolling)', hwCase: 'HWCHECK.I2C_DEVICES (M16)', result: 'not verifiable without hardware the requester does not have (Q-027): needs a 24C02 and an SSD1306' },
];

export const ASSUMPTIONS: ReadonlyMap<string, AssumptionInfo> = new Map(defs.map((d) => [d.id, d]));

/** One de-duplicated warning (ZADANI.md §11): repeated occurrences only bump `count`. */
export interface WarningRecord {
  /** Assumption ID (A-nnn) or a plain warning identifier. */
  readonly id: string;
  readonly chipId: string | undefined;
  readonly pc: number | undefined;
  /** What the warning is about when the place in the program does not tell it apart (a pin, a net: the rules of the board, §6.10). */
  readonly subject?: string;
  readonly message: string;
  /** Board time (ns) of the first occurrence, or −1 when the log has no clock. */
  readonly timeNs: number;
  /** About what was loaded or configured, not about something the board did at a time: shown at once (`warnLoad`). */
  readonly atLoad?: true;
  count: number;
}

function keyOf(r: { readonly id: string; readonly chipId: string | undefined; readonly pc: number | undefined; readonly subject?: string }): string {
  return `${r.id}|${r.chipId ?? ''}|${r.subject !== undefined ? `#${r.subject}` : (r.pc ?? '')}`;
}

/**
 * Per-instance warning log with de-duplication by (id, chipId, pc).
 * `onNew` fires for the first occurrence only; counters keep growing silently.
 */
export class WarningLog {
  private readonly byKey = new Map<string, WarningRecord>();
  readonly records: WarningRecord[] = [];
  onNew: ((record: WarningRecord) => void) | null = null;
  /** Board time of the owning chip (ns); set by the Machine, used for the time stamp of new records. */
  clock: (() => number) | null = null;

  private lastId = '';
  private lastChip: string | undefined;
  private lastPc: number | undefined;
  private last: WarningRecord | null = null;

  warn(id: string, message: string, chipId?: string, pc?: number): void {
    // Repeated warnings of one instruction (a polling loop) take this cheap path: no key string is built.
    const last = this.last;
    if (last !== null && id === this.lastId && chipId === this.lastChip && pc === this.lastPc) {
      last.count++;
      return;
    }
    const key = keyOf({ id, chipId, pc });
    const existing = this.byKey.get(key);
    if (existing) {
      existing.count++;
      this.last = existing;
      this.lastId = id;
      this.lastChip = chipId;
      this.lastPc = pc;
      return;
    }
    const rec: WarningRecord = { id, chipId, pc, message, timeNs: this.clock ? this.clock() : -1, count: 1 };
    this.last = rec;
    this.lastId = id;
    this.lastChip = chipId;
    this.lastPc = pc;
    this.byKey.set(key, rec);
    this.records.push(rec);
    this.shapeCache = null;
    this.onNew?.(rec);
  }

  private shapeCache: readonly WarningRecord[] | null = null;

  /**
   * The log for a snapshot of a board (a rollback must not leave the counts of the undone run, §7.2): the records, shared by the
   * snapshots between which no new one came; their counts are part of the packed state (`visitCounts`).
   */
  shape(): readonly WarningRecord[] {
    return (this.shapeCache ??= this.saveState());
  }

  /** Counts of the records. A load needs the records of the snapshot: `restoreShape` first. */
  visitCounts(a: StateArchive): void {
    const counts = a.list('warningCounts', a.loading ? [] : this.records.map((r) => r.count));
    if (a.loading) counts.forEach((n, i) => (this.records[i]!.count = n));
  }

  restoreShape(shape: readonly WarningRecord[]): void {
    if (shape === this.shapeCache) return;
    this.loadState(shape);
    this.shapeCache = shape;
  }

  /** Readable copy of the log. */
  saveState(): WarningRecord[] {
    return this.records.map((r) => ({ ...r }));
  }

  loadState(records: readonly WarningRecord[]): void {
    this.clear();
    for (const r of records) {
      const rec = { ...r };
      this.records.push(rec);
      this.byKey.set(keyOf(rec), rec);
    }
  }

  /**
   * A warning about what was loaded or configured (a firmware image, a timing table): it is true before the board has run, so the
   * board shows it at once instead of waiting for the confirmed time to pass it (§6.5 holds back outputs of the run, this is none).
   * Every distinct message is an entry of its own (a later image does not hide behind the message of an earlier one).
   */
  warnLoad(id: string, message: string, chipId?: string): void {
    this.warnAbout(message, id, message, chipId, undefined, true);
  }

  /** A warning about `subject`: de-duplicated by (id, chipId, subject), whatever instruction caused it; `pc` is the first one. */
  warnAbout(subject: string, id: string, message: string, chipId?: string, pc?: number, atLoad?: true): void {
    const existing = this.byKey.get(keyOf({ id, chipId, pc, subject }));
    if (existing) {
      existing.count++;
      return;
    }
    const rec: WarningRecord = { id, chipId, pc, subject, message, timeNs: this.clock ? this.clock() : -1, count: 1, ...(atLoad ? { atLoad } : {}) };
    this.byKey.set(keyOf(rec), rec);
    this.records.push(rec);
    this.shapeCache = null;
    this.onNew?.(rec);
  }

  clear(): void {
    this.last = null;
    this.byKey.clear();
    this.records.length = 0;
    this.shapeCache = null;
  }
}
