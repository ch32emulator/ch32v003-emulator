# Fáze F15: Další součástky (M38–M40)

> Zdroj pravdy je `ZADANI.md`. Odkazy `§x.y` míří do `ZADANI.md`. **Stav: schváleno zadavatelem 2026-12-30** včetně rozhodnutí R1 až R9. **Hotovo** 2026-12-31: tagy `m38` až `m40`, vydání 1.5.0. Zadavatel vydanou verzi vyzkoušel ve Windows včetně zvuku týž den bez závady. Podklad: `docs/NAVRH-PO-F10.md`, položka F.

**Cíl fáze:** uživatel si na desku přidá barevný pásek, číslicový displej, bzučák, otočný knoflík a teploměr, a vidí je (nebo slyší) pracovat ve schématu. Žádná z těchto součástek nepotřebuje nový hardware ani změnu modelu čipu.

**Hranice:**
- Emulátor dál **nepočítá proudy** (A-059). Přetížený pin, úbytek napětí na dlouhém pásku ani jas podle rezistoru se neřeší.
- Součástka se modeluje tak, jak ji vidí firmware a uživatel, ne jako elektrický obvod.
- Mění se `packages/core` (nové modely) i okno. Model CPU, periferie čipu a plánovače se nemění.

## Co jsem zjistil předem (podklad)

Měřeno 2026-12-30 v Node.js na počítači zadavatele, 300 ms času desky, ELF z `firmware/prebuilt`:

| | `ws2812bdemo` (SPI + DMA, PC6) | `dma_gpio_ws2812` (DMA na GPIO, PD0) |
|---|---|---|
| Doba běhu | 1,8 až 2,7 s | 8,2 až 10,2 s |
| Doba běhu, když signál sleduje součástka (`gate`) | 2,4 až 2,5 s | 10,4 až 10,5 s |
| Kód 0 / kód 1, délka vysoké úrovně | 330 / 1000 ns | 330 / 1000 ns |
| Mezera mezi snímky | 6042 µs | **129 µs** |
| Bitů na snímek | 4560 = **190** LED (program jich má 191) | 3840 = 160 LED |

- **Pomalý je hlavně sám program.** Sledování signálu přidalo podle běhu 0 až 31 %. Tyhle dva příklady poběží pomaleji než skutečný čas i se součástkou, proto ukázková deska dostane vlastní program s krátkým páskem.
- **190 ze 191 LED:** podle zdrojového kódu to vypadá na vlastnost ovladače `ws2812b_dma_spi_led_driver.h` (vypne kruhové DMA dřív, než se odešle poslední připravená část). Ověřit v M38, aby se za tím neschovala chyba emulátoru.
- **Katalog, editor a živé schéma jsou připravené:** nová součástka je záznam v `catalog.ts`, model, tvar v `editor/geometry.ts` a záznam v `lib/liveParts.ts`. Bez tvaru se nakreslí jako obdélník s vývody.
- **Omezení paměti pro historii sítí signál neusekne:** `limitHistory` nechává to, co součástka ještě nepřečetla (`historyNeeds` v `board.ts`).

### Údaje z datasheetů

**WS2812B** se liší podle verze. To je hlavní past pro uživatele:

| | Starší (2013, 2016) | V6 (WS2812B-2020, V1.2) |
|---|---|---|
| T0H | 250 až 550 ns | 220 až 380 ns |
| T1H | 650 (2016: 700) až 950 (1000) ns | 580 až 1000 ns |
| RES (převzetí barev) | **≥ 50 µs** | **> 280 µs** |
| VIH | 0,7 × VDD (při 5 V 3,5 V) | 0,55 × VDD (při 5 V 2,75 V) |

Společné: pořadí G, R, B od nejvyššího bitu, každá LED si vezme prvních 24 bitů a zbytek pošle dál se zpožděním nejvýš 300 ns. Zdroje: [2013](https://www.cl.cam.ac.uk/teaching/1516/ECAD+Arch/files/pcb/WS2812B.pdf), [2016](https://cdn.shopify.com/s/files/1/0174/1800/files/WS2812B-LED-datasheet.pdf), [V6](https://www.tme.com/Document/f57342b0dc3e7d573aa1f8b6b5942fcf/WS2812B-2020-V6_V1.2_EN.pdf).

**DS18B20** se liší podle výrobce. Původní čip je od Dallas (dnes Analog Devices), UMW vyrábí vlastní verzi:

| | Dallas (2002) | UMW (PDF z let 2020 až 2021) |
|---|---|---|
| Reset sběrnice, nejkratší nízká úroveň | **480 µs** | **1 ms** |
| Nejdelší převod pro 9 / 10 / 11 / 12 bitů | 93,75 / 187,5 / 375 / 750 ms | 50 / 100 / 200 / 400 ms (tabulka AC; tabulka 2 téhož PDF uvádí hodnoty jako Dallas) |
| Bajty 6 a 7 paměti čidla | vyhrazené, `0C` a `10` | uživatelské, jdou zapsat (Write Scratchpad bere až 5 bajtů) a uložit |

Společné:
- po zapnutí je v registru teploty **+85 °C**; rozsah −55 až +125 °C, krok 1/16 °C, záporné hodnoty ve dvojkovém doplňku,
- do konce převodu vrací čtení 0,
- přítomnost po 15 až 60 µs, trvá 60 až 240 µs; zápis vzorkuje v okně 15 až 60 µs od začátku slotu; přečtený bit platí 15 µs od začátku slotu,
- rodina `0x28`, 48bitové číslo, CRC X⁸ + X⁵ + X⁴ + 1, stejné příkazy, rezistor asi 5 kΩ k napájení (v zapojeních 4,7 kΩ).

**Past:** knihovna `static_onewire.h` z ch32fun drží reset jen 480 µs. Čidlo od UMW se podle svého datasheetu ozvat nemusí.

Zdroje: [Dallas 2002](https://user-web.icecube.wisc.edu/~kitamura/NK/Datasheets/Dallas_1Wire/DS18B20.pdf), `umw_ds18b20_en.pdf` od zadavatele (www.umw-ic.com; str. 7, 8, 11, 12, 15 a 20). Novější vydání od Analog Devices se nepodařilo stáhnout.

## Rozhodnutí R1 až R9 (schválená 2026-12-30)

| ID | Otázka | Rozhodnutí |
|---|---|---|
| R1 | Pořadí | M38 WS2812, M39 sedmisegment a bzučák, M40 enkodér a DS18B20. Každý milník jde vydat samostatně. |
| R2 | Kdy WS2812 převezme barvy? | Po mezeře **50 µs**, nastavitelné. Když program použije mezeru 50 až 280 µs, pásek svítí a emulátor **jednou upozorní**, že novější LED chtějí přes 280 µs. Kdyby byl výchozí stav 280 µs, příklad `dma_gpio_ws2812` by se ve výchozím nastavení nerozsvítil. |
| R3 | Jak velký pásek? | 1 až 256 LED v jedné součástce, volitelně po řádcích jako matice. Výchozí je 8. Další pásek jde připojit za něj (DOUT). |
| R4 | Bzučák a zvuk | Schéma ukazuje frekvenci. **Zvuk je ve výchozím stavu vypnutý** a zapíná se kliknutím na bzučák. Výška tónu odpovídá času desky, i když emulace běží pomaleji; tón pak trvá déle. |
| R5 | Které čidlo teploty? | **DS18B20** (1-Wire). Čidlo na I2C už nahradí *I2C device* a analogové *Analog source*. |
| R6 | Enkodér a zákmity | Zákmity kontaktů jdou zapnout, výchozí stav je bez nich. Průběh určuje semínko desky, takže se běh dá přesně zopakovat. |
| R7 | Sedmisegment | Dvě součástky: jedna číslice a čtyři číslice s přepínáním. Společná katoda i anoda. |
| R8 | Napájení DS18B20 z datového vodiče | Nepodporuje se. Kontrola zapojení to řekne, když je VDD čidla na zemi. |
| R9 | Který DS18B20 se napodobí? | Původní od Dallas: reset od 480 µs, převod 750 ms při 12 bitech. Když program drží reset kratší než 1 ms, čidlo odpoví a emulátor **jednou upozorní**, že čidla od UMW chtějí aspoň 1 ms. Stejný princip jako R2. |

## Co musí platit pořád

- **Dosavadní desky běží bit po bitu stejně** a jejich rychlost se nezmění. Nová součástka nestojí nic, když na desce není.
- **Kauzální plánovač = lockstep, snímek → pokračování = obnova → pokračování a krok zpět** platí i s každou novou součástkou (§6.4, §7). Má-li součástka výstup, má i popsaný a otestovaný lookahead (`reactionNs`).
- **Stav je v typovaných polích** (§1.2 bod 3), žádný `Math.random()` ani hodiny počítače v `core`.
- **Vstupy od uživatele jdou přes deník** (§7.1). Přednostně dosavadní příkaz `setDeviceValue`. Nový druh vstupu jen když nevyhoví; pak se zvýší verze souboru relace.
- **`board.json` zůstává ve verzi 3**, přibývají jen typy součástek. Starší aplikace desku s neznámou součástkou odmítne srozumitelnou chybou (ověřit na 1.4.0).
- **Všechno o jednom typu na jednom místě:** katalog, tvar a `liveParts.ts`. Žádné větvení podle typu součástky v panelu ani v editoru.
- Funguje to **v aplikaci, v editoru, na webu i v `emu run`**. Texty anglicky na jednom místě (§1.2 bod 5).
- Nezdokumentované nebo zjednodušené chování má záznam v `docs/ASSUMPTIONS.md` a `assumptions.ts` (volná čísla od A-061).

## Co patří ke každé součástce

Bez toho součástka není hotová; první čtyři body hlídají dosavadní testy nebo se do nich doplní:
1. záznam v katalogu a model v `core`, s odkazy na datasheet v komentářích,
2. symbol ve schématu, čitelný ve světlém i tmavém tématu a při otočení, a živý stav nebo ovládání myší i klávesnicí,
3. ukázková deska v `docs/boards`, záznam v `partExamples.ts` a test, že dělá, co slibuje,
4. oddíl v `apps/docs/reference/parts.md`: zapojení, parametry a čím se skutečná součástka liší,
5. kontrola zapojení (`wiring.ts`, `check.ts`): nezapojený nebo obrácený vývod, chybějící rezistor nebo pull-up. Žádné falešné upozornění na ukázkových deskách,
6. testy modelu a test kauzální = lockstep; vlastní firmware má zdroj i předpřeložené ELF.

## Na co myslet kvůli dalším fázím

- **1-Wire** psát tak, aby další zařízení (třeba jiné čidlo nebo paměť) znamenalo jen nové příkazy, ne nový přijímač.
- **Dekodér jednovodičového signálu** WS2812 oddělit od kreslení, aby ho mohl později použít logický analyzátor.
- **Posuvný registr, maticová klávesnice a LCD** jsou možné další součástky. Sedmisegment nesmí předpokládat, že ho budí přímo čip; smí ho budit i jiná součástka.

---

## M38: Pásek a matice WS2812

**Studuj:** datasheety výše, `extralibs/ws2812b_dma_spi_led_driver.h`, `extralibs/ws2812b_simple.h`, `examples/ws2812bdemo`, `examples/dma_gpio_ws2812`, `components/cluster.ts`, `components/spidev.ts` (displej jako vzor součástky, která jen poslouchá), `lib/liveParts.ts`, `docs/CAUSAL.md`.

**Úkoly:**
- **Součástka `ws2812`:** vývody `din`, `dout` (nepovinný), `vdd`, `gnd`; parametry počet LED, počet sloupců (nezadaný = jeden řádek), pořadí v matici (řádky stejným směrem, nebo střídavě), pořadí barev (GRB, RGB), mezera pro převzetí barev (R2).
- **Čtení signálu:** o bitu rozhoduje délka vysoké úrovně. Do 550 ns je to 0 (nejvíc, co dovolí starší verze), od 580 ns 1 (nejméně, co dovolí V6). Délku, kterou nedovoluje žádná verze (550 až 580 ns a pod 220 ns), emulátor nějak přečte a upozorní, že skutečná LED ji může přečíst jinak. Barvy se změní až po mezeře, ne během posílání.
- **Neúplný snímek:** LED, ke kterým data nedošla, drží starou barvu. Bity navíc jdou na `dout`; když `dout` není zapojený, zahodí se a nic nestojí.
- **Obraz:** řada nebo matice barevných bodů, kliknutí ukáže větší obraz s číslem LED a barvou v hexadecimálním zápisu. Do okna jde stav pásku najednou jako u displeje, ne po LED.
- **Program `firmware/ws2812_strip`:** 8 LED, pomalá animace, aby deska běžela co nejblíž skutečnému času. Ukázková deska s ním.
- **Příklady z ch32fun** `ws2812bdemo` a `dma_gpio_ws2812`: zkontrolovat přijaté barvy proti výpočtu v programu, vysvětlit 190 ze 191 LED a doplnit `docs/EXAMPLES.md`.
- **Nápověda** řekne, že skutečný pásek na 5 V může mít s 3,3 V signálem potíže (VIH v tabulce výše). Upozornění kontroly zapojení z toho není.

**Hotovo, když:**
- test přečte z obou příkladů a z vlastního programu přesně ty barvy, které program počítá, a počet LED je vysvětlený,
- změna mezery a délky pulzů na hranicích dá očekávaný výsledek a upozornění (test s generátorem),
- dva pásky za sebou ukážou totéž co jeden dvojnásobný,
- `ws2812bdemo` s páskem 191 LED běží nejvýš o třetinu pomaleji než bez něj a okno se neptá kvůli zahlcení (F13), čísla do `docs/BENCHMARKS.md`,
- zadavatel vyzkoušel v aplikaci i na webu.

Tag `m38`.

---

## M39: Sedmisegment a bzučák

Obě součástky jen čtou sítě jako dnešní LED, nemají vlastní stav.

**Studuj:** `Led` v `components/parts.ts`, `litFraction` v `nets/netset.ts`, `wiring.ts` oddíl 5, `check.ts` (`bareLeds`), A-060, §8.3, `examples/tim1_pwm`, Web Audio API v Electronu, Chrome a Firefoxu.

**Úkoly:**
- **Součástka `seven-segment`:** vývody `a` až `g`, `dp` (nepovinný), `com`; parametry barva a společná katoda / anoda.
- **Součástka `seven-segment-4`:** segmenty společné, `d1` až `d4` vybírají číslici.
- **Svícení** každého segmentu řídí stejné pravidlo jako LED (A-060) včetně jasu, takže přepínané číslice svítí všechny najednou a duchy při špatném přepínání je vidět. Výpočet nesmí pro každý segment znovu procházet celou historii.
- **Kontrola zapojení:** segmenty bez rezistorů (jako `ERC-014`), nezapojený společný vývod, obrácená katoda a anoda. Jedno upozornění na displej, ne osm.
- **Součástka `buzzer`:** vývody `+` a `−` (jména podle vzoru LED), druh pasivní (hraje frekvenci, kterou dostává) nebo aktivní (hraje vlastní tón, když je pod napětím; frekvence je parametr). Schéma ukáže, že hraje, a frekvenci, třeba `440 Hz`.
- **Zvuk** (R4) je jen v okně, které ho zapnulo, a není součástí deníku ani stavu desky. Ztichne, když deska stojí, je v minulosti nebo se zavře. Hlasitost je rozumná hned napoprvé, slyšitelný rozsah je omezený.
- **Programy:** `firmware/seven_segment` (počítadlo na jedné číslici i na čtyřech s přepínáním) a `firmware/buzzer_tones` (stupnice přes PWM časovače). Ukázková deska pro každý typ.
- Skupina *Lights and displays* v katalogu se přejmenuje tak, aby do ní bzučák patřil.

**Hotovo, když:**
- test přečte ze segmentů číslici, kterou program zobrazuje, u společné katody i anody, na jedné i na čtyřech číslicích,
- frekvence bzučáku odpovídá nastavení časovače s chybou do 1 %, i když je emulace pomalá,
- zvuk se bez kliknutí nikdy neozve a po zastavení desky ztichne (zkouška ve skutečném okně),
- čtyřmístný displej s přepínáním nezpomalí publikaci do okna měřitelně víc než displej SSD1306 (čísla do `docs/BENCHMARKS.md`),
- zadavatel vyzkoušel, včetně zvuku na Ubuntu i Windows.

Tag `m39`.

---

## M40: Otočný enkodér a teploměr DS18B20

**Studuj:** `components/cluster.ts` (`postInput`), `components/i2cdev.ts` (`values`, sběrnice s více zařízeními), `random/draw.ts`, `examples/tim2_encoder`, `extralibs/static_onewire.h`, datasheet DS18B20, datasheet běžného enkodéru (např. Alps EC11).

**Úkoly:**
- **Součástka `encoder`:** vývody `a`, `b`, `c` (společný) a `sw` (tlačítko proti `c`, nepovinný). Společný vývod smí být na zemi i na napájení, pravidla jako u tlačítka (Q-044). Parametry: počet hran na jednu západku (4 nebo 2), doba otočení o jednu západku, délka zákmitů (R6).
- **Otáčení** je posloupnost hran v čase desky, ne skok. Rychlé klikání se řadí za sebe a žádná západka se neztratí. Zákmity losuje `draw` s novým účelem (nové číslo, stará se nemění, §6.8).
- **Ovládání ve schématu:** dvě šipky (doleva, doprava), podržení opakuje, stisk knoflíku včetně podržení jako u tlačítka, klávesy šipek a mezerník. Kolečko myši zůstává pro přiblížení schématu (F14, R1).
- **Součástka `ds18b20`:** vývody `dq`, `vdd`, `gnd`; parametry teplota, rozlišení po zapnutí a číslo čidla (výchozí odvozené ze jména součástky, na desce jedinečné). Teplota se mění za běhu posuvníkem ve °C.
- **1-Wire:** reset a přítomnost, čtení a zápis bitů, příkazy Search, Read, Match a Skip ROM, Alarm Search, Convert T, Write, Read a Copy Scratchpad, Recall E² a Read Power Supply. CRC spočítané, první čtení bez převodu dá 85 °C, převod trvá podle rozlišení. Reset podle R9; bajty 6 a 7 jsou vyhrazené jako u Dallas. Víc čidel na jednom vodiči funguje i s hledáním.
- **Časy, které datasheet udává rozmezím** (kdy čidlo vzorkuje, jak dlouho drží 0), mají jmenovitou hodnotu a záznam v předpokladech. `static_onewire.h` čte bit těsně u hranice 15 µs; výsledek zapiš do nápovědy.
- **Kontrola zapojení:** `dq` bez rezistoru k napájení (vnitřní pull-up čipu je na skutečné desce slabý), VDD čidla na zemi (R8), stejné číslo dvou čidel na jednom vodiči.
- **Programy:** enkodér použije hotový `tim2_encoder`, pro druhý způsob (čtení v přerušení) malý vlastní `firmware/encoder_exti`, na kterém je vidět vliv zákmitů. Pro čidlo `firmware/ds18b20_read` nad `static_onewire.h`, s resetem prodlouženým aspoň na 1 ms, aby fungoval i se skutečným čidlem od UMW a ukázková deska nehlásila upozornění R9.
- Skupina *I2C and SPI devices* se přejmenuje, aby do ní 1-Wire patřilo.

**Hotovo, když:**
- otočení o N západek na obě strany změní `CNT` v `tim2_encoder` přesně podle počtu hran,
- se zákmity dá stejné semínko stejný běh a jiné semínko jiný; program bez ošetření zákmitů počítá chybně, časovač v režimu enkodéru správně (nebo je v dokumentaci vysvětleno proč ne),
- `ds18b20_read` vypíše nastavenou teplotu pro −55, −0,5, 0, 25,0625 a 125 °C a najde tři čidla na jednom vodiči,
- reset kratší než 480 µs čidlo ignoruje, 480 µs až 1 ms přijme s jedním upozorněním a od 1 ms bez něj (test),
- posunutí teploty během převodu, krok zpět a obnova snímku uprostřed přenosu dají stejný výsledek jako běh vpřed (test),
- kauzální plánovač = lockstep i s čidlem, které sdílejí dva čipy,
- zadavatel vyzkoušel v aplikaci i na webu.

Tag `m40`.

---

## Pořadí a vydání

M38 → M39 → M40, na sobě nezávisí a pořadí jde otočit. Práce poběží na větvi `f15-soucastky`, `main` zůstane volný pro opravy 1.4.x. Sloučení, tagy, nahrání na GitHub a vydání jen na slovo zadavatele; doporučuji vydat celou fázi jako 1.5.0, M38 jde vydat i dřív.

Testy `core` trvají desítky minut. Během práce běží jen testy dotčených součástek, celá sada před sloučením (`CLAUDE.md`).

## Mimo F15

- RS-485, posuvný registr (74HC595), maticová klávesnice, znakový LCD, serva a motory.
- Další čidla (DHT11/22, BME280) a čidlo teploty jako hotová součástka na I2C.
- Zákmity u obyčejného tlačítka. Dávají smysl, ale mění dosavadní součástku, proto zvlášť.
- Dekodér WS2812 a 1-Wire v logickém analyzátoru.
- Nová lekce v průvodci. Součástky mají ukázky a stránku nápovědy.
- Rozptyl časů součástek v režimu variací (§6.8).
