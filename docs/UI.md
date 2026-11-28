# Uživatelské rozhraní (stav M7)

Aplikace: `pnpm dev` (Electron). Firmware do utility procesu při startu: `EMU_ELF=$PWD/firmware/prebuilt/debugprintfdemo.elf pnpm dev` (absolutní cesta: `pnpm dev` běží v `apps/desktop`), nebo tlačítko **Open ELF…** v hlavním okně. Pod Linuxem s AppArmor `EMU_NO_SANDBOX=1`.

## Hlavní okno

- Lišta desky: profil a semínko (trvale viditelné, ZADANI.md §6.8), Run / Pause, Reset (SRAM přežije) a Cold start (zapnutí: SRAM a registry dostanou počáteční vzor), rychlost (reálný čas / maximum), čas desky (jen potvrzený, §6.5), poměr emulovaného a reálného času, a **na koho deska čeká** (§10.2: relace GDB, UI).
- Pohled na desku: čipy jako bloky (zatím jeden).
- Panel čipu:
  - stav (běží / spí / zastaveno + důvod: breakpoint, ebreak, krok, pauza, reset), HCLK, počet taktů, kdo čip drží;
  - **Step**, **Halt**, **Continue**, **Reset chip**, **Reset & halt**;
  - **Console**: výstup `printf` z debug schránky (jen potvrzený čas) a vstupní řádek; text jde přes deník vstupů do firmwaru (`handle_debug_input`);
  - **Source** (M7): zdrojový kód firmwaru z DWARF `.debug_line`: výběr souboru (jen soubory, které mají kód), číslování řádků, **aktuální řádek** při zastavení (podle `pc`, volba „follow pc“ přepíná soubor sama) a **breakpoint na řádek**: klik na okraj nastaví breakpoint na všech adresách řádku (smyčka `for` jich má víc), druhý klik je odstraní; řádek bez kódu přesune breakpoint na nejbližší další řádek s kódem a řekne to. Zdrojové soubory čte utility proces (`node:path`, `apps/desktop/src/utility/sourceFiles.ts`); cesty jsou cesty počítače, které firmware přeložil, takže když soubor na tomto počítači není, panel nabídne **mapování kořene zdrojů** (`/home/builder/proj` → `C:\\work\\proj`, nejdelší shoda vyhrává, mapování přežije výměnu desky). Rozdíl proti ELF po `load` z GDB ukazuje hlavička panelu čipu. ELF bez `-g` dostane hlášku místo kódu;
  - **Registers**: x0–x15 s ABI názvy, pc a hlavní CSR; barevně vyznačené změny od posledního zastavení;
  - **Disassembly**: okolí pc se symboly z ELF (včetně XW, `c.lbu`…), klik na okraj přepíná breakpoint;
  - **Memory**: hexdump, adresa nebo název symbolu, zkratky SRAM / Flash / RCC / SysTick (čtení bez vedlejších efektů);
- **Pins** (M4): PA/PC/PD (vstup / výstup / alternativní funkce, úroveň z **sítě** pinu, plovoucí a zkrat jsou vyznačené); u vstupu volba `–` / `0` / `1` (vynucení budičem z UI, přes deník vstupů, v čase nejbližší hranice dávky);
- **Pohled na desku** (M4): čipy a součástky z `board.json`: **LED** (jas = podíl posledních 50 ms ve stavu 1, bliká přesně s historií sítě), **tlačítko** (stisk myší nebo „hold“), generátor a rezistory; spojení sítí v textu pod nimi. **Open board…** otevře `board.json` (`docs/BOARD-JSON.md`), **Open ELF…** firmware pro vybraný čip;
- **GDB** (M5): hlavička panelu ukazuje `GDB 127.0.0.1:3333`, „held by GDB session“ a „flash differs from ELF“ (po `load`); zastavení z GDB se projeví v UI a Pause v UI v GDB (`docs/GDB.md`);
- **Warnings**: deduplikovaný log (id, čip, pc, počet), `Clear` ho vyprázdní.

## Vývoj bez Electronu

`pnpm --filter @ch32v003/desktop mock` spustí jen renderer (Vite, port 5173). Stránka `http://localhost:5173/?mock&elf=debugprintfdemo.elf` v běžném prohlížeči provozuje desku přímo ve stránce (`src/renderer/src/mockHost.ts`, stejný `BoardController` jako v utility procesu). Je to pomůcka pro vývoj a ladění UI; aplikace ji nenačítá.

## Architektura

`renderer (Pinia: emu, chips)` ⇄ `emuLink` (jediné místo s MessagePortem) ⇄ `utility: BoardController` (`Board` + `BoardDriver`). Protokol `EmuCommand` / `EmuEvent` je v `packages/core/src/protocol`. Výstupy (konzole, varování, stavy čipů) odcházejí jen do potvrzeného času; stav čipu při běhu 30× za sekundu, při zastavení okamžitě.
