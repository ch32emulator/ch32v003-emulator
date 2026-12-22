---
layout: home
title: CH32V003 emulator
hero:
  name: CH32V003 emulator
  text: Run, debug and rewind firmware — on a simulated board
  tagline: An emulator of the CH32V003 microcontroller with several chips, components and nets on one common time axis. Everything on this site runs on the real emulator.
  actions:
    - theme: brand
      text: Getting started
      link: /getting-started
    - theme: alt
      text: Take the lessons
      link: /lessons/
features:
  - title: Real firmware, unchanged
    details: Load the ELF your toolchain built (ch32fun, PlatformIO). The emulator runs the QingKe V2A core of the CH32V003 with the XW instructions and every peripheral, measured on the real chip. (Other chips of the family are <a href="concepts/experimental-chips">experimental</a>.)
  - title: A board, not just a chip
    details: Chips, buttons, LEDs, pull-ups, I2C and SPI devices and the wires between them. Several chips share one board time; a breakpoint on any of them stops the whole board.
  - title: Go back in time
    details: The board remembers what it did. Step back one instruction, continue back to an earlier breakpoint hit, drag the time slider, save the run as a file.
  - title: Debug with VS Code or GDB
    details: A GDB server per chip on 127.0.0.1. Cortex-Debug, Native Debug and PlatformIO connect to it; so does plain gdb.
---
