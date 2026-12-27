# Fáze F13: Ochrana před zahlcením (M32–M34)

> Zdroj pravdy je `ZADANI.md`. Odkazy `§x.y` míří do `ZADANI.md`. **Stav: schváleno zadavatelem 2026-12-27 včetně R1 až R7** podle sloupce Rozhodnutí. M32 je hotový (verze 1.2.1), M33 je hotový (tag `m33`, do `main` nesloučený), M34 je hotový v kódu a čeká na ruční ověření (Q-048). Pracuje se na větvi `f13-zahlceni`; tag milníku a začátek dalšího jen na slovo zadavatele.

**Cíl fáze:** žádná deska, ani nesmyslně nastavená, neudělá z emulátoru nepoužitelný program. Okno vždycky odpovídá, a když emulace okno přetěžuje, deska se sama pozastaví a uživatel se dozví proč a rozhodne, co dál.

**Hranice:** desky se předem nezakazují ani nekontrolují na „příliš rychlé“ nastavení, kombinací je téměř nekonečně mnoho. Měří se, co se opravdu děje za běhu.

## Co se stalo (podklad)

Zadavatel 2026-12-26 připojil na PD3 generátor 1 kHz místo tlačítka (`lesson_button.elf`). Program vypsal 1000 řádků za sekundu a po 15 s aplikace zatuhla.

- Emulátor (utility proces) byl v pořádku, **zadusilo se okno**: mazání historie konzole mu bralo 93 % času. Tahle chyba je opravená (`e10ef15`), příště to ale může být jiné místo.
- `BoardController.publish()` posílá nejvýš každých 33 ms, ale **bez ohledu na to, jestli okno stíhá**. Zprávy se hromadí ve frontě okna.
- Nepomohlo by ani *Pause*: kliknutí čeká za zprávami z téže fronty.
- Okno přitom **nezamrzlo úplně**. Jednotlivé zprávy trvaly 150 až 450 ms a okno mezi nimi odpovídalo. Hlídat jen „odpovídá / neodpovídá“ proto nestačí.

## Tři vrstvy

1. **Potvrzování:** okno potvrdí, co zpracovalo, a emulátor pošle další dávku až potom. Fronta se nemůže nahromadit, při přetížení se jen méně často překresluje.
2. **Metriky a otázka:** když okno dlouhodobě nestíhá, emulátor desku pozastaví a okno se zeptá, i s příčinou.
3. **Pojistka:** část, která neodpovídá vůbec, se ukončí a spustí znovu.

Části se hlídají navzájem, zvláštní hlídací worker není potřeba:

| Zamrzne | Aplikace (Electron) | Prohlížeč (web) |
|---|---|---|
| okno / stránka | emulátor desku pozastaví; hlavní proces se zeptá a okno může znovu načíst, **deska přežije** | emulátor ve Web Workeru desku pozastaví; zamrzlou stránku ukončí jen prohlížeč |
| emulátor | hlavní proces utility proces ukončí a spustí nový, deska začne od času 0 | stránka worker ukončí (`terminate()`) a spustí nový, deska začne od času 0 |

## Rozhodnutí R1 až R7 (schválená 2026-12-27)

| ID | Otázka | Rozhodnutí |
|---|---|---|
| R1 | Co udělá **Continue**, když okno nestíhá dál? | Na téhle desce se už neptá, dokud se nepostaví znovu (Apply, jiná deska). Jinak by otázka vyskakovala každých pár sekund. Vrstva 1 chrání dál. |
| R2 | Co znamená **Continue with less console output**? | Emulátor pošle oknu nejvýš daný počet znaků za sekundu a vynechané nahradí řádkem `… 950 lines skipped …`. Vynechaný text se nikam neukládá. Program v čipu běží stejně jako předtím. |
| R3 | Dá se hlídání vypnout? | Ano, v nastavení, výchozí je zapnuto. Vypíná se jen otázka (vrstva 2), potvrzování zůstává. |
| R4 | Pozastavit i pomalou desku, která okno nepřetěžuje? | Ne. Deska s mnoha čipy je pomalá oprávněně a poměr k reálnému času je v liště vidět už teď. |
| R5 | Co s připojeným GDB? | Zastaví se jen smyčka desky mezi dávkami, čipy se nezastavují a GDB nic nedostane. Po **Continue** běží dál. |
| R6 | Co po pádu nebo ukončení emulátoru? | Nový proces postaví tutéž desku se stejnými programy, stojí na čase 0. Záznam času je ztracený a okno to řekne. |
| R7 | Neuložená kresba v editoru při zamrznutí okna? | Editor průběžně předává kresbu hlavnímu procesu a po novém načtení okna ji nabídne. Na disk se nezapisuje. |

## Co musí platit pořád

- **Výsledek emulace se nezmění.** Pozastavuje se jen mezi dávkami, stejně jako tlačítkem *Pause*. Hlídání nic nezapisuje do deníku vstupů ani do stavu desky a stejné semínko dá stejný běh.
- **`packages/core` nedostane hodiny ani časovače** (CLAUDE.md, §0). Měří a rozhoduje řidič desky a kód kolem něj v `apps/desktop/src/utility`, čas jen přes `DriverEnv`, aby šlo všechno testovat s falešnými hodinami. Potřebuje-li metrika údaj z `core` (počet změn sítě), smí přibýt jen prosté čtení.
- **Jedna implementace pro aplikaci i web:** vrstvy 1 a 2 patří do `BoardController` / `BoardHost` a do úložišť okna, které používá utility proces i Web Worker.
- **Příkazová řádka a série** (`emu run`, `emu sweep`) se nemění.
- Texty anglicky na jednom místě, prvky otázky mají kotvu `data-tour`.

---

## M32: Potvrzování

> **Stav: hotovo, tag `m32`.** Zadavatel vyzkoušel 2026-12-27 (Q-046) a nechal sloučit do `main` jako verzi 1.2.1. Měření: `docs/BENCHMARKS.md`, popis: `docs/UI.md` „Architektura“.

**Úkoly:**
- **Protokol** (`core/src/protocol/index.ts`): publikace dostane pořadové číslo a okno ji potvrdí, až ji **zpracovalo a překreslilo** (po obnově Vue v další úloze; ne `requestAnimationFrame`, ten na skrytém okně stojí).
- **Každé okno zvlášť** (hlavní, oddělené panely čipů, editor): počítá se podle portu. Pomalé nebo zavřené okno nesmí brzdit ostatní.
- **Dokud potvrzení nepřijde, nic dalšího se neposílá.** Stav desky, čipů, vývodů a upozornění: platí jen nejnovější. Konzole se neztrácí, čeká v omezené vyrovnávací paměti emulátoru; při přetečení se nejstarší část nahradí řádkem o vynechání.
- **Odpovědi na požadavky** (paměť, průběhy, zdroj, editor) a jednorázové události (`boardReplaced`, chyba) jdou vždy a hned.
- Změřit před a po: délku fronty, dobu potvrzení, rychlost běžné desky a desky s 16 čipy. Čísla do `docs/BENCHMARKS.md`.

**Hotovo, když:**
- uměle zpomalené okno (každá zpráva trvá 300 ms) má ve frontě nejvýš jednu publikaci a *Pause* zabere do 1 s,
- deska `generator-input` (1 kHz, 2000 řádků za sekundu) běží 60 s a okno odpovídá,
- běžné desky nejsou měřitelně pomalejší a lekce procházejí beze změny.

Tag `m32`.

---

## M33: Metriky a otázka

> **Stav: hotovo, ručně ověřeno zadavatelem 2026-12-27 na Ubuntu (Q-047).** Popis: `docs/UI.md` „Architektura“, měření: `docs/BENCHMARKS.md` „M33“.

**Úkoly:**
- **Hlavní metrika:** doba od odeslání publikace k potvrzení. Výchozí mez k ověření měřením: přes 500 ms po většinu posledních 3 s. Meze jsou na jednom místě.
- **Kdy se neměří:** okno je skryté nebo minimalizované, deska stojí, probíhá skok v čase, právě se otevřela deska, počítač se probudil ze spánku (skok hodin samotného emulátoru). Chrome na skrytém panelu zpomaluje časovače na jeden za sekundu a po pěti minutách až na jeden za minutu. Bez této výjimky by vznikaly plané poplachy.
- **Příčina:** co desku nejvíc zatěžuje v poslední sekundě: řádky konzole podle čipu, změny sítí podle součástky, nová upozornění. Vypsat nejvýš dvě a jen ty, které jsou opravdu výrazné. Když žádná není, říct to.
- **Otázka v okně** (dialog aplikace, ne systémový): *Your board is too busy for the window*, příčina, tlačítka **Continue**, **Continue with less console output** (jen když je příčinou konzole) a **Leave it paused**. Chování podle R1 až R3 a R5.
- Nápověda: krátký oddíl na webu (`reference/panels.md`), odkaz z otázky. Zmínka u generátoru v `reference/parts.md`.

**Hotovo, když:**
- deska se s uměle zpomaleným oknem pozastaví do 5 s od začátku přetížení a otázka správně jmenuje čip a součástku,
- všechny ukázkové desky a lekce běží v obou rychlostech bez jediné otázky,
- skrytí okna, uspání počítače a zastavení na breakpointu otázku nevyvolají,
- běh s pozastavením a bez něj dá stejný stav desky (test).

Tag `m33`.

---

## M34: Pojistka a ověření

> **Stav: hotovo v kódu, čeká na ruční ověření zadavatelem (Q-048).** Popis: `docs/UI.md` „Pojistka“, výsledky pokusů: `docs/PREDANI.md` „M34“. Ve Windows zatím nevyzkoušeno.

**Úkoly:**
- **Zamrzlé okno (aplikace):** emulátor pozná, že okno nepotvrzuje, desku pozastaví a řekne to hlavnímu procesu. Ten se zeptá systémovým dialogem (**Wait** / **Reload the window**) a okno načte znovu (`forcefullyCrashRenderer()` a `reload()`). Deska, konzole od posledního stavu a kresba editoru (R7) zůstanou.
- **Mrtvý nebo zamrzlý emulátor (aplikace):** hlavní proces hlídá konec procesu i odpovědi. Po otázce ho ukončí, spustí nový a okna připojí (R6). Dnes na neočekávaný konec utility procesu nikdo nereaguje.
- **Web:** stránka totéž dělá s workerem (`terminate()` a nový worker).
- **Ruční ověření zadavatelem** (Windows a Ubuntu, Chrome) do `docs/QUESTIONS.md`. `CHANGELOG.md`, `docs/UI.md`, `docs/PREDANI.md`.

**Nejdřív vyzkoušet, teprve potom programovat** (dokumentace to neříká jistě):
- jestli `utilityProcess.kill()` ukončí proces zaseknutý v nekonečné smyčce, na Linuxu i Windows. Dokumentace mluví o „graceful“ ukončení a okamžitý konec neslibuje,
- kdy přesně Electron pošle `unresponsive`. Dokumentace neuvádí časový limit a je možné, že událost přijde jen po akci uživatele. Proto se na ni nespoléhat a použít hlášení emulátoru,
- jestli editor a hlavní okno běží v jednom procesu. Pokud ano, ukončení jednoho okna shodí i druhé.

**Hotovo, když:**
- nekonečná smyčka vložená do okna i do emulátoru skončí na obou systémech použitelnou aplikací (zkouška ve skutečném okně, `scripts/smoke.mjs`),
- zadavatel potvrdil ruční ověření.

Tag `m34`.

---

## Kde to v kódu je

| Místo | Co tam je teď |
|---|---|
| `apps/desktop/src/utility/controller.ts` | `publish()`, `PUBLISH_PERIOD_MS`, slučování výstupu konzole, `boardState()` |
| `apps/desktop/src/utility/boardDriver.ts` | smyčka desky, `DriverEnv`, řez 8 ms, takže příkaz *Pause* se k emulátoru dostane i při plné rychlosti |
| `apps/desktop/src/utility/index.ts` | porty oken, `broadcast` posílá všem stejně |
| `apps/desktop/src/renderer/src/emuLink.ts`, `stores/emu.ts`, `stores/chips.ts` | příjem zpráv v okně; `ping`/`pong` existuje, používá ho jen smoke test |
| `apps/desktop/src/main/index.ts`, `editorWindow.ts` | okna, spuštění a konec utility procesu |
| `apps/docs/.vitepress/theme/emulator.worker.ts`, `workerPort.ts` | totéž na webu |

**Pasti:**
- `boardState` se posílal i mimo `publish()` (z řidiče, změřeno asi 80× za sekundu). Od M32 je při běhu jen součástí publikace; mimo ni jde jen při spuštění, zastavení a změně rychlosti.
- Podmínky lekcí čtou text konzole. Vynechaný výstup nesmí lekci rozbít.
- Vývojová stránka `?mock` má emulátor i okno v jednom vlákně, tam hlídat nejde.
- Testy pod zátěží překračují 5 s; meze v testech dělat z falešných hodin, ne ze skutečného času.

## Mimo F13

- Okamžité zastavení přes sdílenou paměť (`SharedArrayBuffer`): na webu vyžaduje zvláštní hlavičky serveru (COOP, COEP) a není potřeba, emulátor se k příkazům vrací každých 8 ms.
- Omezení spotřeby paměti záznamu, to už má vlastní rozpočet (§7.1).

**Zdroje:** [Electron webContents](https://www.electronjs.org/docs/latest/api/web-contents), [Electron utilityProcess](https://www.electronjs.org/docs/latest/api/utility-process), [MDN Worker.terminate](https://developer.mozilla.org/en-US/docs/Web/API/Worker/terminate), [MDN crossOriginIsolated](https://developer.mozilla.org/en-US/docs/Web/API/Window/crossOriginIsolated), [Chrome: zpomalení časovačů](https://developer.chrome.com/blog/timer-throttling-in-chrome-88).
