# platformio: the blink program built by PlatformIO

The same program as in [`blink`](../blink/README.md), one LED on pin PD6. PlatformIO brings its own compiler and library, so you do not need to install them.

**First time here?** You need the emulator itself: [What you need](../README.md#what-you-need).

## Your first debugging session

PlatformIO does not start the emulator, so you start it once by hand.

1. Install the extension **PlatformIO IDE** in VS Code.
2. **Open this folder:** *File → Open Folder…*, choose `platformio`. The first time PlatformIO downloads the compiler and the library, which can take several minutes; wait until it is done.
3. **Build** the program: the check mark in the status bar at the bottom, or *PlatformIO: Build* in the command palette (Ctrl+Shift+P).
4. **Start the emulator:** *Terminal → Run Task… → emulator*. Its window opens with the board.
5. Open *Run and Debug* (Ctrl+Shift+D), choose **PIO Debug** in the list at the top and **press F5**. The program stops at the first line of `main()`.
6. In `src/main.c` click left of the line number of `funDigitalWrite( PD6, FUN_HIGH );`. A red dot appears: a breakpoint.
7. **Press Continue** (F5). The program stops on that line. Press **Step Over** (F10): the LED in the emulator goes on.
8. Click the red dot again to remove it and press **Continue**. The LED blinks and the *Console* panel of the emulator counts: `blink 1`, `blink 2`, …

## Change something

1. In `src/main.c` change `blink_once( 100 )` to `blink_once( 500 )`.
2. Stop debugging (Shift+F5). Leave the emulator open.
3. Press **F5**. PlatformIO builds the program and loads the new one into the emulator.

## Continue or Run?

While VS Code is debugging, start the program with **Continue in VS Code**. The *Run* button of the emulator does not start it then, and a note beside the button says so. When you stop debugging, *Run* works again.

## When something does not work

| You see | Do this |
|---|---|
| *Connection timed out* or *could not connect* | The emulator is not running: step 4. |
| The terminal does not find `ch32v003-emulator` | The application is not installed, or it is the AppImage: put the full path of its file in `"emulator.command"` in `.vscode/settings.json` ([more](../README.md#what-you-need)). |
| *Node.js 22.12.0 or newer is needed* | VS Code uses an older Node.js. The message says which one and what to do ([more](../README.md#an-older-nodejs)). |
| *the firmware of chip chip0 is not built* | Build the program first: step 3. |
| *This Linux does not let Electron use its sandbox* | In `.vscode/settings.json` set `"emulator.noSandbox": true` and run the task again ([why](../README.md#linux-the-sandbox-of-electron)). |
| *the emulator is running with another board* | Close the window of the emulator and run the task again. |

`.vscode/launch.json` is written by PlatformIO: do not edit it. The settings of the debugger are in `platformio.ini`.
