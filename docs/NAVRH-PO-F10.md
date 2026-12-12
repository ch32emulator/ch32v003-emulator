# Návrh práce po F10

Zadání po M24 chce před další prací návrh pořadí a rozsahu (`faze/F10` „Po M24“, ZADANI.md §14). **Nic z toho se nezačne bez souhlasu zadavatele.** Ke každé schválené fázi nejdřív doplním zadání (soubor `faze/F…`, milníky a akceptační kritéria).

## Co zbývá z dosavadního zadání

| Co | Na co čeká |
|---|---|
| Tag `m24` | běh `pnpm --filter @ch32v003/cli test` ve Windows, nebo rozhodnutí otagovat bez něj (Q-023) |
| **M16** (F7), Q-002, Q-008, Q-020, Q-022 | měření na skutečném čipu (WCH-LinkE); zařadí se, jakmile bude hardware |
| **Balení aplikace** (ZADANI.md §3.1, „CI a balení“) | nic; **žádný milník ho neobsahuje a není nastavené**. Zadání chce `electron-builder` (AppImage, instalátor pro Windows), každou platformu balenou na vlastním runneru |
| CI na Ubuntu + Windows (§3.1) | workflow je v repu (`.github/workflows/ci.yml`), ale repozitář nemá vzdálený repozitář na GitHubu, takže nikdy neběželo |

## Doporučené pořadí

Velikost je jen vzájemné srovnání: S (malá), M (jako běžná dosavadní fáze), L (větší).

| # | Fáze | Rozsah | Velikost | Proč v tomto pořadí |
|---|---|---|---|---|
| 1 | **Balení a CI** | `electron-builder` (AppImage, NSIS) s webem dokumentace a ukázkami uvnitř, GitHub repozitář, CI na obou platformách, `emu calibrate` pro uživatele bez vývojového prostředí | S | Dnes si emulátor spustí jen ten, kdo umí `pnpm dev`. CI zároveň trvale vyřeší Windows (Q-023). Potřebuje GitHub. |
| 2 | **Úprava desky v okně** | přidat a odebrat čip a součástku, propojit piny do sítě, nastavit firmware a parametry, uložit `board.json`; seznamem a formuláři, bez kreslení schématu | M–L | Největší mezera pro nového uživatele: vlastní zapojení jde dnes jen ruční úpravou JSON (ukázalo se při ověřování Q-021). |
| 3 | **Připojení ven a další součástky** | most UARTu do počítače (TCP / virtuální sériový port), RS-485, WS2812 | M | Emulovaná deska může mluvit s programy na PC; RS-485 a WS2812 jsou typické použití CH32V003. |
| 4 | **Import z KiCadu** | netlist → `board.json`, pouzdro ze symbolu; co nejde přiřadit, to import vyjmenuje | M | Staví na knihovně součástek a editaci desky z kroků 2 a 3; ERC pak kontroluje skutečný návrh před výrobou DPS. |
| 5 | **DiffTest** | porovnání emulátoru se skutečným čipem krok po kroku přes WCH-LinkE | M | Potřebuje hardware; dává smysl po M16. |

**Později, jen když to bude potřeba:** uživatelské součástky jako moduly WebAssembly, čipy V4 (CH32X035, CH32V203; L), zrychlení horké smyčky (nejdřív změřit, jestli rychlost někomu vadí).

## Otázky k rozhodnutí

1. Souhlasí pořadí? Nejvíc záleží na tom, co chcete s emulátorem dělat: pro vlastní návrh DPS posunout KiCad dopředu, pro výuku dát přednost krokům 1 a 2.
2. Máte účet na GitHubu a má tam projekt být (soukromě, nebo veřejně)? Bez něj nejde krok 1 celý.
