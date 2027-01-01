# Changelog

Versions follow [semantic versioning](https://semver.org).

## 1.6.0 (2027-01-01)

**Sketches of the Arduino IDE run in the emulator, and a serial monitor shows what they print.**

### New

- Ten sketches of the Arduino IDE among the examples, with their source code, and the guide [Arduino IDE](https://ch32emulator.github.io/ch32v003-emulator/guides/arduino): how to add the CH32V003 to the IDE, build a sketch and open it here, and what was tried.
- The buttons Upload and Debug of the Arduino IDE work with the emulator, with two small files beside the CH32 boards. See [Upload from the Arduino IDE](https://ch32emulator.github.io/ch32v003-emulator/guides/arduino#upload-from-the-arduino-ide). Or from a terminal: `ch32v003-emulator --elf program.elf`.
- An example project for VS Code with an Arduino sketch: F5 builds it, starts the emulator and stops in `setup()`.
- When a program is built again, the application offers to load it.
- The arrow keys move a paused board in its recording, without a click on the time slider: ← and → by one instruction, with Shift by 1 ms, with Ctrl by 100 ms.
- The time slider has a row of its own and keeps its width while the time and the number of checkpoints grow.
- A serial monitor as a part of the board, with a panel under the console: the text the chip sends, a line to type, the speed, the board time of every line. **Add serial monitor** in the console puts one on the serial line of the chip, and the console offers it when a program sends something nobody reads. It works with ch32fun, with `Serial` of Arduino, and between two chips. See [Serial monitor](https://ch32emulator.github.io/ch32v003-emulator/reference/panels#serial).
- `emu run` can check what the monitor received: `--expect console:monitor1:text`.

### Fixed

- An input of the user that came at the very time of a checkpoint could reach a part of the board some nanoseconds later when the recording was played again.
- A program that leaves the acknowledge failure flag (AF) of I2C set after an address nobody answered can go on, as on the chip (measured). The `Wire` library of the Arduino core works that way: a scan of the addresses and a write behind it stopped the program in the emulator.

### Faster

- A program that waits for the I2C bus runs about 20 times faster when the chip has an own address, as with the `Wire` library of the Arduino core.

## 1.5.0 (2026-12-31)

**Six new parts of a board: a strip of colour LEDs, seven-segment displays, a buzzer, a rotary encoder and a thermometer.**

### New

- A rotary encoder with a button, whose contacts can bounce, and the thermometer DS18B20 on a 1-Wire bus, several on one wire. See [Rotary encoder](https://ch32emulator.github.io/ch32v003-emulator/reference/parts#encoder) and [Thermometer DS18B20](https://ch32emulator.github.io/ch32v003-emulator/reference/parts#ds18b20).
- A seven-segment digit, a display of four digits, and a buzzer. The digits show what the program lights, also when it takes turns between them. The buzzer writes its frequency, and a click lets you hear it. See [Seven-segment digit](https://ch32emulator.github.io/ch32v003-emulator/reference/parts#seven-segment) and [Buzzer](https://ch32emulator.github.io/ch32v003-emulator/reference/parts#buzzer).
- A new part of a board: a strip or a matrix of WS2812 colour LEDs (NeoPixel). The drawing shows the colours, a click shows them larger. A warning tells you when a program would not work with the newer LEDs. See [WS2812](https://ch32emulator.github.io/ch32v003-emulator/reference/parts#ws2812).

### Fixed

- A part on a fast signal no longer slows the window down.

## 1.4.0 (2026-12-30)

**The board is drawn, run and operated in the browser, too, and the window shows its drawing while it runs.**

### New

- The site has the whole emulator with the board editor on the page [Emulator](https://ch32emulator.github.io/ch32v003-emulator/emulator): draw a board, load your program, run it and save it as a ZIP that opens in the application, too. The browser asks before an unsaved drawing is closed, and keeps it until you come back. The lesson *Draw your own board* is there, too, and **Edit board…** on the page of a lesson takes its board there. Nothing is sent anywhere.
- The **Board** panel shows the drawing of the board that runs. LEDs light up in it, displays show their picture, and you press buttons and touch pads or set voltages and values right in the drawing, with the mouse or the keyboard. While the board stands, the wires show their level. The boxes of the components are gone. See [Board](https://ch32emulator.github.io/ch32v003-emulator/reference/panels#board).
- The window of a chip (**detach**) remembers its size, its position, and whether it was maximised. On Linux with Wayland the system chooses the position.
- Folded panels belong to the chip: they stay folded when the chip goes into its own window and back. So do the file in **Source**, the address in **Memory** and the peripheral shown.
- On a board of several chips every panel of a chip says which chip it belongs to, not only **Source**.

### Fixed

- **Pins**: the field *force* of an output is grey and says why it cannot be used. A pin that was forced before the program made it an output can be let go again.
- The site: lists have their arrows again, number fields their frame and arrows.
- **Source**: all lines have the same height, and a breakpoint can be set on every line with code. The margin used to vanish on long lines. **Disassembly** had the same fault in a narrow window.
- Two windows of the application no longer overwrite each other's settings.

## 1.3.0 (2026-12-27)

**The emulator says when it cannot keep up, and gets up again when a part of it stops answering.**

### New

- When a board is too busy for the window for about three seconds, the emulator pauses it and asks what to do. The question names the chip that prints the most and the part that switches the most. You can continue, continue with less console output, or leave the board paused. The result of the emulation stays the same. **Ask when the board is too busy** in the top bar switches the question off. See [A board that is too busy](https://ch32emulator.github.io/ch32v003-emulator/reference/panels#too-busy).
- A window or an emulator that does not answer for ten seconds no longer means the end of the application: it asks and starts the part again. The board stays, and so does a drawing in the board editor that has not been saved. An emulator that has ended is started again with the same board. The live emulator on the site does the same. See [When something stops answering](https://ch32emulator.github.io/ch32v003-emulator/reference/panels#stuck).

### Fixed

- Closing the main window closes the documentation, too, and the application ends. It used to go on without a board window, and the next start said that the GDB port is already in use.

## 1.2.1 (2026-12-27)

**A busy board no longer overloads the window.**

### Changed

- The emulator waits until the window has shown the last state before it sends the next one. A board that is too busy for the window is drawn less often, and **Pause** shows at once. When the console cannot keep up, a line such as `… 950 lines skipped …` stands in the place of the oldest output left out.

### Fixed

- **Continue at step …** of a lesson no longer hangs when a step before it sets a breakpoint.

## 1.2.0 (2026-12-27)

**Draw your own board.** The application has an editor for boards: **New board** and **Edit board…** in the top bar. The guide [Draw your own board](https://ch32emulator.github.io/ch32v003-emulator/guides/draw-a-board) leads you through it, and the lesson of the same name watches what you do.

### New

- The board editor in a window of its own: drag chips, LEDs, buttons, displays and devices from a list and join their pins with wires. The CH32V003 is offered in every package; when you change it, the wires stay at their pins.
- Select by an area, copy and paste (also into another board), align, undo and redo.
- The editor shows what would not work where it is: an open terminal, a missing pull-up, a voltage a pin does not take, two devices with one I2C address, an LED without a resistor, a short circuit of the supply.
- Supply and ground symbols, resistors between any two nets, and LEDs and buttons with both terminals: an LED can go to the supply, too.
- The page [Parts of a board](https://ch32emulator.github.io/ch32v003-emulator/reference/parts): what every part is for, how to wire it, its settings and an example. **How to use it** in the editor opens it.
- An example you can run for every part: **? Lessons → Examples → One part at a time**.
- The example boards `button-two-leds`, `button-swaps-leds`, `button-pulldown`, `generator-led`, `gate-inverter`, `spi-sensor` and `touch-pad`.

### Changed

- **Save board…** and the editor write `board.json` in the format version 3. The application 1.1.0 and older do not read it. Boards in the versions 1 and 2 open as before.

### Fixed

- A firmware that prints a lot (about 400 000 characters, 15 seconds at 1000 lines per second) no longer freezes the window.
- The examples open on the web site, too: their programs were missing there.

## 1.1.0 (2026-12-24)

**The emulator can be installed.** Node.js and pnpm are needed only for the source code.

This is an **unofficial** emulator of the CH32V003, not made or supported by WCH, and it was created with the AI Claude. You can also [try it in the browser](https://ch32emulator.github.io/ch32v003-emulator/) without installing anything.

### New

- An installer for Windows, a `.deb` package and an AppImage for Linux. The installer is not signed: Windows warns, see [how to install](https://ch32emulator.github.io/ch32v003-emulator/getting-started#install-the-application). `SHA256SUMS.txt` has the checksums.
- The example projects of VS Code for the installed application (`…-vscode-projects.zip`): F5 builds the program, starts the emulator and stops at `main()`.
- The application is a command too: `ch32v003-emulator --board board.json` starts it with a board, or gives the running one the new build.
- The version in the title of the window, *Help → About*, an icon, and the licenses of the libraries.

### Fixed

- The guide for Ubuntu left out the package `libnewlib-dev`; without it the example projects did not build (`stdio.h: No such file or directory`).
- After the emulator was closed and opened in another way, F5 could say that it runs with another board.

## 1.0.0 (2026-12-23)

The first public release of the **unofficial** CH32V003 emulator, created with the AI Claude.

**Try it without installing anything:** <https://ch32emulator.github.io/ch32v003-emulator/>

### What it does

- Runs unchanged firmware (ELF) built with ch32fun or PlatformIO: the QingKe V2A core with the XW instructions and the peripherals of the CH32V003, measured on real chips.
- Simulates a board: buttons, LEDs, pull-ups, analog sources, gates, waveform generators, I2C and SPI devices, OLED displays, an EEPROM, and several chips on one common time axis.
- Debugs from VS Code with F5: ready-made projects for Cortex-Debug, Native Debug, C/C++ and PlatformIO, or plain GDB.
- Goes back in time: step back, continue back, a time slider, a run saved to a file.
- Runs series of tests from the command line with many random seeds.
- Teaches itself: five interactive lessons in the application and on the web.

### Good to know

- **There is no installer yet.** The application runs from the source code and needs Node.js 22.12 or newer and pnpm, see the [README](README.md#start). Installers for Windows and Linux are the next step.
- Tested on Ubuntu and Windows (all automatic tests); the application was used on Ubuntu and Windows 10. macOS was not tried.
- Only the CH32V003 was measured. Other chips of the CH32V00x family are experimental.
- The timing model gives exactly the number of cycles measured on the chip in 1701 of 2054 cases; the others are known deviations. Check timing-critical code on real hardware.
- A board with your own parts and wires is described in a file (`board.json`); there is no editor in the window yet.
