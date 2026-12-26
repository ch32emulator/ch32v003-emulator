---
pageClass: emu-page
aside: false
---

# The board and its nets

A **board** is what the emulator runs: one or more chips, some components, and the nets that connect them. It is described by a [`board.json`](/reference/board-json) file, or built by clicking an example open.

## Chips

A chip is a CH32V003 with its own firmware, memory, peripherals and clock. Every chip has an id (`chip0`, `A`, `B`, …) that the interface and the debugger use. A board can hold many chips; each has its own GDB server and its own panel.

## Components

Components are the parts around the chips ([how to use each of them](/reference/parts)):

| Component | What it does |
|---|---|
| `gnd`, `vdd` | the ground and the supply |
| `button` | connects a signal to ground (or supply) while it is pressed |
| `resistor` | a pull-up or a pull-down; between two signals it joins them (see [the rules](/reference/board-json#supply-resistors-leds-and-buttons)) |
| `pullup`, `pulldown` | the same as a resistor to supply or ground, in one part |
| `led` | lights while current could flow through it (a fast blink looks dimmer) |
| `generator` | a square wave or a list of edges, driving a net |
| `analog` | a voltage you set with a slider, read by the ADC |
| `i2c-device`, `spi-device`, `ssd1306-*`, `eeprom-24c02` | devices on an I2C or SPI bus, including an OLED display you can see |
| `i2c-master`, `spi-master` | a scripted master, so a chip can be a slave |

## Nets

A **net** is an ideal wire: it joins pins of chips and terminals of components, with no delay and no length. Every pin belongs to exactly one net; a pin that you did not connect has a net of its own.

The value of a net comes from whatever drives it. A strong driver (a push-pull output, a pressed button, a generator) wins over a weak one (a pull-up, an input with its internal pull resistor). Two strong drivers that disagree are a **short**: the emulator warns, and in strict mode it stops the chip. A net nobody drives is **floating**; it reads as 0 and the emulator warns, because on a real board such an input is random.

You see a net's history in the **logic analyzer**: choose the nets, and every edge since the start of the run is drawn on the common board time axis.

<LiveEmulator lesson="03-button-exti-analyzer" :nets="['BTN', 'LED']" />

Try it: press **Run**, then press and release the button in the **Board** panel. The button pulls PD3 low; the firmware counts the presses in an interrupt handler (the console says how many) and toggles the LED on PC1. The logic analyzer under the panels shows the wires BTN and LED: every edge on one time axis.

## Several chips

A net can join pins of **different chips**. Two chips on a UART need two nets: the TX of A to the RX of B, and the TX of B to the RX of A.

```json
{
  "chips": [{ "id": "A", "firmware": "uart_ping_a.elf" }, { "id": "B", "firmware": "uart_ping_b.elf" }],
  "nets": [
    { "id": "AB", "pins": ["A.PD5", "B.PD6"] },
    { "id": "BA", "pins": ["B.PD5", "A.PD6"] }
  ]
}
```

All chips of a board share one time axis: see [Board time and cuts](/concepts/board-time-and-cuts).
