# Experimental: other chips (not measured)

The emulator is built and checked for the **CH32V003**. Two of them were measured peripheral by peripheral, and the emulator does what the chip does, also where the chip differs from its documentation ([the list](/reference/chip-vs-documentation)). The rest of this site is about the CH32V003.

The emulator also knows the other chips of the **CH32V00x** family: the CH32V002, CH32V004, CH32V005, CH32V006 and CH32V007. **None of them has been measured on a real chip.** Their behaviour and timing come from the reference manual (RM CH32V00x) and the datasheets, and in places they keep the model the emulator had before the CH32V003 was measured, a model the measurement proved wrong for the CH32V003. Use them to try things out, not to trust a result.

> **Unmeasured chip: behaviour and timing come from the datasheet, not from measurement.** The application and the command line say this whenever a board has one of these chips.

## The chips

| Chip | Core | Flash / SRAM | Besides the CH32V003 | Parts (package) |
|---|---|---|---|---|
| CH32V002 | V2C | 16 KB / 4 KB | 12-bit ADC | `CH32V002F4P6` (TSSOP20), `CH32V002F4U6` (QFN20), `CH32V002A4M6` (SOP16), `CH32V002D4U6` (QFN12), `CH32V002J4M6` (SOP8) |
| CH32V004 | V2C | 32 KB / 6 KB | 12-bit ADC | `CH32V004F6P1` (TSSOP20), `CH32V004F6U1` (QFN20) |
| CH32V005 | V2C | 32 KB / 6 KB | GPIOB, USART2, op-amp | `CH32V005E6R6` (QSOP24), `CH32V005F6U6` (QFN20), `CH32V005F6P6` (TSSOP20), `CH32V005D6U6` (QFN12) |
| CH32V006 | V2C | 62 KB / 8 KB | GPIOB, USART2, TIM3, touch keys, op-amp | `CH32V006K8U7` (QFN32), `CH32V006E8R6`, `CH32V006E8R7` (QSOP24), `CH32V006F8U7` (QFN20), `CH32V006F8P7` (TSSOP20), `CH32V006D8U7` (QFN12), `CH32V006F4U6` (QFN20, 16 KB / 4 KB, no op-amp) |
| CH32V007 | V2C | 62 KB / 8 KB | as the CH32V006, and two comparators | `CH32V007E8R6`, `CH32V007E8R7` (QSOP24), `CH32V007K8U6`, `CH32V007K8U7` (QFN32) |

The **QingKe V2C** core is the V2A of the CH32V003 with multiplication (`mul`, `mulh`, `mulhsu`, `mulhu`; no division). Build the firmware for it: ch32fun does so with `TARGET_MCU` set to the chip (`-march=rv32ec_zmmul`). The second UART is on the CH32V005, V006 and V007; the touch-key component (`touch-pad`) needs the touch keys of the CH32V006 or CH32V007.

## In the application

The parts menu of a chip offers the CH32V003 in every package. To offer these chips as well, tick **Show unmeasured chips (CH32V00x, experimental)** in the top bar ([the window](/reference/panels#toolbar)). The setting also shows the lesson and the example boards that use them.

A board file with one of these chips opens whatever the setting: the top bar names the chips that are not measured, and the bar of such a chip shows *unmeasured chip*.

## In a board file

A chip gets one of these parts with `part` in its [`board.json`](/reference/board-json):

```json
{ "id": "B", "part": "CH32V006F8P7", "firmware": "uart_ping_v006_b.elf" }
```

Chips of different parts can sit on one board. A supply other than 3.3 V is set with `vdd` per chip (these chips take 2 V to 5.5 V, the CH32V004 from 2.7 V), and a component that drives a net from another supply says so with `"vdd"`; the [electrical rule check](/reference/panels#warnings) then finds inputs that do not take the voltage.

## On the command line

`emu run`, `emu sweep` and `emu calibrate` take these parts as any other (`--param part=CH32V006F8P7` for a generator, `--part` for the calibration). They print the warning once on the error output; the results, the reports, `--json` and the exit code are the same as without it.

## Timing

The calibrated [timing model](/concepts/timing-models) has a table of its own for the V2C core, `ch32v00x` (the file `ch32v00x.timing.json`). Its numbers are **estimates** taken over from the CH32V003 plus one for `mul`; the timing rules found by measuring the CH32V003 are off for these chips. If you have one of these chips and a WCH-LinkE, [`emu calibrate`](/guides/calibration) measures its table (only the first calibration image exists for the V2C):

```bash
pnpm emu calibrate --part CH32V006F8P7 --runs 2
```

A board uses the table with `"timing": { "model": "calibrated", "table": "my-ch32v006.timing.json" }`, the command line with `--timing-table my-ch32v006.timing.json` (or `B=…` for one chip).

## Lesson 6: a mixed board

[A mixed board](/lessons/06-mixed-board) puts a CH32V003 and a CH32V006 on one board: the same firmware source runs on both, the CH32V006 uses its USART2 and its multiplier. The lesson is not in the list of [lessons](/lessons/) and, in the application, shows only with the setting above. The boards `docs/boards/mixed-ping.json` and `mixed-ping-5v.json` (a CH32V003 at 5 V against a CH32V006 at 3.3 V, to see the electrical rule check) are in the repository.

## What is known to be different

- Everything the measurement found on the CH32V003 ([94 points](/reference/chip-vs-documentation)) is switched off for these chips: GPIO, EXTI, RCC, flash, power, the ADC and the watchdogs keep the earlier model, written from the reference manual. Several points may hold for them too; the emulator does not assume it.
- The core follows the manual of the QingKe V2 where the CH32V003 was measured differently (for example the bits of `mcause` and `dcsr`, the NMI).
- The timing table is an estimate (above).

## Help measure one

A chip of the family becomes a normal part of the emulator once it is measured as the CH32V003 was. The method, the probe firmware and what to adapt for another chip are in [Measuring a chip](/guides/measuring-a-chip#another-chip).
