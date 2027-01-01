# Arduino IDE

Sketches of the Arduino IDE run in the emulator like any other program: the IDE builds an `.elf` file for the CH32V003, and the emulator runs it. You need no board for it.

::: tip Try it first
The emulator has ten ready sketches: **? Lessons → Examples → Arduino sketches**, in the application or on the page [Emulator](/emulator). [What they show](#what-was-tried) is below.
:::

## Add the CH32V003 to the Arduino IDE

The boards are made by WCH, the maker of the chip ([openwch/arduino_core_ch32](https://github.com/openwch/arduino_core_ch32)). In the Arduino IDE 2:

1. **File → Preferences**, and into *Additional boards manager URLs* put

   ```
   https://github.com/openwch/board_manager_files/raw/main/package_ch32v_index.json
   ```

2. **Tools → Board → Boards Manager…**, search for `CH32` and install **CH32 MCU EVT Boards**. With its compiler it is about 250 MB to download.
3. **Tools → Board → CH32 MCU EVT Boards → CH32V00x**, and in **Tools → Board Select** leave *CH32V003F4 EVT*. The next entry in the list, CH32VM00X, is for [other chips](/concepts/experimental-chips).

The pins have the names of the chip: `PC4`, `PD2`, and so on.

## Settings in the menu Tools

| Setting | Choose |
|---|---|
| **Debug symbols and core logs** | *Symbols Enabled (-g)*. Without it the program runs, but the emulator cannot show your source code. |
| **Optimize** | *Smallest (-Os default)*. When the sketch does not fit into the 16 KB of the chip, *Smallest (-Os) with LTO*: `String` and numbers with a decimal point need it. |
| **Clock Select** | *48MHz Internal* |

## Open the sketch in the emulator

1. **File → Save As…** and give the sketch a name. The IDE keeps a new sketch in a temporary folder until you save it, and the program would end up there, too.
2. **Sketch → Export Compiled Binary**. The IDE puts the program into the folder of the sketch: `build/WCH.ch32v.CH32V00x_EVT/` and in it `<sketch>.ino.elf`.
3. In the emulator press **Open ELF…** in the panel of the chip and choose that file. On this site it works too, on the page [Emulator](/emulator); the file stays in your browser.
4. Press **Run**.

Or let the button **Upload** do it: [Upload from the Arduino IDE](#upload-from-the-arduino-ide).

::: details I cannot find the .elf file
- **Was it *Verify*?** The button with the check mark builds the sketch as well, but leaves the program in a hidden folder of the IDE. Use *Export Compiled Binary*.
- **Is the sketch saved?** **Sketch → Show Sketch Folder** opens its folder. When that is a temporary one, with `.arduinoIDE-unsaved` in its path, save the sketch and export it again.
- **Where do saved sketches go?** Unless you choose another folder, to `Arduino` in your home folder (Linux) or in *Documents* (Windows). A sketch `blink` has its program in `Arduino/blink/build/WCH.ch32v.CH32V00x_EVT/blink.ino.elf`.
:::

After a change export the sketch again. The application notices the new file and asks **Load it**. On the web open the file once more.

**Parts.** The board is empty at first. Add an LED, a button or a display with **Edit board…**: [Draw your own board](/guides/draw-a-board).

**Serial.** When a sketch uses `Serial`, the console offers **Add serial monitor**. It is the serial monitor of the Arduino IDE: the text of `Serial.print`, a line to type, and the speed, which has to be the one of `Serial.begin`. See [Serial monitor](/reference/panels#serial). `Serial` is on the pins PD5 (TX) and PD6 (RX).

**Source.** With the debug symbols the panel *Source* shows your `.ino` file, and a click in its margin sets a breakpoint. The application finds the files on your computer. A web page cannot read them, so there you see the instructions instead.

## Upload from the Arduino IDE

With two small files the button **Upload** sends the sketch into the emulator, as if it were a board: the emulator opens, and the sketch runs. The button **Debug** works, too. It needs the emulator 1.6.0 or newer, installed.

**Once:**

1. Close the Arduino IDE and open the folder of the CH32 boards:
   - Windows: `%LOCALAPPDATA%\Arduino15\packages\WCH\hardware\ch32v\1.0.8` (paste it into the address bar of the Explorer),
   - Linux: `~/.arduino15/packages/WCH/hardware/ch32v/1.0.8`.
2. Make two files there, beside `boards.txt`, with the texts below: `boards.local.txt` and `platform.local.txt`.
3. Open the Arduino IDE, choose the board **CH32V00x**, and then **Tools → Reload Board Data**. The IDE remembers the old menu otherwise.
4. **Tools → Upload method → Emulator**.

::: details boards.local.txt
<<< ../../../examples/arduino-ide/boards.local.txt{ini}
:::

::: details platform.local.txt
<<< ../../../examples/arduino-ide/platform.local.txt{ini}
:::

**Then** press **Upload**. The first time the emulator opens with a chip and a serial monitor; every other time the open emulator gets the new sketch and runs it. The IDE needs no port. When none is chosen, it says *Could not detect the port after the upload*; the sketch runs all the same.

**A board of your own.** Draw it in the emulator with **Edit board…** and save it with **Save board…** as `board.json` in the folder of the sketch. When the emulator is closed, the next Upload opens it with that board.

**Debug.**

1. **Tools → Optimize → Debug, line by line (-Og)** and **Tools → Debug symbols and core logs → Symbols Enabled (-g)**.
2. Press **Upload**, then **Start Debugging** in the bar at the top, the third round button, beside *Upload*. The sketch stops in `setup()`; breakpoints, *Step Over* and *Restart* work.
3. To see a variable, type `print` and its name in the *Debug Console*. The list *Variables* of the IDE leaves some of them out.

::: warning Request 2 cancelled on connection close
The debugger did not start. Look at the list in the panel *Debug* on the left: the green arrow beside it starts what the list shows, and **CH32V00x** alone is the debugging of a real chip. Use the button at the top, or choose **CH32V00x (upload_method=emulator)**. If that one ends the same way, the IDE cannot start the GDB named in `platform.local.txt`, in the line `tools.ch32_emulator.gdb` of your system. Another GDB for RISC-V does as well, for example `riscv-none-elf-gdb` of the [VS Code projects](/guides/vscode#ready-made-projects).
:::

On Linux it uses `gdb-multiarch` (`sudo apt install gdb-multiarch`), because the GDB of the CH32 boards does not start on a current Ubuntu.

**A real chip** is uploaded as before: **Tools → Upload method → WCH-SWD**. The files change nothing about it.

**After an update of the CH32 boards** there is a new folder in place of `1.0.8`: copy the two files there. To remove them, delete them and use *Reload Board Data* once more.

## Press F5 in VS Code

The project `arduino` of the [ready-made projects](/guides/vscode#ready-made-projects) does all of it with one key: it builds the sketch with the Arduino CLI, which it finds inside the Arduino IDE, starts the emulator with a board and stops in `setup()`. The same folder opens in the Arduino IDE. Its `README.md` has the steps.

If you use another debugger with an `.elf` of the Arduino IDE and it says *no line number information* inside your sketch: GDB confuses it with functions the linker has left out. Give GDB a copy without the table of interrupt vectors, `riscv-none-elf-objcopy -R .init sketch.ino.elf debug.elf`; the emulator gets the original.

## What was tried

Version 1.0.8 of the CH32 boards, built with the settings above. Every sketch is a test of the emulator, too.

<ArduinoExamples />

## What to look out for

These are properties of the CH32 boards and of the chip, not of the emulator. A real chip does the same.

- **`analogWrite` takes 0 to 4095**, not 0 to 255 as on an Arduino Uno. A sketch written for the Uno lights an LED sixteen times weaker. `analogWriteResolution(8)` in `setup()` puts it right.
- **`SoftwareSerial` damages the first characters**, because the line is not set high in time. `pinMode(txPin, OUTPUT)` before `begin()` helps.
- **`EEPROM` has 26 bytes** and needs `EEPROM.commit()` after a write.
- **The `.elf` file is much larger than the program.** Most of it describes the program to a debugger and never gets to the chip. The IDE writes the real size when it has built the sketch: *Sketch uses 5892 bytes (35%)* for a blinking LED, whose `.elf` has 25 KB, or 300 KB with the debug symbols.
- **The memory is small:** 16 KB for the program, 2 KB of RAM. `Wire`, `Serial` and one more library take about two thirds of the program memory.
- **An I2C address nobody has costs about 3 ms.** Looking through all of them takes 0.4 s on a chip and a few seconds in the emulator.

What is **not** tried: libraries of others (displays, sensors), `Wire` as a slave, `TickTimer`, `WWatchdog`, and the clocks other than 48 MHz with all the sketches. They may work. If one works on a chip and not in the emulator, please [tell us](https://github.com/ch32emulator/ch32v003-emulator/issues).

Boards with other chips, such as the Arduino Uno or the ESP32, cannot be emulated here.
