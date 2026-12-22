# CH32V003: where the chip differs from its documentation

Two CH32V003F4P6 boards were measured peripheral by peripheral in December 2026 (how: [Measuring a chip](/guides/measuring-a-chip)). In **94 points** the chip does something other than its documentation says, or something the documentation does not mention. They are listed here by peripheral, so that you can check your firmware against them, whether it runs on the emulator or on the chip.

**Documentation** means the reference manual of the CH32V003 (**TRM V1.3**), the manual of the core (**QingKe V2 manual V1.1**) and the datasheet of the CH32V003. Chapters are given as "TRM 10.4.6". A dash in the *Documentation* column means the documentation does not describe the case at all.

**How it was measured:** a probe firmware (in `firmware/probe_*` of the repository) prints the state of the peripheral step by step, with times counted in clock cycles; it ran on **both boards, twice on each**, and the four runs agreed unless a row says otherwise. The captures are in `calibration/<date>/`, the tests that compare the emulator with them line by line in `packages/core/test/*-chip.test.ts`.

**What the emulator does:** unless the *Emulator* column says otherwise, it does **what the chip does**. This holds for the CH32V003. The CH32V002 … CH32V007 have not been measured; where the emulator tells them apart, they keep the earlier model ([Experimental: other chips](/concepts/experimental-chips)).

The internal records of these points (with the probe line of each) are `docs/QUESTIONS.md` (items Q-029 to Q-038) and the peripheral documents in `docs/` of the repository.

[[toc]]

## DMA (TRM chapter 8) — 1 point

Measured with `firmware/dma_probe` on one board, two identical runs.

| # | Documentation | The chip | Emulator |
|---|---|---|---|
| 1 | TRM 8.2.1 (note), 8.2.2: `PADDR`, `MADDR`, `CNTR` and the bits `DIR`, `CIRC`, `PINC`, `MINC` can be written only while the channel is disabled. | Writes to `CNTR`, `PADDR` and `MADDR` with `EN` = 1 take effect for the following transfers. The bits of `CFGR` were not measured. | As the chip; writes to `CFGR` are accepted. |

## Timers TIM1 and TIM2 (TRM chapters 10, 11) — 7 points

Probes `firmware/probe_tim_a` and `probe_tim_b`.

| # | Documentation | The chip | Emulator |
|---|---|---|---|
| 2 | `ATRLR` resets to 0. | `ATRLR` resets to 0xFFFF. | As the chip. |
| 3 | TRM 10.4.6: `UG` clears `CNT`. | `UG` on a stopped counter loads the shadow registers and sets `UIF`, but leaves `CNT` as it was. | As the chip. |
| 4 | TRM 10.4.6: `CC1G` sets `CC1IF`. | On an output channel `CC1G` does not set `CC1IF`. | As the chip. |
| 5 | TRM 10.3.3: a forced output (`OCxM` = 100 / 101) is set by software, independent of the comparison. | With `CEN` = 0 a forced mode does not reach the pin. | As the chip. |
| 6 | TRM 10.4.18: without `OSSI` the output is disabled. | `OSSI` has no effect: with `MOE` = 0 the pins always show their idle levels. | As the chip. |
| 7 | TRM 10.4.1: `CAPLVL` puts the level into bit 16 of `CHxCVR`; a capture on both edges exists. | Bit 16 never showed a level (single edge, nor with `CC1P` = `CC1NP` = 1); the capture on both edges could not be switched on. | `CAPLVL` has no effect and gives a warning. |
| 8 | `LOCK` "can be written once after reset". | `LOCK` locks with the first write of `BDTR`, even when that write is 0. | As the chip. |

## USART1 on one chip (TRM chapter 12) — 8 points

Probes `firmware/probe_usart_a` and `probe_usart_b` (the receiver read its own transmit pin in half-duplex mode).

| # | Documentation | The chip | Emulator |
|---|---|---|---|
| 9 | TRM 12.10.1: the `CTS` flag is RW0, cleared by software. | Software cannot clear `CTS`; writing 0 **sets** it. Only a reset of the peripheral clears it. | As the chip. |
| 10 | TRM 12.2: an idle frame has 10 or 11 bits. | `IDLE` comes after 10 idle bits, also with a 9-bit word. | As the chip. |
| 11 | TRM 12.10.5: `LINEN` switches the break detection on. | `LBD` is set also without `LINEN`. | As the chip. |
| 12 | — | With `LINEN` the receiver ignores bytes until a break has come. | As the chip. |
| 13 | — | With an overrun (`ORE`) `FE` is not set; `PE` and `NE` are. | As the chip. |
| 14 | TRM 12.2: a break has 10 or 11 zeros. | A break with `LINEN` has 13 zeros. | As the chip. |
| 15 | — (no limit for `BRR`) | `BRR` below 16, also 0, transmits at the rate of 16. | As the chip. |
| 16 | — (no word about how a bit is decided) | When the three samples of a bit disagree, `NE` is set and the bit is **not** the majority. Code written for the majority vote of an STM32 behaves differently on a noisy line. | As the chip. |

## ADC (TRM chapter 9) — 12 points

Probes `firmware/probe_adc_a` and `probe_adc_b`. The raw codes differ between the boards by a few units; everything else agrees.

| # | Documentation | The chip | Emulator |
|---|---|---|---|
| 17 | TRM 9.3.1: only software clears `AWD`. | The next watched conversion inside the limits clears `AWD` too. | As the chip. |
| 18 | TRM 9.3.7: new thresholds apply from the next conversion; `WDHTR` resets to 0. | Thresholds changed during a conversion apply at once; `WDHTR` resets to 0x3FF. | As the chip. |
| 19 | TRM 9.3.2 (`AWDIE`): the watchdog interrupt stops the scan. | It does not stop the scan. | As the chip. |
| 20 | TRM 9.2.2.3: writing `ISQR` aborts the running conversion. | Writing `ISQR` does not abort it; writing an `RSQRx` does, even with the same value. | As the chip. |
| 21 | TRM 9.2.4 shows only an example with one channel. | `JDISCEN` always converts one channel at a time; `DISCNUM` does not apply to it. | As the chip. |
| 22 | TRM table 9-3: `DISCEN` with `CONT` does not exist. | `DISCEN` and `JDISCEN` step through the sequence also without `SCAN`; `DISCEN` with `CONT` converts one part and stops. | As the chip. |
| 23 | TRM: the description of the bit `ADC_ETRGINJ_RM` names PD3 / PC2. | Bit 17 of `AFIO_PCFR1` selects PD1 / PA2 for the injected trigger from a pin, as TRM table 9-2 says; the bit description is wrong. | As the chip. |
| 24 | TRM: `DLYR` delays the external trigger. | `DLYR` delays `JSWSTART` too, but not `SWSTART`. | As the chip. |
| 25 | — | `ADON` starts a conversion even when an external trigger is selected. | As the chip. |
| 26 | TRM 9.2.2.1 and the datasheet: wait `tSTAB` after `ADON`. | No waiting happens and the first result is right. | As the chip. |
| 27 | TRM register list: `CTLR1` resets to 0 (the bit description: `CALVOL` = 01); a calibration with `CALVOL` = 00 is "invalid". | `CALVOL` resets to 01. A calibration with `CALVOL` = 00 lowers every later result by about 100 codes. | As the chip, with a warning. |
| 28 | TRM: a timer triggers with its "CC1 event". | A timer triggers only through the output of its channel (`CCxE`, and `MOE` for TIM1). | As the chip. |

## GPIO, AFIO and EXTI (TRM chapters 6.4, 7) — 8 points

Probes `firmware/probe_gpio_a` and `probe_gpio_b`.

| # | Documentation | The chip | Emulator |
|---|---|---|---|
| 29 | TRM 7.2.5, 7.3.1.6: `LCKR` locks the configuration. | There is no lock: `LCKR` reads 0 and the configuration stays writable. | As the chip. |
| 30 | TRM table 7-8: `GPIOA_CFGLR` resets to 0x44444444. | It resets to 0x440; the bits of pins the port does not have cannot be written. | As the chip. |
| 31 | TRM 3.4.7 says nothing about the clock of EXTI. | EXTI does not need `AFIOEN`, and a reset of AFIO does not touch it. | As the chip. |
| 32 | TRM 7.3: access by words; for `INDR`, `OUTDR`, `BSHR`, `BCR` a 16-bit access is allowed. | A byte or half-word write is copied over the whole register; a 16-bit write overwrites the upper half too. | As the chip. |
| 33 | TRM 6.5.1.5: `SWIEVR` triggers an interrupt. | `SWIEVR` is a level: switching `INTENR` on while the bit stands sets the flag. | As the chip. |
| 34 | — | Changing `EXTICR`, the analog mode, `PA12_RM` or `AFIORST` makes an EXTI edge; a remap makes an edge on a timer input. | As the chip. |
| 35 | TRM 7.2.4 only recommends a remap. | Two peripherals on one pin are ORed. | As the chip. |
| 36 | TRM 14.2.1: NSS of a master with `SSOE` is 0 while it transmits. | NSS idles at 1 and stays 0 from the first transfer until `SPE` is cleared. | As the chip. |

## RCC, clocks, SysTick and MCO (TRM chapters 3, 6.5.4, 17) — 11 points

Probes `firmware/probe_rcc_a` and `probe_rcc_b` (the clock for HSE came from a timer of the same chip on PA1).

| # | Documentation | The chip | Emulator |
|---|---|---|---|
| 37 | TRM 3.4.5: `PWRRST` in `RCC_APB1PRSTR` resets the module. | It **stops the clocks of the whole chip**; only a reset (watchdog, NRST, power) brings it back. | As the chip, with a warning. |
| 38 | `AHBPCENR` resets to 0x14, `EXTEN_CTR` to 0xA00. | `AHBPCENR` resets to 4, `EXTEN_CTR` to 0x40. | As the chip. |
| 39 | TRM 3.2.2: a system reset resets all registers. | It does not reset `CNT` and `CMP` of the SysTick. | As the chip. |
| 40 | TRM 2.3: all peripherals run in sleep mode; TRM 3.4.6 (`SRAMEN`). | DMA stops while the core sleeps; `SRAMEN` changes nothing. | As the chip, with a warning. |
| 41 | TRM 3.4.1: `HSERDY` after 6 HSE cycles; `HSEBYP` only with `HSEON` = 0; `LSIRDY` and `HSERDY` disappear 3 and 6 cycles after switching off. | `HSERDY` comes after 24 576 HSI cycles (1.024 ms); `HSEBYP` can be written with `HSEON` = 1; both ready flags disappear at once. | As the chip. |
| 42 | TRM 3.4.3 does not say it. | A ready flag in `INTR` appears only when its interrupt is enabled at that moment. | As the chip. |
| 43 | TRM 3.3.6: a loss of HSE with `CSSON` brakes TIM1. | No brake. Without `CSSON`, `HSERDY` stays 1 after the loss. | As the chip. |
| 44 | TRM 3.3.5.1 forbids switching `SW` to a source that is not ready. | The switch happens by itself as soon as the source is ready. | As the chip. |
| 45 | — | Byte and half-word writes to the SysTick are lost. The SysTick interrupt is a level. | As the chip, with a warning. |
| 46 | — (a PLL) | The "PLL" is a frequency doubler, ready almost at once (`PLLRDY` 0.2 µs after `PLLON`, the frequency right from the start); on MCO it gives short pulses, not a 50 % duty cycle. | Ready time as the chip; on MCO a square wave of twice the frequency. |
| 47 | Bit 15 of `EXTEN_CTR` is reserved. | Once written 1, it survives every reset until power-off and locks the bits of the op-amp. | As the chip, with a warning. |

## FLASH and option bytes (TRM chapter 16, datasheet table 3-14) — 11 points

Probes `firmware/probe_flash_a` (four parts) and `probe_flash_b` (two parts). The option bytes were changed only within a safe range and set back to the factory values.

| # | Documentation | The chip | Emulator |
|---|---|---|---|
| 48 | TRM 16.4.2, 16.4.3: a wrong key, a byte or word write with `PG` or a write while locked is a bus error; TRM 16.4.5: a wrong key locks until reset. | None of them raises an exception. The lock after a wrong key holds for `KEYR` only, not for `MODEKEYR`. | As the chip. |
| 49 | TRM 16.3.5: `STRT` reads 1 until the operation ends. | `STRT` reads 1 for only about 0.8 µs. | As the chip. |
| 50 | Two steps, mode bit then `STRT`; the consequence of one write is not given. | `STRT` written together with a mode bit starts nothing, silently. | As the chip. |
| 51 | `ADDR` is write-only. | `ADDR` can be read, and a reset does not clear it. | As the chip. |
| 52 | — | Programming and erasing through the mirror at address 0 do nothing. | As the chip. |
| 53 | Datasheet: page erase and mass erase 2.4 to 3.1 ms; no time for a sector erase. | A 1 KB sector erase (`PER`) erases 16 pages one after another and takes 50 ms; a mass erase (`MER`) 3.38 ms; a 64-byte page erase 3.125 ms, just above 3.1 ms. | As the chip; in variation mode the times are drawn. |
| 54 | TRM 16.5.2: option bytes are programmed with `STRT`. | Programming the option bytes does not need `STRT`. | As the chip. |
| 55 | TRM 16.5, 16.5.4: option bytes load after a power-off. | They load at every system reset. `OBERR` stays until power-off. | As the chip. |
| 56 | TRM 16.5: `STANDBY_RST` polarity; TRM 3.4.9: `LPWRRSTF`. | `STANDBY_RST` = 0 means reset and 1 no reset, the opposite of TRM (the SDK header agrees with the chip). That reset leaves no flag in `RSTSCKR`, not even `LPWRRSTF`. | As the chip. |
| 57 | — | After power-on without the bootloader (`START_MODE` = 0) only `PORRSTF` is in `RSTSCKR`. | As the chip. |
| 58 | — | Clearing `FTER` during an erase **hangs the chip until a reset**, even from code in flash when it comes in one of the two instructions right behind `STRT`. Code in SRAM that touches the flash within 1 µs after `BSY` = 0 does the same. | As the chip: the core hangs, with a warning. |

## PWR, standby, AWU and watchdogs (TRM chapters 2, 4, 5, datasheet table 3-13) — 10 points

Probes `firmware/probe_pwr_a` and `probe_pwr_b` (four parts each).

| # | Documentation | The chip | Emulator |
|---|---|---|---|
| 59 | TRM table 2-1, 2.4.1: `SLEEPDEEP` with `PDDS` = 0 is an ordinary sleep. | `wfi` with `SLEEPDEEP` and without `PDDS` **resets the chip** at once, with no flag in `RSTSCKR`. Bit 1 of `USER` = 0 (the factory value; reserved in TRM, `OB_STOP_RST` in the SDK header) enables this reset. | As the chip. |
| 60 | TRM 2.3.3 lists the AWU event as a wake-up source of its own. | The AWU event alone does not wake the chip from standby: it has to pass EXTI line 9 and the core has to wait for it as in sleep. A line interrupt not enabled in the PFIC only restarts the clocks. | As the chip. |
| 61 | — | A flag already pending in `EXTI_INTFR` before falling asleep keeps the clocks from stopping. | As the chip. |
| 62 | Datasheet: wake-up from standby typically 200 µs. | 247 µs, at 48, 24 and 8 MHz alike. | As the chip. |
| 63 | TRM 4.3.3 (a note) says otherwise. | Standby does not reset `RLDR`. | As the chip. |
| 64 | TRM 4.2.1: start sequence without `0xAAAA`; a period of (`RLDR` + 1) units. | `0xCCCC` does not load `RLDR`: the IWDG counter starts from 0xFFF. Feed `0xAAAA` before `0xCCCC`. | As the chip. |
| 65 | TRM 4.3.4: `PVU` and `RVU` clear up to 5 LSI periods after a write. | They clear with the second LSI edge; `PSCR` reads the new value in the meantime. | As the chip. |
| 66 | TRM 5.2.1: the WWDG counter always runs. | With `WDGA` = 0 the counter stops. | As the chip. |
| 67 | — | Writing `WWDG_CTLR` does not reset the prescaler: the first unit after feeding is shorter. | As the chip. |
| 68 | — | The PWR registers need `PWREN`; a write without it is lost. (The ch32fun example `standby_btn` does not enable it.) | As the chip. |

## Core, exceptions, PFIC and debug module (QingKe V2 manual V1.1, TRM chapter 17) — 12 points

Probes `firmware/probe_core_a` and `probe_core_b` (in parts, with a cold start without the programmer).

| # | Documentation | The chip | Emulator |
|---|---|---|---|
| 69 | Manual 3.3: at most two levels of nesting; `GISR.NESTSTA` cannot have another value. | The NMI comes also with `MIE` = 0 and preempts interrupt and exception handlers, even as a third level; `GISR.NESTSTA` then reads 0x07. | As the chip. |
| 70 | — | An exception handler counts in `GISR` and `IACTR` (bit 3) as a running interrupt 3. | As the chip. |
| 71 | TRM 17: a lockup gives a software reset. | The lockup reset leaves **no flag in `RSTSCKR`**, only `LKUPRST` in `EXTEN_CTR`. Without `LKUPEN` the core just stops. | As the chip. |
| 72 | Manual chapter 7: `mscratch`, `mepc`, `mcause` reset to 0. | A reset does not clear them; after power-on they hold what the bootloader left. | As the chip. |
| 73 | RISC-V specification: other values of `rd` and `rs1` are other, reserved encodings. | `ecall`, `ebreak`, `mret` and `wfi` ignore the fields `rd` and `rs1`. | As the chip. |
| 74 | — | `mcause` holds only bit 31 and bits 7:0, `dpc` has no bit 0, `dcsr` cannot be written; writing a read-only CSR raises no exception. | As the chip. |
| 75 | Manual table 2-1: exception 1 (instruction access fault). | Exception 1 comes only in the regions without memory beyond the flash and the SRAM; elsewhere the core executes what it reads (peripheral registers, system flash, option bytes, 0 as an illegal instruction). Loads and stores in the same regions raise exceptions 5 and 7. | As the chip; code outside the flash and the SRAM gives a warning and is decoded without the side effects of a read. |
| 76 | Manual: 256 interrupts, each with a priority. | Only interrupts 2, 3, 12, 14 and 16 to 38 exist. `VTFIDR` has 6 bits per channel, `VTFADDRR` holds bits 31:28 and 19:1, and two channels with the same number jump to the bitwise OR of both addresses. | As the chip. |
| 77 | Manual 5.2: an event for WFE with `SEVONPEND`. | Every entry into a handler, interrupt or exception, sets the event for WFE. | As the chip. |
| 78 | — | After a write to `IRER`, to the threshold or to the enable bit in a peripheral, the handler can still start, up to 3 instructions later; after `MIE` is switched on the chip executes two more instructions before it takes a pending interrupt. | The order as the chip (a request already on its way is still taken); the counts of instructions not yet. |
| 79 | Manual 3.4 says nothing about `EABIEN`. | HPE: frame addresses in 0x2xxxxxxx are mirrored into the SRAM; an unaligned `sp` restores garbage; with `EABIEN` only 7 registers are saved. | As the chip, except an unaligned `sp`: the registers come back right and a warning is shown. |
| 80 | — | A byte or half-word write to `DMDATA0/1` is lost. | As the chip. |

## I2C1, SPI1 and USART between two chips (TRM chapters 12 to 14) — 14 points

Probes `firmware/probe_i2c`, `probe_spi` and `probe_link` on two wired boards (5.1 kΩ pull-ups on the I2C lines), both boards, two runs each. Between the runs only the rows that depend on the rise of a line, on the phase of the two clocks or on the limits of the rate tolerance differ.

| # | Documentation | The chip | Emulator |
|---|---|---|---|
| 81 | TRM gives no times for START, repeated START and STOP. | I2C: the high phase of SCL counts from the moment the master sees SCL high (`T_high` + 1); START, repeated START and STOP follow `T_low`. A 100 kHz period is 484 instead of 480 cycles. | As the chip; the rise of a line through the pull-up is not modelled, so edges come 2 to 4 cycles earlier. |
| 82 | `FREQ` 2 to 36 MHz. | I2C: `FREQ` only sets the data hold time (`floor(FREQ/4)` + 5 cycles) and works above 36 too. `CCR` = 0 means 4096; a high phase of 1 cycle stops the master. | As the chip. |
| 83 | `BUSY` changes also with `PE` = 0. | I2C: with `PE` = 0 `BUSY` does not change; with `PE` = 1 it follows the bus even without an own address. | As the chip. |
| 84 | `PE` = 0 clears the flags and releases the lines. | I2C: `PE` = 0 clears nothing and releases no line; the transfer continues after `PE` = 1. | As the chip. |
| 85 | `ADDR` is RW0; `CTLR1` bits 1 to 3; TRM 13.3 names a register `RTR` at 0x20. | I2C: writing 0 does not clear `ADDR`; `CTLR1` holds bit 4, not bits 1 to 3; there is no register at 0x20. | As the chip. |
| 86 | The block diagram shows a noise filter. | I2C: there is no input filter, a pulse of 1 cycle is an edge. | As the chip. |
| 87 | — | I2C: a slave transmitter with the `PEC` bit sends another byte than the PEC (0xBF instead of 0x94). | Sends the correct PEC. |
| 88 | Bit 7 of `CTLR1` is reserved; "MSB first only". | SPI: `LSBFIRST` (bit 7 of `CTLR1`) works and is kept. | As the chip. |
| 89 | — | SPI: a master drives SCK as soon as `MSTR` is set, without `SPE`; MOSI idles at 1; `RXONLY` and the single-wire receive of a master clock without a pause; the single-wire receive has no `BSY`. | As the chip. |
| 90 | — | SPI: a write to `CTLR1` while `MODF` stands does not set `SPE` or `MSTR`. | As the chip. |
| 91 | — | USART: synchronous reception without `LBCL` never completes a byte; it samples at the edges of CK and does not check the stop bit. | As the chip (see 93). |
| 92 | — | **Open.** SPI with DMA on both sides and in both directions doubles and drops bytes; a slave with no data written sends the rest of its shift register, which survives a reset of the peripheral. | Also doubles and drops bytes, but differently; the slave sends 0. |
| 93 | — | The receiver of a synchronous USART takes RX at the capturing edge of each pulse of its own CK and completes the word with its last bit. (In one of 36 cases the chip set `NE` in one of its runs.) | As the chip. |
| 94 | TRM: the clock security system switches to HSI and raises the NMI. | **Open.** With SYSCLK from the PLL fed by HSE, the chip hung once in ten losses of HSE, until the IWDG reset it; otherwise it switches to HSI with the NMI as TRM says (also with SYSCLK from HSE directly). | Always switches to HSI with the NMI. |

## Timing

Before these measurements the emulator's [timing model](/concepts/timing-models) took its numbers from measurements others had published and from estimates. The calibration firmware (four images, 2054 measurements per run) ran on both boards twice; **all four runs gave the same median in every measurement**. The numbers published by others (one flash word in 2 cycles at `LATENCY` 1, 1 cycle for a 16-bit ALU instruction, 1 cycle for a store to an APB peripheral) held. What the chip does beyond them:

- **The bus is occupied, not the instruction charged.** A load or store to the memory the code runs from delays the core only when the prefetcher needs the bus in that cycle; behind 16-bit instructions it hides, before a jump it costs nothing. A load from flash at `LATENCY` 1 stops the prefetch while it reads.
- **Prefetch.** A 16-bit jump in the second half of a word (address 4k + 2) that was reached sequentially costs one cycle more in flash at `LATENCY` 1. How much the prefetch saves behind a slow sequence is irregular (2 or 3 words).
- **Interrupt entry.** During the entry the core fetches only the first word of the handler.
- **Peripheral access.** A load from an AHB peripheral (RCC, the flash interface) costs 1 cycle, not 2 as estimated.
- **Exception entry.** It costs 4 cycles, and reading the vector table 4 more, as for an interrupt; an `ecall` costs nothing extra.
- **DMA.** A transfer starts 3 cycles after its request, writes its data 3 cycles after reading them, and `TCIF` comes 2 cycles after the data. A transfer does not delay the CPU, not even code running from SRAM. While the core sleeps, DMA stops (point 40).
- **Sleep.** The core leaves `wfi` only at fixed moments after falling asleep (the first after 1050 HSI cycles, then every 603) and needs 507 HSI cycles more: an interrupt is served 22 to 47 µs later (the datasheet's typical 30 µs lies in that range). An interrupt within 5 HCLK cycles of falling asleep hangs the core until a reset; with `SLEEPONEXIT` the window is the whole handler. With `MIE` = 0 nothing wakes a `wfi`. The emulator does all of this; its hang window is as wide as the chip's but lies 2 to 3 cycles later.

The emulator reproduces **1701 of the 2054** measurements exactly; the rest is listed below.

## Not measured / still open

- **Points 92 and 94** above.
- **The halted core:** what keeps running while a debugger halts the core (timers, DMA, watchdogs with `DBGMCU_CR`). Halting with the programmer restarted the chip or left it stopped, and the two boards disagreed. In the emulator the whole board stops.
- **MCO and the PLL fed by HSE above HCLK** (no wire for it), and anything with a crystal.
- **Hardware the measurement did not have:** RTS → CTS flow control and half duplex between two chips, SMBus as a protocol, IrDA and smartcard, real PVD thresholds, read protection of the flash, reset through NRST.
- **The CH32V002 … CH32V007:** not measured at all. Several points above may hold for them too; the emulator does not assume it.

## What the emulator still does differently

**Timing** (`packages/core/test/vectors/calibration-residuals.json` lists each of the 353 measurements with the reason):

| Group | Measurements | Emulator against the chip |
|---|---|---|
| a call from flash into SRAM and back | 293 | mostly a cycle slower, at 24 MHz with `LATENCY` 0 sometimes a cycle faster |
| prefetch behind a slow sequence | 14 | ±1 cycle |
| return from a handler in SRAM without HPE | 12 | a cycle faster |
| eight loads or stores from code in SRAM before a return | 9 | a cycle faster |
| a DMA polling loop that sees `TCIF` in another pass | 9 | 3 to 6 cycles faster |
| instructions behind the store that triggers an interrupt | 8 | one instruction fewer, or a cycle more |
| the data of a DMA transfer | 3 | 3 cycles earlier |
| the phase of an interrupt against a loop of 2-cycle instructions | 3 | 2 cycles earlier |
| return from a handler in flash at 4k + 2 with HPE | 2 | a cycle faster |

**Behaviour.** The tests that run each probe in the emulator list the lines that still differ, each with its reason. By group:

- **Timing of interrupts against instructions:** when exactly the core takes an interrupt after a write that enables or disables it (point 78), the instruction behind `SYSRESET`, the latency of a timer interrupt depending on where the handler lies in flash, DMA latencies of the USART and DMA reading from flash.
- **Analog and electrical:** the ADC converts ideally (no charging of the sampling capacitor, no memory of the previous channel, codes within a few units); a floating pin reads 0 where the chip keeps its charge; lines rise at once instead of through a pull-up; the slope of pins.
- **Clocks of the piece:** the LSI runs at 128 kHz (the two boards had about 117 and 123 kHz; set `clock.lsiHz` or use variations); the phase between the clocks of two chips; the switch of SYSCLK, which costs about 0.1 µs on the chip, is free.
- **Things the emulator does not have:** the bootloader and the factory data in the system flash, old values on the bus at addresses without a register, the shape of the PLL on MCO (point 46), HSE taken from a pin, IrDA and smartcard modes of the USART.
- **Rare or non-repeatable cases of the chip:** I2C after a NACK without `POS`, a short START and STOP within one high phase (the chip sets only `STOPF`, the emulator also `BERR`), `NOSTRETCH` underruns, the PEC of a slave transmitter (point 87), SPI with DMA both ways and the shift register of a slave (point 92), SPI slave reception during standby.
- **Deliberate:** code that overwrites the instruction right behind itself runs the new instruction (the chip runs the old one) and gets a warning; `ebreak` stops the board in the `dev` profile instead of raising exception 3; a halted core halts the whole board; the debug link keeps working after standby.
