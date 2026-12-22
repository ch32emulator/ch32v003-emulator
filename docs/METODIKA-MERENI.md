# Metodika měření čipu a jeho přenosu do emulátoru

Sepsáno 2026-12-22 (úkol U5) podle toho, jak se v milníku M16 změřil CH32V003 a jak se výsledky přenesly do emulátoru. Dokument stojí sám o sobě: čtenář nemusí znát historii projektu, ale každý krok odkazuje na skutečné soubory v repu, které se dají znovu použít. Anglická, kratší verze pro uživatele je na webu nápovědy (`apps/docs/guides/measuring-a-chip.md`), seznam nalezených rozporů čipu s dokumentací tamtéž (`apps/docs/reference/chip-vs-documentation.md`).

**Co postup dal:** na dvou deskách s CH32V003F4P6 se za osm dní (od 2026-12-12, kdy desky dorazily, do potvrzení M16 2026-12-20) proměřily všechny periferie, které jdou bez dalšího hardwaru, a časování jádra. Našlo se **94 míst, kde se čip chová jinak, než píše TRM V1.3 nebo manuál QingKe V2** ([QUESTIONS.md](QUESTIONS.md) Q-029 až Q-038), emulátor se jimi řídí a model časování reprodukuje **1701 z 2054** měření kalibračního firmwaru (před změnou struktury modelu 1425, Q-039).

**Obsah:** 1. postup po periferiích · 2. časování CPU · 3. infrastruktura sond · 4. dvě desky · 5. pasti · 6. proč nestačí ch32fun a TRM · 7. zobecnění na další čip · 8. rozpočet.

## 1. Postup po periferiích

Rozdíly mezi čipem a emulátorem se zpočátku nacházely náhodou, při měření něčeho jiného (DMA, softwarové události časovače, start ADC), a každá taková oprava stála vlastní kolo sondy, testů, verzí formátů a sloučení ([PRUZKUM-PERIFERII.md](PRUZKUM-PERIFERII.md), úvod). Proto se od 2026-12-14 periferie procházely systematicky, jedna (nebo pár sousedních) po druhé, vždy stejnými kroky. Úplný vzorový průběh všech devíti bodů je v [PRUZKUM-PERIFERII.md](PRUZKUM-PERIFERII.md) (oddíly 1 až 9; u každého soupis, rozhodnutí a výsledky).

| Krok | Výstup | Kde (vzor) |
|---|---|---|
| 1. Soupis otázek | tabulka otázek, očekávané rozdíly, rozhodnutí P* | `docs/PRUZKUM-PERIFERII.md`, oddíl periferie |
| 2. Rozlišující sonda | firmware, který vypisuje řádky `PREFIX případ hodnoty` | `firmware/probe_<periferie>_a`, `_b`, `firmware/probe_common/` |
| 3. Měření | záznamy obou desek, dva běhy každá | `calibration/<datum>/probe-<periferie>-<UID>.log` |
| 4. Test čip proti emulátoru | porovnání řádek po řádku s vyjmenovanými výjimkami | `packages/core/test/<periferie>-chip.test.ts` |
| 5. Jedna dávka oprav | model podle čipu, nové verze stavu a relace, výsledky předpokladů | `packages/core/src/peripherals/*.ts`, `docs/ASSUMPTIONS.md` |
| 6. Zápis rozporů | otázka Q-0xx „čip se chová jinak, než říká TRM“, popis v dokumentu periferie | `docs/QUESTIONS.md`, `docs/<PERIFERIE>.md` |
| 7. Sloučení | commit, sloučení do hlavní větve | git |

### 1.1 Soupis otázek

Do soupisu patří **všechno, co TRM neříká, říká nejasně nebo si odporuje**; předpoklady z `ASSUMPTIONS.md`, které periferie má; místa, kde emulátor domýšlí podle STM32F1; a kontroly, které jiné úkoly odložily na tuto periferii (PRUZKUM-PERIFERII, „Postup“ bod 1). Zdroje se jmenují na začátku oddílu: kapitoly TRM, tabulky datasheetu, hlavička `ch32v003hw.h` a příklady ch32fun, kód emulátoru, dokument periferie. Kde TRM mlčí, smí soupis uvést chování STM32F1 se stejnými registry, ale výslovně jako domněnku, ne zdroj (oddíly 2 a 3).

Každá otázka má řádek v tabulce se čtyřmi sloupci:

| # | Otázka | Emulátor | Jak |
|---|---|---|---|
| A4 | `ATRLR` bez a s `ARPE`; zápis `ATRLR` menší než současný `CNT` | bez `ARPE` hned, doběhne do 0xFFFF (STM32F1) | doba do `UIF` po zápisu |

*Emulátor* říká, co emulátor dělá dnes a podle čeho; *Jak* je návrh varianty sondy. Otázky se seskupují podle částí periferie (A, B, C…), které pak tvoří části sondy. K soupisu patří tři krátké oddíly:

- **Jak měřit na jedné desce:** které piny jsou volné, co se budí z čeho (oddíl 2 USART: přijímač v polovičním duplexu čte vlastní pin TX, rámce na něm dělá GPIO výstup sledem zápisů ze SRAM).
- **Kde už teď čekám rozdíl:** místa, kde podle TRM a kódu emulátor čip nejspíš nevystihuje. Po měření se u nich píše, kolik se potvrdilo (USART 5 z 5, ADC 9 z 9, GPIO 9 z 10, RCC 6 z 10, FLASH 8 z 9, PWR 9 z 9, jádro 8 z 8, dvě desky 6 ze 7; `HSRXEN` neměl viditelný účinek).
- **Rozhodnutí k soupisu (P1, P2, …):** otázky rozsahu, které rozhoduje zadavatel, vždy s možnostmi (a), (b), (c), doporučením a důvodem. Příklad P4 (USART): (a) `RWU`, poloviční duplex, CK, CTS a LIN změřit a emulovat, u IrDA a čipové karty jen ověřit registry; (b) všechno; (c) jen `RWU` a poloviční duplex. Schváleno (a), protože IrDA a čipová karta potřebují hardware, který není.

**Soupis projde zadavatel, než se začne měřit.** Schválení se zapisuje doslova do nadpisu („Rozhodnutí k soupisu (zadavatel 2026-12-16: „Ano, všude (a)“)“).

### 1.2 Rozlišující sonda

Sonda je firmware `firmware/probe_<periferie>` (u větších periferií dvě sondy `_a` a `_b`, u velkých i části `_a1` až `_a4`, protože se nevejdou do 16 KB nebo potřebují reset). Pravidla (PRUZKUM-PERIFERII, „Pravidla pro sondy“ a poučení u jednotlivých bodů):

- **Každý případ má výsledek, který od sebe oddělí možná vysvětlení**, ne jen „projde / neprojde“. Příklad: TIM1 první verze měřila výstupy při `CEN` = 0 a nic neodlišila, protože čip referenci ve stoje nepřepočítává; každý statický případ proto potřebuje i variantu s běžícím čítačem (oddíl 1, poučení 2). DMA: sonda `dma_probe` oddělila, že čekající žádost nevznikla z `UG` při `UDE` = 0, ale z předchozího kola smyčky (U2A-nalezy, „Rozdíly v chování“ 2).
- **Časy se měří čítačem v taktech** (SysTick, druhý časovač, záchyt časovače přes DMA), nikdy výpisem. Sekvence zápisů, čekání a čtení se generuje jako 32bitové instrukce do SRAM a spustí se odtud (`firmware/probe_common/probe.h`), takže je přesná na takt a nezávisí na překladači ani na flash.
- **Každý krok s dlouhou prodlevou** a případ, ve kterém něco běží, nesmí přes výpis řádku pokračovat: výsledek by závisel na rychlosti terminálu.
- **Piny:** budí se jen volné piny (na deskách tohoto projektu PC0, PC3, PC4, PD0, PD2, PD3, PD4, PA1, PA2), vstup se budí z vlastního výstupu na stejném pinu (GPIO nebo výstup jiného kanálu či časovače s hranami známými na takt). Vyhrazené piny pro propojení desek jen se slabým pullem. **Nikdy PD1 (SWIO) a PD7 (NRST).**
- **Nejdřív v emulátoru:** sonda se pustí v emulátoru dřív než na čipu (PWR přiznává, že se pravidlo u mezilehlých verzí nedodrželo, PRUZKUM-PERIFERII oddíl 7, „Nehody“). Odhalí chyby sondy levně a zkrátí dobu na čipu.
- **Nejdřív krátké pokusy, konečná sonda až z nich** (oddíl 2, poučení 5). Při ladění na čipu odděluj chyby sondy od chování čipu: tři ze čtyř prvních „rozdílů“ jádra byly chyby sondy (`gp` v obsluze, přímé čtení adresy s výjimkou, přetečení zásobníku; oddíl 8, poučení 4).

Formát výstupu: jeden řádek na výsledek, `<PREFIX> <případ> <hodnoty>` (např. `TIMPROBE`, `ADCPROBE`, `COREPROBE`, `I2CPROBE`), hlavička s `uid=`, konec `<PREFIX>.END`. Hodnoty jsou čísla nebo stopy (hodnota registru v po sobě jdoucích taktech). Pomocné řádky začínají `val.` (analogové hodnoty, kmitočty, doby náběhu): ty se mezi kusy smějí lišit a test je porovnává s tolerancí. Dlouhé řádky dělí výpis na pokračování `+`, test je spojí (oddíl 8, poučení 3).

### 1.3 Měření

**Obě desky, na každé dva běhy**, do `calibration/<datum>/probe-<periferie>-<UID>.log` (každý běh začíná řádkem `uid=`). Výsledek se bere, jen když jsou všechny čtyři běhy stejné až na řádky `val.` a na to, o čem rozhoduje kus (kalibrace HSI, LSI, UID). Ve všech devíti bodech průzkumu se desky lišily jen v těchto řádcích; mezi běhy jednoho čipu se výjimečně liší i řádek samotného čipu (`A.sync.#8`, Q-038 bod 13), a ten se pak v testu vyjmenuje.

Na konci měření: option bytes zkontrolovat `minichlink -i` (tovární `USER/RDPR` 0af5/5aa5) a nechat na desce neškodný firmware (`printf_probe`, zpětně přečtený). Záznamy se commitují zvlášť od sondy a od opravy (`test: captures of …`).

### 1.4 Test čip proti emulátoru

`packages/core/test/<periferie>-chip.test.ts` pustí stejný obraz sondy v emulátoru (`firmware/prebuilt/*.elf`) a porovná jeho výpis **řádek po řádku** se záznamy obou desek. Co se liší, musí být vyjmenované v tabulce výjimek, **vždy s důvodem**, jinak test selže. Rozdíl mezi kusy se v testu nepřipouští bez vysvětlení v nálezech. Tabulky výjimek, jak je testy používají:

| Tabulka | Význam | Příklad |
|---|---|---|
| `DIFFERENT` | řádek se liší, test hlídá přesnou hodnotu emulátoru (pole `emulator`) a důvod (`why`) | `tim-chip.test.ts` `irq.latency`, `core-chip.test.ts` `d4.*` |
| `NOT_EMULATED` | vzor řádků, které emulátor z principu nenapodobuje (analog, náboj plovoucího pinu, bootloader) | `adc-chip.test.ts` `val.sample.rise`, `rcc-chip.test.ts` `val.sw.cost.*` |
| `TIMING`, `GRID` | sdílené důvody pro řádky, které patří modelu časování nebo mřížce probuzení | `core-chip.test.ts` (`TIMING`), `pwr-chip.test.ts` (`GRID`) |
| `ALLOWED` s pravidlem | testy dvou desek (`helpers/twoboard.ts`): `rise` (o náběh linky přes pull-up a o takt fáze hodin), `near:n` (každé číslo do ±n), `any` (neporovnává se) | `twoboard-i2c-chip.test.ts`: `.rise` `any`, `hsi` `near:3000`, `.slave.react` `near:4` |

Pravidla pro výjimky: `any` jen tam, kde čip sám není opakovatelný nebo kde jde o fyziku, kterou emulátor nemá (náběh linky, nedeterministické případy čipu); u časování přednost `DIFFERENT` s přesnou hodnotou, aby se při změně modelu ukázalo, který řádek se pohnul. Řádky, které patří časování CPU, se navíc zapisují do tabulky „Vrátit se při změně časování“ ([ukoly/U2A-nalezy.md](ukoly/U2A-nalezy.md)); po změně modelu se výjimky přepočítají a co se shoduje, odstraní (U4-nalezy oddíl 4: `dma.latency`, `dma.sr` u ADC a `adc.pd3` po změně modelu odstraněny).

### 1.5 Jedna dávka oprav

Za periferii (nebo pár sousedních) **jedna oprava emulátoru**: model se přestaví podle čipu, zvýší se verze stavu čipu a formátu relace (jednou za dávku, ne za každou drobnost), do `ASSUMPTIONS.md` se zapíše výsledek ověření předpokladů a do dokumentu periferie oddíly „Co dělá čip“ (s odkazy na řádky sond), „Pravidla pro firmware“, „Co emulátor nedělá“ a „Co se neměřilo“ (vzor: [FLASH.md](FLASH.md), [PWR.md](PWR.md), [CORE.md](CORE.md)). Commity jsou tři až čtyři: sonda (`test(firmware): probes of …`), záznamy, oprava (`fix(core): … as measured`), dokumentace.

Chování se přenáší **jen pro změřený čip**. Čipy, které změřené nejsou (CH32V00x), si nechají dosavadní model (oddíl 7). Časování CPU do průzkumu periferií nepatří: rozdíly v taktech se jen zapíšou (1.4) a rozhoduje o nich zadavatel zvlášť (oddíl 2).

### 1.6 Rozpory s dokumentací

Co čip dělá jinak než TRM nebo manuál jádra, se zapíše jako jedna otázka na periferii do [QUESTIONS.md](QUESTIONS.md) a **emulátor se řídí čipem** (vzor Q-029). Otázka má: stav („zodpovězená měřením <datum>, přeneseno chování čipu podle vzoru Q-029“), kontext (sondy, desky, kapitoly TRM) s **číslovanými body** ve tvaru „co dělá čip (TRM kap. x.y: co píše TRM)“, oddíl „Potvrzené TRM proti dřívějšímu emulátoru“ (kde se mýlil emulátor, ne TRM), možnosti (a) chovat se jako čip, (b) podle TRM, doporučení a **dopad na firmware** (co si má program pohlídat). Body, které zůstanou otevřené, se v otázce tak označí (Q-038 body 12 a 14).

### 1.7 Sloučení

Po každé dávce se větev průzkumu sloučí do hlavní větve (a na pokyn přenese na sdílení); další periferie začíná z aktuálního stavu. Před sloučením se pouští všechno (`pnpm test`, `pnpm lint`, `pnpm typecheck`); testy sond jsou pomalé (oddíl 5).

### Výsledky po bodech (souhrn)

| Bod | Periferie | Sondy | Rozpory (Q) | Test |
|---|---|---|---|---|
| – | DMA1 | `dma_probe` (deska A) | Q-029 (1) | `dma-chip.test.ts` |
| 1 | TIM1, TIM2 | `probe_tim_a`, `_b` | Q-030 (7) | `tim-chip.test.ts` |
| 2 | USART1 na jedné desce | `probe_usart_a`, `_b` | Q-031 (8) | `usart-chip.test.ts` |
| 3 | ADC, OPA | `probe_adc_a`, `_b` | Q-032 (12) | `adc-chip.test.ts` |
| 4 | GPIO, AFIO, EXTI | `probe_gpio_a`, `_b` | Q-033 (8) | `gpio-chip.test.ts` |
| 5 | RCC, hodiny, SysTick, MCO | `probe_rcc_a`, `_b` | Q-034 (11) | `rcc-chip.test.ts` |
| 6 | FLASH, option bytes | `probe_flash_a1`…`a4`, `_b1`, `_b2` | Q-035 (11) | `flash-chip.test.ts` |
| 7 | PWR, standby, AWU, PVD, watchdogy | `probe_pwr_a1`…`a4`, `_b1`…`b4` | Q-036 (10) | `pwr-chip.test.ts` |
| 8 | jádro, výjimky, PFIC, ladicí modul | `probe_core_a`, `_b` (části), `_e4` | Q-037 (12) | `core-chip.test.ts` |
| 9 | I2C1, SPI1, USART mezi deskami | `probe_i2c`, `probe_spi`, `probe_link` | Q-038 (14) | `twoboard-{i2c,spi,link,standby}-chip.test.ts` |

## 2. Časování CPU

Časování jádra se měří jinak než periferie: ne sondou s výpisem stavů, ale **kalibračním firmwarem**, který měří takty sekvencí instrukcí, a jeho protokol se importuje do **tabulky časování** (`packages/core/src/timing/tables/ch32v003.timing.json`). Struktura modelu je v kódu (`packages/core/src/timing/`, šablona horké smyčky `cpu/dispatch.template.txt`), čísla jen v tabulce (ZADANI.md §5.11). Postup pro uživatele je v [CALIBRATION.md](CALIBRATION.md) a na webu (`apps/docs/guides/calibration.md`).

### 2.1 Etapy, `emu calibrate`, import, validace

| Etapa | Obraz | Co měří |
|---|---|---|
| 1 | `firmware/prebuilt/calibration.elf` | takty instrukcí a přístupů do paměti v šesti konfiguracích (48 / 24 MHz, `LATENCY` 0 / 1, kód ve flash / SRAM), `HWCHECK` předpokladů, stav po resetu |
| 2 | `calibration2.elf` | vstup do přerušení a návrat (tabulka, přímý vstup, VTF, HPE), fáze rozpracované instrukce, synchronizátor pinu, `wfi` |
| 3 | `calibration3.elf` | DMA (přenos, zdržení CPU) |
| 4 | `calibration4.elf` | parametry dosud bez měření a případy, které rozhodují o struktuře modelu (skoky J1, data vedle fetch J2, vstup do přerušení J3, zpoždění žádosti J4, DMA J5, výjimky, předvýběr) |

Formát protokolu je `CAL v1` ([CALIBRATION.md](CALIBRATION.md) oddíl 5): `CAL <případ> <konfigurace> n=<N> min= med= max=` v taktech HCLK; za sekvenci se bere `(T(64) − T(8)) / 56`. ID případů jsou stálá.

Jeden příkaz udělá všechno: nahraje obrazy, zachytí výstup, uloží protokoly, odvodí tabulku, ověří ji v emulátoru a vypíše zprávu:

```bash
pnpm emu calibrate --part CH32V003F4P6 --programmer <sériové číslo> --runs 2 --timeout 8m
```

- **Import** (`scripts/lib/calibration.mjs`, ruční `scripts/calibration-import.mjs`) odvozuje parametry vzorci z [TIMING.md](TIMING.md) („Odvození parametrů“, „Parametry z etapy 4“). `--merge` spojí protokoly více kusů a běhů: medián a `tolerance` jako rozptyl.
- **Validační test:** emulátor s novou tabulkou pustí stejný firmware a musí dát čísla čipu; zpráva vypíše shodu a seznam neshod (`--json`, pole `validation.mismatches`). Tabulka, která neprojde, má `"valid": false`.
- **Nesoulad struktury:** když dva případy dávají pro tentýž parametr různé hodnoty, import to ohlásí (`STRUCTURE MISMATCH`). Je to signál, že model nemá mechanismus, který čip má: v M16 `irq.hpe.pop` vychází s obsluhou ve flash 8 a v SRAM 7 (U3-nalezy oddíl 3). Kalibrace mění jen čísla, strukturu ne.
- **V repu:** `packages/core/test/calibration-chip.test.ts` porovná všechny čtyři etapy se závěrečnými protokoly `calibration/2026-12-19-<UID>-run<k>.log` a hlídá přesný seznam zbytku; `calibration-emulator.test.ts` je validační test etapy 1; předpovědi `test/vectors/emulator-protocol*.log`.

### 2.2 Jak se mění struktura modelu

Model se **nerozšiřuje bez měření a souhlasu zadavatele** (ZADANI.md §5.11.4). V M16 to proběhlo takto, a tak to doporučuji opakovat:

1. **Měření a rozbor:** první protokoly etap 1 a 2 (2026-12-12, dva kusy) a analýza odchylek s návrhem jevů J1 až J5 ([ANALYZA-Q024.md](ANALYZA-Q024.md)); souhlas, model J1–J5 (2026-12-13).
2. **Doměření:** etapa 4 s případy, které od sebe oddělí vysvětlení jevů (U2A, deska A; [ukoly/U2A-nalezy.md](ukoly/U2A-nalezy.md)). Výsledek: osm nálezů a otázky Q1 až Q8, každá s možnostmi a doporučením.
3. **Závěrečné měření obou desek** (U3, [ukoly/U3-nalezy.md](ukoly/U3-nalezy.md)): etapy 1 až 4, dva běhy na desku; všech 2054 mediánů stejných ve čtyřech bězích. Shoda 1425 z 2054, **všech 629 neshod rozdělených podle příčiny** (Q1 až Q8, data, rozptyl), každá započtená jednou.
4. **Návrh s rychlostí:** ke každé otázce data obou desek, co by změna vysvětlila (počet měření a řádků sond), návrh, dopad na verze formátů a **změřený dopad na rychlost horké smyčky na prototypu** (U3-nalezy 5.11: prototypy `q1`, `q2`, `q34` mimo repo, benchmark `dispatch.bench.ts`, nejlepší z několika běhů, varianty střídavě).
5. **Rozhodnutí zadavatele** (2026-12-19: „Udělej Q1 až Q8 podle doporučení“).
6. **Implementace** (U4, [ukoly/U4-nalezy.md](ukoly/U4-nalezy.md)): přesně v rozsahu rozhodnutí; výklady, které rozhodnutí neřeší, se popíšou a dají k potvrzení (Q3 u HPE, `dma.tc.delay` 5, Q2 jen u skoků). Shoda 1600 z 2054, zpomalení asi 7 % (nad mezí 5 %).
7. **Druhé kolo rozhodnutí** (Q-039, 2026-12-20): zpomalení přijaté, `fetch.sram.enter` 1 jen daty (shoda 1701), pravidla Q1 až Q4 jen pro změřený čip (oddíl 7). Potvrzení výsledku, tag `m16`.

Otázky Q1 až Q8 jako příklad, jak měření mění strukturu:

| # | Co čip dělá | Rozhodnutí | Výsledek |
|---|---|---|---|
| Q1 | čtení nebo zápis dat do paměti, ze které běží kód, zdrží čip jen tehdy, když fetch ten takt potřebuje (obsazení sběrnice, ne cena instrukce) | (a) přepsat na obsazení sběrnice | opraveno 90 měření |
| Q2 | 16bitový skok na 4k + 2, na který se došlo sekvenčně, stojí ve flash s `LATENCY` 1 o takt víc | (a) až po Q1, z Q1 sám nevyšel | pravidlo bez parametru, 48 měření |
| Q3 | během vstupu do přerušení čip načte jen první slovo obsluhy | (a) omezit předvýběr | 3 vstupy |
| Q4 | vstup do výjimky stojí 4 takty a čtení tabulky vektorů další 4 | (a) výjimka jako přerušení, `exec.ecall.*` zrušit | 4 měření |
| Q5 | `SWIEVR` jde přes synchronizátor; počet instrukcí za spouštěcím zápisem | (a) hotovo dřív, (b) vyhodnotit | zbývá 8 měření |
| Q6 | přenos DMA nezdrží CPU, ani když kód běží ze SRAM | (a) `dma.cpu.stall` 0 | sedí |
| Q7 | DMA začíná přenos 3 takty po žádosti, `TCIF` 2 takty po zápisu dat | (a) nové parametry | `dma.req.delay` 3, `dma.tc.delay` 5 |
| Q8 | vstup z flash do SRAM a hloubka předvýběru | rozhodnout po Q1; nakonec jen daty | zbytek 307 měření |

### 2.3 Co zůstává: `calibration-residuals.json`

`packages/core/test/vectors/calibration-residuals.json` vyjmenovává každé měření, které se neshoduje (případ, konfigurace, N, čip, emulátor, důvod): **353 z 2054**. Nic z toho není schované do `tolerance`. Přepis seznamu: `UPDATE_CALIBRATION_RESIDUALS=1`.

| Důvod | Měření |
|---|---|
| Q8: volání z flash do SRAM a zpět (`fetch.sram.enter` 1) | 293 |
| Q8: `fetch.depth` (série instrukcí za pomalým úsekem) | 14 |
| návrat z obsluhy v SRAM bez HPE (čip o takt pomalejší) | 12 |
| osm čtení nebo zápisů z kódu v SRAM před návratem | 9 |
| DMA: čekací smyčka vidí `TCIF` v jiném průchodu | 9 |
| Q5 (b): instrukce za spouštěcím zápisem | 8 |
| DMA: data přenosu o 3 takty později | 3 |
| fáze přerušení proti smyčce 2taktových instrukcí | 3 |
| návrat z obsluhy ve flash na 4k + 2 s HPE | 2 |

Časové řádky sond, které model časování ještě nevysvětlil, jsou v tabulce „Vrátit se při změně časování“ ([ukoly/U2A-nalezy.md](ukoly/U2A-nalezy.md)) a v U4-nalezy oddíl 4.

## 3. Infrastruktura sond

Vše je v `firmware/probe_common/` a v pomocnících testů `packages/core/test/helpers/`.

| Soubor | K čemu |
|---|---|
| `probe.h` | výstup (`S`, `H`, `D`, řádek do 220 znaků), sekvence přístupů generované do SRAM (přesné na takt), seznam pinů, které sonda smí budit |
| `steps.h` | případy zapsané jako seznam kroků: jména případů, přesné čekání `j_wait`, zápis libovolné hodnoty (pět hodnot má registry, šestá stojí 2 takty navíc), průchod parametrem |
| `usart.h`, `adc.h`, `gpio.h`, `rcc.h`, `flash.h`, `pwr.h`, `core.h`, `link.h` | společné části sond jedné periferie (např. `sync()` a `j_align()` v `adc.h` zarovnají sled na fázi ADCCLK, `lv()` v `gpio.h` čte pin přes ADC, `core.h` je harness s registry nastavenými na vzor a koncem `ecall`) |
| `startup_rcc.S`, `startup_flash.S`, `startup_pwr.S`, `startup_core.S` | vlastní startovací kód: zachytí registry v první instrukci po resetu; posledních 192 bajtů SRAM patří sondě a přežije reset (`struct keep` v `rcc.h`) |
| `bench.py` | nahraje obraz (doplněný 0xFF na celou flash, aby každé nové nahrání smazalo značku sondy v poslední stránce), připojí terminál, zachytí řádky s prefixem do konce `<PREFIX>.END`, ukončí terminál čistě (`minichlink -i`); programátor vždy podle sériového čísla |
| `twoboard.sh` | jeden obraz na obě desky naráz, dva záznamy `<prefix>-<UID>.log` |
| `core_bench.sh` | běh částí sondy jádra |
| `link.h` | sondy dvou desek: role podle UID (deska A má `UNIID1` 0xe8f1abcd, emulátor dostane stejné UID), handshake, poměr hodin, záznam hran na drátech časovačem přes DMA; dokud se desky nedohodnou, oba čipy drží propojené piny jako vstupy |
| `firmware/probe_wires` | kontrola propojení dvou desek (oddíl 4) |

Pomocníci testů: `helpers/firmwareUtil.ts` (`firmwareBoard`: deska s předpřeloženým obrazem a textem konzole), `helpers/twoboard.ts` (`runTwo` pustí obraz na dvou čipech s poměrem hodin desek, `chipRuns` načte běhy ze záznamu, `compare` s pravidly `rise` / `near:n` / `any`; UID a HSI desek), `helpers/calibrationChip.ts` (závěrečné protokoly kalibrace), `helpers/oscin.ts` (hodiny HSE z pinu pro sondu RCC).

**Jak přidat novou sondu:**

1. Složka `firmware/probe_<periferie>_a` s `Makefile` a `funconfig.h` podle existující (např. `probe_tim_a`), `#include "../probe_common/probe.h"` a podle potřeby `steps.h`.
2. Výstup ve tvaru `<PREFIX> <případ> <hodnoty>`, hlavička s `uid=`, konec `<PREFIX>.END`; případy s pevnými jmény.
3. Přeložit (`firmware/build.sh probe_<periferie>_a`), obraz do `firmware/prebuilt/`.
4. Pustit v emulátoru (krok 4 níže), teprve pak na čipu: `python3 firmware/probe_common/bench.py <sériové> probe.bin calibration/<datum>/probe-<periferie>-a-<UID>.log --end <PREFIX>.END --prefix <PREFIX>` (bin z ELF přes `riscv64-unknown-elf-objcopy -O binary`), dvakrát na každé desce.

**Jak přidat test:** `packages/core/test/<periferie>-chip.test.ts` podle `tim-chip.test.ts`: `firmwareBoard([elf])`, běh po krocích do `<PREFIX>.END`, řádky s prefixem bez hlavičky, záznamy čipu z `calibration/<datum>/`, porovnání řádek po řádku a tabulka `DIFFERENT` / `NOT_EMULATED` s důvody. U dvou desek `runTwo`, `chipRuns`, `compare` a tabulka `ALLOWED`.

## 4. Dvě desky

**Proč:** jedna deska nestačí na periferie mezi čipy (I2C, SPI, USART se skutečnými daty a s jinými hodinami, synchronní příjem, RTS), na vstupy, které jsou na jedné desce vyhrazené nebo zakázané piny, a na probuzení hranou zvenčí. Druhá deska navíc ukáže **rozdíl kusů**: v celém průzkumu se kusy lišily jen v analogu a hodinách (HSI desky A je o 0,13 % rychlejší, LSI se liší o 6,3 %), ne v logice.

**Propojení** (PRUZKUM-PERIFERII oddíl 9; desky tohoto projektu: deska A LinkE `7DBE8F06035B`, deska B `69618F06EEFE`):

| Drát | Deska A | Deska B | K čemu |
|---|---|---|---|
| 1 | G | G | společná zem, zapojit první |
| 2 | PD5 | PD6 | USART: TX A → RX B |
| 3 | PD6 | PD5 | USART: TX B → RX A |
| 4 | PC1 | PC1 | I2C SDA, SPI NSS, RX USART v mapování 3 |
| 5 | PC2 | PC2 | I2C SCL, RTS USART, spoušť ADC |
| 6 | PC5 | PC5 | SPI SCK, CK USART v mapování 3 |
| 7 | PC6 | PC6 | SPI MOSI |
| 8 | PC7 | PC7 | SPI MISO |
| R1, R2 | 5,1 kΩ z PC1 a PC2 na V | – | pull-upy I2C |
| (9) | PC4 | PA1 | jen dočasně: HSE pro desku B (CSS při SYSCLK z HSE) |

- **V desek se nespojuje**, každou napájí její LinkE. Žádný drát na PD1, PD7 ani na volné piny (kromě dočasného drátu 9). Dráty do 15 cm bez sériových rezistorů (rezistor s kapacitou pinu zpozdí hrany o takt a víc).
- **Pravidlo budičů: na každé síti budí nejvýš jeden čip.** I2C jen open-drain; TX, MOSI, SCK, NSS jen strana, která je v dané části master nebo vysílač; MISO jen vybraný slave. Dokud se sondy nedohodnou, kdo je kdo, drží oba čipy propojené piny jako vstupy. Starší sondy, které vyhrazené piny nebudí, jsou bezpečné.
- **Pull-upy:** vnější 5,1 kΩ na PC1 a PC2 přetlačí vnitřní pull-down; proto se break TIM1 na PC2 měřil slabým pullem ještě **před** propojením (P1).
- **Vypínání jedné desky:** druhá musí mít propojené piny jako vstupy, jinak by ji napájela přes ochranné diody pinů; jinak vypínat obě.
- **Krok 0, kontrola zapojení:** `firmware/probe_wires` na obou deskách naráz (`bench.py --prefix WIRES`): 30 fází, jen slabé pully, obě úrovně a oba směry každého drátu, pull-upy se poznají. Při chybě se neměří dál.
- **Čas mezi deskami se měří vždy na jedné desce:** obě hrany (vlastní i protějšku) zachytí časovač téže desky. Protějšek místo periferie dělá hrany programem po krocích jednoho taktu (bit-bang), tím se oddělí zpoždění periferie od chyby vzorkování; potom teprve periferie proti periferii.
- **V emulátoru** dostane test stejný poměr hodin jako desky (`helpers/twoboard.ts`, `HSI`). Testy dvou desek jsou pomalé (oddíl 5).

## 5. Pasti

Sebrané z [PROGRAMATOR.md](PROGRAMATOR.md), [PREDANI.md](PREDANI.md) („Pasti“ jednotlivých bodů), U2A-, U3-, U4-nálezů a poučení v [PRUZKUM-PERIFERII.md](PRUZKUM-PERIFERII.md).

**Programátor (WCH-LinkE, `minichlink`):**

- **Bez volby `-l <sériové číslo>` vezme `minichlink` první programátor, a to může být cizí deska.** Vždy vybírat číslem (`-l`, `MINICHLINK_LINKE_SERIAL`, `emu calibrate --programmer`).
- Každé spuštění `minichlink` (i `-T` a `-i`) čip restartuje a sondu spustí znovu. Sonda, která mění trvalý stav, musí poznat, že už skončila (značka ve flash, kterou smaže jen nahrání celého obrazu 16 KB), a na konci má na desce zůstat neškodný firmware. Odhalil to test: po kontrolním `-i` běžela sonda FLASH znovu a `USER` zůstal půl hodiny 0xD5.
- `minichlink` neumí nahrát ELF (zapíše ho jako surová data): obraz převést `objcopy -O binary`.
- Terminál `-T` ukončovat čistě, jinak se další příkaz (třeba vypnutí napájení) tiše neprovede. Dva procesy `minichlink` nad jedním programátorem si spojení rozbijí.
- Po standby, po sérii krátkých resetů od watchdogu a při HCLK pod asi 1 MHz uprostřed výpisu terminál přestane číst nebo opakuje poslední znaky. Výsledky nechat v SRAM (nebo flash) a vypsat je až nově připojenému terminálu; před zastavením hodin počkat na `DebugPrintfBufferFree()` a 20 ms, po něm asi 0,5 s.
- Záchrana čipu, který neodpovídá: `minichlink -ktf`, 4 s, `minichlink -k3` a hned nahrát jiný firmware. Do firmwaru se spánkem nebo krátkým watchdogem dát na začátek prodlevu několika sekund.
- Připojení nastaví `DBGMCU_CR` na 0x300 a ladicí modul zůstane zapnutý: chování „jako v provozu“ ověřovat až po vypnutí napájení.
- Zastavení jádra bez restartu (`-kr`, `-e` za `-h`) s firmwarem, který čte periferie, čip restartovalo nebo nechalo stát: co běží při zastaveném jádře (E4) se změřit nepodařilo.

**Option bytes a zakázané piny:**

- `RDPR` a `WRPR` nikdy neměnit (zapnutí ochrany čtení smaže flash). `USER` měnit jen se svolením a vrátit na tovární 0xF5; kontrola `minichlink -i` (0af5/5aa5).
- `SWCFG` = 100 by programátor ztratil čip; `LDOTRIM` a bit 15 `EXTEN_CTR` (zámek do vypnutí napájení) jsou zakázané. Zápis bajtu do neznámého registru se na CH32V003 rozkopíruje do celého slova a může trefit zakázaný bit: předběžná sonda RCC tak na pár µs nastavila `LDOTRIM`. Registry s takovými bity psát jen po slovech.
- PD1 (SWIO) a PD7 (NRST, tovární `USER` ho drží jako reset) nikdy nebudit. Spoušť ADC na PD1 hýbe ladicím výpisem.

**Čip:**

- **`wfi` s čekající žádostí zasekne čip:** přerušení v okně 5 taktů HCLK kolem usnutí jádro už neprobudí, jen reset (měřeno na obou deskách); se `SLEEPONEXIT` je oknem celá obsluha. S `MIE` = 0 `wfi` neprobudí nic. Proto `wfi` bez usnutí nejde bezpečně měřit (`exec.wfi.c32` zůstal neměřený) a případy, které mohou čip zaseknout, patří do vlastní fáze s IWDG, výsledky do SRAM a vypsat po resetu.
- Standby má stejné okno při usnutí a druhé asi 30 µs potom. IWDG jako pojistka potřebuje `0xAAAA` před `0xCCCC`, jinak čeká 4096 dílků.
- Programování flash: program v SRAM, který sáhne na flash do 1 µs po `BSY` = 0, nebo vymazání `FTER` během mazání zasekne čip do resetu; programátor se pak nepřipojí (`-ktf`, 4 s, `-k3`). `PER` trvá 50 ms: kratší meze čekání ho vydávají za zaseknutí.
- `SLEEPDEEP` bez `PDDS` čip resetuje bez příznaku; stačí zapomenout `PWREN`. Sonda musí umět ohlásit reset bez příznaku v `RSTSCKR`.
- **`mtvec` nemá bity 9:2:** smyčka s výjimkami (benchmark, sonda) potřebuje obsluhu zarovnanou na 1 KB, jinak skočí na 0 a nekončí (A-021).
- Jádro V2A nemá `mul`: hash v sondě bez násobení, softwarové násobení ji zpomalí desetkrát.
- Plovoucí pin drží náboj; PC0 na obou deskách něco stahuje k zemi. Vstupy na vyhrazených pinech držet slabým pullem (plovoucí PC1 a PC6 dávaly nahodilé příznaky).
- Čtení `CHxCVR` maže příznak: nejdřív příznak, pak hodnotu. Příprava případu sama spouští převody a události (`UG`, přemapování): po ní počkat a příznaky smazat až potom. Případ po případu resetovat i periferie, na které se zrovna nedíváš (zapomenutý `MODF` zkazil první měření NSS).
- Periferie s vlastními hodinami (ADC): nejdřív najít jejich fázi a sled na ni zarovnat, jinak jsou výsledky náhodné o celou periodu. Doby v doméně LSI počítat hranami LSI na TIM1 (`TIM1_IREMAP`), ne v taktech.

**Měření a testy:**

- **Etapa 4 a `--timeout`:** etapa 4 vypisuje přes ladicí drát 1300 řádků, na zatíženém stroji (souběžné testy) až 7 minut místo 2; výchozí `--timeout` 3 minuty nestačí, použít `--timeout 8m`. První pokus závěrečného měření tak spadl.
- **Souběžné testy zpomalí výpis** přes ladicí drát i dobu testů: při měření nepouštět testy.
- **Testy dvou desek jsou pomalé:** I2C část 1 asi 26 minut, USART asi 11 minut (záchyt časovačem na sdílených sítích nutí plánovač do kroků po taktu), standby E3 asi 4 minuty; jedna deska: FLASH asi 4 minuty, PWR asi 5, jádro asi 2.
- `emu calibrate --runs 2` ukládá sloučenou tabulku pod jménem bez UID: druhá deska ve stejné složce ji přepíše (po každé desce přejmenovat). Protokoly na nejvyšší úrovni `calibration/` porovnává validační test: rozpracované měření patří do podsložky.
- Výsledek horké smyčky kolísá mezi běhy až o 25 %: rychlost porovnávat jen jako nejlepší z několika běhů střídavě; benchmark měřit i s `LATENCY` 1.

## 6. Proč nestačí ch32fun a TRM

- **ch32fun ukazuje, co funguje, ne krajní případy ani časování.** Příklady používají periferie v běžném pořadí a s běžnými hodnotami. Co se stane při zápisu za běhu, při souběhu dvou událostí, při zápisu bajtu, po resetu periferie nebo v taktu hrany, z nich nevyčteš. Navíc **příklady samy narážejí na chování čipu, které TRM nepopisuje**: `iwdg` spouští IWDG klíčem `0xCCCC` bez `0xAAAA` a čítač pak začne od 0xFFF, ne od `RLDR` (Q-036 bod 6); `standby_btn` nezapíná hodiny PWR a zápis do PWR se bez nich ztratí (Q-036 bod 10); `adc_injection` kalibruje s `CALVOL` = 00 a všechny výsledky pak vyjdou asi o 100 kódů nižší (Q-032 bod 11).
- **Co ch32fun nepoužívá, nemusí ještě nefungovat.** Příklady ch32fun nepoužívají PEC, `POS` ani `LAST` u I2C (P24, PRUZKUM-PERIFERII oddíl 9); emulátor je proto jen hlásil varováním. Kód převzatý ze STM32F1 nebo z knihovny WCH je ale používá a měření ukázalo, že na čipu fungují (PEC slave vysílače chybně, Q-038 bod 7). Totéž `LSBFIRST` u SPI: TRM bit vede jako vyhrazený a píše „jen MSB první“, ch32fun ho definuje a čip ho drží a posílá LSB první (Q-038 bod 8).
- **TRM místy popisuje, co čip nemá nebo nedělá:** zámek `LCKR`, který na čipu není (Q-033 bod 1), vstupní filtr I2C, který není (Q-038 bod 6), registr `RTR`, který na 0x20 není (Q-038 bod 5), a chybu sběrnice u flash, která nepřijde (Q-035 bod 1). Reset hodnoty v seznamech registrů se místy liší od čipu (`ATRLR`, `GPIOA_CFGLR`, `AHBPCENR`, `EXTEN_CTR`, `WDHTR`, `CALVOL`).
- **Čísla taktů je nutné změřit:** tabulka časování měla před M16 řadu hodnot jako odhad (`ctrl.trap` 1, změřeno 4; `data.ahb.load` 2, změřeno 1; [TIMING.md](TIMING.md) „Závěrečné měření 2026-12-19“), a že se čip z `wfi` probouzí jen na mřížce 1050 a 603 taktů HSI, není popsané nikde, kde jsme hledali ([PROGRAMATOR.md](PROGRAMATOR.md)). Hodnoty, které zveřejnili jiní (`fetch.flash.word.l1` 2, `exec.alu.c16` 1, `data.apb.store` 1), měření potvrdilo; `fetch.depth` 2 zůstal nerozhodnutý (čip vychází nepravidelně).
- **Kde zdroje mlčí, emulátor dřív domýšlel podle STM32F1.** Soupis otázek (1.1) tato místa vyjmenovává právě proto, aby se z domněnek stala měření; část se potvrdila (oddíly „Potvrzené TRM proti dřívějšímu emulátoru“ v Q-032 až Q-036), část ne (body Q-030 až Q-038).

## 7. Zobecnění na další čip (např. CH32V006)

### 7.1 Co se dá použít beze změny

- **Postup** (oddíly 1 a 2): soupis, rozlišující sonda, dvě desky po dvou bězích, test řádek po řádku, jedna dávka oprav, Q-0xx s rozpory, rozhodnutí o struktuře modelu s rychlostí.
- **`emu calibrate`** a import: pro díly CH32V00x existuje obraz etapy 1 (`calibration-v00x.elf`), tabulka se vybírá podle dílu ([CALIBRATION.md](CALIBRATION.md) „Uživatelé a jiné díly“).
- **Test a pomocníci:** struktura `*-chip.test.ts`, tabulky výjimek, `helpers/twoboard.ts` (`compare`, pravidla), `helpers/firmwareUtil.ts`.
- **Sondy jako šablona**: soupisy otázek v PRUZKUM-PERIFERII jsou z velké části otázky na blok periferie, ne na CH32V003; RM CH32V00x má podle [V00X.md](V00X.md) u USART1, I2C, SPI, DMA, EXTI, IWDG, WWDG registry jako V003.

### 7.2 Co upravit

- **Registry a mapa podle [V00X.md](V00X.md):** jiné reset hodnoty (`RCC_CTLR`, `RCC_HBPCENR`, `PWR_CTLR`), `AFIO_PCFR1` na offsetu 0x0C místo 0x04, kód portu B v `EXTICR`, flash stránka 256 B a `LATENCY` do 2, `FLASH_WPR` po 2 KB, ADC 12 bitů bez `DLYR` a kalibrace, TIM2 s `DTCR`, nové periferie (GPIOB, USART2, TIM3, OPA/CMP, TKEY) a přerušení 39 a 40. Sondy, které píšou do těchto registrů, přeložit s hlavičkou `ch32x00xhw.h`.
- **Jádro V2C:** má `mul` (Zmmul), třetí latenci flash; kalibrace časování V2C (cena `mul`, `LATENCY` 2) čeká na čip.
- **Pevné hodnoty desek a CH32V003 v nástrojích:** `Makefile` sond má `TARGET_MCU?=CH32V003`; `bench.py` doplňuje a omezuje obraz na 16 KB; startovací kódy sond berou posledních 192 bajtů 2KB SRAM (`0x20000740`); `twoboard.sh` a `helpers/twoboard.ts` mají sériová čísla LinkE, UID a HSI desek tohoto projektu; `link.h` určuje roli podle `UNIID1` 0xe8f1abcd; seznam volných a vyhrazených pinů je pro TSSOP20 CH32V003 a toto propojení.
- **Piny pro propojení** podle pouzdra (V00X.md oddíl 4: sdružené vývody, reset na PD7, PA7 nebo PC5, `SWCLK` = PB3 u V005–V007).

### 7.3 Jak se chování liší podle čipu v kódu dnes

| Mechanismus | Kde | Co dělá |
|---|---|---|
| **Popis čipu** | `packages/core/src/chips/*.chip.json`, schéma `chips/chip.ts` ([CHIPS.md](CHIPS.md)) | všechny adresy, paměti, přerušení, piny, periferie a jejich mapování; `Machine` se z něj sestaví |
| **`core.measured`** | jen `ch32v003.chip.json` | pojmenované vlastnosti jádra změřené na čipu (`mcauseMask`, `dpcMask`, `resetKeepsTrapCsrs`, `nmiUnmaskable`, `trapSetsEvent`, `lockup`, `fetchAnywhere`, `busFaults`, `hpeWrap`, `hpeEabi`, `pficOnlyListed`, `vtfIdMask`, `vtfAddrMask`, `vtfSameIdOr`, `irqDisableLinger` …); chybí-li položka, jádro se chová podle manuálu (CH32V00x) |
| **`core.timingRules`** | oba popisy | čtyři přepínače pravidel časování Q1 až Q4 (`busData`, `redirectWait`, `handlerFirstWord`, `trapAsInterrupt`); CH32V003 zapnuté, CH32V00x vypnuté |
| **`params.*` periferie** | popis čipu | čísla a přepínače jedné instance, např. `params.syncRx` (synchronní příjem USART jako čip, jen CH32V003), `opa`, počet kanálů DMA, bity ADC |
| **`variant` periferie** | popis čipu | `v003` / `v00x` (a `advanced`, `general` u časovačů); vybírá chování uvnitř typu |
| **Přepínače vyhodnocené při sestavení stroje** | `machine.ts`, konstruktory periferií | `variant`, `params` a `core.*` se čtou jednou v konstruktoru (např. `d.variant === 'v00x' ? new SysTickV00x(…) : new SysTick(…)`, `this.v00x = def.variant === 'v00x'`), v horké smyčce se nic nevyhodnocuje |
| **Oddělené modely** | `peripherals/adc-v00x.ts`, `flashreg-v00x.ts`, `pwr-v00x.ts`, `watchdog-v00x.ts`, `SysTickV00x` | celý starý (neměřený) model pro CH32V00x vedle nového změřeného |
| **Generovaná horká smyčka podle pravidel jádra** | šablona `cpu/dispatch.template.txt`, značky `//@isa:` a `//@rule:<pravidlo>`, `//@rule:!<pravidlo>`, bloky `//@rule-begin:` / `//@rule-end:`; generátor `scripts/gen-dispatch.mjs` | jedna dvojice funkcí na jádro; čipy se stejným jádrem musí mít stejná pravidla (`cpuDispatchCal.ts` pro V2A, `cpuDispatchCalV2C.ts` pro V2C) |
| **Tabulka časování podle dílu** | `timing/tables/ch32v003.timing.json`, `ch32v00x.timing.json`; pole `timingTable` popisu; `timing.table` v `board.json`, `--timing-table` v CLI | čísla modelu; uživatel si může změřit vlastní |

### 7.4 Slabina: `variant: 'v00x'`

Přepínač `variant` dnes znamená dvě různé věci a jedna z nich není chování, ale stav znalostí:

- u RCC, FLASH, AFIO, ADC, PWR, IWDG, WWDG a EXTEN **„podle RM CH32V00x“**: skutečné rozdíly rodiny (rozložení registrů, reset hodnoty, `LATENCY` do 2, ochrana po 2 KB);
- u GPIO a EXTI (a v praxi i u všeho, co se na CH32V003 v M16 přestavělo) **„model z doby před měřením CH32V003“** ([CHIPS.md](CHIPS.md), oddíl Periferie). Oddělené soubory `*-v00x.ts` jsou celé staré modely, ne popis rozdílů.

Navíc se `v00x` čte i mimo vlastní periferii: SPI rozhoduje o změřeném chování pinů (klidové úrovně, NSS mastera) podle `afio.v00x`, DMA podle `variant !== 'v00x'` rozhoduje, že ve spánku stojí. V kódu jádra a periferií je kolem 70 takových míst ve 20 souborech (`grep -rn "\.v00x\b" packages/core/src`).

**Důsledek:** až se změří CH32V006, nepůjde jen „přepnout variantu“. Přepnutí na `v003` by přineslo naráz všech zhruba devadesát změřených vlastností CH32V003, včetně těch, ve kterých se CH32V006 může chovat podle RM nebo jinak; ponechání `v00x` nechá i to, co se na CH32V006 změří stejně jako na CH32V003, v neměřeném modelu. Přepínač neříká, *které* chování platí, jen *že CH32V00x neměřil nikdo*.

**Návrh (jen návrh, kód se v U5 nemění):**

1. `variant` nechat jen pro rozdíly rodiny podle RM (rozložení registrů, reset hodnoty, počty), tj. to, co se dá doložit dokumentací.
2. Změřené chování periferií rozložit na **pojmenované přepínače** podle vzoru `core.measured`, po periferiích (např. `gpio.measured.byteWriteReplicates`, `dma.measured.stopsInSleep`, `exti.measured.swievrLevel`, `spi.measured.nssIdleHigh`), každý s odkazem na bod Q-0xx a sondu. CH32V003 je má zapnuté, CH32V00x vypnuté, dokud je měření nezapne po jednom.
3. Oddělené modely `*-v00x.ts` postupně sloučit do jednoho modelu s přepínači; kde se starý a nový model liší celou strukturou (ADC, FLASH), nechat dva modely, ale výběr podle pojmenované vlastnosti, ne podle `v00x`.
4. Test, který hlídá, že každý přepínač má `ref` a že popis čipu bez měření nemá zapnutý žádný změřený přepínač (obdoba testu značek pravidel v `chips.test.ts`).

Přepínače se vyhodnocují při sestavení stroje jako dnes, horká smyčka se tím nezpomalí; u časování jádra už tento tvar existuje (`core.timingRules`).

### 7.5 Doporučený postup pro CH32V006

1. Popis čipu a rozdíly rodiny podle RM (je hotové, [V00X.md](V00X.md)); rozložit `variant` podle 7.4 dřív, než se začne přenášet chování.
2. Etapa 1 kalibrace (`emu calibrate --part CH32V006…`) na dvou kusech: první obraz o jádru V2C a flash s `LATENCY` 2.
3. Soupisy otázek převzít z PRUZKUM-PERIFERII a doplnit o rozdíly z V00X.md a o nové periferie; u každého bodu Q-030 až Q-038 se zeptat, jestli platí i pro V006 (sonda je na to hotová, stačí ji přeložit pro V006).
4. Upravit nástroje podle 7.2 (velikost flash a SRAM v `bench.py` a ve startovacích kódech, UID a sériová čísla nových desek).
5. Dál jako v oddílech 1 a 2; přenášet jen změřené, jen pro CH32V006.

## 8. Rozpočet

Časy jsou podle commitů (čas zápisu, ne odpracované hodiny; mezi soupisem a měřením se čekalo na schválení zadavatele) a podle dokumentů.

| Krok | Kalendář | Čas od schválení soupisu do výsledků | Poznámka |
|---|---|---|---|
| První měření etap 1 a 2, spánek, programátor | 2026-12-12 odpoledne a večer | – | dva kusy, mřížka probuzení, zaseknutí při usínání ([PROGRAMATOR.md](PROGRAMATOR.md)) |
| Analýza Q-024, model J1–J5 | 2026-12-13 dopoledne | – | |
| Etapa 4 (U2A), `dma_probe` | 2026-12-13 odpoledne a večer | – | deska A |
| TIM1, TIM2 | 2026-12-14 večer až 2026-12-16 | asi 2 h | první sonda, vznik sekvencí v SRAM |
| USART1 | 2026-12-16 | asi 2 h | sonda měřená dvakrát (hrubší krok) |
| ADC | 2026-12-16 | asi 1 h | |
| GPIO, AFIO, EXTI | 2026-12-16 | asi 1 h | |
| RCC, SysTick, MCO | 2026-12-16 | asi 1,5 h | jedna nehoda s `LDOTRIM` |
| FLASH, option bytes | 2026-12-17 | asi 3,5 až 4 h | zaseknutí, opakované běhy po nehodě s option bytes |
| PWR, standby, watchdogy | 2026-12-17 | asi 2,5 h | + oprava zkracování historií večer |
| Jádro, výjimky, ladicí modul | 2026-12-17 večer až 2026-12-18 ráno | asi 2 h | E4 nezměřené |
| I2C1, SPI1, USART mezi deskami | 2026-12-18 | asi 8 h (od soupisu 12 h) | zapojení drátů zadavatelem, kontrola zapojení, nejpomalejší testy; synchronní příjem USART dořešen 2026-12-19 ráno |
| Závěrečné měření (U3) | 2026-12-19 dopoledne | asi 1,5 h | samotné měření 16 a 17 minut na desku |
| Model časování (U4) | 2026-12-19 odpoledne až 2026-12-20 | asi 3 h, večer zrychlení horké smyčky, po druhém rozhodnutí asi 3,5 h | benchmarky, přepočet výjimek, úplné kontroly |

**Objem:** sondy a jejich společné části asi 10 900 řádků C a assembleru (`firmware/probe_*`, `firmware/probe_common`), testy čip proti emulátoru asi 1 500 řádků; kód emulátoru od začátku průzkumu do tagu `m16` +9 477 / −2 616 řádků, dokumentace +3 661. Verze stavu čipu se v průzkumu zvedly z 5 na 15 a formátu relace z 8 na 19 (každá dávka jedna verze).

**Nejdražší bylo:**

1. **Dvě desky** (bod 9): zapojení, pravidlo budičů, sondy s rolemi a handshake, testy desítky minut (záchyt časovačem na sdílených sítích).
2. **Struktura modelu časování** (U3, U4): rozbor 629 neshod, prototypy s měřením rychlosti, implementace, zrychlení horké smyčky a dvě kola rozhodnutí.
3. **Periferie, které mohou čip zaseknout nebo mění trvalý stav** (FLASH, PWR): fáze s IWDG, výsledky přes reset, značky proti opakovanému běhu, nehody s option bytes.

**Co by šlo levněji:**

- **Sondy psát hned s periferií**, ne až po dokončení emulátoru. Model periferie se v M16 u TIM, USART, ADC, GPIO, RCC, FLASH, PWR, jádra, I2C a SPI přestavoval podruhé (u ADC, FLASH a PWR vznikl nový model a starý zůstal pro CH32V00x). Sonda napsaná se soupisem otázek už při návrhu by z dohadů podle STM32F1 udělala měření dřív, než na nich vyrostl kód.
- **Systematicky od začátku:** rozdíly nalezené náhodou stály každý vlastní kolo sondy, testů, verzí formátů a sloučení; teprve průzkum po periferiích je našel naráz.
- **Dvě desky propojit hned**, i pro periferie na jedné desce: část otázek (RTS, synchronní příjem, analogový režim na vstupech) se kvůli tomu odkládala a měřila zvlášť.
- **Nejdřív v emulátoru, krátké pokusy, pak konečná sonda** (1.2): chyby sondy se tak najdou bez desky.
- **Nemít v nástrojích pevné hodnoty jedné desky** (7.2): pro další čip je to první práce.
