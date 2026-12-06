# Board time and cuts

Every chip counts its own clock cycles, and chips may run at different frequencies. To put them on one board the emulator keeps a **board time** in nanoseconds. Everything that happens on the board has a time on this axis, and the order of things at the same nanosecond is fixed, so a run gives the same result every time (see [Profiles and seeds](/concepts/profiles-and-seeds)).

## Order: the key

Every access to a net and every change of a driver has a key `(time in ns, chip index, order)`. A read at key *k* sees exactly the changes with a key smaller than *k*. A chip that reads a pin at the very nanosecond another chip writes it sees the old value if the writer has the higher chip index: the rule is fixed, never a matter of which chip the emulator happened to run first.

An instruction touches the bus at the time it **starts**. A multi-cycle instruction that writes a register therefore does so at its start, as far as the other chips can tell.

## Schedulers

Two schedulers run the chips, with the same result bit by bit:

- **lockstep** advances the chip that is furthest behind, instruction by instruction. It is simple and slow: the reference.
- **causal** (the default) lets a chip run ahead as long as no other chip can still change what it reads. A chip that sleeps costs almost nothing. It is much faster, and the tests check that it gives the same result as lockstep.

You can switch in the title bar (*scheduler*), or in `board.json`.

## Stopping the board: cuts

When you set a breakpoint on one chip and it hits, **the time of the whole board stops**. A stop is a **cut** through the board time: every chip has executed everything before the cut and nothing after it. In the window you then see the registers, the source line and the pins of *every* chip in the same instant, and a chip that was asleep shows where it went to sleep.

<LiveEmulator lesson="04-two-chips" />

Set a breakpoint on line 114 of `uart_ping.c` for chip B (select chip B, click the margin of the source), then press **Run**. The board stops when B is about to echo a byte; select chip A to see what A was doing at that very moment.

If two chips stop at nearly the same time, the **earliest** stop wins; the others are moved to that cut. Step on one chip while the others wait: the board runs only as far as the next instruction of that chip.

## Batches

The loop that runs the board works in short *batches* (1 ms of board time by default). A batch boundary is a cut too: inputs from the window (a button press, a slider) take effect at the next boundary, and the **Pause** button stops there. The result of a run does not depend on the length of the batches.
