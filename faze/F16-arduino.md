# Fáze F16: Programy z Arduino IDE (M41–M43)

> Zdroj pravdy je `ZADANI.md`. Odkazy `§x.y` míří do `ZADANI.md`. **Stav: návrh, čeká na schválení zadavatelem** včetně rozhodnutí R1 až R9. Podklad: `docs/NAVRH-PO-F10.md`, položka H, a zkouška z 2026-12-31 (níže).

**Cíl fáze:** kdo píše programy v Arduino IDE, přeloží svůj program pro CH32V003, otevře ho v emulátoru a vidí ho pracovat, včetně výpisů přes `Serial`. Nepotřebuje k tomu desku ani ch32fun.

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

Zkouška 2026-12-31, mimo repozitář: oficiální jádro [openwch/arduino_core_ch32](https://github.com/openwch/arduino_core_ch32), commit `885b01d` (verze 1.0.8), 13 malých skic, profily `dev` a `standalone`. **Přeloženo GCC 12.2** od WCH z PlatformIO. Arduino IDE používá GCC 15.2, to jsem **nezkoušel**, stejně jako samotné Arduino IDE.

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

## Rozhodnutí R1 až R9 (návrh)

| ID | Otázka | Doporučení |
|---|---|---|
| R1 | Pořadí | M41 I2C, M42 sériový monitor, M43 ukázky a návod. Návod až nakonec, aby lidé hned nenarazili na to, co chybí. |
| R2 | Které Arduino jádro? | **Oficiální od WCH**, pevně daná verze. Druhé jádro (AlexanderMandera, postavené na ch32fun) nemá změny od listopadu 2024; neověřuje se a v návodu nebude. |
| R3 | Jak udělat sériový monitor? | **Jako součástku na desce** s vývody `rx` a `tx`, podobně jako převodník USB–UART. Funguje na libovolných pinech (i pro `SoftwareSerial`), mezi víc čipy i pro ch32fun. Špatná rychlost ukáže nesmysly jako ve skutečnosti. |
| R4 | Co když na desce monitor není? | Přidá se **jedním tlačítkem**, samo se nepřipojí (bod 5 výše). Když program zapne USART1 a monitor chybí, panel ho nabídne. |
| R5 | Rychlost monitoru | Výchozí **115200 Bd**, mění se za běhu jako v Arduino IDE. Formát jen 8N1. |
| R6 | Co bude v repozitáři? | Zdroje skic, přeložené `.elf` a skript, který stáhne danou verzi jádra. **Jádro samotné se nekopíruje.** Jeho části jsou pod LGPL 2.1, proto bude u `.elf` napsáno, z čeho vznikly, pod jakou licencí a jak je přeložit znovu. |
| R7 | Nový překlad téže skici | Aplikace si pamatuje otevřený `.elf` a po změně souboru **nabídne nové načtení**, sama ho nenačte. Na webu to nejde, tam se soubor otevře znovu. |
| R8 | Co slíbíme uživatelům? | Seznam **vyzkoušených** příkazů a knihoven a seznam známých omezení. Ne „běží všechno“. Jen CH32V003; CH32V006 až po změření. |
| R9 | Chyby v cizí knihovně | Popíšou se v návodu i s obejitím. Nahlášení autorům jen na slovo zadavatele. |

## Co budu potřebovat od zadavatele

- **M41:** obě desky s CH32V003 a oba WCH-LinkE. Propojit zem, PC1 s PC1, PC2 s PC2 a rezistory 5,1 kΩ z PC1 a PC2 na V desky A (dráty 1, 4, 5 a R1, R2 v `docs/METODIKA-MERENI.md`, oddíl 4). Sonda přepíše program v obou čipech, před nahráním se zeptám. **Nic se nekupuje.**
- **M43:** souhlas se stažením Arduino CLI a překladače od WCH do Ubuntu a jedna zkouška návodu ve skutečném Arduino IDE ve Windows.

## Co musí platit pořád

- **Dosavadní desky běží bit po bitu stejně.** Výjimka je jen I2C po NACK v M41, pokud měření ukáže rozdíl. Zrychlení nesmí změnit ani jednu hranu.
- **Kauzální plánovač = lockstep, snímek → pokračování = obnova → pokračování a krok zpět** platí i s monitorem (§6.4, §7).
- **Text poslaný do čipu jde přes deník** (§7.1). Je to nový druh vstupu, proto se zvýší verze souboru relace (dnes 19) a starší soubor se odmítne srozumitelnou chybou (§1.2 bod 6).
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
- hledání 112 adres trvá nejvýš **15 s** (dnes odhadem 3 až 5 minut). Když to bez změny výsledků nejde, předložím čísla a možnosti a zeptám se,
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
- projde celá sada `core` (mění se deník a soubor relace),
- zadavatel vyzkoušel v aplikaci i na webu.

Tag `m42`.

---

## M43: Ukázky, testy a návod

**Studuj:** `platform.txt` a `boards.txt` Arduino jádra, výchozí volby nabídky *Tools*, `firmware/build.sh`, `partExamples.ts`, `apps/docs/guides/platformio.md`, dohledávání zdrojů (`LayeredSources`).

**Úkoly:**
- **`firmware/arduino/`:** zdroje skic a skript, který přes Arduino CLI stáhne danou verzi jádra i překladače a skici přeloží **stejně jako Arduino IDE**. Předpřeložené `.elf` do `prebuilt/`, licence podle R6. Zkouška výše ukázala, proč nestačí vlastní skript: `tone` a `Servo` závisí na pořadí souborů při sestavení.
- **Skici:** blikání, `Serial` tam i zpět, tlačítko, potenciometr s jasem LED, `tone` na bzučák, `Wire` (hledání adres a paměť 24C02), `SPI`, `Servo`, `SoftwareSerial`, `EEPROM`. Každá je zároveň test přes pravidla `emu run`.
- **Ukázkové desky** se sériovým monitorem pro tři až čtyři z nich, dostupné v aplikaci i na webu.
- **Ladění:** ověřit se symboly (`-g`), že emulátor najde soubor `.ino`, ukáže správné řádky a zastaví na breakpointu. Co nejde, do návodu.
- **Nové načtení** `.elf` podle R7.
- **Návod *Arduino IDE*** na webu: instalace jádra, volby v nabídce *Tools* (LTO, ladicí informace), kde vzít `.elf`, otevření v aplikaci a na webu, zapojení, sériový monitor, seznam vyzkoušeného a omezení podle R8. Postup se ověří ve skutečném IDE, ne z paměti. Odkaz z *Getting started* a z `README.md`.

**Hotovo, když:**
- všechny skici projdou v profilu `dev` i `standalone`, nebo je u nich popsaná příčina a obejití,
- skript na čistém počítači vyrobí `.elf`, se kterými testy projdou,
- změna `.elf` na disku nabídne nové načtení v Ubuntu i Windows,
- zadavatel podle návodu, bez další rady, přeloží ve Windows vlastní skicu a spustí ji v aplikaci i na webu.

Tag `m43`.

---

## Pořadí a vydání

M41 → M42 → M43. Když budou desky k dispozici až později, začne se M42; na M41 nezávisí. M43 potřebuje obojí. Práce poběží na větvi `f16-arduino`, `main` zůstane volný pro opravy 1.5.x. Sloučení, tagy, nahrání na GitHub a vydání jen na slovo zadavatele; doporučuji vydat celou fázi jako **1.6.0**. M42 jde vydat i dřív, hodí se i pro ch32fun.

## Na co myslet kvůli dalším fázím

- **Most UARTu do počítače** (skutečný sériový port nebo TCP, `ZADANI.md` §14 „Po F10“) by použil stejnou součástku. Příjem a vysílání proto oddělit od panelu.
- **Další čipy:** `Serial` je na jiném čipu na jiných pinech. Piny pro tlačítko z R4 patří do popisu čipu, ne do panelu (§1.2 bod 1).

## Mimo F16

- Překlad skic v emulátoru nebo v prohlížeči.
- Tlačítko *Upload* v Arduino IDE, které by nahrálo program rovnou do emulátoru, a ladění z Arduino IDE. Dává smysl, ale až podle zájmu.
- Příjem I2C v režimu slave, `TickTimer`, `WWatchdog` a knihovny třetích stran (displeje, čidla). Do návodu se dostanou, jen když se vyzkouší.
- Kreslení serva jako součástky.
- Jiné rámce než 8N1.
