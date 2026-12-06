# Checkpoints and reverse debugging

The board remembers what it did, so the debugger can go **backwards**: undo an instruction, return to the last time a breakpoint was hit, or jump to any moment of the run. All chips, all pins and all the output go back together.

## How it works

While the board runs it records:

- **checkpoints**: a complete snapshot of the board, taken every 10 ms of board time by default;
- the **journal of inputs**: everything that came from outside, such as a button press or text typed into the console, with the exact cut where it happened.

To go to an earlier moment the emulator restores the nearest checkpoint before it and **replays** the run up to there, applying the journal at the original cuts. The replay is exact: the board is bit by bit what it was.

The recording lives in memory under a budget (64 MiB by default). When it is exceeded the older checkpoints are thinned out: the recent past stays dense, the distant past gets coarser. For example, 100 ms of the blink lesson produced <EmuOutput name="recordingCheckpoints" /> checkpoints, about <EmuOutput name="recordingKiB" /> KiB (these numbers come from the emulator that built this page).

## In the window

<LiveEmulator lesson="05-going-back-in-time" />

- **Step back** (F8) undoes the last instruction of the chip shown.
- **◀◀ Continue back** (Shift+F8) goes back to the last breakpoint hit of any chip, or to the start of the recording.
- The **time slider** moves the board to any moment of the recording. Release it to go there.
- The badge **in the past** shows that the board stands before the end of the recording. **Run** replays the recording from there (your inputs are applied again) and goes on live when it reaches the end.
- **Export session…** saves the recording as a file: the board, the firmware, the snapshot at the start and the journal. **Import session…** opens it on another computer and replays exactly the same run.

An input you give while standing in the past starts another future: the old future is discarded.

## In GDB

When the board records, the GDB server announces `ReverseStep+;ReverseContinue+`, and GDB supports `reverse-stepi`, `reverse-continue`, `reverse-step`, `reverse-next` and `reverse-finish`. In VS Code the *Native Debug* extension has a **Step back** button; *Cortex-Debug* has none, use `-exec reverse-stepi` in the Debug Console. See [Debugging in VS Code](/guides/vscode).

## Limits

A line-wise **step back** (`reverse-step`) over a long loop, for example `Delay_Ms(250)`, takes practically forever: GDB composes it from single instruction steps, and a delay loop has millions of them. Use **Continue back** to a breakpoint, or the time slider.
