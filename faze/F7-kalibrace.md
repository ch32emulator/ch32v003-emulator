# Fáze F7: Závěrečná kalibrace na skutečném čipu (M16)

> Zdroj pravdy je `ZADANI.md`. Odkazy `§x.y` míří do `ZADANI.md`. Před začátkem fáze si přečti celé `ZADANI.md`, zejména **§5.11** a **§11**.

**Cíl fáze:** uzavřít model časování a předpoklady. Průběžná měření etap 1–3 (§5.11.3, po M1, M6 a M12) už model průběžně upravila; M16 je **závěrečné měření všech etap** na čipu zadavatele, ověření všech předpokladů z `ASSUMPTIONS.md` a srovnání celého modelu s HW.

Měření provádí zadavatel (má CH32V003 a WCH-LinkE). Agent připraví vše ostatní a výsledky zpracuje.

---

## M16: Závěrečné měření, tabulka, ověření předpokladů

**Studuj:** §5.11, §6.8, §11; `docs/CALIBRATION.md`, `docs/TIMING.md`, dosavadní protokoly v `calibration/`.

**Úkoly:**
- Zkontroluj, že `firmware/calibration` pokrývá všechny parametry tabulky (každý parametr má v `docs/TIMING.md` aspoň jedno ID měření) a všechny předpoklady s ověřovacím případem `hwcheck`. Chybějící případy doplň, zvyš verzi firmwaru a přelož `calibration.elf`.
- Aktualizuj `docs/CALIBRATION.md` a zapiš do `docs/QUESTIONS.md` „čeká na závěrečné měření zadavatelem“ (§0 bod 6). Doporuč měřit dvakrát (dva samostatné běhy) a pokud možno na dvou kusech čipu.
- Po dodání protokolů: `scripts/calibration-import.mjs` → `calibration/*.json` a návrh tabulky. Do `docs/TIMING.md` sepiš srovnání (parametr, dosavadní hodnota a její zdroj, změřeno, rozdíl) a rozptyl mezi běhy a kusy.
- Odchylky řeš podle §5.11.4: data importem; jev, který struktura nevyjádří, předlož zadavateli s analýzou a bez souhlasu model nerozšiřuj. Rozptyl bez zjistitelné příčiny ulož jako `tolerance`.
- Po souhlasu zadavatele nahraď tabulku (`source: measured`, odkaz na ID měření a protokol).
- Vyhodnoť `hwcheck`: u každého předpokladu v `ASSUMPTIONS.md` zapiš výsledek ověření. Když HW chování odporuje zvolenému chování emulátoru, zapiš otázku do `QUESTIONS.md` s návrhem změny (nemění se bez souhlasu, protože může změnit výsledky testů).
- Vyhodnoť `HWCHECK.RESET_STATE` (obsah RAM a registrů po zapnutí a po resetu) a upřesni A-027 a výchozí `ramInit`. Rozsahy variací, které jde z měření upřesnit (rozptyl latence přerušení, fáze synchronizátoru, náběh PLL měřený přes SysTick), zapiš jako `tolerance` do tabulky a do A-028.
- Přepočítej očekávané hodnoty testů, které časování odvozují z tabulky (§5.11.5); testy s napevno zapsanými čísly by neměly existovat.
- Benchmark kalibrovaného modelu s novou tabulkou v `BENCHMARKS.md`.

**Hotovo, když:**
- validační test (§5.11.3): emulátor s novou tabulkou spustí `calibration.elf` a výstup odpovídá naměřenému protokolu (deterministické sekvence přesně podle mediánu, ostatní v toleranci uložené u parametru),
- změna kódu modelu nebyla potřeba, nebo zadavatel odsouhlasil rozšíření struktury a to je hotové a otestované,
- `docs/TIMING.md` obsahuje srovnání a odvození všech parametrů,
- `docs/ASSUMPTIONS.md` obsahuje výsledek ověření všech předpokladů s případem `hwcheck`,
- všechny testy jsou zelené s novou tabulkou,
- zadavatel potvrdil výsledek.

Tag `m16`.

---

## Po M16

Před zahájením M17+ předlož zadavateli návrh pořadí a rozsahu (§14): RS-485 (včetně pinu DE), WS2812 a další součástky, most emulovaného UARTu do počítače, modely dalších externích čipů, editace desky v UI, OPA.
