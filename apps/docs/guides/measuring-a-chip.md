# Measuring a chip and carrying it into the emulator

The CH32V003 in this emulator behaves like the real chip because two boards were measured, peripheral by peripheral, and every difference was carried into the code. The same method found **94 points where the chip does not do what its reference manual or the manual of its core says** ([the list](/reference/chip-vs-documentation)) and brought the timing model from 1425 to 1701 of 2054 measured sequences. This page describes the method, so that whoever measures the next chip (a CH32V006, say) can start from it instead of from nothing. Everything it names is in the repository.

If you only want the timing table of your own chip, one command does it: see [Calibrating the timing with your chip](/guides/calibration).

## What you need

- **Two boards** with the chip and **two WCH-LinkE** programmers. Two pieces show what varies between pieces (on the CH32V003 only analog values, clock frequencies and factory data did), and two wired boards are needed for everything between chips.
- `minichlink` from [ch32fun](https://github.com/cnlohr/ch32fun) and a RISC-V GCC to build the probes (`firmware/build.sh`, Linux or WSL).
- This repository with `pnpm install` done.
- Time: on the CH32V003 a peripheral took one to four hours from an approved list of questions to a corrected emulator; the two-board part about a day.

## The loop, one peripheral at a time

Finding differences by chance is expensive: each one costs its own round of probe, tests, format versions and merge. Going through one peripheral completely finds them together. For every peripheral (or a few neighbours) the same steps:

1. **List the questions.** Everything the reference manual does not say, says vaguely or contradicts; the assumptions the emulator makes about the peripheral; the places where it guessed from the STM32F1 with the same registers. For each question write down what the emulator does today and how the chip would show the answer. Add a short list of where you **expect** a difference. Decide the scope before measuring (for example: which modes need hardware you do not have).
2. **Write a probe that discriminates.** Each case must have a result that separates the possible explanations, not just "passes / fails". A case that looks at something static needs a variant where the peripheral runs (a timer does not recompute its outputs while stopped, so the first TIM probe saw nothing).
3. **Measure on both boards, twice on each.** Keep the captures in `calibration/<date>/probe-<peripheral>-<UID>.log`. Accept a result only when the four runs agree, apart from values that belong to the piece (analog values, clock frequencies, the UID).
4. **Compare line by line.** A test runs the same probe image in the emulator and compares its output with the captures. Every line that still differs is listed **with its reason**; anything else is a failure.
5. **Change the emulator once** for the peripheral, following the chip, and only for the chip that was measured.
6. **Write down where the chip differs from the documentation**, with the chapter, what the chip does, how it was measured and what the program should take care of.

Timing of the CPU is handled separately (below): differences in cycles found by the peripheral probes are only recorded until the timing model is revisited.

## Writing a probe

A probe is a firmware `firmware/probe_<peripheral>_a` (and `_b`, or parts `_a1` … when it does not fit the flash or needs a reset in the middle). Start from an existing one, for example `firmware/probe_tim_a`.

- **Output:** one line per result, `<PREFIX> <case> <values>` (`TIMPROBE`, `ADCPROBE`, `COREPROBE` …), a header with `uid=` and an end line `<PREFIX>.END`. Values are numbers or traces (the value of a register in consecutive cycles). Lines starting with `val.` are values that may differ between pieces; the test compares them with a tolerance.
- **Times are counted in cycles by a counter** (SysTick, a second timer, a timer capture through DMA), never by the moment of a printout. `firmware/probe_common/probe.h` generates a sequence of writes, waits and reads as 32-bit instructions into SRAM and runs it from there: its timing is exact to the cycle and independent of the compiler and the flash.
- **No case may continue across the printout of a line**: the result would depend on the speed of the terminal.
- **Pins:** drive only free pins, and drive an input from an output on the same pin (a GPIO or another channel or timer whose edges are known to the cycle). Never drive SWIO (PD1) or NRST (PD7).
- **Run it in the emulator first**, then on the chip. Try short experiments before writing the final probe. When the chip and the emulator disagree, check the probe first: on the CH32V003 three of the first four "differences" of the core were bugs of the probe.

Shared parts in `firmware/probe_common/`:

| File | What for |
|---|---|
| `probe.h` | compact output, cycle-exact sequences in SRAM |
| `steps.h` | cases written as lists of steps, exact waits, scans of a parameter |
| `usart.h`, `adc.h`, `gpio.h`, `rcc.h`, `flash.h`, `pwr.h`, `core.h` | parts of one peripheral's probes (aligning to the phase of the ADC clock, reading a pin through the ADC, a harness for core tests) |
| `startup_*.S` | own startup code: captures the registers at the first instruction after a reset; the last 192 bytes of SRAM survive a reset and keep results |
| `bench.py` | loads an image (padded to the whole flash, so every upload erases the mark of a previous probe), captures the lines up to the end line, ends the terminal cleanly; the programmer is always chosen by its serial number |
| `twoboard.sh` | one image on both boards at once |
| `link.h` | two-board probes: the role from the UID, a handshake, the ratio of the clocks, a recorder of edges on the wires |

Build with `firmware/build.sh probe_<peripheral>_a`, convert the ELF to a binary (`riscv64-unknown-elf-objcopy -O binary`; `minichlink` does not load ELF files) and run:

```bash
python3 firmware/probe_common/bench.py <programmer serial> probe.bin calibration/<date>/probe-<peripheral>-a-<UID>.log --end <PREFIX>.END --prefix <PREFIX>
```

## The test against the chip

`packages/core/test/<peripheral>-chip.test.ts` (start from `tim-chip.test.ts`): `firmwareBoard` from `test/helpers/firmwareUtil.ts` runs the prebuilt image until the end line, the lines are compared with every captured run, and two tables name what may differ:

- `DIFFERENT`: the line differs; the test keeps the exact value of the emulator and the reason, so a later change of the model shows which line moved.
- `NOT_EMULATED`: lines the emulator does not imitate by design (analog details, the charge of a floating pin, the bootloader).

The two-board tests use `test/helpers/twoboard.ts`: `runTwo` runs one image on two chips with the clock ratio of the real boards, `chipRuns` reads the captures, and `compare` takes rules per line: `rise` (by the rise of a line through a pull-up and a cycle of clock phase), `near:n` (each number within ±n), `any` (not compared, only for cases the chip itself does not repeat, or for physics the emulator does not model).

## Timing of the CPU

The timing model is measured with the **calibration firmware**, not with probes: four images measure cycles of instruction sequences, interrupt and exception entries, DMA and the cases that decide the structure of the model; `pnpm emu calibrate` loads them, imports the log into a table and validates the table in the emulator ([the guide](/guides/calibration)). On the CH32V003 all 2054 medians were the same on both boards and in all four runs.

Calibration changes **numbers**. When the chip does something the model has no mechanism for, the import reports a structure mismatch and the validation lists the sequences that do not fit. Then:

1. sort every mismatch by its cause, each counted once;
2. add measurements that separate the explanations (on the CH32V003: is the extra cycle of a store the instruction or the bus? It was the bus);
3. propose the rule, with what it would explain and its **measured** effect on the speed of the emulator's hot loop (try it on a prototype);
4. implement only what was agreed, keep the rule switchable per chip, and list what still does not fit with its reason.

The structure of the model is in `packages/core/src/timing/` and in the template of the hot loop `packages/core/src/cpu/dispatch.template.txt`; all numbers are in `packages/core/src/timing/tables/*.timing.json`. The remaining mismatches of the CH32V003 are listed one by one in `packages/core/test/vectors/calibration-residuals.json`, and `calibration-chip.test.ts` checks the list.

## Two boards

Wire the boards only on pins your probes need between chips. For the CH32V003 (TSSOP20):

| Wire | Board A | Board B | For |
|---|---|---|---|
| 1 | GND | GND | common ground, connect first |
| 2 | PD5 | PD6 | USART TX A → RX B |
| 3 | PD6 | PD5 | USART TX B → RX A |
| 4 | PC1 | PC1 | I2C SDA, SPI NSS |
| 5 | PC2 | PC2 | I2C SCL, USART RTS, ADC trigger |
| 6 | PC5 | PC5 | SPI SCK, USART CK |
| 7 | PC6 | PC6 | SPI MOSI |
| 8 | PC7 | PC7 | SPI MISO |
| R1, R2 | 5.1 kΩ from PC1 and PC2 to VDD | – | I2C pull-ups |

- Do not join the supplies: each board is powered by its own WCH-LinkE. Short wires, no series resistors (they delay edges by a cycle and more).
- **On every net at most one chip drives.** I2C only open-drain; TX, MOSI, SCK, NSS only on the side that is master or transmitter in that case; MISO only the selected slave. Until the probes agree on the roles, both chips keep the wired pins as inputs.
- When one board is powered off, the other keeps the wired pins as inputs, or it would power it through the protection diodes.
- **Check the wiring first:** `firmware/probe_wires` runs on both boards at once and tests each wire in both directions and both levels with weak pulls only.
- **Measure time on one board:** let one chip's timer capture both its own edges and those of the other chip. Let the other chip make edges by software in steps of one cycle before you measure peripheral against peripheral; that separates the delay of the peripheral from the error of the sampling.

## Traps

- Without `-l <serial>` `minichlink` takes the first programmer it finds, which may be the other board. Always choose by serial number.
- Every start of `minichlink` restarts the chip and the probe runs again. A probe that changes lasting state (flash, option bytes) must notice that it has already run, and should leave a harmless firmware behind.
- Never change `RDPR` or `WRPR`; change `USER` only on purpose and set it back. A byte written into an unknown register is copied over the whole word on the CH32V003 and can hit a forbidden bit: write such registers by words.
- An interrupt within a few cycles of `wfi` hangs the CH32V003 until a reset; so does a flash access from SRAM within 1 µs after an operation ends. Put cases that can hang the chip into a phase of their own under the independent watchdog, keep results in SRAM and print them after the reset. Feed the IWDG `0xAAAA` before `0xCCCC`.
- After standby, after many quick resets, or when HCLK drops below about 1 MHz during a printout, the terminal stops reading or repeats characters: print the results to a freshly attached terminal.
- `mtvec` of the CH32V003 has no bits 9:2: a handler for a loop of exceptions must be aligned to 1 KB.
- The fourth calibration image prints 1300 lines through the debug wire; on a busy computer it takes up to 7 minutes. Use `--timeout 8m` and do not run tests while measuring.
- Some comparison tests are slow (the two-board I2C test about 26 minutes).

## Another chip

What carries over: the method, `emu calibrate` (the CH32V002 … CH32V007, today [experimental](/concepts/experimental-chips), have a first calibration image), the structure of the tests and their helpers, and most of the lists of questions, since they ask about the peripheral block, not about the CH32V003.

What to adapt:

- the registers that differ in the family (the CH32V00x: another offset of `AFIO_PCFR1`, flash pages of 256 bytes and `LATENCY` up to 2, a 12-bit ADC, new peripherals and interrupts) and the core (the V2C has `mul`);
- the values of one board and one chip in the tools: the probe makefiles name `TARGET_MCU`, `bench.py` assumes 16 KB of flash, the startup codes use the end of a 2 KB SRAM, `twoboard.sh`, `link.h` and `test/helpers/twoboard.ts` hold the serial numbers, UIDs and clocks of the measured boards;
- the free pins and the wiring for the package.

How the emulator tells chips apart (the chip description `packages/core/src/chips/*.chip.json`):

| Where | What |
|---|---|
| `core.measured` | named properties of the core as measured on the chip (for example `nmiUnmaskable`, `resetKeepsTrapCsrs`, `busFaults`); a chip without the entry follows the manual |
| `core.timingRules` | the timing rules found by measurement, one switch each; on for the CH32V003, off for the CH32V00x |
| `params` of a peripheral | numbers and switches of one instance, for example `syncRx` of the USART |
| `variant` of a peripheral | the behaviour inside a peripheral type (`v003`, `v00x`) |
| the hot loop | generated per core from the template; lines marked `//@rule:<rule>` are kept or dropped by the rules of the core (`scripts/gen-dispatch.mjs`) |
| the timing table | one per part, chosen in the chip description, in `board.json` or with `--timing-table` |

All switches are read once when the machine is built; nothing is decided in the hot loop.

**A weak point to fix first.** `variant: 'v00x'` means two things today: real differences of the family taken from its reference manual, and "the model from before the CH32V003 was measured" (GPIO, EXTI and several separate models in `packages/core/src/peripherals/*-v00x.ts`). Other peripherals read it too (SPI decides the measured pin behaviour by the AFIO variant). When the next chip is measured, switching its variant would bring all measured CH32V003 behaviour at once, including what the new chip may do differently. Before carrying a new chip's behaviour in, split the measured behaviour into **named switches per peripheral**, like `core.measured`, each referring to its measurement, and keep `variant` for what the reference manual documents.

## See also

- [Where the CH32V003 differs from its documentation](/reference/chip-vs-documentation): the 94 points, the timing, what is still open.
- [Calibrating the timing with your chip](/guides/calibration) and [Timing models](/concepts/timing-models).
