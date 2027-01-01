# Ladění přes GDB (VS Code, PlatformIO)

Emulátor poskytuje **GDB Remote Serial Protocol** (ZADANI.md §10.3): jeden TCP server na čip v utility procesu, naslouchá jen na `127.0.0.1`, výchozí port 3333 + index čipu (`board.json`: `chips[].gdbPort`). Obsazený port se ohlásí v UI (`GDB port 3333 of chip chip0 is already in use…`) a deska běží dál bez GDB. Port a stav relace ukazuje hlavička panelu čipu (`GDB 127.0.0.1:3333`, „held by GDB session“).

## Co stub umí

`qSupported` (`PacketSize=1000`, `QStartNoAckMode+`, `qXfer:features:read+`, `swbreak+`, `hwbreak+`), `?`, `g`/`G`, `p`/`P`, `m`/`M`/`X`, `c`/`s`, `vCont;c|s|t`, `Z0`/`z0` a `Z1`/`z1` (programové i „hardwarové“ breakpointy jsou stejný příznak v cache dekódovaných instrukcí), `k`, `D`, `!` (extended-remote), `R`, `vKill`, `qAttached`, `qC`, `qfThreadInfo`/`qsThreadInfo`, `qXfer:features:read` (target description), `qRcmd` (`monitor`), Ctrl-C (0x03), kontrolní součty, `+`/`-` a `QStartNoAckMode`. Neznámé pakety dostanou prázdnou odpověď. Watchpointy (`Z2`–`Z4`) zatím ne.

**Příkazy `monitor`:** `reset halt` (alias `reset init`: reset čipu jako SYSRESET, SRAM přežije, čip stojí před první instrukcí), `reset` / `reset run`, `halt`, `resume`, `recording` (M15), **`elf <absolutní cesta>`** (viz níže), `help`. Neznámý příkaz vypíše vysvětlení a vrátí chybu.

**`monitor elf <absolutní cesta>`:** emulátor načte soubor (ELF; `.hex`/`.bin` podle přípony) **stejně jako Open ELF… v aplikaci**: flash, symboly a zdrojové řádky pro UI, studený start čipu (vzor RAM podle profilu), záznam do deníku vstupů. Čip pak zůstane zastavený před první instrukcí a držený relací (jako po `monitor reset halt`). Cesta musí být absolutní (emulátor nezná pracovní adresář GDB), smí obsahovat mezery a diakritiku (GDB posílá UTF-8) a smí být v uvozovkách. GDB `load` pak není potřeba (neškodí: zapíše tytéž bajty, odznak „flash differs from ELF“ se neukáže). Implementace: `GdbSession.monitorElf`, `BoardTarget.loadFile`, v aplikaci `BoardController.runControl.loadFirmware` (= `loadElf`, okna dostanou `chipInfo`).

**`load`:** GDB zapisuje do flash paketem `X`/`M` (bez `qXfer:memory-map`, takže ji bere jako RAM). Zápis do flash z debuggeru je povolený jen za zastavení, zapíše přímo do pole flash jako programátor, zneplatní cache dekódovaných instrukcí, zvýší generaci flash a jde do deníku vstupů (A-058). Po `load` UI ukáže „flash differs from ELF“ (symboly a řádky mohou nesouhlasit s kódem).

**Držení (hold) a stavy** (ZADANI.md §10.2, §10.4): připojení klienta čip zastaví a drží (`hold` relace GDB); stav „zastaveno“ drží čip, deska běží, jen když ho nedrží nikdo. `continue` držení uvolní. Zastavení z GDB (breakpoint, krok) se projeví v UI a **Pause v UI se projeví v GDB** (stop reply `SIGINT`). Run v UI nevezme čip relaci GDB (UI ukáže „čeká na relaci GDB“). Odpojení (`D`, `k` v běžném režimu, pád spojení) držení uvolní a čip běží dál. `k` v `extended-remote` režimu spojení nezavře.

**Target description** (A-009): `riscv:rv32e`, feature `org.gnu.gdb.riscv.cpu`, registry x0–x15 + `pc` (32 bit, pořadí paketu `g`). Ověřeno s `gdb-multiarch` 17.1 (Ubuntu): přijme 16 registrů, varianta s 32 registry není potřeba. S `riscv-none-elf-gdb` (xPack) a s GDB od WCH zatím neověřeno (nebylo součástí Q-007).

## Příkazový řádek

```bash
EMU_ELF=$PWD/firmware/prebuilt/debug_target.elf pnpm dev      # aplikace + stub na 127.0.0.1:3333
```

`EMU_ELF` **musí být absolutní cesta**: `pnpm dev` běží v `apps/desktop` a utility proces by relativní cestu hledal tam, neotevřel by ELF a skončil dřív, než spustí GDB server (port 3333 pak nenaslouchá a klient hlásí `Connection timed out`). Na Ubuntu s `apparmor_restrict_unprivileged_userns=1` Electron v obyčejném terminálu skončí na `The SUID sandbox helper binary was found, but is not configured correctly`; pomůže `NO_SANDBOX=1` (předá Electronu `--no-sandbox` už při startu; `EMU_NO_SANDBOX=1` na to nestačí, čte ho až kód aplikace). Terminál uvnitř aplikace Claude Desktop má AppArmor profil s `userns`, tam to funguje i bez něj.

```bash
NO_SANDBOX=1 EMU_ELF=$PWD/firmware/prebuilt/debug_target.elf pnpm dev
```

```bash
gdb-multiarch -q firmware/prebuilt/debug_target.elf \
  -ex 'target extended-remote 127.0.0.1:3333' -ex 'monitor reset halt' -ex 'load' -ex 'monitor reset halt' \
  -ex 'break outer' -ex 'continue'
```

Automatický test téhož (`packages/gdb/test/gdb-batch.test.ts`, jen Linux): `monitor reset halt`, `load`, breakpoint na řádek C, `step`/`next`/`finish`, globální a lokální proměnná a struktura, `continue` a Ctrl-C proti `firmware/debug_target` (přeložený s `-Og -g` bez LTO) a krokování `examples/blink` po řádcích.

## Hotové projekty (`examples/vscode`)

Ladění přímo z Arduino IDE (M44): [PREDANI.md](PREDANI.md) a `examples/arduino-ide`.

Pro nové uživatele jsou v [`examples/vscode`](../examples/vscode/README.md) celé projekty s adresářem `.vscode`: `develop` (typický vývojový projekt), `blink`, `two-chips`, `platformio` a `arduino` (skica přeložená Arduino CLI; GDB dostává kopii programu bez sekce `.init`, proč viz [PREDANI.md](PREDANI.md), M43). V jednom `launch.json` je na výběr Cortex-Debug, Native Debug, C/C++ (cppdbg) a připojení k běžícímu programu; u `blink` a `develop` je navíc úloha „GDB in a terminal“.

- Každý projekt má anglický `README.md` s postupem po krocích; společné věci (instalace, sandbox, kopie projektu) jsou v `examples/vscode/README.md`.
- **F5** spustí úlohu *build and start the emulator*: `make build` a pak `scripts/emulator.mjs --board board.json`. Neběží-li emulátor (port prvního čipu je volný), skript spustí aplikaci s deskou projektu jako samostatný proces a počká na port. Běží-li, nahraje do čipů nové sestavení příkazem `monitor elf` (posílá ho přímo skript, ne GDB). Běží-li emulátor spuštěný tímto skriptem s jinou deskou, skončí chybou.
- **Proč ne `monitor elf ${workspaceFolder}/…` v `launch.json`:** Cortex-Debug 1.12.1 vkládá příkaz do `interpreter-exec console "…"` a ošetří jen uvozovky, ne `\`. Cesta z Windows by se tak poškodila (zjištěno čtením kódu rozšíření, na Windows nevyzkoušeno).
- **Native Debug a cppdbg:** `stopAtConnect` (u cppdbg `stopAtEntry`) je `false` a po `monitor reset halt` následuje `maintenance flush register-cache` a `tbreak main`. Jinak rozšíření po připojení ukazovala místo, kde program běžel před resetem.
- **Výchozí volba F5:** VS Code v novém projektu vybere první nabízenou konfiguraci a řadí jednotlivé před `compounds`. Členové `compounds` v `two-chips` proto mají `presentation.hidden` (emulátor nespouštějí) a `compounds` první skupinu; hlídá to test.
- **Objdump:** `riscv64-unknown-elf-objdump` z překladače stačí i na sekci *Global* v Cortex-Debug, `binutils-multiarch` pak není potřeba.
- **Node.js:** úloha *emulator* spouští `${config:emulator.node}` (výchozí `node`) a skript nejdřív porovná verzi s `engines` v `package.json`; starší odmítne s návodem (na Windows měl zadavatel ve VS Code přes nvm verzi 18.17.1).
- **IntelliSense:** `c_cpp_properties.json` má konfigurace `Linux` a `Win32`; rozšíření C/C++ si vybere podle systému.
- **Sandbox Electronu na Ubuntu:** nastavení `emulator.noSandbox` projektu (výchozí `false`) spustí emulátor s `NO_SANDBOX=1`; bez něj skript vypíše, co nastavit.
- ch32fun je v `examples/vscode/ch32fun` jako kopie potřebných souborů ze stejného commitu (hlídá test `apps/desktop/test/vscode-examples.test.ts`).

Ověřeno 2026-12-22 skutečným VS Code 1.151 řízeným testem (Cortex-Debug 1.12.1, Native Debug 0.27.0, C/C++ 1.35.6): zastavení na `main`, breakpoint, krok, místní a globální proměnné, dva čipy, chyba překladu, zkopírovaný projekt v cestě s mezerou. Ruční ověření: Q-041 (potvrzené zadavatelem, včetně F5 v PlatformIO IDE).

## F5 ve VS Code: přeložit a ladit v emulátoru jedním stiskem

Postup pro vlastní projekt (ch32fun nebo PlatformIO):

1. **Emulátor nechat běžet** (aplikace, nebo `pnpm dev`). Na začátku nemusí mít načtený váš program.
2. **F5:** VS Code přeloží projekt (`preLaunchTask`, u PlatformIO samo), GDB se připojí na `localhost:3333` a **`monitor elf <cesta k sestavenému ELF>`** ho nahraje do emulátoru včetně symbolů a zdrojových řádků pro UI emulátoru. Ladí se pak ve VS Code i v emulátoru zároveň.
3. Po úpravě kódu stačí F5 (nebo Restart) znovu.

V ch32fun znamená samotné `make` **nahrání do čipu** přes minichlink (`all : flash`); pro emulátor je cíl **`make build`**. `.vscode/tasks.json`:

```jsonc
{
  "version": "2.0.0",
  "tasks": [
    { "label": "build", "type": "shell", "command": "make build", "problemMatcher": ["$gcc"], "group": "build" }
  ]
}
```

ch32fun překládá s `-Os -flto`, takže proměnné bývají „optimized out“. Pro ladění lze v Makefile projektu **před** `include …/ch32fun.mk` nastavit `CFLAGS:=-g -Og -ffunction-sections -fdata-sections -fmessage-length=0 -msmall-data-limit=8` (výchozí `CFLAGS?=` v `ch32fun.mk:60` bez `-Os -flto`).

## VS Code + Cortex-Debug (`servertype: external`)

Rozšíření *Cortex-Debug* (marus25). Emulátor se spouští zvlášť (`pnpm dev`); Cortex-Debug se jen připojí na stub. `.vscode/launch.json` (pro F5 s překladem nahraďte `executable` svým ELF, přidejte `"preLaunchTask": "build"` a v `overrideLaunchCommands` místo `monitor reset halt` / `load` / `monitor reset halt` jen `"monitor elf ${workspaceFolder}/blink.elf"`; VS Code proměnné `${…}` dosadí):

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
      "objdumpPath": "objdump",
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

Varianta pro F5 s překladem vlastního projektu ch32fun (`TARGET:=blink`):

```jsonc
{
  "name": "CH32V003 emulator: build + debug",
  "type": "cortex-debug",
  "request": "launch",
  "servertype": "external",
  "gdbTarget": "localhost:3333",
  "gdbPath": "gdb-multiarch",
  "objdumpPath": "objdump",
  "executable": "${workspaceFolder}/blink.elf",
  "cwd": "${workspaceFolder}",
  "preLaunchTask": "build",
  "runToEntryPoint": "main",
  "overrideLaunchCommands": [
    "set mem inaccessible-by-default off",
    "set arch riscv:rv32",
    "monitor elf ${workspaceFolder}/blink.elf"
  ],
  "overrideRestartCommands": ["monitor reset halt"]
}
```

*Native Debug* (webfreak.debug) místo toho (pro F5 s překladem přidejte `"preLaunchTask": "build"` a v `autorun` místo `monitor reset halt`, `load`, `monitor reset halt` jen `monitor elf ${workspaceFolder}/blink.elf`):

```jsonc
{
  "name": "CH32V003 emulator (Native Debug)",
  "type": "gdb",
  "request": "attach",
  "executable": "${workspaceFolder}/firmware/prebuilt/debug_target.elf",
  "target": "localhost:3333",
  "remote": true,
  "stopAtConnect": true,
  "gdbpath": "gdb-multiarch",
  "cwd": "${workspaceFolder}",
  "autorun": ["set arch riscv:rv32", "monitor reset halt", "load", "monitor reset halt", "tbreak main"]
}
```

Poznámky z ručního ověření (Ubuntu, VS Code ze snapu, Cortex-Debug 1.12.1, `gdb-multiarch` 17.1):

- **Cortex-Debug a `objdumpPath`:** podle názvu `gdb-multiarch` hledá `objdump-multiarch` a `nm-multiarch`, které Ubuntu nemá (balík `binutils-multiarch` místo nich nahradí obyčejné `objdump` a `nm` verzemi pro více architektur). Bez `"objdumpPath": "objdump"` je sekce *Variables → Global* prázdná (`g_counter`, `g_point` jsou jen přes *Watch*); je potřeba `sudo apt install binutils-multiarch`.
- **Native Debug:** v režimu `attach` s `remote` po připojení sám pošle Continue, pokud není `stopAtConnect`; `continue` v `autorun` navíc způsobí `Could not get threads` / `Selected thread is running`. Po F5 zůstane program na vektoru resetu (`InterruptVectorDefault`, `ch32fun.c`), Continue ho doběhne na `tbreak main`. Sekci *Global* nemá, `g_counter` a `g_point` se přidávají do *Watch*.
- **Step Out** je šedý v nejspodnějším rámci (`main`); v `compute` nebo `DelaySysTick` funguje.
- **Run v UI** při aktivní relaci GDB čip nespustí (drží ho relace, okno to vedle tlačítka napíše), Pause funguje z obou stran.

Cortex-Debug ukazuje v panelu registrů věci specifické pro ARM (xPSR); breakpointy, krokování a proměnné fungují stejně jako u RISC-V s OpenOCD. Zdrojové soubory GDB hledá podle `DW_AT_comp_dir` (ch32fun překládá s `-flto`, u příkladů ch32fun mohou být cesty relativní k `.deps/ch32fun`): `debug_target` je bez LTO a s absolutními cestami.

## PlatformIO (`debug_tool = custom`)

Hotový projekt pro uživatele je `examples/vscode/platformio` ([README](../examples/vscode/platformio/README.md)); níže je vývojový `firmware/pio_blink`.

Projekt `firmware/pio_blink/` má `platformio.ini`. Platforma `ch32v` **není v registru PlatformIO**, jen na GitHubu (`platform = https://github.com/Community-PIO-CH32V/platform-ch32v.git#f26b06a…`, připnuto na commit); `pio` z rozšíření PlatformIO IDE leží v `~/.platformio/penv/bin/` a v `PATH` není. Emulátor je „vlastní GDB server“: PlatformIO ho nespouští (`debug_server` se neuvádí), jen se připojí na `localhost:3333`:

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
  monitor elf $PROG_PATH
  $INIT_BREAK
debug_load_cmds = load
debug_init_break = tbreak main
```

`$PROG_PATH` dosadí PlatformIO (absolutní cesta k sestavenému `firmware.elf`, `platformio/debug/config/base.py` `reveal_patterns`); PlatformIO před laděním projekt samo přeloží, takže F5 (konfigurace *PIO Debug*) je překlad + nahrání do emulátoru + ladění. Ověřeno 2026-12-06 (`pio debug -e emulator --interface=gdb -- -batch -x .pioinit` proti stubu, který běžel s jiným programem: `loaded firmware.elf: 237 symbols, source lines`, zastavení na `main`). Dřívější varianta `monitor reset halt` / `$LOAD_CMDS` / `monitor reset halt` funguje dál, jen UI emulátoru neukáže symboly nového sestavení.

Je to (až na `monitor elf`) výchozí `init_cmds` platformy `platform-ch32v` (`platform.py`, commit `f26b06a`, nástroj `wch-link`) **bez** `set disassembler-options xw`, které zná jen GDB od WCH. Firmware z PlatformIO (`-march=rv32ecxw`, překladač WCH) obsahuje instrukce XW; emulátor je spouští a krokuje (ZADANI.md §5.6). **Disassembly XW v upstream GDB (`gdb-multiarch`) může být nečitelná** (`.short 0x2114` místo `c.lbu`); UI emulátoru je zobrazuje správně (`c.lbu a3, 0(a0)`). Přesné klíče `debug_*` jsou z dokumentace PlatformIO (`projectconf/sections/env/options/debug`).

**`firmware/prebuilt/pio_blink.elf`** je **skutečný** ELF postavený PlatformIO s překladačem WCH (`toolchain-riscv` 1.120200.220829, platforma `platform-ch32v` commit `f26b06a`, prostředí `emulator` z `firmware/pio_blink/platformio.ini`, `-Og`, atribut `rv32e1p9_c2p0_xw2p2`). `xw_sum` je v něm samostatná funkce s XW instrukcí `c.lbu` (`0x2394` na `0x140`); upstream `objdump` ji zobrazí jen jako `.insn 2, 0x2394`, `firmware.lst` z WCH jako `lbu`. Bez `__attribute__((noinline))` v `src/main.c` by překladač `xw_sum` vložil do `main` a XW nepoužil; release prostředí (`-Os`) vyrobí `xw_sum.constprop.0`, proto se do repa dává ELF z prostředí `emulator`. Postup jeho obnovení (Ubuntu, `pio` z rozšíření PlatformIO IDE leží v `~/.platformio/penv/bin/`):

```bash
cd firmware/pio_blink
~/.platformio/penv/bin/pio run -e emulator
cp .pio/build/emulator/firmware.elf ../prebuilt/pio_blink.elf
```

**`firmware/prebuilt/pio_blink_gcc.elf`** je náhradní ELF bez překladače WCH: stejný zdroj přeložený GCC, kde je XW instrukce v `xw_sum` zapsaná jako surový půlslovo `0x2114` (`c.lbu a3, 0(a0)`, kódování z `llvm-mc` 21: `qk.c.lbu`; `firmware/pio_blink/substitute/xw_sum.S`); vyrobí ho `firmware/build.sh pio_blink`. Testy (`packages/gdb/test/pio-blink.test.ts`) běží nad oběma ELF (běh a součet 136, XW `c.lbu` v `xw_sum` bez výjimky, krokování přes GDB); registry XW instrukce nejsou v testu pevně dané, závisí na překladači.

## Čipy CH32V00x (jádro V2C, M23)

Popis cíle (target description, RV32E) je stejný jako u CH32V003: stejné registry `x0`–`x15` a `pc`, stejné CSR. Instrukce `mul`, `mulh`, `mulhsu`, `mulhu` (Zmmul) upstream `gdb-multiarch` disassembluje i krokuje (`packages/gdb/test/gdb-v2c.test.ts`: registry CH32V006, `x/i` a `stepi` přes `mul`). Firmware pro V00x se překládá `-march=rv32ec_zmmul`; u instrukcí XW platí totéž, co výše.

## Ruční ověření zadavatelem (Q-007, potvrzeno 2026-11-28)

Postup pro `firmware/debug_target` (symboly `main`, `outer`, `compute`, `g_counter`, `g_point`):

1. `NO_SANDBOX=1 EMU_ELF=$PWD/firmware/prebuilt/debug_target.elf pnpm dev` (absolutní cesta; `NO_SANDBOX=1` jen v terminálu bez povoleného `userns`, viz Příkazový řádek); hlavička panelu čipu ukazuje `GDB 127.0.0.1:3333`.
2. **VS Code + Cortex-Debug:** `launch.json` výše, F5. Ověřit: zastaví na `main`; breakpoint na řádku `int r = compute( v );` (`debug_target.c:36`) se zasáhne; **Step Over / Step Into / Step Out** jdou po řádcích; ve *Variables* / *Watch* jsou `g_counter`, `g_point` (struktura s polem `flags`), v `outer` parametr `v`, v `compute` lokální `acc` a `i`; **Pause** zastaví běžící program; **Continue** pokračuje; v UI emulátoru se stav čipu mění zároveň (zastavení z VS Code vidí UI, Pause v UI vidí VS Code).
3. **Native Debug:** totéž s druhou konfigurací.
4. **PlatformIO** nad `firmware/pio_blink`: emulátor spustit s `EMU_ELF=$PWD/firmware/prebuilt/pio_blink.elf` a v druhém terminálu `~/.platformio/penv/bin/pio debug -e emulator --interface=gdb -x .pioinit` (bez `--interface=gdb` jen sestaví, bez `-x .pioinit` se GDB nepřipojí: `debug_init_cmds` PlatformIO zapíše do `.pioinit`, ale GDB ho sám nespustí). V `(gdb)`: `break xw_sum`, `continue`, `finish` (vrátí 136), `next`, `print xw_result` = 136. **F5 v rozšíření PlatformIO IDE:** projekt `firmware/pio_blink` otevřít ve VS Code (*PlatformIO: Home → Open Project*), vybrat prostředí `emulator`, *Run and Debug* → konfigurace `PIO Debug`, F5 (ověřeno zadavatelem: zastaví na `main`, breakpoint v `xw_sum`, panely Variables, Registers a Peripherals jsou vyplněné z SVD platformy).
5. Zapsat výsledek do `docs/QUESTIONS.md` (Q-007) a potvrdit.

## Deska s více čipy (M10)

Každý čip má **vlastní server** (výchozí port `3333 + index čipu`, `board.json` `chips[].gdbPort`). Zastavení čipu A (breakpoint, krok) zastaví **čas celé desky** v řezu `kA` (`docs/LOCKSTEP.md`, `docs/CAUSAL.md`): všechny čipy stojí ve stejném okamžiku a aplikace ukazuje registry, disassembly a **zdrojový řádek každého z nich** (přepínač čipů v hlavním okně nebo odtržený panel). Stop reply (`T05`) po zarovnání dostane **jen relace čipu, jehož zastavení vyhrálo** (nejdřívější klíč).

| Situace | Chování (ZADANI.md §10.4) |
|---|---|
| Čip A zastaví | deska zmrzne v řezu `kA`; relace A dostane stop reply po zarovnání |
| Ostatní relace (výchozí režim) | zůstanou ve stavu „běží“ (bez stop reply). Chce-li uživatel stav čipu B ve VS Code, dá tam **Pause**: dostane `SIGINT` a stav čipu v řezu `kA` (Pause za zastavení desky nezpůsobí další běh) |
| Režim **„Zastavit všechny relace“** (`"gdb": { "stopAll": true }` v `board.json`, přepínač v hlavním okně) | všem relacím, které čekají na `c`/`s`, se pošle stop reply se signálem **`SIGINT` (2)** (A-014) a čipy se drží; deska pokračuje až po Continue ve všech |
| Continue v A, zatímco B je držený | A čeká, deska stojí, UI ukazuje „čeká na relaci GDB čipu B“ |
| Krok v A | provede se instrukce A a deska běží do řezu klíče další instrukce A. Breakpoint jiného čipu B v intervalu zastaví desku dřív: relace A dostane `SIGTRAP` za krok, relace B za breakpoint. Zastaví-li B dřív, než na A přišla řada, **krok A zůstane rozpracovaný** a dokončí se po pokračování desky |
| `next` / `finish` v A a zastaví B | GDB je skládá z kroků a breakpointů; zastavení B vyhrává, příkaz A se dokončí po pokračování desky (relace A zůstane „běží“) |
| Krok spícího čipu | čas skočí na probuzení, ostatní čipy běží (jejich breakpointy mohou krok zastavit); nevzbudí-li se do konce dávky, krok skončí na `wfi` se `SIGTRAP` a varováním |
| Pauza z UI / Ctrl-C v běžící desce | zastavení na nejbližší hranici dávky |
| Odpojení relace (`D`, `k`, pád spojení) | držení se uvolní, čip pokračuje s deskou |
| Watchdog, časovače | stojí s celou deskou (A-011) |

**Signál pro nezpůsobující čipy (A-014):** `SIGINT` (stejný jako Pause). Ověřeno automaticky s `gdb-multiarch` 17.1 (výpis „Program received signal SIGINT“, `info registers`, `continue` dál); chování VS Code (Cortex-Debug, Native Debug) je v kontrolním seznamu níže a čeká na ruční ověření zadavatelem (Q-010).

### VS Code: `launch.json` s `compounds` pro víc čipů

```jsonc
{
  "version": "0.2.0",
  "configurations": [
    {
      "name": "chip A (3333)",
      "type": "cortex-debug", "request": "launch", "servertype": "external",
      "gdbTarget": "localhost:3333", "gdbPath": "gdb-multiarch", "objdumpPath": "objdump",
      "executable": "${workspaceFolder}/firmware/prebuilt/uart_ping_a.elf", "cwd": "${workspaceFolder}",
      "overrideLaunchCommands": ["set mem inaccessible-by-default off", "set arch riscv:rv32", "monitor reset halt", "load", "monitor reset halt"],
      "overrideRestartCommands": ["monitor reset halt"]
    },
    {
      "name": "chip B (3334)",
      "type": "cortex-debug", "request": "launch", "servertype": "external",
      "gdbTarget": "localhost:3334", "gdbPath": "gdb-multiarch", "objdumpPath": "objdump",
      "executable": "${workspaceFolder}/firmware/prebuilt/uart_ping_b.elf", "cwd": "${workspaceFolder}",
      "overrideLaunchCommands": ["set mem inaccessible-by-default off", "set arch riscv:rv32", "monitor reset halt", "load", "monitor reset halt"],
      "overrideRestartCommands": ["monitor reset halt"]
    }
  ],
  "compounds": [{ "name": "board: A + B", "configurations": ["chip A (3333)", "chip B (3334)"], "stopAll": false }]
}
```

(Native Debug: dvě konfigurace `type: gdb`, `request: attach`, `target: localhost:3333` a `localhost:3334`, stejný `compounds`.) Desku s dvěma čipy spustí `EMU_BOARD=$PWD/docs/boards/uart-ping.json pnpm dev` (profil `dev` pro tento příklad: `"profile": "dev"` v souboru nebo `--profile`); `compounds.stopAll` je volba VS Code (ukončení všech relací), s režimem „Zastavit všechny relace“ emulátoru nesouvisí.

### PlatformIO s více prostředími (`firmware/pio_ping`)

Projekt `firmware/pio_ping/` staví `firmware/multi/uart_ping.c` pro oba čipy: dvě prostředí `chipA` (`-DROLE=0`, `debug_port = localhost:3333`) a `chipB` (`-DROLE=1`, port `3334`). Zdroj leží mimo projekt (`[platformio] src_dir = ../multi`, `build_src_filter`), `-I../multi` v `build_flags` je nutné, aby `funconfig.h` našel i překlad frameworku. Stejné `debug_init_cmds` jako `pio_blink` (bez `monitor init`, které emulátor nezná).

```bash
cd firmware/pio_ping && ~/.platformio/penv/bin/pio run     # chipA/firmware.elf, chipB/firmware.elf (překladač WCH)
```

Předpřeložené ELF jsou `firmware/prebuilt/pio_ping_a.elf` a `pio_ping_b.elf`, deska `docs/boards/pio-ping.json`. Postup: `EMU_BOARD=$PWD/docs/boards/pio-ping.json pnpm dev`, pak v prvním terminálu `pio debug -e chipA --interface=gdb -x .pioinit` a v druhém totéž s `chipB`.

Ověřeno (2026-11-29, `pio debug` v dávkovém režimu proti emulátoru): obě prostředí se připojí, `load`, zastaví na `main`, breakpoint na `uart_ping.c:27` (v `USART1_IRQHandler`) se zasáhne na čipu B, globální `rx_len` a `g_ok` jdou vytisknout. **Neověřeno:** dvě relace PlatformIO IDE současně v jednom okně VS Code (IDE spouští ladění jednoho prostředí najednou; druhé je v terminálu nebo v druhém okně). Alternativa ve VS Code: Cortex-Debug s `compounds` nad týmiž ELF (viz výše).

Pozor: připojení resetuje čip (`monitor reset halt`); čip, který se připojil později, začne znovu, zatímco druhý už může být dál (A po pěti kolech spí, B pak čeká bez dalších bajtů). Chcete-li protokol vidět celý, připojte oba čipy hned po startu desky, nebo použijte **Reset** v liště desky.

### Selhání z `apps/cli` → UI a GDB

Každé selhání série (`emu run/sweep`) má adresář `run<N>-seed<S>/` s `board.json` a `repeat.md` (`docs/CLI.md`). Postup: `EMU_BOARD=<cesta>/board.json pnpm dev` (nebo **Open board…** v hlavním okně). Deska začíná se stejným semínkem, profilem a variacemi, takže se stejná vylosovaná HSI a stejné selhání objeví ve stejném čase; v hlavní liště je vidět profil a semínko, v logu vylosované hodnoty. Pak se připojí GDB na porty čipů (`GDB 127.0.0.1:<port>` v hlavičce panelu), nastaví se breakpoint a **Run**: deska zastaví v řezu prvního zásahu a aplikace ukáže všechny čipy v tom okamžiku. U `race_demo`: `docs/boards/race-demo.json`, breakpoint na `EXTI7_0_IRQHandler`.


## Ladění pozpátku (M15)

Když deska nahrává (`reverse` v `board.json`, v aplikaci výchozí), stub ohlašuje `ReverseStep+;ReverseContinue+` a GDB umí:

```
(gdb) reverse-stepi        # paket bs: deska zpět do řezu před poslední instrukcí čipu této relace
(gdb) reverse-continue     # paket bc: poslední zásah breakpointu kteréhokoli čipu před současným okamžikem
(gdb) monitor recording    # rozsah záznamu, kde deska stojí, počet kontrolních bodů a paměť
```

- `reverse-step`, `reverse-next`, `reverse-finish` GDB skládá z řady `bs` (řádkové kroky zpět tedy trvají déle než `stepi`: každý `bs` je přehrání z nejbližšího kontrolního bodu, ≤ 10 ms emulovaného času, ≈ 40 ms). **Přes dlouhou smyčku (`Delay_Ms`) to trvá prakticky neomezeně**: je to omezení, obejití a čísla v [REVERSE.md](REVERSE.md) (Omezení).
- Na začátku záznamu GDB napíše „Reached end of recorded history; stopping.“ (`T05 replaylog:begin;`).
- Ostatní čipy stojí v témže řezu (§7.2). Relace druhého čipu o návratu **neví** (RSP nemá nevyžádanou zprávu): její GDB má staré registry, zadej v ní `flushregs`, nebo `stepi`.
- Po `continue` / `stepi` z minulosti deska přehrává záznam (vstupy z UI a zápisy se použijí v původních řezech) a za jeho koncem jede dál.
- VS Code: Cortex-Debug tlačítka Krok zpět **nemá**, Native Debug ano (`stepBack` = `reverse-step`); jinak `-exec reverse-stepi` v Debug Console ([REVERSE.md](REVERSE.md), VS Code).
