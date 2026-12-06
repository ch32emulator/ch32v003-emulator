# Fáze F9: Rychlá časová osa a popis čipu (M19, M20)

> Zdroj pravdy je `ZADANI.md`. Odkazy `§x.y` míří do `ZADANI.md`. Před začátkem fáze si přečti celé `ZADANI.md`, zejména **§1.1, §1.2, §5.2, §5.3, §5.13, §6.10, §7 a §13**, a dále `docs/REVERSE.md`, `docs/SESSION.md`, `docs/BENCHMARKS.md` (M15) a `docs/NAVRH-M17.md` (sekce 3.2, 3.5, 4 A, B, D).

**Cíl fáze:** pohyb na časové ose je rychlý a záznam delší, a emulátor je připravený na víc typů čipů: čip je popsaný daty, pouzdro je součást konfigurace.

**Pořadí:** po F8, před F10 (§14). Obě změny jsou **refaktoring bez změny chování** CH32V003: dosavadní testy musí projít beze změny očekávaných hodnot (kromě verzí formátů).

## Na co myslet kvůli dalším fázím

- **F10 přidá čipy s větší RAM (až 8 K) a flash (až 62 K)** a další periferie (GPIOB, USART2, TIM3, OPA/CMP, TKEY). Rozložení stavu v M19 a popis čipu v M20 musí unést další instance a varianty periferií bez změny formátu kontrolního bodu (jen nový díl v popisu).
- **Směr po F10 jsou čipy V4** (32 registrů, RV32IMAC, větší PFIC, až 64 K RAM a 256 K flash). Nic v M19 ani M20 nesmí předpokládat 16 registrů, RAM ≤ 8 K ani jednu variantu PFIC napevno. Tyto čipy se teď neimplementují.
- **M23 doplní pravidla ERC** napětí, open-drain a plovoucích vstupů. Rámec ERC z M20 je musí unést (pravidla mají přístup k sítím, popisu čipu, konfiguraci pinů a `vdd`).
- **M24 vybírá tabulku časování podle dílu.** Popis čipu z M20 na tabulku odkazuje.

---

## M19: Kompaktní samostatné kontrolní body

**Studuj:** §7.1 (odstavec o kompaktních bodech), §7.4, §5.2 bod 7, `board/board.ts` (kontrolní body, `replayTo`, ředění), `snapshot/codec.ts` (`estimateBytes`), `bus/bus.ts` (zneplatnění cache při zápisu), `docs/REVERSE.md`, `packages/core/bench/reverse.bench.ts`. Zjisti všechny cesty, kterými se zapisuje do RAM a flash (CPU, DMA, debugger, programování flash, `applyEntry`, obnova, `load`).

**Úkoly:**
- **Změř výchozí stav** benchmarkem (velikost bodu po částech, doba obnovy, doba reverse step, seek a reverse continue pro `blink`, `uart_ping`, `uart_ring` 10) a zapiš ho do `BENCHMARKS.md` jako základ pro srovnání.
- **Kompaktní stav periferií a součástek:** typovaná pole s pevným rozložením a schématem s verzí (§7.1). Lidsky čitelný popis stavu pro ladění a testy (`describeBoard`) zůstane (generuje se ze schématu).
- **Stránky RAM a flash** se „špinavým“ bitem na všech cestách zápisu; velikost stránky rozhodni benchmarkem (256 B je výchozí návrh). Rychlá cesta sběrnice nesmí zpomalit (benchmark `bus` a `dispatch` v rámci rozptylu měření).
- **Samostatné body se sdílenými bloky:** úplná tabulka odkazů na neměnné bloky, obnova bez řetězení, uvolňování nepoužitých bloků při ředění a ořezávání (§7.1).
- **Rozestup:** navrhni a změř výchozí politiku (hustě v blízké minulosti, jednotky ms; řidčeji dál; rozpočet 64 MiB zůstává výchozí). `board.json` `reverse` dál umí rozestup a rozpočet nastavit; zdokumentuj v `docs/BOARD-JSON.md`.
- **Verze formátů:** kontrolní body a soubor relace zvýší verzi; starší relace se odmítnou srozumitelnou chybou (§1.2 bod 6). `docs/SESSION.md` a `docs/REVERSE.md` aktualizuj.
- Řádkový krok zpět přes dlouhou smyčku zůstává zdokumentovaným omezením. Změř, o kolik se zrychlil, a zapiš to do `docs/REVERSE.md`.

**Hotovo, když:**
- všechny testy M15 (`reverse.test.ts`, `session.test.ts`, `gdb-reverse.test.ts`, `apps/desktop/test/reverse.test.ts`) projdou beze změny očekávaných hodnot,
- nové testy podle §13 (obnova bit po bitu pro body libovolného stáří a po ředění, cena obnovy nezávislá na počtu bodů, všechny cesty zápisu proti referenci s úplnou kopií) jsou zelené,
- při výchozím nastavení (`BENCHMARKS.md`, stejný stroj jako M15):
  - **reverse step a seek do posledních 1 s záznamu jsou aspoň 5× rychlejší** než v M15 (`blink`, `uart_ping`),
  - **dosah záznamu je aspoň 2× delší** než v M15 a s rozestupem 10 ms aspoň 4× delší,
  - rychlost běhu se záznamem se proti M15 nezhorší víc než o rozptyl měření,
- když některý cíl nejde splnit, agent se zastaví a předloží zadavateli analýzu (kde se čas a paměť tráví),
- `docs/REVERSE.md`, `docs/SESSION.md`, `docs/BOARD-JSON.md` a `BENCHMARKS.md` jsou aktuální.

Tag `m19`.

---

## M20: Popis čipu jako data, pouzdra CH32V003, rámec ERC

**Studuj:** §5.13 (celý), §6.1, §6.10, §1.2 body 1–2, `bus/memmap.ts` a všech 12 souborů v `core`, které používají `FLASH_SIZE`, `RAM_SIZE`, `RAM_BASE` nebo `FLASH_BASE` (`grep`), `machine.ts` (sestavení periferií), `peripherals/regmap.ts`, `loader/`, `cpu/dispatch.template.txt` a `scripts/gen-dispatch.mjs`; ch32fun `ch32fun/ch32v003hw.h`, `ch32fun.ld`, `ch32fun.mk`; datasheet CH32V003 (tab. 2-1, pinout pouzder, 5V tolerance, absolutní maxima).

**Úkoly:**
- **Formát popisu čipu** (§5.13.1): schéma, validace, dokumentace v `docs/CHIPS.md`. Popis CH32V003 (`chips/ch32v003.chip.json`) se všemi díly a pouzdry.
- **Generátor** `scripts/gen-chip.mjs` (Node ESM, multiplatformní) a test, že popis souhlasí s hlavičkami ch32fun ověřeného commitu.
- **Sestavení `Machine` z popisu:** paměť, cache dekódovaných instrukcí, instance periferií (typ, báze, přerušení, varianta), porty a piny, AFIO remapování, ESIG, výběr varianty dekodéru a horké smyčky podle instrukční sady (zatím jen V2A; mechanismus generování variant připrav tak, aby M21 jen přidal Zmmul). Konstanty konkrétního čipu z `core` zmizí (§1.2 bod 1); test, který je hlídá (např. zakázané identifikátory mimo `chips/`).
- **`board.json` verze 2** s polem `part` (verze 1 se dál načítá, výchozí díl `CH32V003F4P6`), díl v kontrolních bodech a v souboru relace (§5.13.2). `docs/BOARD-JSON.md`.
- **Pouzdra** (§5.13.3): nevyvedené piny, sdružené vývody jako jedna síť, chyba načtení pro síť s nevyvedeným pinem. Hodnoty z tabulky §5.13.3 znovu ověř v datasheetu. Předpoklad pro SWIO na vývodu 8 J4M6 (A-049 nebo další volné číslo).
- **Rámec ERC** (`board/erc.ts`, §6.10): statická i dynamická pravidla, ID `ERC-xxx`, log varování, `--expect noerc` v `apps/cli`. Pravidla M20: nevyvedený pin (výstup, EXTI), vysvětlení konfliktu na sdruženém vývodu, chybějící pull-up na síti s piny SDA/SCL. Výsledek nezávisí na plánovači (test kauzální = lockstep s ERC).
- **UI:** díl a pouzdro v bloku čipu, čísla vývodů a sdružení v panelu pinů, ERC v logu varování, kotvy `data-tour` pro nové prvky. Výběr dílu v UI zatím jen ze souboru `board.json` (výběr v UI přijde s M23).
- Nové desky v `docs/boards/`: J4M6 se sdruženými vývody (firmware s konfliktem na vývodu 8 a bez něj).

**Hotovo, když:**
- **všechny dosavadní testy projdou beze změny očekávaných hodnot** (kromě verze formátů) a CH32V003 je sestavený výhradně z popisu,
- test popisu proti hlavičkám ch32fun a test zakázaných konstant jsou zelené,
- test: deska s `CH32V003J4M6`, kde firmware nastaví PD4 a PD5 jako výstupy s různou hodnotou, hlásí zkrat s vysvětlením ERC; síť s PD0 na J4M6 je chyba načtení; výstup na nevyvedeném PC5 u A4M6 dá varování ERC,
- test: `board.json` verze 1 se načte a běží stejně jako dřív,
- benchmarky `dispatch`, `bus` a `board` bez zhoršení proti M19 (v rámci rozptylu),
- `docs/CHIPS.md`, `docs/BOARD-JSON.md`, `ASSUMPTIONS.md` a lekce (pokud se změnilo UI) jsou aktuální.

Tag `m20`.

---

## Po M20

Následuje F10 (`faze/F10-ch32v00x.md`).
