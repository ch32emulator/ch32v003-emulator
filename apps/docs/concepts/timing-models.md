# Timing models

The emulator has two models of how long instructions take.

| Model | Cost | Use |
|---|---|---|
| `instruction` | 1 cycle per instruction | the fastest; simple series of runs |
| `calibrated` (default) | a model of the real core, driven by a table | code whose behaviour depends on how fast the CPU is |

## What the models change, and what they do not

Peripherals (SysTick, timers, USART, …) count time on their own, independently of the CPU model. A firmware paced by SysTick or a timer, such as `Delay_Ms`, behaves the same in both models: <EmuOutput name="blinkPeriodMs" /> ms per blink in lesson 1 either way, and the main loop of lesson 2 runs once every <EmuOutput name="hitIntervalMs" /> ms of board time.

The CPU model matters for code that depends on how many instructions fit into some time: a delay loop counted in instructions, a software-timed protocol, a race between an interrupt and the main loop, the latency of an interrupt handler. The goal for those is to be within a few per cent of the real chip, not exact to the cycle.

## The calibrated model

The structure of the model is in the code and all the **numbers are in a table** (`ch32v003.timing.json`), each with its source: `measured` on a real chip, `published` (from measurements others have published) or `estimate`. The model covers:

1. the cycles of an instruction by its class (ALU, load, store, branch taken or not, …), separately for 16-bit and 32-bit forms;
2. instruction fetch: the width of the bus, the wait states of the flash (`FLASH->ACTLR`) and a prefetch buffer;
3. taken branches: the pipeline refill and the new fetch;
4. data accesses: wait states by region (SRAM, flash, APB, AHB, core);
5. interrupts: the latency by way of entry, the cost of hardware stacking, `mret`, and the wake-up from `wfi`.

The model is deliberately small. It grows only where a measurement on a real chip shows it must.

The CH32V002 … CH32V007 have their own table (`ch32v00x.timing.json`). If you have a chip and a WCH-LinkE you can [measure the table of your chip](/guides/calibration) and use it instead of the built-in one.

Because the time of a run depends on the table, the **fingerprint of the table** is stored in a session file: a recording is replayed with the table it was recorded with.
