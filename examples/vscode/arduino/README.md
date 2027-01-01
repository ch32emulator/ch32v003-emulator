# arduino: a sketch of the Arduino IDE

An LED on PC4 blinks and the serial monitor counts. The sketch `arduino.ino` is an ordinary one: the Arduino IDE opens this folder as well. VS Code adds **F5**: build, start the emulator, stop in the sketch.

| File | What is in it |
|---|---|
| `arduino.ino` | the sketch |
| `board.json` | the board: the chip, an LED on pin PC4, a serial monitor on PD5 and PD6 |

## What you need

1. **The emulator**, the extension **Cortex-Debug** and a **GDB**: [What you need](../README.md#what-you-need). Of the tools there only GDB is needed here (`gdb-multiarch` on Linux, the xPack on Windows), no compiler and no `make`.
2. **The CH32 boards of WCH** in the Arduino IDE: [Arduino IDE](https://ch32emulator.github.io/ch32v003-emulator/guides/arduino) says how to add them.
3. **The Arduino CLI.** It is inside the Arduino IDE 2, see below.

### The Arduino CLI

VS Code builds with it, with the boards and libraries of the Arduino IDE. You need not install it: the Arduino IDE 2 has one inside, and the project finds it there. When you have installed the Arduino CLI itself, the project uses that one.

On Windows it finds the Arduino IDE also when you have installed it in another folder. When it finds neither, for example because the Arduino IDE is an AppImage, put the full path in `"arduino.cli"` in `.vscode/settings.json`, on Windows with `/` in place of `\`:

```json
"arduino.cli": "D:/Arduino IDE/resources/app/lib/backend/resources/arduino-cli.exe"
```

It finds the boards you have added in the Arduino IDE by itself.

## Your first debugging session

1. **Open this folder** in VS Code: *File → Open Folder…*, choose `arduino`. When VS Code offers to install the recommended extensions, accept.
2. **Press F5.** The sketch is built, the emulator opens with the board and the program stops at the beginning of `setup()`. The first build takes about half a minute, because the whole Arduino core is compiled.
3. **Press Continue** (F5). The LED blinks and the *Serial monitor* of the emulator shows `ready`, `blink 1`, `blink 2`, …
4. In `arduino.ino` click left of the line number of `blinks++;`. A red dot appears: a breakpoint. The program stops there.
5. Look at `blinks` under *Variables → Global*, or point at it in the sketch. Press **Step Over** (F10): it is one more.
6. Click the red dot again to remove it and press **Continue**.

## Change something

1. Change `delay(200)` to `delay(50)`.
2. Stop debugging (Shift+F5). The emulator stays open.
3. Press **F5**. The sketch is built again and the emulator gets the new one.

You can also build in the Arduino IDE (*Sketch → Export Compiled Binary*) and open the `.elf` in the emulator; when you build again, the emulator offers to load the new program.

## A sketch of your own

Copy this folder and give the folder and the `.ino` file the same new name; the Arduino tools insist on that. Then put the new name in place of `arduino.ino` in `"firmware"` in `board.json`. For another board change `board.json`, or draw it: **Edit board…** in the emulator.

## Two programs in the folder build

`arduino.ino.elf` is the program. It is built for debugging, so that **Step Over** goes through the sketch line by line: with *Optimize: Debug (-Og)* of the menu *Tools* and without the helper functions the compiler saves space with (`-mno-save-restore`). That makes it about a quarter larger than the one the Arduino IDE builds with its usual settings.

`debug.elf` is the same without the table of interrupt vectors, and only the debugger reads it. The linker leaves out the functions a sketch does not use, but their debug information stays, with the address 0. On this chip the program begins at the address 0, so GDB would mix them up and say *no line number information* in the middle of the sketch. Without a section at that address it knows that they are gone.

## When something does not work

| You see | Do this |
|---|---|
| *The Arduino CLI was not found* | Install the Arduino IDE 2, or put the full path of `arduino-cli` in `"arduino.cli"` in `.vscode/settings.json` ([The Arduino CLI](#the-arduino-cli)). |
| *Platform 'WCH:ch32v' not found* | The CH32 boards are not installed in the Arduino IDE. |
| *Main file missing from sketch* | The folder and the `.ino` file have different names. |
| *text section exceeds available space* | The sketch does not fit into 16 KB. In `"arduino.board"` in `.vscode/settings.json` change `opt=ogstd` to `opt=osstd`, the usual setting of the Arduino IDE: Step Over then jumps between the lines. Still too large: `opt=oslto`; then `setup()` may not stop. |
| *the emulator is running with another board* | Close the window of the emulator and press F5 again. |
| *This Linux does not let Electron use its sandbox* | In `.vscode/settings.json` set `"emulator.noSandbox": true` and press F5 again ([why](../README.md#linux-the-sandbox-of-electron)). |
