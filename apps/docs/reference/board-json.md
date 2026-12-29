# board.json

A board file describes **chips, components and nets**. Open it with **Open board…** in the application or, with its ELF files or as a ZIP, on the page [Emulator](/emulator), with `EMU_BOARD=<file> pnpm dev`, or run it from the [command line](/reference/cli). Examples are in `docs/boards/`; the [example projects for VS Code](/guides/vscode#ready-made-projects) have a `board.json` next to the program it runs. The file has a `formatVersion`, currently `3`. Files of the versions `1` and `2` still open and mean what they always did; **Save board…** writes version `3`. Any other version is a clear error.

```jsonc
{
  "formatVersion": 3,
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
    { "id": "BTN", "pins": ["chip0.PD3", "pu.a", "sw1.a"] }   // chipId.PXn, chipId.VDD, chipId.VSS or componentId.terminal
  ],
  "layout": { /* an optional drawing, see below */ }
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

## Supply, resistors, LEDs and buttons

The emulator computes no currents. When the board is opened, it turns what you wired into simple rules:

- **`gnd` and `vdd`** are the ground and the supply. Place as many symbols as you like.
- **A resistor** to `vdd` or `gnd` is a pull-up or a pull-down of its other end. Between two signals (an LED, a series resistor in a line) it **joins them** into one net. Its value has no effect.
- **A voltage divider is not computed:** the net floats and the ADC reads 0 V. Use the component `analog` instead.
- **An LED** lights while its anode `a` is driven high and its cathode `k` is driven low, so it can sit between the pin and the ground or between the supply and the pin.
- **A button** has one terminal on `gnd` or `vdd` (a resistor in between is fine) and drives the other one while pressed. Between two signals, as in a matrix keyboard, it does nothing.
- **Supply pins** (`chip0.VDD`, `chip0.VSS`, `vdd` and `gnd` of the devices) need not be wired. A chip whose VDD is on a `vdd` symbol runs at its voltage.

```jsonc
"components": [
  { "id": "vdd1", "type": "vdd" }, { "id": "gnd1", "type": "gnd" },
  { "id": "r1", "type": "resistor", "ohms": 10000 }, { "id": "sw1", "type": "button" },
  { "id": "r2", "type": "resistor", "ohms": 1000 }, { "id": "led1", "type": "led", "color": "red" }
],
"nets": [
  { "id": "VDD", "pins": ["vdd1.p", "r1.a", "led1.a"] },
  { "id": "GND", "pins": ["gnd1.p", "sw1.b"] },
  { "id": "BUTTON", "pins": ["chip0.PD3", "r1.b", "sw1.a"] },
  { "id": "LED", "pins": ["chip0.PC1", "r2.a"] },
  { "id": "N1", "pins": ["r2.b", "led1.k"] }
]
```

The short form needs no symbols: `"to": "gnd"` on an LED, `"to": "gnd"` or `"to": "vdd"` on a button, and the components `pullup` and `pulldown`. Since version `3` a terminal that is neither wired nor given by `to` is open, and a warning says so; in older files it is on the ground.

A board with the supply and the ground on one net, or with a chip wired the wrong way round, does not start. Everything else is a [warning](/reference/panels#warnings).

Two outputs that drive different levels at the two ends of a resistor are reported as a short, because the resistor has joined their nets. On a real board that is not one; the message says so.

## Components

How to use each of them, with an example: [Parts of a board](/reference/parts).

| `type` | Terminals | Parameters | Description |
|---|---|---|---|
| `gnd` | `p` | | the ground |
| `vdd` | `p` | `volts` (1.8–5.5, default 3.3) | the supply |
| `resistor` | `a`, `b` | `ohms` (informative) | a pull-up, a pull-down, or a joint of two signals |
| `pullup`, `pulldown` | `a` | `ohms` (informative) | weak driver to supply / ground |
| `button` | `a`, `b` | `to`: `gnd` / `vdd`, only when `b` is not wired | a switch between a signal and ground / supply; drives strongly while pressed |
| `led` | `a` (anode), `k` (cathode) | `color`, `to`: `gnd`, only when `k` is not wired | display only; its brightness is the share of the last 50 ms it was lit |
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

## Drawing

`layout` holds the places of the parts and the course of the wires. It has **no effect on the emulation**: the board is wired by `nets` alone, and a net that the drawing shows in another way is still what `nets` says.

```jsonc
"layout": {
  "items": { "chip0": { "x": 10, "y": 8 }, "led1": { "x": 30, "y": 8, "rotate": 90 } },   // chips and components; rotate: 0, 90, 180, 270
  "wires": [{ "from": "chip0.PC1", "to": "#j1", "points": [[20, 9], [20, 12]] }],         // the ends as in nets, or #name of a junction
  "junctions": { "j1": { "x": 20, "y": 15 } }
}
```

Coordinates are whole steps of a grid, `x` to the right and `y` down.

## Inputs from the window

A button, a slider or a forced pin takes effect at the **next batch boundary** of the board and is written to the journal of inputs, so a recording and a session file reproduce it exactly.

## Checks

Ids of chips, components and nets are unique, the members of nets exist, a pin is in at most one net, two chips do not share a GDB port. An error names the place, for example `net "X": chip "c0" has no pin "PA5"`.
