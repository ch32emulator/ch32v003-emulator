# board.json

A board file describes **chips, components and nets**. Open it with **Open board…** in the application, with `EMU_BOARD=<file> pnpm dev`, or run it from the [command line](/reference/cli). Examples are in `docs/boards/`; the [example projects for VS Code](/guides/vscode#ready-made-projects) have a `board.json` next to the program it runs. The file has a `formatVersion`, currently `2`. Version `1` files still open: they mean the same without `part`. Any other version is a clear error.

```jsonc
{
  "formatVersion": 2,
  "name": "an optional name",
  "profile": "dev",             // dev (default) | standalone, see Profiles and seeds
  "seed": 0,                    // seed of the board
  "batchNs": 1000000,           // length of a batch; the result must not depend on it
  "scheduler": "causal",        // causal (default) | lockstep (slow reference, same result)
  "variations": true,           // true / false, or { "items": { "hsi": false, … }, "hsiRange": "room" | "full" }
  "reverse": true,              // recording for reverse debugging: true / false / { "intervalMs": 10, "budgetMiB": 64 }
  "chips": [
    {
      "id": "chip0",            // letters, digits, - and _; unique in the board
      "part": "CH32V003F4P6",   // the chip and its package, see Parts and packages (default CH32V003F4P6)
      "firmware": "blink.elf",  // path of the ELF, relative to the board file
      "gdbPort": 3333,          // port of the GDB server (default 3333 + index of the chip)
      "timing": "calibrated",   // calibrated (default) | instruction | { "model", "table" }, see Timing table
      "debuggerAttached": true, // overrides the profile
      "strict": false,          // overrides the profile
      "ramInit": { "mode": "random" },  // zero | fill (+ "byte") | random, overrides the profile
      "clock": { "hsiHz": 24300000, "lsiHz": 116600 },   // real frequency of the HSI / HSE / LSI in whole Hz and start-up times in ns
      "uid": [1, 2, 3],         // the unique id of the chip (default derived from the index)
      "vdd": 3.3,               // supply voltage (reference of the ADC, PVD)
      "optionBytes": { "user": 245 }     // rdpr, user, data0, data1, wrpr
    }
  ],
  "components": [ /* see below */ ],
  "nets": [
    { "id": "BTN", "pins": ["chip0.PD3", "pu.a", "sw1.a"] }   // chipId.PXn or componentId.terminal
  ]
}
```

## Parts and packages

| `part` | Package | GPIO without a pin | Pins with several GPIO |
|---|---|---|---|
| `CH32V003F4P6` (default) | TSSOP20 | none | none |
| `CH32V003F4U6` | QFN20 | none | none |
| `CH32V003A4M6` | SOP16 | PC5, PD0, PD2, PD3 | none |
| `CH32V003J4M6` | SOP8 | PC0, PC3, PC5, PC6, PC7, PD0, PD2, PD3, PD7 | 1 = PD6 + PA1, 8 = PD1 (SWIO) + PD4 + PD5 |

A firmware file that is missing does not keep the application from opening the board: the chip has no firmware, a warning names the file, and you can load another with **Open ELF…**. (`emu run` and `emu sweep` stop with an error instead.) **Save board…** writes the paths anew for the place the file is saved to.

Chips of different parts can sit on one board. A supply other than 3.3 V is set with `vdd` per chip, and a component that drives a net from another supply says so with `"vdd"` (the [electrical rule check](/reference/panels#warnings) then finds inputs that do not take the voltage). The emulator also knows the other chips of the CH32V00x family as parts; they have not been measured on a real chip: see [Experimental: other chips](/concepts/experimental-chips).

A GPIO that the package does not bring out still works inside the chip, but it cannot be wired: a net that names it is an error. GPIO that share a pin are **one net**. Name any one of them and all are on it; two of them driven to different levels are a short inside the package.

## Timing table

`"timing": { "model": "calibrated", "table": "my.timing.json" }` gives a chip another [timing table](/guides/calibration) than the built-in one: a file (relative to the board file), the id of a built-in table (`ch32v003`; for the [experimental chips](/concepts/experimental-chips) `ch32v00x`) or the table itself. The table must be for the core of the part.

## Nets

A member of a net is a pin of a chip (`chipId.PXn`: PA1–PA2, PC0–PC7, PD0–PD7) or a terminal of a component (`componentId.terminal`). A pin is in at most one net; a pin that is in none has a net of its own. A net may join pins of different chips.

A strong driver (push-pull, a component) overrides a weak one (pull-up, pull-down, an input with a pull resistor). Two strong drivers with different values are a **short**: a warning (strict mode stops the chip), the net reads low. A net without a driver floats: it reads 0 with a warning.

## Components

| `type` | Terminals | Parameters | Description |
|---|---|---|---|
| `pullup`, `pulldown` | `a` | `ohms` (informative) | weak driver to supply / ground |
| `button` | `a` | `to`: `gnd` (default) / `vdd` | a switch between `a` and ground / supply; drives strongly while pressed |
| `led` | `a` (anode) | `color` | display only; its brightness is the share of the last 50 ms the net was high |
| `generator` | `out` | `waveform` | a strong driver, a pure function of the board time |
| `analog` | `out` | `volts`, `min`, `max` | a voltage set with a slider; read by the ADC |
| `gate` | `a`, `y` | `fn`: `buf` / `not`, `delayNs` | a gate with a delay (a shorter pulse passes, delayed) |
| `i2c-device` | `scl`, `sda` | `address`, `size`, `registers`, `autoIncrement`, `values`, `holdNs`, `stretchNs` | a general I2C device with a register map; its `values` are sources you change in the window |
| `eeprom-24c02` | `scl`, `sda` | `address` (0x50–0x57), `writeCycleNs`, `data`, `holdNs` | EEPROM with byte and page write, current / random / sequential read and ACK polling |
| `ssd1306-i2c` | `scl`, `sda` | `address` (0x3C / 0x3D), `height` (32 / 64) | an OLED controller; the picture is in the window |
| `i2c-master` | `scl`, `sda` | `clockHz`, `startNs`, `script`, `repeat` | a scripted I2C master (the counterpart of a chip that is a slave) |
| `spi-device` | `sck`, `mosi`, `miso`, `cs` | `mode`, `size`, `registers`, `values`, `holdNs` | a general SPI device (a command byte with bit 7 = read) |
| `ssd1306-spi` | `sck`, `mosi`, `cs`, `dc`, `res` | `height` | an OLED on 4-wire SPI |
| `spi-master` | `sck`, `mosi`, `miso`, `cs` | `clockHz`, `mode`, `startNs`, `script`, `repeat` | a scripted SPI master |

`generator.waveform` is either

- `{ "kind": "square", "periodNs": 1000000, "duty": 50, "offsetNs": 0, "startLevel": 0 }`, or
- `{ "kind": "edges", "initial": 0, "edges": [{ "tNs": 100000, "level": 1 }], "repeatNs": 0 }`: a list of edges with increasing times.

## Inputs from the window

A button, a slider or a forced pin takes effect at the **next batch boundary** of the board and is written to the journal of inputs, so a recording and a session file reproduce it exactly.

## Checks

Ids of chips, components and nets are unique, the members of nets exist, a pin is in at most one net, two chips do not share a GDB port. An error names the place, for example `net "X": chip "c0" has no pin "PA5"`.
