# GDB and monitor commands

Each chip has a GDB server on `127.0.0.1` (port 3333 + the index of the chip, or `gdbPort`). It speaks the GDB remote serial protocol.

## Supported

`qSupported`, `?`, registers `g` `G` `p` `P`, memory `m` `M` `X`, `c`, `s`, `vCont`, breakpoints `Z0` `Z1` / `z0` `z1` (software and "hardware" breakpoints are the same), `k`, `D`, `!` (extended-remote), `R`, `vKill`, `qAttached`, `qC`, thread info, the target description (`qXfer:features:read`: `riscv:rv32e`, registers x0–x15 and `pc`), `qRcmd` (`monitor`), Ctrl-C, checksums and no-ack mode. Watchpoints are not supported yet.

When the board records, the server also announces `ReverseStep+;ReverseContinue+`: `bs` = `reverse-stepi`, `bc` = `reverse-continue`. At the start of the recording GDB prints "Reached end of recorded history; stopping.".

## `monitor` commands

| Command | Does |
|---|---|
| `monitor reset halt` (`reset init`) | resets the chip like SYSRESET (the RAM survives); the chip stands before its first instruction |
| `monitor reset` (`reset run`) | resets the chip and lets it run |
| `monitor halt` | stops the chip |
| `monitor resume` | lets the chip run |
| `monitor recording` | the range of the recording, where the board stands, the number of checkpoints and the memory they use |
| `monitor elf <absolute path>` | loads an ELF (`.hex` / `.bin` by extension) the way **Open ELF…** does: flash, symbols and source lines for the window, a cold start, left halted before the first instruction and held by the session |
| `monitor help` | lists the commands |

`monitor elf` needs an absolute path (the emulator does not know the working directory of GDB); it may contain spaces and be in quotes. After it `load` is not needed. `load` writes the flash through the GDB packets, only while the chip is stopped; the window then shows **flash differs from ELF**.

## Holding a chip

Connecting stops the chip and holds it for the session. `continue` releases it. A stop caused in GDB (breakpoint, step) shows in the window, and **Pause** in the window shows in GDB as `SIGINT`. **Run** in the window does not take a chip away from a GDB session: the window says it waits for it. Disconnecting (`D`, a lost connection) releases the hold.

## Several chips

A stop of one chip stops the board time (a cut). The session that caused it gets the stop reply; the others stay "running" in GDB, and **Pause** there gives their state at the cut. With *stop all GDB sessions* every waiting session gets a stop with `SIGINT`. See [Board time and cuts](/concepts/board-time-and-cuts).
