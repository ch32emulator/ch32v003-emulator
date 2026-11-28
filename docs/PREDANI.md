# Předání práce (stav po F2: tagy `m3`, `m4`, `m5`; M5 uzavřené, Q-007 potvrzeno zadavatelem)

Poznámky pro agenta, který pokračuje (F3: M6 přerušení naplno, M7 USART1 + DWARF). Zadání (`ZADANI.md`) zůstává jediným zdrojem pravdy; tohle je jen to, co se z něj nedá vyčíst.

## Kde se pracuje

- **Pracovní kopie je lokální klon `~/ch32v003`, ne repozitář na SMB sdílení** (gvfs-fuse nemá symlinky, `pnpm install` tam nejde). Kód F1 je na sdílení ve větvi `f1`; F2 je ve větvi **`f2`** (tagy `m3`, `m4`, `m5`); na pokyn zadavatele je přenesená i na sdílení (větev `f2` a tag `m5` na commitu `9fb68ef`). Sdílení je nebare repozitář s načtenou větví `f2`, takže `git push` tam odmítne; změny se přenášejí uvnitř něj: `git fetch ~/ch32v003 f2 refs/tags/<tag>:refs/tags/<tag>` a `git merge --ff-only FETCH_HEAD`.
- **Q-007 potvrzeno zadavatelem (2026-11-28)**: Cortex-Debug, Native Debug, PlatformIO CLI i F5 v PlatformIO IDE fungují (odchylky a nutné úpravy `launch.json` jsou v `docs/GDB.md`). `firmware/prebuilt/pio_blink.elf` je skutečný ELF z překladače WCH, `pio_blink_gcc.elf` náhradní. Tag `m5` je založený (na pokyn zadavatele, 2026-11-28).
- Prostředí: viz F1 (Node 22, pnpm 12, `gcc-riscv64-unknown-elf`, `gdb-multiarch` 17.1, `llvm` 21, `xvfb`). Navíc: `firmware/.deps/ch32fun` je lokální klon `~/refs/ch32fun` (offline build), `firmware/build.sh [calibration|printf_probe|button_input|debug_target|pio_blink|blink|debugprintfdemo|self_modify_code|function_in_ram]`.
- Pomůcky: `pnpm --filter @ch32v003/desktop mock` + `http://localhost:5173/?mock&demo=blink|button` (nebo `?mock&elf=<soubor>`) spustí UI v běžném prohlížeči s deskou ve stránce (`mockHost.ts`); sloužilo k vizuální kontrole. `GDB_TEST_DEBUG=1 pnpm --filter @ch32v003/gdb exec vitest run test/gdb-batch.test.ts` vypíše výstup gdb.

## Architektura, která v F2 přibyla

- **Debug schránka** (`peripherals/debugmod.ts`): emulovaný hostitel potvrzuje každý stav s bitem 7 (A-018); výstup jde do `Machine.onDebugOutput` → `Board` (fronta s časem desky) → `takeConfirmedOutput()` (jen `timeNs < potvrzený čas`, §6.5). Vstup z konzole: `Board.sendConsoleInput` (deník, čas = hranice dávky).
- **Debug API**: `Machine.debug` (`ChipDebug`) + `Board` (holdy `ui`/`gdb`, `halt`, `step`, `resetChip`, `reset`, události `halted`/`resumed`/`waitingFor`). Běží jen deska bez držených čipů; `runBatch` vrací `held`. Zastavený čip drží vlastník (`gdb`, pokud je k čipu připojená relace, jinak `ui`).
- **Sítě** (`nets/`): každý budič má vlastní historii (`History`, klíč `(čas_ns, index, pořadí)`); `NetSet.read` počítá hodnotu z historií, `firstInvalid` je pravidlo 1 (platnost čtení). Piny čipu = `PinDriver`, tlačítko a stimuly z UI = `BoundaryDriver` (platný do konce dávky), generátor = `WaveformDriver` (čistá funkce času). GPIO (`peripherals/gpio.ts`) čte `INDR` přes přerušitelné čtení (`syncCheck`), zpožděné o `sync.gpio.indr` (A-010).
- **Board**: `components` (index N + pořadí), `nets`, `forcePin`, `setButton`, `pinsView`; `board.json` (`docs/BOARD-JSON.md`). **Do M8 nesmí síť spojovat piny různých čipů** (konstruktor to odmítne; `needSync` v `runBatch` je zatím chyba, M8 ho řeší lockstepem).
- **Desktop**: `BoardController` (utility, bez Node závislostí, testovaný s falešnými hodinami) vlastní `Board` + `BoardDriver`; `GdbServers` startuje servery z `@ch32v003/gdb`. Renderer: Pinia `emu` (jediný, kdo mluví s portem) a `chips`.
- **GDB** (`packages/gdb`): `GdbSession` (protokol, bez soketů), `BoardTarget` (nad `Board` + `RunControl`), `GdbServer` (127.0.0.1, jedna relace na čip, nová nahradí starou).

## Pasti

- **Rychlost:** pod Vitestem je emulace ≈ 5× pomalejší než v samostatném Node (`scripts/run-bench.mjs`): blink s čekáním na SysTick dává v Node ≈ 15 Mcykl/s (reálný čas 48 MHz ≈ 0,3×), pod Vitestem ≈ 3. Testy s `Delay_Ms(250)` proto trvají sekundy; mají nastavené timeouty. Čtení periferií je pomalá cesta (hledání periferie, `calcStop`): zrychlení čekací smyčky na SysTick je kandidát na optimalizaci (profil: `runCal` a `runUntil`).
- **Falešné hodiny v testech desktopu** (`test/fakeEnv.ts`): `advance(untilMs)` bere **absolutní** čas, jeden batch stojí 5 ms falešného času; stav se publikuje nejvýš každých 33 ms.
- **Breakpoint a zdržená instrukce:** přeskočení breakpointu (`bpSkipPc`) se musí vrátit, když se instrukce kvůli fetch nespustila (oprava v šabloně dispatch, test `debug-api.test.ts`). `runUntil(cycles + 1)` samo krok neudělá (zdržená instrukce): používej `Machine.step()` / `Cpu.stallStart`.
- **Profil `dev`** má `ramInit = random` se semínkem 0 (viz A-027): registry x1–x15 po startu nejsou 0. Testy, které to nechtějí, předávají `ramInit: { mode: 'zero' }`.
- **ch32fun `funPinMode`**: vstup je `GPIO_CNF_IN_FLOATING` bez rychlosti (rychlost + CNF 01 je open-drain výstup; ve `button_input` to emulátor odhalil).
- **`debugprintfdemo` bez debuggeru visí** na `DebugPrintfBufferFree()` (Q-006); proto `firmware/printf_probe` pro test časového limitu `printf`.
- **Kalibrační firmware 1.0.1** (oprava `JALR.PAIR` ve SRAM); protokol 1.0.0 z čipu zadavatele by se porovnával jen v případech, které se nezměnily (test porovnává jen shodnou verzi).
- DWARF z použitého GCC 14 je verze 5 (pro M7).

## Odchylky od zadání a otevřené otázky

- **Q-007** (ruční ověření M5) je zodpovězená; **Q-006** (`debugprintfdemo` ve `standalone`), Q-001…Q-005 z F1 jsou neblokující (Q-002: měření kalibrace etapy 1 stále čeká).
- Navíc oproti zadání: `HaltReason.PAUSE/RESET/FAULT`, A-033 (sémantika ladění), `Board.loadElf`, `ramSeed`, `W-STEP-SLEEP`, `W-GPIO-AF`, `W-CLK`, parametr `sync.gpio.indr`, UI „Open board…“ a „Open ELF…“, `docs/boards/*.json`, náhradní `pio_blink.elf`.
- Zastavení (`halt`) vícečipové desky bez spojení je zatím jednoduché (žádné zarovnání řezem); zarovnání při zastavení a lockstep jsou M8/M9.
