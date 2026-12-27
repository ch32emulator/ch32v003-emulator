# Fáze F12: Editor desky (M28–M31)

> Zdroj pravdy je `ZADANI.md`. Odkazy `§x.y` míří do `ZADANI.md`. **Stav: schváleno zadavatelem 2026-12-25 včetně R1 až R4.** M28 (tag `m28`, pravidla Q-044 schválená 2026-12-25 s K1 (a) a K2 (a)), M29 (tag `m29`), M30 (tag `m30`) a M31 (tag `m31`) jsou hotové; zadavatel ruční ověření potvrdil 2026-12-27 na Ubuntu i Windows (Q-045) a fázi nechal sloučit do `main`. Podklady: `docs/NAVRH-PO-F10.md` (položka E) a rozhodnutí zadavatele níže.

**Cíl fáze:** uživatel si v samostatném okně sestaví desku myší, propojí vývody dráty a hned na ní spustí svůj firmware, bez ruční úpravy JSON.

**Hranice (souhlas zadavatele 2026-12-25):** je to **editor zapojení pro emulátor**. Není to návrh plošných spojů ani simulátor obecné elektroniky: žádné proudy, analogové výpočty, pouzdra součástek pro výrobu ani export pro výrobu.

## Rozhodnutí zadavatele (2026-12-25)

- Editor se otevře **v novém okně**. Vlevo je seznam součástek, ze kterého se přetahují na plochu; uživatel je pak ručně propojí od vývodu k vývodu.
- Z čipů se nabízí jen **CH32V003 s volbou pouzdra**. Další čip musí jít přidat snadno, jakmile bude změřený a zkalibrovaný.
- **Vlastní editor**, ne KiCad. Import z KiCadu případně později.
- **Kopírování a vkládání** jedné součástky (výběr kliknutím) i skupiny (výběr oblastí na ploše), jak je zvykem ve Visiu nebo v editoru formulářů v Delphi.
- Desky se sdílejí **jako soubory**. Sdílení odkazem se teď nedělá.

## Rozhodnuto při schválení (R1 až R4, 2026-12-25)

| ID | Otázka | Rozhodnutí |
|---|---|---|
| R1 | Co se stane s běžící deskou, když ji v editoru změním? | Změny se projeví až tlačítkem **Apply to emulator**. Deska se postaví znovu a běží od času 0, programy v čipech zůstanou (stejně se dnes chová změna dílu, `setPart`). Úprava za běhu by rozbila záznam času a krok zpět. |
| R2 | Musí uživatel zapojit napájení čipu? | Ne. Nezapojené VDD a VSS se berou jako napájené, aby začátečník nenarazil a staré desky fungovaly. Zapojit je jde. |
| R3 | Jak se vybírá oblast? | Stisk tlačítka v jednom rohu, tažení a puštění v protějším, jako ve Visiu a Delphi. Vybere se to, co je **celé uvnitř**. |
| R4 | Bude editor i na webu? | V této fázi jen v aplikaci. Kód editoru ale nesmí záviset na Electronu, aby šel na web přidat později. |

## Formát souboru: dál `board.json`

- Všechno je v **jednom souboru `board.json`**, nová verze formátu **3**. Verze 1 a 2 se čtou dál (§1.2 bod 6). Starší aplikace verzi 3 odmítne srozumitelnou chybou.
- **Zapojení** zůstává v `chips`, `components` a `nets`. Jen podle nich emulátor počítá.
- **Kresba** je v novém nepovinném oddílu `layout`: polohy a natočení, dráty s body ohybu. Na emulaci nemá **žádný vliv**: stejná deska s kresbou a bez ní dá bit po bitu stejný běh a v kontrole souboru relace se kresba neporovnává.

```jsonc
{
  "formatVersion": 3,
  "chips": [{ "id": "chip0", "part": "CH32V003F4P6", "firmware": "blink.elf" }],
  "components": [
    { "id": "led1", "type": "led", "color": "red" },
    { "id": "r1", "type": "resistor", "ohms": 1000 },
    { "id": "gnd1", "type": "gnd" }
  ],
  "nets": [
    { "id": "LED", "pins": ["chip0.PD6", "r1.a"] },
    { "id": "N1", "pins": ["r1.b", "led1.a"] },
    { "id": "N2", "pins": ["led1.k", "gnd1.p"] }
  ],
  "layout": {
    "items": { "chip0": { "x": 10, "y": 8, "rotate": 0 }, "led1": { "x": 30, "y": 8, "rotate": 90 } },
    "wires": [{ "from": "chip0.PD6", "to": "r1.a", "points": [[20, 9], [20, 12]] }]
  }
}
```

- Ukázka je zkrácená (v `layout` chybí část položek). Souřadnice jsou celá čísla v krocích mřížky. Konečný tvar `layout` (přibyly uzly `junctions`) popisuje `docs/BOARD-JSON.md`.
- **Při rozporu platí `nets`** (soubor mohl někdo upravit ručně): chybějící drát editor dokreslí, přebytečný vynechá a řekne to. Deska bez `layout` se rozmístí automaticky, takže editor otevře i všechny dosavadní desky.

## Na co myslet kvůli dalším fázím

- **Nový čip = jen data.** Editor kreslí čip z popisu čipu (`packages`, §5.13). Nikde v editoru nesmí být jméno dílu, počet vývodů ani jméno portu. Nabídka dílů jde přes dosavadní jediné pravidlo (`apps/desktop/src/shared/measured.ts`), takže se změřený čip objeví sám.
- **Nová součástka = jeden záznam v katalogu** (M28) a její model. Okno editoru se kvůli ní nemění.
- **Import z KiCadu** bude vyrábět stejný `board.json` bez `layout`; automatické rozmístění mu proto musí stačit.
- **Web:** stav a logika editoru jsou v TypeScriptu bez Electronu a bez Node.js, soubory a okna za rozhraním.
- **Deska s více čipy** funguje od začátku (§1.2 bod 2).
- Texty anglicky a na jednom místě, prvky pro lekce mají `data-tour` (§1.2 body 4 a 5).

---

## M28: Napájení, zem, rezistor a katalog součástek

Emulátor dnes nezná napájení ani zem jako vodič a chybí obyčejný rezistor. LED má jediný vývod a katodu napevno na zemi, takže LED zapojenou proti napájení (svítí při 0) popsat nejde. Kdo kreslí skutečné zapojení, narazí hned.

**Studuj:** §5.13.3, §6.1, §6.3, §6.4, §6.10, `core/src/components/`, `core/src/nets/`, `core/src/board/boardConfig.ts`, `core/src/board/erc.ts`, `docs/BOARD-JSON.md`, `docs/CAUSAL.md`.

**Úkoly:**
- **Nejdřív krátký návrh** pravidel pro rezistor a dvouvývodové součástky do `docs/QUESTIONS.md` (případy níže, co se nahlásí uživateli); teprve po odsouhlasení kód. Pravidla se vyhodnotí při stavbě desky z `nets`, horká smyčka a plánovač se nemění.
- **`gnd` a `vdd`:** symboly s jedním vývodem, na desce jich smí být libovolně. Jsou to silné budiče 0 a 1, `vdd` má napětí (výchozí 3,3 V). Zkrat výstupu na napájení pak hlásí dosavadní pravidlo (A-016).
- **`resistor`** (`a`, `b`, `ohms`), bez výpočtu proudů. Doporučená pravidla:
  - jeden vývod na `gnd` nebo `vdd`: pull-down nebo pull-up druhé sítě,
  - mezi dvěma signály (rezistor u LED, v lince UARTu): spojí obě sítě,
  - dělič napětí: nepočítá se, upozornění odkáže na analogový zdroj.
- **`led`** s vývody `a` a `k`: svítí, když je anoda v 1 a katoda v 0; jas z historií obou sítí. Dál nic nebudí.
- **`button`** s vývody `a` a `b`, druhý vývod na `gnd` nebo `vdd`. Tlačítko mezi dvěma signály (maticová klávesnice) v této fázi není; hlásí se srozumitelně.
- **Napájecí vývody čipů a zařízení** (displej, EEPROM) jdou zapsat do sítě, ale jsou nepovinné (R2). Zapojené napětí čipu určí jeho `vdd`.
- **Zpětná kompatibilita:** dosavadní zápisy (`pullup`, `pulldown`, LED bez `k`, tlačítko s `to`) platí beze změny významu.
- **Katalog součástek** v `core` jako data: typ, skupina, anglický název a popis, vývody, parametry s druhem, mezemi a výchozí hodnotou. Čte ho kontrola `board.json` i editor. Obrázky patří do aplikace.
- **Formát verze 3** včetně `layout`: kontrola, čtení, uložení, `docs/BOARD-JSON.md` a stránka webu. Každá nová domněnka o chování má záznam v `docs/ASSUMPTIONS.md`.

**Hotovo, když:**
- LED proti zemi i proti napájení, s rezistorem i bez něj, svítí a zhasíná správně; tlačítko s pull-upem z rezistoru dává totéž co dosavadní `pullup`,
- kauzální plánovač = lockstep a snímek → pokračování = obnova → pokračování i s novými součástkami,
- všechny desky z `docs/boards`, lekcí a `examples/vscode` běží bit po bitu stejně jako před změnou,
- test hlídá, že katalog a skutečné součástky mají stejné typy a vývody,
- přidání `layout` nezmění běh a relace se s ním přehraje.

Tag `m28`.

---

## M29: Okno editoru

**Studuj:** §3, §4, §12, `docs/UI.md`, `apps/desktop/src/main/index.ts` (okna panelů), `apps/desktop/src/utility/boardHost.ts` (`setPart`, `saveBoard`), `core/src/protocol/`. Vzor ovládání: editor Wokwi (https://docs.wokwi.com/guides/diagram-editor).

**Nejdřív prototyp (nejvýš jeden větší krok práce):** knihovna **Vue Flow** (MIT; verzi, velikost a stav balíčků `@vue-flow/core` a `@xyflow/vue` ověř v registru). Musí zvládnout pravoúhlé dráty s body ohybu, natočený čip s 20 vývody, výběr oblastí a okno bez přístupu k Node.js. Když nevyhoví, plocha se napíše vlastní v SVG. Výsledek zapiš do `docs/UI.md`. Kód ani obrázky z projektů s licencí GPL, AGPL nebo CC BY-SA se nepřebírají.

**Úkoly:**
- **Okno:** tlačítko *Edit board…* otevře editor s právě otevřenou deskou, *New board* prázdnou s jedním čipem. Jedno okno editoru; zavře se s hlavním oknem a zeptá se na neuložené změny.
- **Seznam vlevo:** skupiny z katalogu, hledání, přetažení na plochu; kliknutí na položku ji vloží doprostřed viditelné části. V seznamu jsou čipy (změřené díly), napájení, rezistor, tlačítko, LED, analogový zdroj, generátor, displeje, zařízení I2C a SPI a další součástky z katalogu.
- **Plocha:** mřížka s přichytáváním, posun, zvětšení kolečkem, „vejít do okna“, natočení po 90°.
- **Čip** vypadá jako pouzdro: vývody ve skutečném pořadí s čísly a názvy, sdružený vývod (SOP8) je jeden bod se všemi názvy. **Pouzdro se mění ve vlastnostech.** Dráty zůstanou u stejných GPIO; které v novém pouzdru chybí, to editor vypíše před potvrzením.
- **Dráty:** kliknutí na vývod, cestou kliknutí pro ohyb, kliknutí na cílový vývod; jde i tažením. Esc ruší. Napojit se jde i na existující drát. Při kreslení se zvýrazní vhodné cíle, po najetí celá síť.
- **Sítě vznikají samy z drátů.** Nová dostane krátké jméno, které jde změnit (ukazuje ho logický analyzátor). Při spojení nebo rozdělení sítí se zachová jméno zadané uživatelem.
- **Vlastnosti vpravo** podle katalogu: jméno, barva, adresa, hodnota; u čipu díl, pouzdro a program (*Open ELF…*). Neplatná hodnota se označí hned u pole.
- **Apply to emulator** (R1), **Save** a **Save as** do `board.json`, včetně programů jako dosud. Uložená deska jde otevřít v aplikaci, `apps/cli` i v projektech pro VS Code. Nastavení, která editor neukazuje (`seed`, `clock`, `variations`, …), zůstanou zachovaná.
- **Vnitřní stavba:** jeden dokument desky a každá změna jako příkaz, který jde vzít zpět. Na tom stojí celé M30, proto od začátku. Stav v Pinia, testy logiky bez okna.

**Hotovo, když:**
- jen myší jde od prázdné plochy sestavit čip, LED s rezistorem a tlačítko, nahrát program, spustit ho a vidět blikat,
- každá deska z `docs/boards` se otevře, uloží a běží stejně jako původní,
- změna pouzdra zachová zapojení GPIO, která nové pouzdro má,
- pokusný záznam nové součástky v katalogu a pokusný popis čipu se v testu objeví v editoru bez změny jeho kódu,
- zkouška okna editoru v Electronu (Linux, `xvfb`) a ostatní testy na obou systémech jsou zelené.

Tag `m29`.

---

## M30: Výběr, schránka a kroky zpět

Chování, které uživatel zná z Visia, Delphi a dalších editorů.

**Úkoly:**
- **Výběr:** kliknutí vybere součástku nebo drát, Shift nebo Ctrl s kliknutím přidá či ubere, tažení od prázdného místa vybere oblast (R3), Ctrl+A všechno, Esc nebo kliknutí do prázdna výběr zruší. Posun plochy je na prostředním tlačítku nebo mezerníku s tažením, aby se s výběrem oblasti nepletl.
- **Kopírování a vkládání** jedné součástky i skupiny: Ctrl+C, Ctrl+X, Ctrl+V, Ctrl+D (zdvojit), totéž v nabídce pravého tlačítka.
  - Kopírují se i **dráty mezi vybranými součástkami**. Dráty vedoucí ven z výběru se nekopírují.
  - Kopie dostanou nová jména (`led1` → `led2`) a vlastní sítě, takže se s originálem nespojí. Vlastnosti a poloha vůči sobě zůstanou.
  - Vkládá se ke kurzoru, jinak s posunem vedle originálu; opakované vložení se nepřekrývá. Vložené je rovnou vybrané, aby šlo přesunout.
  - Kopie čipu si nechá díl i program, ale dostane vlastní port GDB a UID.
  - Schránka je systémová, takže jde vkládat i do jiné desky. Cizí text se tiše přeskočí a obsah se před vložením zkontroluje jako soubor.
- **Skupina naráz:** přesun myší i šipkami, natočení (R), smazání (Delete), zarovnání a rovnoměrné rozmístění. Dráty se při přesunu táhnou s sebou.
- **Zpět a znovu** (Ctrl+Z, Ctrl+Y, Ctrl+Shift+Z) pro každou úpravu včetně vložení, změny vlastností a pouzdra. Tažení je jeden krok. Historie přežije Save i Apply.
- **Zkratky** jsou vypsané v okně (`?`) a neplatí při psaní do pole.

**Hotovo, když:**
- zkopírovaná skupina „tlačítko, rezistor a zem“ funguje na jiném pinu nezávisle na originálu,
- kopírování mezi dvěma deskami funguje, i když mají stejná jména součástek,
- test s náhodnou posloupností úprav (semínko se vypíše) a stejným počtem kroků zpět dá původní dokument, kroky znovu dají konečný; po každém kroku je deska platná.

Tag `m30`.

---

## M31: Kontrola zapojení, návod a ověření

**Úkoly:**
- **Upozornění při kreslení**, přímo u drátu nebo vývodu a v seznamu dole (kliknutí ukáže místo): statická pravidla ERC (§6.10), dále nezapojený vývod, zkrat napájení se zemí, dvě zařízení se stejnou adresou I2C, LED bez rezistoru. Pravidla jsou v `core` v jediné implementaci, každé má zdroj a test. Upozornění nikdy nebrání uložení.
- **Nálezy za běhu** (např. open-drain bez pull-upu) se v otevřeném editoru ukážou u stejného místa, dokud deska v editoru odpovídá té, která běží.
- **Návod na webu** (anglicky): *Draw your own board* krok za krokem s obrázky, odkaz z *Getting started* a tlačítko `?` v editoru. Opravit věty, že aplikace editor nemá.
- **Lekce v aplikaci:** sestavit první desku v editoru, pokud to formát lekcí unese bez velkých změn; jinak návrh do `docs/QUESTIONS.md`.
- `CHANGELOG.md`, `docs/UI.md`, `docs/PREDANI.md`. Vydání nové verze jen na slovo zadavatele.
- **Ruční ověření zadavatelem** (Windows a Ubuntu) do `docs/QUESTIONS.md`: sestavit desku od nuly, kopírování skupiny, změna pouzdra, uložení a otevření, světlé i tmavé téma, větší písmo ve Windows.

**Hotovo, když:**
- úmyslně chybná deska ukáže každé upozornění na správném místě a ukázkové desky neukazují žádné falešné,
- návod projde sestavením webu a začátečník podle něj desku sestaví,
- zadavatel potvrdil ruční ověření na obou systémech.

Tag `m31`.

---

## Mimo F12, na později

- Živý pohled: svítící LED a mačkání tlačítek přímo v nakresleném schématu.
- Editor na webu, import z KiCadu, sdílení odkazem.
- Další součástky (WS2812, RS-485, sedmisegment, bzučák, enkodér, čidlo teploty), maticová klávesnice.
- Vlastní součástky uživatele, podsestavy uložené v knihovně, automatické vedení drátů kolem součástek.
