---
pageClass: emu-page
aside: false
---

# Getting started

The emulator runs firmware built for the **CH32V003** (a 48 MHz RISC-V microcontroller with 16 KB of flash and 2 KB of RAM) and puts it on a **board**: chips, components such as buttons and LEDs, and the wires between them. You see what the firmware prints, what its pins do, and you can stop it, step through it and go back in time.

::: info Unofficial, created with AI
This emulator is not made, endorsed or supported by WCH, the maker of the chip. The AI Claude wrote its code and documentation and measured the real chips, directed and checked by a human. Test your firmware on real hardware before you rely on it.
:::

## Try it here

This is the real emulator, running in your browser: the same window as the application, with every panel. Press **Run**: the firmware of lesson 1 blinks an LED on pin PD6 and prints a line at every change.

<LiveEmulator lesson="01-blink-and-printf" :nets="['PD6']" />

What you see, from the top:

- the **bar of the board**: Run, Pause, Reset, the speed, and the **recording** row with the time slider (the board remembers its run, see [Going back in time](/concepts/checkpoints-and-reverse-debugging));
- the **Board** panel: the chips and the drawing of the board, here one chip and an LED; click a chip to show its panels, press a button to press it;
- the bar of the **chip**: Step, Step over, Step out, Step back, Continue;
- the panels of the chip: **Console**, **Source** (click the margin of a line for a breakpoint), **Disassembly**, **Registers**, **Pins**, **Peripherals**, **Memory**;
- the **logic analyzer**: the history of the wires, here PD6.

Every panel has a **?** that opens its description, and **? Lessons** at the top starts a guided lesson right here.

The console prints, for example (this text was produced by the emulator when the site was built):

<EmuOutput name="blinkConsole" block />

The LED changes every 100 ms of firmware time, so one full blink takes <EmuOutput name="blinkPeriodMs" /> ms. Time in the emulator is *board time*: it does not depend on how fast your computer is (the *emulated / real* number under the buttons says how fast the emulation runs). Press **Pause**, then **Step** in the bar of the chip to execute one instruction, or **Step back** to undo it.

### Your own program in the browser

Click **Open ELF…** in the bar of the chip, choose the `.elf` of your program and press **Run**. The file is read by the page itself and stays in your computer: it is not sent anywhere.

The browser version has every panel, the breakpoints and the way back in time. VS Code and GDB, boards of your own (`board.json`) and the command line need the application.

## Install the application

Download the file for your system from the [latest release](https://github.com/ch32emulator/ch32v003-emulator/releases/latest). Nothing else is needed to run it.

| System | File | How |
|---|---|---|
| Windows 10 and 11 | `…-win-x64.exe` | Run it. It installs the emulator for you alone and needs no administrator. |
| Ubuntu, Debian | `…-linux-amd64.deb` | `sudo apt install ./ch32v003-emulator-…-linux-amd64.deb` in the folder with the file |
| Other Linux | `…-linux-x86_64.AppImage` | `chmod +x` the file and run it. Nothing is installed. |

::: warning Windows warns about the installer
The installer is not signed, because a certificate costs money every year. Windows says *Windows protected your PC*: click **More info**, then **Run anyway**. The browser may ask first whether to keep the file.

To make sure that you have the file from the release, compare its checksum with `SHA256SUMS.txt` of the release: in PowerShell `Get-FileHash .\ch32v003-emulator-…-win-x64.exe`, on Linux `sha256sum --check --ignore-missing SHA256SUMS.txt`.
:::

The title of the window shows the version, *Help → About* the rest. A newer version is installed over the old one; your settings stay.

### From the source code

For changes of the emulator itself, or for a system without a package. You need Node.js 22.12 or newer and pnpm.

```bash
git clone https://github.com/ch32emulator/ch32v003-emulator.git
cd ch32v003-emulator
pnpm install
pnpm dev
```

### The first start

The application opens with a board of one CH32V003F4P6 and nothing wired to it, so there is nothing to set up first: load your firmware with **Open ELF…** in the panel of the chip and press **Run**. The menu next to the name of the chip chooses another part.

Components, wires and more chips are described in a board file, `board.json` ([format](/reference/board-json)). You draw them with the mouse, in the application or on the page [Emulator](/emulator) of this site: **New board** opens the board editor with one chip, **Edit board…** with the board that is open now. The guide [Draw your own board](/guides/draw-a-board) leads you through it. Open a board file with **Open board…**. To start from a board that works, open an example (below) and press **Save board…**: you get the board file and, in a folder beside it, the firmware of the example. Edit the file and open it again.

## Learn it by doing

Press **? Lessons** at the top of the window. The six lessons teach the emulator on ready-made boards, and every step is checked by the emulator itself:

1. [Blink and printf](/lessons/01-blink-and-printf): run a board, read the console, watch an LED.
2. [Breakpoints, stepping and registers](/lessons/02-breakpoints-and-registers): stop on a source line, step into and over functions.
3. [A button, an interrupt and the logic analyzer](/lessons/03-button-exti-analyzer): press a button wired to a pin and watch the signals.
4. [Two chips on one board](/lessons/04-two-chips): a breakpoint on one chip stops the whole board.
5. [Going back in time](/lessons/05-going-back-in-time): step back, continue back, drag the time slider.

6. [Draw your own board](/emulator?lesson=07-draw-a-board): wire an LED and a button in the [board editor](/guides/draw-a-board) and see your board run.

The same lessons are on this site, next to a live emulator: see [all lessons](/lessons/). (One more lesson, with a chip that has not been measured, is on the page [Experimental: other chips](/concepts/experimental-chips).) The **Examples** tab of the Lessons panel opens ready-made boards (an OLED display, a button with a pull-up, two chips on a UART, …).

## Use your own firmware

Build your program with [ch32fun](https://github.com/cnlohr/ch32fun), the [Arduino IDE](/guides/arduino) or [PlatformIO](/guides/platformio) and load the `.elf`:

```bash
make build        # in a ch32fun project: build the .elf, do not flash a chip
```

In the application, or on the page [Emulator](/emulator) of this site, choose **Open ELF…** in the panel of the chip that is to run it (click a chip on the Board panel to show its panel). The file stays in your browser, it is not sent anywhere. For a source-level view the firmware needs debug information (`-g`); the emulator reads the DWARF line table and shows the current source line.

To write and debug a program in VS Code, download `…-vscode-projects.zip` from the [release](https://github.com/ch32emulator/ch32v003-emulator/releases/latest), unpack it, open its folder `develop` in VS Code and press F5 (with the source code the folder is `examples/vscode/develop`): it builds the program, starts the emulator and stops at `main()`. Its `README.md` leads you through the first session step by step. See [Debugging in VS Code](/guides/vscode), also for connecting a project you already have.

## What next

- [The board and its nets](/concepts/board-and-nets): how chips, components and wires fit together.
- [Board time and cuts](/concepts/board-time-and-cuts): why a breakpoint on one chip can stop all of them at the same instant.
- [Series of runs](/guides/emu-run-and-sweep): run a board hundreds of times with different seeds from the command line, for tests.
- [Where the CH32V003 differs from its documentation](/reference/chip-vs-documentation): 94 points where the real chip contradicts its manuals or does what they do not mention; the emulator does what the chip does.
- [Measuring a chip](/guides/measuring-a-chip): how the chip was measured and carried into the emulator, for whoever measures the next one.
