---
pageClass: emu-page
aside: false
---

# Board time and cuts

Every chip counts its own clock cycles, and chips may run at different frequencies. To put them on one board the emulator keeps a **board time** in nanoseconds. Everything that happens on the board has a time on this axis, and the order of things at the same nanosecond is fixed, so a run gives the same result every time (see [Profiles and seeds](/concepts/profiles-and-seeds)).

## Stopping the board: cuts

When a breakpoint hits on one chip, **the time of the whole board stops**, not only that chip. The stop is a **cut** through the board time: every chip has executed everything before the cut and nothing after it. So when you look at any chip after a stop, you see it at the very same instant: its registers, its source line, its pins.

<figure class="emu-fig" aria-label="A cut through the board time: everything left of it has run on every chip, nothing right of it">
<svg viewBox="0 0 760 190" role="img">
  <title>Two chips on one time axis, and the cut where the board stopped</title>
  <text class="label strong" x="20" y="62">chip A</text>
  <text class="label strong" x="20" y="122">chip B</text>
  <g class="done">
    <rect x="90" y="46" width="44" height="24" rx="3" /><rect x="138" y="46" width="44" height="24" rx="3" /><rect x="186" y="46" width="88" height="24" rx="3" />
    <rect x="278" y="46" width="44" height="24" rx="3" /><rect x="326" y="46" width="44" height="24" rx="3" /><rect x="374" y="46" width="44" height="24" rx="3" />
    <rect x="90" y="106" width="62" height="24" rx="3" /><rect x="156" y="106" width="62" height="24" rx="3" /><rect x="222" y="106" width="62" height="24" rx="3" />
    <rect x="288" y="106" width="62" height="24" rx="3" /><rect x="354" y="106" width="62" height="24" rx="3" />
  </g>
  <g class="todo">
    <rect x="422" y="46" width="44" height="24" rx="3" /><rect x="470" y="46" width="88" height="24" rx="3" /><rect x="562" y="46" width="44" height="24" rx="3" /><rect x="610" y="46" width="44" height="24" rx="3" />
    <rect x="420" y="106" width="62" height="24" rx="3" /><rect x="486" y="106" width="62" height="24" rx="3" /><rect x="552" y="106" width="62" height="24" rx="3" /><rect x="618" y="106" width="62" height="24" rx="3" />
  </g>
  <line class="target" x1="419" y1="26" x2="419" y2="146" />
  <text class="label strong accent" x="419" y="18" text-anchor="middle">the cut: B hit a breakpoint here</text>
  <text class="label" x="250" y="168" text-anchor="middle">executed on every chip</text>
  <text class="label" x="560" y="168" text-anchor="middle">not yet, on any chip</text>
  <line class="axis" x1="90" y1="182" x2="720" y2="182" />
  <polygon class="axis-head" points="720,176 732,182 720,188" />
  <text class="label" x="732" y="174" text-anchor="end">board time</text>
</svg>
<figcaption>Each box is one instruction. Chip B runs at a lower clock, so its instructions are longer; the cut still goes through both at one instant.</figcaption>
</figure>

## Try it

The emulator below runs two chips that talk over a UART: chip **A** sends a byte, chip **B** sends it back (an echo). Both firmwares come from one source file, `uart_ping.c`; a part of it is built only for A, another part only for B.

<LiveEmulator lesson="04-two-chips" :nets="['AB', 'BA']" />

1. **Show chip B.** In the **Board** panel click the block **B**. The panels under it now belong to chip B: the bar says **B**, and the **Source** panel says *chip B*.
2. **Set a breakpoint.** In the **Source** panel scroll to line **114**, `uart_send( rx_buf[done & 63] );`, and click the margin left of it: a red dot appears. (If you try it while chip A is shown, the panel tells you that line 114 has no code in chip A: that part of the file is built only for B.)
3. **Run.** Press **Run**. A sends its first byte; when B is about to echo it, the breakpoint hits and the board stops. The status line under the Run button says what the board is waiting for, and the blocks of both chips show the **same board time**.
4. **Look at chip A at that instant.** Click the block **A**. A is *sleeping*: it executed `wfi` and waits for the echo. Its Source panel shows the line where it fell asleep, and the logic analyzer shows the byte A sent on the wire **AB**.
5. **Step only chip A.** Press **Step** in the bar of chip A. A was asleep, so the board time first runs on until something wakes it, and chip B runs along for that short time: the board has one common time, and a chip never stands still while another one steps.
6. **Continue.** Press **Continue**: both chips run again until B is about to echo the next byte.

## Order: the key

Every access to a net and every change of a driver has a key `(time in ns, chip index, order)`. A read at key *k* sees exactly the changes with a key smaller than *k*. A chip that reads a pin at the very nanosecond another chip writes it sees the old value if the writer has the higher chip index: the rule is fixed, never a matter of which chip the emulator happened to run first.

An instruction touches the bus at the time it **starts**. A multi-cycle instruction that writes a register therefore does so at its start, as far as the other chips can tell.

If two chips stop at nearly the same time, the **earliest** stop wins; the others are moved to that cut.

## Schedulers

Two schedulers run the chips, with the same result bit by bit:

- **lockstep** advances the chip that is furthest behind, instruction by instruction. It is simple and slow: the reference.
- **causal** (the default) lets a chip run ahead as long as no other chip can still change what it reads. A chip that sleeps costs almost nothing. It is much faster, and the tests check that it gives the same result as lockstep.

You can switch in the bar at the top (*scheduler*), or in `board.json`.

## Batches

The loop that runs the board works in short *batches* (1 ms of board time by default). A batch boundary is a cut too: inputs from the window (a button press, a slider) take effect at the next boundary, and the **Pause** button stops there. The result of a run does not depend on the length of the batches.
