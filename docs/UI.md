# Uživatelské rozhraní (stav M3)

Aplikace: `pnpm dev` (Electron). Firmware do utility procesu při startu: `EMU_ELF=firmware/prebuilt/debugprintfdemo.elf pnpm dev`, nebo tlačítko **Open ELF…** v hlavním okně. Pod Linuxem s AppArmor `EMU_NO_SANDBOX=1`.

## Hlavní okno

- Lišta desky: profil a semínko (trvale viditelné, ZADANI.md §6.8), Run / Pause, Reset (SRAM přežije) a Cold start (zapnutí: SRAM a registry dostanou počáteční vzor), rychlost (reálný čas / maximum), čas desky (jen potvrzený, §6.5), poměr emulovaného a reálného času, a **na koho deska čeká** (§10.2: relace GDB, UI).
- Pohled na desku: čipy jako bloky (zatím jeden).
- Panel čipu:
  - stav (běží / spí / zastaveno + důvod: breakpoint, ebreak, krok, pauza, reset), HCLK, počet taktů, kdo čip drží;
  - **Step**, **Halt**, **Continue**, **Reset chip**, **Reset & halt**;
  - **Console**: výstup `printf` z debug schránky (jen potvrzený čas) a vstupní řádek; text jde přes deník vstupů do firmwaru (`handle_debug_input`);
  - **Registers**: x0–x15 s ABI názvy, pc a hlavní CSR; barevně vyznačené změny od posledního zastavení;
  - **Disassembly**: okolí pc se symboly z ELF (včetně XW, `c.lbu`…), klik na okraj přepíná breakpoint;
  - **Memory**: hexdump, adresa nebo název symbolu, zkratky SRAM / Flash / RCC / SysTick (čtení bez vedlejších efektů);
- **Warnings**: deduplikovaný log (id, čip, pc, počet), `Clear` ho vyprázdní.

## Vývoj bez Electronu

`pnpm --filter @ch32v003/desktop mock` spustí jen renderer (Vite, port 5173). Stránka `http://localhost:5173/?mock&elf=debugprintfdemo.elf` v běžném prohlížeči provozuje desku přímo ve stránce (`src/renderer/src/mockHost.ts`, stejný `BoardController` jako v utility procesu). Je to pomůcka pro vývoj a ladění UI; aplikace ji nenačítá.

## Architektura

`renderer (Pinia: emu, chips)` ⇄ `emuLink` (jediné místo s MessagePortem) ⇄ `utility: BoardController` (`Board` + `BoardDriver`). Protokol `EmuCommand` / `EmuEvent` je v `packages/core/src/protocol`. Výstupy (konzole, varování, stavy čipů) odcházejí jen do potvrzeného času; stav čipu při běhu 30× za sekundu, při zastavení okamžitě.
