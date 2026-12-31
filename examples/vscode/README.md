# Example projects for VS Code

Complete projects with a ready `.vscode` folder. Open the folder of **one project** in VS Code (*File → Open Folder…*), press **F5**, and you debug your program in the emulator. Each project has a `README.md` that leads you through it step by step; this page has what they share.

| Project | What it is for |
|---|---|
| [`develop`](develop/README.md) | **Start here with your own program.** Two source files, a board with a button and an LED. Write code, press F5, try it. |
| [`blink`](blink/README.md) | The smallest project: one file, one LED. Good for comparing the ways to debug. |
| [`two-chips`](two-chips/README.md) | Two chips on a UART, one debug session for each. A breakpoint on one chip stops the whole board. |
| [`platformio`](platformio/README.md) | The blink program built by PlatformIO. |
| [`arduino`](arduino/README.md) | A sketch of the Arduino IDE, built by the Arduino CLI. |

## What F5 does

1. It builds the project (`make build`). An error in the code stops here.
2. It starts the emulator with the `board.json` of the project. When the emulator already runs, it gets the new build instead.
3. The debugger connects and stops at `main()`.

The emulator stays open when you stop debugging: the program runs on in its window. After a change press F5 again. (The *Restart* button of the debugger only resets the chip, it does not build.) To go on with another project close the window of the emulator first.

### Run in the emulator and Continue in VS Code

While VS Code debugs, it decides when the program runs: use **Continue** and **Pause** there. **Run** in the emulator does not start it then, and a note beside the button says *The debugger holds chip0: press Continue in VS Code*.

| | runs the program | stops it |
|---|---|---|
| VS Code is debugging | Continue in VS Code | Pause in VS Code or in the emulator |
| VS Code is not debugging | Run in the emulator | Pause in the emulator |

When you stop debugging, the program runs on by itself and the buttons of the emulator work again.

## Ways to debug

In `two-chips` the names start with *Both chips* instead of *Emulator*. Choose one in *Run and Debug* (Ctrl+Shift+D); F5 then uses it until you choose another. Each needs its extension; VS Code offers to install them when you open the project.

| Configuration | Extension | Notes |
|---|---|---|
| Emulator: Cortex-Debug | `marus25.cortex-debug` | The default. Shows the global variables too. |
| Emulator: Native Debug | `webfreak.debug` | Has the buttons **Step Back** and **Reverse Continue**. With two chips it may report "Selected thread is running" at the start; that does no harm. |
| Emulator: C/C++ (cppdbg) | `ms-vscode.cpptools` | You have it already if you use the C/C++ extension of Microsoft. |
| Only chip A / Only chip B | `marus25.cortex-debug` | In `two-chips`: debug one chip, the other just runs. |
| Emulator: join the running program | `marus25.cortex-debug` | Stops the program where it is: no build, no reset. The emulator has to be running. |
| PIO Debug | `platformio.platformio-ide` | Only in `platformio`, see below. |

Without any extension: *Terminal → Run Task… → GDB in a terminal* (`blink` and `develop`).

## What you need

- **The emulator**, in one of two ways. The files of the projects are the same, only the settings that start the emulator differ:
  - **The installed application** and the projects from `ch32v003-emulator-…-vscode-projects.zip`, both from the [releases](https://github.com/ch32emulator/ch32v003-emulator/releases). Nothing else is needed for the emulator. With the AppImage of Linux put the full path of its file in `"emulator.command"` in `.vscode/settings.json`; the `.deb` package and the installer of Windows need no setting.
  - **The repository** with its folder `examples/vscode`: Node.js 22.12 or newer, pnpm, and `pnpm install` in the main folder.
- **Linux (Ubuntu):** `sudo apt install gcc-riscv64-unknown-elf libnewlib-dev make gdb-multiarch`
- **Windows:** `make` and the compiler, see [below](#windows). The projects have their settings for it.

ch32fun does not have to be installed: the folder [`ch32fun`](ch32fun) has the part the projects need.

### Windows

1. **make:** in a terminal run `winget install --id ezwinports.make --exact`.
2. **Compiler and GDB:** download `xpack-riscv-none-elf-gcc-…-win32-x64.zip` from the [releases of the xPack](https://github.com/xpack-dev-tools/riscv-none-elf-gcc-xpack/releases) and unpack it to a short path without spaces, for example `C:\xpack`.
3. Add the folder `bin` of the unpacked compiler to `PATH`: *Start → Edit environment variables for your account → Path → Edit → New*.
4. Close every window of VS Code and open it again: it reads `PATH` only when it starts.
5. Check it in a new terminal: `make --version`, `riscv-none-elf-gcc --version` and `riscv-none-elf-gdb --version` each print a version. With the emulator from the repository `node --version` has to print 22.12 or newer.

The project `platformio` needs neither: PlatformIO brings its own tools.

### An older Node.js

Only with the emulator from the repository; the installed application needs no Node.js. The emulator needs Node.js 22.12 or newer, and VS Code may use another one than your terminal. When it is too old, F5 stops with *Node.js 22.12.0 or newer is needed* and names the one it found. Do one of these:

- **Make a newer one the default.** With nvm: `nvm install 22`, then `nvm use 22`. Close VS Code and open it again.
- **Keep your default** and set `"emulator.node"` in `.vscode/settings.json` of the project to the path of a newer one. `nvm root` prints the folder where nvm keeps them. On Windows write the path with `/`, for example `"C:/nvm/v22.12.0/node.exe"`.

### Linux: the sandbox of Electron

The `.deb` package does not have this problem. With the repository on newer Ubuntu releases the emulator may not start from VS Code; the terminal then says *"This Linux does not let Electron use its sandbox"*. Set `"emulator.noSandbox": true` in `.vscode/settings.json` of the project. The window of the emulator then runs without the sandbox of Chromium; it shows only its own pages, links open in your browser.

## Your own project

Copy `develop` and the folder `ch32fun` next to it, wherever you like. With the installed application that is all. With the repository also change `emulator.root` in `.vscode/settings.json` to its folder, for example `"/home/me/ch32v003-emulator"` or `"C:/work/ch32v003-emulator"`.

- **More source files:** `ADDITIONAL_C_FILES` in the `Makefile`.
- **Other parts and wires:** `board.json` ([format](https://ch32emulator.github.io/ch32v003-emulator/reference/board-json)). Close the emulator and press F5 to use the changed board.
- **Another name of the program:** `TARGET` in the `Makefile`, `firmware` in `board.json`, and the `.elf` in `.vscode/launch.json` and `.vscode/tasks.json`.
- **A real chip:** use the complete [ch32fun](https://github.com/cnlohr/ch32fun) (set `CH32FUN_DIR` in the `Makefile` to its folder `ch32fun`), which has the programmer `minichlink`: `make cv_flash`.

## PlatformIO

PlatformIO does not start the emulator: you start it once with a task, then F5 builds the project and loads it. The steps are in the [README of the project](platformio/README.md).
