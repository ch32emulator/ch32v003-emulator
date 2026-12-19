# U4: změna modelu časování podle závěrečného měření a uzavření M16 (2026-12-19)

**Stav: rozhodnutí zadavatele 2026-12-19: „Udělej Q1 až Q8 podle doporučení.“** Platí doporučení z [U3-nalezy.md](U3-nalezy.md), oddíl 5, beze změny. Souhlas s rozšířením struktury modelu (ZADANI.md §5.11.4) se týká jen toho, co je níže pod „Rozhodnuto“. Cokoli dalšího se nemění bez nového souhlasu.

Větev `m16-periph`, pracovní strom `~/ch32v003-periph`. Do `f10` nesloučovat, nepushovat a netagovat: to dělá koordinační session na pokyn zadavatele.

## Studuj nejdřív

- [U3-nalezy.md](U3-nalezy.md) celé (oddíl 5 je zadání jednotlivých změn) a [U2A-nalezy.md](U2A-nalezy.md), tabulka „Vrátit se při změně časování“.
- `faze/F7-kalibrace.md`, oddíl M16 (úkoly a „Hotovo, když“), ZADANI.md §5.11 a §6.2.
- [../TIMING.md](../TIMING.md) („Rozšíření modelu“, „Závěrečné měření 2026-12-19“), [../ANALYZA-Q024.md](../ANALYZA-Q024.md), [../CALIBRATION.md](../CALIBRATION.md), [../BENCHMARKS.md](../BENCHMARKS.md) („M16: závěrečné měření“).
- Prototypy z U3 (mimo repozitář, jen jako výchozí bod, proti čipu neověřené): `/home/otik/.config/Claude/side-session-notes/local_2af9823a-63f8-4a81-a614-b87d3e5a3000/u3-proto/` (`q1-dispatch.template.diff`, `q2-dispatch.template.diff`, `q34-cpu.diff`, `u3.bench.ts`, `exc.S`).

## Rozhodnuto (zadavatel 2026-12-19)

| # | Rozhodnutí | Podrobně |
|---|---|---|
| Q1 | **(a)** Datový přístup do paměti, ze které běží kód, obsadí sběrnici (`data.<oblast>.<druh>.same` taktů od začátku instrukce) a posune okamžik, kdy předvýběr smí číst další slovo; nepřičítá se k instrukci. Totéž `lw` z flash. | U3-nalezy 5.1 |
| Q2 | **(a) po Q1:** nejdřív ověřit, jestli 16bitový skok na 4k + 2 (`LATENCY` 1) nevyjde z Q1 sám. Když ne: přesměrování počká na rozpracované čtení slova, bez nového parametru. | 5.2 |
| Q3 | **(a) spolu s Q1:** při vstupu do přerušení přijde během vstupu jen první slovo obsluhy, další se čte až po vstupu (`Cpu.trap`), bez nového parametru. | 5.3 |
| Q4 | **(a)** Výjimka vstupuje jako přerušení: `ctrl.trap` = 4, s tabulkou vektorů navíc `irq.entry.vector.abs`, fetch obsluhy souběžně se vstupem; `exec.ecall.c16` a `exec.ecall.c32` z tabulky vypustit. | 5.4 |
| Q5 | Hotovo (a). Zbytek (b), počet instrukcí za spouštěcím zápisem, jen **zkontrolovat po Q1**; nový parametr ani pravidlo ne. | 5.5 |
| Q6 | **(a)** `dma.cpu.stall` = 0, parametr i pravidlo J5 zůstávají. | 5.6 |
| Q7 | **(a)** Dva nové parametry: `dma.req.delay` (3; u paměť → paměť od `EN` podle `C5.TS.M2M.FIRST`) a `dma.tc.delay` (2). Rozdíly u USART (4 až 7) ověřit po Q1, další parametr nenavrhovat. | 5.7 |
| Q8 | **Po Q1:** zjistit, jestli Q1 vysvětlí rozdíl `ret` / `lw` při skoku do SRAM a `FETCH.AFTERSLOW`. Do té doby `fetch.sram.enter` a `fetch.depth` beze změny. Pokud Q1 nevysvětlí, hodnoty nechat a zbytek zapsat jako známou odchylku; **nové pravidlo ne** (předložit zadavateli). | 5.8 |
| `wake.standby` | **(a)** nemodelovat; rozptyl asi 4 µs (asi 96 taktů HSI) jako `tolerance` parametru. | 5.9 |
| Protokoly | **(a)** z 2026-12-12 nepřesouvat; do `calibration/` dát závěrečné z `calibration/2026-12-19/final/`, validační test a `calibration-chip.test.ts` přepnout na ně. | 5.10 |
| Mimo Q1 až Q8 | `val.sw.cost.*`, `d4.*`, `adc.pd3` zůstávají známé rozdíly; `d4.*` a `adc.pd3` po Q1 a Q3 znovu porovnat. | 5.12 |

Formáty: jedno společné zvýšení: **stav čipu 15, relace 19, formát tabulky 3** (tabulky formátu 2 a starší snímky se odmítnou srozumitelnou chybou; `ch32v003` i `ch32v00x` přepočítat). Rychlost: U3 změřil na prototypech zpomalení horké smyčky kolem 3 %. **Pokud skutečná implementace zpomalí kalibrovaný model víc než o 5 %** (nejlepší z 5 běhů, varianty střídavě jako v U3), zastav a předlož to zadavateli.

## Úkoly

1. **Q1 + Q3 + Q4 jako jedno rozšíření** v šabloně horké smyčky (`cpu/dispatch.template.txt`, `node scripts/gen-dispatch.mjs`) a v `Cpu.trap`. Pravidla horké smyčky z CLAUDE.md platí (žádné `Map`, `BigInt`, čas desky v ns; čísla jen v `timing/tables/*.timing.json`). Import (`scripts/lib/calibration.mjs`) odvozuje parametry podle nového významu. Nesoulad struktury `irq.hpe.pop` (flash 8, SRAM 7) má zmizet.
2. **Q2, Q5 (b), Q8** podle tabulky výše: nejdřív změřit na protokolech, co zbylo po kroku 1, pak teprve přidat pravidlo Q2.
3. **Q7 a Q6** nezávisle na kroku 1 (`peripherals/dma.ts`, tabulka). A-026 (čtení `INDR` přenosem DMA) a A-039 (USART 4 až 7 taktů) doplnit podle výsledku.
4. **Nová tabulka** `ch32v003` z `calibration/2026-12-19/final/` (`source: measured`, odkazy na ID měření a protokol), `wake.standby` s `tolerance`, nová verze obsahu; `ch32v00x` převést na formát 3 (bez nových měření, zdroj beze změny).
5. **Validační test** (`calibration-emulator.test.ts`) na závěrečných protokolech: deterministické případy přesně podle mediánu, ostatní v `tolerance`. Zbytek, který nejde vysvětlit, vyjmenovat přesně (případ, čip, emulátor, důvod) a předložit zadavateli; nic neschovávat do `tolerance` bez zdůvodnění rozptylem.
6. **Řádky „Vrátit se“** ([U2A-nalezy.md](U2A-nalezy.md) a U3-nalezy 5.3, 5.6, 5.7): projít výjimky `DIFFERENT`, `NOT_EMULATED`, `GRID`, `TIMING` a `RESIDUALS` v `*-chip.test.ts` a `calibration-chip.test.ts`. Kde se emulátor teď shoduje, výjimku odstranit; kde ne, nechat a zapsat proč. Předpovědi `vectors/emulator-protocol*.log` přegenerovat.
7. **Zbytek M16 podle `faze/F7-kalibrace.md`:** ověřit, že každý parametr tabulky má v `TIMING.md` ID měření a odvození; `HWCHECK.RESET_STATE`, A-027 a `ramInit`; variace v A-028; vysvětlit 8 řádků `hwcheck`, které se liší od emulátoru (`DEBUGCSR dpc`, `dscratch0/1`, `CSRDUMP 340`, `7c0`, `HPE_FRAME`; viz zpráva `2026-12-19-merged-4-report.txt`), buď jako hodnoty závislé na běhu, nebo jako rozdíl s otázkou. Co chybí, doplnit nebo zapsat.
8. **Dokumentace:** `TIMING.md` (nový model, srovnání a odvození všech parametrů), `CALIBRATION.md`, web nápovědy, kde popisuje časování (texty anglicky), `ASSUMPTIONS.md`, `QUESTIONS.md` (Q-024 uzavřít), `PREDANI.md`, `U2A-nalezy.md` (sloupec výsledek u Q1 až Q8).
9. **Benchmark** kalibrovaného modelu s novou tabulkou do `BENCHMARKS.md` (horká smyčka i `bench:board` u desek s DMA), srovnání s oddílem „M16: závěrečné měření“.

Desky se v U4 **neměří**: všechno potřebné je v protokolech. Kdyby k rozhodnutí chyběl rozlišující případ, zastav a navrhni sondu zadavateli (soupis otázek ke schválení). S deskami nepracuj; pokud by to bylo nutné, platí pravidla z [U3-dve-desky.md](U3-dve-desky.md) a programátor vždy s `-l <sériové číslo>`.

## Kontroly

Commity podle CLAUDE.md (malé, anglicky, Conventional Commits, `Co-Authored-By`). Před každým commitem s kódem lint, typecheck a testy `core`; na konci jeden úplný běh (`pnpm test`, `pnpm lint`, `pnpm typecheck`) na čistém stromu posledního commitu s kódem, výstup uložit do souboru a cestu uvést v předání. Testy `core` trvají asi 35 minut, pouštěj je na pozadí a neopakuj je na stejném kódu.

## Hotovo, když

- Q1 až Q4, Q6, Q7 a `wake.standby` jsou implementované podle tabulky, Q2, Q5 (b) a Q8 vyhodnocené po Q1;
- validační test projde na závěrečných protokolech (zbytek vyjmenovaný a předložený);
- `TIMING.md` má srovnání a odvození všech parametrů, `ASSUMPTIONS.md` výsledek ověření všech předpokladů;
- všechny testy jsou zelené s novou tabulkou, zpomalení horké smyčky nanejvýš 5 %;
- předání v `PREDANI.md` a souhrn pro zadavatele v novém souboru `docs/ukoly/U4-nalezy.md`: co se změnilo, kolik měření teď sedí (z 2054), které výjimky v testech zmizely a které zůstaly, rychlost, co zadavatel potvrzuje.

Pak **zadavatel potvrdí výsledek** a koordinační session vytvoří tag `m16` (ne tento úkol).
