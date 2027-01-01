---
pageClass: emu-page
aside: false
---

# Going back in time

Most debuggers only go forward: when you step one line too far, you start the program again and hope it does the same thing. This emulator **records the whole board while it runs**, so you can go backwards: undo an instruction, return to the last time a breakpoint was hit, or drag a slider to any moment of the run. Everything goes back together: the registers and memory of every chip, the pins and wires, the LEDs, the console.

## Try it

The emulator below runs the board of lesson 1: an LED on pin PD6 blinks every 100 ms and the firmware prints a line at every change. It is the same emulator as the application, running in your browser.

<LiveEmulator lesson="01-blink-and-printf" :nets="['PD6']" />

1. **Record something.** Press **Run**, let the LED blink for two or three seconds, then press **Pause**. The row under the Run button is the **recording**: the slider covers the whole run so far, the text under it says how long it is, and the counter beside that says how many **checkpoints** the board has taken.
2. **Jump into the past.** Drag the **time slider** to about the middle and release it. The badge **in the past** lights up. Look at the board: the console ends with the line printed at that moment, the LED is on or off as it was then, and the logic analyzer shows the PD6 wire up to that time. For small moves use the keys: **←** and **→** are one instruction, with **Shift** 1 ms, with **Ctrl** 100 ms.
3. **Undo single instructions.** Press **◀︎ Step back** (in the bar of the chip, next to Step) a few times. Each press undoes one instruction; the **Registers** panel highlights what changed, the **Disassembly** panel shows the instruction.
4. **Go back to a breakpoint.** In the **Source** panel click the margin left of line **17**, `printf( "LED on, blink %d\n", blinks );`: a red dot appears. Drag the slider all the way to the right, then press **◀︎◀︎ Continue back**. The board goes back to the **last time line 17 was about to run**: the console ends with the line before it. Press Continue back again: one blink earlier.
5. **Replay.** Click the red dot to remove the breakpoint and press **Run**. The board replays the recording (the console does not repeat what you have already seen) and goes on live when it reaches the end.
6. **Keep it.** **Export session…** saves the recording as a file. **Import session…** opens it here or in the application on another computer, and the board does exactly the same run again.

Prefer a guided tour? [Lesson 5, going back in time](/lessons/05-going-back-in-time) walks you through it step by step and checks every step.

## How it works

While the board runs, it keeps two things:

- **checkpoints**: complete snapshots of the board, taken every millisecond of board time (every 10 ms while all chips sleep). Parts of the memory that did not change are shared between them, so a checkpoint of one chip costs about 1 KiB;
- the **journal of inputs**: everything that came from outside (a button you pressed, text you typed into the console, a firmware you loaded), each with the exact moment it happened.

To show you the board at an earlier moment *t*, the emulator restores the nearest checkpoint before *t* and **replays** the run from there to *t*, applying the inputs of the journal at their original moments. The emulator is deterministic, so the replay is exact: the board at *t* is, bit for bit, what it was the first time.

<figure class="emu-fig" aria-label="Going back to a moment t: restore the checkpoint before t, then replay the run to t">
<svg viewBox="0 0 760 220" role="img">
  <title>Restore the nearest checkpoint, then replay to the moment you want</title>
  <defs><marker id="emu-fig-head" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="8" markerHeight="8" orient="auto-start-reverse"><path class="head" d="M0,0 L10,5 L0,10 z" /></marker></defs>
  <path class="arrow back" d="M 696 74 C 610 6, 440 6, 368 114" marker-end="url(#emu-fig-head)" />
  <text class="label accent" x="540" y="18" text-anchor="middle">① restore the checkpoint before t</text>
  <line class="axis" x1="40" y1="130" x2="730" y2="130" />
  <polygon class="axis-head" points="730,124 742,130 730,136" />
  <text class="label" x="742" y="156" text-anchor="end">board time</text>
  <text class="label" x="40" y="156">start of the recording</text>
  <g class="cp">
    <rect x="66" y="120" width="20" height="20" rx="3" /><rect x="206" y="120" width="20" height="20" rx="3" />
    <rect x="346" y="120" width="20" height="20" rx="3" /><rect x="486" y="120" width="20" height="20" rx="3" />
    <rect x="626" y="120" width="20" height="20" rx="3" />
  </g>
  <text class="label strong" x="76" y="108" text-anchor="middle">checkpoint</text>
  <line class="dim" x1="216" y1="170" x2="356" y2="170" />
  <text class="label" x="286" y="188" text-anchor="middle">every 1 ms</text>
  <g class="input">
    <polygon points="286,118 296,130 286,142 276,130" /><polygon points="566,118 576,130 566,142 556,130" />
  </g>
  <text class="label" x="286" y="108" text-anchor="middle">button pressed</text>
  <text class="label" x="566" y="108" text-anchor="middle">text typed</text>
  <line class="now" x1="700" y1="76" x2="700" y2="142" />
  <text class="label strong" x="700" y="68" text-anchor="middle">now</text>
  <line class="target" x1="430" y1="76" x2="430" y2="200" />
  <text class="label strong accent" x="438" y="214">t: the moment you want to see</text>
  <path class="arrow fwd" d="M 360 144 C 374 172, 410 172, 426 146" marker-end="url(#emu-fig-head)" />
  <text class="label accent" x="440" y="172">② replay to t</text>
</svg>
<figcaption>Going back to <em>t</em> costs one restore and a short replay, however long the run was: at most 1 ms of board time in the last two seconds, up to 10 ms further back.</figcaption>
</figure>

The recording lives in memory, under a budget (64 MiB by default). Checkpoints older than two seconds are kept every 5 ms, older than ten seconds every 10 ms. When the budget is full, the older ones are thinned out further: the recent past stays dense, the distant past gets coarser, and the oldest part is dropped last. To give you an idea: 100 ms of the blink board took <EmuOutput name="recordingCheckpoints" /> checkpoints, about <EmuOutput name="recordingKiB" /> KiB (numbers from the emulator that built this page).

## What goes back, and what does not

| Goes back with the board | Stays as it is |
|---|---|
| registers, memory and peripherals of **every** chip | your breakpoints (they are tools, not part of the board) |
| pins and the history of every wire (logic analyzer) | the panels you opened or folded |
| components: LEDs, displays, sensors, the state of a button | the files you loaded, unless you go back before the load |
| the console: it shows what was printed **up to** that moment | |

## Changing the past

Standing in the past, you can do more than look. **Run**, **Step** and **Continue** go forward from there, replaying the inputs of the journal. But if you give the board a **new input** (press a button, type into the console), the old future is no longer true: the emulator discards it and the board computes a new one from your input on.

## In GDB and VS Code

When the board records, its GDB server tells GDB so, and GDB's reverse commands work: `reverse-stepi`, `reverse-continue`, `reverse-step`, `reverse-next`, `reverse-finish`. In VS Code the *Native Debug* extension has a **Step back** button; *Cortex-Debug* has none, use `-exec reverse-stepi` in the Debug Console. See [Debugging in VS Code](/guides/vscode).

## Limits

A line-wise step back in GDB (`reverse-step`, the Step back button of Native Debug) over a long loop, for example `Delay_Ms(250)`, takes practically forever: GDB composes it from single-instruction steps, and a delay loop has millions of them. Use **Continue back** to a breakpoint, the time slider, or `reverse-stepi`. The **Step back** button of the emulator itself undoes one instruction and is always quick.
