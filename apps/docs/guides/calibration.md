# Calibrating the timing with your own chip

The *calibrated* [timing model](/concepts/timing-models) counts cycles from a **table** of numbers. The emulator ships one table for the CH32V003 and one for the CH32V00x family; some of their numbers come from published measurements and some are estimates. If you have a chip and a **WCH-LinkE**, you can measure the numbers yourself with one command, check the result against your chip, use it in your boards and share it.

## What you need

- a CH32V003, CH32V002, CH32V004, CH32V005, CH32V006 or CH32V007 (any package),
- a WCH-LinkE and three wires: **SWIO**, **GND**, **3V3** (nothing else connected to the chip),
- `minichlink`, the programmer program of [ch32fun](https://github.com/cnlohr/ch32fun),
- this repository with `pnpm install` done.

The calibration firmware **replaces the program in the flash** of your chip.

### Build `minichlink`

On Linux:

```bash
git clone https://github.com/cnlohr/ch32fun.git
cd ch32fun
make -C minichlink
sudo make -C minichlink install_udev_rules   # then unplug the WCH-LinkE and plug it in again
```

On Windows use `minichlink.exe` from a ch32fun release (or build it), and give the programmer the WinUSB driver.

## Measure

```bash
pnpm emu calibrate --part CH32V006F8P7 --minichlink ~/ch32fun/minichlink/minichlink --runs 2
```

`--part` is the chip you have; it decides which firmware is loaded and which table is changed. Without `--minichlink` the program is looked for in `PATH`. The command

1. loads the calibration firmware and captures what it prints into a **log** (`calibration/<date>-<UID>.log`),
2. derives the parameters of the table from the log,
3. runs the **validation test**: the emulator with the new table runs the same firmware and must give the numbers your chip gave,
4. writes the **table** (`calibration/<name>.timing.json`) and prints a report: the parameters that differ from the default table, what did not fit, and the hardware checks where your chip answered differently from the emulator.

| Option | Meaning |
|---|---|
| `--runs N` | measure `N` times and merge the runs |
| `--stages 1,2,3` | the CH32V003 has three firmware images (instructions and memory, interrupts, DMA); the CH32V00x has the first |
| `--anonymize-uid` | the serial number (UID) of your chip is replaced by a hash in every file |
| `--out <dir>` | where the files go (default `calibration`) |
| `--timeout 3m` | how long one image may take |
| `--json` | the report as JSON |

The exit code is `0` for a valid table, `1` for a table that is **not valid**, and `3` when the measurement itself failed.

### When the table is not valid

The calibration changes **numbers only**. If your chip behaves in a way the structure of the model cannot express, the report says `STRUCTURE MISMATCH`, the table is marked `"valid": false` and a board that uses it shows a warning. Nothing is wrong with your chip: please send the log, it is exactly the data the model needs to get better.

## Several chips: `--merge`

Chips differ and measurements vary. With the logs of several pieces (yours and other people's):

```bash
pnpm emu calibrate --merge piece1.log piece2.log piece3.log
```

Every parameter is the **median** over the logs and its `tolerance` is the spread between them.

## Use your table

In a [`board.json`](/reference/board-json), per chip (a path is relative to the file; the ids `ch32v003` and `ch32v00x` name the built-in tables):

```json
{ "id": "A", "part": "CH32V006F8P7", "timing": { "model": "calibrated", "table": "my-ch32v006.timing.json" } }
```

On the command line it replaces the table of every chip with the same core, or of one chip:

```bash
pnpm emu run --board board.json --timing-table my-ch32v006.timing.json --until 20ms
```

```bash
pnpm emu run --board board.json --timing-table B=my-ch32v006.timing.json --until 20ms
```

The chip panel of the application shows which table a chip uses and where it comes from. A [session file](/concepts/checkpoints-and-reverse-debugging) remembers the fingerprint of the table and keeps the table itself, so a recording replays the same way.

## Share it

A table and its log are plain text files. They hold the timing numbers, the version of the firmware and the UID of the chip (or its hash with `--anonymize-uid`), nothing about your computer. Nothing is sent anywhere by the command: send the files yourself if you want others to have them.
