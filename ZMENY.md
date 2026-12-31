# Změny zadání

Informativní přehled pro zadavatele. Zdrojem pravdy zůstává `ZADANI.md`. Nejnovější verze je nahoře.

## Fáze F16: programy z Arduino IDE (2026-12-31, verze zadání zůstává 3.0)

Zadavatel vybral z návrhu práce po F10 programy z Arduino IDE. Zkouška ukázala, že většina skic běží, ale chybí sériový monitor, čekání na I2C je pomalé a chování I2C po neobsazené adrese není změřené. Přibyl návrh fáze F16 (`faze/F16-arduino.md`, §14) s milníky M41 až M44 a rozhodnutími R1 až R13. Podle dotazů zadavatele přibyly dopady na emulátor, F5 ve VS Code a nahrání tlačítkem z Arduino IDE. Schválená zadavatelem 2026-12-31 včetně R1 až R13.

## Testy jádra jen podle změny (2026-12-31, verze zadání zůstává 3.0)

Zadavatel rozhodl: když se v jádře mění jen součástky, před commitem stačí testy, které je používají. Celá sada jádra běží před commitem jen při zásahu do procesoru, časování, periferií, sběrnice, sítí, snímků nebo plánovače, a vždy před sloučením do `main`. Změněno: `CLAUDE.md`.

## Fáze F15: další součástky (2026-12-30, verze zadání zůstává 3.0)

Zadavatel vybral z návrhu práce po F10 další součástky a nechal k nim napsat zadání. Přibyla fáze F15 (`faze/F15-soucastky.md`, §14): pásek WS2812, sedmisegment, bzučák, otočný enkodér a teploměr DS18B20. Schválená zadavatelem 2026-12-30 včetně R1 až R9.

## Fáze F14: schéma v panelu Board a editor na webu (2026-12-29, verze zadání zůstává 3.0)

Podnět uživatelů: prázdné místo v okně, nejasné, co patří čipu a co desce, a editor desky na webu. Zadavatel po rozboru odmítl dokování, MDI i profily rozložení (okna umí skládat operační systém) a zvolil doladění: opravu panelu Source, zapamatování odpojených oken, živé needitovatelné schéma v panelu Board a editor na webu. Přibyla fáze F14 (`faze/F14-schema-a-web.md`, §14), schválená zadavatelem 2026-12-29 včetně upřesnění U1 až U6.

## Fáze F13: ochrana před zahlcením (2026-12-27, verze zadání zůstává 3.0)

Deska s generátorem 1 kHz zadusila okno aplikace. Zadavatel nechce desky předem zakazovat, ale měřit za běhu, desku pozastavit a zeptat se. Přibyla fáze F13 (`faze/F13-ochrana-pred-zahlcenim.md`, §14), schválená 2026-12-27 včetně R1 až R7. V §4 přibylo potvrzování dávek (M32).

## Testy před commitem (2026-12-26, verze zadání zůstává 3.0)

Zadavatel rozhodl: před commitem se testují jen oblasti, kterých se změna týká, k tomu lint a kontrola typů. Před sloučením do `main` se kontroluje všechno. Změněno: ZADANI.md §0, `CLAUDE.md`.

## Fáze F12: editor desky (2026-12-25, verze zadání zůstává 3.0)

Zadavatel chce sestavovat desku myší v samostatném okně. Přibyla fáze F12 (`faze/F12-editor-desky.md`, §14), schválená 2026-12-25 včetně R1 až R4. Sdílení desky odkazem (položka D v `docs/NAVRH-PO-F10.md`) zadavatel odložil, desky se sdílejí jako soubory.

## Zveřejnění (2026-12-23, verze zadání zůstává 3.0)

Zadavatel rozhodl: projekt bude veřejný na GitHubu (`ch32emulator/ch32v003-emulator`), licence MIT, instalátor pro Windows bez podpisu. Repozitář musí jasně říkat, že jde o neoficiální emulátor vytvořený pomocí AI Claude. Přibyl návrh fáze F11 (`faze/F11-zverejneni.md`, §14). `README.md` je teď anglicky pro uživatele, dřívější obsah je v `docs/VYVOJ.md`.

## Projekty pro VS Code a skupiny registrů (2026-12-22, verze zadání zůstává 3.0)

Na přání zadavatele přibyly hotové projekty pro VS Code (`examples/vscode`, §3.2, §10.5): F5 přeloží program, spustí emulátor a připojí se, v jednom nastavení jsou všechny způsoby připojení. Panel registrů je řazený po skupinách podle významu (§12).

## Neměřené čipy skryté (2026-12-22, verze zadání zůstává 3.0)

Po uzavření M16 je změřený jen CH32V003. Zadavatel rozhodl (P30 až P34 a, `docs/ukoly/U6-skryti-v00x.md`), že neměřené čipy rodiny CH32V00x se uživatelům nenabízejí jako rovnocenné: v aplikaci se ukážou až po zapnutí nastavení „neměřené čipy“ (deska ze souboru se otevře vždy, s upozorněním), lekce 6 jen s tím nastavením, nápověda o nich mluví na jedné stránce „experimentální“, příkazová řádka u nich varuje. Kód, testy a popis čipu CH32V00x zůstávají. Změněno: ZADANI.md §1.1, `faze/F10-ch32v00x.md` (M23).

## Upřesnění podle měření na čipu (2026-12-12, verze zadání zůstává 3.0)

Zadavatel nechal opravit chování, které skutečný CH32V003 vyvrátil (`docs/MERENI-2026-12-12.md`, Q-024). V §5.6, §5.8 a §11 se změnily hodnoty `mtval` (vždy 0), `fence.i` (projde), `INTSYSCR` (bity 2:0) a `mimpid` (0xDC688001).

Týž den zadavatel schválil přenesení nálezů o spánku a programátoru (Q-025): §5.10 (s MIE = 0 `wfi` nic neprobudí; pomalé probuzení na mřížce HSI), §5.11.1 bod 5 (parametry `wake.*`), §6.8 a §8.1 (registry `DMDATA0/1` bez programátoru). Soubor relace má verzi 5, starší relace nejdou načíst.

Po ověření na první desce přibylo zaseknutí čipu, když přerušení přijde přesně při usínání (§5.10, Q-026).

## Verze 3.0 (2026-12-06): nápověda, rychlá časová osa, víc typů čipů

### Proč
- F7 (M16) čeká na hardware. Zadavatel rozhodl využít čas na kroky 1–4 z návrhu `docs/NAVRH-M17.md`: nápovědu, rychlejší časovou osu, popis čipu jako data a rodinu CH32V00x.
- Emulátor bude používat mnoho lidí s různými čipy rodiny, proto přibývá kalibrace uživateli a pouzdra.
- Agenti jednotlivých fází mají vědět, kam projekt směřuje, aby nestavěli řešení, která by se později přepisovala: nová sekce Cílový stav a invarianty.

### Nové a změněné
| Co | Kde |
|---|---|
| Cílový stav projektu (rodina WCH QingKe, smíšené desky, pouzdra, ERC, rychlá časová osa, kalibrace uživateli, nápověda; směr po F10) | §1.1 |
| Invarianty platné hned: žádné nové konstanty čipu, nic nepředpokládá jeden typ čipu, kompaktní stav, kotvy `data-tour`, texty pro uživatele anglicky, verzování formátů | §1.2, CLAUDE.md |
| Jiné architektury (AVR, ARM, ESP32) mimo rozsah; OPA a komparátor jako ideální prvky od M22 | §1 |
| Zmmul pro jádro V2C | §5.6 |
| Kalibrace uživateli (`emu calibrate`, `--merge`), výběr tabulky podle dílu | §5.11.6 |
| Popis čipu jako data, `part` v `board.json` (verze 2, verze 1 se dál načítá), pouzdra CH32V003 včetně sdružených vývodů J4M6 | §5.13, §6.1 |
| Kontrola elektrických pravidel desky (ERC) | §6.10 |
| Kontrolní body: kompaktní, samostatné, se sdílenými stránkami, nikdy řetěz rozdílů; hustší rozestup | §7.1 |
| Rodina CH32V00x (díly, nové periferie, `docs/V00X.md` před kódem) | §8.8 |
| Průvodce v aplikaci a web s živým emulátorem; lekce jsou testy | §12.1, §12.2 |
| Testy nových částí | §13 |
| Fáze F8–F10 (M17–M24) před F7; nové určení aktuálního milníku (tagy nejsou souvislé) | §14, CLAUDE.md |
| Rozhodnutí 30–35 | §15 |
| `monitor elf <cesta>`: F5 ve VS Code / PlatformIO nahraje sestavený ELF do emulátoru i se symboly pro UI (dotaz uživatele, doplněno 2026-12-06) | §10.3, `docs/GDB.md` |

### Nové soubory fází
`faze/F8-napoveda.md` (M17, M18), `faze/F9-casova-osa-cipy.md` (M19, M20), `faze/F10-ch32v00x.md` (M21–M24). Každý má oddíl „Na co myslet kvůli dalším fázím“. `faze/F7-kalibrace.md` doplněn o souvislosti s F8–F10.

## Verze 2.4 (2026-11-21): jednodušší časování, opravy, více čipů a automatizace dřív

### Proč
- Hlavní přínos emulátoru je v automatických testech a v průzkumu, jak spolu spolupracují desítky levných CH32V003. Deska s více čipy a `apps/cli` proto jdou hned po F3.
- Model časování CPU ovlivňuje jen kód závislý na rychlosti CPU; běžný firmware časuje přes SysTick a časovače (§5.11.5). Složitá „pojistka do zásoby“ se nahrazuje postupem **nejdřív měřit, pak modelovat**.

### Opravy chyb
| # | Problém ve v2.3 | Oprava ve v2.4 | Kde |
|---|---|---|---|
| 1 | Sekvenční generátor per čip losoval v pořadí odvozování událostí, které závisí na délce úseků plánovače → lockstep a kauzální plánovač s variacemi by daly různé hodnoty (test M14 by náhodně selhal). Nebylo určeno, kdy se losuje zpoždění u čtení `INDR`. | **Bezstavové losování** `draw(semínko, zdroj, účel, klíč jevu)`; nic se neukládá do snímku; nový test „losování nezávisí na délce úseků“. | §5.2, §6.8, F4/M8 |
| 2 | Zveřejněná latence EXTI uvedena jako 21–29 taktů. | Podle `exti_pin_change_isr/README.md` 15–29 taktů (`naked` v RAM 15/16; HPE někdy pomalejší). | §5.11.2, F3/M6 |
| 3 | Úplný kalibrační firmware se psal v M3 a na čipu se ověřil až v M16. | Firmware roste po etapách (M1, M6, M12) a každá etapa se měří hned. | §5.11.3, F1–F5 |
| 4 | CLAUDE.md zakazoval konstanty časování všude, ZADANI jen v `timing/`; nebylo jasné, kde jsou doby náběhu PLL/HSE. | Zákaz platí pro takty CPU v `timing/`; konstanty TRM zůstávají v periferiích; náběhy PLL/HSE jsou v hodinové konfiguraci čipu. | §5.11.2, §6.1, §8.1, CLAUDE.md |
| 5 | Čas v ps: 2⁵² ps ≈ 75 min emulovaného času, posun epochy by běžel běžně (nečinná deska, standby, série). | Čas v **ns** (2⁵³ ns ≈ 104 dní), **bez posunu epochy**; přesný převod celočíselně (`BigInt` nebo rozklad). | §6.2, §7, A-013, F1/M2, F6 |
| 6 | `k − L` u klíče (trojice) nebylo definované. | Definováno jako `(t − L, i, p)`. | §6.2, §6.4 |
| 7 | Chybělo pravidlo pro `c.slli`/`c.srli`/`c.srai` se `shamt[5] = 1`. | Illegal (vyhrazené na RV32), A-003, `hwcheck`. | §5.6, §11 |
| 8 | Drobnosti: struktura repa uváděla F1–F6; mazání flash jen po 64 B; duplicitní pole `source` + `status`. | Opraveno (F1–F7; mazání podle TRM; jen `source`). | §3.2, §8.6, §5.11.2 |

### Zjednodušení modelu časování (§5.11)
- **Zůstává:** rozhraní `TimingModel`, instrukční a kalibrovaný model, tabulka se zdrojem u každého čísla, test „jen data“, metoda měření přes SysTick, `hwcheck`, import, validační test, otisk tabulky v relaci, pravidlo „nový mechanismus jen po měření a se souhlasem“.
- **Odpadá:** obecný vyhodnocovač podmínek `appliesTo`, „levné rozměry počítané od začátku“ (adresa modulo 4–32, předchozí instrukce, počet zápisů), detekční případy `DETECT.*` jako samostatná kategorie (jejich podstatné části jsou v etapách 1 a 2), formalismus úrovní 1–3 (nahrazen dvěma případy: jen data / změna kódu), lint na konstanty, pole `status`, volitelné pilotní měření (nahrazeno povinně nabízeným, neblokujícím měřením etap).

### Automatizace a průzkum kombinací (nové, §6.9)
- `apps/cli` od M8 (dřív M11): `emu run` a `emu sweep`, generátor konfigurace desky `gen.mjs`, paralelní série ve `worker_threads` (`--jobs`), pravidla a metriky, report CSV/JSON, `board.json` a příkaz k zopakování pro každé selhání.
- Nový firmware `firmware/multi/uart_ring` (N čipů v kruhu, N = 2, 5, 10, 20); benchmarky do 20 čipů.
- Variace a profily se přesouvají z M11 do M8.

### Nové pořadí milníků
| v2.3 | v2.4 |
|---|---|
| M0–M7 | M0–M7 (beze změny pořadí; kalibrační firmware etapa 1 v M1, etapa 2 v M6) |
| M12 Deska v lockstepu | **M8** Deska v lockstepu + `apps/cli` + variace a profily |
| M14 Kauzální plánovač | **M9** Kauzální plánovač (+ benchmark 20 čipů) |
| M13 GDB a UI desky | **M10** GDB a UI desky + logický analyzátor |
| M8 TIM1, TIM2 | **M11** TIM1, TIM2 + panely periferií |
| M9 DMA, ADC | **M12** DMA, ADC (+ kalibrace etapa 3) |
| M10 I2C, SPI | **M13** I2C, SPI (+ `i2c_master_slave`, `spi_master_slave`) |
| M11 WDG, PWR, FLASH, RCC, HEX/BIN, variace, `apps/cli` | **M14** WDG, PWR, FLASH, RCC, HEX/BIN |
| M15, M16 | M15, M16 (M16 = závěrečné měření) |

Soubory fází: `F4-periferie.md` → `F5-periferie.md`, `F5-vice-cipu.md` → `F4-vice-cipu.md`. Periferie F5 přinášejí každá vlastní lookahead a test kauzální = lockstep. M17+ doplněno o WS2812 a most UARTu do počítače.

---

## Verze 2 (2026-11-21)

> Čísla milníků a sekcí v této a následujících částech odpovídají verzi 2.3; aktuální číslování viz verze 2.4 výše.

### Opravy chyb, které by zastavily akceptační kritéria

| # | Problém ve v1 | Oprava ve v2 | Kde |
|---|---|---|---|
| 1 | Hostitel debug schránky potvrzoval jen zprávy s 1–7 znaky. `SetupDebugPrintf` zapisuje `0x80` a `debugprintfdemo` na potvrzení čeká bez timeoutu → zaseknutí. | Hostitel potvrzuje každý stav s bitem 7 (jako `minichlink.c:3184–3202`), test v M3. | §8.1, F2/M3 |
| 2 | PlatformIO překládá pro CH32V003 s `rv32ecxw` (WCH GCC), ale XW bylo mimo rozsah. | XW (8 instrukcí, kódování z LLVM `Xwchc`) je součástí dekodéru od M1; návod PlatformIO s vlastními `debug_init_cmds`. | §1, §5.6, §10.5, F1/M1, F2/M5 |
| 3 | GDB stub neuměl `monitor` příkazy ani `load`, které Cortex-Debug i PlatformIO posílají. | `qRcmd` (`reset halt`, `reset`, `halt`, …), extended-remote, zápis do flash z debuggeru. | §10.1, §10.3, F2/M5 |
| 4 | Test HPE stál na ch32fun s `WCH-Interrupt-fast`, který upstream GCC nezná. | Vlastní `firmware/hpe_test` (naked handlery + `mret`). | §5.9, §13, F3/M6 |
| 5 | „Číst proměnné“ nad blink (nemá proměnné, `-Os -flto`). | Vlastní `firmware/debug_target` (`-Og`, bez LTO). | §10.5, §13, F2/M5 |
| 6 | `vector_free_table_irq` ve výchozím stavu VTF netestuje. | Test originálu (přímý `mtvec`) + generovaná varianta `_vtf`. | §5.9, §13, F3/M6 |
| 7 | Kritérium M2 mělo obrácené pořadí `SystemInit` / `main`. | `handle_reset` → `main` → `SystemInit`. | §13, F1/M2 |

### Vnitřní rozpory synchronizace

| # | Problém ve v1 | Oprava ve v2 | Kde |
|---|---|---|---|
| 8 | Pravidlo 1 („budiče mají čas ≥ t“) odporovalo klíči události při rovnosti času. | Podmínka podle klíče (`≥ k − L`), test rovnosti s nižším indexem. | §6.3, §6.4, F2/M4 |
| 9 | `E` běžícího CPU = čas + 1 takt, přitom instrukce přistupuje ke sběrnici na začátku. | `E` = aktuální klíč čipu; pravidlo 0 (nejmenší klíč smí vždy postoupit) proti uváznutí. | §6.4 |
| 10 | Převod takty → ps přetéká 2⁵³ po ≈ 9 000 taktech, inverze nebyla definovaná. | Přesná aritmetika v `BigInt` mimo horkou smyčku, `firstCycleAtOrAfter`, vlastnostní testy. | §6.2, §5.12, F1/M2 |
| 11 | Smyčka desky se `setImmediate`/`performance.now` v `core`, kde jsou zakázané. | `Board.runBatch()` v `core`, řidič desky v utility procesu; lint zakazuje i globály. | §3.2, §4, §6.6, F1/M0, M2 |
| 12 | Lookahead USART „≈ 1 rámec“ neplatí při sledování IDLE. | Lookahead je funkce stavu; test `uart_ping_idle`. | §6.4, §8.2, F3/M7, F5/M14 |
| 13 | Nejasné zastavení při kroku A a breakpointu B uvnitř intervalu; „hranice ≤ t“ odporovala klíči. | Zastavení a hranice dávky jsou **řez v klíči**; tabulka §10.4 dodefinovaná; pauza na hranici dávky; stop reply až po zarovnání. | §6.2, §6.6, §7.2, §10.4 |

### Doplněné drobnosti

- CSR: `csrr`/`csrrs x0` nejsou zápis, `misa` je WARL, debug CSR z M-módu (A-022), zarovnání `mtvec` (A-021).
- `rd = x0` není NOP; RVC HINT jsou legální NOP; `fence.i` illegal.
- RCC po resetu 8 MHz (HPRE = /3); `PFIC_SCTLR` SLEEPONEXIT, SLEEPDEEP, SYSRESET.
- Deduplikace varování (`self_modify_code` čte 4096 CSR).
- DWARF s LTO; `.riscv.attributes`; HEX/BIN loader.
- Nové předpoklady A-018 až A-026.
- Generátor průběhu jako součástka (stimul pro EXTI, záchyt, testy).
- Pravidlo pro ruční ověření, které agent neumí provést (§0 bod 6).

### Nové pořadí milníků

| v1 | v2 |
|---|---|
| M0–M7 | M0–M7 (beze změny pořadí, opravy obsahu) |
| — | **F4 Periferie jednoho čipu:** M8 TIM1/TIM2 + logický analyzátor + panely periferií, M9 DMA + ADC + analogový zdroj, M10 I2C + SPI + modely zařízení (generické I2C/SPI, 24C02, SSD1306), M11 IWDG, WWDG, PWR, FLASH, RCC, HEX/BIN |
| M8 Jádro desky (kauzální plánovač) | M12 Deska v **lockstepu** (funkční základ) |
| M9 GDB a UI desky | M13 GDB a UI desky |
| — | M14 Kauzální plánovač jako optimalizace (shoda s lockstepem, práh 5×) |
| M10 Ladění pozpátku | M15 Ladění pozpátku |
| M11+ | M16 kalibrace na HW (F7), M17+ ostatní |

Soubory fází: `F4-vice-cipu.md` → `F5-vice-cipu.md`, `F5-ladeni-pozpatku.md` → `F6-ladeni-pozpatku.md`, nové `F4-periferie.md` a `F7-kalibrace.md`.

### Doplněk v2.1: kalibrovaný model časování

| Co | Kde |
|---|---|
| Dva modely časování: instrukční a kalibrovaný (výchozí). Struktura modelu v kódu, všechna čísla v tabulce `ch32v003.timing.json` s uvedeným zdrojem a stavem (odhad / zveřejněné měření / změřeno na HW). | §1, §5.11.1, §5.11.2, §15 bod 3 |
| Tabulka předvyplněná z veřejných měření (CaiB, ch32fun); test „jen data“ hlídá, že změna tabulky nevyžaduje změnu kódu. | §5.11.2, F1/M1–M2 |
| Kalibrační a ověřovací firmware `firmware/calibration` (měření přes SysTick na HCLK, výpis až po měření, část `hwcheck` pro předpoklady), import protokolu skriptem, validační test. | §5.11.3, F2/M3 |
| Parametry přerušení, GPIO/EXTI a DMA přibývají s milníky M4, M6, M9. | F2, F3, F4 |
| Volitelné pilotní měření po M3 (neblokuje), ostré měření v M16. | F2/M3, F7/M16, §15 bod 8 a 26 |
| Nová fáze F7 (M16), dřívější M16+ je teď M17+. | §14, `faze/F7-kalibrace.md` |

### Doplněk v2.2: když tabulka nestačí

| Co | Kde |
|---|---|
| Kandidátní jevy, které tabulka sama nepopíše (předvýběr podle adresy, závislé dvojice instrukcí, buffer zápisů, latence přerušení podle rozpracované instrukce, fáze synchronizátoru), s indiciemi. | §5.11.4 |
| Úrovně nesouladu 1–3 a postup pro každou; nový sloupec v tabulce je vždy i kód. | §5.11.4, F7/M16 |
| Detekční kalibrační případy `DETECT.*`, které tyto jevy cíleně hledají. | §5.11.3, F2/M3 |
| Pravidla návrhu, aby rozšíření bolelo co nejméně (obecné podmínky, levné rozměry počítané od začátku, verzovaný stav modelu). | §5.11.4, F1/M2 |
| Přečíslování: §5.11.4 = úrovně nesouladu, §5.11.5 = čas periferií. | §5.11 |

### Doplněk v2.3: věrnost vůči HW mimo časování

| Co | Kde |
|---|---|
| Účel: předcházet tomu, že firmware funguje v emulátoru a na čipu ne. | §1, §6.8 |
| Deterministický generátor se semínkem; každý čip a součástka vlastní, výsledek nezávisí na plánovači. | §5.2 bod 2, §6.8, F1/M2 |
| Vzor RAM a registrů po zapnutí (`zero` / `fill` / `random`), zachování RAM při resetu čipu; měření skutečného stavu `HWCHECK.RESET_STATE`. | §5.3, §6.8, §5.11.3, F1/M2, F2/M3, F7 |
| Doba náběhu PLL a HSE jako parametr (dřív okamžitě). | §8.1 |
| Režim variací (HSI, HSE, náběh PLL/HSE, latence přerušení, synchronizace vstupů, zpoždění debug hostitele, RAM) s rozsahy ze zdrojů. | §6.8, A-028, F4/M11 |
| Profily `dev` (výchozí) a `standalone` („jako bez programátoru“). | §6.8, F2/M3, F4/M11 |
| `apps/cli`: série běhů se semínky, pravidla, zopakování selhání, CI. | §3.2, §6.8, F4/M11 |
| `firmware/race_demo`, testy variací, kauzální = lockstep i s variacemi. | §13, F4/M11, F5 |
| Nové předpoklady A-027 a A-028; rozhodnutí 27. | §11, §15 |
