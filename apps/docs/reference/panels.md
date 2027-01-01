# The window and its panels

The **?** button in the corner of a panel of the application opens its section on this page.

## Top bar {#toolbar}

The bar at the top has **Run**, **Pause**, **Reset** (the board is reset, the RAM survives) and **Cold start** (a power cycle: RAM and registers get the start-up pattern), the speed menu (*real time* or *max speed*), **Open board…** (opens a [`board.json`](/reference/board-json); on this site also a ZIP), **Save board…** (writes one, with the parts chosen and the firmware of the chips), **Edit board…** and **New board** ([draw the board](/guides/draw-a-board) with the mouse: in the application in a window of its own, on this site on the page [Emulator](/emulator)), the *profile* and *seed* of the board (see [Profiles and seeds](/concepts/profiles-and-seeds)), and the *scheduler* (see [Board time and cuts](/concepts/board-time-and-cuts)).

**Save board…** in the application asks where to save and names the firmware by paths relative to the file you chose. Firmware that has no file of its own (an example, a lesson) is written into a folder `<name>.firmware` beside it. On this site the button downloads a ZIP with the board file and the firmware in the folder `board.firmware`; unpacked, it opens in the application.

**Open ELF…**, which loads your firmware, is not in this bar: every chip has its own in its panel, next to the name of the firmware it runs.

The two lines below it belong to the recording: **Continue back** and the **time slider**, and under them the time, the checkpoints and the session file buttons (see [Going back in time](/concepts/checkpoints-and-reverse-debugging)).

While the board is paused, the arrow keys move it in the recording. You need not click the slider first:

| Keys | The board goes back or forward by |
|---|---|
| ← → | one instruction of the chip shown, the smallest step there is |
| Shift + ← → | 1 ms |
| Ctrl + ← → | 100 ms |

Hold a key to go on. Forward they stop at the end of the recording. In a text field, a menu or another slider, and on a knob of the board, the arrows do what they do there.

**? Lessons** opens the lessons panel. In the application, **Show unmeasured chips (CH32V00x, experimental)** (off at first) adds the chips that have not been measured on a real chip to the parts menu, with their lesson and example boards ([Experimental: other chips](/concepts/experimental-chips)); a board that has such a chip names it in a line of the bar, whatever the setting. The *theme* menu switches the colours of every window, the documentation included: *system* follows the setting of the operating system, *light* and *dark* keep their colours. On this site the switch in the navigation bar does the same.

**Ask when the board is too busy** (on at first) is explained in [A board that is too busy](#too-busy).

## A board that is too busy {#too-busy}

A board can do more than a window can show: a generator of 1 kHz in the place of a button makes a program print a thousand lines a second. The emulator then draws the window less often. If the window still does not keep up for about three seconds, the emulator pauses the board and asks. The question names the chip that prints the most and the part that switches the most, if one of them stands out.

- **Continue** goes on as before. You are not asked again until a board is opened (the same example or lesson counts, too) or built again (**Apply to emulator**, another part for a chip). If the window keeps up then, there is no question.
- **Continue with less console output** shows about 1000 characters a second, for all chips together, and a line such as `… 950 lines skipped …` in the place of the rest. What was left out is not kept. The program runs the same and does not know about it. This holds until the board is built again.
- **Leave it paused** is the same as **Pause**. The next **Run** measures anew.

The pause does not change what the board does: it goes on from the same moment. A debugger notices nothing until you choose *Leave it paused*.

To make a board less busy, slow the generator down, print only every hundredth value, or print only when something changes. A board that is merely slow (*emulated / real* below 1) is not paused, and neither is one whose window is minimized or in a background tab. With **Ask when the board is too busy** off in the top bar, the board is never paused for this reason.

## When something stops answering {#stuck}

If a window or the emulator does not answer for ten seconds, the application asks. **Wait** asks again after half a minute. The question closes by itself when the part works again.

- **Reload the window** loads the stuck window again. The board stays as it is, with the newest console output. The board editor gets its drawing back, also one that has not been saved, but the steps before cannot be undone any more.
- **Restart the emulator** starts a new emulator with the same board and the same programs. It stands at the time 0. The recording and the breakpoints are lost, and a debugger has to connect again. The same happens without a question when the emulator ends by itself.

On this site the page watches its emulator the same way. A page that is stuck itself can only be closed by the browser.

A long jump back in a recording can also take more than ten seconds; then choose **Wait**.

## Board {#board}

The **Board** panel shows the chips as blocks with their [part and package](/reference/board-json#parts-and-packages): click one to show its panels. The menu next to the name of the chip in its panel changes the part; the board is built again with the same firmware, and **Save board…** in the bar saves it as a `board.json`. Under the blocks are the nets that join pins of different chips and the nets with a component.

Beside them is the **drawing of the board that runs**, the same one as in the [board editor](/guides/draw-a-board). Here you operate the board; you change it in the editor, and the drawing follows after **Apply to emulator**.

| Part | What you see | What you can do |
|---|---|---|
| Chip | the selected one has a frame | a click shows its panels |
| LED | lights as much as it is lit | |
| Button, touch pad | pressed or not | press it as long as you hold the mouse button; **hold** keeps it pressed |
| Analog source | its voltage | a click opens its slider |
| Device with *Values* | the values | a click opens the fields |
| OLED display | a small picture | a click shows it larger |
| I2C or SPI master | the number of transfers and the last answer | |

- **Zoom:** the wheel scrolls the page until you click the drawing; then it zooms, until the pointer leaves the drawing or you press Esc. **+** and **−** always work, **Fit** shows the whole board again. Drag an empty place to move the picture.
- **Height:** drag the lower edge. The height is remembered; a double click gives the automatic one back.
- **Levels:** while the board stands, the wires say their level: *high*, *low*, *floating* (dashed) or a *short circuit* (thick and dashed). A grey wire has no level the window knows: no chip is on it, or it is analog. While the board runs, all wires have one colour, because a signal is often faster than the picture.
- **Keyboard:** Tab goes from part to part, Space or Enter presses or opens.

The badge next to the firmware name says which [timing table](/guides/calibration) the chip counts with: the built-in one, your own, or one that is marked as not valid; its tooltip gives the origin and the fingerprint.

## The panels of a chip {#chip-window}

**Console**, **Source**, **Disassembly**, **Registers**, **Pins**, **Peripherals** and **Memory** belong to the chip selected in the Board panel. On a board of several chips each of them says which one it is (*chip A*). **Board**, **Logic analyzer** and **Warnings** belong to the whole board.

In the application, **detach** opens the panels of the chip in a window of their own, so that you can watch two chips side by side. Close the window to bring them back. What you have folded and chosen in the panels goes with the chip, there and back. The window opens the next time where you left it and as large, separately for every name of a chip. On Linux with Wayland the system chooses the position.

## Console {#console}

What the firmware prints with `printf` through the debug mailbox. The console shows the output of the board time the board stands at: after a step back it hides the output that has not happened yet. The input line sends text to the firmware (it reads it with `handle_debug_input`). Only the last lines are shown while the output is long (*show all* lifts that). `… 950 lines skipped …` stands in the place of output that was too much for the window ([a board that is too busy](#too-busy)).

## Serial monitor {#serial}

There is one for every [serial monitor](/reference/parts#serial-monitor) on the board, under the console of the chip it is wired to. It shows what the program sends with a USART, with `Serial.print` of Arduino for example. The console above is something else: it shows `printf` of ch32fun, which goes through the debug line.

**Add serial monitor** in the console puts one on the board. The board then starts again from the time 0, with the same programs. When a program sends text that nobody reads, the console offers it. If the RX pin of the chip is in use (an LED on PD6), the new monitor only listens.

- **speed** has to be the same as in the program. When the text does not fit it, the panel says so. A single damaged character is shown as `�`.
- The line at the bottom sends text to the program. The box beside it chooses what ends the line. While the board stands, the text waits.
- **time** puts the board time in front of every line.

What you send is part of the recording: after a step back, or in a session file, it comes again at the same time.

## Source {#source}

The source file of the current line, from the DWARF line table of the firmware (build with `-g`). Click in the margin of a line to set a breakpoint on all the instructions of the line; a dot in the margin marks the lines that have code. On a board of several chips one file can be built differently for each chip, and a line that has no code in the chip shown says so.

The lessons and the examples bring their sources and the sources of the ch32fun library, so the panel shows them on any computer. For your own firmware, if a file is not where the build machine had it, map the directory: the panel asks for it (in the application; a web page cannot read the files of your computer). Code of the compiler's own library (for example the division routine) has no source here: the Disassembly panel shows it.

## Disassembly {#disasm}

The instructions around the `pc`, with the symbols of the ELF and the XW instructions of the core. Click the margin to set a breakpoint on one instruction.

## Registers {#registers}

x0–x15 with their ABI names, the `pc` and the main CSRs. The registers are grouped by what the compiler uses them for:

| Group | Registers | Role |
|---|---|---|
| Program flow | `pc`, `ra`, `sp` | the next instruction, where the function returns to, the top of the stack |
| Saved | `s0`, `s1` | keep their value across a call |
| Fixed | `gp`, `tp`, `zero` | the pointer to the global data, not used by ch32fun, always 0 |
| Arguments, results | `a0`–`a5` | the arguments of a call; the result comes back in `a0` (and `a1`) |
| Temporaries | `t0`–`t2` | scratch values, a call may change them |

After a stop the registers that changed since the previous stop are highlighted.

## Pins {#pins}

The pins of the chip shown: the number of the pin on the package (with the other GPIO that share it, or *not brought out*), the mode (input, output, alternate function), the level of the net, which net it is in, and a menu to **force** an input to 0 or 1 (a strong driver on the net, until you set it to `–`). A floating input and a short are marked.

The *force* field of an output is grey, because its level is set by the program: forcing it would only be a short circuit. The mode is that of this moment, so a pin the program has not set up yet is still an input.

## Peripherals {#peripherals}

The registers of a peripheral (EXTI, TIM1, TIM2, DMA, ADC, USART, I2C, SPI, IWDG, WWDG, PWR, FLASH, …) decoded into their fields. The registers are read without side effects; *live* refreshes them while the chip runs.

## Memory {#memory}

A hex dump of flash, RAM or any address; type an address or the name of a symbol.

## Logic analyzer {#analyzer}

The levels of the nets you choose over the board time, **for all the chips**, up to the confirmed time. The *cursor* is at the stop of the board. A decoder can show a UART net as characters.

## Warnings {#warnings}

What the emulator was not sure about: a firmware that does something the manual does not describe, a floating input, a short. The same warning is listed once with a count. Strict mode (the `standalone` profile) turns such situations into exceptions.

What the emulator finds while it loads a firmware (`W-ELF`, for example a build for another core) is listed at once; the other warnings appear as the board runs.

Warnings that start with **ERC** come from the electrical rule check. Their id is underlined: hold the pointer over it to read what the rule checks and where it comes from. They point at mistakes that ideal wires hide but a real board does not:

| Id | What it found |
|---|---|
| `ERC-001` | a GPIO that the package does not bring out is an output or an external interrupt input |
| `ERC-002` | GPIO that share a pin of the package drive different levels |
| `ERC-003` | an output shares its pin with the debug line SWIO |
| `ERC-004` | an I2C line has no pull-up |

Open the example **j4m6-conflict** to see them. They never stop the board; on the command line `--expect noerc` makes them fail a run.

The electrical rule check also looks at voltages and floating inputs: `ERC-005` an input gets more than it takes, `ERC-006` an open-drain output without a pull-up, `ERC-007` an interrupt line or a serial receiver on a net that nothing drives, `ERC-008` a net between chips with different supplies.

`ERC-016` says that RX and TX of a serial monitor are swapped. Three rules look at what you wired: `ERC-009` a voltage divider (it is not computed), `ERC-010` a button, an encoder, an LED, a display or a buzzer that does nothing (an open terminal, an LED the wrong way round), `ERC-011` a supply pin that is not on its supply. They appear as soon as the board is opened. See [supply, resistors, LEDs and buttons](/reference/board-json#supply-resistors-leds-and-buttons).
