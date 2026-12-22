# U6: skrýt neměřené čipy CH32V00x v aplikaci, lekcích a nápovědě (2026-12-22)

**Stav: schváleno zadavatelem 2026-12-22 („Pro P30 až P34 volím všude (a). Započni práce v nové session.“).** Zápis do zadání: ZADANI.md §1.1, `faze/F10-ch32v00x.md` (M23), `ZMENY.md`.

Větev `skryti-v00x` (z `f10` na `fad9de3`), pracovní strom `~/ch32v003-periph`. Do `f10` nesloučovat, nepushovat, netagovat: to dělá koordinační session na pokyn zadavatele. Desky se nepoužívají.

## Proč

Po M16 je změřený jen CH32V003 (tag `m16`, 94 rozporů s TRM přenesených do emulátoru, časování 1701 z 2054). Rodina CH32V00x (CH32V002, V004, V005, V006, V007; jádro V2C) je v emulátoru podle RM a datasheetů, **na čipu neověřená**, a místy se chová podle starého modelu, který měření CH32V003 vyvrátilo (`variant: 'v00x'`, soubory `*-v00x.ts`). Nabízet ji v aplikaci jako rovnocennou mate uživatele. Kód zůstává: čip se odkryje, až ho někdo změří (`docs/METODIKA-MERENI.md`).

## Rozhodnutí (zadavatel 2026-12-22, vše a)

- **P30 (aplikace):** nové nastavení „Show unmeasured chips (CH32V00x, experimental)“, ve výchozím stavu **vypnuté**, uložené jako ostatní nastavení (Pinia `stores/settings.ts`). Vypnuté: výběr dílu nabízí jen díly CH32V003 (všechna pouzdra zůstávají). Deska ze souboru s CH32V00x (`board.json`) se otevře vždy, bez ohledu na nastavení, ale s viditelným upozorněním „unmeasured chip: behaviour and timing come from the datasheet, not from measurement“ (u čipu nebo desky, ne jen v logu). Zapnuté: chování jako dnes, upozornění u dílu CH32V00x zůstává.
- **P31 (lekce):** lekce 6 „mixed board“ (`apps/desktop/lessons/06-mixed-board`, desky `docs/boards/mixed-ping*.json`) se ukáže jen se zapnutým nastavením P30. Lekce 1 až 5 beze změny. Pokud registr nebo web lekcí (`apps/docs/lessons/[id].paths.ts`, `index.md`) lekce vypisuje, platí totéž rozumně i tam (web nemá nastavení: lekci 6 tam přesunout pod stránku „experimental“ nebo ji označit; vyber a zdůvodni).
- **P32 (nápověda, `apps/docs`, anglicky):** zmínky o CH32V00x nemazat, ale soustředit na jednu stránku „Experimental: other chips (not measured)“ (např. `concepts/experimental-chips.md`, v menu). Ostatní stránky mluví o CH32V003 a na tuto stránku jen odkazují. Dotčené dnes: `index.md`, `getting-started.md`, `guides/calibration.md`, `reference/board-json.md`, `concepts/timing-models.md`; `guides/measuring-a-chip.md` a `reference/chip-vs-documentation.md` (U5) jen zkontrolovat, že zmínky odpovídají. Texty nápovědy v aplikaci (`renderer/src/lib/help.ts`, `stores/guide.ts`, `main/docs.ts`) projít stejně.
- **P33 (příkazová řádka `apps/cli`):** všechny díly zůstávají (`emu run`, `sweep`, `calibrate --part`, `--param part=…`). U dílu CH32V00x vypsat na stderr jednou varování (anglicky, stejný text jako P30), které nemění návratový kód ani výstup pro stroje (`--json`, reporty). Příklad v nápovědě `calibrate --part` uvést CH32V003 jako první; CH32V006 tam smí zůstat jen s poznámkou „unmeasured“. Zkontroluj, že testy, které výstup porovnávají, varování nerozbije.
- **P34 (zadání):** zapsáno (ZADANI.md §1.1, F10 M23, ZMENY.md).

## Mantinely

- **`packages/core` se nemění** (popis čipu, periferie, tabulky, testy CH32V00x zůstávají). Kdyby to bez změny jádra nešlo, zastav a zeptej se.
- Vue 3 `<script setup lang="ts">`, sdílený stav jen v Pinia, texty pro uživatele anglicky a na jednom místě (kvůli překladu, CLAUDE.md). Prvky, na které odkazují lekce, mají stálou kotvu `data-tour`; nové nastavení ji dostane.
- Ruční ověření v aplikaci (Electron) udělá zadavatel: na konci připrav krátký postup, co kliknout a co má být vidět (nastavení vypnuté / zapnuté, otevření `docs/boards/mixed-ping.json`, lekce 6, nápověda), a zapiš ho do `docs/QUESTIONS.md` jako „čeká na ruční ověření zadavatelem“ (další volné ID).

## Kontroly a commity

Malé commity anglicky (Conventional Commits), zakončené `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Před commitem s kódem `pnpm lint`, `pnpm typecheck` a testy dotčených balíčků (`apps/desktop`, `apps/cli`, `apps/docs`). Testy `core` nepouštěj, pokud se `packages/core` nezmění. Na konci jeden běh testů dotčených balíčků + lint + typecheck na čistém stromu posledního commitu, výstup do souboru a cestu uveď.

## Hotovo, když

- s výchozím nastavením aplikace nenabízí žádný díl CH32V00x ani lekci 6; se zapnutým nastavením je všechno jako dnes;
- deska s CH32V00x ze souboru se otevře s upozorněním;
- nápověda má jednu stránku „experimental“ a ostatní stránky CH32V00x jen odkazují;
- příkazová řádka u CH32V00x varuje, jinak se nechová jinak;
- testy dotčených balíčků, lint a typecheck prošly; `docs/PREDANI.md`, `docs/ukoly/README.md` a otázka k ručnímu ověření jsou zapsané;
- na konci krátce česky: commity, co se kde změnilo, postup ručního ověření, cesta k výstupu kontrol.
