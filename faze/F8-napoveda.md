# Fáze F8: Nápověda pro nové uživatele (M17, M18)

> Zdroj pravdy je `ZADANI.md`. Odkazy `§x.y` míří do `ZADANI.md`. Před začátkem fáze si přečti celé `ZADANI.md`, zejména **§1.1, §1.2, §3, §12, §12.1, §12.2 a §13**.

**Cíl fáze:** nový uživatel se naučí emulátor sám, a to v aplikaci i na webu, nad připravenými příklady. Nápověda nezastará, protože každá lekce je automatický test.

**Pořadí:** F8 se dělá před F7 (§14, M16 čeká na HW). Aktuální milník určuje §14.

## Na co myslet kvůli dalším fázím

- **F9 a F10 změní UI:** přibude díl a pouzdro čipu, porty podle popisu čipu (GPIOB) a varování ERC. Lekce proto odkazují na prvky jen přes kotvy `data-tour` (§1.2 bod 4), ne přes texty nebo pořadí prvků. Podmínky kroků nesmí předpokládat, že čip je CH32V003 nebo že má jen porty A, C a D.
- **M19 zrychlí časovou osu.** Lekce 5 (krok zpět) nesmí testovat konkrétní počet nebo rozestup kontrolních bodů, jen chování (stav po kroku zpět).
- **M24 přidá stránku o kalibraci** a M23 lekci se smíšenou deskou. Formát lekcí a web je musí unést bez změny struktury.
- Texty pro uživatele jsou anglicky a v jednom místě, aby šly přeložit (§1.2 bod 5).

---

## M17: Průvodce v aplikaci a lekce 1–5

**Studuj:** §12, §12.1, §3 (Pinia, MessagePort), `apps/desktop/src/renderer/src/` (komponenty, story `emu.ts`, `chips.ts`, `settings.ts`), `docs/UI.md`, `docs/boards/`, `firmware/`. Inspirace pro uživatelské rozhraní průvodců: běžné knihovny „product tour“ (zvýraznění prvku a popisek). Použití knihovny zvaž a ověř licenci a velikost; jednoduché zvýraznění jde napsat i vlastní.

**Úkoly:**
- **Formát lekce** (verzovaný, validovaný schématem, popsaný v `docs/LESSONS.md`): metadata, deska a firmware, kroky s textem (Markdown), kotvou, podmínkou a referenčním řešením (§12.1).
- **Podmínky:** pevná sada druhů vyhodnocovaná ve storu průvodce nad existujícími událostmi a stavem. Aspoň: čip zastaven (důvod, řádek zdroje nebo symbol), breakpoint na řádku, výstup konzole obsahuje text, počet hran na síti, hodnota pinu, hodnota registru nebo proměnné ze symbolu, deska v minulosti / v přítomnosti, deska běží / stojí, otevřený panel. Kombinace `all` / `any`.
- **Kotvy `data-tour`** na prvcích, které lekce potřebují (Run, Pause, Step, Step back, Continue back, posuvník času, okraj zdrojového kódu pro breakpoint, panely registrů, pinů, konzole, logický analyzátor, výběr profilu a semínka). Seznam kotev zdokumentuj v `docs/LESSONS.md`.
- **Panel Lessons** (§12.1): výběr lekce, postup, „Show me“, „Do it for me“ (referenční řešení kroku), automatický posun po splnění podmínky, uložení postupu do `emulator-settings.json`, vynulování.
- **Galerie příkladů** („Open example“) s deskami z `docs/boards/` a lekcemi.
- **Lekce 1–5** (anglicky):
  1. blink a printf (spuštění, konzole, LED, pauza),
  2. breakpoint, krok, krok přes funkci, registry a paměť (`debug_target`),
  3. tlačítko, EXTI a logický analyzátor,
  4. dva čipy na UARTu (`uart_ping`): zastavení celé desky, stav obou čipů v jednom okamžiku,
  5. krok zpět, Continue back a posuvník času.
- **Testy:** každá lekce projde referenčním řešením a po každém kroku platí jeho podmínka. Test běží nad stejným protokolem jako UI (mock hostitel nebo utility proces). Statický test, že všechny kotvy z lekcí existují v komponentách. Validace formátu všech lekcí.
- Ruční kontrolní seznam pro zadavatele (projít lekce 1–5 v Electronu na Linuxu, srozumitelnost textů, zvýraznění na správném místě, tmavé i světlé téma) do `docs/QUESTIONS.md` jako „čeká na ruční ověření zadavatelem“ (§0 bod 6).

**Hotovo, když:**
- lekce 1–5 projdou automatickým testem na Linuxu i ve Windows (CI),
- průvodce sám pozná splnění kroku a pokračuje; „Do it for me“ krok splní,
- test kotev a validace formátu lekcí jsou zelené,
- `docs/LESSONS.md` popisuje formát, druhy podmínek a kotvy,
- zadavatel ručně potvrdil lekce 1–5.

Tag `m17`.

---

## M18: Dokumentace s živým emulátorem

**Studuj:** §12.2, §3.1 (multiplatformnost, CI), dokumentace VitePress (ověř aktuální stabilní verzi v registru, §3), Web Workers, `mockHost.ts` (jak `core` běží v prohlížeči), dosavadní `docs/*.md` jako zdroj obsahu (překlad do angličtiny a přepis pro uživatele, ne kopie interních poznámek).

**Úkoly:**
- Balíček **`apps/docs`** (VitePress, anglicky): Getting started, Concepts (board, nets, board time and cuts, checkpoints and reverse debugging, profiles and seeds, timing models), Guides (VS Code, PlatformIO, `emu run` / `emu sweep`), Reference (`board.json`, CLI, `monitor` commands, lesson format), Lessons.
- **Živý emulátor:** `core` ve Web Workeru se stejným protokolem jako utility proces; widget s Run/Pause/Step/Step back, konzolí, piny a LED, zdrojovým řádkem a jednou až dvěma sítěmi logického analyzátoru. Znovu použij komponenty a story rendereru, kde to jde. Je-li potřeba je vyčlenit do sdíleného balíčku, předlož návrh dřív, než to uděláš.
- **Lekce na webu** ze stejných dat jako v aplikaci (M17). Na webu bez kotev aplikace: krok ukáže text a podmínku vyhodnotí nad widgetem.
- **Generované výstupy:** výpisy `printf`, periody a počty taktů v textu se generují při sestavení během `core` (deterministicky).
- **Offline v aplikaci:** sestavený web přibalit do Electronu (Help → Documentation), vnější odkazy do systémového prohlížeče. Tlačítko **`?`** u každého panelu otevře příslušnou stránku.
- Skripty v `package.json` multiplatformní (§3.1 bod 4), sestavení webu v CI na Linuxu i ve Windows.
- Nic se nezveřejňuje (hosting určí zadavatel).
- Ruční kontrolní seznam pro zadavatele (projít web, widget v prohlížeči, lekce na webu, `?` z aplikace, offline nápověda) do `docs/QUESTIONS.md`.

**Hotovo, když:**
- `apps/docs` se sestaví v CI bez mrtvých odkazů,
- test: živý emulátor ve Workeru dá pro blink a `uart_ping` stejný výstup konzole a stejné historie sítí jako `core` v Node (stejné semínko),
- lekce 1–5 jdou projít na webu i v aplikaci ze stejných dat,
- každé `?` v aplikaci vede na existující stránku (test),
- velikost sestaveného webu a doba načtení widgetu jsou zapsané v `BENCHMARKS.md`,
- zadavatel ručně potvrdil web a nápovědu v aplikaci.

Tag `m18`.

---

## Po M18

Následuje F9 (`faze/F9-casova-osa-cipy.md`).
