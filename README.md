# CH32V003 emulator (unofficial)

Run and debug firmware for the CH32V003 microcontroller on your computer, on a simulated board with buttons, LEDs, displays and more chips. No hardware needed.

**[Try it in your browser](https://ch32emulator.github.io/ch32v003-emulator/getting-started)**: nothing to install, with lessons, and it runs your own `.elf` too.

> [!IMPORTANT]
> **This is an unofficial project.** It is not made, endorsed or supported by WCH (Nanjing Qinheng Microelectronics), the maker of the CH32V003. Names of products belong to their owners.
>
> **It was created with AI.** [Claude](https://claude.com), the AI of Anthropic, wrote the code, tests and documentation and measured the real chips, directed and checked by a human. Anthropic does not endorse or support the project either.
>
> An emulator is not the chip: test your firmware on real hardware before you rely on it.

## What it does

- **Runs unchanged firmware:** load the ELF built with [ch32fun](https://github.com/cnlohr/ch32fun), the [Arduino IDE](https://ch32emulator.github.io/ch32v003-emulator/guides/arduino) or PlatformIO.
- **You draw the board with the mouse:** the editor joins chips, LEDs, buttons and devices with wires and says what would not work, in the application and [in the browser](https://ch32emulator.github.io/ch32v003-emulator/emulator) ([guide](https://ch32emulator.github.io/ch32v003-emulator/guides/draw-a-board)).
- **Simulates a board, not just a chip:** buttons, rotary encoders, LEDs, WS2812 strips, pull-ups, analog sources, buzzers, I2C, SPI and 1-Wire devices, OLED and seven-segment displays, a serial monitor, and several chips on one common time axis.
- **Debugs from VS Code:** press F5 and your program is built, the emulator starts and stops at `main()`. Works with Cortex-Debug, Native Debug, C/C++, PlatformIO and plain GDB.
- **Runs Arduino sketches:** the buttons Upload and Debug of the Arduino IDE [work with the emulator](https://ch32emulator.github.io/ch32v003-emulator/guides/arduino#upload-from-the-arduino-ide), too.
- **Goes back in time:** step back, continue back to a breakpoint, drag the time slider, save the run to a file.
- **Runs series of tests** from the command line with many random seeds, to find bugs that appear only sometimes.
- **Follows the real chip:** the peripherals and the timing were measured on real CH32V003 chips. The documentation lists [94 points](apps/docs/reference/chip-vs-documentation.md) where the chip differs from its manuals.

Only the CH32V003 has been measured. Other chips of the CH32V00x family are [experimental](apps/docs/concepts/experimental-chips.md).

## Start

Download the application from the [latest release](https://github.com/ch32emulator/ch32v003-emulator/releases/latest): an installer for Windows, a `.deb` package or an AppImage for Linux. The installer is not signed, so Windows warns: *More info → Run anyway* ([details and checksums](https://ch32emulator.github.io/ch32v003-emulator/getting-started#install-the-application)).

Press **? Lessons** in the window: five short lessons show the emulator on ready-made boards.

### From the source code

You need [Node.js](https://nodejs.org) 22.12 or newer and [pnpm](https://pnpm.io). Tried on Ubuntu and Windows 10.

```bash
git clone https://github.com/ch32emulator/ch32v003-emulator.git
cd ch32v003-emulator
pnpm install
pnpm dev
```

If the window does not open on Ubuntu because of the sandbox, start it with `NO_SANDBOX=1 pnpm dev`.

## Write your own program in VS Code

With the installed application download also `…-vscode-projects.zip` from the [release](https://github.com/ch32emulator/ch32v003-emulator/releases/latest) and unpack it; with the source code the projects are in `examples/vscode`. Open one of these folders in VS Code and press **F5**. Each has a README with the steps; [what to install](examples/vscode/README.md#what-you-need) is the same for all.

| Project | What it is for |
|---|---|
| [`develop`](examples/vscode/develop/README.md) | the start of your own program: a button and an LED |
| [`blink`](examples/vscode/blink/README.md) | the smallest project, to compare the ways to debug |
| [`two-chips`](examples/vscode/two-chips/README.md) | two chips on a UART, both debugged at once |
| [`platformio`](examples/vscode/platformio/README.md) | the blink program built by PlatformIO |
| [`arduino`](examples/vscode/arduino/README.md) | a sketch of the Arduino IDE |

## Documentation

- **What is new:** [`CHANGELOG.md`](CHANGELOG.md) and [releases](https://github.com/ch32emulator/ch32v003-emulator/releases).
- **Users:** [the site with a live emulator](https://ch32emulator.github.io/ch32v003-emulator/). Its sources are in [`apps/docs`](apps/docs/getting-started.md); run it locally with `pnpm --filter @ch32v003/docs dev`; in the application it is under *Help → Documentation*.
- **Report a problem or help:** [`CONTRIBUTING.md`](CONTRIBUTING.md).
- **Developers:** [`docs/`](docs) and the specification [`ZADANI.md`](ZADANI.md) are in Czech. Start with [`docs/VYVOJ.md`](docs/VYVOJ.md).

## License

[MIT](LICENSE). The licenses of the libraries are in *Help → About* of the application and [on the site](https://ch32emulator.github.io/ch32v003-emulator/third-party-licenses.txt). The repository contains parts of [ch32fun](https://github.com/cnlohr/ch32fun), also under the MIT license ([`firmware/vendor/ch32fun/LICENSE`](firmware/vendor/ch32fun/LICENSE)).
