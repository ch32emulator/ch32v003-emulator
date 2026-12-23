# blink: the smallest project

One file, one LED on pin PD6. Use it to learn the debugger and to compare the ways to connect VS Code to the emulator.

**First time here?** Install the tools first: [What you need](../README.md#what-you-need).

## Your first debugging session

1. **Open this folder** in VS Code: *File → Open Folder…*, choose `blink`. When VS Code offers to install the recommended extensions, accept.
2. **Press F5.** VS Code builds the program, opens the emulator and stops at the first line of `main()`. The first start takes a few seconds.
3. In `blink.c` click left of the line number of `funDigitalWrite( PD6, FUN_HIGH );`. A red dot appears: a breakpoint.
4. **Press Continue** (F5). The program stops on that line, inside `blink_once()`. *Call Stack* on the left shows that `main()` called it.
5. **Press Step Over** (F10). The line is executed: the LED in the emulator goes on.
6. Look at *Variables*: `ms` is 100. Under *Global* open `last` and see `blinks`.
7. Click the red dot again to remove the breakpoint and press **Continue**. The LED blinks and the *Console* panel of the emulator counts: `blink 1`, `blink 2`, …
8. **Press Pause** in VS Code. The program stops where it is, most likely in the waiting loop of `Delay_Ms()`.
9. **Stop debugging** (Shift+F5). The emulator stays open and the program runs on.

## Try another way to debug

1. Open *Run and Debug* (Ctrl+Shift+D).
2. Choose a configuration in the list at the top.
3. Press F5. It stays chosen until you choose another.

| Configuration | When to use it |
|---|---|
| Emulator: Cortex-Debug | The usual choice. Shows the global variables too. |
| Emulator: Native Debug (has Step Back) | You want to go **back**: stop at a breakpoint, press *Step Over*, then *Step Back*. Going back over a long `Delay_Ms()` takes very long. |
| Emulator: C/C++ (cppdbg) | You have the C/C++ extension of Microsoft and want no other. |
| Emulator: join the running program (Cortex-Debug) | The program already runs in the emulator and you want to see where it is, without a reset. |

Without any extension: *Terminal → Run Task… → GDB in a terminal*. Type `next` to step, `print blinks` to show a variable, `continue` to run, Ctrl+C to stop, `quit` to leave.

## Continue or Run?

While VS Code is debugging, start the program with **Continue in VS Code**. The *Run* button of the emulator does not start it then, and a note beside the button says so. When you stop debugging, *Run* works again.

## When something does not work

| You see | Do this |
|---|---|
| *This Linux does not let Electron use its sandbox* | In `.vscode/settings.json` set `"emulator.noSandbox": true` and press F5 again ([why](../README.md#linux-the-sandbox-of-electron)). |
| *the emulator is running with another board* | Close the window of the emulator and press F5 again. |
| The terminal does not find `ch32v003-emulator` | The application is not installed, or it is the AppImage: put the full path of its file in `"emulator.command"` in `.vscode/settings.json` ([more](../README.md#what-you-need)). |
| *Node.js 22.12.0 or newer is needed* | VS Code uses an older Node.js. The message says which one and what to do ([more](../README.md#an-older-nodejs)). |
| *the emulator is not installed* | The emulator is the one of the repository: run `pnpm install` in its main folder. |
| *Connection timed out* with *join the running program* | The emulator is not running: this configuration does not start it. Use another one first. |

## Next

Write a program of your own in [`develop`](../develop/README.md).
