# U3: závěrečné měření M16 (přepsáno 2026-12-19)

**Stav: schváleno zadavatelem 2026-12-19 („Ano, všude (a)“: P26 a, P27 a, P28 a, P29 a).**

Původní znění U3 (etapa 6 pro dvě desky a závěrečné měření, 2026-12-13) je v historii gitu (`git show e1e6cc1:docs/ukoly/U3-dve-desky.md`). Od té doby ho předběhl průzkum periferií ([../PRUZKUM-PERIFERII.md](../PRUZKUM-PERIFERII.md), body 1 až 9, vše sloučené do `f10`, `05490e2`):
- Kontroly chování, které měly dělat etapy 5 a 6 (`HWCHECK.USART_*`, `.I2C`, `.SPI`, kandidáti z U2B), změřily sondy průzkumu na obou deskách po dvou bězích. Testy `*-chip.test.ts` je porovnávají s emulátorem řádek po řádku. Emulátor je podle nich opravený.
- Tabulka „Z průzkumu na jedné desce“ z původního znění je vyřízená v bodě 9 (výsledky oddílu 9). Nezměřené zůstalo jen MCO a PLL z HSE nad HCLK (MCO desky B nevede na žádný drát) a co vyjmenovávají oddíly „Nezměřeno“.
- Časování CPU a DMA se v průzkumu záměrně neměnilo. Rozdíly se sbíraly do tabulky „Vrátit se při změně časování“ v [U2A-nalezy.md](U2A-nalezy.md) a otázky Q1 až Q4 a Q6 až Q8 čekají na rozhodnutí zadavatele.

Co z M16 (`faze/F7-kalibrace.md`) zbývá: **závěrečné měření etap časování na obou deskách**, srovnání s tabulkou, rozhodnutí o struktuře modelu (Q1 až Q8), výměna tabulky, validační test, výsledek ověření všech předpokladů a potvrzení zadavatelem. Pak tag `m16`.

## Rozhodnutí k zadání (zadavatel 2026-12-19: „Ano, všude (a)“)

- **P26 (etapy 5 a 6):** `emu calibrate` dnes zná etapy 1 až 6, obrazy 5 a 6 ale neexistují.
  - (a) **schváleno:** Etapy 5 a 6 nepsat a z `emu calibrate` je odebrat (registr, nápověda, `docs/CALIBRATION.md`, web `apps/docs/guides/calibration.md`, test). Kalibrace zůstane jen pro časování (etapy 1 až 4), chování ověřují sondy průzkumu;
  - (b) napsat etapy 5 a 6 ze sond průzkumu, aby si je mohl spustit i uživatel.
  - Doporučuji (a): sondy už všechno změřily a mají testy. Uživatel s jednou deskou by etapu 6 nespustil a etapa chování by jen opakovala sondy v horším formátu.
- **P27 (co se měří):**
  - (a) **schváleno:** Etapy 1 až 4 na obou deskách po dvou bězích přes `pnpm emu calibrate --programmer <sériové číslo> --runs 2`. Tím se na skutečném čipu ověří i celý postup `emu calibrate` (Q-022, Linux). Sondy průzkumu se znovu neměří;
  - (b) navíc znovu změřit všechny sondy průzkumu.
  - Doporučuji (a): sondy jsou změřené dvakrát na obou deskách a jejich testy běží na každém commitu.
- **P28 (pořadí měření a revize časování):**
  - (a) **schváleno:** Nejdřív změřit, pak předložit analýzu Q1 až Q8 s daty obou desek a se všemi časovými rozdíly z průzkumu. Model se mění až po tvém rozhodnutí, ve druhém úkolu (U4);
  - (b) nejdřív rozhodnout Q1 až Q8 podle dat desky A z U2A a pak měřit.
  - Doporučuji (a): rozhodnutí o struktuře modelu má stát na dvou kusech a dvou bězích. Měření se po změně modelu opakovat nemusí, protože model se mění podle dat, ne naopak.
- **P29 (Windows):** Q-022 chce ověřit `emu calibrate` „na Linuxu, případně ve Windows“.
  - (a) **schváleno:** Teď jen Linux. Pro Windows připravím krátký postup, který můžeš pustit, až budeš chtít (programátor se přitom musí vrátit z VM do Windows, `sudo wch-link-attach --release`);
  - (b) Windows hned jako součást U3.
  - Doporučuji (a): ve Windows je potřeba tvoje obsluha a ničemu z M16 to nebrání.

## Úkoly

Pracovní strom `~/ch32v003-periph`, větev `m16-periph`. Desky podle [README.md](README.md). **Desky jsou propojené** (dráty 1 až 8 z oddílu 9 průzkumu, pull-upy na PC1 a PC2 desky A): etapy 1 až 4 budí jen PD0, který na žádný drát nevede. Během měření jedné desky musí mít druhá `printf_probe` (propojené piny jako vstup). Napájení se nevypíná.

1. **Úklid etap 5 a 6** (P26 a): registr `stagesOf` v `apps/cli/src/calibrate.ts`, nápověda, volba `--stages` (1 až 4), `apps/cli/test/calibrate.test.ts`, `docs/CALIBRATION.md` odd. 3, web `apps/docs/guides/calibration.md`. V [README.md](README.md) označit U2B jako nahrazený průzkumem.
2. **Závěrečné měření:**
   - každá deska `pnpm emu calibrate --part CH32V003F4P6 --programmer <S> --runs 2`, protokoly do `calibration/<datum>/final/`;
   - potom `emu calibrate --merge` ze všech čtyř běhů: medián a rozptyl;
   - zapsat, jestli validační krok prošel (dnes se čeká `"valid": false` kvůli otevřeným Q1 až Q8) a co hlásí jako nesoulad struktury.
3. **Srovnání kusů a běhů:** do `docs/ukoly/U3-nalezy.md` tabulka (případ; deska A běh 1 a 2; deska B běh 1 a 2; dosavadní protokol 2026-12-12 a 2026-12-13; rozdíl). Co se liší mezi kusy nebo běhy, je podklad pro `tolerance`.
4. **Srovnání s tabulkou** do `docs/TIMING.md`: parametr; dosavadní hodnota a zdroj; změřeno; rozdíl; rozptyl. Bez změny tabulky.
5. **Analýza pro rozhodnutí (Q1 až Q8):**
   - pro každou otázku data obou desek, které rozdíly by změna vysvětlila (i řádky z tabulky „Vrátit se při změně časování“ a výjimky `DIFFERENT` v testech `*-chip.test.ts`, které se odvolávají na časování), návrh, dopad na rychlost horké smyčky (měřit, ne odhadovat) a na verzi formátů;
   - patří sem i probuzení ze standby hranou (`wake.standby`, na čipu podle fáze hrany 247 µs nebo asi o 4 µs déle, bod 9 E3) a protokoly `calibration/2026-12-12/`, které podle Q-024 čekají na přesun;
   - výsledek je dokument k rozhodnutí. **Model ani tabulku neměnit** (ZADANI.md §5.11.4).
6. **Předpoklady:** projít všechny A-xxx v `docs/ASSUMPTIONS.md` a `core/src/assumptions.ts`. Každý má výsledek ověření s odkazem na záznam a test, nebo zdůvodnění, proč ověřit nejde (CH32V00x, hardware, který zadavatel nemá: Q-027). Chybějící výsledky doplnit z existujících záznamů, nic nového se neměří. Stejně tak Q-002, Q-008, Q-020, Q-022 v `QUESTIONS.md`.
7. **Benchmark** dnešního modelu do `BENCHMARKS.md` (výchozí bod pro U4).

Na konci: obě desky s `printf_probe` (zpětně přečtený), tovární option bytes ověřené `-i` a zapsané u protokolů. Nic se nesloučí do `f10`, žádný push ani tag.

**Kontroly:**
- úklid etap 5 a 6 mění kód `apps/cli`: `pnpm lint`, `pnpm typecheck`, testy `core` a `apps/cli`;
- na posledním commitu jednou úplné `pnpm test`, `pnpm lint` a `pnpm typecheck` s čistým stromem, výstup uložit.

## Po U3 (U4, až po rozhodnutí o Q1 až Q8)

Podle rozhodnutí: rozšíření modelu (schválené body), import a výměna tabulky (`source: measured`, odkazy na protokoly `final/`), validační test na závěrečných protokolech obou desek (deterministické případy přesně, ostatní v `tolerance`), přepočet testů, které vycházejí z tabulky, benchmark, srovnání v `docs/TIMING.md`. Potom potvrzení zadavatelem (`faze/F7-kalibrace.md`, „Hotovo, když“) a tag `m16`.

## Hotovo, když (U3)

- `calibration/<datum>/final/` obsahuje dva běhy etap 1 až 4 z obou desek a sloučenou tabulku z `--merge`;
- `U3-nalezy.md` má srovnání kusů a běhů, `docs/TIMING.md` srovnání s tabulkou;
- analýza Q1 až Q8 je hotová a předložená zadavateli;
- každý předpoklad má výsledek ověření nebo zdůvodnění;
- etapy 5 a 6 jsou pryč z `emu calibrate` (P26 a), testy, lint a typecheck jsou zelené.
