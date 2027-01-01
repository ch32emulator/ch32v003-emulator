# Otázky pro zadavatele (QUESTIONS)

Nejasnosti, které agent nerozhoduje po svém (ZADANI.md §0 bod 4). Formát:

```
### Q-NNN: <název>
- **Stav:** otevřená / zodpovězená / čeká na ruční ověření zadavatelem / čeká na měření zadavatelem
- **Kontext:** …
- **Možnosti:** …
- **Doporučení:** …
- **Blokuje:** část, která na odpovědi závisí
```

Položky „čeká na ruční ověření zadavatelem“ blokují tag milníku, „čeká na měření zadavatelem“ milník neblokuje (ZADANI.md §5.11.3).

## Otevřené otázky

### Q-059: Vyzkoušení tlačítek Upload a Debug v Arduino IDE (M44)
- **Stav:** čeká na ruční ověření zadavatelem; **Upload ve Windows 2027-01-01 funguje** (první nahrání podle výpisu). *Debug* skončil na *Request 2 cancelled on connection close*: chyba v `boards.local.txt` (cesta ke GDB jen pro Linux), opraveno a na Ubuntu zopakováno i ověřeno, ve Windows čeká na nové vyzkoušení s opravenými soubory
- **Kontext:** Na Ubuntu prošlo ve skutečném Arduino IDE 2.3.11 (oddělené nastavení): *Upload* do zavřeného i otevřeného emulátoru, cesta s mezerou a diakritikou, *Debug* se zastavením v `setup()`, krok, breakpoint, restart. Ve Windows nic z toho neběželo.
- **Postup:** podle návodu *Arduino IDE → Upload from the Arduino IDE* (v aplikaci *Help → Documentation*). Je potřeba instalátor `1.6.0-test.2`, starší verze příkaz `--elf` neznají.
  1. Dva soubory do složky desek CH32, v IDE *Tools → Reload Board Data*, *Upload method → Emulator*.
  2. *Upload*: otevře se emulátor a skica běží. Změnit skicu a *Upload* znovu: běží nová.
  3. Nakreslit desku, uložit jako `board.json` do složky skici, emulátor zavřít, *Upload*: otevře se s deskou.
  4. *Debug* podle návodu, tlačítkem v horní liště: zastaví v `setup()`, *Step Over* jde po řádcích.
  5. Kdo má po ruce desku: *Upload method → WCH-SWD* nahrává do čipu jako dřív.
- **Možnosti:** (a) potvrdit; (b) vypsat, co je jinak.
- **Doporučení:** nejdřív Windows, tam je nejvíc nevyzkoušeného.
- **Blokuje:** tag `m44`.

### Q-058: Vyzkoušení Arduino ukázek, návodu a F5 (M43)
- **Stav:** ověřeno zadavatelem 2027-01-01 na Ubuntu, ve Windows 10 i na webu (místní náhled stránky); tag `m43`. **Na Ubuntu** („Všechno funguje“): Arduino IDE 2.3.11, desky CH32, export vlastní skici, *Open ELF…*, nabídka *Load it* a následné úpravy okna (červená nabídka, stálá časová osa, šipky). **Ve Windows ověřeno 2027-01-01** s `1.6.0-test.1`: návod, *Open ELF…*, nabídka *Load it* (kroky 3 až 5, „funguje to v pořádku“). Krok 7 (F5) dvakrát skončil na nenalezeném Arduino CLI (IDE je v `E:\Arduino IDE`), opraveno a **s balíčkem `1.6.0-test.3` ve Windows 10 potvrzeno 2027-01-01** („Funguje to“). **Web** (krok 6): „Web funguje“; kroky 1 a 2 zadavatel výslovně nezmínil
- **Kontext:** Skici, jejich překlad, ladění a celý řetěz F5 (překlad, start aplikace, GDB) prošly na Ubuntu. Skutečné Arduino IDE jsem nezkoušel, stejně jako VS Code s rozšířením Cortex-Debug u tohoto projektu.
- **Postup na Ubuntu** (větev `f16-arduino`, `NO_SANDBOX=1 pnpm dev`):
  1. **Ukázky:** *? Lessons* → *Examples* → *Arduino sketches*, otevřít dvě až tři (třeba *Serial* a *Melody*) a *Run*.
  2. **Zdroják:** *Pause*, panel *Source* ukazuje `.ino` nebo soubor Arduino jádra.
- **Postup ve Windows** podle návodu (`apps/docs/guides/arduino.md`, na webu až po nahrání):
  3. **Arduino IDE:** přidat desky CH32, nastavit *Tools*, napsat nebo otevřít vlastní skicu, uložit ji (*File → Save As…*), *Sketch → Export Compiled Binary*. (Uložení v návodu chybělo, doplněno 2027-01-01 podle zkoušky v Arduino IDE 2.3.11 na Ubuntu.)
  4. **Aplikace:** *Open ELF…*, *Run*, případně *Add serial monitor*.
  5. **Nový překlad:** ve skice něco změnit a znovu exportovat. Aplikace nabídne *Load it*.
  6. **Web:** tentýž `.elf` otevřít na stránce *Emulator*.
  7. **VS Code** (nepovinné): projekt `arduino` z balíčku `1.6.0-test.3`, F5. Arduino CLI si najde sám.
- **Pozor:** nabídka z kroku 5 a panel sériového monitoru nejsou ve vydané verzi 1.5.0. Pro Windows je zkušební instalátor `apps/desktop/dist/ch32v003-emulator-1.6.0-test.1-win-x64.exe` (2027-01-01). Nahradí nainstalovanou 1.5.0 a smaže všechno v její složce. Návod je v aplikaci v *Help → Documentation*. Krok 6 (web) půjde až po nahrání.
- **Možnosti:** (a) potvrdit; (b) vypsat, co je jinak nebo kde návod nestačil.
- **Doporučení:** nejdřív Ubuntu (kroky 1 a 2), Windows potom.
- **Blokuje:** tag `m43`.

### Q-057: Vyzkoušení sériového monitoru (M42)
- **Stav:** ověřeno zadavatelem 2026-12-31 na Ubuntu („Funguje“). Windows a web před vydáním
- **Kontext:** Příjem, vysílání, krok zpět, přehrání a přidání jedním klikem ověřují testy; v prohlížeči prošla ukázka, psaní, špatná rychlost i lekce 1. Skutečnou aplikaci zatím nikdo nezkoušel.
- **Jak spustit:** Ubuntu ve složce projektu, větev `f16-arduino`, `NO_SANDBOX=1 pnpm dev` (starou aplikaci předtím zavřít).
- **Postup:**
  1. **Ukázka:** *? Lessons* → *Examples* → *Serial monitor* → *Open*, *Run*. Pod konzolí je panel *Serial monitor* s textem `Type on or off.`
  2. **Odpověď:** napsat `on` a Enter. Text se vrátí, program odpoví `The LED is on.` a LED ve schématu svítí. `off` ji zhasne.
  3. **Rychlost:** přepnout 115200 na 9600 a něco poslat. Text je nečitelný a panel upozorní, že program vysílá jinou rychlostí. Vrátit 115200, další text je zase v pořádku.
  4. **Čas:** zaškrtnout *time*, před každým řádkem je čas desky.
  5. **Krok zpět:** *Pause*, posuvníkem času o kus zpět: novější text zmizí. *Run*: stejný text se objeví znovu.
  6. **Přidání jedním klikem:** *Lessons* → lekce 1, *Run*, v konzoli *Add serial monitor*. LED bliká dál a monitor napíše, že jen poslouchá (PD6 používá LED).
  7. **Vlastní program** se `Serial` nebo USARTem, pokud nějaký máš: *Open ELF…*, *Run*. Konzole sama nabídne monitor.
  8. **Editor:** *Edit board…* u ukázky, prohodit dráty RX a TX. Dole se objeví `ERC-016`.
- **Možnosti:** (a) potvrdit; (b) vypsat, co je jinak.
- **Doporučení:** (a), pokud vše sedí; potom tag `m42` a M43. Web a Windows stačí před vydáním.
- **Blokuje:** tag `m42`.

### Q-056: Zdrojáky Arduino jádra pro panel Source (M43)
- **Stav:** zodpovězená 2026-12-31: (a), přibalit a **navázat na commit** Arduino jádra na GitHubu (`openwch/arduino_core_ch32`, `ac5f6d99f098bc1183b3d6b2b2a294bbb9bff88a`, vydání 1.0.8; opraveno v M43, dřív tu byl o čtyři commity novější `885b01d`)
- **Kontext:** Vlastní skici uživatele nic nepotřebují: jádro má na disku od Arduino IDE a `.elf` na něj odkazuje. **Přibalené ukázky** ale odkazují na cesty z počítače, kde vznikly. Program v Arduinu tráví většinu času v `delay()` (soubory `wiring_time.c`, `clock.c`), takže *Pause* by skoro vždy skončila v souboru, který panel nenajde. U ch32fun se to řeší kopií v `firmware/vendor/ch32fun`. R6 říká, že se jádro nekopíruje.
- **Zjištěno:** ukázky ze zkoušky procházejí 26 soubory jádra a knihoven (`Wire`, `SPI`, `Servo`, `SoftwareSerial`, `EEPROM`), dohromady asi 275 kB. Většina je pod LGPL 2.1 nebo BSD 3-Clause, u některých licence v hlavičce chybí a `SPI.cpp` se odkazuje na GPL; to se musí projít soubor po souboru. Ovladače periferií od WCH (`ch32v00x_*.c`) mají vlastní podmínku „jen pro mikrokontroléry WCH“.
- **Možnosti:** (a) přibalit jen soubory, kterými ukázky procházejí a jejichž licence to dovoluje, s texty licencí, beze změn a mimo kód emulátoru; (b) nepřibalit nic, u chybějícího souboru ukázat strojový kód a vysvětlení; (c) přibalit celé jádro.
- **Doporučení:** (a). Ovladače od WCH nepřibalovat, tam platí chování z (b). R6 se tím upřesní na „nekopíruje se celé jádro“.
- **Blokuje:** část M43 (ukázky v aplikaci a na webu).

### Q-055: I2C1 po neobsazené adrese, když program nesmaže `AF` (M41)
- **Stav:** zodpovězená měřením 2026-12-31 (možnost a): čip starý `AF` ignoruje, zápis, čtení i opakovaný START proběhnou. Byla to chyba emulátoru, opraveno v M41 ([I2C.md](I2C.md), test `i2c-af.test.ts`)
- **Kontext:** Knihovna `Wire` z Arduino jádra po NACK adresy příznak `AF` v `STAR1` nemaže. Emulátor potom data dalšího přenosu nevyšle (`masterResume` v `peripherals/i2c.ts`) a program uvázne v čekání na `TXE`. TRM (13.11) říká jen, že `AF` maže program nebo `PE` = 0; jestli brzdí další přenos, neuvádí. Sonda `probe_i2c` příznak před dalším přenosem vždy smazala.
- **Možnosti:** (a) změřit na dvou deskách a řídit se čipem; (b) nechat dnešní chování a jen upozornit; (c) bez měření `AF` z minulého přenosu ignorovat.
- **Doporučení:** (a), do té doby (b). Možnost (c) by byla hádání.
- **Blokuje:** opravu I2C v M41, ne milník (§5.11.3).

### Q-054: Vyzkoušení enkodéru a teploměru (M40)
- **Stav:** ověřeno zadavatelem 2026-12-31 na Ubuntu („funguje všechno“). Ve Windows na vydané verzi 1.5.0 vyzkoušeno týž den bez závady
- **Kontext:** Počítání západek, zákmity i celý protokol 1-Wire ověřují testy, v prohlížeči prošlo automaticky otáčení šipkami a čtení obou čidel. Skutečný enkodér ani čidlo nikdo neměřil.
- **Jak spustit:** Ubuntu ve složce projektu, větev `f15-soucastky`, `NO_SANDBOX=1 pnpm dev` (starou aplikaci předtím zavřít).
- **Postup** (*? Lessons* → *Examples*, vždy *Open* a *Run*):
  1. **Rotary encoder:** klikat na šipky pod knoflíkem. Knoflík se otáčí a konzole píše polohu, jedna západka jsou 4. Podržení šipky otáčí dál, jde to i šipkami na klávesnici.
  2. **Zákmity:** ukázka *a rotary encoder whose contacts bounce* dole v seznamu. Otočit o pár západek doprava: počet nesedí, protože program zákmity neošetřuje. Stisk knoflíku počet vynuluje.
  3. **Bez zákmitů:** *Edit board…*, u knoflíku *Bounce of the contacts* na 0, *Apply to emulator*. Počet teď sedí.
  4. **Thermometer DS18B20:** po chvíli se vypíšou dvě teploty, 21.5 a -5. Kliknout na čidlo, posunout teplotu; další výpis ji má.
  5. **Editor:** u teploměru smazat rezistor *pu1*. Dole se objeví `ERC-015`.
  6. **Windows a web:** stačí před vydáním, spolu se zvukem z Q-053.
- **Možnosti:** (a) potvrdit; (b) vypsat, co je jinak.
- **Doporučení:** (a), pokud vše sedí; potom tag `m40`.
- **Blokuje:** tag `m40`.

### Q-053: Vyzkoušení sedmisegmentu a bzučáku (M39)
- **Stav:** ověřeno zadavatelem 2026-12-31 na Ubuntu („všechno funguje“). Zvuk ověřen týž den ve Windows na vydané verzi 1.5.0, v aplikaci i na webu (Ubuntu zadavatele běží v Hyper-V bez zvuku)
- **Kontext:** Číslice a frekvence ověřují testy. V prohlížeči prošlo automaticky, že před kliknutím není žádný zvuk, výška tónu souhlasí s deskou a po *Pause* je ticho. Skutečný zvuk z reproduktoru nikdo neslyšel.
- **Jak spustit:** Ubuntu ve složce projektu, větev `f15-soucastky`, `NO_SANDBOX=1 pnpm dev` (starou aplikaci předtím zavřít).
- **Postup:**
  1. **Jedna číslice:** *? Lessons* → *Examples* → *Seven-segment digit* → *Open*, *Run*. Číslice počítá, tečka svítí u lichých čísel.
  2. **Čtyři číslice:** ukázka *Seven-segment display, 4 digits*. Začíná na 123.4 a poslední číslice rychle přibývá.
  3. **Bzučák:** ukázka *Buzzer*, *Run*. Pod bzučákem se mění frekvence, ale je ticho. Kliknutí na bzučák nebo na *sound* pod ním pustí zvuk: stupnice nahoru a pauza.
  4. **Ticho:** *Pause* zvuk hned vypne, *Run* ho vrátí. Další kliknutí na bzučák ho vypne úplně. Hlasitost má být příjemná hned napoprvé.
  5. **Editor:** *Edit board…* u jedné číslice, *Common terminal* přepnout na *anode*. Dole se objeví upozornění `ERC-010`, že displej nikdy nesvítí.
  6. **Windows:** bzučák a zvuk, stačí na vydané verzi.
- **Možnosti:** (a) potvrdit; (b) vypsat, co je jinak.
- **Doporučení:** (a), pokud vše sedí; potom tag `m39` a M40.
- **Blokuje:** tag `m39`.

### Q-052: Vyzkoušení pásku WS2812 (M38)
- **Stav:** ověřeno zadavatelem 2026-12-31 na Ubuntu („funguje to perfektně“). Ve Windows na vydané verzi 1.5.0 vyzkoušeno týž den bez závady
- **Kontext:** Barvy z obou příkladů ch32fun i z vlastního programu ověřují testy. V prohlížeči prošlo automaticky otevření ukázky, běh a větší obraz ve světlém i tmavém tématu. Skutečný pásek nikdo neměřil.
- **Jak spustit:** Ubuntu ve složce projektu, větev `f15-soucastky`, `NO_SANDBOX=1 pnpm dev` (starou aplikaci předtím zavřít).
- **Postup:**
  1. **Ukázka:** *? Lessons* → *Examples* → *WS2812 strip or matrix* → *Open*, potom *Run*. Po osmi LED běží duha a dvakrát za sekundu času desky přeskočí bílá tečka.
  2. **Větší obraz:** kliknout na pásek. Po najetí na LED je dole její číslo a barva.
  3. **Editor:** *Edit board…*, u pásku změnit *Number of LEDs* na 64, *LEDs in a row* na 8, *Apply to emulator*. Ve schématu je matice 8 × 8, svítí v ní prvních osm LED.
  4. **Druhý pásek:** přidat další *WS2812*, spojit DOUT prvního s DIN druhého a u prvního nastavit 4 LED. Barvy pokračují na druhém pásku.
  5. **Otočení:** pásek v editoru otočit o 90°, LED zůstanou uvnitř.
  6. **Vlastní program**, pokud nějaký s WS2812 máš: *Open ELF…*.
- **Možnosti:** (a) potvrdit; (b) vypsat, co je jinak.
- **Doporučení:** (a), pokud vše sedí; potom tag `m38` a M39.
- **Blokuje:** tag `m38`.

### Q-051: Vyzkoušení emulátoru a editoru na webu (M37)
- **Stav:** zadavatel vyzkoušel 2026-12-30 na Ubuntu i Windows, body 1 až 8 fungují. Podle jeho připomínek přibylo a vyzkoušel to týž den („beru to jako hotový“): lekce *Draw your own board* na webu, tlačítka editoru na stránkách lekcí, šipky u seznamů, dotaz před zavřením karty a zašedlé *force* u výstupů s vysvětlením
- **Kontext:** Celý postup prošel automaticky skutečnou myší v Chrome i Firefoxu na Ubuntu. Safari a Windows nikdo nezkoušel.
- **Jak spustit:** Ubuntu ve složce projektu, větev `f14-schema-web`: `pnpm --filter @ch32v003/docs build`, potom `pnpm --filter @ch32v003/docs preview` a otevřít `http://localhost:4173/emulator` v Chrome i Firefoxu. Po novém sestavení `preview` spustit znovu.
- **Postup:**
  1. **Kreslení podle návodu** *Draw your own board*: *New board*, čip, LED s rezistorem, tlačítko s pull-upem, u čipu *Open ELF…* a `firmware/prebuilt/lesson_button.elf`, *Apply to emulator*, *Run*, stisknout tlačítko ve schématu.
  2. **Přepínání:** *Edit board…*, něco změnit, **‹ Emulator**, znovu *Edit board…*. Změna tam je.
  3. **Uložení:** *Save* v editoru stáhne ZIP. Rozbalit a `board.json` otevřít v aplikaci.
  4. **Otevření:** tentýž ZIP přes *Open board…* a přetažením na stránku. Zkusit i ZIP znovu zabalený ve Windows (pravé tlačítko, *Komprimovat*) nebo na Ubuntu.
  5. **Návrat:** něco nakreslit bez uložení a zavřít kartu, prohlížeč se zeptá. Přesto zavřít a otevřít stránku znovu. Zeptá se a *Continue drawing* kresbu vrátí i s programem.
  6. **Cizí soubor:** přetáhnout na stránku třeba obrázek. Stránka řekne, že to není deska, a jede dál.
  7. **Lekce** na webu vypadají a načítají se jako dřív. *Edit board…* na stránce lekce otevře její desku v editoru na stránce *Emulator*, *? Lessons* → *Draw your own board* projde celou lekci.
  8. **Telefon:** stránka se jen musí rozumně zobrazit, editor jde posouvat do strany.
- **Možnosti:** (a) potvrdit; (b) vypsat, co je jinak.
- **Doporučení:** (a), pokud vše sedí; potom tagy `m35` až `m37` a na slovo sloučení a vydání.
- **Blokuje:** tag `m37`.

### Q-050: Vyzkoušení živého schématu (M36)
- **Stav:** na Ubuntu ověřeno zadavatelem 2026-12-29 („je to v pořádku“). ve Windows na vydané verzi 1.4.0 ověřeno zadavatelem 2026-12-30 bez závady
- **Kontext:** Ve skutečném okně to na Linuxu prošlo automaticky (`smoke`): stisk, hold, klávesnice, kolečko až po kliknutí, posun, Fit, výška, úrovně drátů. Ve Windows to nikdo nezkoušel.
- **Jak spustit:** Ubuntu ve složce projektu, větev `f14-schema-web`, `NO_SANDBOX=1 pnpm dev` (starou aplikaci předtím zavřít), potom *Open board…* a deska z `docs/boards`.
- **Postup:**
  1. **`button-two-leds.json`:** *Run*, stisknout tlačítko ve schématu myší i přes *hold*. LED se střídají.
  2. **Kolečko:** nad schématem posouvá okno, po kliknutí přibližuje, po Esc nebo odjetí myší zase posouvá. **+**, **−**, **Fit**, tažení za prázdné místo.
  3. **Výška:** zatáhnout za dolní okraj, zavřít a spustit aplikaci, výška zůstane. Dvojklik na okraj ji vrátí.
  4. **`spi-master-slave.json`:** *Run*, *Pause*: dráty mají barvu podle úrovně. Kliknutí na čip `slave` ukáže jeho panely.
  5. **`adc-pot.json`, `i2c-sensor.json`, `i2c-oled.json`:** kliknutí na zdroj, senzor a displej otevře posuvník, pole a větší obraz.
  6. **Lekce 1, 3 a 7** včetně zvýraznění součástky, světlé i tmavé téma.
  7. **Editor:** kreslí se v něm jako dřív, po *Apply to emulator* se změní i schéma v panelu Board.
- **Možnosti:** (a) potvrdit; (b) vypsat, co je jinak.
- **Doporučení:** (a), pokud vše sedí; potom tag `m36`.
- **Blokuje:** tag `m36`.

### Q-049: Vyzkoušení panelů a oken čipů (M35)
- **Stav:** na Ubuntu ověřeno zadavatelem 2026-12-29 („funguje to dobře“). ve Windows na vydané verzi 1.4.0 ověřeno zadavatelem 2026-12-30 bez závady. Přání ze zkoušky, aby se sbalení přenášelo s čipem mezi okny, je hotové (R6) a zadavatel ho ještě neviděl
- **Kontext:** Ve skutečném okně to na Linuxu prošlo automaticky (`smoke`): pod X11 včetně polohy, pod Waylandem velikost, maximalizace a sbalené panely. Ve Windows to nikdo nezkoušel.
- **Jak spustit:** Ubuntu ve složce projektu, větev `f14-schema-web`, `NO_SANDBOX=1 pnpm dev`, potom *Open board…* a `docs/boards/spi-master-slave.json`.
- **Postup:**
  1. **Source:** čip `master`, soubor `spi_master_slave.c`. Řádky jsou stejně vysoké, na řádku 24 jde dát breakpoint, i v zúženém okně. Po *Run* na něm čip zastaví.
  2. **Štítek:** všech sedm panelů čipu má v záhlaví *chip master*, po kliknutí na `slave` *chip slave*. U desky s jedním čipem štítek není.
  3. **Okno čipu:** *detach*, změnit velikost, něco sbalit, zavřít a znovu *detach*. Okno je stejně velké a stejně sbalené. Po zavření jsou panely čipu stejně sbalené i v hlavním okně, a co se sbalí tam, je po *detach* sbalené v okně. Přenese se i soubor v Source, adresa v Memory a vybraná periferie. Totéž po zavření a novém spuštění aplikace. Zkusit i maximalizované okno.
  4. **Windows:** body 1 až 3 a navíc okno musí být na stejném místě. Pokud máš dva monitory: okno nechat na druhém, monitor odpojit a dát *detach*, okno se otevře na hlavním. Když mají monitory různé měřítko, podívat se, jestli okno při každém otevření neroste nebo se nezmenšuje.
- **Možnosti:** (a) potvrdit; (b) vypsat, co je jinak.
- **Doporučení:** (a), pokud vše sedí; potom tag `m35`.
- **Blokuje:** tag `m35`.

### Q-048: Vyzkoušení pojistky (M34)
- **Stav:** zodpovězená: (a), ručně ověřeno zadavatelem 2026-12-27 na Ubuntu v aplikaci i na webu; čtyři body k potvrzení potvrdil. Instalátor 1.3.0 ve Windows zadavatel vyzkoušel 2026-12-28 („funguje“)
- **Kontext:** Ve skutečném okně na Ubuntu to prošlo automaticky (`smoke`, [BENCHMARKS.md](BENCHMARKS.md) „M34“) a na sestaveném webu také. Ve Windows to nikdo nezkoušel; CI tam `smoke` pustí po nahrání větve na GitHub (na slovo zadavatele).
- **Jak spustit:** Ubuntu ve složce projektu, větev `f13-zahlceni`, `NO_SANDBOX=1 pnpm dev`.
- **Postup:**
  1. **Zamrzlé okno:** otevřít ukázku, *Run*, počkat na výpis v konzoli, *Pause*. *View → Toggle Developer Tools → Console*, napsat `for(;;);` a Enter. Asi za 10 s se aplikace zeptá *The window does not answer*. **Wait**: zeptá se znovu asi za půl minuty. **Reload the window**: okno se načte, deska stojí na stejném čase a konzole má výpis.
  2. **Běžící deska:** totéž bez *Pause*. Po načtení je deska pozastavená s otázkou z M33 a po *Continue* běží dál.
  3. **Editor:** *Edit board…*, něco přidat a neuložit, v okně editoru totéž `for(;;);`. Po načtení je kresba zpátky i s *not saved* a hlavní okno mezitím funguje.
  4. **Zamrzlý emulátor:** v druhém terminálu `pkill -STOP -f 'NodeService.*@ch32v003/desktop'`. Asi za 10 s přijde otázka *The emulator does not answer*. **Restart the emulator**: do 3 s stojí tatáž deska na čase 0 a jde spustit.
  5. **Otázka se zavře sama:** znovu `pkill -STOP …`, počkat na otázku a dát `pkill -CONT -f 'NodeService.*@ch32v003/desktop'`.
  6. **Ukončený emulátor:** `pkill -KILL -f 'NodeService.*@ch32v003/desktop'`. Deska se postaví znovu hned, bez otázky, a lišta to řekne.
  7. **Web v Chromu:** `pnpm --filter @ch32v003/docs preview`, stránka lekce, *Run*. V DevTools → *Console* přepnout z *top* na `emulator.worker` a napsat `for(;;);`. Za 10 s se stránka zeptá, *Restart the emulator* postaví desku znovu.
  8. **Běžné používání:** otázka nesmí přijít sama, ani po minimalizaci okna nebo uspání počítače.
  9. **Windows:** body 1 až 3 stejně; emulátor zastavit v Sledování prostředků (*resmon* → *Pozastavit proces*, ten s deskou) nebo ukončit ve Správci úloh.
- **K potvrzení, fáze to neříká výslovně:**
  - Kresba editoru se po načtení okna otevře sama a řekne to. Fáze píše „nabídne“; další otázka by jen zdržovala.
  - Emulátor, který sám skončí, se spustí hned bez otázky. Ptá se jen ten, který neodpovídá.
  - S vypnutým *Ask when the board is too busy* se deska při zamrzlém okně nepozastaví, běží dál (R3).
  - Navíc: nově odtržený panel čipu ukáže poslední výpis konzole, dřív začínal prázdný.
- **Možnosti:** (a) potvrdit; (b) vypsat, co je jinak.
- **Doporučení:** (a), pokud vše sedí; potom tag `m34` a sloučení celé F13.
- **Blokuje:** tag `m34`.

### Q-047: Vyzkoušení otázky při zahlcení okna (M33)
- **Stav:** zodpovězená: (a), ručně ověřeno zadavatelem 2026-12-27 na Ubuntu; body 3, 4 a 8 po opravách („prošlo“). K bodům k potvrzení neměl výhrady. Instalátor 1.3.0 ve Windows zadavatel vyzkoušel 2026-12-28 („funguje“)
- **Kontext:** Kritéria M33 jsou splněná v testech a ve skutečném okně na Ubuntu ([BENCHMARKS.md](BENCHMARKS.md) „M33“). Běžné okno desku nezahltí, pro zkoušku se proto zpomalí ručně. Na sestaveném webu otázka přišla také (automatická zkouška v čistém okně Chromia). Ve Windows to nikdo nezkoušel.
- **Jak spustit:** Ubuntu ve složce projektu, větev `f13-zahlceni`, `NO_SANDBOX=1 pnpm dev`.
- **Postup:**
  1. **Otázka:** *? Lessons → Examples → More boards → generator-input*, *Run*. Potom *View → Toggle Developer Tools → Performance*, *CPU* na 20× zpomalení. Do 5 s se deska pozastaví a otázka jmenuje generátor `gen` a čip `chip0`.
  2. **Leave it paused:** deska stojí a čip jde krokovat (*Step*). Po *Run* se okno zeptá znovu.
  3. **Continue with less console output:** deska běží dál, v konzoli jsou řádky `… lines skipped …` a otázka už nepřijde. Potom ukázku otevřít znovu, dát *Run* a zaškrtnout *show all* v konzoli: otázka přijde zase, a to po každém otevření. (Bez *show all* je 20× na hraně: okno se po prvním běhu zrychlí a začne stíhat.)
  4. **What can I do?** otevře nápovědu na kapitole *A board that is too busy* (stránka *The window and its panels*).
  5. **Skryté okno:** nová ukázka, *Run*, okno i se zpomalením hned minimalizovat, po 10 s obnovit. Do obnovení se deska nesmí pozastavit; se zapnutým zpomalením se okno zeptá až několik sekund po něm.
  6. **Vypnutí:** odškrtnout *Ask when the board is too busy* v horní liště a zopakovat bod 1: otázka nepřijde. Potom zase zapnout.
  7. **Bez zpomalení:** zpomalení vypnout a projít pár ukázek a lekcí, i na *max speed*. Otázka nesmí přijít.
  8. **Zavření:** otevřít nápovědu (F1) a zavřít hlavní okno. Zavře se i nápověda a aplikace skončí. Po novém spuštění a otevření ukázky nepřijde hláška o obsazeném portu GDB.
- **Nálezy zadavatele (Ubuntu, 2026-12-27):** (1) po *Continue* a novém otevření téže ukázky otázka nepřišla. Emulátor si odpověď nepamatuje, okno opravdu stíhalo ([BENCHMARKS.md](BENCHMARKS.md) „M33“); upravený je text otázky, nápověda a postup, přibyl test. (2) Kapitola v nápovědě chyběla: `pnpm dev` bral starou kopii webu, opravené. (3) Se zavřeným hlavním oknem a otevřenou nápovědou aplikace běžela dál a držela porty GDB, opravené (chyba je i ve verzi 1.2.1).
- **K potvrzení, fáze to neříká výslovně:**
  - *Leave it paused* se chová jako tlačítko *Pause*: čipy se zastaví a připojené GDB dostane zastavení. Při samotném pozastavení GDB nic nedostane (R5).
  - Po *Continue with less console output* se okno na téže desce už neptá, stejně jako po *Continue* (R1).
  - Přepínač je zaškrtávátko v horní liště, protože aplikace nemá okno nastavení.
- **Možnosti:** (a) potvrdit; (b) vypsat, co je jinak.
- **Doporučení:** (a), pokud vše sedí; potom tag `m33`.
- **Blokuje:** tag `m33`.

### Q-046: Vyzkoušení potvrzování publikací (M32)
- **Stav:** zodpovězená: ručně ověřeno zadavatelem 2026-12-27 na Ubuntu („všechny body jsem prošel a nezaznamenal jsem chybu“) i ve Windows
- **Kontext:** Kritéria M32 jsou splněná a změřená ve skutečném okně na Ubuntu ([BENCHMARKS.md](BENCHMARKS.md) „M32“). Ve Windows M32 zadavatel potvrdil 2026-12-27 rukou, změřená tam nejsou.
- **Jak spustit:** Ubuntu ve složce projektu, větev `f13-zahlceni`, `NO_SANDBOX=1 pnpm dev`.
- **Postup:**
  1. **Generátor:** *? Lessons → Examples → More boards → generator-input*, *Run*, nechat běžet aspoň minutu. Konzole přibývá, okno jde posouvat a klikat, *Pause* zabere hned.
  2. **Zpomalené okno:** za běhu *View → Toggle Developer Tools → Performance*, *CPU* na 20× (nebo nejvyšší nabízené) zpomalení. Okno se překresluje trhaně, *Pause* ale do chvíle zabere a po *Run* vše jede dál.
  3. **Víc oken:** *Detach* čipu a otevřený editor desky, deska běží ve všech; jedno okno minimalizovat, chvíli počkat a obnovit, ukáže aktuální stav. Odtržené okno zavřít, hlavní běží dál.
  4. **Lekce:** rozdělanou lekci 2 zavřít a pokračovat tlačítkem *Continue at step …* (dřív zůstalo viset).
- **Možnosti:** (a) potvrdit; (b) vypsat, co je jinak.
- **Doporučení:** (a), pokud vše sedí; potom tag `m32` a začátek M33.
- **Blokuje:** tag `m32`.

### Q-045: Ruční ověření editoru desky (M31)
- **Stav:** zodpovězená: ručně ověřeno zadavatelem 2026-12-27 na Ubuntu i Windows („vše funguje“)
- **Kontext:** Editor je hotový (M28 až M31). Na Linuxu ho zkouší automaticky skutečné okno (kreslení, Apply, schránka, kroky zpět, uložení, zavření), na Windows prošly testy, instalace a F5 ve VS Code v CI (2026-12-27).
- **Jak spustit:** Ubuntu ve složce projektu `NO_SANDBOX=1 pnpm dev`. Windows potřebuje kód nebo balíček z GitHubu, tedy nahrání větve `f12-zadani` (na slovo zadavatele); nahrání zároveň spustí testy na obou systémech.
- **Postup:**
  1. **Lekce:** *? Lessons → Draw your own board*, projít celou a kreslit myší. Okno editoru a hlavní okno mít vedle sebe.
  2. **Od nuly:** *New board*, deska podle vlastní chuti, *Open ELF…*, *Apply to emulator*, *Run*.
  3. **Skupina:** tažením vybrat tlačítko, rezistor a zem, Ctrl+C, Ctrl+V, zapojit na jiný pin, Ctrl+Z a Ctrl+Y.
  4. **Pouzdro:** přepnout čip na SOP8. Editor vypíše, které vývody chybí; dráty na ostatních zůstanou.
  5. **Soubor:** *Save as…*, zavřít aplikaci, *Open board…*, *Edit board…*: kresba je stejná. Zavřít editor s neuloženou změnou a zkusit všechna tři tlačítka.
  6. **Chyby:** odpojit rezistor u LED, spojit zem s napájením. Seznam dole a trojúhelníky ukazují správné místo.
  7. **Součástky:** *? Lessons → Examples → One part at a time*, otevřít několik příkladů a udělat, co píšou. V editoru vybrat součástku a stisknout *How to use it*.
  8. **Vzhled:** světlé i tmavé téma; ve Windows větší písmo (*Nastavení → Usnadnění → Velikost textu*) a měřítko 125 % nebo 150 %.
- **Nálezy zadavatele (Ubuntu, 2026-12-26), opravené:** (1) krok lekce *Press your button* zvýraznil rezistor místo tlačítka; (2) deska s generátorem 1 kHz na PD3 (1000 řádků konzole za sekundu) po 15 s zadusila okno: historie konzole se po naplnění mazala po jednom znaku.
- **Možnosti:** (a) potvrdit; (b) vypsat, co je jinak.
- **Doporučení:** (a), pokud vše sedí; potom sloučení do `main` a vydání nové verze.
- **Blokuje:** tag `m31`.

### Q-044: Pravidla pro rezistor, napájení a dvouvývodové součástky (M28)
- **Stav:** zodpovězená: zadavatel 2026-12-25 schválil pravidla i K1 (a) a K2 (a)
- **Kontext:** `faze/F12-editor-desky.md`, M28. Emulátor nepočítá proudy: na síti je silný budič (výstup, spínač), slabý budič (pull-up, pull-down) nebo nic. Pravidla níže převádějí nakreslené součástky na tyto budiče **jednou při stavbě desky**. Výpočet sítí za běhu ani plánovač se nemění.

**1. `gnd` a `vdd`** (vývod `p`, `vdd` má `volts`, výchozí 3,3): silný budič 0 a 1. Každý symbol platí samostatně, stejné symboly se kreslením propojovat nemusí. Výstup čipu proti nim je zkrat jako dosud (A-016). Napětí `vdd` vstupuje do kontroly přepětí (ERC-005).

**2. `resistor`** (vývody `a`, `b`, `ohms`):

| Zapojení | Co z něj emulátor udělá |
|---|---|
| jeden vývod na síti s `gnd` nebo `vdd`, druhý na signálu | pull-down nebo pull-up toho signálu, totéž co dnešní `pulldown` a `pullup` |
| oba vývody na signálech | obě sítě se spojí v jednu (LED, sériový odpor v lince). Platí i pro víc rezistorů za sebou |
| síť, na které je jen rezistor k `gnd` nebo `vdd` a vývod tlačítka | odpor v sérii s tlačítkem: tlačítko spíná, jako by bylo na `gnd` nebo `vdd` přímo |
| oba vývody na `gnd` nebo `vdd`, oba na téže síti, nebo jeden nezapojený | nic nedělá |

- Velikost odporu výsledek neovlivní, ani proti vnitřnímu pull-upu čipu (jako dnes; zapíše se do `docs/ASSUMPTIONS.md`).
- Spojená síť má jméno té, na které je vývod čipu, jinak té, která je v souboru dřív. Ostatní jména se ukážou u ní.
- **Dělič** (síť s rezistorem k `vdd` i ke `gnd`) se nepočítá: síť je plovoucí a ADC na ní čte 0 V. Upozornění to řekne a poradí součástku `analog`.

**3. `led`** (`a`, `k`): svítí, když je anoda **buzená** do 1 a katoda **buzená** do 0, silně nebo slabě. Nebuzená síť se jinde čte jako 0, tady ale nesmí platit za zem: LED proti napájení na vypnutém open-drain výstupu by jinak svítila. Jas je podíl času, kdy platí obojí. LED nic nebudí, dvě LED v sérii proto nesvítí.

**4. `button`** (`a`, `b`): jeden vývod na `gnd` nebo `vdd`, stisk budí druhý silně. Mezi dvěma signály nebo mezi `gnd` a `vdd` nedělá nic a upozornění řekne proč.

**5. Napájení čipů a zařízení:** do sítě jde zapsat `chip0.VDD` a `chip0.VSS`, u displejů, EEPROM a dalších zařízení vývody `vdd` a `gnd`. Nezapojené se bere jako napájené (R2). Čip zapojený na `vdd` dostane jeho napětí; jiné napětí v `chips[].vdd` je upozornění a platí zapojení. Napájecí vývod na něčem jiném než symbolu (třeba na výstupu čipu) je upozornění a čip běží s výchozím napětím.

**6. Chyba, nebo upozornění.** Deska se **nespustí** jen u zapojení, které by na stole shořelo nebo nemá smysl: `gnd` a `vdd` na jedné síti, dvě různá napětí `vdd` na jedné síti, VDD čipu na zemi nebo VSS na napájení. Uložit ji jde. Všechno ostatní je upozornění a deska běží.

**K rozhodnutí:**
- **K1, dva výstupy proti sobě přes rezistor** (třeba MOSI a MISO spojené odporem). Na stole to zkrat není, každá strana čte svou úroveň. Po spojení sítí ho emulátor za zkrat označí.
  - (a) nechat, ale hlášení řekne, že je mezi nimi rezistor a na skutečné desce by to zkrat nebyl. V přísném režimu se čip zastaví.
  - (b) počítat obě strany zvlášť. Znamená to zásah do výpočtu sítí, který běží při každém čtení pinu, a do plánovače.
  - Doporučení: **(a)**.
- **K2, nezapojená katoda LED a druhý vývod tlačítka.** Dnes chybějící katoda znamená „na zemi“. V editoru by tak svítila i LED, kterou uživatel zapomněl připojit.
  - (a) ve verzích 1 a 2 zůstane dnešní význam. Ve verzi 3 je nezapojený vývod opravdu nezapojený a upozorní se na něj; zkratka se píše výslovně (`"to": "gnd"` u tlačítka i LED). Při uložení staré desky do verze 3 se doplní sama.
  - (b) dnešní význam i ve verzi 3.
  - Doporučení: **(a)**.
- **Blokuje:** nic (kód M28 může začít).

### Q-043: Ověření nainstalované aplikace na Windows a Ubuntu (M27)
- **Stav:** zodpovězená: ručně ověřeno zadavatelem 2026-12-24 na Windows i Ubuntu (instalace v pořádku; projekty `develop` a `two-chips` ze ZIPu přes F5 spustily nainstalovaný emulátor). Zadavatel povolil sloučit do `main` a vydat 1.1.0. Lekci 1, `platformio`, AppImage a ostatní způsoby ladění výslovně nezmínil.
- **Kontext:** Balíčky a projekty pro VS Code z nich ([BALENI.md](BALENI.md)). CI je na obou systémech nainstaluje, vyzkouší příkaz a F5 ve skutečném VS Code (`blink`, Cortex-Debug). Nikdo zatím neviděl: varování Windows u nepodepsaného instalátoru, okno a ikonu na skutečné ploše, `.deb` na běžném Ubuntu (profil AppArmor), ostatní projekty a způsoby ladění s nainstalovanou aplikací.
- **Soubory:** artefakt `release-files` na <https://github.com/ch32emulator/ch32v003-emulator/actions/runs/51414843060> dole v *Artifacts* (je potřeba přihlášení na GitHub, uložený 14 dní; pak poslední zelený běh *Packages* větve `baleni`), verze `1.1.0-beta.1`.
- **A. Windows:**
  1. Zavřít běžící emulátor. Spustit `…-win-x64.exe`; u varování *Další informace → Přesto spustit*. Zapsat, co Windows (a prohlížeč při stahování) ukázaly.
  2. V nabídce Start je *CH32V003 Emulator* s modrou ikonou čipu, v titulku okna `CH32V003 emulator 1.1.0-beta.1`. *Help → About* ukáže verzi, tlačítko *Licenses of the libraries* otevře soubor.
  3. **? Lessons**: projít lekci 1. *Help → Documentation* se otevře.
  4. Přepnout téma na *dark*, zavřít okno, spustit instalátor znovu: téma zůstalo.
  5. Zavřít okno. Rozbalit `…-vscode-projects.zip` (třeba na plochu), ve VS Code otevřít `develop`, F5: emulátor se spustí s tlačítkem a LED, ladění stojí na `main()`. Změnit kód a F5 znovu: stejné okno, nové sestavení. Neotevře se navíc prázdné okno konzole.
  6. Zavřít okno, otevřít `two-chips`, F5; pak totéž `platformio` podle jeho `README.md`.
- **B. Ubuntu:** `sudo apt install ./ch32v003-emulator-…-linux-amd64.deb`, pak body 2, 3 a 5. `"emulator.noSandbox"` zůstává `false`. AppImage (nepovinné): `chmod +x`, spustit; v `develop/.vscode/settings.json` dát do `"emulator.command"` celou cestu k souboru a F5.
- **Možnosti:** (a) potvrdit; (b) vypsat, co je jinak (u F5 text z terminálu úlohy).
- **Doporučení:** (a), pokud A a B sedí; potom sloučit `baleni` do `main` a vydat 1.1.0.
- **Blokuje:** vydání 1.1.0 a tag `m27`.

### Q-042: Ověření na Windows (testy, aplikace, projekty pro VS Code)
- **Stav:** zodpovězená: ověřeno zadavatelem na Windows 10, 2026-12-23 („všechny vscode examples jsem projel podle daného readme.md a vše funguje jak je psáno“, Node.js 26 přes nvm, na `fcaba2f`)
- **Kontext:** Naposledy na Windows prošly testy 2026-12-12 (`767b29c`). Okno aplikace (`pnpm dev`, smoke test) a projekty `examples/vscode` tam nikdo nezkoušel. Složka: `E:\NET\a\vyvoj\ch32v003`, větev `f10`.
- **Průběh (2026-12-23, na `fcaba2f`):** B v pořádku. A: `core` 1606 (5 přeskočených), cli 45, docs 14, gdb 52 (9 přeskočených) zelené; `desktop` 267 z 272, spadly 3 testy `vscode-examples.test.ts` (test čekal v cestě `/`, opraveno). C: nástroje nainstalované, `blink` se přeložil, ale F5 emulátor nespustilo: VS Code použilo Node.js 18.17.1 (nvm). Opraveno: srozumitelná hláška, nastavení `emulator.node`, konfigurace `Win32` pro IntelliSense. Druhé kolo s Node.js 26: všechny projekty v pořádku. Testy `desktop` po opravách (`fb2702b`) na Windows prošly celé: 272, 2 přeskočené; F5 v `blink` zadavatel vyzkoušel znovu, funguje stejně. Hláška o starém Node.js, jiná hodnota `emulator.node` a konfigurace `Win32` tam samostatně ověřené nejsou.
- **A. Testy** (terminál ve složce projektu; pořadí jako v `.github/workflows/ci.yml`):
  1. `git status` (čisto, `f10`), `node --version` (22.12 nebo novější), `pnpm install`
  2. `pnpm lint`, `pnpm check:generated`, `pnpm typecheck`
  3. `cmd /c "pnpm -r --no-bail --workspace-concurrency=1 test > ..\vysledky.txt 2>&1"` (nejdelší; pustí všechny balíčky, i když některý selže; přeskočené testy s `gdb-multiarch` jsou v pořádku; počítač při tom nezatěžovat, `Test timed out` u jediného testu nejdřív zopakovat samostatně)
  4. `pnpm --filter @ch32v003/docs build`, pak `pnpm --filter @ch32v003/desktop smoke` (sám otevře a zavře okno, má vypsat `SMOKE OK` a `SMOKE DOCS OK`), pak `pnpm ci:series`
- **B. Aplikace:** `pnpm dev`; **? Lessons → Examples** otevřít *button with a pull-up on PD3* a *examples/i2c_oled* a dát Run; v panelu čipu se dá zvolit díl; panel Registers je ve skupinách; Help → Documentation se otevře. Okno zavřít.
- **C. Projekty pro VS Code:**
  1. Nainstalovat `make` a xPack podle `examples/vscode/README.md`, oddíl *Windows*; `make --version`, `riscv-none-elf-gcc --version`, `riscv-none-elf-gdb --version`.
  2. `develop`, `blink`, `two-chips` a `platformio` podle jejich `README.md`; v `blink` všechny čtyři konfigurace a úloha *GDB in a terminal*.
  3. Hlídat hlavně: emulátor zůstane otevřený po skončení úlohy i ladění; druhé F5 nahraje nové sestavení; neotevře se navíc prázdné okno konzole.
- **Možnosti:** (a) potvrdit; (b) poslat `vysledky.txt` a výpis toho, co selhalo (u F5 text z terminálu úlohy a z *Debug Console*).
- **Doporučení:** (a), pokud A až C sedí.
- **Blokuje:** nic.

### Q-041: Ruční ověření projektů pro VS Code a skupin registrů
- **Stav:** zodpovězená: ručně ověřeno zadavatelem 2026-12-22 („Už všechno funguje, dobrá práce Claude.“); Windows (krok 8, nepovinný) nevyzkoušené
- **Průběh:** kroky 1 až 4 zadavatel ověřil 2026-12-22. V kroku 5 F5 emulátor nespustilo (`Connection timed out`): VS Code samo vybralo jednotlivé připojení „chip A“, které emulátor nespouští. Opraveno: výchozí je „Both chips: Cortex-Debug“ a jednotlivá připojení se nenabízejí. Na dotaz zadavatele přibyla hláška vedle Run („The debugger holds chip0: press Continue in VS Code“) a `README.md` v každém projektu.
- **Kontext:** `examples/vscode` a nový panel registrů (větev `vscode-priklady`). Automaticky je ověřené ladění v projektech `blink`, `develop` a `two-chips` ve skutečném VS Code na Ubuntu ([GDB.md](GDB.md), „Hotové projekty“) a `pio debug` nad `platformio`. F5 v PlatformIO IDE ověřil zadavatel, Windows nikdo.
- **Postup:**
  1. Zavřít běžící emulátor. Ve VS Code *Open Folder…* → `examples/vscode/develop`, F5. Na Ubuntu může terminál ohlásit sandbox: pak v `.vscode/settings.json` nastavit `"emulator.noSandbox": true` a F5 znovu. Otevře se emulátor s tlačítkem a zelenou LED, VS Code stojí na `main()`.
  2. Continue: LED bliká, konzole vypíše `ready: press the button`. Stisk tlačítka v panelu Board zrychlí blikání a vypíše `blinking every 200 ms`.
  3. Změnit v `app.c` některou z hodnot `periods_ms`, F5: emulátor zůstane otevřený a běží nové sestavení.
  4. V *Run and Debug* vybrat postupně Native Debug a C/C++ (cppdbg), F5: zastaví na `main()`, breakpoint a krok fungují.
  5. Zavřít emulátor, otevřít `examples/vscode/two-chips`, F5 („Both chips: Cortex-Debug“): dvě relace, breakpoint v `answer_to()` zastaví celou desku.
  6. `examples/vscode/platformio` podle `README.md` (Build, úloha *emulator*, F5 s *PIO Debug*).
  7. Panel **Registers** v emulátoru: skupiny Program flow, Saved, Fixed, Arguments a Temporaries; po kroku se zvýrazní změněné registry.
  8. Windows (nepovinné): kroky 1 až 4 s `make` a xPack `riscv-none-elf-gcc` v `PATH`.
- **Možnosti:** (a) potvrdit; (b) vypsat, co je jinak.
- **Doporučení:** (a), pokud kroky 1 až 7 sedí.
- **Blokuje:** nic.

### Q-040: Ruční ověření U6 (neměřené CH32V00x skryté v aplikaci)
- **Stav:** zodpovězená: ručně ověřeno zadavatelem 2026-12-22 („Otestoval jsem to ručně, všechno je v pořádku.“)
- **Kontext:** U6 ([ukoly/U6-skryti-v00x.md](ukoly/U6-skryti-v00x.md), rozhodnutí P30 až P34 a, 2026-12-22) skryl CH32V00x v aplikaci za nastavení, lekci 6 a smíšené desky za totéž nastavení, v nápovědě soustředil CH32V00x na stránku „Experimental: other chips (not measured)“ a na příkazové řádce přidal varování. Automaticky je ověřené: obsah nabídky dílů, lekcí a příkladů s nastavením vypnutým i zapnutým, otevření `docs/boards/mixed-ping.json` s upozorněním (`apps/desktop/test/unmeasured.test.ts`), varování CLI (`apps/cli/test/cli.test.ts`, `calibrate.test.ts`), odkazy nápovědy (`apps/docs/test/pages.test.ts`) a vzhled v prohlížeči (`pnpm --filter @ch32v003/desktop mock`, `?mock`). V Electronu to zatím nikdo neviděl (přepínač je jen v aplikaci).
- **Postup (`pnpm dev`, větev `skryti-v00x`):**
  1. Výchozí stav (nastavení ještě nikdy nezapnuté): v horní liště je zaškrtávátko **Show unmeasured chips (CH32V00x, experimental)**, nezaškrtnuté. Nabídka dílu v liště čipu `chip0` má jen `CH32V003F4P6`, `CH32V003F4U6`, `CH32V003A4M6`, `CH32V003J4M6`.
  2. **? Lessons:** pět lekcí (1 až 5), lekce 6 „A mixed board“ chybí. Záložka **Examples**: chybí `mixed-ping` a `mixed-ping-5v` (desky `j4m6-*` jsou tam, jsou to CH32V003).
  3. **Open board…** → `docs/boards/mixed-ping.json`: deska se otevře (nastavení stále vypnuté). Pod první řadou horní lišty je oranžový řádek „Chip B: unmeasured chip: behaviour and timing come from the datasheet, not from measurement“. Klik na čip B v panelu Board: v liště čipu je u nabídky dílu oranžový štítek **unmeasured chip** (bublina s celou větou), nabídka má díly CH32V003 a `CH32V006F8P7 (unmeasured)`. U čipu A štítek není.
  4. Zaškrtnout nastavení: nabídka dílu čipu B nabízí všechny díly, CH32V00x s příponou „(unmeasured)“; v **? Lessons** je lekce 6, v **Examples** `mixed-ping` a `mixed-ping-5v`. Lekce 6 jde spustit jako dřív. Upozornění u čipu B zůstává.
  5. Zavřít a znovu spustit aplikaci: nastavení zůstalo zaškrtnuté (uložené v `emulator-settings.json`). Odškrtnout: lekce 6 a smíšené desky zmizí ze seznamů; otevřená deska zůstane.
  6. Nápověda (**?** u panelu nebo nabídka nápovědy): v postranním menu skupina **Experimental → Other chips (not measured)**; stránka **Lessons** vypisuje pět lekcí a na konci odkazuje na experimentální stránku; stránka lekce 6 (odkaz z experimentální stránky) má nahoře žlutý rámeček „Experimental“.
- **Možnosti:** (a) potvrdit; (b) vypsat, co je jinak.
- **Doporučení:** (a), pokud kroky 1 až 6 sedí.
- **Blokuje:** nic (sloučení větve `skryti-v00x` do `f10` dělá koordinační session na pokyn zadavatele).

### Q-039: Výsledek M16 po U4: potvrdit model časování a seznam zbytku
- **Stav:** zodpovězená: rozhodnuto 2026-12-20, provedeno ([ukoly/U4-nalezy.md](ukoly/U4-nalezy.md) oddíl 9), výsledek potvrzený 2026-12-20 („Potvrzuji M16.“), tag `m16`
- **Kontext:** U4 provedl Q1 až Q8 podle rozhodnutí 2026-12-19 ([ukoly/U4-nalezy.md](ukoly/U4-nalezy.md)). Emulátor s tabulkou `ch32v003` 2.0.0 reprodukoval 1600 z 2054 měření závěrečného měření (dřív 1425), zbytek vyjmenovaný v `packages/core/test/vectors/calibration-residuals.json` s důvodem (U4-nalezy oddíl 3). K potvrzení bylo: (1) výsledek a seznam zbytku jako známé odchylky modelu; (2) tři výklady při provedení (U4-nalezy oddíl 2): Q3 „po vstupu“ bez ukládání HPE, `dma.tc.delay` = 5 od přenosu, Q2 jen u skoků, ne u vstupu do přerušení; (3) nesoulad struktury importu `irq.hpe.pop` (flash 8, SRAM 7), tj. návrat z obsluhy v SRAM bez HPE (12 měření); (4) Q2 ve vzoru, který kalibrace nemá (`val.div8.*`, `probe_rcc_b`); (5) Q2 i na jádru V2C (CH32V00x, tabulka odhadů: `i2c_master_slave` s CH32V006 jako slave vracel první bajt 0x80); rychlost asi o 7 % horší (nad mezí 5 %); možnosti (a) potvrdit, (b) jen daty `fetch.sram.enter` 2 → 1, (c) nové rozšíření.
- **Rozhodnutí zadavatele 2026-12-20 (doslova):**
  - „Zpomalení do 10 % mi nevadí, řekl bych že se to dalo očekávat.“
  - Tři výklady při provedení (Q3 u HPE, `dma.tc.delay` 5, Q2 jen u skoků) přijaté: jsou blíž čipu a bez vlivu na funkčnost.
  - „Všechny tyto měřené a kalibrované věci platí jenom pro ch32v003.“
  - Souhlas s oběma návrhy: `fetch.sram.enter` = 1 (data) a pravidla U4 jen pro CH32V003, CH32V00x se vrací k chování před U4.
- **Provedeno 2026-12-20** (U4-nalezy oddíl 9): tabulka `ch32v003` 2.0.1 (`fetch.sram.enter` 1, import ho odvozuje z `ALU.C16` ve 24 MHz s `LATENCY` 0, kde čip i model dávají 1) dává **1701 z 2054**; pravidla Q1 až Q4 a nové hodnoty platí jen pro CH32V003 (přepínač `core.timingRules` v popisu čipu), CH32V00x má chování a tabulku `ch32v00x` jako před U4 (1.0.1, formát 3; předpověď kalibrace V00x stejná jako v `766d4f7`). `i2c_master_slave` s CH32V006 jako slave dál vrací první bajt 0x80, protože o něm rozhoduje změřené `data.ahb.load` 1 masteru CH32V003, ne model V2C (U4-nalezy 9.2, bez CH32V00x neověřitelné). Zpomalení (asi 7 %) je přijaté.
- **Zbývá:** nic; zbytek (`vectors/calibration-residuals.json`) jsou známé odchylky modelu.
- **Blokuje:** nic.

### Q-038: I2C1, SPI1 a USART1 mezi dvěma čipy se chovají jinak, než říká TRM
- **Stav:** zodpovězená měřením 2026-12-18 (přeneseno chování čipu podle vzoru Q-029, zadavatel na vědomí); body 12 a 14 otevřené, bod 13 uzavřen 2026-12-19
- **Kontext:** sondy `firmware/probe_i2c`, `probe_spi` a `probe_link` na dvou propojených deskách (oddíl 9 `PRUZKUM-PERIFERII.md`), obě desky, dva běhy, shodné výsledky. Rozpory s TRM V1.3 kap. 12 až 14 (podrobnosti `docs/I2C.md`, `docs/SPI.md`, `docs/USART.md`):
  1. I2C: vysoká fáze SCL se počítá od okamžiku, kdy master SCL vidí vysoko (`T_high` + 1); START, opakovaný START a STOP se řídí `T_low` (TRM časy neuvádí).
  2. I2C: `FREQ` určuje jen dobu držení dat (`floor(FREQ/4)` + 5 taktů), funguje i nad 36 MHz (TRM: 2 až 36). `CCR` = 0 je 4096; vysoká fáze 1 takt master zastaví.
  3. I2C: `BUSY` se při `PE` = 0 nemění a při `PE` = 1 sleduje sběrnici i bez vlastní adresy (TRM: „i při `PE` = 0“).
  4. I2C: `PE` = 0 příznaky nemaže a linky neuvolní (TRM: maže); přenos po `PE` = 1 pokračuje.
  5. I2C: `ADDR` nejde smazat zápisem 0 (TRM ho vede jako RW0); `CTLR1` drží bit 4, ne bity 1 až 3; na 0x20 není registr `RTR` (TRM 13.3 ho jmenuje).
  6. I2C: žádný vstupní filtr (TRM kreslí „noise filter“): puls 1 taktu je hrana.
  7. I2C: slave vysílač s bitem `PEC` pošle jiný bajt než PEC (0xBF místo 0x94).
  8. SPI: `LSBFIRST` (bit 7 `CTLR1`) funguje a drží se (TRM: vyhrazený, „jen MSB první“).
  9. SPI: SCK budí master už s `MSTR` bez `SPE`; MOSI je v klidu 1; RXONLY a jednovodičový příjem mastera hodiny generují stále; jednovodičový příjem nemá `BSY`.
  10. SPI: zápis `CTLR1` při `MODF` nenastaví `SPE` ani `MSTR`.
  11. USART: synchronní příjem bez `LBCL` nedokončí bajt; vzorkuje hranami CK; stop bit nekontroluje.
  12. **Otevřené, emulátor nemění:** SPI s DMA na obou stranách v obou směrech zdvojuje a vynechává bajty (na čipu i v emulátoru, ale jinak); slave bez zapsaných dat posílá zbytek posuvného registru, který přežije reset periferie.
  13. **Uzavřeno 2026-12-19 (rozhodnutí zadavatele opravit samostatně, jen podle změřených záznamů):** synchronní příjem USART (bod 11) emulátor dělá jako čip, jen CH32V003 (`params.syncRx`); přijímač bere RX na zachycovací hraně impulzu vlastního CK a slovo dokončí posledním bitem. Řádky `sync.*` obou desek se shodují s čipem (`twoboard-link-chip.test.ts`); jediný seznamový řádek je `A.sync.#8`, protože se v něm liší dva běhy samotného čipu (jednou `NE`). Neměřené části (parita, `ORE`, `M` = 1, okamžik `RXNE`) jsou v A-017.
  14. **Otevřené:** CSS při SYSCLK z PLL z HSE (E6): ze 10 výpadků HSE se čip jednou zasekl až do resetu od IWDG; jinak přepne na HSI s NMI jako v TRM. Emulátor dělá vždy to druhé.
- **Doporučení:** emulátor se řídí čipem (body 1 až 10 přeneseny, CH32V003; CH32V00x beze změny tam, kde se chování liší podle `variant`); body 12 a 14 zůstávají popsané v dokumentaci a v testu jako povolené rozdíly; bod 13 je opravený (2026-12-19).
- **Blokuje:** nic.

### Q-037: Jádro, výjimky, PFIC a ladicí modul se na čipu chovají jinak, než říká manuál QingKe V2
- **Stav:** zodpovězená měřením 2026-12-18 (přeneseno chování čipu podle vzoru Q-029, zadavatel na vědomí)
- **Kontext:** sondy `firmware/probe_core_a` a `probe_core_b`, desky A i B, shodné výsledky. Rozpory s manuálem QingKe V2 V1.1 a TRM V1.3 kap. 17 (podrobnosti `docs/CORE.md`):
  1. NMI přijde i s `MIE` = 0 a přeruší obsluhu přerušení i výjimky, i jako třetí úroveň (manuál 3.3: nejvýš dvě úrovně). `GISR.NESTSTA` je pak 0x07 (manuál: „jiná hodnota nemožná“).
  2. Obsluha výjimky se počítá v `GISR` a `IACTR` (bit 3) jako běžící přerušení 3. Manuál to neříká.
  3. Lockup reset nenechá v `RSTSCKR` žádný příznak (TRM 17: „softwarový reset“), jen `LKUPRST` v `EXTEN_CTR`. Bez `LKUPEN` jádro stojí.
  4. Reset nemaže `mscratch`, `mepc` a `mcause` (manuál kap. 7: hodnoty po resetu 0).
  5. `ecall`, `ebreak`, `mret` a `wfi` přehlíží pole `rd` a `rs1` (podle specifikace RISC-V jsou to jiné, vyhrazené kódy).
  6. `mcause` drží jen bit 31 a bity 7:0, `dpc` nemá bit 0, `dcsr` nejde zapsat; zápis CSR jen pro čtení výjimku nevyvolá.
  7. Výjimka 1 (manuál tab. 2-1) přijde jen v oblastech bez paměti za flash a SRAM; jinde jádro provede, co čte (registry periferií, systémovou flash, option bytes, 0 jako nelegální instrukci). Čtení a zápis v týchž oblastech vyvolají výjimku 5 a 7.
  8. Existují jen přerušení 2, 3, 12, 14 a 16 až 38 (manuál: 256, priorita pro každé). `VTFIDR` má 6 bitů na kanál, `VTFADDRR` drží bity 31:28 a 19:1, dva kanály se stejným číslem skočí na OR obou adres.
  9. Každý vstup do obsluhy (přerušení i výjimky) nastaví událost pro WFE (manuál 5.2 to uvádí jen u `SEVONPEND`).
  10. Po zápisu `IRER`, prahu nebo povolení v periferii může obsluha ještě začít (až o 3 instrukce později); po zapnutí `MIE` čip provede ještě dvě instrukce, než vezme čekající přerušení.
  11. HPE: adresy rámce v 0x2xxxxxxx se zrcadlí do SRAM, nezarovnaný `sp` vrátí do registrů nesmysly, `EABIEN` ukládá jen 7 registrů (manuál 3.4 o `EABIEN` neříká nic).
  12. Zápis bajtu nebo půlslova do `DMDATA0/1` se ztratí.
- **Doporučení:** emulátor se řídí čipem (CH32V003, `core.measured` popisu čipu); CH32V00x zůstává podle manuálu. Počty taktů (bod 10) čekají na revizi časování; pořadí podle P20 (a) je přenesené.
- **Blokuje:** nic.

### Q-036: PWR, standby, AWU a watchdogy se na čipu chovají jinak, než říká TRM
- **Stav:** zodpovězená měřením 2026-12-17 (přeneseno chování čipu podle vzoru Q-029, zadavatel na vědomí)
- **Kontext:** sondy `firmware/probe_pwr_a` a `probe_pwr_b`, desky A i B, shodné výsledky. Rozpory s TRM V1.3 kap. 2, 4 a 5 a datasheetem tab. 3-13 (podrobnosti `docs/PWR.md`):
  1. `wfi` se `SLEEPDEEP` bez `PDDS` čip hned resetuje a v `RSTSCKR` není žádný příznak. TRM tab. 2-1 a 2.4.1 říkají, že `PDDS` = 0 je obyčejný spánek. Reset zapíná bit 1 v `USER` = 0 (tovární hodnota; `OB_STOP_RST` v hlavičce SDK, v TRM vyhrazený).
  2. Událost AWU sama čip ze standby neprobudí (TRM 2.3.3 ji uvádí zvlášť). Musí projít čárou 9 EXTI a jádro na ni musí čekat stejně jako ve spánku. Přerušení čáry, které není povolené v PFIC, jen rozběhne hodiny.
  3. Příznak, který čeká v `EXTI_INTFR` už před usnutím, zabrání zastavení hodin. TRM o tom mlčí.
  4. Probuzení trvá 247 µs, datasheet má typicky 200 µs.
  5. `RLDR` standby nevynuluje (poznámka TRM 4.3.3).
  6. `0xCCCC` nenačte `RLDR`: čítač IWDG začne od 0xFFF. TRM 4.2.1 uvádí pořadí nastavení bez `0xAAAA` a dobu (`RLDR` + 1) dílků.
  7. `PVU` a `RVU` zmizí druhou hranou LSI po zápisu (TRM 4.3.4: až 5 period), `PSCR` se mezitím čte nově.
  8. Čítač WWDG s `WDGA` = 0 stojí (TRM 5.2.1: běží pořád).
  9. Zápis do `WWDG_CTLR` nenuluje předděličku, první dílek po nakrmení je kratší. TRM to neříká.
  10. Registry PWR potřebují `PWREN`, zápis bez něj se ztratí. TRM to neříká a příklad `standby_btn` z ch32fun hodiny nezapíná.
- **Potvrzené TRM proti dřívějšímu emulátoru:** ve standby stojí všechny hodiny kromě LSI; perioda AWU je (`AWUWR` + 1) dílků; `EWIF` se nastaví i bez `EWI` a `EWI` jde vypnout jen resetem; bez `WWDGEN` WWDG stojí; `PVD0` má hysterezi i při změně `PLS`.
- **Možnosti:** (a) chovat se jako čip; (b) chovat se podle TRM.
- **Doporučení:** (a), provedeno: emulátor má zrcadlit čip. CH32V00x zůstává postaru.
- **Dopad na firmware:** pravidla na začátku `docs/PWR.md`.
- **Blokuje:** nic.

### Q-035: FLASH a option bytes se na čipu chovají jinak, než říká TRM
- **Stav:** zodpovězená měřením 2026-12-17 (přeneseno chování čipu podle vzoru Q-029, zadavatel na vědomí)
- **Kontext:** sondy `firmware/probe_flash_a` a `probe_flash_b`, desky A i B, shodné výsledky. Rozpory s TRM V1.3 kap. 16 a datasheetem tab. 3-14 (podrobnosti `docs/FLASH.md`):
  1. Špatný klíč, zápis bajtu nebo slova při `PG` ani zápis při zámku nevyvolají výjimku (TRM 16.4.2 a 16.4.3: chyba sběrnice). Zámek po špatném klíči do resetu platí jen pro `KEYR`, ne pro `MODEKEYR` (TRM 16.4.5).
  2. `STRT` se čte jako 1 jen asi 0,8 µs, ne až do konce operace (TRM 16.3.5).
  3. `STRT` zapsaný spolu s bitem režimu nespustí nic. TRM má dva kroky, důsledek neříká.
  4. `ADDR` jde číst (TRM: jen zápis) a reset ho nevynuluje.
  5. Programování a mazání přes zrcadlo na adrese 0 nefunguje. TRM o tom mlčí.
  6. `PER` trvá 50 ms a `MER` 3,38 ms; mazání stránky 3,125 ms je těsně nad mezí datasheetu 3,1 ms.
  7. Programování option bytes nepotřebuje `STRT` (TRM 16.5.2).
  8. Option bytes se načtou každým systémovým resetem (TRM 16.5; kap. 16.5.4 chce vypnutí napájení). `OBERR` ale zůstane až do vypnutí napájení.
  9. `STANDBY_RST`: 0 = reset, 1 = bez resetu, obráceně než TRM 16.5 (Q-015). Reset nenechá v `RSTSCKR` žádný příznak, ani `LPWRRSTF` (TRM 3.4.9).
  10. Po zapnutí bez bootloaderu (`START_MODE` = 0) je v `RSTSCKR` jen `PORRSTF`.
  11. Vymazání `FTER` během mazání zasekne čip do resetu, i z programu ve flash, když přijde jednou ze dvou instrukcí hned za `STRT`. Totéž udělá program v SRAM, který sáhne na flash do 1 µs po `BSY` = 0. TRM o tom mlčí.
- **Potvrzené TRM proti dřívějšímu emulátoru:** přerušení 18 existuje; špatný klíč zamkne řadič do resetu; `BUFLOAD` je nutný po každém slově; registry se během operace nedají měnit.
- **Možnosti:** (a) chovat se jako čip; (b) chovat se podle TRM.
- **Doporučení:** (a), provedeno: emulátor má zrcadlit čip. CH32V00x zůstává postaru.
- **Dopad na firmware:** pravidla na začátku `docs/FLASH.md`.

### Q-034: RCC, hodiny, SysTick a MCO se na čipu chovají jinak, než říká TRM
- **Stav:** zodpovězená měřením 2026-12-16 (přeneseno chování čipu podle vzoru Q-029, zadavatel na vědomí)
- **Kontext:** sondy `firmware/probe_rcc_a` a `probe_rcc_b`, desky A i B, shodné výsledky. Rozpory s TRM V1.3 kap. 3, 6.5.4 a 17 (podrobnosti `docs/RCC.md`):
  1. `RCC_APB1PRSTR.PWRRST` (TRM 3.4.5 „Reset module“) zastaví hodiny celého čipu; pomůže jen reset.
  2. `AHBPCENR` je po resetu 4 (TRM 0x14) a `EXTEN_CTR` 0x40 (TRM 0xA00).
  3. Systémový reset nevynuluje `CNT` a `CMP` SysTicku (TRM 3.2.2: všechny registry).
  4. DMA ve spánku jádra stojí, `SRAMEN` na tom nic nemění (TRM 2.3: ve spánku běží všechny periferie; 3.4.6).
  5. `HSERDY` přijde po 24 576 taktech HSI (1,024 ms), ne po 6 taktech HSE, a `HSEBYP` se dá zapsat i při `HSEON` = 1 (TRM 3.4.1). `LSIRDY` a `HSERDY` po vypnutí zmizí hned, ne za 3 a 6 taktů.
  6. Příznaky připravenosti v `INTR` vzniknou, jen když je povolené jejich přerušení (TRM 3.4.3 to neříká).
  7. Ztráta HSE s `CSSON` nevyvolá brzdu TIM1 (TRM 3.3.6 ji slibuje). Bez `CSSON` zůstane `HSERDY` 1.
  8. Přepnutí `SW` na nepřipravený zdroj se provede samo, až je připravený; TRM 3.3.5.1 ho jen zakazuje.
  9. Zápis bajtu a půlslova do SysTicku se ztratí (TRM mlčí). Přerušení SysTick je úroveň.
  10. „PLL“ je zdvojovač bez doby zachycení; na MCO dává krátké pulzy, ne střídu 50 %.
  11. `EXTEN_CTR` bit 15, v TRM rezervovaný, po zápisu 1 vydrží až do vypnutí napájení a zamkne bity zesilovače.
- **Potvrzené TRM proti dřívějšímu emulátoru:** přerušení RCC (vektor 19) existuje; `SWIE` a perioda `CMP` + 1 beze změny; čip si hodiny přes `HSION`, `PLLON` a `PLLSRC` zastavit nenechá.
- **Možnosti:** (a) chovat se jako čip; (b) chovat se podle TRM.
- **Doporučení:** (a), provedeno: emulátor má zrcadlit čip. CH32V00x zůstává postaru.
- **Dopad na firmware:** PWR neresetovat přes RCC; s DMA na pozadí nespat (`wfi`); `CNT` po resetu nebrat jako 0; čekat na `HSERDY` déle než 1 ms; registry SysTicku psát po slovech; obsluha SysTick a RCC musí smazat příznak; na brzdu TIM1 od CSS se nespoléhat.

### Q-033: GPIO, AFIO a EXTI se na čipu chovají jinak, než říká TRM
- **Stav:** zodpovězená měřením 2026-12-16 (přeneseno chování čipu podle vzoru Q-029, zadavatel na vědomí)
- **Kontext:** sondy `firmware/probe_gpio_a` a `probe_gpio_b`, desky A i B, shodné výsledky. Rozpory s TRM V1.3 kap. 6.4 a 7 (podrobnosti `docs/GPIO.md`):
  1. Zámek `LCKR` neexistuje: registr se čte jako 0 a konfigurace se nezamkne (TRM 7.2.5, 7.3.1.6).
  2. `GPIOA_CFGLR` je po resetu 0x440 (TRM tab. 7-8: 0x44444444); bity neexistujících pinů nejdou zapsat.
  3. EXTI nepotřebuje `AFIOEN` a reset AFIO se ho netýká. TRM 3.4.7 o hodinách EXTI mlčí, emulátor je dřív bral jako společné.
  4. Zápis bajtu nebo půlslova se rozkopíruje do celého registru. TRM 7.3 žádá přístup po slovech a důsledek neříká; u `INDR`, `OUTDR`, `BSHR` a `BCR` mluví o přístupu „v 16bitové podobě“, ten ale horní polovinu přepíše také.
  5. `SWIEVR` je úroveň, ne spoušť: zapnutí `INTENR` při stojícím bitu nastaví příznak (TRM 6.5.1.5).
  6. Změna `EXTICR`, analogový režim, `PA12_RM` a `AFIORST` vyrobí hranu EXTI, přemapování vyrobí hranu na vstupu časovače. TRM o tom mlčí.
  7. Dvě periferie na jednom pinu se sčítají (OR). TRM 7.2.4 jen doporučuje přemapování.
  8. NSS mastera s `SSOE` je v klidu 1 a od prvního přenosu 0 až do vypnutí `SPE` (TRM 14.2.1: 0 při vysílání).
- **Potvrzené TRM proti dřívějšímu emulátoru:** reset portů přes `RCC_APB2PRSTR`, analogový režim vypne Schmittův obvod pro všechny vstupy (7.2.9), `PA12_RM` a `TIM1_IREMAP` (7.3.2.1).
- **Možnosti:** (a) chovat se jako čip; (b) chovat se podle TRM.
- **Doporučení:** (a), provedeno: emulátor má zrcadlit čip.
- **Dopad na firmware:** na zámek konfigurace se nedá spolehnout; registry GPIO se píšou jen po slovech; hodiny portu a AFIO se zapínají před nastavením, jinak se zápis ztratí (dřív to emulátor jen ohlásil varováním); před změnou `EXTICR` čáru vypnout, nebo potom smazat `INTFR`.
- **Blokuje:** nic.

### Q-032: ADC se na čipu chová jinak, než říká TRM
- **Stav:** zodpovězená měřením 2026-12-16 (přeneseno chování čipu podle vzoru Q-029, zadavatel na vědomí)
- **Kontext:** sondy `firmware/probe_adc_a` a `probe_adc_b`, desky A i B, shodné výsledky. Rozpory s TRM V1.3 kap. 9 (podrobnosti `docs/ADC.md`):
  1. `AWD` smaže i další hlídaný převod uvnitř mezí (TRM 9.3.1: maže jen software).
  2. Prahy `WDHTR` a `WDLTR` změněné během převodu platí hned (TRM 9.3.7: až od dalšího převodu). `WDHTR` je po resetu 0x3FF (TRM: 0).
  3. Přerušení hlídače sken nezastaví (TRM 9.3.2, `AWDIE`: zastaví).
  4. Zápis `ISQR` běžící převod nezruší (TRM 9.2.2.3: zruší); zápis `RSQRx` ano, i beze změny hodnoty.
  5. `JDISCEN` převádí vždy po jednom kanálu, `DISCNUM` pro něj neplatí (TRM 9.2.4 ukazuje jen příklad s jedním).
  6. `DISCEN` a `JDISCEN` procházejí sekvenci i bez `SCAN`; `DISCEN` s `CONT` udělá jednu část a skončí (TRM tab. 9-3: režim neexistuje).
  7. Spoušť vložené skupiny z pinu: bit 17 `AFIO_PCFR1` vybírá PD1 / PA2, jak říká tab. 9-2. Popis bitu `ADC_ETRGINJ_RM` (PD3 / PC2) je chybný.
  8. `DLYR` zdrží i `JSWSTART`, `SWSTART` ne (TRM mluví jen o vnější spoušti).
  9. `ADON` spustí převod i s vybranou vnější spouští. TRM o tom mlčí.
  10. Po `ADON` se na `tSTAB` nečeká a výsledek je hned správný (TRM 9.2.2.1 i datasheet prodlevu žádají).
  11. `CALVOL` je po resetu 01 (seznam registrů v TRM: `CTLR1` = 0, popis bitů: 01). Kalibrace s `CALVOL` = 00 všechny výsledky sníží asi o 100 kódů; TRM jen říká „invalid“.
  12. Změna signálu časovače spouští jen přes výstup kanálu (`CCxE`, `MOE`). TRM mluví o „CC1 event“.
- **Potvrzené TRM proti dřívějšímu emulátoru:** `EOC` i s `JEOC`, vložený start ruší a opakuje převod, vložená skupina bez `SCAN` převede jen první kanál, pauza 1 nebo 2 ADCCLK (jen s `JAUTO`).
- **Možnosti:** (a) chovat se jako čip; (b) chovat se podle TRM.
- **Doporučení:** (a), provedeno: emulátor má zrcadlit čip.
- **Dopad na firmware:** čekání na `EOC` po každém převodu skenu nefunguje (přijde jednou na konci, jednotlivé výsledky bere DMA); po zápisu `CTLR1` je před kalibrací nutné mít v `CALVOL` 01 nebo 10; spoušť z kanálu časovače potřebuje `CCxE` a u TIM1 `MOE`; `AWD` je nutné brát přerušením, v cyklu se ztratí.
- **Blokuje:** nic.

### Q-031: USART1 se na čipu chová jinak, než říká TRM
- **Stav:** zodpovězená měřením 2026-12-16 (přeneseno chování čipu podle vzoru Q-029, zadavatel na vědomí)
- **Kontext:** sondy `firmware/probe_usart_a` a `probe_usart_b`, desky A i B, shodné výsledky. Rozpory s TRM V1.3 kap. 12 (podrobnosti `docs/USART.md`):
  1. Příznak `CTS` nejde programem smazat; zápis 0 ho naopak nastaví (TRM 12.10.1: RW0, „cleared by software“). Zruší ho jen reset periferie.
  2. `IDLE` přijde po 10 bitech klidu i s devítibitovým slovem (TRM 12.2: klidový rámec má 10 nebo 11 bitů).
  3. `LBD` se nastavuje i bez `LINEN` (TRM 12.10.5: detekci zapíná `LINEN`).
  4. S `LINEN` přijímač ignoruje bajty, dokud nepřijde přerušení. TRM o tom mlčí.
  5. `FE` se při `ORE` nenastaví, `PE` a `NE` ano. TRM o tom mlčí.
  6. Přerušení s `LINEN` má 13 nul (TRM 12.2: 10 nebo 11).
  7. `BRR` menší než 16 (i 0) vysílá rychlostí pro 16. TRM hodnotu nezakazuje ani nepopisuje.
  8. Při neshodě tří vzorků bitu nerozhoduje většina. TRM o hlasování nemluví, ale program, který s ním počítá jako u STM32, se při šumu zachová jinak.
- **Možnosti:** (a) chovat se jako čip; (b) chovat se podle TRM.
- **Doporučení:** (a), provedeno: emulátor má zrcadlit čip.
- **Dopad na firmware:** první bajt po zapnutí `TE` přijde o 11 bitů později než dosud v emulátoru a každý bajt začíná na hranici bitu; `TC` po samotném zápisu `DATAR` zůstane nastavený, takže čekání na konec vysílání přes DMA skončí hned, když nikdo předtím nečetl `STATR`; s paritou je v `DATAR` i paritní bit.
- **Blokuje:** nic.

### Q-030: TIM1 a TIM2 se na čipu chovají jinak, než říká TRM
- **Stav:** zodpovězená měřením 2026-12-16 (přeneseno chování čipu podle vzoru Q-029, zadavatel na vědomí)
- **Kontext:** sondy `firmware/probe_tim_a` a `probe_tim_b`, desky A i B, shodné výsledky. Rozpory s TRM V1.3 kap. 10 a 11 (podrobnosti `docs/TIM.md`):
  1. `ATRLR` je po resetu 0xFFFF (TRM: 0).
  2. `UG` zastaveného čítače nevynuluje `CNT` (TRM 10.4.6: vynuluje).
  3. `CC1G` výstupního kanálu nenastaví `CC1IF` (TRM 10.4.6: nastaví; známo od 2026-12-14).
  4. Vynucený režim `OCxM` = 100 / 101 se při `CEN` = 0 na pinu neprojeví (TRM 10.3.3: výstup je programový, nezávislý na porovnání).
  5. `OSSI` na výstup nemá vliv: s `MOE` = 0 jsou na pinech vždy klidové úrovně (TRM 10.4.18: bez `OSSI` je výstup vypnutý).
  6. `CAPLVL` úroveň do bitu 16 `CHxCVR` nedal ani při záchytu jedné hrany, ani s `CC1P` = `CC1NP` = 1 (TRM 10.4.1); režim „obou hran“, o kterém TRM mluví, se nepodařilo zapnout.
  7. `LOCK` se uzamkne prvním zápisem `BDTR`, i když je v něm 0 (TRM: „lze zapsat jednou po resetu“, bez upřesnění).
- **Možnosti:** (a) chovat se jako čip; (b) chovat se podle TRM.
- **Doporučení:** (a), provedeno: emulátor má zrcadlit čip.
- **Dopad na firmware:** kdo spoléhá na body 2 a 4 (nulování `UG` před startem, vynucený výstup se stojícím čítačem), uvidí v emulátoru totéž co na čipu.
- **Blokuje:** nic.

### Q-029: TRM říká, že registry běžícího kanálu DMA zapsat nejde, čip je zapsat nechá
- **Stav:** zodpovězená měřením 2026-12-13 (přeneseno chování čipu, zadavatel na vědomí)
- **Kontext:** TRM kap. 8.2.1 (poznámka) a 8.2.2: `PADDR`, `MADDR`, `CNTR` a bity `DIR`, `CIRC`, `PINC`, `MINC` lze psát jen s vypnutým kanálem. Na čipu (`firmware/dma_probe`, deska A) zápis `CNTR`, `PADDR` a `MADDR` při `EN` = 1 platí a projeví se v dalších přenosech. Spoléhá na to `examples/tim1_capture_dma` (A-026). Bity v `CFGR` se neměřily (emulátor jejich zápis přijímá).
- **Možnosti:** (a) chovat se jako čip; (b) chovat se podle TRM a jen varovat.
- **Doporučení:** (a), provedeno: emulátor má zrcadlit čip. Varování „zápis do běžícího kanálu“ by šlo doplnit zvlášť.
- **Blokuje:** nic.

### Q-028: Plánovač desky se zastaví u zařízení I2C s natahováním hodin (skrytá chyba, nalezeno 2026-12-13)
- **Stav:** opravená 2026-12-13 (zadavatel: „Q-028 oprav tady a teď.“), varianta (a)
- **Kontext:** Test `i2c.test.ts` „clock stretching of the device“ (`firmware/i2c_sensor_read`, zařízení `stretchNs: 7000`) po rozšíření modelu J1–J5 končí výjimkou `causal: every chip that has something to do waits for another one (… bug)`; s jinými hodnotami tabulky i v lockstepu `lockstep: chip 0 needs net 1 at … although it has the smallest key (bug)`. **Není to chyba nového modelu:** původní kód (162ce00) selže stejně, když se `data.apb.load` změní z 2 na 4. Kontrola synchronizace události I2C1 (`I2c.linesInvalid` → `NetSet.firstInvalid` → `ClusterDriver.validAt`) vidí pokrytí vlastního čipu (`PinDriver.coveredUntilNs` = `keyTimeNs`) o instrukci za časem události, takže shluk se zařízením nemůže postoupit k času, který událost potřebuje, a plánovač nemá kam pokračovat.
- **Možnosti:** (a) opravit v kontrole synchronizace / v pokrytí čipu (pokrytí čipu pro jeho vlastní událost alespoň do času události); (b) jiná oprava podle analýzy.
- **Doporučení:** (a) jako samostatný úkol s reprodukcí výše; test je do opravy označený `it.fails`.
- **Blokuje:** nic.
- **Příčina a oprava:** `Scheduler.runDue` provádí víc událostí za sebou, ale `nextCycle` obnovoval až na konci. Kontrola synchronizace další události (spouští se před její obsluhou) se ptá na postup čipu (`Machine.progressNs`), který bere `nextCycle`: dostala cyklus už provedené události (např. 55004 při události 55005). Pokrytí vývodu čipu tak bylo o událost kratší, shluk se zařízením (jeho vstupem je čip) nemohl dojet k času události a plánovač desky čip zablokoval, protože na nikoho jiného čekat neměl. Oprava: `popTop` obnoví `nextCycle` po každé vyjmuté události (`packages/core/src/scheduler/scheduler.ts`). Bez opravy padalo 13 ze 17 zkoušených variant tabulky (`data.apb.load`, `data.apb.store`, `irq.entry.base`, `fetch.sram.enter`) v kauzálním plánovači nebo v lockstepu, s opravou žádná a oba plánovače dávají shodný výsledek. Regresní testy: `i2c.test.ts` (natahování hodin, čtyři varianty tabulky) a `scheduler.test.ts`.

### Q-027: Rozsah M16 bez nového hardwaru
- **Stav:** zodpovězená 2026-12-13 (zadavatel: „Další nový HW mít dlouho nebudu, takže jakoukoliv práci ohledně nového hardwaru nedělej.“)
- **Kontext:** M16 chce výsledek ověření všech předpokladů s případem `hwcheck`. Část jich potřebuje hardware, který zadavatel nemá: CH32V00x (Q-020, A-050–A-057), CH32V003J4M6 (A-049), skutečný 24C02 a SSD1306 (A-043), krystal pro CSS (A-047), zdroj napětí pro OPA (A-057).
- **Rozhodnutí:** tyto případy se do M16 nepíšou ani neměří; v `ASSUMPTIONS.md` dostanou výsledek „neověřitelné bez HW (Q-027)“ a M16 se kvůli nim neblokuje. Ostatní se ověří na dvou deskách CH32V003 (`docs/ukoly/`).
- **Blokuje:** nic.

### Q-026: Přerušení přesně při usínání zasekne čip: přenést do emulátoru?
- **Stav:** zodpovězená (2026-12-12; zadavatel připojil první desku a rozhodnutí nechal na agentovi): (a), implementováno, viz A-037
- **Kontext:** `docs/PROGRAMATOR.md`, „Pasti spánku“ bod 2 a 3. Obě desky se zaseknou na stejných pozicích, není to vliv programátoru ani vada kusu.
- **Možnosti:** (a) emulátor čip zasekne stejně a ohlásí varování, proč; (b) jen varování, čip běží dál; (c) nechat jen v dokumentaci.
- **Zdůvodnění:** (b) by nechalo projít firmware, který na čipu zamrzne; samotné zaseknutí bez varování by nikdo nerozluštil.
- **Blokuje:** nic.

### Q-025: Co z vlivu programátoru a spánku přenést do emulátoru
- **Stav:** zodpovězená (2026-12-12, zadavatel: „Tyto nálezy samozřejmě přenes do emulátoru“, varianta (a)); implementováno, viz A-019, A-027, A-037, A-045
- **Kontext:** `docs/PROGRAMATOR.md`. (1) Probuzení z `wfi` trvá na čipu 22–47 µs a jde po mřížce 603 taktů HSI; emulátor má 2 takty. (2) Bez programátoru nejdou `DMDATA0/1` zapsat a drží náhodnou hodnotu; emulátor v profilu `standalone` zápis přijme. (3) `RSTSCKR` po zapnutí: čip jen `SFTRSTF`, emulátor `PORRSTF | PINRSTF`.
- **Možnosti:** (a) opravit všechny tři; (1) je rozšíření struktury modelu (§5.11.4): nové parametry „první okamžik“ a „krok mřížky“ v taktech HSI, `irq.wake` zůstane na režii; (b) jen (2) a (3), spánek nechat; (c) nic.
- **Doporučení:** (a). Firmware, který na `wfi` spoléhá, se dnes v emulátoru tváří stokrát rychlejší než na čipu.
- **Blokuje:** nic.
- **Při implementaci navíc:** s MIE = 0 `wfi` nic neprobudí (rozpor s původním §5.10, změřeno, opraveno v emulátoru i v našich ukázkách) a tovární `START_MODE` = 1 nesmí čip zastavit v bootloaderu.

### Q-024: Model se od čipu liší: co a v jakém pořadí upravit
- **Stav:** **uzavřená** (2026-12-19): chování (a) zadavatel 2026-12-12 schválil a je opravené (`docs/MERENI-2026-12-12.md`, „Opravené chování“); časování (b, c) zadavatel 2026-12-13 schválil („Schvaluji J1-J5, proveď.“) a je implementované (`docs/TIMING.md`, „Rozšíření modelu“). Etapa 4 a závěrečné měření (U3, 2026-12-19) zbytek doměřily; zadavatel 2026-12-19 rozhodl o Q1 až Q8 „podle doporučení“ ([ukoly/U3-nalezy.md](ukoly/U3-nalezy.md) oddíl 5) a U4 je provedl ([ukoly/U4-nalezy.md](ukoly/U4-nalezy.md)): závěrečné protokoly jsou v `calibration/`, validační test běží na nich, zbytek je vyjmenovaný a k potvrzení v Q-039.
- **Kontext:** První měření (`docs/MERENI-2026-12-12.md`). Základní instrukce sedí; liší se skoky, souběh na sběrnici, DMA, přerušení s HPE a několik chování jádra. Tabulka ani model se nezměnily (ZADANI.md §5.11.4).
- **Možnosti:** (a) nejdřív chování (`mtval`, `fence.i`, `INTSYSCR`, `mtvec`, `mimpid`, úroveň požadavku EXTI, rámec HPE): jasné a nezávislé na časování; (b) nejdřív časování, které jde opravit jen daty (`fence`, čtení GPIO, DMA na přenos); (c) rozšíření struktury modelu (skok do flash, souběh na sběrnici, HPE, DMA).
- **Doporučení:** (a) hned, (b) a (c) společně. Probuzení z `wfi` je prověřené (Q-025). Druhý kus změřen 2026-12-12 se stejnými čísly.
- **Analýza (2026-12-13):** [ANALYZA-Q024.md](ANALYZA-Q024.md): rozdíly vysvětluje pět jevů (J1 skok a `fence` vždy začínají nový proud fetch, J2 souběh dat a fetch na stejné sběrnici, J3 vstup do přerušení a HPE souběžně, J4 přerušení vyvolané zápisem o instrukci později, J5 DMA zdržuje jen na společné sběrnici). Doporučení: schválit J1–J5 jako jedno rozšíření, podrobnosti předem doměřit v etapě 4 (`docs/ukoly/U2A-etapa4-casovani.md`). Zadavatel schválil 2026-12-13.
- **Blokuje:** nic (protokoly 2026-12-12 zůstaly jako historie, do `calibration/` šly závěrečné, rozhodnutí 5.10).

### Q-023: Test `emu calibrate` ve Windows (kritérium M24)
- **Stav:** zodpovězená 2026-12-12: zadavatel pustil `pnpm --filter @ch32v003/cli test` na Windows 10 nad `4f56bb6`; `calibrate.test.ts` prošel celý (18/18), tag `m24` je na tomto commitu. Jeden test mimo M24 spadl (`cli.test.ts`, zopakování neúspěšného běhu z `repeat.md`): příkaz měl zpětná lomítka. Opraveno v následujícím commitu a ve Windows potvrzeno (`apps/cli` 37/37).
- **Kontext:** Kritérium M24 (`faze/F10`) chce test celého postupu s náhradním `minichlink` zelený na Linuxu **i ve Windows**. Na Linuxu je zelený (`apps/cli/test/calibrate.test.ts`, 2026-12-12). Windows tady k dispozici není a CI (`.github/workflows/ci.yml`, matice Ubuntu + Windows) běží až po pushnutí na GitHub.
- **Možnosti:** (a) pustit ve Windows `pnpm install` a `pnpm --filter @ch32v003/cli test` (nebo pushnout na GitHub a podívat se na CI); (b) otagovat `m24` bez běhu ve Windows.
- **Prověřeno čtením kódu (2026-12-12):** cesty přes `node:path` a `tmpdir()`, spouštění náhradního `minichlink` přes `process.execPath`, hledání `minichlink.exe`, `Path` i `PATH`, konce řádků (`.gitattributes` `eol=lf`, `\r` se z logu odstraňuje). Problém se nenašel; běh ve Windows to nenahrazuje. Zadavatel 2026-12-12: otestuje na Windows 10; `f10` je přenesená na sdílení, čeká se na výsledek.
- **Doporučení:** (a).
- **Blokuje:** tag `m24`.

### Q-022: `emu calibrate` na skutečném čipu
- **Stav:** **na Linuxu ověřeno 2026-12-19** (U3): `pnpm emu calibrate --part CH32V003F4P6 --programmer <S> --runs 2` na obou deskách (WCH-LinkE 2.18, `minichlink` z ch32fun `6fb28a8`) nahrál všechny čtyři obrazy, zachytil terminál, uložil protokoly (`calibration/2026-12-19/final/`), spustil validační test a vypsal zprávu s nesouladem struktury a neshodami (`"valid": false`, očekávané, [ukoly/U3-nalezy.md](ukoly/U3-nalezy.md)). Nález: `--timeout 3m` z nápovědy parser nebral (jen `s`), opraveno; etapa 4 trvá při zatíženém stroji přes 3 minuty, proto `--timeout 8m`. **Windows** čeká na zadavatele podle P29 a, postup v [CALIBRATION.md](CALIBRATION.md) odd. 3a; neblokuje M16.
- **Kontext:** Celý postup `emu calibrate` je ověřený jen s náhradním `minichlink` (emulátor místo čipu, `apps/cli/test/calibrate.test.ts`). Testy běžely jen na Linuxu (ve Windows je potřeba je pustit). Se skutečným WCH-LinkE neověřeno: výstup `minichlink -T` (texty chyb jsou převzaté ze zdrojů ch32fun), nahrání binárního obrazu, běh na Windows, a zda validační test projde na naměřených číslech (kde model neodpovídá, tabulka vyjde `"valid": false` a zpráva vyjmenuje neshody).
- **Postup:** `pnpm emu calibrate --part CH32V003F4P6 --minichlink <cesta> --runs 2` (`docs/CALIBRATION.md`), pošlete soubory z `calibration/`. Pro CH32V00x totéž s `--part` vašeho dílu. Spojí se s M16.
- **Oprava dřívějšího postupu:** `docs/CALIBRATION.md` do M23 říkal nahrát `calibration.elf` přes `minichlink -w`; `minichlink` ELF neumí (zapíše ho jako surová data). `emu calibrate` si binární obraz vyrábí sám.
- **Blokuje:** nic (M16).


### Q-021: Ruční ověření M23: díl v UI, smíšená deska, ERC v logu
- **Stav:** zodpovězená 2026-12-12: zadavatel prošel body a v prvním kole nahlásil, že varování `W-ELF` se neukáže, uložená deska nenajde firmware, popis pravidla ERC se nedá najít a **Open ELF…** nepatří jasně k čipu. Opraveno (`4c1e43a`, `88a7eae`, `c177c3a`, `f7ccd55`), po přezkoušení potvrdil, že je vše v pořádku; tag `m23` nastaven.
- **Kontext:** Automaticky ověřeno: smíšená deska CH32V003 + CH32V006 (`mixed-board.test.ts`: `uart_ping` oběma směry, I2C master / slave oběma směry, kauzální = lockstep, zastavení v řezu, krok zpět, soubor relace), pravidla `ERC-005`…`ERC-008` (`erc-voltage.test.ts`, každé má test, který ho vyvolá, i test, který ne), `part-select.test.ts` (výběr dílu v okně a `board.json`), lekce 6 (`lessons.test.ts`), CLI přes dva díly nezávisle na `--jobs` (`cli.test.ts`), GDB k jádru V2C (`gdb-v2c.test.ts`: `mul` v disassembly i při `stepi`). Neověřeno: vzhled a srozumitelnost v Electronu, chování ovládacích prvků v okně.
- **Postup:**
  0. `pnpm dev`, na výchozí desce (bez otevřeného příkladu) vyber v panelu čipu jiný díl (např. `CH32V006F8P7`): deska se postaví znovu bez chyby; **Save board…** ji uloží.
  1. **? Lessons → Examples → `mixed-ping`**: čip A je CH32V003F4P6, B CH32V006F8P7 (`part` v bloku čipu). **Run**: konzole A vypíše `A: done ok=5 err=0`.
  2. V panelu čipu B vyber v seznamu dílů jiné pouzdro (`CH32V006K8U7`, QFN32): deska se postaví znovu se stejným firmwarem a blok čipu ukáže nový díl a pouzdro. Vyber `CH32V006D8U7` (QFN12 nemá PD2 ani PD3): srozumitelná chyba, deska zůstane. Vyber `CH32V003F4P6` pro B: v panelu **Warnings** (dole) je hned `W-ELF` (firmware pro jádro V2C, instrukce `zmmul`); po **Run** firmware B spadne (má jen 2 KB RAM) a deska nekomunikuje.
  3. **Examples → `mixed-ping-5v`** (CH32V003 na 5 V, CH32V006 na 3,3 V): v panelu **Warnings** je `ERC-008` (síť mezi různými napájeními) a po prvním odeslaném bajtu `ERC-005` (5 V do vstupu s limitem 3,6 V); po najetí myší na podtržený kód pravidla bublina ukáže jeho popis a zdroj.
  4. **Lekce 6** projít sám i přes „Do it for me“.
  5. **Save board…** (otevře dialog) uloží `board.json` s vybranými díly a firmwarem; **Open board…** ho načte odkudkoli. U desky z příkladu vznikne vedle souboru složka `<jméno>.firmware`; u desky otevřené přes **Open board…** se jen přepočítají cesty. Když v `board.json` přepíšeš `firmware` na neexistující soubor, deska se otevře bez něj a řekne, který chybí.
  6. Panel **Peripherals** čipu B nabízí USART2, TIM3, OPA, TIM1, TIM2 …; čip A jen periferie CH32V003.
  7. V panelu **Board** klikni na čip B a v jeho liště dej **Open ELF…** `firmware/prebuilt/calibration-v00x.elf`: jméno firmwaru u čipu B se změní, čip A zůstane.
  8. CLI: `pnpm emu sweep --board docs/boards/mixed-ping.gen.mjs --param part=CH32V003F4P6,CH32V006F8P7 --seeds 1..3 --until 20ms --expect var:A.g_ok==5 --expect noerc` projde, výpis ukazuje díl každého čipu.
  9. (Volitelně) `gdb-multiarch` k čipu B: `x/2i blk_mul_c32`, `stepi` provede `mul`.
- **Možnosti:** (a) potvrdit; (b) nahlásit, co nefunguje nebo je nesrozumitelné.
- **Doporučení:** (a) po projití bodů 1–8, asi 20 minut.
- **Blokuje:** tag `m23`.

### Q-020: `adc_polled` na CH32V00x: start převodu zápisem do `CTLR2`
- **Stav:** na CH32V00x **neověřitelné bez HW** (zadavatel CH32V00x nemá a mít nebude, Q-027; ověří až uživatel s čipem, M24); neblokuje. Na CH32V003 změřeno 2026-12-13, že zápis měnící i jiný bit konverzi **nespustí** (`DMAPROBE adc conversion-before-dma-bit`, `docs/ukoly/U2A-nalezy.md`), tedy jako v (c). Emulátor to pro CH32V003 převzal (A-024), CH32V00x zůstává u (a).
- **Kontext:** `examples_x00x/adc_polled` startuje převod příkazem `ADC1->CTLR2 |= ADC_FLAG_STRT` (`ADC_FLAG_STRT` = 0x10) a nastaví `EXTSEL` = 000 (ne SWSTART). V RM CH32V00x je bit 4 `CTLR2` `TGREGU` (volba spouště z OPA), nikoli start; `SWSTART` je bit 22. RM (9.3.3, `ADON`) říká: „When this bit is 1, writing a 1 will start a conversion, if any other bits are changed, a new conversion will not be started.“ Příklad tedy podle písmene RM nemá převod odstartovat (zápis mění `TGREGU`), v ch32fun ho ale autor spouští a čeká na `EOC`. Model ADC V003 (A-024) startuje při každém zápisu `ADON` = 1 do zapnutého ADC bez vnějšího spouštěče.
- **Možnosti:** (a) ponechat chování V003 (převod startuje; příklad `adc_polled` projde, jak ho autor zamýšlí), do měření na čipu; (b) řídit se písmenem RM (příklad se v emulátoru zasekne ve smyčce na `EOC`); (c) startovat jen když se bity `CTLR2` kromě `ADON` nezmění.
- **Doporučení:** (a), potom `HWCHECK.ADC_V00X` na čipu CH32V00x (zadavatel čip nemá, ověří až uživatel s `emu calibrate`, M24).
- **Blokuje:** nic. Použito (a) (A-052); test `v00x-examples.test.ts` ověřuje, že `adc_polled` na CH32V002 a CH32V006 vypisuje správný kód.

### Q-019: Ruční ověření webu dokumentace a nápovědy v aplikaci (M18)
- **Stav:** zodpovězená 2026-12-06: zadavatel v druhém kole prošel všechny body, web, lekce na webu i nápověda v Electronu jsou v pořádku; tag `m18` nastaven. Druhé kolo přidalo tři úpravy: **`?` i v horní liště** (sekce *Top bar* stránky *The window and its panels*), **přepínač tématu v aplikaci** (*theme: system / light / dark* v horní liště, uložené v `emulator-settings.json`, platí pro všechna okna včetně dokumentace přes `nativeTheme.themeSource`, `shared/theme.ts`) a **rámeček „Show me“ na webu nepřekrývá horní menu stránky** (kreslí se pod navigací a ořízne se na jejím okraji, `TourOverlay` `topInset`; panel Lessons je také pod navigací). **První kolo (2026-12-06)** odhalilo: breakpoint na řádku 114 „nešel“ (panel Source ukazoval čip A a neříkal to), „source file not found …/ch32fun/ch32fun.h“ s nefunkčním tlačítkem Map, osekaný widget bez Continue back, posuvníku a Export session, odbytou stránku o ladění pozpátku. **Opraveno:** web ukazuje celé okno aplikace (`EmulatorView`) i s panelem Lessons a *Show me*; zdroje ch32fun jsou součástí lekcí (`firmware/vendor/ch32fun`); panel Source říká, čí je (*chip A*), a srozumitelně hlásí řádek bez kódu; mapování adresáře se v prohlížeči neukazuje; stránky *Board time and cuts* a *Going back in time* (dřív *Checkpoints…*) přepsané s návodem krok za krokem a diagramem; lekce 4, krok 6 se na webu nezasekne (podmínka i „B stojí znovu na řádku 114“). Ověřeno v prohlížeči: všech pět lekcí přes „Do it for me“ a návody obou stránek krok za krokem. - **Kontext:** Automaticky ověřeno: `apps/docs/test/worker.test.ts` (živý emulátor ve Workeru dá pro lekce 1 a 4 stejnou konzoli a stejné hrany sítí jako `core` v Node), `pages.test.ts` (odkazy, lekce, hodnoty), `apps/desktop/test/help.test.ts` (každé `?` vede na existující stránku a sekci, okno dokumentace servíruje jen soubory webu), sestavení webu bez mrtvých odkazů (`pnpm --filter @ch32v003/docs build`, CI), smoke test v Electronu (`SMOKE DOCS OK`: lekce z webu načtená ze schématu `ch32docs`, živý emulátor ve Workeru nastartuje a vypíše výstup firmwaru). V prohlížeči (Chromium panel) prošly přes „Do it for me“ lekce 1 a 4 celé. Neověřeno: srozumitelnost a správnost textů, vzhled (světlé i tmavé téma, úzké okno), chování v Electronu na Linuxu se skutečným oknem.
- **Postup:**
  1. `pnpm --filter @ch32v003/docs build && pnpm --filter @ch32v003/docs preview`, otevřít `http://localhost:4173`. Projít stránky Getting started, Concepts (5), Guides (3), Reference (5): jsou texty pravdivé a srozumitelné, jsou v nich chyby nebo věci, které chybí? Výstupy v textech (konzole blinku, perioda 200,1 ms, 8,7 µs jeden bit UARTu) vznikly při sestavení.
  2. **Živý emulátor na stránkách** (Getting started, Board and nets, Board time and cuts, Going back in time): je to stejné okno jako v aplikaci (bez prvků GDB). Na *Board time and cuts* a *Going back in time* projít číslované kroky „Try it“: odpovídá to, co se děje, textu? Rozumí tomu nováček?
  3. **Lekce na webu** (`/lessons/`): panel Lessons v rohu jako v aplikaci, *Show me* zvýrazní prvek. Všech pět projít sám podle textů a jednou přes „Do it for me“.
  4. Světlé i tmavé téma webu (přepínač vpravo nahoře), užší okno (≈ 1000 px): panely čipu se složí do jednoho sloupce, nic nepřetéká. Panel Source nikde nehlásí „source file not found“ (kromě kódu kompilátoru, např. dělení: tam odkáže na Disassembly).
  5. **V aplikaci** (`pnpm --filter @ch32v003/docs build && pnpm --filter @ch32v003/desktop build`, pak spustit; nebo `pnpm dev` po sestavení webu): **Help → Documentation** (F1) otevře okno s webem, a to i **bez sítě** (odpojit síť); lekce v něm mají funkční živý emulátor. **Help → Lessons** otevře panel lekcí.
  6. **`?`** v rohu každého panelu (Board, Console, Source, Disassembly, Registers, Pins, Peripherals, Memory, Logic analyzer, Warnings) otevře správnou sekci stránky *The window and its panels*. Odkaz na vnější adresu (v textech jsou) se otevře v **systémovém prohlížeči**, ne v okně.
  7. Lekce 1–5 v aplikaci a na webu jdou projít ze stejných dat: stejné kroky, stejné texty.
- **Blokuje:** nic.

### Q-018: Ruční ověření lekcí 1–5 v Electronu (M17)
- **Stav:** zodpovězená 2026-12-06: zadavatel prošel lekce 1–5 v Electronu, v pořádku; tag `m17` nastaven. Ruční ověření vedlo k opravám: pasivní kroky čekají na Next (`advance: manual`), zvýraznění je výchozí, rámeček se ořezává k rolovacímu panelu, `addrToLine` dává přednost řádkům `is_stmt` (jako GDB), Step / Step over / Step out a panely Source, Memory, Peripherals fungují i u čipu, který spí na `wfi`, když deska stojí (lekce 4, krok 5).
- **Kontext:** Automaticky ověřeno: `lessons.test.ts` (každá lekce projde referenčním řešením po protokolu okna, před krokem jeho podmínka neplatí, po něm ano), `lessons-format.test.ts` (formát, kotvy v komponentách, odkazy na desku a firmware), `guide.test.ts` (otevření desky z dat, galerie, store, všechny druhy podmínek); v prohlížeči (`pnpm --filter @ch32v003/desktop mock`, `?mock`) prošla lekce 2 celá přes „Do it for me“. Co automat neověří: srozumitelnost textů, to, že rámeček leží na správném místě, vzhled v obou tématech, Electron (okno, odtržený panel, otevření odkazu v systémovém prohlížeči).
- **Postup (Linux, `pnpm dev`):**
  1. Tlačítko **? Lessons** v liště: panel se seznamem pěti lekcí a záložkou Examples; zavře se křížkem; po restartu si pamatuje průběh (u lekce „step n of N“ nebo „finished“).
  2. **Lekce 1** (Blink and printf): projdi ji sám podle textů (Run → konzole „blink 1“ → LED bliká → Pause → max speed). U každého kroku zkus **Show me** (rámeček kolem správného prvku, sleduje změnu rozložení) a na druhém průchodu **Do it for me**. Po splnění kroku se průvodce po chvíli posune sám (zelené „✓ Done“).
  3. **Lekce 2** (Breakpoints): breakpoint **klikem do okraje řádku 29** (rámeček ukazuje tento okraj), Run, Step, Step over, Continue, Step into (dvakrát Step), Step out. Zdrojový panel musí ukázat `debug_target.c` hned, bez mapování kořene zdrojů.
  4. **Lekce 3** (Button): tlačítko **press** podržet (nebo „hold“) → konzole „button pressed 1 times“, pustit, zapnout sítě BTN a LED v logickém analyzátoru, stisknout znovu (LED zhasne).
  5. **Lekce 4** (Two chips): vybrat čip B klikem na jeho blok, breakpoint na řádku 114, Run: zastaví se celá deska; vybrat čip A (ukazuje stav ve stejném okamžiku), Step na A, Continue.
  6. **Lekce 5** (Going back in time): breakpoint, Run, Step, Step back („in the past“ se rozsvítí), Continue back (začátek záznamu), posuvník doprava.
  7. Zkus Back / Next, „Start over“ a „Continue at step n“ po zavření a znovuotevření lekce (deska se otevře čistá a dojde ke kroku n).
  8. Tmavé i světlé téma (přepnutí v systému): panel a rámeček jsou čitelné. Galerie **Examples**: otevři `blink-leds`, `uart-ping`, `i2c-oled`; deska se vymění, panely ukazují nové čipy a konzole je prázdná.
  9. Texty lekcí: srozumitelné? Něco se má přeformulovat, přidat, vynechat? (Angličtina, M17 je zdrojem pro web v M18.)
- **Co se při ověření ptá:** je-li rámeček na špatném místě, uveď lekci a krok; je-li krok splněn dřív nebo později, než čekáš, také.
- **Blokuje:** nic.

### Q-017: Ruční ověření ladění pozpátku a souboru relace v UI a ve VS Code (M15)
- **Stav:** zodpovězená 2026-12-06: zadavatel ověřil kroky 1–5 (UI) a 6 (VS Code + Native Debug); tag `m15` nastaven
- **Kontext:** Automaticky ověřeno: `reverse.test.ts`, `session.test.ts`, `gdb-reverse.test.ts` (skutečný `gdb-multiarch`), `apps/desktop/test/reverse.test.ts`, paměť v `BENCHMARKS.md`. Ruční ověření odhalilo a vedlo k opravám: neexistující názvy souborů v návodu a pád utility procesu při chybějícím `EMU_BOARD`; Continue back bez breakpointů přehrával celý záznam (9 s); konzole nesledovala časovou osu; posuvné a mizící tlačítka; skok z relace GDB neobnovil okno (událost `jumped`); přidány klávesy VS Code (F5/F6/F8/F10/F11), Step over / Step out, sbalitelné panely (`emulator-settings.json`). Modální dialog při skoku zrušen (skok je okamžitý).
- **Rozhodnutí o VS Code (§10.5):** vlastní DAP adaptér se nevyvíjí; Cortex-Debug `stepBack` nemá, Native Debug ano a funguje (ověřeno zadavatelem); jinak konzole GDB. **Omezení ponecháno:** řádkový Step Back / `reverse-step` přes dlouhou smyčku (`Delay_Ms`) trvá prakticky neomezeně (`docs/REVERSE.md`, Omezení).
- **Blokuje:** nic.

### Q-016: Kauzální plánovač dává u dlouhého volání jiný výsledek než lockstep (nalezeno v M15)
- **Stav:** vyřešená 2026-12-17 opravou plánovače (možnost b)
- **Kontext:** `Board` s `uart_ping` (dva čipy, `scheduler: causal`) a délkou dávky `batchNs` 3 ms nebo 10 ms dá po 8,347 ms **jiný stav** než lockstep nebo kauzální s dávkou 1 ms / 100 µs (čip A usne po prvním kole, historie `chip0.PD5` končí v 2,2 ms; B má nevyřízené přerušení). To porušuje §13 „nezávislost výsledku na plánování“ (délka dávky). Živé dávky mají 1 ms (výchozí) a méně, proto se to v aplikaci neprojevilo; objevilo se, když jsem přehrával záznam jedním dlouhým voláním. Reprodukce: dvě desky `uart_ping`, `batchNs` 1 ms a 10 ms, `runUntilTime(8 347 104)`, `describeBoard`.
- **Možnosti:** (a) nechat a přehrávat po dávkách (stav M15: `Board.runSilentTo` dělí běh na úseky `batchNs`, test „a replay is the run“); (b) opravit plánovač (vlastní úkol: příčina je pravděpodobně v odvození událostí z historie USART RX / horizontů při dlouhém úseku, `docs/CAUSAL.md`); (c) zakázat `batchNs` > 1 ms.
- **Doporučení:** (a) teď, (b) jako samostatný úkol před F7 (kalibrace běží na krátkých dávkách, nepostiženo).
- **Příčina a oprava:** čip, který ještě nic nesledoval, předběhl souseda o víc, než trvá rámec, zapnul přijímač USART s úrovní ze staré historie a běžel dál bez horizontu. Totéž platilo pro všechny přijímače. Zápis, který přijímač zapíná, teď počká na ostatní budiče a ukončí úsek ([CAUSAL.md](CAUSAL.md) pravidlo 5). Test `causal-vs-lockstep.test.ts` (dávky 3 a 10 ms) a `receiver-start-multi.test.ts`. Přehrávání jde po dávkách dál.
- **Blokuje:** nic.

### Q-015: Polarita `STANDBY_RST`, tovární option bytes a `FLASH_STATR` na skutečném čipu (M14)
- **Stav:** zodpovězená měřením 2026-12-17 (`firmware/probe_flash_b`, desky A i B)
- **Výsledek:** platí SDK a ch32fun: s bitem `STANDBY_RST` = 1 program po standby pokračuje, s 0 se čip resetuje už při vstupu (i bez zdroje probuzení), SRAM zůstane a `RSTSCKR` neukáže žádný příznak. Tovární `USER` 0xF5, `RDPR` 0xA5, data 0xFF, `WRPR` samé 1, `FLASH_OBR` 0x03FFFFD4, `FLASH_STATR` 0x8000. Emulátor se tím řídí (A-045, `docs/FLASH.md`).
- **Kontext:** TRM kap. 16.5 a SDK / ch32fun se v polaritě `STANDBY_RST` (USER bit 2) rozcházejí: TRM „1 = low-power reset zapnut“, `ch32v003hw.h:3233–3235` (`OB_STDBY_NoRST = 0x0004`) a příklad `optionbytes` „1 = bez resetu“. Emulátor jde podle SDK (výchozí bit = 1 → standby nic neresetuje, příklady `standby_autowake` a `standby_btn` jsou pak funkční). Dále: tovární obsah option bytes a hodnoty `FLASH_OBR` / `FLASH_STATR` po resetu (A-045: `OBR` = 0x03FFFF7C, `STATR` = 0x8000).
- **Možnosti:** (a) změřit na čipu (do 10 minut): `printf` z `FLASH->OBR`, `FLASH->STATR`, `OB->USER`, `OB->RDPR`, `OB->Data0`; potom firmware `standby_autowake` (probudí se se zachovaným `counter`, nebo restartem se zprávou „low power example“?); (b) ponechat SDK a ověřit v M16.
- **Doporučení:** (a), údaje se zapíšou do A-045 a `docs/CALIBRATION.md`.
- **Blokuje:** nic.

### Q-014: Ruční ověření displeje SSD1306, hodnot zařízení a panelů I2C1 / SPI1 v UI (M13)
- **Stav:** zodpovězená 2026-12-03: zadavatel opakovaně ověřil kroky 3 a 4 po opravách bez problémů (kroky 1, 2, 5 prošly 2026-12-02), tag `m13` nastaven na `2ae8a9a`
- **Kontext:** Automaticky ověřeno (`i2c.test.ts`, `spi.test.ts`, `cluster.test.ts`, `controller.test.ts`, `apps/cli`): framebuffer SSD1306 po I2C i SPI, obraz panelu, čip jako slave proti skriptovanému masteru i druhému čipu, hodnota z UI (`setDeviceValue`) dojde do firmwaru, 24C02 s ACK pollingem, NACK, natahování hodin, 1 master + 10 slave, kauzální = lockstep, snímek uprostřed přenosu. UI v běžném prohlížeči (`?mock&demo=oled`: panel 128 × 32 ukazuje vzor a úhlopříčky; `?mock&demo=sensor`: změna `temp` na 777 se projeví ve výpisu). **Neověřeno** (agent v Electronu neklikal): totéž v aplikaci.
- **Průběžný výsledek (2026-12-02, zadavatel):** kroky 1 (i2c-oled, 0,44×), 2 (spi-oled, 0,5×) a 5 (spi-master-slave, 0,08×) v pořádku. Krok 3: hodnota v poli se přepisovala zpět na 1234 a UI bylo zahlcené (Pause až po 10 s). Příčina: každý kousek výstupu ladicího `printf` byl samostatná zpráva a vyměnil `views` v úložišti (překreslení všech panelů čipu) a pohled na desku přepisoval rozepsané pole při každé publikaci; opraveno (výstup sloučený na publikaci a zapisovaný nejvýš 10× za s, `DeviceValueInput.vue` s vlastním konceptem). Krok 4: LED blikala s periodou ≈ 1 ms (master měl mezi transakcemi 0,2 ms) a UI ukazovalo průměrný jas; deska změněna na 500 ms / 500 ms. Kroky 3 a 4 po opravách zopakovány 2026-12-03 bez problémů.
- **Možnosti:** (a) projít „Kontrolní seznam ručního ověření M13“ v `docs/UI.md` (5 kroků, asi 15 minut); (b) schválit tag `m13` bez ruční části.
- **Doporučení:** (a).
- **Blokuje:** tag `m13`.

### Q-013: Návrh událostmi řízených součástek v plánovačích desky (M13: I2C / SPI zařízení)
- **Stav:** zodpovězená 2026-11-30: zadavatel zvolil variantu (a″) „součástky jako tažené uzly ve shlucích“
- **Rozhodnutí:** (a″), navržená po rešerši (QEMU a Renode modelují I2C transakčně, Wokwi na úrovni pinů s jednou globální frontou; PDES řízená poptávkou). Součástky s chováním propojené sítěmi, které samy budí, tvoří **shluk** s vlastní frontou událostí (data), serializovatelným stavem a lookaheadem. Plánovače desky je **nespouštějí**: vrstva sítí (`NetSet`) shluk posune (`advanceTo`) v pořadí klíčů `(t, N + pořadí, seq)` vždy, když se čte síť, kterou shluk budí, a to nejvýš tam, kam sahají historie jeho vstupů od čipů. Shluk tedy nikdy nepředbíhá své vstupy; čtení, na které ještě nejsou vstupy pokryté, vrací „neplatné“ a stávající `needSync` nechá zaostávající čip doběhnout. Etapa 1: horizonty konzervativně přes pokrytí historií shluku (plánovače beze změny), `hasWatcher` v lockstepu tranzitivně přes shluk. Etapa 2 (jen rychlost): shluk jako uzel LBTS v `computeHorizons` (E = min(vlastní příští událost, E vstupů + lookahead)). Rollback: snímek shluku na začátku fáze, při obnově čipu, který do shluku vede, se shluk vrátí a jeho historie zkrátí; dopočítá se znovu líně. `settle`/`normalizeAtCut` posunou shluky k řezu (kanonický stav). Popis v `docs/CAUSAL.md`.
- **Kontext:** M13 požaduje modely zařízení (generické I2C / SPI zařízení, EEPROM 24C02, OLED SSD1306) jako **součástky s chováním**: dekódují průběh na sítích z historie, mají vlastní naplánované události, serializovatelný stav a lookahead, a podle ZADANI.md §6.4 jsou uzly LBTS. Dosavadní součástky (`components/`: rezistor, tlačítko, LED, generátor, analogový zdroj) jsou čisté funkce času nebo se mění jen na hranicích dávky; **plánovače desky (`board/lockstep.ts`, `board/causal.ts`) žádné součástky s vlastními událostmi neznají**: klíč `(čas, index, pořadí)` mají jen čipy. Zadání (§6.1) říká „rozhraní součástky navrhni v M4 tak, aby M12 a M13 nevyžadovaly přepis“, což pro součástky s událostmi nestačí: je potřeba rozhraní `nextEventNs`, `runTo(klíč)`, `sensitiveInputs()`, účast ve výpočtu horizontů a v zarovnání (snímky součástek při rollbacku, `Board.align`) i v `Board.settle`.
- **Možnosti:** (a) rozšířit oba plánovače o uzly součástek s vlastním klíčem (index N + pořadí) podle §6.4 (nejpřesnější, největší zásah do M9, rollback součástek přes jejich snímky); (b) emulovat zařízení I2C / SPI jako **součást čipu protistrany** v řidiči desky: každé zařízení je „virtuální čip“ s jednoduchým jádrem (stavový automat bez CPU) v `Board.chips` s vlastním indexem a plánovačem, takže plánovače beze změny zacházejí s ním jako s čipem (menší zásah, ale zařízení se v UI tváří jako čip a nejde o `components/`); (c) odložit modely zařízení a v M13 dodat jen I2C1 a SPI1 čipu s druhým čipem jako protistranou (`i2c_slave`, `spi_slave`, `i2c_master_slave`, `spi_master_slave`), modely zařízení až po (a).
- **Doporučení:** (a), zapsat jako samostatný krok M13 před I2C / SPI zařízeními; I2C a SPI čipu (c) jdou nezávisle na rozhodnutí.
- **Blokuje:** modely zařízení M13 (generické I2C / SPI zařízení, 24C02, SSD1306, `i2c_oled`, `spi_oled`, 10 slave na sběrnici); I2C1 a SPI1 jako periferie čipu **neblokuje**, ale v tomto sezení nebyly dokončeny (viz `docs/PREDANI.md`).

### Q-011: Ruční ověření panelů a analogového posuvníku v UI (M11, M12)
- **Stav:** zodpovězená 2026-11-30: zadavatel provedl ruční ověření v Electronu, tagy `m11` a `m12` jsou nastaveny
- **Výsledek:** ověřeno zadavatelem: A (M11, `tim-capture.json`, kroky A1–A9) a B (M12, `adc-pot.json`, kroky B1–B8) prošly celé, bez výhrad. Při prvním průchodu A nalezené vady jsou opraveny před tímto potvrzením (commit `de0cd24`): dlouhý výstup `input_capture` zpomaloval celé UI (konzole je jen oříznutý konec s omezeným úložištěm), panel Peripherals se po zapnutí „live“ neobnovil hned (okamžité neprotínající se čtení s upozorněním při nečinnosti emulátoru), `W-GPIO-AF` na PC6 (piny TIM1 se na okamžik uvolnily při resetu `RCC_APB2PRSTR`; `Tim.moveIdle`). Pause fungovala, UI bylo zahlcené. Rychlost dvoučipové desky `tim-capture` je kolem 0,1× reálného času (oba čipy točí `Delay_Ms`), je to vlastnost emulace, ne vada. Tagy: `m11` na commitu `4abad59` (panel periferií), `m12` na `8a87380` (DMA, ADC, analogový zdroj); opravy z `de0cd24` jsou až za oběma tagy (v `m14`).
- **Kontext:** Automaticky ověřeno: registry a chování TIM1/TIM2, DMA, ADC, příklady ch32fun, kauzální = lockstep (`tim-multi.test.ts`, `causal-vs-lockstep.test.ts`), mapy registrů (`regmap.test.ts`); UI v běžném prohlížeči přes `?mock&demo=capture` (panel Peripherals s dekódovanými registry TIM1, PWM v logickém analyzátoru) a `?mock&demo=adc` (posuvník analogového zdroje mění `adc: 310` → `adc: 775`). **Neověřeno** (agent v Electronu neklikal): totéž v aplikaci (`pnpm dev`, `docs/boards/tim-capture.json`, `docs/boards/adc-pot.json`), odtržení panelu s Peripherals.
- **Možnosti:** (a) projít kontrolní seznamy v `docs/UI.md` („Kontrolní seznam ručního ověření M11“ a „M12“) a potvrdit; (b) schválit tagy `m11` a `m12` bez ruční části. (M14 má UI jen přes mapy registrů v panelu Peripherals: IWDG, WWDG, FLASH.)
- **Doporučení:** (a), asi 15 minut.
- **Blokuje:** tagy `m11`, `m12` (agent je proto nenastavil).

### Q-012: Měření kalibrační etapy 3 (DMA) na čipu zadavatele
- **Stav:** změřeno 2026-12-12 na dvou kusech, po dvou bězích (etapa 3); výsledky v `docs/MERENI-2026-12-12.md`, rozhodnutí v Q-024
- **Kontext:** `firmware/prebuilt/calibration3.elf` (verze 3.0.0) měří dobu mem→mem přenosu (N = 8, 32, 64; bajt, půlslovo, slovo) a zpomalení smyčky CPU při běžícím přenosu (`docs/CALIBRATION.md`, „Etapa 3“). Do doby měření jsou `dma.transfer` (2) a `dma.cpu.stall` (1) odhady v tabulce časování (`docs/TIMING.md`, A-026).
- **Možnosti:** změřit (do 10 minut), nebo později (M16).
- **Doporučení:** změřit; z rozdílu `DMA.M2M.*.N64` a `.N8` vychází čas jednoho přenosu (včetně zdržení čekací smyčky CPU).
- **Blokuje:** nic (milníky neblokuje, §5.11.3).

### Q-010: Ruční ověření M10 (deska s více čipy v aplikaci, VS Code, odtržení panelu)
- **Stav:** zodpovězená 2026-11-29: zadavatel provedl ruční ověření a nařídil tag `m10`
- **Výsledek:** ověřeno zadavatelem: dva čipy v hlavním okně, logický analyzátor s dekodérem UART, odtržení a vrácení panelu (Electron), ladění A + B ve VS Code (Cortex-Debug, `compounds`) včetně režimu „Zastavit všechny relace“, breakpointy a Pause, přepnutí plánovače. Nalezené vady jsou opraveny: pole „end“ analyzátoru se přepisovalo na „follow“; konfigurace VS Code se zastavovaly na reset vektoru bez zdroje (`runToEntryPoint: main`, `tbreak main`); UI se nepřepínalo na čip, který zastavil; Source panel posouval celou stránku (přidáno „Current line“ i v Disassembly). Bod 6 (otevření selhání z `apps/cli` v UI) zadavatel nehlásil; tag je nastaven na jeho pokyn. PlatformIO: `firmware/pio_ping` ověřen jen z terminálu (`pio debug`), ne dvě relace PlatformIO IDE.
- **Kontext:** Automaticky ověřeno: GDB se dvěma relacemi proti jedné desce (`packages/gdb/test/multi.test.ts`, oba režimy, krok s breakpointem jiného čipu, rozpracovaný krok, Pause relace za zastavení desky), se dvěma skutečnými `gdb-multiarch` (`gdb-multi.test.ts`: signál SIGINT v režimu „Zastavit všechny relace“, Ctrl-C ve výchozím režimu bez dalšího běhu desky), UI v prohlížeči přes `?mock&demo=ping` a `?mock&demo=ring&chip=c3` (dva čipy, dráty, logický analyzátor s dekodérem UART, osm čipů v kruhu, panel jednoho čipu v samostatném okně), Electron smoke test. **Neověřeno** (agent nemá VS Code ani PlatformIO a v Electronu neklikal): ladění dvou čipů ve VS Code s `compounds`, režim „Zastavit všechny relace“ ve VS Code (A-014), odtržení a vrácení panelu skutečným oknem Electronu, otevření `board.json` selhání z `apps/cli` a zopakování selhání.
- **Možnosti:** (a) projít kontrolní seznam v `docs/UI.md` („Kontrolní seznam ručního ověření M10“) a potvrdit nebo nahlásit, co nefunguje; (b) schválit tag `m10` bez ruční části.
- **Doporučení:** (a), zhruba 30 minut.
- **Blokuje:** nic.


### Q-001: Hodnota `mimpid`
- **Stav:** zodpovězená měřením 2026-12-12: 0xDC688001 na obou kusech, emulátor opraven (možnost b)
- **Kontext:** ZADANI.md §5.8 říká, že manuál u `mimpid` dává jen rozložení polí, ne hodnotu, a předepisuje čtení 0 (A-007). Tabulka 7-4 manuálu QingKe V2 (kap. 7.2) ale uvádí u polí *reset hodnoty*: bit 31 = 1, Vender0 = 0x17 („W“), Vender1 = 0x03 („C“), Vender2 = 0x08 („H“), bit 15 = 1, bity 14:1 = 0, bit 0 = 1. Složením vychází `0xDC688001`. Podobně u `marchid` tabulka 7-2 uvádí „Serial = 4“, kdežto příklad hodnoty `0xDC68D841` odpovídá Serial = 2; použita je hodnota z manuálu (`0xDC68D841`, shodná se zadáním).
- **Možnosti:** (a) `mimpid` = 0 (zadání, nyní implementováno); (b) `mimpid` = `0xDC688001` (z reset hodnot polí).
- **Doporučení:** nechat (a), dokud to neověří `HWCHECK.IDREGS` (výpis `mimpid` na čipu). Přepnutí je změna jediné konstanty (`MIMPID_VALUE` v `packages/core/src/cpu/csr.ts`).
- **Blokuje:** nic (firmware z ch32fun `mimpid` nečte).

### Q-002: Měření kalibrační etapy 1 na čipu zadavatele
- **Stav:** změřeno 2026-12-12 na dvou kusech, po dvou bězích (etapa 1); výsledky v `docs/MERENI-2026-12-12.md`, rozhodnutí v Q-024. **Závěrečné měření 2026-12-19** (U3): etapy 1 až 4 na obou deskách po dvou bězích přes `emu calibrate` (`calibration/2026-12-19/final/`), srovnání a rozbor v [ukoly/U3-nalezy.md](ukoly/U3-nalezy.md). Uzavřeno co do měření; výměna tabulky čeká na rozhodnutí o Q1 až Q8 (U4).
- **Kontext:** `firmware/prebuilt/calibration.elf` (verze 1.0.0) a postup v `docs/CALIBRATION.md` jsou připravené. Do doby měření používá kalibrovaný model zveřejněné hodnoty a odhady (`packages/core/src/timing/tables/ch32v003.timing.json`).
- **Možnosti:** změřit před M2 (ideálně, tabulka pak vznikne z `measured`) nebo později (M2 poběží na odhadech).
- **Doporučení:** změřit před M2; trvá do 15 minut.
- **Blokuje:** nic (milníky neblokuje).

### Q-003: Testy shody `riscv-arch-test` (ACT4) pro RV32E
- **Stav:** otevřená (neblokuje)
- **Kontext:** viz `docs/CONFORMANCE.md`: `riscv-tests` nemají varianty RV32E, ACT4 má `tests/rv32e/{E,Zca,…}`, ale vyžaduje Ruby/UDB, Sail model a vlastní konfiguraci DUT. Pro M1 platí vlastní sada s nezávislými orákuly (GNU as, llvm-mc, BigInt).
- **Možnosti:** (a) zůstat u vlastní sady; (b) v pozdější fázi (např. při M16) vygenerovat ACT4 ELF pro `rv32e` jednorázově, uložit je do repa a spouštět je v emulátoru jako další regresní sadu.
- **Doporučení:** (b) po M2 jako nepovinný úkol; rozhodnutí je na zadavateli.
- **Blokuje:** nic.

### Q-004: Reset hodnota `RCC_CFGR0` a HCLK po resetu (rozpor zadání × TRM)
- **Stav:** zodpovězená měřením 2026-12-12: `RCC_CFGR0` = 0x20 (8 MHz) po resetu i po zapnutí napájení, platí zadání (možnost a)
- **Kontext:** ZADANI.md říká, že po resetu je `RCC_CFGR0 = 0x00000020` (HPRE = /3, HCLK = 8 MHz) „podle TRM“. TRM V1.3 (zrcadlo `wuxx/nanoCH32V003`, `CH32V003RM_EN.PDF`, tab. 3-1 a kap. 3.4.2: HPRE reset 0000 = „prescaler off“) a datasheet (kap. 3.3.3: „After the clock is not configured or reset, the internal 24MHz RC oscillator is used as the default CPU clock“) uvádějí **0x00000000, tedy 24 MHz**. Můžete mít novější verzi TRM, nebo se skutečný křemík liší od dokumentace (v ch32fun se `SysTick->CTLR = 1` zapisuje před `SystemInit`, takže to na běh firmwaru vliv nemá).
- **Možnosti:** (a) ponechat 8 MHz (zadání, nyní); (b) přepnout na 24 MHz (TRM V1.3 + datasheet); (c) ověřit na čipu: `calibration.elf` nyní vypíše `HWCHECK.RESET_STATE … rcc ctlr=… cfgr0=… rstsckr=…` zachycené na první instrukci po resetu.
- **Doporučení:** (c), pak podle výsledku přepsat jedinou konstantu `RCC_CFGR0_RESET` v `packages/core/src/peripherals/rcc.ts` a upravit testy „8 MHz po resetu“.
- **Blokuje:** nic (SystemInit i `blink` fungují stejně; mění se jen délka úvodní části startu a časová osa do první změny frekvence).

### Q-005: Doba zachycení PLL
- **Stav:** zodpovězená měřením 2026-12-16 (dva kusy, `RCCPROBE pll.on*`, `val.pll.*`)
- **Kontext:** datasheet doby náběhu HSI (10 µs), HSE (≤ 2 ms) a LSI (80 µs) uvádí, dobu zachycení PLL ne. Emulátor měl odhad 100 µs (A-028) s rozsahem 20–200 µs pro režim variací.
- **Výsledek:** `PLLRDY` přijde **5 taktů HSI (0,2 µs)** po `PLLON` a čte se o 2 takty HCLK později, ve všech pokusech stejně, poprvé i po hned opakovaném zapnutí, s `HSITRIM` 0 i 31. Kmitočet je správný hned od přepnutí. „PLL“ je zdvojovač kmitočtu (Q-034 bod 10), zachycovat nemá co.
- **V emulátoru:** CH32V003 200 ns, variace 168–208 ns; CH32V00x neměřeno, zůstává 100 µs a 20–200 µs.
- **Blokuje:** nic.

### Q-006: `debugprintfdemo` v profilu `standalone` visí na `DebugPrintfBufferFree()`
- **Stav:** zodpovězená měřením (2026-12-12, Q-025): čip bez programátoru zápis zahodí a hodnota je náhodná, smyčka uvízne u kusu s bitem 7 = 1. Emulátor dělá totéž, hodnotu určuje semínko desky (`debug-host.test.ts`)
- **Kontext:** ZADANI.md §13 požaduje, aby `examples/debugprintfdemo` v profilu `standalone` (bez programátoru) nevisel, a §6.8 říká, že `printf` skončí timeoutem. Příklad ale čeká ve smyčce `while( !DebugPrintfBufferFree() );` (`debugprintfdemo.c`), kde `DebugPrintfBufferFree()` = `!(*DMDATA0 & 0x80)` (`ch32fun.h:1107`), a `SetupDebugPrintf` (z `SystemInit`) zapsal `0x80`. Bez hostitele nikdo bit 7 nevymaže, takže smyčka v emulátoru nikdy neskončí (test `debug-host.test.ts`, „without a host the firmware would wait for ever“). Timeout `_write` (`0xC0`) se uplatní jen u `printf` bez této smyčky (např. `firmware/printf_probe`).
- **Možnosti:** (a) ponechat (model odpovídá popisu ch32fun; kritérium §13 upravit na „`printf_probe` v `standalone` nevisí“); (b) bez připojeného debuggeru ignorovat zápisy do `DMDATA0` (registr čte 0), pak `debugprintfdemo` neuvízne, ale `printf` by nikdy nevypršel (`_write` by nikdy nespatřilo bit 7).
- **Doporučení:** (a), a po M16 podle `HWCHECK.SENTINEL` / `HWCHECK.DMDATA_RESET` zjistit, co skutečný čip bez programátoru dělá.
- **Blokuje:** nic (jen znění kritéria v M8).
- **M8 (2026-11-28):** implementováno podle (a). Test §13 „`debugprintfdemo` v `standalone` nevisí“ proto platí pro `firmware/printf_probe` (ověřuje `usart-firmware`/`debug-host` testy a série CI `ci-systick_irq`, kde `printf` skončí timeoutem); série CI nad `debugprintfdemo` v `standalone` ověřuje jen „žádná výjimka a žádné zastavení“ (firmware čeká na hostitele v `DebugPrintfBufferFree()`, jak to dělá i skutečný `ch32fun`). Rozhodnutí o (b) čeká na zadavatele.

### Q-007: Ruční ověření ladění ve VS Code a PlatformIO (M5)
- **Stav:** zodpovězená (zadavatel potvrdil 2026-11-28: Cortex-Debug, Native Debug, PlatformIO CLI i F5 v PlatformIO IDE fungují)
- **Kontext:** Automaticky ověřeno: `gdb-multiarch` 17.1 proti stubu (`monitor reset halt`, `load`, breakpoint na řádek C, `step`/`next`/`finish`, proměnné, struktura, `continue`, Ctrl-C; i s výchozími příkazy PlatformIO bez `set disassembler-options xw`), krokování firmwaru s XW přes stub, GDB v utility procesu přes TCP se synchronizací s UI. **Neověřeno** (agent nemá VS Code, PlatformIO ani `riscv-none-elf-gdb` z xPacku): ladění ve VS Code (Cortex-Debug a Native Debug) a z PlatformIO podle `docs/GDB.md`, kap. „Ruční ověření zadavatelem“.
  Navíc: `firmware/prebuilt/pio_blink.elf` je od ruční kontroly **skutečný** ELF z překladače WCH (PlatformIO, prostředí `emulator`); dřívější náhradní ELF (GCC + surový půlslovo XW) je `firmware/prebuilt/pio_blink_gcc.elf` a testy běží nad oběma.
- **Průběh ruční kontroly (zadavatel):** Cortex-Debug **ověřeno** (připojení, `load`, breakpoint na řádku 36, Step Over/Into/Out, Pause/Continue, proměnné, registry shodné s UI, Pause z obou stran; po doplnění `objdumpPath` i sekce Global) a Native Debug **ověřeno** (po úpravě konfigurace: `stopAtConnect`, bez `continue` v `autorun`; bez sekce Global). PlatformIO CLI **ověřeno** se skutečným ELF z překladače WCH (`pio debug -e emulator --interface=gdb -x .pioinit`: `tbreak main`, `break xw_sum`, `finish` → 136, `xw_result` = 136; XW `c.lbu` v `xw_sum`). Skutečný ELF je v repu a test `pio-blink.test.ts` už nepředpokládá konkrétní registry XW instrukce (rozhodnuto: zadání F2 žádá ELF z překladače WCH). F5 v rozšíření PlatformIO IDE (`PIO Debug`, prostředí `emulator`) **ověřeno** (zastavení na `main`, breakpoint v `xw_sum`, panely Variables, Registers, Peripherals z SVD platformy). Neověřeno zůstává `riscv-none-elf-gdb` z xPacku a GDB od WCH (mimo rozsah této otázky). Zjištěné odchylky jsou zapsané v `docs/GDB.md`.
- **Možnosti:** (a) projít kontrolní seznam v `docs/GDB.md` a potvrdit (případně nahlásit, co nefunguje: cesty ke zdrojům, registry Cortex-Debug, `$LOAD_CMDS` v PlatformIO); (b) nahradit `pio_blink.elf` skutečným a rozhodnout, zda stačí.
- **Doporučení:** (a) a (b) najednou, trvá asi 20 minut.
- **Blokuje:** nic (tag `m5` odblokován).

### Q-008: Měření kalibrační etapy 2 na čipu zadavatele
- **Stav:** změřeno 2026-12-12 na dvou kusech, po dvou bězích (etapa 2); výsledky v `docs/MERENI-2026-12-12.md`, rozhodnutí v Q-024. **Závěrečné měření 2026-12-19** (U3): etapa 2 verze 2.1.0 na obou deskách po dvou bězích (`calibration/2026-12-19/final/`), srovnání a rozbor v [ukoly/U3-nalezy.md](ukoly/U3-nalezy.md). Uzavřeno co do měření; výměna tabulky čeká na rozhodnutí o Q1 až Q8 (U4).
- **Kontext:** `firmware/prebuilt/calibration2.elf` (verze 2.0.0) a postup v `docs/CALIBRATION.md` (část „Etapa 2“) jsou připravené. Do doby měření používá kalibrovaný model hodnoty `irq.*` a `sync.exti` dofitované na zveřejněné měření latence EXTI (`docs/TIMING.md`, A-038). Protokol po importu (`scripts/calibration-import.mjs`) navrhne novou tabulku; odchylky, které struktura nevysvětlí (rozptyl podle rozpracované instrukce, rozdíl obsluhy ve flash a ve SRAM u běžných skoků), se hlásí jako nesoulad struktury (§5.11.4).
- **Možnosti:** změřit (do 10 minut) před M8, nebo později.
- **Doporučení:** změřit; hlavně `IRQ.PHASE.*` (rozptyl latence) a `HWCHECK.NEST`, `.HPE_FRAME`, `.WFE`, `.EXTI` (chování, které manuál neurčuje).
- **Blokuje:** nic (milníky neblokuje, §5.11.3).

### Q-009: Kalibrační etapa 2 jako samostatný obraz `calibration2.elf`
- **Stav:** zodpovězená 2026-11-28: zadavatel schválil možnost (a), dva obrazy
- **Kontext:** ZADANI.md §5.11.3 říká „nová verze `calibration.elf`“. `calibration.elf` etapy 1 má 15 796 B z 16 384 B flash, takže se případy etapy 2 (smyčky, obsluhy, vektorové tabulky zarovnané na 1 KB) do téhož obrazu nevejdou. Etapa 1 zůstala beze změny (verze 1.0.1), aby případné měření z Q-002 zůstalo srovnatelné.
- **Možnosti:** (a) dva obrazy (nyní), (b) zmenšit etapu 1 (např. `NUNITS` 32 místo 64 u bloků instrukcí, nebo vyhodit duplicitní bloky) a spojit je do jednoho obrazu; mění se tím měření etapy 1.
- **Doporučení:** (a).
- **Blokuje:** nic.

