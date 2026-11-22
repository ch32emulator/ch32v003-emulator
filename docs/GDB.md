# Ladění přes GDB (VS Code, PlatformIO)

Emulátor poskytuje **GDB Remote Serial Protocol** (ZADANI.md §10.3): jeden TCP server na čip v utility procesu, naslouchá jen na `127.0.0.1`, výchozí port 3333 + index čipu (`board.json`: `chips[].gdbPort`). Obsazený port se ohlásí v UI (`GDB port 3333 of chip chip0 is already in use…`) a deska běží dál bez GDB. Port a stav relace ukazuje hlavička panelu čipu (`GDB 127.0.0.1:3333`, „held by GDB session“).

## Co stub umí

`qSupported` (`PacketSize=1000`, `QStartNoAckMode+`, `qXfer:features:read+`, `swbreak+`, `hwbreak+`), `?`, `g`/`G`, `p`/`P`, `m`/`M`/`X`, `c`/`s`, `vCont;c|s|t`, `Z0`/`z0` a `Z1`/`z1` (programové i „hardwarové“ breakpointy jsou stejný příznak v cache dekódovaných instrukcí), `k`, `D`, `!` (extended-remote), `R`, `vKill`, `qAttached`, `qC`, `qfThreadInfo`/`qsThreadInfo`, `qXfer:features:read` (target description), `qRcmd` (`monitor`), Ctrl-C (0x03), kontrolní součty, `+`/`-` a `QStartNoAckMode`. Neznámé pakety dostanou prázdnou odpověď. Watchpointy (`Z2`–`Z4`) zatím ne.

**Příkazy `monitor`:** `reset halt` (alias `reset init`: reset čipu jako SYSRESET, SRAM přežije, čip stojí před první instrukcí), `reset` / `reset run`, `halt`, `resume`, `help`. Neznámý příkaz vypíše vysvětlení a vrátí chybu.

**`load`:** GDB zapisuje do flash paketem `X`/`M` (bez `qXfer:memory-map`, takže ji bere jako RAM). Zápis do flash z debuggeru je povolený jen za zastavení, zapíše přímo do pole flash jako programátor, zneplatní cache dekódovaných instrukcí, zvýší generaci flash a jde do deníku vstupů (A-025). Po `load` UI ukáže „flash differs from ELF“ (symboly a řádky mohou nesouhlasit s kódem).

**Držení (hold) a stavy** (ZADANI.md §10.2, §10.4): připojení klienta čip zastaví a drží (`hold` relace GDB); stav „zastaveno“ drží čip, deska běží, jen když ho nedrží nikdo. `continue` držení uvolní. Zastavení z GDB (breakpoint, krok) se projeví v UI a **Pause v UI se projeví v GDB** (stop reply `SIGINT`). Run v UI nevezme čip relaci GDB (UI ukáže „čeká na relaci GDB“). Odpojení (`D`, `k` v běžném režimu, pád spojení) držení uvolní a čip běží dál. `k` v `extended-remote` režimu spojení nezavře.

**Target description** (A-009): `riscv:rv32e`, feature `org.gnu.gdb.riscv.cpu`, registry x0–x15 + `pc` (32 bit, pořadí paketu `g`). Ověřeno s `gdb-multiarch` 17.1 (Ubuntu): přijme 16 registrů, varianta s 32 registry není potřeba. S `riscv-none-elf-gdb` (xPack) a s GDB od WCH zatím neověřeno (Q-007).

## Příkazový řádek

```bash
EMU_ELF=firmware/prebuilt/debug_target.elf pnpm dev      # aplikace + stub na 127.0.0.1:3333
```

```bash
gdb-multiarch -q firmware/prebuilt/debug_target.elf \
  -ex 'target extended-remote 127.0.0.1:3333' -ex 'monitor reset halt' -ex 'load' -ex 'monitor reset halt' \
  -ex 'break outer' -ex 'continue'
```

Automatický test téhož (`packages/gdb/test/gdb-batch.test.ts`, jen Linux): `monitor reset halt`, `load`, breakpoint na řádek C, `step`/`next`/`finish`, globální a lokální proměnná a struktura, `continue` a Ctrl-C proti `firmware/debug_target` (přeložený s `-Og -g` bez LTO) a krokování `examples/blink` po řádcích.

## VS Code + Cortex-Debug (`servertype: external`)

Rozšíření *Cortex-Debug* (marus25). Emulátor se spouští zvlášť (`pnpm dev`); Cortex-Debug se jen připojí na stub. `.vscode/launch.json`:

```jsonc
{
  "version": "0.2.0",
  "configurations": [
    {
      "name": "CH32V003 emulator (Cortex-Debug)",
      "type": "cortex-debug",
      "request": "launch",
      "servertype": "external",
      "gdbTarget": "localhost:3333",
      "gdbPath": "gdb-multiarch",
      "executable": "${workspaceFolder}/firmware/prebuilt/debug_target.elf",
      "cwd": "${workspaceFolder}",
      "runToEntryPoint": "main",
      // výchozí příkazy Cortex-Debug (`load`, `monitor reset halt`) fungují také; takhle je to explicitní a bez ARM-specifik:
      "overrideLaunchCommands": [
        "set mem inaccessible-by-default off",
        "set arch riscv:rv32",
        "monitor reset halt",
        "load",
        "monitor reset halt"
      ],
      "overrideRestartCommands": ["monitor reset halt"]
    }
  ]
}
```

*Native Debug* (webfreak.debug) místo toho:

```jsonc
{
  "name": "CH32V003 emulator (Native Debug)",
  "type": "gdb",
  "request": "attach",
  "executable": "${workspaceFolder}/firmware/prebuilt/debug_target.elf",
  "target": "localhost:3333",
  "remote": true,
  "gdbpath": "gdb-multiarch",
  "cwd": "${workspaceFolder}",
  "autorun": ["set arch riscv:rv32", "monitor reset halt", "load", "monitor reset halt", "tbreak main", "continue"]
}
```

Poznámky: Cortex-Debug ukazuje v panelu registrů věci specifické pro ARM (xPSR); breakpointy, krokování a proměnné fungují stejně jako u RISC-V s OpenOCD. Zdrojové soubory GDB hledá podle `DW_AT_comp_dir` (ch32fun překládá s `-flto`, u příkladů ch32fun mohou být cesty relativní k `.deps/ch32fun`): `debug_target` je bez LTO a s absolutními cestami.

## PlatformIO (`debug_tool = custom`)

Projekt `firmware/pio_blink/` má `platformio.ini`. Emulátor je „vlastní GDB server“: PlatformIO ho nespouští (`debug_server` se neuvádí), jen se připojí na `localhost:3333`:

```ini
[env:emulator]
extends = env:ch32v003f4p6
build_type = debug
debug_tool = custom
debug_port = localhost:3333
debug_init_cmds =
  set mem inaccessible-by-default off
  set arch riscv:rv32
  set remotetimeout unlimited
  set breakpoint always-inserted on
  target extended-remote $DEBUG_PORT
  monitor reset halt
  $LOAD_CMDS
  monitor reset halt
  $INIT_BREAK
debug_load_cmds = load
debug_init_break = tbreak main
```

Je to výchozí `init_cmds` platformy `platform-ch32v` (`platform.py`, commit `f26b06a`, nástroj `wch-link`) **bez** `set disassembler-options xw`, které zná jen GDB od WCH. Firmware z PlatformIO (`-march=rv32ecxw`, překladač WCH) obsahuje instrukce XW; emulátor je spouští a krokuje (ZADANI.md §5.6). **Disassembly XW v upstream GDB (`gdb-multiarch`) může být nečitelná** (`.short 0x2114` místo `c.lbu`); UI emulátoru je zobrazuje správně (`c.lbu a3, 0(a0)`). Přesné klíče `debug_*` jsou z dokumentace PlatformIO (`projectconf/sections/env/options/debug`).

**`firmware/prebuilt/pio_blink.elf`:** v tomto repozitáři je **náhradní** ELF: stejný zdroj `src/main.c` přeložený GCC, kde XW instrukce v `xw_sum` je zapsaná jako surový půlslovo `0x2114` (`c.lbu a3, 0(a0)`, kódování z `llvm-mc` 21: `qk.c.lbu`; `firmware/pio_blink/substitute/xw_sum.S`). Skutečný ELF z PlatformIO a překladače WCH v tomto prostředí nevznikl (bez MounRiver toolchainu). Postup, jak ho vyrobit a podstrčit:

```bash
cd firmware/pio_blink
pio run -e ch32v003f4p6
cp .pio/build/ch32v003f4p6/firmware.elf ../prebuilt/pio_blink.elf
```

Testy (`packages/gdb/test/pio-blink.test.ts`) fungují s oběma (čtou symboly `xw_sum`, `xw_result`).

## Ruční ověření zadavatelem (Q-007, blokuje tag `m5`)

Postup pro `firmware/debug_target` (symboly `main`, `outer`, `compute`, `g_counter`, `g_point`):

1. `EMU_ELF=firmware/prebuilt/debug_target.elf pnpm dev` (pod Linuxem s AppArmor `EMU_NO_SANDBOX=1`); hlavička panelu čipu ukazuje `GDB 127.0.0.1:3333`.
2. **VS Code + Cortex-Debug:** `launch.json` výše, F5. Ověřit: zastaví na `main`; breakpoint na řádku `int r = compute( v );` (`debug_target.c:36`) se zasáhne; **Step Over / Step Into / Step Out** jdou po řádcích; ve *Variables* / *Watch* jsou `g_counter`, `g_point` (struktura s polem `flags`), v `outer` parametr `v`, v `compute` lokální `acc` a `i`; **Pause** zastaví běžící program; **Continue** pokračuje; v UI emulátoru se stav čipu mění zároveň (zastavení z VS Code vidí UI, Pause v UI vidí VS Code).
3. **Native Debug:** totéž s druhou konfigurací.
4. **PlatformIO** (`pio debug -e emulator` nebo F5 v rozšíření PlatformIO IDE) nad `firmware/pio_blink` (nejdřív skutečný ELF podle postupu výše): breakpoint na `xw_sum`, krokování po řádcích, čtení `xw_result` (po prvním průchodu 136).
5. Zapsat výsledek do `docs/QUESTIONS.md` (Q-007) a potvrdit.
