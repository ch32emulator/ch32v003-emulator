# Lesson format

A lesson is data: a JSON file `apps/desktop/lessons/<id>/lesson.json`. The application and this site read the same files, and the emulator walks every lesson through its reference solution in an automatic test, so a lesson cannot get out of date.

```jsonc
{
  "formatVersion": 1,
  "id": "02-breakpoints-and-registers",       // lower-case words, digits and -; also the name of the folder
  "title": "2. Breakpoints, stepping and registers",
  "summary": "one line for the list",
  "speed": "realtime",                        // or "max": the speed of the board in the lesson
  "editor": false,                            // true: it needs the board editor; on this site it runs on the page Emulator
  "sources": ["debug_target/debug_target.c"], // source files for the source view (paths below firmware/)
  "board": { "formatVersion": 1, /* a board.json; the firmware of a chip is just a file name */ },
  "steps": [
    {
      "id": "breakpoint",
      "title": "Set a breakpoint",
      "text": "Markdown…",
      "anchor": "source-gutter@29",            // what "Show me" lights up in the application
      "done": { "kind": "breakpoint", "chip": "chip0", "line": { "file": "debug_target.c", "line": 29 } },
      "advance": "auto",                       // or "manual": a step the board completes by itself waits for Next
      "solution": [{ "do": "breakAtLine", "chip": "chip0", "line": { "file": "debug_target.c", "line": 29 } }]
    }
  ]
}
```

The **text** is Markdown with paragraphs, lists, `**bold**`, `*emphasis*`, `` `code` `` and links; anything else is shown as text. A step is **done** when its condition holds over the state of the emulator; the guide notices by itself. With `"advance": "auto"` (the default) it goes on, with `"manual"` it shows the step done and waits for **Next**: use that for a step in which the user does nothing but watch. The **solution** is what a user would do; "Do it for me" and the tests do it.

On this site there are no anchors (there is no application to highlight): a step shows its text and tells whether its condition holds over the live emulator.

## Conditions

| `kind` | Fields | Holds when |
|---|---|---|
| `all`, `any` | `of` | all / at least one of the conditions hold |
| `not` | `of` | the condition does not hold |
| `boardRunning` | `running` | the board runs / stands |
| `speed` | `mode`: `realtime` / `max` | the speed mode |
| `boardTime` | `op`, `ms` | board time compared with a number |
| `timeline` | `inPast`, `atStart`, `atEnd` | the board stands in the past / at the start / at the end of the recording |
| `chipState` | `chip`, `state` | the chip is `running`, `sleeping` or `halted` |
| `chipStopped` | `chip`, `reason`, `line`, `symbol` | the chip is halted (for the reason, on a source line, inside a function) |
| `breakpoint` | `chip`, `line` or `symbol` | a breakpoint is set on the line / function |
| `console` | `chip`, `text`, `count` | the console contains the text (at least `count` times) |
| `netEdges` | `net`, `op`, `value` | the number of edges of the net so far |
| `pinLevel` | `pin` (`chip0.PD6`), `level` | the level of a pin |
| `register` | `chip`, `reg`, `op`, `value` | a register (`a0`, `x10`, `pc`, …) compared with a number |
| `variable` | `chip`, `symbol`, `size`, `op`, `value` | a variable of the firmware compared with a number |
| `componentOn` | `type`, `pin`, `lit` | a component of the type is wired to the pin, also through a resistor (`lit`: an LED that lights) |
| `buttonPressed` | `component`, `pressed` | a button is held / released |
| `panelOpen` | `panel` | a panel of the window is not folded |
| `chipSelected` | `chip` | the panel shows this chip |
| `analyzerShows` | `nets` | the logic analyzer shows these nets |

`op` is one of `eq ne lt le gt ge`. A value the board has not answered yet makes a condition false, never an error.

## Solution actions

| `do` | Fields | Does |
|---|---|---|
| `send` | `command` | a command of the protocol: `run`, `pause`, `step`, `stepOver`, `stepOut`, `stepBack`, `reverseContinue`, `reset`, `resetChip`, `setSpeed`, `setButton`, `setAnalog`, `setTouch`, `setPin`, `setDeviceValue`, `consoleInput`, `seek` |
| `breakAtLine` | `chip`, `line` | a breakpoint on all addresses of a source line |
| `breakAtSymbol` | `chip`, `symbol` | a breakpoint on a function |
| `seek` | `fraction` | go to a point of the recording (0 start, 1 end) |
| `selectChip` | `chip` | show the panel of the chip |
| `applyBoard` | `board` | the board the user draws in this step (the board editor), with the programs that are in the chips |
| `openPanel` | `panel` | unfold a panel |
| `showNets` | `nets` | show nets in the logic analyzer |

## Rules for authors

- The condition of a step must **not hold before the user does the step**; the tests check it.
- A step the user does not act in (the board completes it: "wait until the console shows …") is `"advance": "manual"`, so that it is not over before it is read. The tests check it.
- A condition describes a **result** (the console shows the text, the chip stands on the line), not a click: a button can be pressed and released in a blink.
- Refer to the interface by **anchors**, never by text or position of an element.
- A lesson must not depend on how many checkpoints the recording holds, only on the state after a step.
