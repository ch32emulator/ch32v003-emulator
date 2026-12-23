# two-chips: debug two chips at once

Chip A sends a number over a UART, chip B answers with its double. You debug both at the same time, each in its own debug session.

| File | What is in it |
|---|---|
| `a.c` | the program of chip A: asks |
| `b.c` | the program of chip B: answers |
| `uart.h` | the UART, used by both |
| `board.json` | the board: two chips and two wires between them |

**First time here?** Install the tools first: [What you need](../README.md#what-you-need). If you have never used the debugger, start with [`blink`](../blink/README.md).

## Debug both chips

1. **Close the emulator** if it still runs with another project.
2. **Open this folder** in VS Code: *File → Open Folder…*, choose `two-chips`.
3. Open *Run and Debug* (Ctrl+Shift+D). The list at the top should say **Both chips: Cortex-Debug**; if not, choose it.
4. In `b.c` click left of the line number of `uint8_t answer = question * 2;`. A red dot appears: a breakpoint.
5. **Press F5.** VS Code builds both programs, opens the emulator and starts two debug sessions. *Call Stack* on the left shows them: *chip A* and *chip B*.
6. **Press Continue** (F5). Each chip stops once at its `main()`, so press it again until both have passed.
7. Chip B stops at your breakpoint. *Variables* shows `question`, the number chip A sent.
8. **Look at the emulator.** The time of the whole board stands still. Click chip **A** in the *Board* panel: its *Source* panel shows the line where A is at this very moment, waiting for the answer.
9. Press **Continue**: B answers, A prints and sends the next number, and B stops again.
10. Remove the breakpoint (click the red dot) and press **Continue**. The *Console* panel of chip A shows `A: 1 -> 2`, `A: 2 -> 4`, …

## Good to know

- **One stopped chip stops the whole board.** While one chip stands at a breakpoint, the other does not run either, even if VS Code shows it as running. Look for the stopped one in *Call Stack*, click it and press Continue.
- **The buttons act on one chip**, the one chosen in *Call Stack* or in the list on the debug toolbar.
- **To see chip A in VS Code too**, click *chip A* in *Call Stack* and press **Pause**. It shows A at the same moment; press Continue on both to go on.
- **Only one chip:** choose *Only chip A: Cortex-Debug* or *Only chip B: Cortex-Debug*. The other chip just runs.
- **Continue or Run?** While VS Code is debugging, use Continue in VS Code. The *Run* button of the emulator does not start the held chips, and a note beside it names them.

## When something does not work

| You see | Do this |
|---|---|
| *This Linux does not let Electron use its sandbox* | In `.vscode/settings.json` set `"emulator.noSandbox": true` and press F5 again ([why](../README.md#linux-the-sandbox-of-electron)). |
| *the emulator is running with another board* | Close the window of the emulator and press F5 again. |
| The terminal does not find `ch32v003-emulator` | The application is not installed, or it is the AppImage: put the full path of its file in `"emulator.command"` in `.vscode/settings.json` ([more](../README.md#what-you-need)). |
| *Node.js 22.12.0 or newer is needed* | VS Code uses an older Node.js. The message says which one and what to do ([more](../README.md#an-older-nodejs)). |
| *the emulator is not installed* | The emulator is the one of the repository: run `pnpm install` in its main folder. |
| Nothing moves after Continue | The other chip is still stopped: choose it in *Call Stack* and press Continue. |
| *Selected thread is running* with Native Debug | Harmless, it can appear at the start. |
