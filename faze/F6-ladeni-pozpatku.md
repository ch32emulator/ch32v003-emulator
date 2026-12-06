# Fáze F6: Ladění pozpátku a soubor relace (M15)

> Zdroj pravdy je `ZADANI.md`. Odkazy `§x.y` míří do `ZADANI.md`. Před začátkem fáze si přečti celé `ZADANI.md`, zejména **§7 a §10.5**.

**Cíl fáze:** využít determinismus a snímky k ladění pozpátku po celé desce a k přenositelnému souboru relace, který jde přesně přehrát.

---

## M15: Reverse step/continue, soubor relace

**Studuj:** §7.1, §7.4, §10.3 (`bs`/`bc`), §10.5; GDB dokumentace „Reverse Execution“ a pakety `bs`/`bc`; DAP (`supportsStepBack`, `stepBack`, `reverseContinue`).

**Úkoly:**
- **Kontrolní body:** řídké snímky celé desky (čipy + součástky) s konfigurovatelným rozestupem a paměťovým rozpočtem (§7.1). Historie sítí a deník vstupů se čistí v souladu s nejstarším kontrolním bodem.
- **Reverse stepi:** obnova nejbližšího předchozího kontrolního bodu a přehrání desky do řezu těsně před poslední vykonanou instrukcí laděného čipu. Ostatní čipy jsou v řezu stejného okamžiku (§7.2).
- **Reverse continue:** nalezení posledního zásahu breakpointu (libovolného čipu) před aktuálním řezem. Pravidlo pro více zásahů ve stejném okamžiku dodefinuj podle klíče (§6.2) a zdokumentuj.
- GDB stub: `bs`, `bc`, `ReverseStep+;ReverseContinue+` v `qSupported`.
- UI: tlačítka Krok zpět / Pokračovat zpět, posuvník času desky v rozsahu dostupných kontrolních bodů (návrh UX předlož, pokud není jednoznačný).
- **Soubor relace** (§7.4): konfigurace desky (včetně profilu, semínka a variací) + otisky ELF + model časování a otisk tabulky + počáteční snímek + deník vstupů (včetně `load` a změn analogových zdrojů a hodnot zařízení). Verzovaný formát, dokumentace v `docs/`, export a import v UI. Při nesouhlasu otisku ELF srozumitelná chyba.
- VS Code: zjisti, zda Cortex-Debug nebo Native Debug zpřístupní `stepBack`/`reverseContinue` (§10.5). Výsledek a doporučení dalšího postupu zapiš do `docs/` a předlož zadavateli. Nevyvíjej vlastní DAP adaptér bez souhlasu.

**Hotovo, když:**
- test: N× `reverse-stepi` a pak N× `stepi` vrátí identický stav všech čipů, součástek a identické historie sítí,
- test: `reverse-continue` zastaví na posledním zásahu breakpointu před aktuálním okamžikem, i když breakpoint patří jinému čipu,
- `gdb-multiarch` v konzoli ovládá ladění pozpátku nad blink i nad deskou se 2 čipy,
- test: soubor relace exportovaný z běhu se vstupy z UI (tlačítko, text do konzole, analogový zdroj) a přehraný v nové instanci dá identický průběh (historie sítí, výstupy, konečný stav),
- paměťová spotřeba kontrolních bodů při výchozím nastavení je změřená a zapsaná v `BENCHMARKS.md`,
- výsledek zkoumání VS Code a ladění pozpátku je v `docs/`.

Tag `m15`.

---

## Po M15

Následuje F7 (`faze/F7-kalibrace.md`, M16): závěrečné měření na HW zadavatele a ověření předpokladů. Dokud HW není, dělají se F8–F10 (§14, verze 3.0).
