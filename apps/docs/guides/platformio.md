# PlatformIO

A PlatformIO project for the CH32V003 (platform `ch32v`) debugs in the emulator as a **custom GDB server**: PlatformIO does not start the emulator, it only connects to it. Start the emulator first (it listens on `localhost:3333`), then debug.

::: tip A ready-made project
`examples/vscode/platformio` in the repository is a complete PlatformIO project for the emulator, with a board, a task that starts the emulator, and a `README.md` with the steps. Open its folder in VS Code. The rest of this page is for a project of your own.
:::

## platformio.ini

```ini
[env:emulator]
extends = env:ch32v003f4p6
build_type = debug
debug_tool = custom
debug_port = localhost:3333
debug_init_cmds =
  set mem inaccessible-by-default off
  set arch riscv:rv32
  set remotetimeout unlimited
  set breakpoint always-inserted on
  target extended-remote $DEBUG_PORT
  monitor elf $PROG_PATH
  $INIT_BREAK
debug_load_cmds = load
debug_init_break = tbreak main
```

PlatformIO builds the project before debugging and substitutes `$PROG_PATH` with the absolute path of the build. **F5** (the *PIO Debug* configuration) is therefore: build, load into the emulator with its symbols and source lines, debug.

The `ch32v` platform is not in the PlatformIO registry: it is installed from GitHub (`platform = https://github.com/Community-PIO-CH32V/platform-ch32v.git`; pin it to a commit).

## XW instructions

Firmware built by PlatformIO with the WCH compiler (`-march=rv32ecxw`) can contain the **XW** instructions of the QingKe core (compressed forms of byte and half-word loads and stores). The emulator runs and steps them, and shows them correctly (`c.lbu a3, 0(a0)`); upstream GDB can show them as `.short 0x2114`.

## Two chips

For a board with two chips make two environments, `chipA` and `chipB`, with `debug_port = localhost:3333` and `localhost:3334`, and run `pio debug -e chipA --interface=gdb -x .pioinit` in one terminal and the same for `chipB` in another. In VS Code the PlatformIO IDE debugs one environment at a time; for both at once use *Cortex-Debug* with a `compounds` entry, see [Debugging in VS Code](/guides/vscode#several-chips).
