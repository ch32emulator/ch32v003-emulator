# Debugging in VS Code

The emulator starts a **GDB server for every chip** on `127.0.0.1` (port 3333 for the first chip, 3334 for the second, …; `chips[].gdbPort` in [`board.json`](/reference/board-json) sets it). The title of each chip panel shows its address. Any GDB client can connect: VS Code with *Cortex-Debug* or *Native Debug*, [PlatformIO](/guides/platformio), or plain `gdb-multiarch`.

What you debug in VS Code and what you see in the emulator window is the same chip: a stop in one shows in the other, and **Pause** works from both sides.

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
  "stopAtConnect": true,
  "gdbpath": "gdb-multiarch",
  "cwd": "${workspaceFolder}",
  "preLaunchTask": "build",
  "autorun": ["set arch riscv:rv32", "monitor elf ${workspaceFolder}/blink.elf", "tbreak main"]
}
```

Native Debug is the one that offers **Step back** and **Reverse continue** buttons, because it supports the `stepBack` request of the debug adapter protocol; Cortex-Debug does not. With Cortex-Debug type `-exec reverse-stepi` in the Debug Console. See [Checkpoints and reverse debugging](/concepts/checkpoints-and-reverse-debugging).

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
