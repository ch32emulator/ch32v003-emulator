# Fáze F14: Schéma v panelu Board a editor na webu (M35–M37)

> Zdroj pravdy je `ZADANI.md`. Odkazy `§x.y` míří do `ZADANI.md`. **Stav: schváleno zadavatelem 2026-12-29**, rozhodnutí R1 až R5 i upřesnění U1 až U6. **Hotovo a vydáno jako 1.4.0 2026-12-30** (tagy `m35` až `m37`).

**Cíl fáze:** doladit, co už funguje. Panel Source se dá pohodle číst a breakpoint jde dát na každý řádek s kódem. Odpojené okno čipu zůstane tak, jak si ho uživatel nastavil. Panel Board ukáže živé schéma, na které jde klikat. Desku jde nakreslit, spustit a uložit i na webu.

**Hranice (rozhodnutí zadavatele 2026-12-29):**
- **Žádné dokování, MDI ani profily rozložení** a žádná knihovna na ně. Okna umí skládat Windows i Ubuntu a uživatel to zná; stačí odpojit čip do vlastního okna a sbalit panely.
- **Schéma v panelu Board se needituje.** Kreslí se dál jen v editoru, v aplikaci v samostatném okně jako dnes. Přepínač „návrh / běh“ proto není potřeba: v editoru se kreslí, v panelu Board se ovládá.
- Na webu se programy nepřekládají, jen se nahrává hotový ELF.

## Co se stalo (podklad)

Uživatelé si 2026-12-29 stěžovali na prázdné místo a na to, že není poznat, co patří čipu a co celé desce, a chtěli editor na webu. Měření toho dne (dočasně v prohlížeči, kód se neměnil):

| Nález | Příčina |
|---|---|
| V panelu Source mají řádky s kódem 25 px, ostatní 17 px, některé dlouhé 40 px | Značka v okraji má třídu `code` a chytí i styl `.code` celého okénka (`SourcePanel.vue`): odsazení 4 px a `overflow: auto`, u dlouhého řádku i vlastní posuvník. |
| Na některé řádky s kódem nejde dát breakpoint | `overflow: auto` dovolí okraji zmizet: u řádku delšího než okénko se stlačí na šířku 0. V `spi_master_slave.c` to byly řádky 24, 30, 35, 39, 44, 45 a 47. Kód na nich je (řádek 24 = `0x75c`), chyba není v DWARF. |
| Totéž v Disassembly, ale jen v úzkém okně | Prázdný okraj se smí smrštit: při šířce 260 px zmizel u 10 ze 40 řádků, při 552 px u žádného. |
| Odpojené okno se otevírá vždy stejně velké a na výchozím místě | `createWindow` má pevných 900 × 720 a nic neukládá. |
| Sbalení panelů si okna mohou přepsat | Každé okno ukládá celou svou kopii nastavení (`persist` v `stores/settings.ts`), `foldedPanels` je společné. Zjištěno z kódu, nezkoušeno. |

## Rozhodnutí R1 až R5 (schválená 2026-12-29)

| ID | Otázka | Rozhodnutí |
|---|---|---|
| R1 | Co dělá kolečko myši nad schématem? | Dokud uživatel do schématu neklikne, posouvá se okno. Po kliknutí kolečko přibližuje. |
| R2 | Co s dnešními rámečky součástek vedle čipů? | Nahradí je schéma. Karty čipů a textový seznam propojů zůstanou. |
| R3 | Které parametry půjdou měnit? | Ty, které jdou měnit za běhu už dnes: tlačítko včetně podržení, napětí analogového zdroje, dotyková ploška, hodnoty zařízení I2C a SPI. Ostatní (odpor, barva LED, adresa) jen v editoru, protože jejich změna staví desku znovu od času 0. |
| R4 | Jak bude vypadat editor na webu? | Samostatná celostránková stránka, kde se přepíná mezi emulátorem a editorem. Deska se ukládá jako ZIP i s programy, rozdělaná kresba zůstává v prohlížeči. Zdrojové soubory vlastního programu web nepřečte, uživatel uvidí Disassembly. |
| R5 | Doplňky k odpojování čipů | Odpojené okno si pamatuje polohu, velikost a vlastní sbalené panely (sbalení změnilo R6). Všechny panely čipu mají v záhlaví štítek se jménem čipu. |
| R6 | Sbalení při odpojení a návratu (po zkoušce M35, 2026-12-29) | Sbalené panely a volby v nich patří čipu a jdou s ním do okna i zpět. |
| R7 | Web po zkoušce M37 (2026-12-30) | Lekce *Draw your own board* je i na webu, na stránce *Emulator*. Tlačítka editoru jsou i na stránkách lekcí a přejdou tam s deskou lekce. Před zavřením karty s neuloženou kresbou se prohlížeč zeptá. *Force* u výstupů zůstává vidět, ale zašedlé. |

## Upřesnění U1 až U6 (schválená 2026-12-29)

| ID | Otázka | Rozhodnutí |
|---|---|---|
| U1 | Kdy přestane kolečko přibližovat? | Když ukazatel schéma opustí nebo uživatel stiskne Esc. Aktivní schéma má rámeček. Vedle něj jsou tlačítka **+**, **−** a **Fit**, takže přiblížit jde i bez kolečka. |
| U2 | Mají se dráty barvit podle úrovně? | Ano, ale jen když deska stojí. Za běhu mají jednu barvu, u rychlých signálů by úroveň klamala. |
| U3 | Mají se odpojená okna po spuštění sama otevřít? | Ne. Otevírají se tlačítkem *detach* jako dnes a objeví se tam, kde byla naposledy. Poloha se pamatuje podle jména čipu. |
| U4 | Co ukáže deska ze souboru relace? | Relace nemá popis desky pro editor. Schéma se složí z čipů, součástek a sítí, které okno o desce ví, a rozmístí se samo. Když to nepůjde, agent se zeptá v `docs/QUESTIONS.md`. |
| U5 | Štítek čipu i u desky s jedním čipem? | Ne, jen u desky s více čipy, jak to dnes dělá Source. |
| U6 | Otevře ZIP z webu i aplikace? | Přímo ne. ZIP má uvnitř stejné soubory, jaké ukládá aplikace, takže ho stačí rozbalit a otevřít `board.json`. Formát desky se nemění. |

## Co musí platit pořád

- **Výsledek emulace se nezmění.** Ovládání ze schématu posílá stejné příkazy jako dnešní rámečky (`setButton`, `setAnalog`, `setTouch`, `setDeviceValue`) přes deník vstupů. `packages/core` se nemění; kdyby byl potřeba nový údaj, smí přibýt jen prosté čtení.
- **Jedna kresba na třech místech:** editor, panel Board a obrázky na webu (`BoardPicture.vue`) kreslí součástky a dráty stejným kódem. Nová součástka v katalogu se objeví všude bez dalších úprav.
- **Jeden kód pro aplikaci i web** (§12.2). Komponenty nevolají Electron přímo, jen přes rozhraní `emuHost`.
- **Potvrzování a otázka při zahlcení (F13)** platí i se schématem.
- Kotvy lekcí `chip-tab@…`, `component@…` a `push-button@…` zůstanou a ukazují na totéž (§1.2 bod 4). Texty anglicky na jednom místě.
- Nová závislost jen s volnou licencí (MIT, BSD, ISC, Apache-2.0), aby šel emulátor případně prodávat.

## Na co myslet kvůli dalším fázím

- Nové součástky (bzučák, WS2812, enkodér) budou mít ve schématu vlastní ovládání nebo obraz. Ovládání proto patří k typu součástky na jednom místě, ne do větvení po celém panelu.
- Stránka s emulátorem na webu je místo, kam by jednou mohl přijít odkaz na desku nebo překladač. Teď se pro ně nic nepřipravuje, jen se otevření desky drží v jedné funkci.

---

## M35: Source, Disassembly a okna čipů

**Studuj:** `SourcePanel.vue`, `DisasmPanel.vue`, `PanelToggle.vue`, `lib/panel.ts`, `stores/settings.ts`, `main/index.ts`, `docs/UI.md`.

**Úkoly:**
- **Source:** všechny řádky stejně vysoké jako dnešní řádky bez kódu, nic se nezalamuje, dlouhý řádek se posouvá vodorovně s celým okénkem. Okraj s breakpointem a číslo řádku mají pevnou šířku. Zvýraznění aktuálního řádku sahá přes celou šířku i po posunutí.
- **Disassembly:** okraj má pevnou šířku i v úzkém okně.
- **Štítek čipu** ze Source dostanou Console, Disassembly, Registers, Pins, Peripherals a Memory (U5). Jeden sdílený kousek kódu, ne sedm kopií. Panely desky (Board, Logic analyzer, Warnings) ho nemají.
- **Odpojené okno** si pamatuje polohu, velikost, maximalizaci podle jména čipu (U3). Sbalené panely a volby v nich se přenášejí s čipem oběma směry (R6). Když uložené místo není na žádném připojeném monitoru, otevře se na hlavním.
- **Nastavení:** okno ukládá jen to, co změnilo, takže si okna nic nepřepíšou. Starý soubor `emulator-settings.json` se čte dál a hlavní okno po aktualizaci vypadá stejně.

**Hotovo, když:**
- v okně aplikace mají všechny řádky `spi_master_slave.c` stejnou výšku a kliknutí do okraje řádku 24 dá breakpoint na `0x75c`, i v úzkém okně (zkouška ve skutečném okně, `scripts/smoke.mjs`),
- odpojené okno se po zavření i po novém spuštění otevře na stejném místě, stejně velké a panely jsou sbalené tak, jak byly u čipu naposledy, ať v kterémkoli okně,
- test nastavení: dvě okna změní každé něco jiného a obě změny zůstanou,
- zadavatel vyzkoušel na Ubuntu i Windows, včetně odpojení monitoru, pokud ho má.

Na Ubuntu pod Waylandem okno svou polohu nemusí umět zjistit ani nastavit. Vyzkoušet předem; co nepůjde, napsat do `docs/UI.md`, velikost a sbalení musí fungovat vždy.

Tag `m35`.

---

## M36: Živé schéma v panelu Board

**Studuj:** `BoardView.vue`, `components/editor/EditorCanvas.vue` a `PartSymbol.vue`, `src/editor/layout.ts` (`openBoard`), `document.ts` (`viewOf`), `hit.ts` (`extent`), `apps/docs/.vitepress/theme/BoardPicture.vue`, `utility/boardHost.ts` (`boardGet`), `lib/anchors.ts`, `TourOverlay.vue`.

**Rozložení:**

```
┌ Board ───────────────────────────────────────────────────────┐
│ [master] [slave]      │                          [+][−][Fit] │
│ SCK:  master.PC5 ⟷ …  │     schéma desky, vejde se celé,     │
│ MOSI: master.PC6 ⟷ …  │     součástky jdou ovládat           │
│ …                     │                                      │
└══════════════════ dolní okraj jde táhnout ═══════════════════┘
```

**Úkoly:**
- **Společná kresba:** z editoru a z `BoardPicture.vue` vyčlenit kreslení součástek, drátů a uzlů do jedné komponenty. Editor nad ní dál dělá výběr, dráty a schránku.
- **Zdroj kresby:** popis desky, která **běží**, ne rozdělaná kresba v editoru; změny se ukážou až po *Apply to emulator*. Načte se při každé nové desce (`boardReplaced`, změna dílu), bez posílání programů oknu. Deska bez `layout` se rozmístí stejnou funkcí jako v editoru. Týká se to 33 z 34 desek v `docs/boards`.
- **Umístění:** vpravo od karet čipů a propojů; v úzkém okně a na stránkách lekcí pod nimi. Po otevření desky se schéma vejde celé. Výška je podle desky, nejvýš tak velká, aby na okně 1100 × 720 zůstalo vidět ovládání čipu, a jde změnit tažením dolního okraje (pamatuje se). Dvoučipová deska má v měřítku 1 : 1 asi 730 × 310 px.
- **Pohyb:** přiblížení podle R1 a U1 k místu pod ukazatelem, posun tažením za prázdné místo, **Fit** vrátí celek.
- **Živý stav:**
  - LED svítí podle `duty` jako dnes, displej ukazuje obraz, tlačítko a ploška stisk, zdroj své napětí, `i2c-master` a `spi-master` poslední přenos,
  - stojící deska ukazuje úrovně drátů (U2). Plovoucí síť a zkrat se liší i jinak než barvou. Síť, jejíž úroveň okno nezná, zůstane neutrální.
- **Ovládání (R3):**
  - tlačítko a dotyková ploška: stisk po dobu držení myši, vedle značka pro podržení (dnešní *hold*),
  - analogový zdroj a zařízení s hodnotami: kliknutí otevře malý panel u součástky s posuvníkem nebo polem,
  - displej: kliknutí ukáže větší obraz,
  - čip: kliknutí ho vybere jako kliknutí na kartu, vybraný čip je zvýrazněný,
  - ovládat jde i klávesnicí (Tab, mezerník, Enter) a po najetí je vidět, že na součástku jde kliknout. Rezistor, LED ani drát nic nedělají a nevypadají klikací.
- **Dnešní rámečky** součástek zmizí (R2), karty čipů a seznam propojů zůstanou.
- **Lekce a nápověda:** kotvy vedou na součástku ve schématu a zvýraznění sleduje posun i přiblížení. Upravit texty, které mluví o rámečcích (lekce 1, 3 a 7, `reference/parts.md`, `reference/panels.md`, `getting-started.md`), a zkoušky, které součástky v panelu hledají (`smokeEditor.ts`).

**Hotovo, když:**
- každá deska z `docs/boards` a z lekcí ukáže schéma se všemi čipy a součástkami a stejnou kresbu jako editor (test),
- každá součástka, která šla ovládat z rámečku, jde ovládat ze schématu a stav desky je po stejných krocích stejný (test),
- všechny lekce projdou v aplikaci i na webu, včetně zvýraznění,
- posouvání okna kolečkem přes panel Board se nezastaví, dokud se do schématu neklikne,
- deska s 16 čipy a deska `generator-input` nevyvolají otázku z F13 a okno potvrzuje měřitelně stejně rychle jako předtím (čísla do `docs/BENCHMARKS.md`),
- zadavatel vyzkoušel, ve světlém i tmavém tématu.

Tag `m36`.

---

## M37: Emulátor a editor na webu

**Studuj:** `apps/docs/.vitepress/theme/LiveEmulator.vue`, `workerPort.ts`, `emulator.worker.ts`, `stores/editor.ts` (`save`, `restore`, `keptDraft`), `EditorWindow.vue`, `utility/saveBoard.ts`, `utility/boardData.ts`.

Editor v prohlížeči už běží (vývojová stránka `?mock&editor=new`) a *Apply* i worker umí totéž co aplikace. Chybí mu místo na webu, soubory a uchování kresby.

**Úkoly:**
- **Stránka** přes celou šířku okna, bez postranní nabídky, odkaz **Emulator** v horní liště webu. Otevře se s výchozí deskou (jeden čip) nebo s rozdělanou kresbou.
- **Přepínání:** *Edit board…* a *New board* v liště ukážou editor přes celou stránku, *Apply to emulator* se vrátí k emulátoru. Je to jedna stránka s jedním emulátorem. Klávesy a schránka editoru platí, jen když je vidět; emulátor mezitím běží dál jako v aplikaci. Na stránkách lekcí tato tlačítka vedou na stránku *Emulator* (R7), lekce si nechají své pevné rozložení.
- **Uložení (R4):** *Save* stáhne ZIP s `board.json` a složkou `board.firmware`, se stejnými jmény a cestami jako `saveBoardFile`. Totéž udělá *Save board…* v liště emulátoru. Skládání desky a jmen je společné s aplikací, liší se jen zápis.
- **Otevření:** *Open board…* a přetažení na stránku vezmou ZIP, nebo `board.json` spolu s ELF soubory. Chybějící program desku nezastaví, čip zůstane prázdný a okno to řekne, jako v aplikaci.
- **ZIP je cizí vstup:** omezená velikost před i po rozbalení, cesty se jen porovnávají s těmi v `board.json`, vadný soubor je srozumitelná chyba. Musí jít otevřít i ZIP, který uživatel znovu zabalil ve Windows nebo na Linuxu.
- **Rozdělaná kresba** včetně programů a jména se průběžně ukládá v prohlížeči (IndexedDB). Po návratu se nabídne *Continue drawing* / *Start again*. Bez úložiště (anonymní okno) editor funguje dál a při zavření stránky se zeptá.
- **Co stránka říká uživateli:** deska ani program neopouštějí počítač, nic se neposílá na server; zdrojový kód vlastního programu je vidět jen v aplikaci.
- **Návod** *Draw your own board* platí pro aplikaci i web, s odkazem na stránku. Opravit věty, že editor je jen v aplikaci. `CHANGELOG.md`, `docs/UI.md`, `docs/PREDANI.md`.

**Nejdřív vyzkoušet, teprve potom programovat:** jestli na čtení ZIP stačí `DecompressionStream` v prohlížečích, které web podporuje, nebo je potřeba malá knihovna (licence viz výše, velikost do `docs/BENCHMARKS.md`).

**Hotovo, když:**
- na webu jde od prázdné plochy nakreslit čip, LED s rezistorem a tlačítko, nahrát ELF, spustit, stisknout tlačítko a uložit; kroky jsou stejné jako v návodu,
- ZIP uložený na webu se po rozbalení otevře v aplikaci i v `emu run` a běží bit po bitu stejně; stejná deska uložená aplikací a zabalená se otevře na webu (test),
- zavření a nové otevření stránky kresbu i programy vrátí,
- poškozený, příliš velký a cizí ZIP skončí hláškou a stránka běží dál (test),
- stránky lekcí a jejich doba načtení se nezmění,
- zadavatel vyzkoušel sestavený web v Chrome, Firefoxu a na Windows. Na telefonu se stránka musí jen rozumně zobrazit, kreslení se tam nezaručuje.

Tag `m37`.

---

## Pořadí a vydání

M35 → M36 → M37. M35 je malý a jde vydat samostatně. M37 na M36 nezávisí, pořadí se dá na slovo zadavatele otočit. Sloučení do `main`, tagy, nahrání na GitHub a vydání jen na jeho slovo.

## Mimo F14

- Dokování, MDI, profily rozložení a více stejných panelů v jednom okně.
- Zhuštění horní lišty a využití šířky nad 1280 px. Prázdné místo zmenší jen schéma v panelu Board.
- Tlačítko „otevřít v editoru“ u obrázků desek na webu.
- Otevření ZIP přímo v aplikaci, sdílení desky odkazem, překladač v prohlížeči.
- Panel připnutý k času, porovnání běhů, zvuk součástek, 3D.
