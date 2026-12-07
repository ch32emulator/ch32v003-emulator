# Series of runs: `emu run` and `emu sweep`

The emulator is cheap to run and deterministic, so it can run a board **hundreds of times** with different seeds and parameters, in parallel on all cores of your computer, and tell you which runs failed. This is the part that matters most for systems made of many chips: you can check a design before you build it.

`pnpm emu` is the command line of the emulator (no window, no Electron).

## One board, many seeds

Does the firmware of the two-chip example always finish its five rounds, whatever the oscillators and the RAM contents?

```bash
pnpm emu run --board docs/boards/uart-ping.json --seeds 1..100 --until 12ms \
             --expect var:A.g_ok==5 --expect nofault
```

Each seed is one run of the board in the profile `standalone` (see [Profiles and seeds](/concepts/profiles-and-seeds)): the HSI of each chip, the PLL start-up and the RAM pattern come from the seed. The command prints `PASS`, `FAIL` or `ERROR` for every run and returns `0` only when all runs passed.

## A failure you can open

For every failed run the command writes a directory `run<N>-seed<S>/` with

- a `board.json` that has the **seed** and the profile of that run in it,
- a `repeat.md` with the exact command to repeat the run and how to open it in the application and in GDB.

Open the `board.json` with **Open board…**, set a breakpoint, press **Run**: the same failure happens at the same time.

## Exploring combinations: `sweep`

A **generator** (`gen.mjs`) is a small Node module that returns a board for given parameters. `emu sweep` runs it for every combination, with a number of seeds for each:

```bash
pnpm emu sweep --board docs/boards/uart-ring.gen.mjs --param n=2,5,10,20 \
               --profile standalone --seeds 1..5 --until 45ms \
               --expect var:c0.g_done==1 --measure var:c0.g_chips --report out/ring.csv
```

This passes a token around a ring of 2, 5, 10 and 20 chips. `--sample K` runs only *K* combinations chosen by a seed, for a large space.

## What can be expected

| Rule | Passes when |
|---|---|
| `console:<chip>:<text>[@time]` | the text was printed by the chip |
| `uart:<chip>:<pin>:<baud>:<text>[@time]` | the text was sent on the pin (decoded from the net, independently of the emulated USART) |
| `var:<chip>.<symbol><op><number>[@time]` | a 32-bit variable of the firmware compares as stated |
| `net:<net>=<0\|1>@<time>` | the net has the level at the time |
| `edges:<net><op><n>[@time]` | the net had that many edges |
| `nofault`, `nohalt`, `nowatchdogreset`, `noerc`, `nowarning[:id]` | nothing like that happened |

The full list and all options are in the [command-line reference](/reference/cli). The result of a series does not depend on `--jobs` (the number of parallel runs) or on the order they finish in.
