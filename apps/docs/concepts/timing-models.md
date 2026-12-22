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
3. taken branches: the pipeline refill and the new fetch, which waits for a word the prefetcher is still reading;
4. data accesses: wait states by region (SRAM, flash, APB, AHB, core); an access to the memory the code runs from holds its bus for a while, so the prefetcher reads the next instruction later (code in SRAM that stores to SRAM, code in flash that reads constants from flash);
5. interrupts and exceptions: the latency by way of entry, the cost of hardware stacking, `mret`, and the wake-up from `wfi`; during the entry only the first word of the handler is fetched;
6. DMA: the time of a transfer, the delay from a request to the first transfer and from the last transfer to its flag.

The numbers of the CH32V003 come from measurements on two chips (four runs of the calibration firmware with the same results). About 4 of 5 measured sequences come out exactly as on the chip; the others differ by a cycle or two, mostly at the call from flash into SRAM and back.

The model is deliberately small. It grows only where a measurement on a real chip shows it must.

If you have a chip and a WCH-LinkE you can [measure the table of your chip](/guides/calibration) and use it instead of the built-in one. (The table of the other chips of the family is an estimate: see [Experimental: other chips](/concepts/experimental-chips).)

Because the time of a run depends on the table, the **fingerprint of the table** is stored in a session file: a recording is replayed with the table it was recorded with.

## Sleep is slow

The real chip does not wake up from `wfi` at once. It looks for a reason to wake up only at fixed moments after it fell asleep (the first after about 44 µs, then every 25 µs) and then needs another 21 µs to start. An interrupt that arrives during the sleep is therefore served **22 to 47 µs** later, instead of a fraction of a microsecond in a busy loop. The calibrated model does the same; the `instruction` model wakes up at once.

With interrupts disabled (`__disable_irq()`) **nothing wakes a `wfi`**, neither on the chip nor in the emulator. To check a flag and sleep without missing the interrupt in between, sleep with a WFE and `SEVONPEND`, as `wait_for` in `firmware/multi/multi.h` does.

An interrupt that arrives within 5 clock cycles of the moment the core falls asleep **hangs the chip until the next reset**; no other interrupt wakes it either (measured on two chips). With `SLEEPONEXIT` any interrupt that comes while the handler runs does the same. The calibrated model hangs as well and shows the warning `W-SLEEP-HANG`. Where an interrupt may come at any time, switch the watchdog on or wait in a loop.
