# develop: a project to write your own program in

An LED blinks, a button changes how fast. You change the code, press **F5** and try it in the emulator: no chip and no programmer needed.

| File | What is in it |
|---|---|
| `app.c` | the program: `main()` with the blinking |
| `button.c`, `button.h` | reading the button |
| `board.json` | the board: the chip, a button on pin PD3, an LED on pin PD4 |

**First time here?** Install the tools first: [What you need](../README.md#what-you-need).

## Your first debugging session

1. **Open this folder** in VS Code: *File → Open Folder…*, choose `develop`. When VS Code offers to install the recommended extensions, accept.
2. **Press F5.** VS Code builds the program, opens the emulator with the board and stops at the first line of `main()`. The first start takes a few seconds.
3. **Press Continue** (F5) in VS Code. In the emulator the green LED blinks and the *Console* panel shows `ready: press the button`.
4. **Click the button** in the *Board* panel of the emulator. The LED blinks faster and the console shows `blinking every 200 ms`.

## Look inside the program

1. In `app.c` click left of the line number of `speed = ( speed + 1 ) % …`. A red dot appears: a breakpoint.
2. Click the button in the emulator. The program stops on that line.
3. Look at *Variables* on the left: `since_ms` and `led` under *Local*, `speed` under *Static*. (`<optimized out>` means that the variable has no place in memory at this line; go a few steps on.)
4. Press **Step Over** (F10). `speed` has a new value.
5. Press **Continue** (F5). The program runs until the next click of the button.

## Change something

1. In `app.c` change the numbers in `periods_ms`, for example to `{ 1000, 500, 250 }`.
2. Stop debugging (Shift+F5). The emulator stays open.
3. Press **F5**. The program is built again and the emulator gets the new one.

An error in the code? VS Code says that the task ended with an error; the terminal and the *Problems* panel show the line.

## Continue or Run?

While VS Code is debugging, start the program with **Continue in VS Code**. The *Run* button of the emulator does not start it then, and a note beside the button says so. When you stop debugging, the program runs on by itself and *Run* works again.

## When something does not work

| You see | Do this |
|---|---|
| *This Linux does not let Electron use its sandbox* | In `.vscode/settings.json` set `"emulator.noSandbox": true` and press F5 again ([why](../README.md#linux-the-sandbox-of-electron)). |
| *the emulator is running with another board* | Close the window of the emulator and press F5 again. |
| The terminal does not find `ch32v003-emulator` | The application is not installed, or it is the AppImage: put the full path of its file in `"emulator.command"` in `.vscode/settings.json` ([more](../README.md#what-you-need)). |
| *Node.js 22.12.0 or newer is needed* | VS Code uses an older Node.js. The message says which one and what to do ([more](../README.md#an-older-nodejs)). |
| *the emulator is not installed* | The emulator is the one of the repository: run `pnpm install` in its main folder. |
| The board did not change after an edit of `board.json` | Close the window of the emulator and press F5: the board is read when the emulator starts. |

## Next

- Other debuggers, and how to copy this project to a folder of your own: [README of the examples](../README.md#ways-to-debug).
- Two chips that talk to each other: [`two-chips`](../two-chips/README.md).
