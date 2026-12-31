# Parts of a board

What every part of the [board editor](/guides/draw-a-board) is for, how to wire it, and what the emulator makes of it. Every part has an example with a program you can run: **? Lessons → Examples → One part at a time**, in the application or in the live emulator of any [lesson](/lessons/) on this site. In the application or on the page [Emulator](/emulator), **Edit board…** then shows how the example is wired, and you can change it.

In the editor, select a part and press **How to use it** to get to its section here.

## Before you start

- **Settings** are on the right side of the editor. They take effect with **Apply to emulator**, which builds the board again at the time 0. Buttons, sliders, touch pads and the values of devices are different: you use them in the **Board** panel while the program runs.
- **Time is in nanoseconds:** 1 ms is `1000000`, 1 s is `1000000000`. It is the time of the board, which may run slower or faster than your clock.
- **No currents are computed.** A wire is high, low, or driven by nobody. A resistor pulls or joins, whatever its value is. See [the rules](/reference/board-json#supply-resistors-leds-and-buttons).
- **Two outputs on one wire** that disagree are a short circuit, and a warning says so. That also holds for a generator on a pin your program uses as an output.
- **Supply voltage** (`vdd`) of a part says which level it drives. The emulator only compares it with what the pins of the chip take ([`ERC-005`](/reference/panels#warnings)). Leave it empty on a 3.3 V board. Devices with a VDD terminal can be wired to a supply symbol instead.

## The chip {#chip}

The CH32V003 with your program. Choose the **package** and load the program with **Open ELF…** in its properties. A board can have several chips; each has its own program and its own debugger port.

- Pins with a name such as PD3 can be joined with anything. VDD and VSS need no wires: a chip that is not wired to a supply runs at 3.3 V.
- A small package does not bring out every pin, and in SOP8 some pins share one lead: see [Parts and packages](/reference/board-json#parts-and-packages).
- A pin does only what your program sets it to. A pin that is an input and is wired to nothing reads 0, and a warning says that it floats.

## Power

### Ground {#gnd}

The 0 V of the board. Place one wherever you need it; the symbols belong together without a wire. Joining a ground with a supply is a short circuit, and such a board does not start.

<PartGuide type="gnd" />

### Supply {#vdd}

The positive supply, 3.3 V unless you change it. As with the ground, all the symbols belong together. A chip whose VDD is wired to the symbol runs at its voltage, which is also the reference of its ADC.

<PartGuide type="vdd" />

## Resistors

### Resistor {#resistor}

What it does depends on where its ends are:

- **one end on the supply or the ground:** a pull-up or a pull-down of the other end,
- **between two signals:** it joins them, as a wire would. That is the resistor of an LED, or one in series with a line.

Two resistors as a voltage divider do not work, because no voltages are computed: use an [analog source](#analog). The editor reports an LED without a resistor, because a real one would be overloaded.

<PartGuide type="resistor" />

### Pull-up resistor {#pullup}

A resistor whose other end is on the supply already. It keeps a wire high while nobody drives it: a button to the ground needs one, and so do both lines of an I2C bus. The pull-up inside the chip (`GPIO_CNF_IN_PUPD`) does the same for a button.

<PartGuide type="pullup" />

### Pull-down resistor {#pulldown}

The opposite: it keeps a wire low while nobody drives it, for a button to the supply for example.

<PartGuide type="pulldown" />

## Inputs

### Button {#button}

Joins its two sides while it is pressed. Wire one side to a pin and the other one to the ground, with a pull-up on the pin; or to the supply, with a pull-down.

In the drawing in the Board panel press it with the mouse, as long as you hold the mouse button, or click **hold** beside it to keep it pressed. From the keyboard: Tab to it, then Space or Enter. It does not bounce: a program that works here may still need debouncing on a real board. A button between two signals, as in a matrix keyboard, does nothing.

<PartGuide type="button" />

### Rotary encoder {#encoder}

A knob that turns by detents, with a button in it. The contacts A and B join the common terminal C one after the other: to the right A closes first, to the left B. C belongs on the ground, and A, B and SW need pull-ups (or C on the supply, with pull-downs). SW is closed while the knob is pressed and may stay unwired.

Turn it with the arrows under the part, or with the arrow keys when the part is selected; hold an arrow to go on turning. Hold the mouse button on the knob to press it, or click *hold*. A detent takes 20 ms of board time, and quick clicks wait for their turn, so none is lost. Common encoders have four edges for a detent, some have two: *Edges for a detent* has to match yours, or the program counts twice as much or half.

Real contacts **bounce**: they open and close several times before they stay. Set *Bounce of the contacts*, 2000000 ns for example, to see whether your program copes with it. The seed of the board decides how they bounce, so a run can be repeated. The encoder mode of a timer does not mind, because the edges of a bounce cancel out. A program that counts edges in an interrupt goes wrong; the example `encoder-bounce` shows it.

<PartGuide type="encoder" />

### Analog source {#analog}

A voltage for an input of the ADC, in the place of a potentiometer or an analog sensor. Click it in the Board panel to get its slider. The ADC reads it against the supply of the chip; an ordinary digital input does not see it and reads 0.

For a voltage that changes by itself, fill in *Steps in time*. This one jumps to 1 V after 1 ms and to 2.5 V after 5 ms:

```json
[{ "tNs": 1000000, "volts": 1 }, { "tNs": 5000000, "volts": 2.5 }]
```

<PartGuide type="analog" />

### Touch pad {#touch-pad}

A capacitive pad for the touch key unit, which the CH32V003 does not have. It works with some of the [experimental chips](/concepts/experimental-chips) only, so the example is in the list when *Show unmeasured chips* is on. The two charging constants say how slowly the pad charges: a finger makes it slower, and the number the program measures is lower.

<PartGuide type="touch-pad" />

## Lights, displays and sound

### LED {#led}

Lights while its anode is high **and** its cathode is low, so there are two ways to wire it: from the pin through a resistor to the ground (a high pin lights it), or from the supply through a resistor to the pin (a low pin lights it). The other way round it stays dark, and the editor says so.

Its brightness is the part of the last 50 ms it was lit, so PWM dims it. A pulse of a few microseconds is too short to be seen: use the logic analyzer for it.

<PartGuide type="led" />

### Seven-segment digit {#seven-segment}

One digit with a decimal point. Each of its segments is an LED between its own pin and the common one. With a **common cathode** the common pin is on the ground and a segment lights when its pin is high; with a **common anode** it is on the supply and a low pin lights the segment. The setting *Common terminal* has to match the part you have.

Every segment needs a resistor of its own. One resistor at the common pin also limits the current, but then a 1 is brighter than an 8 on a real board; the emulator computes no currents and shows no difference. The point (DP) may stay unwired.

<PartGuide type="seven-segment" />

### Seven-segment display, 4 digits {#seven-segment-4}

Four digits that share the pins of their segments, so that twelve pins are enough. The program lights one digit after another, a few milliseconds each, and the eye sees all of them. The emulator does the same: it shows how much of the last 50 ms every segment was lit. If the program changes the segments before it turns the last digit off, the numbers shine through into their neighbours, here as on a real display.

On a real board the common pin of a digit carries the current of all its segments, which is more than a pin of the chip takes: put a transistor there. A transistor turns the signal round, so the program then needs the opposite level. In the emulator the part [Buffer or inverter](#gate) does the same.

<PartGuide type="seven-segment-4" />

### Buzzer {#buzzer}

A **passive** buzzer plays the frequency it gets from the program, usually from a timer. An **active** one has a tone of its own and sounds as long as it has a voltage; set its tone to what its datasheet says.

The frequency is written under the part. Click the buzzer, or *sound* under it, to hear it; it is silent until you do. The pitch is right even when the emulator runs slower than the real chip, the tones only last longer. The sound stops with the board. A steady voltage on a passive buzzer is silence.

A small piezo buzzer can be on a pin directly. A magnetic one takes more current than a pin gives and needs a transistor and a diode, which the emulator does not check.

<PartGuide type="buzzer" />

### OLED display SSD1306, I2C {#ssd1306-i2c}

The common small display with 128 × 64 or 128 × 32 pixels; its picture is in the Board panel, a click shows it larger. Both lines need a pull-up. The address is `0x3C`, or `0x3D` for the second display on a bus. Scrolling by the display itself is not emulated, and a warning says so.

<PartGuide type="ssd1306-i2c" />

### OLED display SSD1306, SPI {#ssd1306-spi}

The same display on SPI. CS is low during a transfer, D/C says whether a byte is a command (low) or a part of the picture (high), and RES resets the display while it is low. Nothing can be read from it, so it has no MISO.

<PartGuide type="ssd1306-spi" />

### WS2812 strip or matrix {#ws2812}

Colour LEDs that share one data wire, also known as NeoPixel. The program sends 24 bits for every LED (green, red, blue), and after a pause on the wire all the LEDs change together. One part has 1 to 256 LEDs. For a matrix set *LEDs in a row*; many matrices run every other row back, which has a setting, too. DOUT goes to DIN of the next strip.

A click on the part shows the LEDs larger, with the number and the colour of the LED under the pointer. Dim colours look brighter in the drawing than their numbers say, much as they do to the eye.

What to look out for on a real strip:

- **The pause differs.** The older LEDs change after 50 µs, the newer ones only after 280 µs. The emulator takes 50 µs and warns once when a program would not work with the newer LEDs. Set *Pause that shows the colours* to 280000 ns to see what they do.
- **The length of the pulses.** Up to 550 ns is a 0, from 580 ns it is a 1. A warning tells you about a length that no datasheet allows.
- **3.3 V into a strip at 5 V.** The older LEDs ask for 3.5 V as a high level, the newer ones for 2.75 V. Many strips work with 3.3 V all the same, but it is not certain; a level shifter makes it so. The emulator says nothing about it.
- **Current.** A strip takes much more than a pin or a small regulator gives. The emulator computes no currents.

ch32fun has a library for these LEDs. `ws2812b_dma_spi_led_driver.h` sends by SPI and DMA from PC6, as in this example. It has a known fault: the last LEDs of a strip of 7 to 9, 15 to 17, 23 to 25 and so on get no data, [on a real chip](https://github.com/cnlohr/ch32fun/issues/236) as on the emulator. `#define DMALEDS 12` before the library is included helps with 8 LEDs, as in this example.

<PartGuide type="ws2812" />

### Serial monitor {#serial-monitor}

Shows the text a chip sends on its serial line, and sends what you type. It is what a USB adapter and a terminal program are on a bench, or the serial monitor of the Arduino IDE. Its [panel](/reference/panels#serial) is under the console of the chip.

- **RX** listens and belongs to the TX pin of the chip (PD5 of the CH32V003), **TX** drives and belongs to its RX pin (PD6). The same names on both sides are the usual mistake; the editor reports it (`ERC-016`).
- Both are optional. Without TX the monitor only listens, which is right when the program uses PD6 for something else.
- Any other pins work, too: a serial line made by software, or a wire between two chips that you want to read along.

*Speed* has to be the one of the program, else the text is unreadable, as on a bench. It can be changed in the panel while the program runs. The frame is always 8 data bits, no parity, 1 stop bit.

You do not have to open the editor for it: **Add serial monitor** in the console puts one on the serial line of the chip.

<PartGuide type="serial-monitor" />

## Signal sources

### Signal generator {#generator}

Drives a wire by itself: a clock, pulses to measure, or presses of a button that come at the same time in every run. Its setting *Waveform* is one of these two:

```json
{ "kind": "square", "periodNs": 1000000, "duty": 25, "startLevel": 1, "offsetNs": 0 }
```

A square wave, here 1 kHz. `duty` is how many percent of the period it stays at `startLevel`. `startLevel` is 0 when you leave it out, and then `duty` is the **low** part: for a signal that is high for 25 % of the time, write `"startLevel": 1` as above. `offsetNs` is the time of the first edge.

```json
{ "kind": "edges", "initial": 1, "edges": [{ "tNs": 5000000, "level": 0 }, { "tNs": 8000000, "level": 1 }], "repeatNs": 20000000 }
```

A list of edges: high, low after 5 ms, high again after 8 ms, and all of it again every 20 ms. Without `repeatNs` it happens once.

Mind the speed: 1 kHz in the place of a button is a thousand presses a second, and a program that prints a line for each one fills the console. If that is too much for the window, the emulator pauses the board and asks: see [A board that is too busy](/reference/panels#too-busy).

<PartGuide type="generator" />

### I2C master {#i2c-master}

Talks to your chip when the chip is an I2C **slave**. It does what its setting *Transfers* says, one after another:

```json
[{ "address": 9, "write": [0, 1] }, { "address": 9, "write": [0], "read": 3, "delayNs": 5000000 }]
```

The first transfer writes the bytes 0 and 1 to the address 9. The second one waits 5 ms, writes the byte 0 and reads 3 bytes. Numbers in JSON are decimal: the address 0x40 is `64`. `delayNs` is the pause before a transfer (0.1 ms when left out); the first one starts at *First transfer at*. With *Repeat* the list starts again at its end.

The Board panel shows the number of transfers, whether the last one was acknowledged, and what it has read. Both lines need a pull-up.

<PartGuide type="i2c-master" />

### SPI master {#spi-master}

The same for a chip that is an SPI **slave**. CS goes low, the bytes of `write` go out, then as many zeros as `read` says while the answer comes in, and CS goes high:

```json
[{ "write": [1, 65], "read": 2, "delayNs": 500000 }]
```

*SPI mode* has to be the one of your program. The Board panel shows the answer to the last transfer.

<PartGuide type="spi-master" />

## Logic

### Buffer or inverter {#gate}

One input A, one output Y. With the function `buf` Y follows A, with `not` it is the opposite, always *Delay* later. A pulse shorter than the delay is not lost, it only comes later.

<PartGuide type="gate" />

## Sensors and memories

### I2C device {#i2c-device}

A stand-in for any I2C device with registers: a sensor, a clock, an expander. It has no behaviour of its own: it stores what is written and returns it. Look up in the data sheet of your device which registers the program reads, and give them their values.

It works as most such chips do: the first byte written after the address chooses the register, the next ones are stored from there on, and a read starts at the chosen register.

*Registers* are the values at the start, the register as text:

```json
{ "0x00": 165, "0x10": 4 }
```

*Values* are registers you change while the program runs (click the device in the Board panel), whole numbers of 1 to 4 bytes. `order` is `msb` (the high byte first, the default) or `lsb`:

```json
[{ "name": "temp", "reg": 16, "bytes": 2, "value": 1234, "order": "msb" }]
```

Both lines need a pull-up. Two devices on one bus need different addresses.

<PartGuide type="i2c-device" />

### EEPROM 24C02 {#eeprom-24c02}

A memory of 256 bytes. It is empty (every byte `ff`) unless you give it an *Initial content*, a text such as `"00 01 02"` or a list of numbers. As the real one it

- writes at most 8 bytes at once, inside one page (0 to 7, 8 to 15, and so on); longer data starts again at the beginning of the page,
- does not answer for 5 ms after a write. A program has to wait, or ask until the memory answers.

A reset of the board keeps the content. **Apply to emulator** starts with the initial content again.

<PartGuide type="eeprom-24c02" />

### Thermometer DS18B20 {#ds18b20}

A thermometer on a 1-Wire bus: one data wire for any number of sensors, each with a serial number of its own. The wire needs a pull-up of about 4.7 kΩ to the supply; the pull-up inside the chip is too weak on a real board, and the editor reminds you.

Set the temperature with the slider that opens with a click, from −55 to 125 °C. The program gets it with the next conversion, which takes 750 ms at 12 bits and half as long for every bit less. Before the first conversion the sensor says 85 °C, like the real one.

What to look out for:

- **The reset of the bus.** The original DS18B20 needs 480 µs, the one made by UMW asks for at least 1 ms. The library `static_onewire.h` of ch32fun takes 480 µs. The emulator answers, and warns once that the other sensor may not. The example makes the reset longer.
- **The time of reading.** A bit is valid for 15 µs after the beginning of its slot. The emulator holds it for 30 µs, a real sensor for 15 to 60 µs. The library reads close to the 15 µs.
- **Power from the data wire** (VDD on the ground) is not emulated: the sensor works as if it had a supply, and a warning says so.

<PartGuide type="ds18b20" />

### SPI device {#spi-device}

The same stand-in on SPI. The first byte after CS goes low is a command: bit 7 says read (1) or write (0), the other bits are the register. The bytes after it are the data, each in the next register. To read register 0x10, send `0x90` and then a zero for every byte you want.

*Registers* and *Values* are written as for the [I2C device](#i2c-device). A real chip with another kind of command needs a program changed for the test.

<PartGuide type="spi-device" />
