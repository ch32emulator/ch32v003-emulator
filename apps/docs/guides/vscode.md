# Debugging in VS Code

The emulator starts a **GDB server for every chip** on `127.0.0.1` (port 3333 for the first chip, 3334 for the second, …; `chips[].gdbPort` in [`board.json`](/reference/board-json) sets it). The title of each chip panel shows its address. Any GDB client can connect: VS Code with *Cortex-Debug* or *Native Debug*, [PlatformIO](/guides/platformio), or plain `gdb-multiarch`.

What you debug in VS Code and what you see in the emulator window is the same chip: a stop in one shows in the other, and **Pause** works from both sides.

## Ready-made projects

Complete projects with their `.vscode` settings come in two forms, with the same files and different settings of how the emulator starts:

- **For the installed application:** `ch32v003-emulator-…-vscode-projects.zip` of the [release](https://github.com/ch32emulator/ch32v003-emulator/releases/latest). Unpack it anywhere. With the AppImage of Linux put the full path of its file in `emulator.command` in `.vscode/settings.json`.
- **For the source code:** the folder `examples/vscode` of the repository.

Open the folder of one of them in VS Code and press F5: the project is built, **the emulator starts with the board of the project** (or gets the new build when it already runs), and the debugger stops at `main()`.

| Project | What it is for |
|---|---|
| `develop` | the start of a project of your own: two source files, a button and an LED |
| `blink` | the smallest project, to compare the ways to debug |
| `two-chips` | two chips on a UART, a debug session for each |
| `platformio` | the blink program built by PlatformIO |
| `arduino` | a sketch of the [Arduino IDE](/guides/arduino), built by the Arduino CLI; the debugger stops in `setup()` |

*Run and Debug* offers Cortex-Debug, Native Debug, the C/C++ extension of Microsoft, and joining a program that already runs. Each project has a `README.md` with the steps; what to install (on Linux and Windows) and how to copy a project elsewhere is in the `README.md` beside them. The installed application needs no Node.js. With the source code VS Code has to use Node.js 22.12 or newer; when it finds an older one, F5 stops and says so, and the setting `emulator.node` of the project can name another.

While VS Code debugs, start the program with **Continue** in VS Code: **Run** in the emulator does not start it until the debugging ends, and a note beside the button says so. **Pause** works from both sides. When you stop debugging, the program runs on and **Run** works again.

### The emulator as a command

The projects start the emulator with a command you can use in your own `tasks.json` too:

```bash
ch32v003-emulator --board board.json
```

When the emulator does not run, it opens with the board and the command ends as soon as the debugger can connect. When it runs, its chips get the new builds that `board.json` names. On Windows the command is `%LOCALAPPDATA%\Programs\ch32v003-emulator\ch32v003-emulator.cmd`, with the source code `node scripts/emulator.mjs --board board.json`.

`ch32v003-emulator --elf program.elf` runs one program: with `board.json` from its folder, or on a chip with a serial monitor. The Arduino IDE [uploads](/guides/arduino#upload-from-the-arduino-ide) with it.

The rest of this page is for a project you set up yourself.

## F5: build, load, debug

1. Leave the emulator running. It does not need to have your program loaded.
2. Press F5. VS Code builds the project, GDB connects to `localhost:3333`, and `monitor elf <path to the .elf>` loads the build into the emulator, **including the symbols and the source lines the emulator window shows**.
3. After a change in the code press F5 again.

In a ch32fun project `make` alone *flashes a chip*; for the emulator the target is `make build`. `.vscode/tasks.json`:

```jsonc
{
  "version": "2.0.0",
  "tasks": [{ "label": "build", "type": "shell", "command": "make build", "problemMatcher": ["$gcc"], "group": "build" }]
}
```

ch32fun builds with `-Os -flto`, so many variables are "optimized out". For debugging put `CFLAGS:=-g -Og -ffunction-sections -fdata-sections -fmessage-length=0 -msmall-data-limit=8` in the Makefile before the `include` of `ch32fun.mk`.

## Cortex-Debug

`.vscode/launch.json` (install `gdb-multiarch`, and `binutils-multiarch` on Ubuntu so that the global variables show):

```jsonc
{
  "version": "0.2.0",
  "configurations": [
    {
      "name": "CH32V003 emulator: build + debug",
      "type": "cortex-debug",
      "request": "launch",
      "servertype": "external",
      "gdbTarget": "localhost:3333",
      "gdbPath": "gdb-multiarch",
      "objdumpPath": "objdump",
      "executable": "${workspaceFolder}/blink.elf",
      "cwd": "${workspaceFolder}",
      "preLaunchTask": "build",
      "runToEntryPoint": "main",
      "overrideLaunchCommands": [
        "set mem inaccessible-by-default off",
        "set arch riscv:rv32",
        "monitor elf ${workspaceFolder}/blink.elf"
      ],
      "overrideRestartCommands": ["monitor reset halt"]
    }
  ]
}
```

## Native Debug (with a Step back button)

```jsonc
{
  "name": "CH32V003 emulator (Native Debug)",
  "type": "gdb",
  "request": "attach",
  "executable": "${workspaceFolder}/blink.elf",
  "target": "localhost:3333",
  "remote": true,
  "stopAtConnect": false,
  "gdbpath": "gdb-multiarch",
  "cwd": "${workspaceFolder}",
  "preLaunchTask": "build",
  "autorun": ["set arch riscv:rv32", "monitor elf ${workspaceFolder}/blink.elf", "maintenance flush register-cache", "tbreak main"]
}
```

With `"stopAtConnect": false` the program runs to `main()` by itself after connecting.

Native Debug is the one that offers **Step back** and **Reverse continue** buttons, because it supports the `stepBack` request of the debug adapter protocol; Cortex-Debug does not. With Cortex-Debug type `-exec reverse-stepi` in the Debug Console. See [Going back in time](/concepts/checkpoints-and-reverse-debugging).

## C/C++ (cppdbg)

The extension *C/C++* of Microsoft works too:

```jsonc
{
  "name": "CH32V003 emulator (C/C++)",
  "type": "cppdbg",
  "request": "launch",
  "program": "${workspaceFolder}/blink.elf",
  "cwd": "${workspaceFolder}",
  "MIMode": "gdb",
  "miDebuggerPath": "gdb-multiarch",
  "miDebuggerServerAddress": "localhost:3333",
  "stopAtEntry": false,
  "unknownBreakpointHandling": "stop",
  "preLaunchTask": "build",
  "setupCommands": [{ "text": "set arch riscv:rv32" }],
  "postRemoteConnectCommands": [
    { "text": "monitor elf ${workspaceFolder}/blink.elf" },
    { "text": "maintenance flush register-cache" },
    { "text": "tbreak main" }
  ]
}
```

::: warning Windows
Cortex-Debug sends its commands to GDB without escaping `\`, so `monitor elf ${workspaceFolder}/…` gets a broken path there. Write the path with `/` by hand, or load the program with the script the example projects use ([the emulator as a command](#the-emulator-as-a-command)).
:::

## Several chips

Every chip has its own server, so a board with two chips gets two debug configurations and a `compounds` entry:

```jsonc
"configurations": [
  { "name": "chip A (3333)", "type": "cortex-debug", "request": "launch", "servertype": "external",
    "gdbTarget": "localhost:3333", "gdbPath": "gdb-multiarch", "objdumpPath": "objdump",
    "executable": "${workspaceFolder}/a.elf", "cwd": "${workspaceFolder}",
    "overrideLaunchCommands": ["set mem inaccessible-by-default off", "set arch riscv:rv32", "monitor elf ${workspaceFolder}/a.elf"] },
  { "name": "chip B (3334)", "type": "cortex-debug", "request": "launch", "servertype": "external",
    "gdbTarget": "localhost:3334", "gdbPath": "gdb-multiarch", "objdumpPath": "objdump",
    "executable": "${workspaceFolder}/b.elf", "cwd": "${workspaceFolder}",
    "overrideLaunchCommands": ["set mem inaccessible-by-default off", "set arch riscv:rv32", "monitor elf ${workspaceFolder}/b.elf"] }
],
"compounds": [{ "name": "board: A + B", "configurations": ["chip A (3333)", "chip B (3334)"] }]
```

A breakpoint on chip A stops the time of the whole board: see [Board time and cuts](/concepts/board-time-and-cuts). By default only the session that caused the stop gets a stop reply; the others are shown in the emulator window, and **Pause** in their VS Code session gives their state at the same cut. The switch *stop all GDB sessions* in the title bar sends a stop to every session instead.

::: tip Notes
- Connecting to a chip **resets** it (`monitor reset halt`). A chip that is connected later starts again while the other one has already gone on; for a protocol that needs both from the start connect both right after the board starts, or press **Reset** in the title bar.
- The panel *Variables* shows local variables; a global is in *Watch*.
- *Step Out* is greyed out in the outermost frame (`main`).
:::
