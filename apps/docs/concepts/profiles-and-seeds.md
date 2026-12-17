# Profiles and seeds

A real chip is not the same every time you power it up: the RAM holds random bits, the internal oscillator is a little fast or slow, a PLL takes a different time to lock. Firmware that works by luck on one board fails on another. The emulator can reproduce this on purpose, **reproducibly**.

## Profiles

| Profile | For | What it does |
|---|---|---|
| `dev` (default) | developing | a debugger is attached (so `printf` works), unknown registers and unmapped addresses only produce a warning, the RAM starts with the same pattern every time, clocks and latencies are nominal |
| `standalone` | testing "as without a programmer" | no debugger is attached, strict mode (an unknown register or unmapped address is an exception), the RAM starts with a pattern drawn from the board seed, and the oscillator, PLL start-up and interrupt latencies vary within the data-sheet range |

The title bar shows the profile and the **seed** of the board. In `standalone` a `printf` that depends on the debug host has nobody to talk to. As on the chip, the debug registers then hold a random word that the firmware cannot change, so the seed decides whether a `printf` waits for its timeout or returns at once. A firmware that relies on the host is exactly what this profile is meant to find.

## Seeds

Everything random in a run is drawn from the seed of the board, with a pure function of (seed, source, purpose): the same seed always gives the same run, bit by bit, whatever the scheduler or the batch length. A different seed gives a different board: other RAM contents, other HSI frequency, other latencies.

So a bug that appears with 1 in 4 seeds is not a ghost: the failing seed is printed, and running the board with that seed reproduces it every time. The command line (`emu run`) goes through hundreds of seeds and writes a `board.json` with the seed of every failure; see [Series of runs](/guides/emu-run-and-sweep). Open that file in the application, set a breakpoint, and the failing run is under your debugger.

## Variations

In `standalone` the following are drawn: the HSI frequency of every chip (within the range of the data sheet: −1.2…+1.6 % at 0…70 °C, ±2.2 % over the full range), the frequency of the LSI that the independent watchdog counts (100…150 kHz), the PLL and oscillator start-up times, the times the CH32V003 needs to erase and program its flash (2.4…3.13 ms), the latency of interrupts and of input synchronisation, the delay of the debug host, and the RAM pattern. You can switch single items off in `board.json` (`variations`); the application lists what was drawn under the title bar.
