# Draw your own board

The emulator has an editor for boards, in the application and [on this site](/emulator): put a chip, LEDs, buttons and devices on an area, join their pins with wires, and run your firmware on it. This guide draws a board with an LED and a button. The steps are the same in both. You can also do them as a lesson that watches what you do: **? Lessons → Draw your own board** ([start it here](/emulator?lesson=07-draw-a-board)).

It is an editor of the wiring for the emulator. It does not draw printed circuit boards and computes no currents: see [what the emulator makes of resistors, LEDs and buttons](/reference/board-json#supply-resistors-leds-and-buttons).

## 1. Open the editor

On this site open the page [Emulator](/emulator) first.

- **New board** in the top bar opens it with one chip and nothing else.
- **Edit board…** opens the board that is in the emulator now, also one you have opened from a file or from the examples. A board without a drawing gets one.

![The editor with a new board: the list of parts on the left, the chip in the middle, the properties on the right](/images/editor/new-board.png)

The chip is drawn as its package, with the numbers of the pins. Click it to see its properties on the right: there you choose the **package**, and the program with **Open ELF…**.

## 2. Put parts on the board

Drag a **Resistor**, an **LED** and a **Ground** from the list onto the board. A click on a part in the list puts it into the middle. The field *Search* finds a part by its name. **How to use it** in the properties of a part opens its section of [Parts of a board](/reference/parts), with an example you can run.

Click the resistor and type its value into the field *Resistance*: `330`, or `4.7k`.

## 3. Join the pins

Click pin **PC1** of the chip, then the left end of the resistor. While you draw, every pin the wire can go to is ringed in blue. A click on an empty place bends the wire, **Esc** gives it up.

![A wire on its way from PC1 to the resistor](/images/editor/wire.png)

Then join the other end of the resistor with the left end of the LED (the anode), and the right end of the LED with the ground.

A wire may also end on another wire: click the wire, and a dot marks the joint. Two wires that only cross are not joined.

## 4. Look at the problems

The list under the drawing says what would not work, and the triangles show where. Click a line to see the place. Here the LED goes straight to the pin, without its resistor:

![The list of problems with an LED that has no resistor](/images/editor/problem.png)

Problems never keep you from saving. The board also runs with them, except when the wiring would damage something, such as a short circuit of the supply. Point at the code of a rule, `ERC-014` for example, to read what the rule is based on. While the board runs, the list also shows what the emulator has noticed in the program, such as an I2C line without a pull-up.

## 5. Add a button and run

Add a **Button**, another **Ground** and a **Pull-up resistor**. Join PD3 with the button, the button with the ground, and the pull-up with the wire between them.

![The finished board: a button with a pull-up on PD3, an LED with a resistor on PC1](/images/editor/finished.png)

**Apply to emulator** builds the board in the emulator. It starts from the time 0 and the programs stay in the chips. Press **Run** in the main window, and press the button in the drawing in the *Board* panel. On the site the emulator takes the place of the editor; **Edit board…** brings you back to your drawing, and **‹ Emulator** leaves it without applying.

Your firmware has to use these pins, of course: here an output on PC1, and an input on PD3.

## 6. Save it

In the application **Save** writes a [`board.json`](/reference/board-json) with the drawing, and beside it the program of a chip that has no file of its own. **Open board…** in the main window, the [command line](/reference/cli) and the projects for [VS Code](/guides/vscode) read the same file. To give a board to somebody, send them the file with the folder beside it.

On this site **Save** downloads a ZIP with the same files: `board.json` and the folder `board.firmware`. **Open board…** opens it here again, also when you drop it on the page. For the application or the command line unpack it and open `board.json`. The other way round works, too: pack a board of the application into a ZIP, or choose its `board.json` together with the ELF files.

*Apply to emulator* does not save: the editor says *not saved* until you do. The application asks when you close it. On this site the browser asks before the page closes. If you leave anyway, the drawing with its programs stays in your browser, and the next time the page offers **Continue drawing**. It is only in that one browser, so save what you want to keep.

::: warning Older versions
The editor saves boards in the format version 3. The version 1.1.0 of the application and older ones do not read it.
:::

## Useful to know

| To | Do |
|---|---|
| select several parts | drag from an empty place around them, or Shift + click |
| copy | Ctrl+C and Ctrl+V, also into another board; Ctrl+D makes a copy beside the original. The wires between the parts are copied too |
| take a step back | Ctrl+Z; Ctrl+Y goes forth again |
| turn a part | R |
| move the view | the middle button, or Space and drag; the wheel zooms, *Fit* shows everything |
| name a net | click its wire and change *Net*; the logic analyzer shows the net under that name |
| change the package | click the chip, *Package*. The wires stay at the same pins; the editor asks first when the new package does not have one of them |

**?** in the editor lists all keys.
