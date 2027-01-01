# Předání práce (M16 uzavřená 2026-12-20: tagy `m0` až `m24` kompletní; další práce čeká na souhlas zadavatele)

Návrh dalšího postupu, který čeká na souhlas zadavatele: [NAVRH-PO-F10.md](NAVRH-PO-F10.md).

## M44: tlačítka Upload a Debug v Arduino IDE (2027-01-01, tag `m44`, ověřeno na Ubuntu i ve Windows, Q-059)

- **Kde co je:** příkaz `--elf` ve `scripts/emulator.mjs` (`upload`, `sketchFolder`), deska skici bez `board.json` v `utility/sketchBoard.ts`, soubory pro uživatele `examples/arduino-ide/boards.local.txt` a `platform.local.txt`; návod je vkládá přímo z repozitáře. Testy `arduino-ide.test.ts`, v CI navíc `package-trial.mjs`.
- **Složka skici:** Arduino překládá do své mezipaměti, složku skici si emulátor přečte z `build.options.json` vedle `.elf`.
- **Ladění bez `debug_custom.json`** (odchylka od zadání, jednodušší pro uživatele): nastavení Cortex-Debug je v `boards.local.txt` u volby *Emulator*, takže platí jen pro ni a v každé skice se nic nezakládá. Prázdné `debug.server` je nutné, jinak IDE přepíše `servertype` na `openocd`. GDB čte `debug.elf` (past s adresou 0, viz M43).
- **Volba *Optimize → Debug, line by line (-Og)*** je navíc: `-Og -mno-save-restore`, aby F10 neskákal do pomocného kódu. Dosavadní volby se nemění; `compile --show-properties` i `debug --info` jsou pro *WCH-SWD* shodné před přidáním souborů i po něm.
- **IDE si nabídku desky pamatuje:** po přidání souborů je potřeba *Tools → Reload Board Data*, restart nestačí.
- **Dvě tlačítka *Start Debugging*:** horní si nastavení vytvoří podle zvolené *Upload method*, zelená šipka v panelu *Debug* spustí položku ze seznamu vedle, třeba starší ladění skutečné desky (`openocd`, hláška *Request 2 cancelled on connection close*). Návod to vysvětluje.
- **Past, přípona systému v `debug.cortex-debug.custom.*`:** klíč `gdbPath.linux` se na Windows nezahodí, v `launch.json` z něj bude objekt `{"linux": …}` a ladění skončí stejnou hláškou (našel zadavatel 2027-01-01). Cesta ke GDB je proto v `platform.local.txt` (`tools.ch32_emulator.gdb`, tam přípony fungují) a `boards.local.txt` na ni odkazuje. Hlídá to test. GDB od WCH ve Windows funguje (ověřil zadavatel).
- **Hláška *Could not detect the port after the upload*** přijde, když v IDE není vybraný port. Nevadí, je v návodu.
- **Windows:** IDE spouští přímo `.exe` (ne `.cmd`, který by s mezerou v cestě selhal), cesta je odvozená od složky `Arduino15`. Výstup jde rourou. Ověřeno ve Windows 10.
- **Starší nainstalovaný emulátor** (do 1.5.0) `--elf` nezná a otevře se jako běžná aplikace.
- **Zkouška se skutečným IDE bez zásahu do uživatelova:** vlastní `HOME` s `.arduinoIDE/arduino-cli.yaml`, kopie jádra, Xvfb, `--remote-debugging-port`. Emulátor spuštěný z takového IDE zdědí jeho ladicí port, proto ho pro ladění spouštět zvlášť.

## M43: ukázky Arduina, návod a F5 ve VS Code (2026-12-31, větev `f16-arduino`, tag `m43`, ověřeno na Ubuntu, ve Windows i na webu, Q-058)

- **Kde co je:** skici a `build.sh` v `firmware/arduino`, nástroje mimo repozitář v `~/arduino-ch32` (Arduino CLI 1.6.1, jádro 1.0.8, GCC 15.2; 1,2 GB, smazáním složky zmizí všechno). Desky `docs/boards/arduino-*.json`, seznam ukázek `lessons/arduinoExamples.ts` (z něj je i tabulka návodu `apps/docs/guides/arduino.md`). Přibalené zdroje jádra `firmware/vendor/arduino_core_ch32` (27 souborů, licence v README).
- **Jádro je commit `ac5f6d9…`** (vydání 1.0.8), ne `885b01d` ze zkoušky; ten je o čtyři commity dál a v použitých souborech se neliší.
- **Past, GDB a adresa 0:** funkce, které linker vyhodil, mají v ladicích informacích adresu 0. Program na CH32V003 na adrese 0 opravdu začíná, takže je GDB bere za skutečné a uprostřed skici hlásí *no line number information*; krok pak neskončí. Projekt `examples/vscode/arduino` proto dává GDB kopii `build/debug.elf` bez sekce `.init`, emulátor dostává původní `.elf`. `--only-keep-debug` nestačí. Vlastní tabulka řádků emulátoru tím netrpí. Test: `gdb-batch.test.ts`. Platí i pro M44.
- **F5 a Arduino CLI (oprava 2027-01-01):** F5 ve Windows skončilo na nenalezeném `arduino-cli`. Úloha *build* teď spouští `.vscode/build.sh` nebo `build.cmd`, které CLI najdou samy: nastavení `arduino.cli`, `PATH`, Arduino IDE. Zadavatel má IDE ve Windows v `E:\Arduino IDE`, proto `build.cmd` hledá i v registru (cesta k `Uninstall Arduino IDE.exe`) a ve složce `Arduino IDE` na discích C až G. Nastavení IDE (`.arduinoIDE/arduino-cli.yaml`) se předává, když existuje. Hodnoty jdou přes proměnné prostředí, protože `.cmd` dělí argumenty na čárkách a rovnítkách. Test volá skript toho systému, na kterém běží; `build.cmd` se na Linuxu nespustí.
- **Krokování skici:** s `-msave-restore` (výchozí volba jádra) F10 končí v `save-restore.S`, s `-Os` první zastavení ukáže řádek knihovny. Projekt proto překládá s `opt=ogstd` a `-mno-save-restore`, program je asi o čtvrtinu větší. Ověřeno ve skutečném VS Code s Cortex-Debug na Ubuntu (upravená kopie `vscode-trial`). Platí i pro ladění v M44.
- **GDB od WCH** v Ubuntu nenaběhne (chybí `libpython3.8`), projekt používá `gdb-multiarch`.
- **S LTO** zmizí `setup` a `loop` (vloží se do `main`), F5 se tam nezastaví. Je to v README projektu.
- **Nové načtení (R7):** `utility/firmwareWatch.ts` se jednou za sekundu dívá na soubor, `chipState.newerFirmware`, tlačítko v panelu čipu. Sama se nenačte.
- **Úpravy okna podle zkoušky (2027-01-01):** nabídka *Load it* má červené pozadí a je nad řádkem programu. Časová osa má vlastní řádek a stálou šířku, rostoucí texty jsou pod ní. Šipky ← → posouvají pozastavenou desku v záznamu bez kliknutí na osu (`lib/timelineKeys.ts`, posluchač okna v `useTimelineKeys.ts`, tedy i na webu): instrukce, se Shift 1 ms, s Ctrl 100 ms. Za běhu fungují jen s fokusem na ose, aby omylem stisknutá klávesa desku nezastavila.
- **Ověřeno na Ubuntu** se skutečným Arduino IDE 2.3.11 (2027-01-01, Q-058). **Ve Windows** zadavatel týž den potvrdil návod, otevření `.elf` i nabídku nového načtení (`1.6.0-test.1`). F5 ve VS Code tam potvrdil s balíčkem projektů `1.6.0-test.3`. Otevření na webu také (místní náhled).
- **Zkušební instalátor pro Windows** `1.6.0-test.1` sestavený 2027-01-01 na Ubuntu z `8afcfac` (`apps/desktop/dist`, mimo git), ve Windows nainstalovaný a funkční. Postup bez `wine`: [BALENI.md](BALENI.md).

## M42: sériový monitor (2026-12-31, větev `f16-arduino`, tag `m42`, na Ubuntu ověřeno, Q-057)

- **Kde co je:** `core/src/components/serial.ts` (A-065), společný dekodér `core/src/util/uart.ts` (monitor, logický analyzátor, `uart:` v `emu run`), `utility/serialMonitor.ts` (přidání jedním klikem), `SerialPanel.vue`, `lib/textTail.ts` (společné s konzolí). Program `firmware/serial_echo`, deska `serial-echo.json`.
- **Přijatý text** jde stejnou cestou jako konzole čipu (`BehaviourHost.output` → `Board.outputs` → událost `console` se `serial: true`), `chipId` je jméno součástky. Zkracování, zahlcení, krok zpět i `console:` v `emu run` proto platí bez další práce.
- **Text uživatele** jde dosavadním vstupem `deviceValue` (`send`: až 3 bajty v čísle), deník ani soubor relace se nemění. Zadání čekalo vyšší verzi, není potřeba.
- **Nabídka monitoru:** `Board.unreadSerial` (USART vysílá a nikdo neposlouchá) v události `chipState`. Funguje jen pro hardwarový USART1, `SoftwareSerial` se nepozná.
- **Opravená starší chyba:** `nets.batchEndNs` zůstávalo po návratu na kontrolní bod v budoucnosti a vstup přesně v čase bodu přišel při přehrání o pár ns později. Projevilo se to až u součástky, která poslouchá i vysílá.
- **Volitelný sledovaný vývod** součástky, který není zapojený, `Cluster` přeskočí (dřív chyba).

## M41: I2C po neobsazené adrese a rychlost čekání (2026-12-31, větev `f16-arduino`)

- **Fáze F16** (programy z Arduino IDE, [../faze/F16-arduino.md](../faze/F16-arduino.md)) schválená 2026-12-31 včetně R1 až R13.
- **Měření:** dráty mezi deskami zkontrolované (`probe_wires`, shodné s 2026-12-18), sonda `firmware/probe_i2c_af` na obou deskách ve dvou bězích. Čip příznak `AF` z dřívějšího přenosu ignoruje, emulátor ne: opraveno (`mNacked` v `peripherals/i2c.ts`). V obou deskách teď zůstala tahle sonda.
- **Rychlost:** pravidlo „vlastní změny čipu“ v kauzálním plánovači ([CAUSAL.md](CAUSAL.md)). Pomalé to bylo proto, že knihovna `Wire` nastaví čipu i vlastní adresu a monitor sběrnice pak běží pořád.
- **Otisk běhu desek:** `node scripts/run-bench.mjs packages/core/bench/fingerprint.bench.ts <out.json> [díl/z]` a `--compare`: 88 běhů desek z `docs/boards` a 197 programů z `prebuilt`, asi půl minuty ve čtyřech procesech. Otisk „před“ se vezme z commitu před změnou; po M41 se nelišil ani jeden. Pouštět po každém milníku F16.
- **Zkouška s Arduino jádrem** je mimo repozitář. Pasti pro M43: pořadí souborů v archivu jádra (`LC_ALL=C`), jinak `tone` a `Servo` skončí v prázdné obsluze přerušení.
- **Rozhodnuto:** Q-056 (a): vybrané zdrojáky jádra se přibalí v M43, navázané na commit.

## M40: otočný enkodér a teploměr DS18B20 (2026-12-31, ověřeno na Ubuntu i Windows, Q-054)

- **Stav:** tag `m40`. Tím je F15 hotová celá, vydaná na slovo zadavatele 2026-12-31 jako **1.5.0** (`main`, web i tagy `m38` až `m40` a `v1.5.0` nahrané, kontroly na GitHubu prošly na Ubuntu i Windows). Další fáze rozhodnutá není. Zadavatel ji týž den vyzkoušel ve Windows včetně zvuku bzučáku v aplikaci i na webu, bez závady.
- **Kde co je:** `core/src/components/encoder.ts` (A-063) a `onewire.ts` (A-064: sběrnice `OneWireDevice` a čidlo `Ds18b20`; další zařízení 1-Wire přidá jen své příkazy). Testy `encoder.test.ts` a `onewire.test.ts` (master složený z hran generátoru zkouší i příkazy, které program nepoužívá). Ukázky `encoder.json`, `encoder-bounce.json`, `ds18b20.json`.
- **Vstupy uživatele** jdou dosavadním `setDeviceValue`, deník ani soubor relace se nezměnily. Západky jsou relativní (`cw`, `ccw`), aby se při rychlém klikání žádná neztratila.
- **Semínko:** součástka ho dostane v `ComponentEnv.seed`, nový účel losování je `bounce` (14).
- **Jádro:** plánovač, sítě ani `cluster.ts` se nezměnily, před commitem proto běžely jen dotčené testy.
- **Past, `smoke` na ploše:** pod Waylandem otevírá okna na ploše uživatele i pod `xvfb-run`, a kdo je zavře, zkoušku shodí („Object has been destroyed“, stalo se jednou, zadavatel okno zavřel omylem). Pouštět `env -u WAYLAND_DISPLAY xvfb-run -a node scripts/smoke.mjs`.
- **Past, knihovna ch32fun:** `static_onewire.h` drží reset 480 µs a makra `ONE_…` z jejího komentáře nejdou použít ve výrazu. Program `ds18b20_read` má vlastní.

## M39: sedmisegment a bzučák (2026-12-31, ověřeno na Ubuntu i Windows včetně zvuku, Q-053)

- **Stav:** místní tag `m39`. Ubuntu zadavatele běží v Hyper-V bez zvuku, zvuk se proto zkouší ve Windows.
- **Kde co je:** modely `core/src/components/observers.ts` (součástky bez stavu, které jen čtou průběhy svých sítí, `Observer`), předpoklad A-062, test `observers.test.ts`. Kreslení `lib/segments.ts` a `SegmentDigits.vue`, zvuk `lib/buzzerSound.ts` (test s náhradou Web Audio `buzzer-sound.test.ts`), ukázky `seven-segment.json`, `seven-segment-4.json`, `buzzer.json`.
- **`Observer`:** `Board.pinsView` mu dá průběhy sítí za posledních 50 ms, každý jednou. Výsledek přidá k vlastnostem součástky pro okno, do stavu desky ani do snímku nic nejde.
- **Zapojení:** `ERC-010` a `ERC-014` platí i pro displej a bzučák, displej má vždy jeden nález za všechny segmenty.
- **Zvuk:** patří oknu, není v deníku ani v relaci. `AudioContext` vznikne až kliknutím. Když od desky půl sekundy nic nepřijde (skryté okno, zaseknutý emulátor), ztichne.
- **Desky se sedmisegmentem mají ruční kresbu** (`layout`), automatické rozmístění osmi rezistorů bylo zamotané.

## M38: pásek a matice WS2812 (2026-12-30, na Ubuntu ověřeno 2026-12-31, Q-052)

- **Stav:** F15 schválená 2026-12-30 (`faze/F15-soucastky.md`, R1 až R9), práce na místní větvi `f15-soucastky`. M38 má místní tag `m38`. Další je M39 (sedmisegment, bzučák).
- **Kde co je:** model `core/src/components/ws2812.ts`, předpoklad A-061, test `ws2812.test.ts`. Rozmístění a vzhled LED `lib/ledMatrix.ts`, kresba `LedMatrix.vue`, ukázka `docs/boards/ws2812-strip.json` s programem `firmware/ws2812_strip`.
- **`core`:** shluk zná i nepovinný výstup, když je zapojený (`terminalsOf` v `buildClusters`); zapojené napájení součástky do shluku nespojuje. Varování součástky může mít předmět (`host.warn(id, text, subject)`), takže každý pásek má svoje.
- **Zjištění, ovladač z ch32fun:** `ws2812b_dma_spi_led_driver.h` neodešle poslední LED u pásků se 7 až 9, 15 až 17, 23 až 25 … LED. Emulátor to ukazuje stejně jako skutečný čip v cnlohr/ch32fun#236, chyba emulátoru to není. Ukázka to obchází pomocí `DMALEDS 12`.
- **Rychlost:** `Board.pinsView` počítá jas (`duty`) už jen pro LED, u datového vodiče s tisíci hran bral pětinu času ([BENCHMARKS.md](BENCHMARKS.md) M38). U M39 stejně hlídat sedmisegment a bzučák.
- **Kontroly 2026-12-30:** celé sady všech balíčků, `smoke` ve skutečném okně, sestavení webu. Po celé sadě jádra se v něm změnil jen `duty` a komentář, zopakované jsou jen dotčené testy; celá sada znovu před sloučením.
- **Past, začátek programu:** nastavení SPI udělá na datovém vodiči krátký pulz dřív než první snímek. Součástka ho nesmí počítat jako snímek ani na něj upozornit.

## M37: emulátor a editor na webu (2026-12-29, ověřeno zadavatelem 2026-12-30, Q-051)

- **Stav:** F14 je hotová celá a vydaná jako **1.4.0** 2026-12-30 na slovo zadavatele: tagy `m35` až `m37` a `v1.4.0`, `main` i web nasazené. Kontroly na GitHubu prošly na Ubuntu i Windows. Zadavatel vydanou verzi vyzkoušel ve Windows týž den bez závady. Další fáze rozhodnutá není.
- **Kde co je:** [UI.md](UI.md) „Emulátor a editor na webu“. Testy `board-zip.test.ts` a `board-page.test.ts`, skutečný Chrome a Firefox `apps/docs/scripts/try-page.mjs` (není v CI).
- **Past, velikost stránek lekcí:** VitePress dá do společného skriptu `theme` každý modul `core`, který používá aspoň jedna stránka. `resolveTimingTables` tam přidalo 44 KB tabulek, proto ho `boardFiles.ts` nepoužívá, a ukládání v `emu.ts` se načítá až při použití.
- **Past, dvě kresby na stránce:** schéma emulátoru je za editorem jen skryté. Hledat součást editoru jde jen uvnitř `[data-testid=editor-canvas]`.
- **Past, styl VitePressu:** web shodil šipky seznamů a další vzhled ovládacích prvků, zadavatel to našel při zkoušce. `try-page.mjs` teď seznamy hlídá.
- **Past, `vitepress preview`** si pamatuje seznam souborů. Po novém sestavení ho restartovat, jinak je stránka prázdná.
- **Past, Firefox ze snapu:** `geckodriver` nejde ukončit z jiného programu, zůstane běžet do odhlášení nebo do `kill` z terminálu.
- **`core` se neměnilo.**

## M36: živé schéma v panelu Board (2026-12-29, ověřeno na Ubuntu i Windows, Q-050)

- **Stav:** vydané v 1.4.0.
- **Kde co je:** [UI.md](UI.md) „Živé schéma v panelu Board“. Test `live-board.test.ts`, skutečné okno `main/smokeDrawing.ts` (šestá část `smoke`).
- **`core`:** přibyla jen událost `boardSpec` v protokolu, výpočet se nezměnil.
- **Past, nová událost o stavu desky** patří do seznamu stavů ve `WindowFeed.send`. Jinak odejde sama napřed a nově otevřené okno čeká na zbytek, včetně otázky z M33, o jedno potvrzení déle.
- **Past, Esc:** kliknutí do SVG nikomu nedá fokus, klávesu proto poslouchá dokument, ne schéma.
- **Past, zkouška v okně:** pohyb se stisknutým tlačítkem potřebuje `modifiers: ['leftbuttondown']`, jinak zkouška kolísala (tlačítko se občas pustilo samo). Po `scrollTo` je potřeba chvíli počkat, prohlížeč hlásí pohyb stránky pod ukazatelem se zpožděním.

## M35: Source, Disassembly a okna čipů (2026-12-29, ověřeno na Ubuntu i Windows, Q-049)

- **Stav:** vydané v 1.4.0. F14 schválil zadavatel 2026-12-29 celou, dál následuje M36.
- **Kde co je:** [UI.md](UI.md) „Panely a okno čipu“. Test `window-settings.test.ts`, skutečná okna `main/smokePanels.ts` (pátá část `smoke`, aplikace se v ní spustí dvakrát se stejným nastavením). Společné kliknutí a čekání zkoušek je v `main/smokeInput.ts`.
- **Past, třída ve stylu:** značka řádku s kódem se jmenovala `code` jako celé okénko a převzala jeho styl. Teď je to `has-code`.
- **Sbalení a volby v panelech jdou s čipem** (R6, přání zadavatele po zkoušce). Nová volba v panelu čipu, která se má přenést do okna a zpět, patří do `PanelView` a čte se přes `usePanelChoice`.
- **Past, nastavení:** nový údaj, který má každý čip vlastní, dát do samostatného klíče s jménem čipu. Hlavní proces slučuje jen nejvyšší úroveň, společný objekt by si okna přepsala.
- **Past, Wayland:** `getBounds()` tam vrací polohu, která neplatí. Zkoušet jde neviditelně: `dbus-run-session` a v něm `gnome-shell --headless --wayland --virtual-monitor 1600x1000 --wayland-display <jméno>`.
- **Past, Disassembly:** je prázdné, dokud se čip poprvé nezastaví, i když deska po otevření stojí.
- **`core` se neměnilo.**

## M34: pojistka (2026-12-27, tag `m34`, verze 1.3.0)

- **Stav:** ruční ověření Q-048 zadavatel potvrdil 2026-12-27 na Ubuntu v aplikaci i na webu, včetně bodů, které fáze neříká výslovně. Tím je F13 celá. Verze 1.3.0 je vydaná na GitHubu 2026-12-28 na slovo zadavatele.
- **Kde co je:** [UI.md](UI.md) „Pojistka“. Hlavní proces `main/emulatorProcess.ts`, společné `shared/guard.ts`, web `workerPort.ts`. Testy `guard.test.ts` a `worker-guard.test.ts`, skutečné okno `main/smokeGuard.ts`.
- **Co se vyzkoušelo předem (Linux, Electron 45):** `utilityProcess.kill()` ukončí i nekonečnou smyčku (13 ms, kód 0), zastavený proces ale ne, proto po 2 s následuje `SIGKILL`. Událost `unresponsive` za 16 s nepřišla ani po kliknutí. Každé okno má vlastní proces, editor tedy s hlavním oknem nespadne.
- **Past, nové načtení okna:** `reload()` hned po `forcefullyCrashRenderer()` nic neudělá, musí se počkat na `render-process-gone`.
- **Past, zpráva s portem:** nese i důvod (`PortReason`). Kdo ji posílá sám (`window-load.mjs`), musí poslat `'new'`.
- **Past, nový údaj o desce:** co má přežít pád emulátoru, patří do `KeptBoard`; host ho pošle při `chipInfo`, uložení a změně rychlosti (`keepSoon`).
- **Windows:** instalátor 1.3.0 zadavatel vyzkoušel 2026-12-28 („funguje“). CI tam `smoke` pouští nově, zamrzlé okno, editor i emulátor prošly (10 až 11 s).
- **Past, `smoke` ve Windows v CI:** obrazovka má jen 1024 × 768 a okno se jí přizpůsobí. Zkouška editoru proto dává *Fit* a místa počítá od čipu. Při pádu CI uloží snímek okna (`EMU_SMOKE_SHOT`, artefakt `smoke-Windows`).
- **`core` se neměnilo.**

## M33: metriky a otázka (2026-12-27, tag `m33`, verze 1.3.0)

- **Stav:** ruční ověření Q-047 zadavatel potvrdil 2026-12-27 na Ubuntu, ve Windows s instalátorem 1.3.0 2026-12-28.
- **Kde co je:** [UI.md](UI.md) „Otázka při zahlcení“. Meze a metrika `src/utility/overload.ts`, rozhodnutí `controller.ts` (`checkWindows`, `answerOverload`), okna `boardHost.ts` (`WindowWatch`), dialog `BusyQuestion.vue`. Testy `overload*.test.ts` a `busy-question.test.ts`, zpomalené okno pro testy `slowWindow.ts`.
- **Doplněno k fázi:** *Leave it paused* je běžné *Pause* (jinak by nešlo krokovat); jedna pozdní publikace otázku nevyvolá; *Continue with less console output* se už také neptá. Zadavatel k tomu v Q-047 neměl výhrady.
- **Past, testy s hostitelem:** okno, které v testu nepotvrzuje publikace déle než 4 s falešného času, desku pozastaví. Kdo nechává desku běžet dlouho najednou, musí mezitím potvrzovat (`h.run` po kratších úsecích).
- **Past, zkouška otázky:** zpomalení 20× v DevTools je na hraně, okno se po prvních sekundách zahřeje a stíhá. Spolehlivě pomůže *show all* v konzoli ([BENCHMARKS.md](BENCHMARKS.md) „M33“).
- **Past, okna:** se zavřeným hlavním oknem se zavřou všechna ostatní (`main/index.ts`). Okno, které by zůstalo, drží běžící emulátor a porty GDB.
- **Past, nový stav desky:** otázka je v `boardState`, ne samostatná událost. Kdo skládá `boardState` jinde, přišel by o ni.

## M32: potvrzování publikací (2026-12-27, tag `m32`, sloučeno do `main` jako verze 1.2.1)

- **Stav:** ruční ověření Q-046 zadavatel potvrdil 2026-12-27 na Ubuntu i ve Windows.
- **Kde co je:** [UI.md](UI.md) „Architektura“, `src/utility/windowFeed.ts`, `BoardHost.connect`, `emuLink.ts`, testy `window-feed.test.ts`, měření `scripts/window-load.mjs`.
- **Odchylka od fáze:** stav nové desky po `boardReplaced` na potvrzení nečeká, aby odpověď editoru (`boardReply`) přišla dál až po něm. Na jednu otevřenou desku tak smí být před oknem o publikaci víc.
- **Pro M33:** doba od odeslání k potvrzení se dá měřit ve `WindowFeed` (`publish`, `confirm`), hodiny jen přes `DriverEnv`. Vykreslení konzole běží v okně až 100 ms po zprávě, do potvrzení se tedy promítne až u další publikace.
- **Past, testy oken:** co příkaz změnil, přijde až s další publikací; test po příkazu čeká `await h.settle()` (`lessonHarness.ts`). Kdo připojuje okno sám, musí publikace potvrzovat, jinak dostane jen první.
- **Past, nová událost:** stav (platí jen nejnovější) patří do seznamu ve `WindowFeed.send`, jinak jde hned a mimo potvrzování.
- **Opraveno cestou:** *Continue at step …* u lekce 2 v aplikaci 1.2.0 zůstalo viset (`guide.ts` nečekal na desku, testy to se synchronním portem neviděly).

## M31: kontrola zapojení, návod a lekce (2026-12-26, tag `m31`, sloučeno do `main` 2026-12-27 jako verze 1.2.0)

- **Kde co je:** pravidla `core/src/board/check.ts` a společná část v `erc.ts` ([CHIPS.md](CHIPS.md) „Kontrola kresby“), okno [UI.md](UI.md) „Nálezy“, lekce [LESSONS.md](LESSONS.md) „Lekce jen pro aplikaci“, návod `apps/docs/guides/draw-a-board.md`.
- **Past, nové pravidlo:** statické pravidlo patří do `staticFindings`, aby ho měla deska i kresba. Pravidlo, které by hlásilo zjednodušené desky, patří jen do `checkDrawing`.
- **Past, místo nálezu:** `refsOfWarning` čte `subject` varování, které skládají `erc.ts` a `wiring.ts`. Kdo tam změní tvar textu, musí změnit i jeho; hlídá to `check.test.ts`.
- **Past, skript v Electronu:** soubor `.mjs` spuštěný Electronem nesmí na nejvyšší úrovni čekat na `app.whenReady()`, start se zasekne (`scripts/editor-images.mjs`).
- **Rychlost při Apply** zůstává, jak ji uživatel nastavil (`boardHost.ts`).
- **Ruční ověření** Q-045 zadavatel potvrdil 2026-12-27 na Ubuntu i Windows. Vydání 1.2.0 na GitHubu jen na jeho slovo ([BALENI.md](BALENI.md)).

## M30: výběr, schránka a kroky zpět (2026-12-26, větev `f12-zadani`, tag `m30`)

- **Kde co je:** [UI.md](UI.md) „Editor desky“, oddíl M30. Logika `src/editor/groups.ts` a `clipboard.ts`, klávesy a schránka v `EditorWindow.vue`, nabídka `EditorMenu.vue`.
- **Past, Ctrl+C a Ctrl+V:** nechodí jako klávesy, ale jako události `copy`, `cut` a `paste`; tak fungují i z nabídky *Edit* aplikace. Nabídka pravého tlačítka čte schránku přes `navigator.clipboard`.
- **Past, výběr drátů:** drát se pozná jen podle pořadí, proto se po úpravě, která mění jejich počet, výběr drátů zruší.
- **Past, prázdný čip v testech:** čip bez programu se emuluje pomalu (samé výjimky), test s během mu má dát `blink.elf`.

## M29: okno editoru (2026-12-25, větev `f12-zadani`, tag `m29`)

- **Kde co je a proč vlastní SVG místo Vue Flow:** [UI.md](UI.md) „Editor desky (M29)“.
- **Past, protokol:** odpověď editoru (`boardReply`) přijde až po `boardReplaced`. Jestli běží deska z editoru, se pozná podle počítadla `emu.boardGeneration`, ne podle pořadí sledovačů ve Vue.
- **Past, zavírání:** stránka editoru se se změnami brání znovunačtení (`beforeunload`), proto ji hlavní proces po odpovědi uživatele pouští přes `will-prevent-unload`. Při ukončení aplikace jde dotaz na změny **před** ukončením utility procesu, jinak by nebylo čím uložit.
- **Past, vedení drátů:** tvar drátu bez ohybů závisí na okolí (jiné dráty a součástky). Kdo ho potřebuje pevný (uzel na drátu), musí si body uložit, jak to dělá `branch` v `edits.ts`.
- **Nálezy při kreslení** (`resolveWiring` s `refs`) jsou M31. Do té doby je uživatel vidí po **Apply** v panelu Warnings, zkrat napájení jako chybu dole v editoru.

## M28: napájení, rezistor, katalog součástek (2026-12-25, větev `f12-zadani`, tag `m28`)

- **Kde co je:** pravidla zapojení `core/src/board/wiring.ts` (čistá funkce `resolveWiring`, vrací sítě, budiče, nálezy a chyby; použije ji i editor), katalog `core/src/components/catalog.ts` (`COMPONENT_CATALOG`, `newComponentSpec`, `paramProblems`), kresba `core/src/board/layout.ts`. Popis: [BOARD-JSON.md](BOARD-JSON.md), pravidla Q-044, domněnky A-059 a A-060, nálezy `ERC-009` až `ERC-011`.
- **Past, staré relace:** `BoardConfig` bez `openTerminals` znamená „LED bez katody a tlačítko bez druhého vývodu jsou na zemi“. Tak ho mají soubory relací z dřívějška i testy, které staví `Board` přímo. `specToBoardConfig` nastavuje `openTerminals: true` a `parseBoardJson` starým deskám `"to": "gnd"` doplní.
- **Past, čísla sítí:** soubor relace odkazuje na sítě pořadím. Nepovinný vývod (`led.k`, `button.b`, napájení zařízení) proto dostane síť, jen když je zapojený; jinak by se čísla posunula a staré relace by se přehrály špatně.
- **Ukázkové desky** zůstaly ve verzi 2, aby je otevřela i starší aplikace; verzi 3 mají jen desky s novými součástkami nebo s kresbou (`button-two-leds.json` a příklady součástek, docs/LESSONS.md). **Save board…** ukládá vždy verzi 3, kterou aplikace 1.1.0 odmítne.
- **Kontroly:** všech 37 desek z `docs/boards`, `examples/vscode` a lekcí běželo 25 ms (s tlačítky) se stejným stavem jako na kódu před změnou a relace nahrané starým kódem se přehrály na stejný stav.

## Dokončení M25 (2026-12-24)

- Stav a ověření jsou v [F11](../faze/F11-zverejneni.md) u M25. Na slovo zadavatele sloučeno do `main` a označeno tagem `m25`; tagy `m26` a `m27` nastavené nejsou.
- **Části testů `core` v CI:** `pnpm --filter @ch32v003/core test --shard=1/3`. Vitest sám dělí soubory jen podle počtu; vyrovnané části dělá `packages/core/vitest.config.ts` podle tabulky změřených časů. Nový pomalý soubor (nad 20 s) do ní přidej; když tam chybí, testuje se také, jen části nevyjdou stejně dlouhé. Bez `--shard` se nic nemění, místní `pnpm test` běží jako dosud.
- **Past:** části v `ci.yml` (`1/3`, `2/3`, `3/3`) musí být všechny. Vynechaná část znamená testy, které neběží, a CI zůstane zelené.

## Balení aplikace (2026-12-23, větev `baleni` veřejného repozitáře, M27)

- Pracuje se v `~/ch32v003-emulator` (veřejná historie, adresa `noreply`). Všechno o balíčcích, projektech ze ZIPu a vydání je v [BALENI.md](BALENI.md); ruční ověření Q-043.
- **Pasti:** zkušební emulátor spuštěný pod `xvfb-run` se na ploše s Waylandem otevře uživateli na obrazovce, pokud se nezruší `WAYLAND_DISPLAY` a nenastaví `XDG_SESSION_TYPE=x11`. Skript `emulator.mjs` si k desce pamatuje i číslo procesu, starý záznam po zavřeném emulátoru proto neplatí.

## Ukázkové desky ve verzi 2, dokumentace projektů a Windows (2026-12-22, větev `desky-v2`)

- **Desky:** všech 23 zbývajících `docs/boards/*.json` má `formatVersion` 2 a výslovně `"part": "CH32V003F4P6"` (dřívější výchozí díl). Každá se proti verzi 1 postavila a běžela 200 µs se stejným stavem (`describeBoard`). Verze 1 se dál čte (`packages.test.ts`); že ji ukázkové desky nemají, hlídá `loadBoard.test.ts`. Ve verzi 1 zůstávají desky lekcí 1 až 5, generátory `uart-ring.gen.mjs` a `i2c-bus.gen.mjs` a desky v `mockHost.ts` (nezadané).
- **`pnpm ci:series` byla červená už před převodem:** `ci-systick_irq` u semínek 7, 13 a 15 (`DMDATA0` s bity 7:6 = 10 bez programátoru, každý znak `printf` čeká celý timeout; tak se chová i čip, [PROGRAMATOR.md](PROGRAMATOR.md)). Není to chyba modelu, limit série je teď 10 s místo 1,5 s. Série není v `pnpm test`, při změně chování čipu ji pustit zvlášť.
- **Kontroly:** lint, typecheck, desktop 272, cli 45, docs 14, sestavení webu, `check:generated`, smoke test, `ci:series` a `packages.test.ts` z `core` zelené; zbytek `core` a `gdb` se neopakoval (kód `packages/` beze změny od úplného běhu na `28382f5`).
- **Windows, první kolo (2026-12-23):** testy a aplikace v pořádku, F5 narazilo na starý Node.js ve VS Code; opravy z větve `windows-node` sloučené do `f10` a přenesené na sdílení. S Node.js 26 zadavatel prošel všechny projekty (Q-042, potvrzené); testy `desktop` po opravě (`fb2702b`) tam prošly celé (272, 2 přeskočené).
- **Windows:** co pustit a ověřit je v Q-042 ([QUESTIONS.md](QUESTIONS.md)); od posledního úplného běhu tam (`767b29c`) přibyl celý M16, U1 až U6 a projekty pro VS Code.

## Projekty pro VS Code a skupiny registrů (2026-12-22, větev `vscode-priklady`, sloučeno do `f10` a přeneseno na sdílení na pokyn zadavatele)

- **Registry:** `RegistersPanel.vue` kreslí skupiny z `lib/registerGroups.ts`; kotva `data-tour="registers"`, `data-testid` a `data-reg` zůstaly.
- **Projekty:** `examples/vscode` (návod `README.md` tamtéž, vývojové poznámky [GDB.md](GDB.md) „Hotové projekty“), spouštěcí skript `scripts/emulator.mjs`, test `apps/desktop/test/vscode-examples.test.ts`. Kód emulátoru ani `packages/*` se nezměnil.
- **Pasti:** `.vscode/` je v `.gitignore` vyloučené, výjimka platí jen pro `examples/vscode/*/`. Skript zjišťuje běžící emulátor obsazením portu, ne připojením (připojení čip zastaví). Desku, se kterou emulátor spustil, si pamatuje v dočasném adresáři; když uživatel v okně otevře jinou, skript to neví. Až bude aplikace zabalená, `start()` ve skriptu má spouštět ji místo `electron-vite dev`.
- **Ruční ověření:** Q-041 potvrzené zadavatelem 2026-12-22, Windows 10 2026-12-23 (Q-042). Rozšíření PlatformIO si při otevření projektu přepisuje `platformio/.vscode/extensions.json` a zakládá `.gitignore`, v repozitáři je proto jejich podoba.
- **Kontroly před sloučením:** lint, typecheck, desktop 272, docs 14, cli a `lint-rules.test.ts` z `core` (změnil se `eslint.config.js`) zelené; zbytek `core` a `gdb` se neopakoval, `packages/`, `firmware/` a `calibration/` jsou beze změny od úplného zeleného běhu na `28382f5`.
- **Dva emulátory naráz** nespouštět ve stejné chvíli: `electron-vite dev` staví do společné složky `apps/desktop/out` a start se může srazit.

## Průzkum periferií (2026-12-14)

- U1, U2A a opravy chování podle čipu (DMA, softwarové události časovačů, start ADC zápisem `ADON`; sonda `firmware/dma_probe`, test `dma-chip.test.ts`) jsou ve `f10` (`615e48e`) a na sdílení.
- Zadavatel odložil U2B a U3: periferie se projdou systematicky a emulátor se opraví v dávkách, postup a pořadí v [PRUZKUM-PERIFERII.md](PRUZKUM-PERIFERII.md). Větev `m16-periph` (pracovní strom `~/ch32v003-periph`). Každý soupis otázek nejdřív schválí zadavatel, teprve pak se měří.
- Časování CPU (Q1–Q8 v `ukoly/U2A-nalezy.md`) čeká na rozhodnutí zadavatele zvlášť. Při změně časování se vrátit i k rozdílům z průzkumu časovačů, USART1 a ADC: `irq.latency` (Q1, Q3), `dma.sram` (Q6), `dma.latency` a `dma.sr` (Q7), oddíl „Vrátit se při změně časování“ tamtéž.
- Co nešlo změřit na jedné desce (RTS, synchronní příjem, příjem mezi dvěma čipy, analogový režim na vstupech USART, SPI a I2C), čeká na propojení desek: [ukoly/U3-dve-desky.md](ukoly/U3-dve-desky.md), oddíl „Z průzkumu na jedné desce“.
- **TIM1 a TIM2 hotové (2026-12-16, sloučeno do `f10`):** model časovačů přestavěný podle čipu (`peripherals/tim.ts`, [TIM.md](TIM.md) „Co dělá čip“), sondy `firmware/probe_tim_a`, `probe_tim_b`, test `tim-chip.test.ts`, rozpory s TRM Q-030. Stav čipu verze 5, relace formát 8.
- **USART1 hotový (2026-12-16, sloučeno do `f10`):** model přestavěný podle čipu (`peripherals/usart.ts`, [USART.md](USART.md)), navíc emuluje `RWU`, poloviční duplex, CK, CTS a LIN; sondy `firmware/probe_usart_a`, `probe_usart_b` (kroky případů v `probe_common/usart.h`), testy `usart-chip.test.ts` a `usart-multi.test.ts`, rozpory s TRM Q-031. Stav čipu verze 6, relace formát 9.
- **ADC hotový (2026-12-16, sloučeno do `f10`):** nový model podle čipu (`peripherals/adc.ts`, [ADC.md](ADC.md)), starý zůstal jen pro CH32V00x (`adc-v00x.ts`, neměřeno). Nově spouště z pinů, `DLYR`, kalibrace s následky, komparátor OPA viditelný na PD4 (`opa.ts`, `Gpio.setAnalogOut`); piny pro ADC a OPA sleduje `pinwatch.ts` (jeden přijímač na čip, událost `PIN_PLAN`). Sondy `firmware/probe_adc_a`, `probe_adc_b` (`probe_common/adc.h`, společné kroky v `steps.h`), testy `adc-chip.test.ts` a `adc-multi.test.ts`, rozpory s TRM Q-032. Stav čipu verze 7, relace formát 10.
- **GPIO, AFIO a EXTI hotové (2026-12-16, sloučeno do `f10`):** model podle čipu ([GPIO.md](GPIO.md)): hodiny, reset a zápis po bajtech, součet výstupů na pinu, analogový režim pro všechny vstupy, falešné hrany EXTI a časovačů, `SWIEVR` jako úroveň, `PA12_RM`, `TIM1_IREMAP` (`peripherals/lsi.ts`). Sondy `firmware/probe_gpio_a`, `probe_gpio_b` (`probe_common/gpio.h`), testy `gpio-chip.test.ts` a `gpio-multi.test.ts`, rozpory s TRM Q-033. CH32V00x zůstává postaru (varianta `v00x` GPIO, AFIO a EXTI). Stav čipu verze 8, relace formát 11.
- **RCC, hodiny, SysTick a MCO hotové (2026-12-16, sloučeno do `f10` 2026-12-17):** model podle čipu ([RCC.md](RCC.md)): `SW` čeká na zdroj, náběhy PLL, LSI a HSE, přerušení 19, zastavené hodiny čipu (`Machine.stopClock`, `W-RCC-STOP`), SysTick jako tik se shodou, volnou děličkou a úrovní přerušení, DMA ve spánku stojí, `clock.lsiHz` a variace `lsi`. Sondy `firmware/probe_rcc_a`, `probe_rcc_b` (`probe_common/rcc.h`, `startup_rcc.S`), testy `rcc-chip.test.ts` a `rcc-multi.test.ts`, rozpory s TRM Q-034. CH32V00x zůstává postaru (varianta `v00x`, `SysTickV00x`). Stav čipu verze 9, relace formát 12.
- **FLASH a option bytes hotové (2026-12-17, sloučeno do `f10`):** nový řadič podle čipu (`peripherals/flashreg.ts`, [FLASH.md](FLASH.md)), starý zůstal jen pro CH32V00x (`flashreg-v00x.ts`, neměřeno). Jádro stojí, dokud flash neodpovídá (`Bus.flashClosed`, `Cpu.flashWait`, událost `FLASH_READY`), přerušení 18, zaseknutí `W-FLASH-HANG`, zámek klíčů `W-FLASH-KEY`, `OBERR` do vypnutí napájení, variace `flash`, nenahraná flash 0xFF. Sondy `firmware/probe_flash_a` (čtyři části) a `probe_flash_b` (dvě; `probe_common/flash.h`, `startup_flash.S`), testy `flash-chip.test.ts` (asi 4 minuty) a `flash-multi.test.ts`, rozpory s TRM Q-035, Q-015 uzavřená. Stav čipu verze 10, relace formát 13. Svolení ke změnám option bytes platilo jen pro tento úkol (P13 a).
- **PWR, standby, AWU, PVD a watchdogy hotové (2026-12-17, sloučeno do `f10`):** model podle čipu ([PWR.md](PWR.md)), starý zůstal jen pro CH32V00x (`pwr-v00x.ts`, `watchdog-v00x.ts`, neměřeno). Standby zastaví osu HCLK čipu (`Machine.stopClocks`, `startClocks`), periferie proto stojí samy; nový parametr `wake.standby` (tabulka `ch32v003` 1.1.0), `SLEEPDEEP` bez `PDDS` resetuje, registry PWR a WWDG chtějí hodiny, IWDG začíná od 0xFFF. Sondy `firmware/probe_pwr_a` a `probe_pwr_b` (po čtyřech částech; `probe_common/pwr.h`, `startup_pwr.S`), testy `pwr-chip.test.ts` (asi 5 minut) a `pwr-multi.test.ts` (asi 3 minuty), rozpory s TRM Q-036. Stav čipu verze 11, relace formát 14 (po opravě zkracování historií 15). Další v pořadí je bod 8 (jádro, výjimky, ladicí modul, stav po zapnutí): soupis otázek je v [PRUZKUM-PERIFERII.md](PRUZKUM-PERIFERII.md) oddíl 8, schválený 2026-12-18 (P19 až P22 a), změřený a sloučený (následující bod). Svolení zapsat `LKUPEN` (P19 a) platilo jen pro ten úkol a skončilo.
- **Jádro, výjimky, PFIC, lockup, reset a ladicí modul změřené (2026-12-18, sloučeno do `f10`):** model podle čipu ([CORE.md](CORE.md)), řízený položkou `core.measured` v `chips/ch32v003.chip.json` (CH32V00x ji nemá a chová se postaru). Dekodér (`SYSTEM` přehlíží `rd` a `rs1`), CSR (`mcause`, `dpc`, `dcsr`; reset nechá `mscratch`, `mepc`, `mcause`), lockup (`Cpu.lockupHook`, reset `lockup` bez příznaku, `EXTEN_CTR.LKUPRST`, `W-LOCKUP`), NMI bez `MIE` a se zvláštní kopií `mepc`, událost WFE při každém vstupu do obsluhy, kód mimo flash a SRAM (`Cpu.fetchForeign`, náhradní položka `DecodeCache.foreignEntry`, `W-FETCH`), výjimky sběrnice (`Bus.busFaults`), HPE (zrcadlení v SRAM, `EABIEN`, `W-HPE-SP`), PFIC (jen existující přerušení, `GISR`/`IACTR` s výjimkou, VTF, dozvuk po `IRER` a prahu podle P20 a `Pfic.lingerAfter`), `DMDATA` bez zápisu části slova, `ESIG`, varování `W-SMC` při zápisu do kódu těsně za ním (P22 a; v horké smyčce jedno porovnání u zápisu do SRAM, šablona `dispatch.template.txt`). Sondy `firmware/probe_core_a` (tři části), `probe_core_b` (tři části), `probe_core_e4` (E4, nezměřeno), společné `probe_common/core.h`, `startup_core.S`, skripty `bench.py`, `core_bench.sh`; test `core-chip.test.ts` (asi 2 minuty), rozpory s manuálem Q-037. Stav čipu verze 12, relace formát 16. Commity `d4ecf22` (sondy), `4a28d54` (záznamy), `10c774d` (oprava), dokumentace za nimi. Zastavené jádro (E4) zůstalo nezměřené. Další v pořadí je bod 9 (I2C1, SPI1, USART mezi deskami): soupis je v [PRUZKUM-PERIFERII.md](PRUZKUM-PERIFERII.md) oddíl 9, schválený 2026-12-18 (P23 až P25 a). **Desky jsou od 2026-12-18 propojené** podle tabulky v oddílu 9 (dráty 1 až 8, pull-upy na PC1 a PC2 desky A, drát 9 ne), zapojení ověřené (`firmware/probe_wires`). Od té doby platí pravidlo budičů z oddílu 9: starší sondy, které vyhrazené piny nebudí, jsou bezpečné; nic nového nesmí na propojený pin pustit push-pull, dokud protějšek nemá vstup.
- **I2C1, SPI1 a USART mezi deskami změřené (bod 9, 2026-12-18; sloučeno do `f10` 2026-12-19):** model podle čipu u CH32V003 (rozlišuje `afio.v00x`; CH32V00x zůstává postaru, nové funkce z TRM má také): I2C ([I2C.md](I2C.md): časy START, STOP, vysoké fáze a držení dat, pozdní uvolnění SCL slave, `BUSY` vždy při `PE` = 1 s líným monitorem sběrnice, zamrznutí při `PE` = 0, PEC, `POS`, `LAST`, pravidla `BERR` a `STOPF`), SPI ([SPI.md](SPI.md): začátek slova, `RXNE`, piny podle `MSTR`/`SPE`, MOSI v klidu 1, MISO takt po SCK, `LSBFIRST`, RXONLY a jednovodičový příjem, CRC slave, `MODF` od pinu), RTS USART ([USART.md](USART.md); pin RTS v `chips/ch32v003.chip.json`), spoušť ADC z pinu v analogovém režimu, `Dma.remaining`, okno zaseknutí při zastavování hodin neplatí pro událost z pinu ([PWR.md](PWR.md), A-046). Sondy `firmware/probe_i2c`, `probe_spi`, `probe_link` (role podle UID, `probe_common/link.h`, skript `probe_common/twoboard.sh`), testy `twoboard-{i2c,spi,link,standby}-chip.test.ts` se společným `helpers/twoboard.ts` (pomalé: I2C část 1 asi 26 minut a USART asi 11 minut, protože záchyt časovačem na sdílených sítích nutí plánovač do kroků po taktu; E3 asi 4 minuty; E6 se nespouští, HSE z pinu emulátor nemá). Rozpory s TRM Q-038. Stav čipu verze 13, relace formát 17. Desky zůstávají propojené dráty 1 až 8 (drát 9 odpojený), na obou je `printf_probe`. Průzkum periferií (body 1 až 9) je tím celý. Další podle P23 je U3: etapa 6 kalibrace, `emu calibrate` pro dvě desky a závěrečné měření všech etap (uzavře M16); návrh zadání je v [ukoly/U3-dve-desky.md](ukoly/U3-dve-desky.md) (přepsáno 2026-12-19), schválené 2026-12-19 (P26 až P29 a), změřené 2026-12-19 (oddíl „U3“ níže).
- **Synchronní příjem USART (Q-038 bod 13, 2026-12-19, sloučeno do `f10`):** s `CLKEN` a `RE` bere přijímač CH32V003 RX na zachycovací hraně impulzu vlastního CK a slovo dokončí posledním bitem (bez `LBCL` nic, `FE` nikdy); CH32V00x postaru (`params.syncRx` jen v `chips/ch32v003.chip.json`). Řádky `sync.*` v `twoboard-link-chip.test.ts` se shodují s čipem. Stav čipu verze 14, relace formát 18. Podrobně [USART.md](USART.md), A-017.
- **Pasti bodu 9:** monitor sběrnice I2C běží při `PE` = 1 vždy, ale líně (bez citlivých vstupů a událostí), dokud periferie nemá adresu a master nečeká; při probuzení reaguje jen na hrany od toho okamžiku (`eagerFromNs`), jinak by dohnal starou historii. Reakce slave SPI (MISO) musí přijít nejdřív o lookahead (1 takt) po hraně, jinak ji kauzální plánovač ztratí. Sonda, která na spící desce běží bez terminálu (nahraná `-w … flash -b`), se v opakovaných bězích nerozběhla ani po vypnutí napájení (nevysvětleno; první běh šel), proto standby běží s terminály na obou deskách a záznam spící desky končí jejím prvním standby.
- **Pasti jádra:** `Cpu.reset` už nenuluje `mscratch`, `mepc` a `mcause` (jen `powerOnCsrs` při zapnutí); kdo v testu čeká nuly po resetu, musí počítat se starou hodnotou. Každý vstup do obsluhy nastaví `eventLatch`: WFE hned za přerušením se vrátí, testy s WFE na to musí myslet. Čtení za koncem SRAM a flash vrací v CH32V003 výjimku 5 i v tolerantním režimu (`Bus.busFaults`). `Pfic` drží jen přerušení z `interrupts.numbers` popisu čipu: nová periferie s přerušením mimo seznam se tam musí doplnit. Kód mimo flash a SRAM se dekóduje do jedné položky pořád znovu a hlásí `W-FETCH`; horká smyčka ji bere jako SRAM.
- **Plánovač pro desky s více čipy opravený (2026-12-17, sloučeno do `f10`):** zápis, který zapíná vstup, a přenos DMA, který čte piny, čekají na ostatní čipy ([CAUSAL.md](CAUSAL.md) pravidla 1 a 5, Q-016 vyřešená; testy `receiver-start-multi.test.ts`, `dma-multi.test.ts`). Zbývá ADC čtoucí digitální úroveň sítě buzené jiným čipem (A-026). Rychlost po zásahu do smyčky CPU změřená není (`packages/core/bench`).
- **Pasti PWR:** ve standby je `cpu.cycles` pomocná osa v taktech HSI a po probuzení se **vrátí** na hodnotu, kdy se hodiny zastavily (čas desky jde dál, `TimeBase` má mezeru). Kdo si pamatuje číslo cyklu přes standby, musí místo něj použít čas. Události, které HCLK nepotřebují, jsou ve `STANDBY_KINDS`, ostatní čekají ve `stopped.held`; nová periferie s vlastním LSI nebo asynchronním probuzením tam musí přibýt. Přijímač hran má metodu `onClockRestart` (hrany z doby standby nevidí, jen rozdíl úrovní). Debugger čte periferie ve standby přes `Bus.standing`. `0xAAAA` před `0xCCCC` i v testech, jinak IWDG čeká 4096 dílků. Zápis do PWR bez `PWREN` se ztratí.
- **Pasti FLASH:** obsah flash se změní až na konci operace (v testech posuň čas, `PER` trvá 50 ms); `bus.read` z flash během operace vrátí `BusStatus.WAIT`, obsah ukáže `peek`; režim a `STRT` musí být dva zápisy; `KEYR` po jednom špatném klíči nejde odemknout bez resetu, pomocné zápisy mezi klíči proto nedělej; jádro, které čeká na flash, má `state` = `SLEEP` a `flashWait`, kontroly „spí“ na to musí myslet (DMA běží dál); horká smyčka má při zavřené flash `flashSpan` = 0 a jde pomalou cestou, po změně ji musí pustit přes `service` příznak `flashChanged`.
- **Pasti RCC a SysTick:** `SWS` se po zápisu `SW` čte postaru ještě 2 takty a `CNTIF` až takt po shodě (v testech posuň čas); `CNT` po zapnutí není 0 (`ramInit`), po resetu zůstává; čtení `CNT` v témže taktu jako zápis do SysTicku ukáže hodnotu dalšího taktu (jen v testech); když stojí hodiny, plánovač bere jen `IWDG_EXPIRE` a `CHIP_RESET` (`Scheduler.only`) a přijímače se nespouštějí; pro HSE podle sondy je v testu přípravek `helpers/oscin.ts` (`Rcc.setHseInput`).
- **Pasti GPIO:** zápis do GPIO bez `IOPxEN` se ztratí (testy, které píšou registry přímo, musí hodiny zapnout); číslicový vstup periferie se bere z `Gpio.inputNet(i)`, ne z `pinNet`, jinak nevidí analogový režim; výstup periferie se hlásí se svým `AfSource`, jinak přepíše cizí; smazání `INTFR` ve stejném taktu jako hrana příznak sní, v testu proto mezi ně dej čas.
- **Pasti ADC:** zápis `CTLR1` bez `CALVOL` a pak `CAL` posune všechny výsledky asi o 100 kódů dolů (varování `W-ADC`, dělá to i `adc_injection`); `EOC` je až na konci skupiny; co se děje na hraně ADCCLK, zpracovává emulátor o takt později, aby platil i zápis v taktu hrany; data jsou v registru o 2 takty dřív než příznak a nemají vlastní událost (`read32` se dívá na `tData`), `peek` je proto uvidí až s příznakem.
- **Pasti USART:** po `TE` odejde první bajt až za 11 bitů (klidový rámec) a každý další začíná na hranici bitu; `TC` maže jen čtení `STATR` a pak zápis `DATAR`; TX před prvním bitem plove, soused na téže síti proto vidí 0; čísla ticků generátoru mohou být i záporná; stav nesmí záviset na tom, jak daleko se který pohled do historie podíval (`look` bere čas ticku, ne čas volání).
- **Pasti TIM:** registr čtený v taktu, kdy se mění, ukáže starou hodnotu (v testech použij `peek` nebo posuň čas); po zápisu `UG` běžícího čítače, `ATRLR` a `CHxCVR` se změna projeví až za 1 až 2 takty; AF pin TIM2 před `CCxE` a pin časovače bez hodin plovou.

## U6: neměřené CH32V00x skryté v aplikaci, lekcích a nápovědě (2026-12-22, větev `skryti-v00x`, nesloučeno)

- **Zadání:** [ukoly/U6-skryti-v00x.md](ukoly/U6-skryti-v00x.md), rozhodnutí P30 až P34 a (ZADANI.md §1.1, F10 M23). `packages/core` beze změny, desky se nepoužily. Ruční ověření v Electronu: **Q-040**, potvrzené zadavatelem 2026-12-22.
- **Co je změřené:** seznam rodin na jednom místě v každé aplikaci: `apps/desktop/src/shared/measured.ts` (`MEASURED_FAMILIES = ['CH32V003']`, `isMeasuredPart`, `boardIsMeasured`, `offeredParts`) a `apps/cli/src/measured.ts` (stejné pravidlo, `unmeasuredParts`, text varování). Rodina se bere z `ChipDesc.family` (u CH32V00x jméno die). Až se změří další čip, přidá se jeho rodina do obou seznamů.
- **Aplikace (P30, P31):** nastavení `showUnmeasured` v `stores/settings.ts` (výchozí `false`, ukládá se s ostatními), přepínač v horní liště (`BoardBar.vue`, kotva `data-tour="show-unmeasured"`, jen v aplikaci, ne v nápovědě/mocku). Nabídka dílu (`ChipPanel.vue`) = díly CH32V003 + díl, který čip má; se zapnutým nastavením všechny, neměřené s příponou „(unmeasured)“. Upozornění nezávisle na nastavení: řádek v horní liště (`chips.unmeasured`, kotva `unmeasured-board`) a štítek u čipu (`unmeasured-chip`), třída `.badge.warn`. Lekce a příklady: `guide.shownLessons`, `guide.shownExamples` (filtr podle desky, ne podle id); `guide.lessons` a `openLesson(id)` dál znají všechno (stránka lekce 6 v nápovědě ji otevírá podle id). Texty v `lib/strings.ts` (`measuredText`). Test `apps/desktop/test/unmeasured.test.ts`; `lessonHarness.createHarness` bere volitelně `loadBoardFile`.
- **Nápověda (P31, P32):** stránka `apps/docs/concepts/experimental-chips.md` (v menu skupina „Experimental“), ostatní stránky mluví o CH32V003 a odkazují na ni. Seznam lekcí na webu (`LessonList.vue`) lekci 6 vynechá, protože web nastavení nemá; stránka lekce 6 zůstává (odkaz z experimentální stránky) s rámečkem `UnmeasuredNote.vue`. Zdůvodnění: seznam odpovídá výchozímu stavu aplikace a všechno o CH32V00x je na jedné stránce. `pages.test.ts` hlídá, že každá stránka, která jmenuje rodinu, odkazuje na experimentální stránku a že lekci 6 nabízí jen ona.
- **Příkazová řádka (P33):** `emu run`/`sweep` po sestavení úloh a `emu calibrate` (nejdřív podle `--part`, u `--merge` podle protokolu) vypíšou jednou na stderr `emu: warning: unmeasured chip (…): behaviour and timing come from the datasheet, not from measurement`. `CalibrateIo.warn` je volitelné. Nápověda `calibrate --part` uvádí CH32V003F4P6 jako první.
- **Past:** odpojené okno čipu (⧉ detach) načte nastavení při otevření; přepnutí v hlavním okně se v něm projeví až po znovuotevření.

## U5: metodika měření a rozdíly čipu proti dokumentaci (2026-12-22, větev `metodika`, nesloučeno)

- **Zadání:** [ukoly/U5-metodika-a-rozdily.md](ukoly/U5-metodika-a-rozdily.md). Jen dokumentace a web nápovědy, kód emulátoru, firmware ani stránky o CH32V00x se neměnily, desky se nepoužily.
- **Výstupy:** [METODIKA-MERENI.md](METODIKA-MERENI.md) (česky: postup po periferiích, časování, infrastruktura sond, dvě desky, pasti, proč nestačí ch32fun a TRM, zobecnění na další čip včetně slabiny `variant: 'v00x'` a návrhu pojmenovaných přepínačů, rozpočet); na webu `guides/measuring-a-chip.md` a `reference/chip-vs-documentation.md` (94 bodů Q-029 až Q-038 po periferiích, časování, neměřené, co emulátor dělá jinak), obě v postranním menu, odkazy z `getting-started.md` a `guides/calibration.md`.
- **Test:** `apps/docs/test/pages.test.ts` hlídá obě stránky a to, že stránka rozporů má body 1 až 94 a jejich počet sedí s číslovanými body Q-029 až Q-038 v `QUESTIONS.md`. Kdo přidá bod do Q-030 až Q-038, musí doplnit řádek na stránku (čísla posunout).
- **Past:** návrh rozložit `variant: 'v00x'` na pojmenované přepínače (METODIKA-MERENI oddíl 7.4) je jen návrh, čeká na rozhodnutí zadavatele.

## U4: model časování po závěrečném měření (2026-12-19, M16 potvrzená a otagovaná 2026-12-20)

- **M16 uzavřená:** Zadavatel 2026-12-20: „Potvrzuji M16.“ Výsledek (1701 z 2054, zbytek jako známé odchylky modelu) přijatý, sloučeno do `f10`, tag `m16`, přeneseno na sdílení. Další práce podle `faze/F7-kalibrace.md` „Po M16“: návrh pořadí a rozsahu ([NAVRH-PO-F10.md](NAVRH-PO-F10.md)) čeká na souhlas zadavatele.
- **Větev `m16-periph`** (`~/ch32v003-periph`). Souhrn pro zadavatele: [ukoly/U4-nalezy.md](ukoly/U4-nalezy.md); zadavatel 2026-12-20 rozhodl (Q-039, U4-nalezy oddíl 9), **zbývá jen potvrzení výsledku**, pak koordinační session vytvoří tag `m16`.
- **Rozhodnutí 2026-12-20, provedeno:** tabulka `ch32v003` 2.0.1 (`fetch.sram.enter` 1, import ho odvozuje z `ALU.C16` ve 24 MHz s `LATENCY` 0, kde čip i model dávají 1), shoda **1701 z 2054**; pravidla Q1 až Q4 jen pro CH32V003: `core.timingRules` v popisu čipu (`busData`, `redirectWait`, `handlerFirstWord`, `trapAsInterrupt`), značky `//@rule:…` v šabloně horké smyčky, `Cpu.trap`/`raise`; CH32V00x jako v `766d4f7` (generovaný `cpuDispatchCalV2C.ts` i předpověď `emulator-protocol-v00x.log` stejné), tabulka `ch32v00x` 1.0.1 s hodnotami z 2026-12-13. Stav čipu (15) ani relace (19) beze změny.
- **Past:** `mixed-board.test.ts` (CH32V003 master, CH32V006 slave) dál vrací „80 5a a0 BAD“: rozhoduje změřené `data.ahb.load` 1 masteru CH32V003, ne model V2C (U4-nalezy 9.2). `probe_link` část 1: `adc.pd3` a `adc.pc2` o takt kratší (rutiny v SRAM, `fetch.sram.enter` 1), výjimka `near:1`.
- **Model:** Q1 (datový přístup do paměti kódu drží sběrnici: `busData` v `cpu/fetchslots.ts`, volá ho horká smyčka i `CalibratedTimingModel.dataSame`), Q2 (přesměrování čeká na rozpracované slovo; inline v šabloně, jen u slova delšího než takt, referenční `redirectAt` v modelu), Q3 a Q4 (`Cpu.trap`, `handlerFetch`), Q6 a Q7 (`peripherals/dma.ts`: `due`, `flagAt`, událost `DMA_FLAG` = 44), tabulka `ch32v003` 2.0.0 a `ch32v00x` 1.0.0 formátu 3. Stav čipu 15, relace 19. Popis a odvození: [TIMING.md](TIMING.md) „Rozšíření modelu“ 2026-12-19 a „Tabulka `ch32v003` 2.0.0“.
- **Protokoly:** závěrečné logy jsou v `calibration/2026-12-19-<UID>-run<k>.log` (přesunuté z `calibration/2026-12-19/final/`, tam zůstaly tabulky a zprávy `emu calibrate`). Validační test `calibration-emulator.test.ts` (etapa 1) a `calibration-chip.test.ts` (etapy 1 až 4) běží na nich; zbytek (454 z 2054) je v `test/vectors/calibration-residuals.json`, přepis `UPDATE_CALIBRATION_RESIDUALS=1`. Předpovědi `vectors/emulator-protocol*.log` přepíše `UPDATE_EMULATOR_PROTOCOL=1` i tehdy, když se srovnání s předpovědí kvůli změřeným protokolům přeskočí.
- **Import:** `data.*.same` = `u − slovo` (nový význam), `deriveStage4` odvozuje parametry etapy 4 (`ctrl.trap`, `data.ahb.*`, `dma.req.delay`, `dma.cpu.stall`, …); `dma.tc.delay` a `fetch.depth` ne. Nesoulad struktury `irq.hpe.pop` (flash 8, SRAM 7) hlásí dál, je to zbytek, ne chyba importu (Q-039).
- **Rychlost:** asi o 7 % pomalejší na 48 MHz z flash a u 16bitového kódu v SRAM, desky s DMA asi o 6 % (nad původní mezí 5 %); **zadavatel to 2026-12-20 přijal** („Zpomalení do 10 % mi nevadí“, Q-039), viz [BENCHMARKS.md](BENCHMARKS.md) „M16: model po U4“. Benchmark smyček z U3 běží s `LATENCY` 0, kde Q2 nic nedělá: měřit i s `LATENCY` 1 (`BENCH_L1=1` ve skriptu z poznámek U4).
- **Pasti:** benchmarky se smyčkou `ecall` potřebují obsluhu zarovnanou na 1 KB (A-021), jinak skočí na 0 a nekončí (stalo se i s prototypem U3 na novějším kódu); výsledek horké smyčky kolísá mezi běhy až o 25 % podle toho, jak V8 přeloží smyčku, porovnávat jen nejlepší z několika běhů střídavě. `occupy` jako proměnná v každé instrukci stála 4 až 7 %, proto Q1 volá funkci jen v místě přístupu. Q2 je v šabloně inline (volání `model.redirectAt` u každého skoku stálo na `LATENCY` 1 až 16 %); `redirectAt` v modelu zůstal jako referenční popis. Konstanta verze formátu tabulky je `TIMING_TABLE_FORMAT` (test „žádné číselné konstanty taktů v `timing/`“ ji vynechává). Test CaiB ve `fetch-model.test.ts` potřebuje jako „pomalý úsek“ čtení ze SRAM: čtení z flash teď drží flash a buffer se nenaplní.
- **Kontroly po rozhodnutí 2026-12-20:** Úplný běh (`pnpm test`, `pnpm lint`, `pnpm typecheck`) po rozhodnutí 2026-12-20, 2026-12-20, vše zelené: core 105 souborů / 1607 testů (4 přeskočené), cli 43, docs 12, gdb 61, desktop 237. Běžel na `69a700f` s jedinou necommitnutou změnou (odvození `fetch.sram.enter` z `ALU.C16`), která pak beze změny vznikla jako `28382f5` (poslední commit s kódem; hash diffu ve výstupu). Předchozí běh na `e6c0f7d` padl v `apps/cli` `calibrate.test.ts` (odvození z `C1.NONE.IN`, oddíl 9.1). Výstup: `/home/otik/.config/Claude/side-session-notes/local_354190ea-aee3-436f-af90-a5a0e51bd08d/m16-periph-u4b-checks-final.out`.
- **Kontroly U4:** úplný běh (`pnpm test`, `pnpm lint`, `pnpm typecheck`) na čistém stromu `71f8aba` (poslední commit s kódem `a7147da`), 2026-12-20, vše zelené: core 105 souborů / 1605 testů, cli 43, docs 12, gdb 61, desktop 237. Výstup: `/home/otik/.config/Claude/side-session-notes/local_2af9823a-63f8-4a81-a614-b87d3e5a3000/m16-periph-u4-checks-8022972.out`.

## U3: závěrečné měření M16 (2026-12-19, sloučeno do `f10`)

- **Větev `m16-periph`** (`~/ch32v003-periph`), sloučeno do `f10` a přeneseno na sdílení 2026-12-19 na pokyn zadavatele, žádný tag.
- **Měření:** etapy 1 až 4 na obou deskách po dvou bězích přes `pnpm emu calibrate --part CH32V003F4P6 --programmer <S> --runs 2 --timeout 480s --out calibration/2026-12-19/final` (Q-022 na Linuxu ověřené). Všech 2054 mediánů je stejných ve čtyřech bězích i se staršími protokoly (2026-12-12, 2026-12-13). `--merge` ze čtyř běhů: `"valid": false`, 1425 z 2054 shodně, nesoulad struktury jen `irq.hpe.pop` (flash 8, SRAM 7). Rozbor a podklady k rozhodnutí o Q1 až Q8: [ukoly/U3-nalezy.md](ukoly/U3-nalezy.md); srovnání s tabulkou: [TIMING.md](TIMING.md) „Závěrečné měření 2026-12-19“; benchmark: [BENCHMARKS.md](BENCHMARKS.md) „M16: závěrečné měření“.
- **Kód:** `emu calibrate` zná jen etapy 1 až 4 (P26 a; etapy 5 a 6 se nepíšou, U2B nahradil průzkum); časy na příkazové řádce berou minuty (`--timeout 8m`, dřív jen `480s`, ač nápověda uváděla `3m`). `packages/core/src/assumptions.ts` má u každého předpokladu `result` (výsledek ověření nebo důvod, proč ověřit nejde), přibyly A-009, A-015, A-016; test `assumptions.test.ts` hlídá shodu s `ASSUMPTIONS.md`. Model ani tabulka časování se nezměnily.
- **Windows** (P29 a): postup v [CALIBRATION.md](CALIBRATION.md) odd. 3a (vrátit LinkE z VM `sudo wch-link-attach --release`, zpět `sudo systemctl start wch-link-attach.service`); ve Windows zatím nevyzkoušený.
- **Stav desek:** obě mají `printf_probe` (zpětně přečtený), option bytes tovární (`USER/RDPR` 0af5/5aa5, ověřeno `-i`, `calibration/2026-12-19/final/options.txt`), propojení dráty 1 až 8 zůstává.
- **Pasti:** `emu calibrate --runs 2` ukládá sloučenou tabulku pod jménem `<datum>-merged-2.timing.json` bez UID: druhá deska ve stejné složce ji přepíše (po každé desce přejmenovat). Etapa 4 vypisuje přes ladicí drát 1300 řádků; při zatíženém stroji (souběžné testy) trvá až 7 minut, výchozí `--timeout` 3 minuty nestačí. Smyčka s výjimkami pro benchmark na CH32V003 potřebuje obsluhu zarovnanou na 1 KB (`mtvec` nemá bity 9:2, A-021), jinak skočí na 0 a nekončí.
- **Další: U4** ([ukoly/U4-model-casovani.md](ukoly/U4-model-casovani.md)), proveden: oddíl „U4“ výše. Zadavatel 2026-12-19: „Udělej Q1 až Q8 podle doporučení“ (doporučení v nálezech: Q1, Q3, Q4 jedním rozšířením, Q6 a Q7 nezávisle, Q2 a Q8 po Q1, `wake.standby` jen `tolerance`, protokoly z 2026-12-12 nepřesouvat, do `calibration/` až závěrečné).

## M16 rozběhnutá (2026-12-13)

- Zadavatel souhlasil s pořadím: analýza Q-024 → firmware s chybějícími případy → import a data → rozšíření modelu → uzavření M16. Nový hardware nebude (Q-027).
- **Model J1–J5 hotový** (souhlas zadavatele 2026-12-13): [ANALYZA-Q024.md](ANALYZA-Q024.md), popis a vzorce v [TIMING.md](TIMING.md) „Rozšíření modelu“. Kód: šablona horké smyčky (`cpu/dispatch.template.txt`, po úpravě `node scripts/gen-dispatch.mjs`), `Cpu.trap` (vstup do přerušení, `stallPc`/`stallBase` pro fetch obsluhy), `Pfic.delayed` + událost `PFIC_VISIBLE` (zpoždění žádosti), `Dma.run` (zdržení jen CPU v SRAM); tabulky formátu 2 (`ch32v003` 1.0.0, `ch32v00x` 0.4.0), relace formátu 6; import (`scripts/lib/calibration.mjs`) odvozuje i etapu 3 a nové parametry.
- **Srovnání s čipem:** `packages/core/test/calibration-chip.test.ts` spustí etapy 1–3 a porovná je se všemi protokoly v `calibration/2026-12-12/`; zbytkové odchylky jsou vyjmenované přesně (při změně modelu test ukáže, která se pohnula). Protokoly zůstávají v podsložce, dokud odchylky nevysvětlí etapa 4 (U2A).
- **Skrytá chyba plánovače (Q-028), opravená 2026-12-13:** plánovač událostí čipu během jednoho `runDue` držel zastaralé `nextCycle`, kontrola synchronizace další události proto viděla postup čipu o událost zpět a deska se zastavila. Test I2C s natahováním hodin zase běží normálně, k němu přibyly varianty tabulky, které chybu dřív vyvolávaly, a jednotkový test plánovače.
- **Úkoly pro další agenty:** [ukoly/README.md](ukoly/README.md) (U1 import a nástroje → U2A etapa 4 na desce A ∥ U2B etapa 5 na desce B → U3 dvě desky a závěrečné měření). Každý úkol běží ve vlastním pracovním stromu a větvi `m16-u*`; hlavní vlákno je slučuje do `f10`.
- Obě desky jsou připojené (deska A: LinkE `7DBE8F06035B`, deska B: `69618F06EEFE`); VM po restartu (jádro 7.0.0-48) připojila LinkE sama.

## Spánek a registry ladění podle čipu (2026-12-12, po F10)

- **Měření:** `docs/PROGRAMATOR.md`; firmwary `wake_probe`, `wake_sweep`, `wake_edge`, `wake_race`, `wake_window`, výstupy `calibration/2026-12-12/`. Porovnání emulátoru s čipem: `packages/core/test/sleep-chip.test.ts`.
- **CPU:** `cpu.wakeRequest()` = co jádro probudí, `cpu.wakeAt` = naplánovaný okamžik (`EventKind.CPU_WAKE`, `Machine.wakeTimeNs`). Změna HCLK za spánku okamžik přepočítá. Instrukční model (`timing.wakeGrid === null`) se probouzí hned.
- **Pasti:** s MIE = 0 `wfi` nic neprobudí, uspání bez závodu je `wait_for` v `firmware/multi/multi.h`. Spící čip odpoví nejdřív za 22 µs: testy s krátkými časy mezi čipy na to musí myslet. Kontrola „made no progress“ plánovačů počítá i provedené události (`scheduler.executed`), protože událost může skončit ve stejném taktu.
- **Profil `standalone`:** ladicí registry drží slovo ze semínka desky, `printf` proto v některých semínkách čeká na timeout a v jiných ne.
- **Zaseknutí (Q-026):** přerušení do `wake.hang` taktů po usnutí nebo čekající při `mret` se SLEEPONEXIT nastaví `cpu.hung` (ruší ho jen reset) a varování `W-SLEEP-HANG`. Když se firmware v emulátoru „sám zastaví“ ve `wfi`, hledej nejdřív toto varování.
- **Čeká na rozhodnutí:** Q-024 (časování).

## Windows (2026-12-12)

Sdílení je místní složka zadavatelova počítače s Windows 10 (`E:\NET\a\vyvoj\ch32v003`); `pnpm install` a testy tam jdou spustit přímo v ní (na Linuxu přes SMB ne). `apps/cli` tam po opravě příkazu v `repeat.md` (zpětná lomítka) prošla celá (37/37). První `pnpm test` ve Windows skončil v `packages/core` (1348 prošlo): chyběla složka `calibration/` (git prázdnou neukládá, chyběla by v každém klonu) a lint test vypršel při prvním načtení ESLintu; obojí opraveno, stejně jako zapomenutý ladicí test v `gdb`. **Druhý `pnpm -r --no-bail --workspace-concurrency=1 test` (2026-12-12, `767b29c`) prošel celý:** `core` 1361 (4 přeskočené), `apps/cli` 37, `apps/docs` 12, `gdb` 52 (9 přeskočených: bez `gdb-multiarch`), `desktop` 211 (1 přeskočený: bez `firmware/.deps`). Spuštění samotné aplikace (`pnpm dev`, smoke test) ve Windows ověřené není a CI nikdy neběželo.

**Zdroje firmwaru na jiném počítači (nalezeno ve Windows 2026-12-12):** tabulka řádků ELF jmenuje cesty stroje, který firmware přeložil; na Linuxu to fungovalo jen proto, že repozitář leží přesně tam. Aplikace teď má zdroje `firmware/*/` a `firmware/vendor/ch32fun` přibalené (`utility/bundledSources.ts`) a použije je, když soubor na disku není. Deska v galerii s další ukázkou ch32fun potřebuje její zdroj ve `vendor/ch32fun` (hlídá `bundled-sources.test.ts`). Jiné předpřeložené ukázky ch32fun otevřené přes **Open ELF…** zdroj mimo Linux nemají.

## Hardware je k dispozici (2026-12-12)

Zadavatel dostal **dvě vývojářské desky s CH32V003 a dva programátory**. Testy na skutečném čipu povede v **novém vláknu**. Kde začít:

- [CALIBRATION.md](CALIBRATION.md) (postup, `emu calibrate`), [QUESTIONS.md](QUESTIONS.md) položky „čeká na měření zadavatelem“ (hlavně Q-002, Q-008, Q-022), `faze/F7-kalibrace.md` (**M16**; po dodání protokolů se zařadí podle ZADANI.md §14, rozpracovaný milník se nejdřív dokončí). Čip CH32V00x zadavatel nemá, Q-020 dál čeká.
- Model ani dodávanou tabulku časování neměnit bez souhlasu zadavatele (§5.11.4).
- **Souběh:** obě vlákna sdílejí klon `~/ch32v003`; než v něm začnete měnit soubory, zkontrolujte `git status` a větev.

Větev `f10` lokálního klonu `~/ch32v003` (z `f9`/`m20`). F9 je od 2026-12-07 i na sdílení (větev `f9`, tagy `m19`, `m20`); F10 je od 2026-12-12 také na sdílení (větev `f10`, tagy `m21`–`m23`; na sdílení je rozevřená `f10`), pracuje se dál v lokálním klonu, další přenosy jen na pokyn.

## Co M21 přidal (kde to je)

- **Jádro V2C (Zmmul):** `cpu/ops.ts` (`MUL`…`MULHU`, `OP_EXTENSION`, třída `MUL`), `cpu/decode.ts` (přepínač `zmmul`), `cpu/mul.ts` (horní polovina po 16bitových částech), blok `//@isa-begin:zmmul` v šabloně, vygenerované `cpuDispatch*V2C.ts` (po změně šablony `node scripts/gen-dispatch.mjs`; V2A soubory se nezměnily). `Cpu.zmmul` z `core.extensions`; disassembler bere `zmmul`.
- **Tabulky časování podle jádra:** `header.core` (`V2A` výchozí, `V2C`), parametry s `core` v `timing/params.ts`, `paramsOfCore`; tabulka `ch32v00x.timing.json` (odhady, A-051).
- **Popis rodiny:** `chips/ch32v00x.chip.json` (jeden soubor, šest die přes `dies`, `splitDies` v `chips/chip.ts`, klíče pouzder `name@die,die`), vygenerovaný jednorázově ze skriptu z RM tabulek (skript v repu není, soubor se dál upravuje ručně). Periferie `supported: false` (USART2, TIM3, OPA) dostanou `Unsupported`. Varianta `v00x` je v RCC, FLASH, AFIO, ADC, PWR, EXTEN (a parametr `atrlr` časovače). GPIOB je plná instance od M21.
- **Firmware:** `firmware/build.sh x00x` (`x00x_<příklad>_<díl>.elf`), `calibration-v00x.elf` (případ `MUL.C32`, `LATENCY` 2, `target=CH32V00x` v hlavičce protokolu; importér podle toho vybírá tabulku).
- **Testy:** `zmmul`, `chips-v00x`, `v00x-examples` (`blink`, `adc_polled` na V002 a V006), `calibration-v00x` (předpověď `vectors/emulator-protocol-v00x.log`), `timing`, `ops-literals`.
- **Dokumenty:** [V00X.md](V00X.md), A-050…A-054, Q-020, EXAMPLES.md (oddíl `examples_x00x`), TIMING.md, CHIPS.md.

## Pasti M21

- Panely registrů pro AFIO, ADC, FLASH, PWR se u čipů `v00x` neukazují (mapy v `regmap.ts` mají `variant: 'v003'`): mapy V00x doplň v M22.
- Dispatch benchmark: V2A smyčka je bajt po bajtu stejná jako v M20.
- `ch32v00x.chip.json` už nemá generátor: změny dělej přímo v něm (a spusť `chips-v00x.test.ts`).
- `W-UNSUPPORTED` je varování po periferii (`warnAbout`), ne po instrukci.

## Co M22 přidal (kde to je)

- **USART2** = druhá instance `Usart` (`params.instance`, druhy událostí `USART2_*` 32–36, `KINDS` v `usart.ts`); `RESET_BY_RCC_ORDER` má teď i `usart` a `sltm` (reset z RCC platí i pro USART1 u V003).
- **TIM3** = `peripherals/sltm.ts` (typ `sltm`, model fází čítače a jedna událost `TIM3_RUN`), DMA žádosti kanálů 3 a 4, spouštění ADC (`AdcV00x.onTimerTrigger(2, …)`).
- **TKEY** v `AdcV00x` (dřív `Adc`; zápis na 0x3C a 0x4C), součástka `touch-pad` (`components/touchpad.ts`, `NetSet.touchTauCycles`, `Board.setTouch`, deník `touch`, příkaz `setTouch`, ovládání v `BoardView.vue`).
- **OPA a CMP** = `peripherals/opa.ts` (`Opa` pro V005–V007, `ExtenOpa` pro V003, rozhraní `OpaSource`); `Machine.runUntil` volá `opa.refresh`; ADC čte výstup OPA (pin výstupu, kanál 9).
- **regmap:** mapy V00x (AFIO, ADC, FLASH, PWR), TIM3, OPA; V003 mapy mají `variant: 'v003'`.
- Testy: `v00x-usart2`, `v00x-tim3`, `v00x-analog`, rozšířené `v00x-examples` (pvd, standby), `regmap`, `dma-adc-firmware` (OPA V003). Firmware: `x00x_standby_autowake_fast_*` (`build_variant_x00x`).
- A-055 až A-057.

## Pasti M22

- OPA a komparátory se vyhodnocují **při zápisu registrů a na začátku běhu čipu** (`Opa.refresh`): analogové vstupy se mění jen na hranicích dávek (§6.6).
- Výstup CMP1 jde na PC0 přes `setAfLevel`: pin musí být nastavený jako alternativní funkce.
- `Unsupported` (`supported: false`) zůstává jako mechanismus popisu, popis V00x ho už nepoužívá.
- `adc_dma_opamp` na V003 už nečte analogový zdroj na PD4, ale výstup OPA (sledovač: PD4 spojený s PA1).

---

# Předání práce (po F9: M19 a M20 hotové; další je F10 / M21)

Větev `f9` lokálního klonu `~/ch32v003` (z `f8`/`m18`). Tagy **`m19`** (kompaktní kontrolní body) a **`m20`** (popis čipu, pouzdra, ERC). Ani jeden milník nemá v zadání ruční ověření; UI M20 je ověřené v prohlížeči (`?mock&demo=j4m6`) a testem v Electronu pod `xvfb`. Na sdílení zatím není nic z F9 (přenos jen na pokyn). Následuje **F10** (`faze/F10-ch32v00x.md`, M21 jádro V2C), zahájit až na pokyn zadavatele.

## Co M23 přidal (kde to je)

- **ERC** `board/erc.ts`: `ERC-005` (přepětí, v přísném režimu zastaví budicí čip), `006` (open-drain bez pull-upu), `007` (EXTI / USART RX na plovoucí síti), `008` (síť mezi různými `vdd`). Háček `inputEnabled` (volá `usart.ts`), `"vdd"` součástky (`components/parts.ts`), `Board.setChipVdd` → `erc.vddChanged`.
- **Smíšená deska:** `docs/boards/mixed-ping*.json` + generátor s `--param part=…`; testy `mixed-board`, `erc-voltage`, `gdb-v2c`, `cli.test.ts`.
- **UI:** výběr dílu (`setPart`, `BoardHost.setPart` staví desku znovu z `BoardSpec`), **Save board…** (`saveBoard` → `boardFile`), lekce `06-mixed-board`, `Board.firmwareImage`.
- **Po ručním ověření M23 (Q-021, 2026-12-12):** varování o tom, co se nahrálo (`WarningLog.warnLoad`, `atLoad`), jsou vidět bez spuštění desky; **Open ELF…** je v liště čipu; **Save board…** jde přes dialog a `utility/saveBoard.ts` (cesty k firmwaru relativně k novému místu, obrazy bez souboru do `<jméno>.firmware/`; odkud firmware je, drží `BoardController`); deska s chybějícím souborem firmwaru se otevře bez něj. Past: nový příkaz, který nahrává firmware, musí předat i cestu, jinak se při uložení obraz zkopíruje.
- Ruční ověření zadavatelem **Q-021** potvrzené 2026-12-12, tag `m23` nastaven.

## Pasti M23

- `ERC-005` se volá při každé hraně výstupu: levné jen proto, že `ChipErc.hasReaders` si pro pin pamatuje, zda je na jeho síti jiný čip.
- `ERC-007` nevaruje u pinu, který sám budí (EXTI na vlastním výstupu, `vector_free_table_irq`). `examples_x00x/dual_usart` bez zapojených RX dává dvě `ERC-007` správně.


## Co M24 přidal (kde to je)

- **`emu calibrate`** `apps/cli/src/calibrate.ts` (obrazy podle jádra, `flashImage` z ELF, `captureLog`, `mergeLogs`, `buildTable` s validačním testem), náhradní `minichlink` `apps/cli/test/helpers/standinMinichlink.ts`, testy `calibrate.test.ts`.
- **Výběr tabulky:** `timing.table` v `board.json` (`boardConfig.ts`: `TimingSpec`, `resolveTimingTables`), `--timing-table` (`apps/cli/src/timingTables.ts`), `Machine.timingInfo`, `chipInfo.timing`, štítek `timing-table` v panelu čipu.
- **Hlavička tabulky:** `part`, `protocols`, `pieces`, `valid` (`timing/table.ts`); `W-TIMING`.
- Návod: `apps/docs/guides/calibration.md`, `docs/CALIBRATION.md`. Q-022 (měření na čipu) neblokuje, Q-023 (Windows) zodpovězená, tag `m24` nastaven. Po F10 zbývá M16 (čeká na hardware); před další prací předložit zadavateli návrh pořadí a rozsahu (ZADANI.md §1.1, §14).

## Pasti M24

- `minichlink` neumí ELF: vždy binární obraz.
- Etapy 1 až 3 končí různými řádky (`HWCHECK done`, `CAL done`, `CAL.END stage3`); etapa 1 píše `CAL done` ještě před resetem, proto se čeká na `HWCHECK done`.
- `apps/cli` importuje `scripts/lib/calibration.mjs` (JS bez typů); `bin/emu.mjs` proto hlídá i `scripts/lib`.

## Co F9 přidala (kde to je)

- **Stav s pevným rozložením** (`snapshot/state.ts`: `visitState`, `StateWriter`, `StateReader`, `describeState`), **stránky se sdílením** (`snapshot/pages.ts`), **seznam kontrolních bodů** s rozestupem podle stáří a rozpočtem (`board/reverse.ts`), pomocný bod pro kroky zpět (`Board.near`), historie s uloženou budoucností (`nets/history.ts`). Popis v [REVERSE.md](REVERSE.md), [SESSION.md](SESSION.md), měření v [BENCHMARKS.md](BENCHMARKS.md).
- **Popis čipu** (`chips/`), generátor `scripts/gen-chip.mjs`, horká smyčka podle jádra (`scripts/lib/dispatch.mjs`, `cpu/dispatch.ts`), díly a pouzdra, `board.json` 2, díl ve snímku a v relaci (formát 3). Popis a postup, jak přidat čip: [CHIPS.md](CHIPS.md).
- **ERC** (`board/erc.ts`): ERC-001 až ERC-004, varování podle pinu nebo sítě (`WarningLog.warnAbout`), `--expect noerc`.
- **UI**: díl a pouzdro v bloku čipu, čísla vývodů v Pins, adresy panelů z popisu (`lib/part.ts`, `registerMaps`). Desky `docs/boards/j4m6-*.json`, firmware `j4m6_pins`.
- **Opravené chyby z M15:** ztráta hran sítí po skoku zpět a vpřed; obnova časovače psala do historie pinů. **Z dřívějška:** jeden zápis, který mění dva piny na stejné síti, už nehlásí zkrat mezi nimi.

## Pasti F9

- **Stav se popisuje jen ve `visitState`**; načtení stavu nesmí nic budit ani psát do historií. Nový zápis do `ram8` / `flash8` musí zneplatnit cache instrukcí, resp. zavolat `markRange`.
- **Zkrácení historií nesmí změnit běh:** kdo čte historii i před řez, hlásí to v `historyNeeds` (`Machine`, USART, ADC); historie se zkracují podle nejstaršího bodu a jeho `needs` (oprava 2026-12-17, relace formát 15, `retention-forward.test.ts`).
- **Historie sítí si při návratu nechává zaznamenanou budoucnost** (`History.moveTo`); zahodí ji `forgetFuture` při vstupu v minulosti.
- **Pořadí seznamů v konstruktoru `Machine`** rozhoduje o pořadí událostí ve stejném taktu.
- **Cesta plánovače** (`progressNs`, `unscannedNs`, `sensitiveInputs`, `Exti.lineNet`) je horká: žádné mapy ani smyčky přes různé třídy (měření v BENCHMARKS.md, M20). Po změně pusť `bench:board causal`.
- Benchmarky se sestavují z pracovního stromu: při srovnání ho neměň a nepouštěj dvě měření najednou.

## Pro F10

- M21: `FAMILIES` v `scripts/lib/ch32fun.mjs`, popis V00x, instrukce `//@isa:zmmul` v šabloně, `decode()` zatím zná jen přepínač `xw` (rozšíření bere z `core.extensions`). Flash 62 K není mocnina dvou: smyčka i `flashOffset` s tím počítají.
- M22: `Machine` má pojmenovaná pole pro jednu instanci USART, I2C, SPI a dva časovače; další instance potřebuje vlastní druhy událostí (`EventKind`), na DMA, hodiny a reset se zapojí z popisu sama.
- M23: limity napětí a 5V tolerantní piny už v popisu jsou (`electrical`), ERC má přístup k sítím, popisu a konfiguraci pinů; `vdd` čipu je v `ChipContext`.

---

# Předání práce (po F8: M17 a M18 potvrzené a otagované; další je F9 / M19)

Větev `f8` lokálního klonu `~/ch32v003`. **Tag `m17` je nastavený** (Q-018 potvrzená 2026-12-06). **Tag `m18` je nastavený** (Q-019 potvrzená 2026-12-06 po dvou kolech; první vedlo k přestavbě webu na celé okno aplikace, druhé přidalo `?` v horní liště, přepínač tématu v aplikaci a rámeček „Show me“ pod navigací webu). **F8 je hotová.** Následuje **F9** (`faze/F9-casova-osa-cipy.md`, M19 kompaktní kontrolní body); zahájit až na pokyn zadavatele.

## Co F8 přidala (kde to je)

- **`openBoard`** (`packages/core/src/protocol`): deska jako data (text `board.json`, firmware podle id čipu, zdrojové soubory). **`BoardHost`** (`apps/desktop/src/utility/boardHost.ts`) drží kontrolér desky a vyřizuje příkazy, které desku **nahrazují** (`loadBoard`, `openBoard`, `importSession`); posílá událost **`boardReplaced`** a hned celý stav nové desky. Totéž používá proces utility (`index.ts`, doplňuje GDB servery přes `onInstall`), mock v prohlížeči (`mockHost.ts`), Worker webu a testy. `LayeredSources` (zdroje lekce se hledají podle **konce cesty**), `boardData.ts` (`loadBoardData`, `LoadedBoard`).
- **Lekce** (`docs/LESSONS.md`): formát `apps/desktop/src/lessons/format.ts`, vyhodnocení `conditions.ts` (čistá funkce nad `LessonState`), `markdown.ts`, `registry.ts` (Vite `import.meta.glob` lekcí a `docs/boards/*.json`). Data v `apps/desktop/lessons/<id>/lesson.json`. **`stores/guide.ts`** (průvodce, podmínky ve storu), `GuidePanel.vue`, `TourOverlay.vue`, kotvy `data-tour` (seznam v LESSONS.md), `lib/anchors.ts`, `lib/strings.ts`, `lib/lessonAssets.ts`, průběh v `settings.ts` (`lessonProgress`). Firmware `lesson_blink`, `lesson_button`.
- **Web** (`docs/DOCS-SITE.md`): `apps/docs` (VitePress 1.6.4), živý emulátor ve Workeru (`emulator.worker.ts` = `BoardHost`), widget `LiveEmulator.vue` = celé okno aplikace (`EmulatorView.vue`, `GuidePanel.vue`, `TourOverlay.vue`) nad stores aplikace (alias `@desktop`), zdroje ch32fun v `firmware/vendor/ch32fun` (`LessonAssets.library`), `lib/host.ts` (co v prohlížeči skrýt), dynamická trasa `lessons/[id]`, generované výstupy (`scripts/outputs.ts`), `?` u panelů (`lib/help.ts`, `reference/panels.md`), Help → Documentation / Lessons, schéma `ch32docs://` (`main/docs.ts`, `docsPath.ts`), `scripts/copy-docs.mjs`, druhá fáze smoke testu.

## Pasti F8

- **Lekce neříkají čísla, která se změní.** M19 změní kontrolní body (počet, rozestup): lekce 5 testuje jen stav po kroku. Číslo kontrolních bodů v textu webu je generované (`recordingCheckpoints`), samo se změní.
- **Podmínka kroku nesmí platit před krokem** (test „not done before it“). Pozor na `timeline.inPast`: **po posuvníku úplně doprava zůstává `true`** (čekají vstupy deníku), proto lekce 5 používá `atEnd`. Lekce 3: tlačítko stisknuté hned po Run chybí hranu (firmware ještě nenastavil EXTI), proto je krok 1 hotový až výpisem „Press the button“.
- **Hlídač kroku je hranový**: průvodce jde dál, když podmínka *začne* platit nebo když krok *začne* s platnou podmínkou; po „Back“ se průvodce sám nepohne (`holdIndex`). `autoAdvanceMs` je 0 jen v testech.
- **`lesson_blink` čeká 100 ms** (ne 250): test projde lekci při emulaci ≈ 5× pomalejší než v samostatném Node; delší prodlevy by prodloužily CI.
- Testovací hodiny (`test/lessonHarness.ts`): dávka stojí 5 ms falešného času; čekač se zastaví po 20 s falešného času.
- **Server `vitepress preview` si seznam souborů načte při startu**: po novém `build` ho restartuj, jinak nové soubory hlásí 404 a prohlížeč dostane staré (při ověřování to vypadalo jako stará data lekcí).
- **Rychlost emulace se posuzuje na `build` + `preview`**, ne na `pnpm dev` (Vue ve vývojovém režimu vytíží hlavní vlákno při běhu desky).
- **Jeden emulátor na stránku webu** (stores drží jednu desku; `onMounted` připojí Worker, `ClientOnly`). `?worker` se importuje dynamicky, jinak by ho sestavení stránek vyhodnotilo na serveru.
- **Schéma `ch32docs` se musí zaregistrovat před `app.ready`** (`registerDocsScheme()` v `main/index.ts`), jinak Worker a `fetch` v něm nepoběží.
- **Téma aplikace** jde přes `nativeTheme.themeSource` (hlavní proces), ne přes CSS třídu: renderer zůstává u `prefers-color-scheme`. Okno dokumentace má navíc přepínač VitePress, jehož ruční volba (localStorage okna) má přednost.
- `pkill -f` se vzorkem z vlastního příkazu zabije vlastní shell: servery zastavuj `kill $(lsof -ti:4173)`.
- Smoke test v Electronu (`pnpm --filter @ch32v003/desktop smoke`) vyžaduje **sestavený web** (`pnpm --filter @ch32v003/docs build`); CI ho staví před ním.

## Co zbývá

- Návrh sdíleného balíčku pro komponenty a stores (jen když ho zadavatel bude chtít, `docs/DOCS-SITE.md`); kalibrace uživateli se na web doplní v M24, lekce se smíšenou deskou v M23.
- Hosting webu (`DOCS_BASE` je připravené) určí zadavatel.

---

# Předání práce (zadání verze 3.0: stav před F8)

Větev `f8` lokálního klonu `~/ch32v003` (z `f6`/`m15`). Zadavatel 2026-12-06 rozhodl: **F7 (M16) čeká na hardware** (CH32V003 je na cestě), mezitím se dělají **F8 → F9 → F10** (M17–M24). Zadání je ve verzi 3.0 (`ZMENY.md`), podklad a zdůvodnění v `docs/NAVRH-M17.md`. Aktuální milník se určuje podle ZADANI.md §14 (první milník bez tagu v pořadí M0 … M15, M17 … M24), ne „poslední tag + 1“.

- Kód se od `m15` nezměnil; větev `f8` zatím obsahuje jen zadání a návrh.
- Naměřené složení kontrolního bodu (podklad pro M19): periferie ≈ 20,4 KiB (objekty s čísly), RAM 2 KiB, CPU 1,2 KiB, plánovač a čas ≈ 1,2 KiB (`Machine.saveState` po 20 ms `blink`, `estimateBytes`; `docs/NAVRH-M17.md` 3.2).
- Konstanty CH32V003 v `core` jsou v `bus/memmap.ts` a v dalších 11 souborech (`grep FLASH_SIZE\|RAM_SIZE\|RAM_BASE\|FLASH_BASE`), podklad pro M20.
- Pouzdra CH32V003 ověřená v datasheetu V1.1 tab. 2-1 (`~/refs/ds.txt`): ZADANI.md §5.13.3.
- RM CH32V00x (V1.6) je v `~/refs/ch32v00x-rm.pdf` a jako text `~/refs/ch32v00x-rm.txt` (pdftotext -layout); zdroj URL v ZADANI.md §8.8.

---

# Předání práce (stav po F6: tag `m15`, F6 uzavřena, další je F7)

Větev `f6` lokálního klonu `~/ch32v003` (z `f5`/`m14`), nic není na sdílení ani zveřejněno. **Tag `m15`** je nastaven po ručním ověření Q-017 (2026-12-06). Po ověření přibylo: konzole podle času (`chips.ts` `setBoardView`, události `console` nesou `parts`), klávesy VS Code a Step over / Step out (`controller.ts`, `App.vue`), pevná tlačítka, sbalitelné panely (`PanelToggle.vue`, `settings.ts`, `emulator-settings.json` spravuje main process), událost desky `jumped` (skok z relace GDB obnoví okno), Continue back bez breakpointů hned. Řádkový Step Back přes dlouhou smyčku je zdokumentované omezení (`docs/REVERSE.md`).

## Co F6 přidala (kde to je)

- **Kontrolní body, deník s řezy, přehrání** (`board/board.ts`, sekce „reverse debugging and the session“; typy v `board/reverse.ts`; návrh a pravidla v `docs/REVERSE.md`): `BoardConfig.reverse`, `Board.reverseStep/reverseContinue/seek/timeline/inPast`, vstupy deníku mají řez (`cutIndex`), `applyEntry` (jedna implementace pro živé vstupy i přehrání), `replayTo` (tiché přehrání po dávkách), vpřed v minulosti (`runBatchReplaying`, `runWithJournal`, `runStepPhase1`).
- **Soubor relace** (`snapshot/session.ts`, `snapshot/codec.ts`, `util/sha256.ts`; formát `docs/SESSION.md`): `Board.exportSession`, `Board.fromSession`. `board.json` `reverse`.
- **GDB**: `bs`/`bc`, `ReverseStep+;ReverseContinue+`, `replaylog:begin`, `monitor recording` (`packages/gdb`).
- **UI**: protokol `stepBack`, `reverseContinue`, `seek`, `exportSession`/`sessionFile`, `importSession`, `BoardStateEvent.timeline`; `BoardBar.vue` (řádek záznamu), `ChipPanel.vue` (Step back), `lib/download.ts`.
- **CPU**: `Cpu.bpSuppress` (potlačení breakpointů při tichém přehrávání, `dispatch.template.txt` a vygenerované soubory), `Cpu.sleepSince` (kdy čip naposled usnul).
- Testy: `packages/core/test/reverse.test.ts`, `session.test.ts`, `packages/gdb/test/gdb-reverse.test.ts` (skutečný `gdb-multiarch`), `apps/desktop/test/reverse.test.ts`; benchmark `packages/core/bench/reverse.bench.ts` (`node scripts/run-bench.mjs packages/core/bench/reverse.bench.ts`, výsledky v `BENCHMARKS.md`).

## Pasti F6

- **Přehrání jde po dávkách** (`Board.runSilentTo`): zavedeno kvůli chybě plánovače **Q-016** (dlouhé volání dávalo jiný výsledek než lockstep), která je od 2026-12-17 opravená; přehrání zůstalo, jak bylo.
- **První kontrolní bod vzniká při prvním `runBatch`/`step`**, ne v konstruktoru: testy načítají ELF přímo do čipu po vytvoření desky.
- **Vstupy musí jít přes `record()` a `applyEntry()`**; nový druh vstupu = nový `kind` v `JournalEntry`, větev v `applyEntry` a zápis v `exportSession`/`session.test.ts`. Zápisy debuggeru jdou přes `ChipDebug.applyJournal`.
- Čip držený z dřívějšího zastavení zůstane po návratu zastavený (test `noState` v `reverse.test.ts`); porovnávej popisy desky bez `state` CPU.
- Krok spícího čipu vpřed končí na hranici dávky (`W-STEP-SLEEP`), `reverseStep` ho nevrací: A-048.
- Kontrolní bod má asi 21 KiB na čip; `restoreCheckpoint` nezapisuje flash, když se nezměnila.

## Co zbývá

- F7 (`faze/F7-kalibrace.md`).
- Neudělané: export relace z `apps/cli` (`emu run --session`), hlášení návratu ostatním relacím GDB, ořezávání deníku.

---

# Předání práce (stav po F5: tagy `m11`–`m14`, F5 uzavřena, další je F6)

**Tagy `m11` (4abad59) a `m12` (8a87380) jsou nastavené** po ručním ověření zadavatelem v Electronu (Q-011, 2026-11-30: A i B prošly celé). **`m13` (2ae8a9a)** po ručním ověření Q-014 (2026-12-03). **M14 je hotový a uzavřený tagem `m14`** (všechna automatická kritéria; M14 nemá v zadání ruční kontrolní seznam UI, Q-015 je měření a milník neblokuje). Větev `f5` lokálního klonu `~/ch32v003` (z `f4`/`m10`), nic není na sdílení ani zveřejněno.

## Co F5 přidala (kde to je)

- **TIM1, TIM2** (`peripherals/tim.ts`, `docs/TIM.md`): čítač odvozený z taktů, jedna událost plánovače na další „zajímavý tik“ (`TIM1_RUN`/`TIM2_RUN`, **každý časovač má vlastní druh událostí, handler je jen jeden na druh**), vstupy jako citlivé vstupy (`TIM*_PLAN`, `Tim.advanceInputs` podle `Exti`), fronta hran `edges` ve stavu časovače (seřazená (takt, vstup)), mrtvá doba přes `dtAt`/`dtLv`. `Gpio.setAfIdle` = slabá klidová úroveň 0 pinů kanálů (ustoupí `setAfLevel`, např. USART TX). `ChipContext.busTimeNs` = čas přenosu pro zápisy DMA.
- **DMA1** (`peripherals/dma.ts`): jeden přenos jednotky za `dma.transfer` taktů (parametry `dma.transfer`, `dma.cpu.stall` v tabulce časování 0.3.0), požadavky: pulzem (`request`: časovače, ADC) nebo úrovní (`levels`: USART). `CNTR` jde psát při `EN` = 1, když není co přenášet (A-026, `tim1_capture_dma` to potřebuje).
- **ADC1** (`peripherals/adc.ts`, `docs/ADC.md`) a součástka **`analog`** (`components/analog.ts`, `Board.setAnalog`, zpráva `setAnalog`, posuvník v `BoardView.vue`, `vdd` čipu). Hodnota sítě pro ADC: `NetSet.analogVolts`.
- **IWDG, WWDG** (`peripherals/watchdog.ts`), **FLASH programování a mazání** (`flashreg.ts`, `Bus.flashWrite`), **Intel HEX a BIN** (`loader/image.ts`, `Machine.loadFirmware` podle přípony; `apps/cli` a desktop ho používají).
- **UI:** `PeripheralPanel.vue` + `peripherals/regmap.ts` (data: pole registrů TIM1, TIM2, DMA1, ADC1, IWDG, WWDG, FLASH, EXTI, AFIO; doplňuj s dalšími periferiemi; `regmap.test.ts` hlídá, že jdou `peekem` přečíst).
- **Firmware:** `firmware/build.sh` staví příklady F5 (`tim*`, `input_capture`, `adc_*`, `dma_*`, `uart_tx_dma`, `usart_dma_rx_circular`, `iwdg`, `iwdg_fast`, `flashtest`), `multi/uart_ping` s `-DUSE_DMA=1`, `calibration3`.

## M13: součástky s chováním, I2C1, SPI1 (kde to je)

- **Shluky součástek** (`components/cluster.ts`, Q-013, `docs/CAUSAL.md`): součástky s chováním (`Behaviour`: `watched`, `start`, `onNetChange`, `onEvent`, `reactionNs`, `saveBehaviour`) spojené sítěmi tvoří shluk, který se dopočítává na požádání (`ClusterDriver.stateAt/validAt/coveredUntilNs/nextChangeAtOrAfter` → `Cluster.advanceTo`), nikdy dál, než jsou hotové historie jeho vstupů (`Board.inputCoveredNs`: běžící čip = jeho postup, spící čip nejvýš dolní mez času desky + 1). Horizonty: `Cluster.earliestNs` (další událost nebo reakce na nejdřívější změnu vstupu); lockstep: `clusterLimitNs`, `hasWatcher` přes shluk. Rollback: snímek shluku na začátku fáze (`Board.snapshotPhase/restoreChip`), řez a konec dávky shluk posunou (`normalizeAtCut`, `finishBatch`). `Board.loadState` (nové) obnoví celou desku.
- **Události periferií mohou čekat** na zaostávající budič (`Scheduler.setSyncCheck`, CPU vrátí `NEED_SYNC`; pravidlo 1 pro „zpracování události periferie se odloží“). **`ChipContext.endSlice`**: periferie, která začne hlídat síť uprostřed úseku, úsek ukončí (horizonty se spočítají znovu). Čekají i **zápisy** registrů, které závisí na vstupech (`Peripheral.touchesInputs`, [CAUSAL.md](CAUSAL.md) pravidlo 5); nová periferie se vstupem ho musí mít. `NetSet.firstInvalid` přeskakuje vlastní budiče čtenáře. Čip, kterému po `needSync` klesl klíč na dluh u hrany ze shluku, není blokovaný (causal, lockstep).
- **I2C1** (`peripherals/i2c.ts`, `docs/I2C.md`, A-042), **SPI1** (`peripherals/spi.ts`, `docs/SPI.md`, A-044), zařízení (`components/i2cdev.ts`, `spidev.ts`, `ssd1306.ts`, A-043), `Board.setDeviceValue` (deník `deviceValue`), UI: `OledDisplay.vue`, hodnoty zařízení v `BoardView.vue`, mapy registrů I2C1 / SPI1.
- Firmwary: `i2c_sensor_read`, `i2c_eeprom`, `multi/i2c_master_slave` (+ `i2c_master.h`), `multi/spi_master_slave`; ch32fun `i2c_oled`, `i2c_slave`, `spi_oled`, `spi_slave`, `dma_spi` předpřeložené. Generátor `docs/boards/i2c-bus.gen.mjs` (1 master + n slave, test v `apps/cli`).
- **Opraveno cestou:** snímek CPU nově ukládá `stallStart` (obnovený čip hlásil postup pozdějšího běhu); `Cpu.service` čte `runLimit` při každém průchodu.

## M14: PWR, option bytes, úplné RCC (kde to je)

- **PWR** (stav do 2026-12-17, dnes jen CH32V00x v `pwr-v00x.ts`; `peripherals/pwr.ts`, A-046): standby = `SLEEPDEEP` + `PDDS` při `WFI`/`WFE` (`Cpu.sleepHook` → `Pwr.onSleep`, `Cpu.standby`/`standbyWake`: probudí jen EXTI a AWU), `Rcc.enterStandby` (HSE, PLL pryč, HSI), AWU (událost `AWU_EVENT`, čas v ns desky), PVD (`Board.setChipVdd`, `ChipContext.vdd` je teď měnitelné). `Exti.internalEdge/internalPulse` pro čáry 8 a 9. Ostatní periferie se ve standby **nezastavují** (varování `W-PWR-STANDBY`).
- **Option bytes a FLASH** (`peripherals/optionbytes.ts`, `flashreg.ts`, A-045): blok na 0x1FFFF800 s inverzními kódy (energeticky nezávislý, ve snímku), načtení do `OBR`/`WPR` při každém resetu, programování `OBPG`/`OBER`, ochrana proti zápisu po sektorech 1 KB, ochrana proti čtení jen jako stav a pravidlo 0xA5, `IWDG_SW`, `STANDBY_RST`, boot režim (čip čeká, `W-BOOT`), systémová flash (0xFF). `board.json` `optionBytes`.
- **RCC** (A-047): MCO (`peripherals/mco.ts`: `ClockDriver` je funkce času, ne události), CSS + NMI (`Rcc.failHse`, `Board.failHse`), HSE bypass, LSI vynucené IWDG, `LPWRRSTF`, `RCC.mcoListeners`, variace HSE (`hse`, `hseStartup`, `clock.hseTolerancePpm`).
- **CLI**: pravidlo `nowatchdogreset` (`Machine.resetCounts`), `docs/boards/wdg-margin.json` + `firmware/wdg_margin`.
- **Firmware**: příklady `standby_*` (+ `_fast`), `optionbytes`, `optiondata`, `external_crystal`, `mco_clock_output` (+ `_fast`), `hsitrim`, `sysclk_config`, `multi/pin_pulser`, `wdg_margin`; **28 ostatních příkladů** je v `firmware/build.sh smoke` a v `examples-smoke.test.ts`; `docs/EXAMPLES.md` má všech 68 příkladů ch32fun.

## Pasti F5

- **Chip s `FUNCONF_USE_HSE`** (`adc_fixed_fs`) potřebuje v testu `clock: { hseAvailable: true }`, jinak čeká na `HSERDY` věčně.
- **Testovací periferie** `TestPeripheral` má od M11 základ `0x4000_9000` (0x4000_0000 je TIM2).
- Pořadí v témže taktu časovače: aktualizace → porovnání → mrtvá doba → hrany vstupů; čtení registru nejdřív dožene časovou osu (`process`), proto jsou výsledky nezávislé na plánovači. `Tim.cntAt` (peek) sleduje i nezpracované aktualizace.
- Vypnutý kanál TIM1 v režimu PWM s `MOE` = 0 drží výstup na 0, ale `pinLevel` volá `OISx` jen s `OSSI`.
- **ADC čtoucí digitální úroveň sítě buzené jiným čipem** není nezávislé na plánovači (A-026, `docs/ADC.md`): pro testy kauzální = lockstep použij analogový zdroj.
- **Standby a příklady:** program po probuzení znovu zavolá `WFI` s nastaveným `SLEEPDEEP` + `PDDS`, takže čip je vzápětí zase ve standby: v testech sleduj čítač probuzení (registr / výpis), ne `cpu.standby`. Smyčka `Delay_Ms(5000)` originálů stojí minuty testu (≈ 0,06× reálného času), proto varianty `_fast` (`EMU_SLOW=1` pro originál).
- **Varování se z `Board.warnings()` uvolňují až po potvrzeném čase:** v testu nejdřív `run` kousek dopředu.
- **`ChipContext.vdd` je měnitelné** (`Machine.setVdd`); ADC čte hodnotu při převodu: měň ji jen na hranici dávky (`Board.setChipVdd`).
- `iwdg` (originál) trvá 130 s testu (`EMU_SLOW=1`), výchozí test běží nad `iwdg_fast.elf`.
- `RSTSCKR` při resetu watchdogem: `IWDGRSTF` (bit 29), `WWDGRSTF` (bit 30); SRAM přežije (A-027).
- **Shluky a spící čipy:** spící čip hlásí pokrytí do své další události; vstupy shluku ho omezují dolní mezí času desky (`Board.inputCoveredNs`), jinak by shluk předběhl probuzení čipu jiným čipem. Nepoužívej `outputsFinalNs`-like zkratky (vyzkoušeno: dává špatné výsledky).
- **Reakce slave periferií** (I2C, SPI) se plánují do pevného taktu hrana + synchronizace i tehdy, když je čip už za ním (vícetaktová instrukce): běží hned po ní se svým taktem, stejně jako každá událost uvnitř instrukce. Nepřesouvej je na aktuální takt (závislost na plánovači).
- **Úrovně linek** při zapnutí slave / monitoru sběrnice se berou až při prvním pohledu do historie (`dFresh`): čtení v okamžiku zápisu CPU by viselo na zaostávajícím budiči.
- Testy s ch32fun `spi_slave` potřebují profil `dev` (příklad tiskne `printf` bez `say`).

## Co zbývá z F5

- **M13:** hotovo (tag `m13`). Volitelné dekodéry I2C / SPI v logickém analyzátoru nejsou udělané. DMA `LAST` (NACK posledního bajtu I2C), SMBus, PEC a jednovodičový příjem SPI jsou nepodporované s varováním (A-042, A-044).
- **M14:** hotovo (tag `m14`). Nepodporováno s varováním nebo dokumentováno: ochrana proti čtení (debugger čte dál), `RST_MODE` (PD7 jako NRST), boot loader (A-045), zastavení hodin periferií ve standby, událost CSS do brzdového vstupu TIM1 (A-046, A-047). UI k M14: jen mapy registrů PWR, FLASH (OBR, WPR) v panelu Peripherals; `setChipVdd` a `failHse` nemají tlačítko (API desky, deník vstupů).
- **Q-015** (polarita `STANDBY_RST`, tovární option bytes) čeká na měření zadavatelem.
- Kalibrace etapa 3: `calibration3` v emulátoru hotová, import (`scripts/calibration-import.mjs`) ji zatím neodvozuje, měření čeká (Q-012).
- Měření fáze PC6 u `tim1_phase_shifted_pwm` (DMA je funkční, test chybí).

---

# Předání práce (stav po F4: tagy `m8`, `m9`, `m10`; F4 uzavřena, další je F5)

Poznámky pro agenta, který pokračuje (F5: periferie TIM, DMA + ADC, I2C + SPI, IWDG/WWDG/PWR/FLASH/RCC; každá s lookaheadem a testem kauzální = lockstep). Zadání (`ZADANI.md`) zůstává jediným zdrojem pravdy; tohle je jen to, co se z něj nedá vyčíst.

## Kde se pracuje

- **F4 je ve větvi `f4` lokálního klonu** (tagy `m8`, `m9`, `m10`); **od 2026-11-29 je i na sdílení** (větev `f4`, tagy `m8`–`m10`, na sdílení je rozevřená větev `f4`; `f1`–`f3` zůstávají; `master` se nemění). **Pracovní kopie je lokální klon `~/ch32v003`, ne repozitář na SMB sdílení** (gvfs-fuse nemá symlinky, `pnpm install` tam nejde). Kód F1 je na sdílení ve větvi `f1`, F2 ve větvi `f2` (tagy `m3`, `m4`, `m5`). **F3 (větev `f3`, tagy `m6`, `m7`) je od 2026-11-28 i na sdílení** (`f2` tam ukazuje na stejný commit); další přenosy jen na pokyn zadavatele. Sdílení je nebare repozitář s načtenou větví `f2`, takže `git push` tam odmítne; změny se přenášejí uvnitř něj: `git fetch ~/ch32v003 f3 refs/tags/m6:refs/tags/m6 refs/tags/m7:refs/tags/m7` a `git merge --ff-only FETCH_HEAD`.
- Prostředí: Node 22, pnpm 12, `gcc-riscv64-unknown-elf` (14.2), `gdb-multiarch` 17.1, `llvm` 21, `xvfb`. `firmware/.deps/ch32fun` je lokální klon `~/refs/ch32fun`; `firmware/build.sh [calibration|calibration2|printf_probe|button_input|debug_target|debug_target_dwarf4|hpe_test|exti_latency|vector_free_table_irq_vtf|pio_blink|blink|debugprintfdemo|self_modify_code|function_in_ram|systick_irq|exti_pin_change_isr|vector_free_table_irq|uartdemo]`.
- Pomůcky: `pnpm --filter @ch32v003/desktop mock` + `http://localhost:5173/?mock&demo=blink|button` nebo `?mock&elf=debug_target.elf` (deska ve stránce, zdroje se čtou přes `/@fs/…`; zdrojový panel se tak dá vidět v běžném prohlížeči). Pozor: `pkill -f` se vzorkem, který je v příkazu samém, zabije vlastní shell. `scripts/gen-dwarf-vectors.mjs` znovu vytvoří referenční hodnoty `packages/core/test/vectors/dwarf-*.json` (potřebuje `addr2line` a `objdump` pro RISC-V). `UPDATE_EMULATOR_PROTOCOL=1 pnpm --filter @ch32v003/core exec vitest run test/calibration2-emulator.test.ts` přepíše uloženou předpověď etapy 2 (obdobně u etapy 1).

## Architektura, která v F4 přibyla

- **Klíč, řez, lockstep** (`board/lockstep.ts`, `docs/LOCKSTEP.md`): `Machine.progressNs()` je „čas, před kterým je vše vykonáno“ (běžící čip: další instrukce, u zdržené instrukce `stallStart`; spící čip: nejbližší **vlastní** událost, bez událostí `EXTI_PLAN` / `USART_RX_PLAN`, které se jen dívají do historie; navíc `unscannedNs()` = zaznamenaná, ale nezpracovaná hrana na sledované síti, u USART i konec okna IDLE). Je to klíč čipu i postup budiče (`PinDriver.validAt`). `sliceLimitNs` (čip s nižším indexem smí i to, co začíná přesně v čase druhého), `Cut {timeNs, index}` + `cutLimitNs`. `Machine.runUntilNs(limit, { cutEvents: true })` + `Cpu.eventLimit`: události s klíčem za limitem se nevykonají (instrukce, která limit přesáhla, je „neodnese“). Lockstep omezuje čip na jednu instrukci, když ho jiný čip sleduje (`hasWatcher`).
- **Kauzální plánovač** (`board/causal.ts`, `docs/CAUSAL.md`): horizonty LBTS (`computeHorizons`, Bellman–Ford), čip s nejmenším `min(klíč, E)` jde první, minimum = aspoň jedna instrukce, úsek se zkrátí na „dlužený“ pohled na zaznamenanou hranu. `needSync` blokuje čip, dokud se jiný nehne. Výchozí plánovač desky (`BoardConfig.scheduler`, `board.json` `scheduler`, `--scheduler`).
- **Snapshoty a zarovnání** (`Board.snapshotPhase/beforeRun/align`): snapshot čipu se ukládá při jeho prvním běhu v dávce (spící čip, který jen přeskakuje čas, jen čítač taktů), bez historií pinů (vrácený čip je ořízne, `NetSet.truncateSource`) a bez flash. `align`: čipy pozadu doběhnou, čipy napřed se obnoví a přehrají, vyhrává nejdřívější zastavení, pak `normalizeAtCut` + `Machine.settle` (kanonický stav v řezu: spící čipy idlují do řezu, přijímače dostanou `scanNs` = řez a zahodí plánované pohledy). **Krok** (`Board.step`): fáze 1 (než krokovaný čip přijde na řadu) vždy v lockstepu (přesné pořadí klíčů), po kroku kauzální zarovnání na řez další instrukce krokovaného čipu (vyňatého z návratu).
- **Variace a profily** (`board/variations.ts`, A-028): HSI při zapnutí, doba PLL, latence přerušení a synchronizace (tolerance z tabulky), zpoždění debug hostitele, vzor RAM; `Board.drawn` / `drawnLines()` (log), `ChipVariations` jsou čisté funkce klíče jevu.
- **`apps/cli`** (`docs/CLI.md`): `emu run|sweep`, generátory `gen.mjs`, pravidla `--expect` / metriky `--measure`, paralelní série ve `worker_threads` (výsledek nezávisí na `--jobs`), `repeat.md` a `board.json` u každého selhání, `--scheduler`, `--stop-when-met`; `scripts/ci-series.mjs` (CI). Balíček se překládá esbuildem (`bin/emu.mjs` ho obnoví, když je starší než zdroje). `pnpm-workspace.yaml`: `esbuild: false` v `allowBuilds` (jinak `pnpm install` končí na `ERR_PNPM_IGNORED_BUILDS`).
- **GDB více čipů** (`packages/gdb`): `GdbTarget.step()` smí vrátit `null` (krok čeká na desku, stop reply přijde přes `onStop`); `BoardTarget`: režim „Zastavit všechny relace“ (`Board.stopAllSessions`, signál SIGINT, A-014), Pause relace za zastavení desky zastaví jen její čip.
- **UI**: `LogicAnalyzer.vue` + `stores/analyzer.ts` + `lib/uart.ts`; protokol `boardNets`, `readWaveforms`/`waveforms`, `setStopAll`, `setScheduler`, `BoardStateEvent.scheduler/stopAll/drawn`; odtržené panely (`main/index.ts`: okno na čip s `--emu-panel=<id>`, každé okno vlastní MessagePort; `DETACH_CHIP_CHANNEL`/`DETACHED_CHANNEL`); filtr varování podle čipu; mřížka čipů a dráty mezi čipy v `BoardView.vue`. `?mock&demo=ping|ring` a `&chip=<id>` (panel jednoho čipu) v mock hostu.

## Pasti F4

- **Co ukázalo ruční ověření (Q-010):** (1) připojení GDB resetuje čip (`monitor reset halt`, `load`): druhý čip běží dál, takže po pozdním připojení A a B nemají stejnou fázi a protokol `uart_ping` se nemusí zopakovat (A po pěti kolech spí navždy). (2) VS Code posílá breakpoint na soubor do všech relací `compounds`; `uart_ping.c:27` je v obsluze přerušení, kterou běží oba čipy. (3) Spící čip má `pc` za instrukcí `wfi` (`multi.h:40`); se zapnutým „Zastavit všechny relace“ ukazují ostatní čipy právě toto místo nebo knihovní kód. (4) Panel Variables ve VS Code ukazuje jen lokální proměnné: globální `volatile` patří do Watch; `#define` není v DWARF bez `-g3`. (5) Vlastní nástroje UI nesmí volat `scrollIntoView` na stránce (posouvá celé okno): posun jen uvnitř boxu kódu.
- **PlatformIO se dvěma čipy:** `firmware/pio_ping` (`[platformio] src_dir = ../multi`, `-I../multi` v `build_flags`, jinak framework nenajde `funconfig.h`); `src_dir` v `[env]` se tiše ignoruje.
- **Časování nesmí záviset na tom, které události jsou ve frontě.** Fetch cíle skoku začíná v taktu konce skoku (`Cpu.stallPc/stallBase`); dřív ho posunula každá událost, která zdržené instrukci „skočila do cesty“, a plánovače se pak lišily (rozptyl latence EXTI vzrostl na ~2 takty, střední hodnoty publikovaných latencí v toleranci, `docs/TIMING.md`). Po `NEED_SYNC` se musí fetch stav instrukce tvářit jako její pokračování (`fs[SEQ_OFF] = ci << 1` v šabloně `dispatch.template.txt`; po změně šablony `node scripts/gen-dispatch.mjs`).
- **Klíče čipů se mění i bez běhu čipu** (hrana zapsaná jiným čipem): `keys[]` se v obou plánovačích obnovují v každé iteraci.
- **Stav po zastavení / na konci dávky musí být kanonický**: `settle()` a `normalizeAtCut()`; porovnávací helper `test/helpers/compare.ts` (`diffBoards`) srovnává pořadí událostí plánovače, ne jejich interní čítače vložení.
- **`gdb-multiarch` ukončí-li skript, relace se odpojí a uvolní držení**: testy s dvěma gdb drží relaci A příkazem `shell sleep`.
- Snapshot fáze **nekopíruje flash**: programování flash z firmwaru (M14) bude potřebovat kopii při prvním zápisu.
- Test výkonu (`causal-align.test.ts`, práh 5×) měří reálný čas; na přetíženém stroji může kolísat, naměřeno desítky ×.

## Architektura, která v F3 přibyla

- **PFIC** (`peripherals/pfic.ts`): priority (`IPRIOR[7:6]`), práh, **vnořování** (INESTEN, bit 7 = preempce, 2 úrovně, výjimky se počítají jako úrovně), NMI/EXC pevně nad vším, VTF (2 kanály, nezávislé na `mtvec`), IACTR/GISR/NESTSTA, SCTLR (SLEEPONEXIT, WFITOWFE, SEVONPEND, SETEVENT, SLEEPDEEP = sleep + varování). CPU testuje jen `irqPending`/`irqNumber`/`wakePending`; vše ostatní je v `recompute()`. A-034, A-035, A-037.
- **CPU** (`cpu/cpu.ts`): `trapStack` (vnořené kontexty: číslo přerušení, −1 = výjimka), `trap()` s MIE podle úrovně, **HPE** (`hpePush`/`hpePop`: x1, x5–x7, x10–x15 na N−4…N−40, `mepc` předchozího kontextu na N−44, SP −48; bez HPE hardware `mepc` při vnoření nechrání), vstup přes tabulku adres / tabulku instrukcí / přímý `mtvec` / VTF, `mret` (obnova, konec úrovně, SLEEPONEXIT), `wfi()` s událostním registrem (`eventLatch`, `sleepWfe`). Krok (`Machine.step`) počítá vstup do přerušení a první instrukci obsluhy jako jeden krok (`irqEntries`, `irqEntryPc`).
- **Časování přerušení** (A-038, `docs/TIMING.md`): parametry `irq.entry.base` 7, `.vector.abs` 2, `.flash` 5, `.vtf` 0, `irq.hpe.push`/`.pop` 1, `irq.wake` 2, `sync.exti` 2 jsou **dofitované** na čtyři zveřejněné latence „naked“ obsluhy (chyba ≤ 1,6 taktu); řádky `interrupt` (překladač WCH) s GCC nejdou reprodukovat. `irq.entry.flash` je nový rozměr (obecné přesměrování fetch se nezměnilo).
- **EXTI + AFIO** (`peripherals/exti.ts`, `afio.ts`): citlivý vstup (ZADANI.md §6.4): hrany se **odvozují z historie sítě** (`NetSet.levelChanges`), ne voláním zapisovatele. Dvě události plánovače: `EXTI_PLAN` (podívat se do historie k další známé změně, nebo ke konci úseku, kde jsou historie ostatních budičů úplné, `NetSet.coveredUntil`) a `EXTI_FLAG` (příznak o `sync.exti` taktů po hraně). Vlastní změny pinů čipu hlásí `Gpio.onPinChange`; začátek běhu a změna HCLK plánují znovu. Rozhraní `nets/sensitive.ts` (`SensitiveInput { netId, source, lookaheadNs, notBeforeNs }`) je to, co použije plánovač M9: horizont položky = `max(notBeforeNs, E + lookaheadNs)`. `NetDriver` má nově `nextChangeAtOrAfter(t)` a `coveredUntilNs()`.
- **USART1** (`peripherals/usart.ts`, `docs/USART.md`): vysílač = události po bitech, doba bitu přesně BRR taktů; **přijímač dekóduje z historie sítě** ve vlastních taktech (3 vzorky 8/9/10 z 16 na bit, většina, NE), příznaky RXNE/ORE/FE/NE/PE/IDLE, úrovňové přerušení IRQ 32 (opakuje se po `mret`), `syncCheck` na čtení STATR/DATAR. **Lookahead je funkce stavu** (tabulka v `docs/USART.md`: vypnuto / žádný asynchronní odběratel = ∞ / čeká na start = (1 + slovo) bitů / uvnitř rámce `notBeforeNs` / IDLE okno). `Gpio.setAfLevel(pin, úroveň, čas)` pozná čas události (bity vysílače nejsou zdržené do hranice instrukce).
- **DWARF** (`loader/dwarf.ts`): `.debug_line` verze 2–5, `comp_dir` z `.debug_info` (verze ≤ 4), LTO jednotky (`<artificial>` není zdroj), sekvence bez rozsahu adres (zahozený `--gc-sections`) se zahazují. `LoadedElf.lines: LineTable | null` (`addrToLine`, `lineToAddrs`, `sourceFiles`, `toData`/`fromData`). Shoda s `addr2line` na každém půlslově kódu pěti ELF (GCC 14 `-flto`, `-Og`, DWARF 4, kompilátor WCH GCC 12.2, C + asm).
- **UI**: `SourcePanel.vue` (aktuální řádek, breakpoint na řádek = na všech adresách řádku, výběr souboru, mapování kořene zdrojů); protokol `readSource`/`source`, `setSourceRoot`/`sourceRoots`, `ChipInfoEvent.lines`. Zdroje čte utility proces přes `SourceProvider` (`FileSources`), controller zůstává bez Node.
- **Kalibrace etapa 2** je **samostatný obraz** `calibration2.elf` (etapa 1 zaplňuje flash, Q-009): případy `IRQ.SW.*`, `IRQ.RET.*`, `IRQ.PHASE.*`, `IRQ.TICK.*`, `SYNC.*`, `IRQ.EXTI.*` a `HWCHECK.HPE_FRAME/NEST/EXTI/EXTI_LEVEL/SWIE/WFE`; import odvozuje `irq.*` a (jen když je viditelný) `sync.*` (`scripts/lib/calibration.mjs`, vzorce v `docs/TIMING.md`).

## Pasti

- **Rychlost:** pod Vitestem je emulace ≈ 5× pomalejší než v samostatném Node (`scripts/run-bench.mjs`, kalibrovaný model 23–26 MIPS). Testy s `Delay_Ms(250)` trvají sekundy.
- **Instrukce, která zapisuje do sítě, a čas události:** GPIO zapisuje s klíčem instrukce (`ctx.keyTimeNs()`), USART s časem události (`timeOf(cyklus události)`); klíče v historii budiče se nesmí snižovat. Události se zpracují vždy před první instrukcí, která začíná po jejich taktu (`stopAt`), proto jsou časy monotónní.
- **Vnořování bez HPE:** bez HPE hardware `mepc` při vnoření nechrání (A-034): obsluha, která dovolí vnoření, si `mepc` musí uložit (testy `interrupts.test.ts` to dělají v registru `x8`).
- **`WaveformDriver.stateAt(t, index, seq)`** musí porovnávat celý klíč (opraveno v M6: čtení „těsně za hranou“ s `seq + 1` hranu vidí).
- **Falešné hodiny v testech desktopu** (`test/fakeEnv.ts`): `advance(untilMs)` bere absolutní čas, jedna dávka stojí 5 ms falešného času.
- **Breakpoint a zdržená instrukce:** přeskočení breakpointu (`bpSkipPc`) se musí vrátit, když se instrukce kvůli fetch nespustila. `runUntil(cycles + 1)` samo krok neudělá: používej `Machine.step()`.
- **Profil `dev`** má `ramInit = random` se semínkem 0 (A-027); testy, které to nechtějí, předávají `ramInit: { mode: 'zero' }`.
- **`debugprintfdemo` bez debuggeru visí** na `DebugPrintfBufferFree()` (Q-006); `firmware/printf_probe` testuje časový limit.
- ch32fun `funPinMode`: vstup je `GPIO_CNF_IN_FLOATING` bez rychlosti (rychlost + CNF 01 je open-drain výstup).
- `SetupUART` v ch32fun nastavuje `BRR = round(48 MHz / 115200)` = 417: `uartdemo` jede na 115 108 Bd, dekodér testu proto používá skutečnou dobu bitu.
- `riscv64-unknown-elf-objdump --dwarf=decodedline` u ELF s LTO hlásí „Corrupt file name list“ (vypíše řádky přesto); referenční hodnoty adres pocházejí z `addr2line`.

## Odchylky od zadání a otevřené otázky

- **Q-008** (měření etapy 2 na čipu) a **Q-002** (etapa 1) jsou „čeká na měření zadavatelem“, neblokují. **Q-009** (etapa 2 jako samostatný obraz, protože etapa 1 plní flash): zodpovězená, zadavatel schválil dva obrazy. Q-008 odloženo (zadavatel teď nemá hardware). Q-001, Q-003, Q-004, Q-005, Q-006 jsou neblokující, Q-007 zodpovězená.
- Navíc oproti zadání: `W-SLEEPDEEP`, `W-USART`, `A-034` … `A-039`, `SensitiveInput.notBeforeNs` (zadání má jen lookahead; efekt, který nemůže nastat před známým časem, se tak vyjádří přesně), `docs/boards/exti-generator.json`, `firmware/exti_latency` a `debug_target_dwarf4`.
- ZADANI.md §5.10 říká, že SEVONPEND probouzí i nepovolená přerušení; manuál to uvádí u WFE. Implementováno podle manuálu s událostním registrem (A-037); pro `wfi` bez WFITOWFE platí SEVONPEND jen pro **nový** pending signál.
- Rozdíl obsluhy ve flash a v SRAM (5 taktů, `irq.entry.flash`) naznačuje, že přesměrování fetch do flash stojí víc než model M2 (hypotéza; obecný model se nezměnil, §5.11.4). Měření `CAL.JAL.*` (etapa 1) a `CAL.IRQ.*` (etapa 2) to rozhodnou.
- Q-006 (`debugprintfdemo` v `standalone` visí na hostiteli) zůstává otevřená: série CI nad ním ověřuje jen „bez výjimky a bez zastavení“. Q-010 (ruční ověření M10) je zodpovězená, tag `m10` je nastaven.
- Navíc oproti zadání: `A-011`, `A-012`, `A-014`, `Board.scheduler/stopAllSessions/drawn`, `--scheduler`, `--stop-when-met`, `emu run` výstupy `repeat.md`, protokol `readWaveforms`.
