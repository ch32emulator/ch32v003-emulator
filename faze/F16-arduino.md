# Fáze F16: Programy z Arduino IDE (M41–M44)

> Zdroj pravdy je `ZADANI.md`. Odkazy `§x.y` míří do `ZADANI.md`. **Stav: schváleno zadavatelem 2026-12-31** včetně rozhodnutí R1 až R13, přepsání programu v obou deskách (M41) a stažení překladačů (M43). Podklad: `docs/NAVRH-PO-F10.md`, položka H, a zkouška z 2026-12-31 (níže).

**Cíl fáze:** kdo píše programy v Arduino IDE, přeloží svůj program pro CH32V003, otevře ho v emulátoru a vidí ho pracovat, včetně výpisů přes `Serial`. Nepotřebuje k tomu desku ani ch32fun. Zná-li VS Code, má tam stejné F5 jako u ch32fun; v Arduino IDE mu stačí jedno tlačítko.

**Slovníček:**
- **Arduino IDE** je program do počítače, ve kterém se programy píšou, překládají a nahrávají do čipu.
- **Arduino jádro** (core) je knihovna, díky které příkazy jako `digitalWrite` fungují na určitém čipu. Pro CH32V003 ji vydává výrobce WCH. Pro emulátor je to obdoba ch32fun.
- **Skica** (sketch, soubor `.ino`) je program napsaný pro Arduino.
- **Sériový monitor** je okno Arduino IDE, které ukazuje výpisy programu a umí mu poslat text.

**Hranice:**
- Emulátor spouští hotový `.elf`. **Sám nic nepřekládá** a Arduino IDE nenahrazuje.
- Desky Arduino s jinými čipy (Uno, Nano, ESP32) se neemulují (§1, Mimo rozsah).
- Popis čipu, model CPU a časování se nemění. V čipu se mění jen I2C1, a to podle měření (M41).

## Co jsem zjistil předem (podklad)

Zkouška 2026-12-31, mimo repozitář: oficiální jádro [openwch/arduino_core_ch32](https://github.com/openwch/arduino_core_ch32), commit `885b01d` (verze 1.0.8; ukázky v M43 jsou z vydání 1.0.8, commit `ac5f6d9`), 13 malých skic, profily `dev` a `standalone`. **Přeloženo GCC 12.2** od WCH z PlatformIO. Arduino IDE používá GCC 15.2, to jsem **nezkoušel**, stejně jako samotné Arduino IDE.

| Skica | 48 MHz, `-Os` | Poznámka |
|---|---|---|
| blikání, výpis přes `Serial`, tlačítko s `attachInterrupt`, `analogRead` a `analogWrite` | běží | i s LTO, na 24 a 8 MHz |
| `tone`, `Servo`, `SPI`, `EEPROM`, `IWatchdog` | běží | i s LTO |
| `String` a desetinná čísla | nevejde se do 16 KB | s LTO běží |
| `Wire`: zápis a čtení 24C02, hledání adres | běží | zkoušeno jen v `dev` a na třech adresách; uvázne po neobsazené adrese, viz 1 |
| `SoftwareSerial` | první znaky poškozené | chyba knihovny, viz 3 |

Příjem přes `Serial` zkoušený není.

1. **I2C po neobsazené adrese uvázne.** Když se nikdo neozve, zůstane v `STAR1` příznak `AF`. Knihovna `Wire` ho nemaže. Další zápis dat pak v emulátoru nikdy neskončí: `masterResume` v `peripherals/i2c.ts` při `AF` = 1 nevysílá a knihovna čeká na `TXE` bez časového limitu. Sonda `probe_i2c` příznak před dalším přenosem vždy smazala, takže **chování čipu v tomto případě neznáme** (Q-055). Hledání adres a potom práce s displejem je přitom u Arduina běžná.
2. **Čekání na I2C je velmi pomalé.** 16 ms času desky trvalo 7,2 s, 60 ms trvalo 41 až 49 s (čtyři běhy najednou). Hledání všech adres (asi 0,4 s času desky, na každé prázdné adrese se čeká přes 3 ms) by trvalo odhadem 3 až 5 minut. Blikání běží asi 0,3× skutečného času. Podle prvního profilu tráví čas plánovač a `nextChange`, tedy hledání další změny na sběrnici při každém čtení registru.
3. **`SoftwareSerial` nastaví pin dřív, než zapne hodiny portu.** Zápis se ztratí (na čipu změřeno, `docs/GPIO.md`, „Bez hodin portu se zápisy ztratí“) a linka začne na 0. Stačí `pinMode(tx, OUTPUT)` před `begin()`. Emulátor se tu chová správně.
4. **`Serial` dnes není kde číst.** Jde na USART1 (vysílá PD5, přijímá PD6). Konzole ukazuje jen ladicí výpis ch32fun, UART umí jen logický analyzátor a poslat text do čipu nejde vůbec.
5. **Vstup `Serial` je PD6, na kterém bliká LED** v lekci 1 (`firmware/lesson_blink`). Monitor připojený natrvalo by se s takovým programem přetahoval o vodič.
6. **Ladicí informace jsou v Arduinu ve výchozím stavu vypnuté** (*Debug: None*). Bez nich emulátor program spustí, ale neukáže zdrojový kód.
7. **Automatizace jde napojit na to, co už je.** Aplikace umí příkaz `--board <board.json>`: spustí se, nebo do běžící nahraje nový překlad (`scripts/emulator.mjs`, dnešní F5). Arduino k tomu nabízí:
   - `boards.local.txt` a `platform.local.txt` vedle jádra: přidají vlastní volbu do nabídky *Tools → Upload method* a příkaz, který se při *Upload* spustí s cestou k `.elf` ([popis platformy](https://github.com/arduino/arduino-cli/blob/master/docs/platform-specification.md)),
   - `debug_custom.json` ve složce skici: přepíše nastavení ladění. IDE ladí doplňkem Cortex-Debug, tedy tím, se kterým emulátor funguje ve VS Code ([zdrojový kód](https://github.com/arduino/vscode-arduino-tools/blob/main/src/debug.ts)). Samotné jádro umí jako server zapsat jen `openocd`.

   Oboje je přečtené v dokumentaci a ve zdrojovém kódu, **nevyzkoušené**.
8. **Emulátor na ch32fun nezávisí.** V `packages/core` o něm mluví jen komentáře a jeden popis předpokladu. V okně jsou čtyři místa, viz „Dopady na emulátor“.

## Dopady na emulátor (rozmyšleno předem)

**Žádný přepínač ch32fun / Arduino nebude**, ani globální, ani na desce. Emulátor vykonává instrukce čipu a neví, čím program vznikl. Na jedné desce proto smí být vedle sebe čip s programem z Arduina a čip s programem z ch32fun.

| Část | Co se změní |
|---|---|
| Procesor, časování, paměť, plánovač | nic |
| I2C1 | podle měření čipu, platí pro **všechny** programy (M41) |
| *Console* (ladicí výpis ch32fun) | nic; u programu z Arduina zůstane prázdná a odkáže na sériový monitor |
| *Serial monitor* | nová součástka a panel, pro všechny programy (M42) |
| Panel *Source* | jako první nabídne `.ino`; dnes hledá jen `.c` a `.cpp` a vynechává `ch32fun.c` |
| Hledání zdrojů | k přibaleným souborům ch32fun přibudou zdroje ukázkových skic |
| Skupiny registrů | u `tp` text „not used by ch32fun“ zobecnit |
| *Lessons → Examples* | nový oddíl *Arduino sketches* (R10) |
| Soubor relace | beze změny verze, relace uložené v 1.5.0 se otevřou (upřesněno v M42) |
| `board.json` | beze změny verze, dosavadní desky se otevřou |

**Jak se pozná, že se nic nerozbilo:**
- **Otisk před a po:** než se v M41 sáhne na jádro, uloží se otisk běhu všech desek z `docs/boards` (hrany sítí, výstupy, konečný stav). Po každém milníku musí sedět bit po bitu. Rozdíl smí být jen v I2C po NACK, vysvětlený měřením.
- Celá sada testů, lekce jako testy, `smoke` v okně a kontroly na Ubuntu i Windows před sloučením.
- Práce je na vlastní větvi. `main` a vydaná verze 1.5.0 zůstávají, jak jsou, dokud zadavatel nový stav nevyzkouší a neschválí. Milník, který se nepovede, se prostě nesloučí.

## Rozhodnutí R1 až R13 (schválená 2026-12-31)

| ID | Otázka | Doporučení |
|---|---|---|
| R1 | Pořadí | M41 I2C, M42 sériový monitor, M43 ukázky, návod a F5 ve VS Code, M44 tlačítka v Arduino IDE. Návod až po monitoru, aby lidé hned nenarazili na to, co chybí. |
| R2 | Které Arduino jádro? | **Oficiální od WCH**, pevně daná verze. Druhé jádro (AlexanderMandera, postavené na ch32fun) nemá změny od listopadu 2024; neověřuje se a v návodu nebude. |
| R3 | Jak udělat sériový monitor? | **Jako součástku na desce** s vývody `rx` a `tx`, podobně jako převodník USB–UART. Funguje na libovolných pinech (i pro `SoftwareSerial`), mezi víc čipy i pro ch32fun. Špatná rychlost ukáže nesmysly jako ve skutečnosti. |
| R4 | Co když na desce monitor není? | Přidá se **jedním tlačítkem**, samo se nepřipojí (bod 5 výše). Když program zapne USART1 a monitor chybí, panel ho nabídne. |
| R5 | Rychlost monitoru | Výchozí **115200 Bd**, mění se za běhu jako v Arduino IDE. Formát jen 8N1. |
| R6 | Co bude v repozitáři? | Zdroje skic, přeložené `.elf` a skript, který stáhne danou verzi jádra. **Celé jádro se nekopíruje**, jen soubory, kterými ukázky procházejí a jejichž licence to dovoluje, kvůli panelu *Source* (Q-056). Skript, `.elf` i přibalené soubory jsou ze stejného commitu a commit je u nich napsaný. Části jádra jsou pod LGPL 2.1, proto bude u `.elf` napsáno, z čeho vznikly, pod jakou licencí a jak je přeložit znovu. |
| R7 | Nový překlad téže skici | Aplikace si pamatuje otevřený `.elf` a po změně souboru **nabídne nové načtení**, sama ho nenačte. Na webu to nejde, tam se soubor otevře znovu. |
| R8 | Co slíbíme uživatelům? | Seznam **vyzkoušených** příkazů a knihoven a seznam známých omezení. Ne „běží všechno“. Jen CH32V003; CH32V006 až po změření. |
| R9 | Chyby v cizí knihovně | Popíšou se v návodu i s obejitím. Nahlášení autorům jen na slovo zadavatele. |
| R10 | Jak se v příkladech pozná Arduino? | **Vlastní oddíl** *Arduino sketches* v *Lessons → Examples*, u každého název skici a co uvidíš. Soubory desek mají předponu `arduino-`. Příklady s ch32fun zůstanou, kde jsou. |
| R11 | Kde se bude ladit? | Hlavní cesta je **VS Code** (hotový projekt s F5) a okno emulátoru. Ladění přímo v Arduino IDE se zkusí v M44; když nebude spolehlivé, návod to řekne a zůstane jen *Upload*. |
| R12 | Automatické nahrání z Arduino IDE | Nová volba *Upload method → Emulator*. **Výchozí volby se nemění**, skutečná deska se nahrává jako dosud. Uživatel zkopíruje dva malé soubory vedle jádra; po aktualizaci jádra je musí zkopírovat znovu a návod to řekne. |
| R13 | Nové překladače na počítači zadavatele | Do **samostatné složky mimo projekt**, bez `sudo` a bez zásahu do `PATH`. Dosavadní `riscv64-unknown-elf-gcc` a PlatformIO se nemění a dosavadní `.elf` se nepřekládají znovu. |

## Co budu potřebovat od zadavatele

- **M41:** nic dalšího k zapojení. Obě desky a oba WCH-LinkE jsou připojené a odpovídají (ověřeno 2026-12-31 čtením, bez nahrávání; deska A `e8f1abcd`, deska B `db0dabcd`). Zapojení podle `docs/METODIKA-MERENI.md`, oddíl 4, bez drátu 9 **zůstává celé**: předchozí měření I2C běželo se stejným. Sonda přepíše program v obou čipech, k tomu potřebuji souhlas.
- **M43:** souhlas se stažením do Ubuntu: Arduino CLI (od arduino.cc), jádro CH32 1.0.8 (3 MB), GCC 15.2 od WCH (240 MB) a OpenOCD (2 MB), velikosti před rozbalením. Volné místo je 11 GB.
- **M43 a M44:** jedna zkouška návodu ve skutečném Arduino IDE ve Windows.

## Co musí platit pořád

- **Dosavadní desky běží bit po bitu stejně.** Výjimka je jen I2C po NACK v M41, pokud měření ukáže rozdíl. Zrychlení nesmí změnit ani jednu hranu.
- **Kauzální plánovač = lockstep, snímek → pokračování = obnova → pokračování a krok zpět** platí i s monitorem (§6.4, §7).
- **Text poslaný do čipu jde přes deník** (§7.1). **Upřesněno v M42:** stačí dosavadní druh vstupu `deviceValue`, verze souboru relace zůstává 19 a relace z 1.5.0 jdou dál otevřít.
- **`board.json` zůstává ve verzi 3**, přibývá jen typ součástky.
- Funguje to **v aplikaci, v editoru, na webu i v `emu run`**. Texty anglicky na jednom místě (§1.2 bod 5).
- Zjednodušené nebo nezměřené chování má záznam v `docs/ASSUMPTIONS.md` a `assumptions.ts` (volná čísla od A-065).

---

## M41: I2C po neobsazené adrese a rychlost čekání

**Studuj:** `peripherals/i2c.ts` (`masterResume`, `syncCheck`, líný monitor), `docs/I2C.md`, `docs/CAUSAL.md`, `firmware/probe_i2c`, `firmware/probe_common/link.h`, `docs/PROGRAMATOR.md`, `libraries/Wire/src/utility/twi.c` v Arduino jádru, TRM 13.5 a popis `AF` a `TxE` v 13.11.

**Úkoly:**
- **Sonda** (nový případ, starší obrazy se nemění): master osloví prázdnou adresu, `AF` nechá nastavený, pošle STOP a zapíše data zařízení, které odpovídá. Zaznamená `STAR1`, `STAR2` a hrany. Totéž pro čtení, pro opakovaný START a pro kontrolu se smazaným `AF`. Obě desky, dva běhy, protokol do `calibration/`.
- **Emulátor podle čipu**, řádek po řádku proti protokolu, zapsat do `docs/I2C.md` a uzavřít Q-055.
- **Když čip uvázne také**, chování zůstane a emulátor **jednou upozorní**, že starý příznak `AF` brzdí vysílání a má se smazat. Totéž upozornění platí, dokud měření není.
- **Rychlost:** nejdřív profil, potom oprava. Cílem je, aby čtení stavového registru v čekací smyčce neprocházelo sběrnici znovu, když se na ní do té doby nic změnit nemůže. Scénář *čekání na I2C* přibude do `board.bench.ts`.

**Hotovo, když:**
- test proti protokolu z čipu prochází (bez měření: Q-055 zůstává otevřená, upozornění funguje a milník se tím neblokuje, §5.11.3),
- skica *hledání adres a potom zápis do 24C02* doběhne stejně jako na čipu,
- hledání 112 adres trvá nejvýš **15 s** (dnes odhadem 3 až 5 minut; upřesněno v M41: bez souběžné zátěže asi 100 s, po opravě 4,6 s). Když to bez změny výsledků nejde, předložím čísla a možnosti a zeptám se,
- ostatní scénáře `bench:board` se nezhorší mimo rozptyl, čísla do `docs/BENCHMARKS.md`,
- projde celá sada `core` (mění se periferie čipu).

Tag `m41`.

---

## M42: Sériový monitor

**Studuj:** `components/onewire.ts` a `cluster.ts` (součástka, která poslouchá i budí), `peripherals/usart.ts` (vzorkování přijímače, A-017), `renderer/src/lib/uart.ts` a `uartText` v `apps/cli/src/rules.ts` (dva dosavadní dekodéry), `ConsolePanel.vue`, `lib/liveParts.ts`, `docs/SESSION.md`, F13 (zahlcení).

**Úkoly:**
- **Součástka `serial-monitor`:** vývody `rx` (poslouchá, patří na TX čipu) a `tx` (budí, patří na RX čipu), oba nepovinné, aspoň jeden zapojený. Parametr rychlost. Nezapojené `tx` nic nebudí.
- **Příjem** z hran v čase desky. Chybný stop bit se ukáže jako nečitelný znak, ne jako zmizelý.
- **Vysílání** textu od uživatele: bajty se řadí za sebe a žádný se neztratí. Mezi nimi je klidová úroveň 1.
- **Panel *Serial monitor*:** výpis, řádek k odeslání, konec řádku (nic, LF, CR, CR + LF; výchozí LF), rychlost, *Clear*, volitelně čas desky u řádku. Dlouhý výpis se zkracuje stejně jako v konzoli a nezpomalí okno. Panel má kotvu `data-tour`.
- **Tlačítko a nabídka podle R4:** přidá monitor na PD5 a PD6 vybraného čipu. Když na PD6 už něco je, zapojí jen příjem a řekne to.
- **Nápověda při nesmyslech:** když přichází víc chybných rámců, panel navrhne zkontrolovat rychlost. Nehádá ji.
- **Kontrola zapojení:** prohozené `rx` a `tx` (vysílač proti vysílači).
- **Editor, schéma, ukázková deska, stránka v `reference/parts.md` a testy** jako u součástek z F15 („Co patří ke každé součástce“).
- **Jeden dekodér UART** na jednom místě v `core`, používá ho monitor, logický analyzátor i `emu run`.

**Hotovo, když:**
- `uartdemo` z ch32fun i skica s výpisem ukážou stejný text jako pravidlo `uart:` v `emu run`, při 9600, 115200 a 230400 Bd,
- program, který vrací přijaté znaky, vrátí 1 000 bajtů beze ztráty při 9600 Bd; při 115200 Bd se chová podle možností programu a výsledek je v obou plánovačích stejný,
- krok zpět, obnova snímku uprostřed bajtu a přehrání relace dají stejný výsledek jako běh vpřed (test),
- lekce 1 s připojeným příjmem bliká dál a tlačítko na ní nezpůsobí zkrat na PD6 (test),
- souvislý výpis při 115200 Bd nevyvolá otázku kvůli zahlcení, čísla do `docs/BENCHMARKS.md`,
- projde celá sada `core` (mění se shluky součástek a návrat na kontrolní bod),
- zadavatel vyzkoušel v aplikaci i na webu.

Tag `m42`.

---

## M43: Ukázky, testy, návod a F5 ve VS Code

**Studuj:** `platform.txt` a `boards.txt` Arduino jádra, výchozí volby nabídky *Tools*, `firmware/build.sh`, `partExamples.ts`, `apps/docs/guides/platformio.md`, dohledávání zdrojů (`LayeredSources`).

**Úkoly:**
- **`firmware/arduino/`:** zdroje skic a skript, který přes Arduino CLI stáhne danou verzi jádra i překladače a skici přeloží **stejně jako Arduino IDE**. Předpřeložené `.elf` do `prebuilt/`, licence podle R6. Zkouška výše ukázala, proč nestačí vlastní skript: `tone` a `Servo` závisí na pořadí souborů při sestavení.
- **Skici:** blikání, `Serial` tam i zpět, tlačítko, potenciometr s jasem LED, `tone` na bzučák, `Wire` (hledání adres a paměť 24C02), `SPI`, `Servo`, `SoftwareSerial`, `EEPROM`. Každá je zároveň test přes pravidla `emu run`.
- **Ukázkové desky** se sériovým monitorem pro tři až čtyři z nich, dostupné v aplikaci i na webu.
- **Ladění:** ověřit se symboly (`-g`), že emulátor najde soubor `.ino`, ukáže správné řádky a zastaví na breakpointu. Co nejde, do návodu.
- **Projekt `examples/vscode/arduino`:** skica, `board.json` se sériovým monitorem a F5 jako u ostatních projektů. Překládá Arduino CLI, dál běží dosavadní úloha a stejné způsoby ladění. Jde do balíčku projektů pro nainstalovanou aplikaci.
- **Přibalené zdroje jádra** (Q-056): skript je bere z daného commitu a test hlídá, že odpovídají přeloženým `.elf`. Licence projít soubor po souboru; ovladače periferií od WCH nepřibalovat, u nich panel ukáže strojový kód a vysvětlení.
- **Oddíl *Arduino sketches*** v příkladech (R10) a úpravy panelů podle „Dopady na emulátor“.
- **Nové načtení** `.elf` podle R7.
- **Návod *Arduino IDE*** na webu: instalace jádra, volby v nabídce *Tools* (LTO, ladicí informace), kde vzít `.elf`, otevření v aplikaci a na webu, zapojení, sériový monitor, seznam vyzkoušeného a omezení podle R8. Postup se ověří ve skutečném IDE, ne z paměti. Odkaz z *Getting started* a z `README.md`.

**Hotovo, když:**
- všechny skici projdou v profilu `dev` i `standalone`, nebo je u nich popsaná příčina a obejití,
- skript na čistém počítači vyrobí `.elf`, se kterými testy projdou,
- změna `.elf` na disku nabídne nové načtení v Ubuntu i Windows,
- zadavatel podle návodu, bez další rady, přeloží ve Windows vlastní skicu a spustí ji v aplikaci i na webu.

Tag `m43`.

---

## M44: Tlačítka v Arduino IDE

**Studuj:** `scripts/emulator.mjs`, `main/index.ts` (příkaz `--board`), popis platformy (oddíly *Upload*, *Sketch debugging configuration*, `boards.local.txt`), `vscode-arduino-tools/src/debug.ts`, `docs/GDB.md`.

**Úkoly:**
- **Příkaz `--elf <soubor>`** vedle `--board`: když emulátor neběží, spustí ho s deskou `board.json` ze složky skici, a když tam není, s jedním čipem a sériovým monitorem na PD5 a PD6. Když běží, nahraje do něj nový překlad. Zpráva o výsledku je vidět ve výpisu Arduino IDE.
- **Dva soubory k jádru** (`boards.local.txt`, `platform.local.txt`) pro Linux i Windows, které přidají *Upload method → Emulator* (R12). *Upload* pak skicu přeloží a pustí v emulátoru.
- **Ladění z Arduino IDE:** `debug_custom.json`, které připojí Cortex-Debug na `localhost:3333`. Ověřit breakpoint, krok, proměnné a znovuspuštění s překladačem a GDB od WCH.
- **Návod** doplnit o instalaci, odinstalaci a aktualizaci jádra.

**Hotovo, když:**
- *Upload* v Arduino IDE spustí skicu v emulátoru a druhý *Upload* do něj nahraje změněnou verzi, na Ubuntu i Windows a s cestou s mezerou a diakritikou,
- s původní volbou *WCH-SWD* se nahrává do skutečné desky jako předtím,
- ladění z Arduino IDE funguje, nebo je v návodu napsáno, že ne, a proč,
- zadavatel vyzkoušel ve Windows.

Tag `m44`.

---

## Pořadí a vydání

M41 → M42 → M43 → M44. M42 na M41 nezávisí, ale oba mění `packages/core` a potřebují celou sadu testů, která by navíc zkreslila měření na deskách. Dělají se proto **po sobě**, i kdyby každý běžel ve vlastní relaci. M43 potřebuje obojí, M44 staví na M43. Práce poběží na větvi `f16-arduino`, `main` zůstane volný pro opravy 1.5.x. Sloučení, tagy, nahrání na GitHub a vydání jen na slovo zadavatele; doporučuji vydat celou fázi jako **1.6.0**. M42 jde vydat i dřív, hodí se i pro ch32fun.

## Na co myslet kvůli dalším fázím

- **Most UARTu do počítače** (skutečný sériový port nebo TCP, `ZADANI.md` §14 „Po F10“) by použil stejnou součástku. Příjem a vysílání proto oddělit od panelu.
- **Další čipy:** `Serial` je na jiném čipu na jiných pinech. Piny pro tlačítko z R4 patří do popisu čipu, ne do panelu (§1.2 bod 1).

## Mimo F16

- Překlad skic v emulátoru nebo v prohlížeči.
- Vlastní doplněk do Arduino IDE nebo do jeho správce desek. Stačí dva soubory k jádru (R12).
- Příjem I2C v režimu slave, `TickTimer`, `WWatchdog` a knihovny třetích stran (displeje, čidla). Do návodu se dostanou, jen když se vyzkouší.
- Kreslení serva jako součástky.
- Jiné rámce než 8N1.
