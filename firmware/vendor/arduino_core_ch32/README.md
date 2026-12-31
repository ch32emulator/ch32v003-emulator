# Sources of the Arduino core shown by the emulator

Unchanged copies from [openwch/arduino_core_ch32](https://github.com/openwch/arduino_core_ch32), version 1.0.8, commit
`ac5f6d99f098bc1183b3d6b2b2a294bbb9bff88a`: the files that the example sketches (`firmware/arduino`) step through and whose header names a license that allows
it. Every file keeps its header:

- **LGPL 2.1 or later** (`LICENSE.LGPL-2.1.txt`): the files that say so. `SPI.cpp` and `SPI.h` offer a choice of GPL 2 and LGPL 2.1; they are here under the LGPL 2.1.
- **BSD 3-Clause** (`LICENSE.BSD-3-Clause.txt`), Nanjing Qinheng Microelectronics: `analog.cpp`, `clock.c`, `pinconfig.h`, `pinmap.c`, `timer.c`, `uart.c`.
- **MIT**, Daniel Fekete and STMicroelectronics: `HardwareTimer.cpp` (the text is in its header).

They are **not** used to build anything: the emulator hands them to the Source panel, so that it can show `delay()` or `Serial.print` on a computer without the
Arduino IDE. Files of the core without a license in their header, and the peripheral drivers of WCH ("used for microcontroller manufactured by Nanjing Qinheng
Microelectronics"), are left out; the panel shows their instructions instead.

`files.txt` lists the files; `firmware/arduino/build.sh --sources` copies them again. A test (`apps/desktop/test/arduino-sources.test.ts`) checks that every
file with a license is here and, where the core is installed, that the copies are the originals.

The prebuilt programs `firmware/prebuilt/arduino_*.elf` are linked with this core. To build them again, with a changed library if you like, use
`firmware/arduino/build.sh`; the sketches are in `firmware/arduino`.
