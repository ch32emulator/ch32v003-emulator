# Vývoj emulátoru CH32V003

Popis pro uživatele (anglicky): [`README.md`](../README.md). Tento soubor je pro vývoj.

TypeScript + Electron + Vue 3 + Pinia. Zadání: [`ZADANI.md`](../ZADANI.md), postup po fázích: [`faze/`](../faze/), vstup pro agenta: [`CLAUDE.md`](../CLAUDE.md).

## Zprovoznění na Ubuntu (primární prostředí)

```bash
# Node.js (LTS ≥ 22.12) a pnpm
sudo apt install nodejs npm
sudo npm install -g pnpm

# RISC-V toolchain pro překlad testovacích firmwarů (firmware/build.sh)
sudo apt install gcc-riscv64-unknown-elf binutils-riscv64-unknown-elf libnewlib-dev make
#   alternativa: xPack riscv-none-elf-gcc (stejný i na Windows)

# GDB (od M5) a volitelně referenční disassembler XW
sudo apt install gdb-multiarch llvm

# závislosti, testy, aplikace
pnpm install
pnpm test
pnpm dev
```

Poznámky:

- Repozitář nepatří na síťový disk bez podpory symlinků (SMB/gvfs): `pnpm install` symlinky potřebuje.
- Chromium v Electronu může na novějších Ubuntu selhat na sandboxu (AppArmor omezuje user namespaces). Pro vývoj spusť s `NO_SANDBOX=1 pnpm dev` (`EMU_NO_SANDBOX=1` se přečte až po startu Electronu, na Ubuntu 24.04 a novějším nestačí).
- Bez grafické relace (CI, SSH): `xvfb-run -a pnpm --filter @ch32v003/desktop smoke` (headless test ping/pong a ukončení utility procesu; `sudo apt install xvfb`).
- Měření na skutečném čipu (`minichlink`, WCH-LinkE): `docs/CALIBRATION.md` (od M1).

## Windows (stručně)

1. Node.js LTS (≥ 22.12) z nodejs.org, pak `npm install -g pnpm` (nebo `corepack enable`).
2. `pnpm install`, `pnpm test`, `pnpm dev`.
3. Na vlastní program ve VS Code navíc `make` a xPack `riscv-none-elf-gcc` (obsahuje i GDB): postup je v [`examples/vscode/README.md`](../examples/vscode/README.md#windows). Na testy a aplikaci potřeba nejsou, předpřeložená `.elf` jsou v repozitáři; `firmware/build.sh` je určený pro Linux/WSL.

## Vlastní program ve VS Code

Ve VS Code otevři složku `examples/vscode/develop` a stiskni **F5**: program se přeloží, spustí se emulátor s deskou (tlačítko a LED) a ladění zastaví na `main()`. Každý projekt má `README.md` s postupem po krocích (anglicky):

| Projekt | K čemu je |
|---|---|
| [`develop`](../examples/vscode/develop/README.md) | začátek vlastního programu |
| [`blink`](../examples/vscode/blink/README.md) | nejmenší projekt, porovnání způsobů ladění (Cortex-Debug, Native Debug, C/C++) |
| [`two-chips`](../examples/vscode/two-chips/README.md) | dva čipy na UARTu, ladění obou naráz |
| [`platformio`](../examples/vscode/platformio/README.md) | totéž co `blink`, přeložené v PlatformIO |

Co nainstalovat a jak projekt zkopírovat jinam: [`examples/vscode/README.md`](../examples/vscode/README.md).

## Příkazy

| Příkaz | Účel |
|---|---|
| `pnpm test` | testy všech balíčků (Vitest) |
| `pnpm lint` | ESLint (včetně tvrdých pravidel pro `packages/core`) |
| `pnpm typecheck` | TypeScript (`strict`) |
| `pnpm dev` | Electron aplikace ve vývojovém režimu (`EMU_ELF=$PWD/firmware/prebuilt/blink.elf pnpm dev` načte firmware, cesta musí být absolutní) |
| `pnpm gen:dispatch` | přegeneruje horké smyčky CPU ze šablony (`check:generated` v CI hlídá, že jsou aktuální) |
| `pnpm --filter @ch32v003/core bench` | benchmarky (`bench:bus`, `bench:time`), výsledky v `docs/BENCHMARKS.md` |
| `node scripts/calibration-import.mjs <log>` | import protokolu měření na čipu (`docs/CALIBRATION.md`) |
| `EMU_BOARD=docs/boards/blink-leds.json pnpm dev` | aplikace s deskou z `board.json` (`docs/BOARD-JSON.md`); GDB server na `127.0.0.1:3333` (`docs/GDB.md`) |
| `pnpm --filter @ch32v003/desktop mock` | jen renderer v běžném prohlížeči (`?mock&demo=blink`, `docs/UI.md`) |
| `pnpm --filter @ch32v003/docs dev` / `build` / `preview` | web dokumentace s živým emulátorem (`docs/DOCS-SITE.md`); sestavený web je v aplikaci jako Help → Documentation a `?` u panelů |
| `firmware/build.sh [název]` | přeloží testovací firmwary (jen Linux/WSL) |

## Struktura

- `packages/core` – čistý TS emulátor (žádné Node/Electron/DOM)
- `packages/gdb` – GDB Remote Serial Protocol server
- `apps/desktop` – Electron (main, preload, utility proces) + Vue 3 renderer; lekce průvodce v `apps/desktop/lessons/`
- `apps/cli` – headless série a průzkum kombinací (`pnpm emu`)
- `apps/docs` – web dokumentace (VitePress) s živým emulátorem ve Workeru
- `examples/vscode` – hotové projekty pro VS Code (F5 přeloží program, spustí emulátor a připojí se)
- `firmware/`, `calibration/`, `docs/`, `faze/`
