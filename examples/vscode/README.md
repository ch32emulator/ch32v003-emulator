# Example projects for VS Code

Complete projects with a ready `.vscode` folder. Open the folder of **one project** in VS Code (*File → Open Folder…*), press **F5**, and you debug your program in the emulator.

| Project | What it is for |
|---|---|
| [`develop`](develop) | **Start here with your own program.** Two source files, a board with a button and an LED. Write code, press F5, try it. |
| [`blink`](blink) | The smallest project: one file, one LED. Good for comparing the ways to debug. |
| [`two-chips`](two-chips) | Two chips on a UART, one debug session for each. A breakpoint on one chip stops the whole board. |
| [`platformio`](platformio) | The blink program built by PlatformIO. |

## What F5 does

1. It builds the project (`make build`). An error in the code stops here.
2. It starts the emulator with the `board.json` of the project. When the emulator already runs, it gets the new build instead.
3. The debugger connects and stops at `main()`.

The emulator stays open when you stop debugging: the program runs on in its window. After a change press F5 again. (The *Restart* button of the debugger only resets the chip, it does not build.) To go on with another project close the window of the emulator first.

### Run in the emulator and Continue in VS Code

While VS Code debugs, it decides when the program runs: use **Continue** and **Pause** there. **Run** in the emulator does nothing then; the line below the buttons says *stopped, waiting for GDB session of chip0*.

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

- The emulator: Node.js 22.12 or newer, pnpm, and `pnpm install` in the root of this repository.
- **Linux (Ubuntu):** `sudo apt install gcc-riscv64-unknown-elf make gdb-multiarch`
- **Windows:** `make` and the xPack [`riscv-none-elf-gcc`](https://github.com/xpack-dev-tools/riscv-none-elf-gcc-xpack) (it contains the GDB), both in `PATH`. The projects have settings for it, but they have not been tried on Windows yet.

ch32fun does not have to be installed: the folder [`ch32fun`](ch32fun) has the part the projects need.

### Linux: the sandbox of Electron

On newer Ubuntu releases the emulator may not start from VS Code; the terminal then says *"This Linux does not let Electron use its sandbox"*. Set `"emulator.noSandbox": true` in `.vscode/settings.json` of the project. The window of the emulator then runs without the sandbox of Chromium; it shows only its own pages, links open in your browser.

## Your own project

Copy `develop` and the folder `ch32fun` next to it, wherever you like, and change `emulator.root` in `.vscode/settings.json` to the folder of this repository, for example `"/home/me/ch32v003"` or `"C:/work/ch32v003"`.

- **More source files:** `ADDITIONAL_C_FILES` in the `Makefile`.
- **Other parts and wires:** `board.json` ([format](../../apps/docs/reference/board-json.md)). Close the emulator and press F5 to use the changed board.
- **Another name of the program:** `TARGET` in the `Makefile`, `firmware` in `board.json`, and the `.elf` in `.vscode/launch.json` and `.vscode/tasks.json`.
- **A real chip:** use the complete [ch32fun](https://github.com/cnlohr/ch32fun) (set `CH32FUN_DIR` in the `Makefile` to its folder `ch32fun`), which has the programmer `minichlink`: `make cv_flash`.

## PlatformIO

Open the folder `platformio` with the PlatformIO IDE extension. Build it once, run *Terminal → Run Task… → emulator*, then press F5 with the configuration *PIO Debug* (PlatformIO writes `launch.json` by itself). From then on F5 builds the project and loads it into the running emulator.
