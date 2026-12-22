# Command line: `emu`

`pnpm emu <command> [options]` runs boards without a window. See [Series of runs](/guides/emu-run-and-sweep) for a tour.

```bash
pnpm emu run   --board docs/boards/uart-ping.json --seeds 1..100 --until 12ms --expect var:A.g_ok==5 --expect nofault
pnpm emu sweep --board docs/boards/uart-ring.gen.mjs --param n=2,5,10,20 --profile standalone --seeds 1..5 --until 45ms \
               --expect var:c0.g_done==1 --measure var:c0.g_chips --report out/ring.csv
```

## Options

| Option | Meaning |
|---|---|
| `--board <file>` | a `board.json`, or a **generator** (`gen.mjs`) |
| `--param n=2,5,10` | a parameter of the generator. `run`: one value; `sweep`: a list, the result is the Cartesian product of all `--param` |
| `--sample K` `--sample-seed S` | `sweep`: only *K* combinations, chosen deterministically by the seed |
| `--profile dev\|standalone` | overrides the profile of the board |
| `--seeds 1..100` | seeds of the board (`5`, `1,4,9`, `1..100`); every seed is one run per combination |
| `--until 50ms` | board time of one run (`ns`, `us`, `ms`, `s`; a number without a unit is ms) |
| `--expect <rule>` | a rule for success, repeatable |
| `--measure <metric>` | a metric for the report, repeatable |
| `--jobs N` | parallel runs (default: the number of cores); `1` = no threads |
| `--report f.csv\|f.json` | one row (object) per run: the parameters, the seed, the profile, the result, the metrics, `emu_ns`, `real_ms` |
| `--fail-dir <dir>` | where the artifacts of failures go |
| `--scheduler causal\|lockstep` | the scheduler of the board |
| `--stop-when-met` | a run ends as soon as every rule that can be watched is met |
| `--timing-table [chip=]<file\|id>` | a [timing table](/guides/calibration) for every chip of the same core, or for one chip; repeatable |

## Rules (`--expect`)

| Rule | Met when |
|---|---|
| `console:<chip>:<text>[@time]` | the text appeared in the console (debug printf) of the chip, at the latest at `time` |
| `uart:<chip>:<pin>:<baud>:<text>[@time]` | the text was sent on the pin, decoded from the net history (8N1) |
| `var:<chip>.<symbol><op><number>[@time]` | a 32-bit variable of the firmware satisfies the condition at the time (default: at the end); `op` is `== != < <= > >=` |
| `net:<net>=<0\|1>@<time>` | the level of the net at the time |
| `edges:<net><op><n>[@time]` | the number of level changes of the net up to the time |
| `nofault` | no chip took a synchronous exception or stopped on an error in strict mode |
| `nohalt` | the board never stopped (breakpoint, `ebreak`, error) |
| `nowatchdogreset` | no chip was reset by a watchdog |
| `noerc` | no finding of the [electrical rule check](/reference/panels#warnings) (`ERC-…`) |
| `nowarning[:<id>]` | no warning (or none with the id) |

`@time` is a **deadline**: the run stops there, on a batch boundary, and the values are judged there. An error in a rule (an unknown chip or symbol) is an error of the run, never a silent pass.

## Metrics (`--measure`)

`var:<chip>.<symbol>` the value at the end · `edges:<net>` number of edges · `first:<rule>` time the rule was first met · `console-time:<chip>:<text>` the exact time the text was completed. The report always has `emu_ns` (emulated time) and `real_ms`.

## Generators

A generator is a Node ES module whose default export is `(params) => board`; it returns an object in the [`board.json`](/reference/board-json) format (paths to firmware relative to the generator). Example: `docs/boards/uart-ring.gen.mjs` (a ring of `n` chips).

## Exit code

`0` all runs passed · `1` at least one failed · `2` an error in the command line, the rules or the board. A board with a chip that has not been measured on a real chip ([Experimental: other chips](/concepts/experimental-chips)) gives one warning on the error output and changes neither the exit code nor the output. For every failure there is a directory `run<N>-seed<S>/` with a `board.json` and a `repeat.md`.

## `emu calibrate`

`pnpm emu calibrate --part <part>` measures the timing table of a real chip with a WCH-LinkE and `minichlink`; `--merge <log…>` combines the logs of several chips. All its options and the procedure are in [Calibrating the timing with your own chip](/guides/calibration).
