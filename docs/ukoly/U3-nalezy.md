# U3: závěrečné měření M16, nálezy a podklady k rozhodnutí (2026-12-19)

Zadání: [U3-dve-desky.md](U3-dve-desky.md) (schváleno 2026-12-19, P26 až P29 a). Model ani tabulka časování se **neměnily** (ZADANI.md §5.11.4); změny přijdou v U4 podle rozhodnutí o Q1 až Q8 níže. Nic není sloučené do `f10`.

## Shrnutí

- **Měření:** etapy 1 až 4 na obou deskách, po dvou bězích, jediným příkazem `pnpm emu calibrate --part CH32V003F4P6 --programmer <S> --runs 2` (Linux, skutečný čip, Q-022). Protokoly: `calibration/2026-12-19/final/`.
- **Kusy a běhy:** každý běh má 2054 měření. **Všechny čtyři běhy (A1, A2, B1, B2) mají stejný medián ve všech 2054 měřeních** a stejné jsou i se staršími protokoly z 2026-12-12 (dva kusy) a 2026-12-13 (deska A) ve všech společných případech, až na medián `IRQ.TICK.WFI` (probuzení ze spánku, o 1 takt). Mezi kusy ani mezi běhy se tedy nic neliší a `tolerance` z toho nevzniká; rozptyl je jen uvnitř jednoho běhu (oddíl 2).
- **Validace:** `--merge` ze čtyř běhů dává `"valid": false` (očekávané). Emulátor s tabulkou reprodukuje **1425 z 2054** měření. Nesoulad struktury hlásí import jediný: `irq.hpe.pop` vychází z obsluhy ve flash 8 a v SRAM 7 (to je Q1).
- **Tabulka:** 36 parametrů, které import odvozuje, vyšlo stejně jako v dodávané tabulce. Z parametrů etapy 4, které se odvozují ručně, se liší `data.ahb.load` (čip 1, tabulka 2), `ctrl.trap` (4 / 1), `exec.ecall.*` (0 / 1) a `dma.cpu.stall` (0 / 1); `fetch.depth` zůstává nerozhodnutý. Srovnání je v [../TIMING.md](../TIMING.md), oddíl „Závěrečné měření 2026-12-19“.
- **`emu calibrate` na čipu:** prošel celý postup (nahrání, terminál, protokoly, validace, zpráva). Jedna chyba: `--timeout 3m`, jak ho uvádí nápověda i `CALIBRATION.md`, parser odmítal (uměl jen `s`); opraveno.

### Q1 až Q8 v kostce

**Rozhodnutí zadavatele 2026-12-19: „Udělej Q1 až Q8 podle doporučení.“** Platí doporučení níže beze změny; provede je U4 ([U4-model-casovani.md](U4-model-casovani.md)).

| # | Oč jde (jednou větou) | Vysvětlí | Doporučení |
|---|---|---|---|
| Q1 | Čtení nebo zápis dat do paměti, ze které běží kód, zdrží čip jen tehdy, když fetch ten takt potřebuje; model přičte takt vždy. | 104 měření etap 1 až 4, nesoulad `irq.hpe.pop`; s Q3 řádky sond o přerušeních | **(a) přepsat** na obsazení sběrnice |
| Q2 | 16bitový skok na adrese 4k + 2, na který se došlo sekvenčně, stojí ve flash s `LATENCY` 1 o takt víc. | 36 měření (i zbytek `ALU.C32.MISALIGNED` z etapy 1) | **(a)**, ale až s Q1 a jen pokud z Q1 nevyjde sám |
| Q3 | Během vstupu do přerušení čip načte jen první slovo obsluhy, model dvě. | 5 měření etapy 4; s Q1 13 řádků sond (přerušení proti instrukcím) | **(a)** omezit předvýběr při vstupu |
| Q4 | Vstup do výjimky stojí 4 takty a čtení tabulky vektorů další 4, model 1 a 0. | 4 měření etapy 4 | **(a)** výjimky jako přerušení, `exec.ecall.*` z tabulky vypustit |
| Q5 | `SWIEVR` jde přes synchronizátor. | – | **hotovo** 2026-12-16 (a); zbytek (b) patří ke Q1 |
| Q6 | Přenos DMA nezdrží CPU, ani když kód běží ze SRAM. | 1 měření etapy 3, řádek `dma.sram` | **(a)** `dma.cpu.stall` = 0, parametr ponechat |
| Q7 | DMA na čipu začíná přenos později a `TCIF` hlásí později, než model. | 23 měření etap 3 a 4, 5 řádků sond | **(a)** nové parametry začátku a konce přenosu |
| Q8 | Vstup z flash do SRAM stojí jinak podle první instrukce cíle a hloubka předvýběru vychází nepravidelně. | 411 měření (celé případy v `.RAM` o takt, ve 24 MHz o dva) | **rozhodnout s Q1**: `fetch.sram.enter` 2 → 1 jen daty, hloubku nechat |

Navíc: **probuzení ze standby hranou** (`wake.standby`) doporučuji nemodelovat a dát mu `tolerance` (oddíl 5.9), **protokoly z 2026-12-12** nepřesouvat, nahradit je závěrečnými (oddíl 5.10).

## 1. Měření

| Deska | LinkE | UID | Protokoly v `calibration/2026-12-19/final/` | Trvání |
|---|---|---|---|---|
| A | `7DBE8F06035B` | `e8f1abcd-5331be73` | `2026-12-19-e8f1abcd5331be73ffffffff-run1.log`, `-run2.log`, `-merged-2.timing.json`, `-report.txt` | 16 min (10:11 až 10:27) |
| B | `69618F06EEFE` | `db0dabcd-454dbe73` | `2026-12-19-db0dabcd454dbe73ffffffff-run1.log`, `-run2.log`, `-merged-2.timing.json`, `-report.txt` | 17 min (10:29 až 10:46) |
| obě | – | – | `2026-12-19-merged-4.timing.json`, `2026-12-19-merged-4-report.txt` (`--merge` ze čtyř běhů) | – |

- Zapojení podle oddílu 9 průzkumu (dráty 1 až 8, pull-upy na PC1 a PC2 desky A). Etapy 1 až 4 budí jen PD0 (ověřeno ve zdrojích: `GPIOD->CFGLR` bity 0 až 3 a `BSHR` bit 0 v `firmware/calibration2`; etapy 1, 3 a 4 jen čtou `GPIOD->INDR` a zapisují 0 do `BSHR`), PD0 na žádný drát nevede.
- Během měření jedné desky měla druhá `printf_probe` (zpětně přečtený a porovnaný před měřením desky A i desky B). Napájení se nevypínalo, option bytes se neměnily. Na konci mají obě desky znovu `printf_probe` (zpětně přečtený) a tovární option bytes (`USER/RDPR` 0af5/5aa5, `minichlink -i`): `calibration/2026-12-19/final/options.txt`.
- `emu calibrate` ukládá sloučenou tabulku obou desek pod stejným jménem (`2026-12-19-merged-2.timing.json`); po každé desce jsem ji přejmenoval na `…-<UID>-merged-2.timing.json` a zprávu příkazu uložil do `…-report.txt`.
- **Nehody:**
  1. První pokus na desce A (10:03) skončil v etapě 4 prvního běhu chybou „did not finish in 180 s“: výpis 1300 řádků přes ladicí drát trval při zatíženém stroji (souběžně běžely testy `core`) asi 6,5 minuty místo 2. Protokol nevznikl (`emu calibrate` zapisuje až celý běh). Po něm `minichlink -i`: čip odpovídá, option bytes tovární.
  2. Druhý pokus s `--timeout 8m` parser odmítl („"8m" is not a time“), přestože nápověda uvádí `--timeout 3m` a `CALIBRATION.md` `5m`. Třetí pokus s `--timeout 480s` prošel. Chyba je opravená (`apps/cli/src/duration.ts`, jednotka `m`, test v `cli.test.ts`).

## 2. Srovnání kusů a běhů

Medián (`med`) každého měření (případ, konfigurace, `n`); `A1` = deska A běh 1 atd. Starší protokoly mají jiné verze firmwaru jen u etapy 2 (2026-12-12: 2.0.1, desku B ještě 2.1.0 zvlášť) a etapy 3 (3.0.0); kód případů, které mají společné, je stejný (`CALIBRATION.md`).

| Etapa (fw) | Měření v běhu | A1 = A2 = B1 = B2 | 2026-12-12 (A, B, oba běhy) | 2026-12-13 (A, oba běhy) |
|---|---|---|---|---|
| 1 (1.0.2) | 645 | všech 645 | všech 645 stejně | – |
| 2 (2.1.0) | 35 | všech 35 | 2.0.1: 34 z 35 stejně, `IRQ.TICK.WFI` 2776 proti 2775; 2.1.0 (deska B): 35 z 35 | – |
| 3 (3.1.0) | 19 | všech 19 | 3.0.0: všech 11 společných stejně | všech 19 |
| 4 (4.0.0) | 1355 | všech 1355 | – | všech 1355 |
| **celkem** | **2054** | **2054** | | |

- **Rozdíl mezi běhy a kusy:** žádný v mediánu. V minimu a maximu se liší jen `IRQ.TICK.WFI` (probuzení z `wfi` SysTickem): A1 2771–2781, A2 2771–2783, B1 2771–2783, B2 2771–2781. Je to rozptyl mřížky probuzení (`wake.*` mají `tolerance` 1 až 2 už dnes).
- **Rozptyl uvnitř běhu** (min ≠ max, stejný ve všech čtyřech bězích): `IRQ.PHASE.*` a `IRQ.TICK.RUN` 12–14 (fáze rozpracované instrukce, `irq.entry.base` má `tolerance` 1), `IRQ.TICK.WFI` (viz výše), `C5.TS.P2M.TCIRQ` 23–25 (zpoždění DMA, Q7). Nic dalšího.
- **Podklad pro `tolerance`:** dvě desky a čtyři běhy nedávají žádný rozdíl, který by se dal uložit jako `tolerance` parametru. Dnešní `tolerance` (`irq.*` 1, `wake.*` 1 až 2, `wake.standby` 20, `sync.*` 1) pochází z rozptylu uvnitř měření a zůstává.
- **`HWCHECK`** (122 řádků v běhu): mezi kusy a běhy se liší jen to, co se lišit má: `dpc` (ukazuje, kde programátor zastavil jádro), zbytky v registrech a otisk SRAM v `HWCHECK.RESET_STATE` (x4, x6, x7, x13 a `ramsum` podle kusu a startu) a `RCC_CTLR` (pole `HSICAL` je kalibrace kusu: A 0x5883, B 0x4283). Emulátor se od čipu liší v osmi řádcích téhož druhu (zpráva `emu calibrate`, `hwcheck: … 8 differ`): `dpc`, `dscratch0/1`, `mscratch` (CSR 0x340), `DBGMCU_CR` (0x7C0 = 0x300 od programátoru, A-011) a dvě slova rámce HPE pod zásobníkem (A-034: čip je nechá být, jsou tam zbytky).

## 3. Validace a nesoulady struktury (`--merge` ze čtyř běhů)

`pnpm emu calibrate --merge <čtyři protokoly> --out calibration/2026-12-19/final`, zpráva v `2026-12-19-merged-4-report.txt`:

- 4 protokoly ze 2 kusů, 2054 měření, rozptyl mezi protokoly: žádný; 36 parametrů z měření, **0 se liší od dodávané tabulky**;
- poznámky importu: `fetch.depth`, `irq.wake`, `wake.*`, `irq.pend.delay`, `sync.gpio.indr` a `dma.cpu.stall` se z protokolu neodvozují (tabulka je ponechává);
- **nesoulad struktury:** `irq.hpe.pop differs between handler in flash (8) and in SRAM (7)` ve všech čtyřech protokolech (Q1: `sw` před `mret` v SRAM);
- **validace:** 1425 z 2054 shodně, 629 jinak; tabulka `"valid": false`.

Rozdělení 629 neshod podle příčiny (emulátor − čip; konfigurace `48/1` = 48 MHz `LATENCY` 1, `24/0` = 24 MHz `LATENCY` 0; `.RAM` / `.FLASH` = kde běží měřený kód):

| Příčina | Případy | Neshod | emulátor − čip |
|---|---|---|---|
| Q1 data vedle fetch | `J2.SW.C16.*`, `J2.JUMP.SW` (`.RAM`); `J2.LWF.*`, `J2.LWF.C16.*`, `J2.JUMP.LWF`, `C3.CLW.FLASH` (`.FLASH` `LATENCY` 1); `LOAD.FLASH.W32.C16` (`48/1.FLASH`); `C4.RT.*.RAM*`, `IRQ.RET.DIRECT.RAM.HPE`, `J3.*.RAM.*.HPE.R`; `C1.SW.SRAM.OUT`, `C1.LW.SRAM.OUT`, `C1.LW.GPIO.OUT` | 104 | +1 na `sw` v SRAM za 16bitovými instrukcemi nebo před skokem, −1 až −16 na iteraci u `lw` z flash |
| Q2 16bitový skok na 4k + 2 | `J1.LOOP.C16.K0/K2`, `J1.JUMP.MIS`, `JALR.CJR.C16`, `JALR.CJALR.C16`, `C1.C16X8.MIS`, `C1.ALU16.OUT` (`.FLASH` `LATENCY` 1), `ALU.C32.MISALIGNED` (etapa 1) | 36 | −1 na skok |
| Q3 vstup do přerušení | `J3.VTF.FLASH.MIS.E`, `J3.TABLE.FLASH.MIS.E`, `J3.VTF.FLASH.ALU1ST.E`, `J3.*.FLASH.MIS.HPE.R` | 5 | −1 až −2 |
| Q4 výjimky | `EXC.*.E` | 4 | −2 (obsluha v SRAM), −5 (tabulka) |
| Q5 zbytek (b) | `J4.*.CNOP.CNT`, `J4.PFIC.NOP.RAM.CNT`, `J4.*.LWF.T` | 8 | −1 instrukce, +1 takt |
| Q6 DMA proti CPU | `DMA.STALL.SRAM.ALU.ON` | 1 | +200 |
| Q7 začátek a konec DMA | `DMA.M2M.*`, `C5.*` | 23 | −14 (`DMA.M2M`), −2 až −8 (`C5`) |
| Q8 vstup do SRAM | `*.RAM` celé případy o takt (`ALU.C16`, `LOAD.FLASH.*`, `LOAD.SYSTICK.*`, `STORE.SYSTICK.W32`, `STORE.SRAM.*` jen část, `SHIFT/UPPER/BRANCH.NT.C16`, `LOAD.DEBUG.W32`), `C1.*.IN`, `C2.CALL.*.IN`, v `24/0.RAM` navíc `S4.EMPTY`, `J1.*`, `J2.*`, `MRET.*`, `FETCH.AFTERJUMP` (+1); `FETCH.AFTERSLOW` (`.FLASH`) | 411 | +1 (48 MHz), +2 (24 MHz `LATENCY` 0), `FETCH.AFTERSLOW` ±1 |
| jen data | `LOAD.AHB.*` (`data.ahb.load` 2 místo 1) | 36 | +1 na čtení |
| rozptyl fáze | `IRQ.PHASE.ALU` (čip 13–14, emulátor 12) | 1 | −2 |

Každá neshoda je započtená jednou: případy Q1 a Q2 jen v konfiguracích, kde jev nastává (kód a data v téže paměti, flash s `LATENCY` 1); tytéž případy v ostatních konfiguracích jsou posunuté o celý případ a patří k Q8. Součet je 629. Úplný seznam neshod vypíše `emu calibrate --merge … --json` (pole `validation.mismatches`).

## 4. Srovnání s tabulkou

V [../TIMING.md](../TIMING.md), oddíl „Závěrečné měření 2026-12-19: srovnání s tabulkou“ (parametr, dosavadní hodnota a zdroj, změřeno, rozdíl, rozptyl). Tabulka se neměnila.

## 5. Rozbor Q1 až Q8 k rozhodnutí

**Rozhodnutí zadavatele 2026-12-19: „Udělej Q1 až Q8 podle doporučení.“** Platí doporučení níže beze změny; provede je U4 ([U4-model-casovani.md](U4-model-casovani.md)).

U každé otázky: data obou desek (deska A = deska B ve všech řádcích, proto jeden sloupec „čip“), co by změna vysvětlila (případy etap, řádky tabulky „Vrátit se při změně časování“ z [U2A-nalezy.md](U2A-nalezy.md) a výjimky `DIFFERENT` v testech `*-chip.test.ts`, které se odvolávají na časování), návrh, dopad na rychlost horké smyčky (**změřený** na prototypu, oddíl 5.11) a na verze formátů. Dnešní verze: tabulka časování formát 2 (`ch32v003` 1.1.0), stav čipu 14, relace 18.

### 5.1 Q1: data vedle fetch jako obsazení sběrnice

**Oč jde:** čtení nebo zápis dat do paměti, ze které zrovna běží kód, zdrží čip jen tehdy, když fetch v tom taktu potřebuje sběrnici; model dnes přičte takt k instrukci vždy (J2).

| Případ (48 MHz) | Čip A = B | Emulátor | Co ukazuje |
|---|---|---|---|
| `J2.SW.C16.K2` / `K4` (kód v SRAM, `sw` + 16bitové `addi`), takty na iteraci | 36 / 52 | 44 / 60 | za 16bitovými instrukcemi, které berou slovo jen každý druhý takt, se zdržení schová |
| `J2.JUMP.SW` (`.RAM`, `sw` hned před skokem), `n` = 8 | 369 | 425 | slovo, které `sw` „ukradne“, by skok stejně zahodil |
| `J2.LWF.K0…K3` (`.FLASH` `LATENCY` 1, `lw` z flash + k × `addi`), `n` = 8 | 312 / 440 / 568 / 696 | 303 / 368 / 440 / 568 | `lw` z flash zastaví předvýběr, každá další 32bitová instrukce zase 2 takty |
| `C3.CLW.FLASH` (`c.lw` z flash), `n` = 2…16 | 18 / 22 / 25 / 39 / 67 | o 1 méně | totéž u poslední instrukce bloku |
| `C4.RT.SW.RAM.HPE.T`, `C4.RT.LWSW.RAM.HPE.T` | 35, 37 | 36, 38 | `sw` před `mret` v SRAM nic nestojí |
| `IRQ.RET.DIRECT.RAM.HPE`, `J3.*.RAM.*.HPE.R` | 18 | 19 | totéž; odtud nesoulad struktury `irq.hpe.pop` 8 / 7 |
| `C1.SW.SRAM.OUT`, `C1.LW.SRAM.OUT`, `C1.LW.GPIO.OUT` | ±1 podle poslední instrukce před návratem z SRAM | | |

- **Vrátit se při změně časování:** `irq.latency` (`probe_tim_a`), `val.irq.latency` (`probe_adc_b`, čip 136, model 135), `stk.*.sr` (`probe_rcc_b`), `race.0` až `race.2` (`probe_pwr_b3`, okno o 2 takty jinde), `c6.on`, `c6.mie`, `c6.irer`, `c6.stie`, `c6.thr`, `c7.3`, `c7.4`, `b6.4`, `b6.5` (`probe_core_*`). Všechny jsou označené „Q1, Q3“: jde o okamžik, kdy jádro přijme přerušení proti běžícím instrukcím a fetch obsluhy. Výjimky v testech: `tim-chip.test.ts` `irq.latency` („CPU timing“), `adc-chip.test.ts` `NOT_EMULATED` `val.irq.latency`, `pwr-chip.test.ts` `race.0` až `race.3` (`GRID`), `core-chip.test.ts` `b6.4`, `b6.5`, `c5.wfi.2`, `c6.*`, `c7.3`, `c7.4` (`TIMING`). Q1 sám tyto řádky nevysvětlí, ale mění fetch, na kterém Q3 stojí; proto je doporučuji dělat spolu.
- **Návrh (a):** zdržení se nepřičte instrukci, ale posune okamžik, kdy předvýběr smí začít číst další slovo: datový přístup do paměti kódu obsadí sběrnici na `data.<oblast>.<druh>.same` taktů od začátku instrukce. Parametry zůstanou čtyři (`data.sram.load.same`, `data.sram.store.same`, `data.flash.load.same.l0/l1`, u V2C `.l2`), mění se jen jejich význam. Pravidlo pro `lw` z flash (b) je tentýž mechanismus: čtení dat z flash obsadí flash na dobu slova.
- **Rychlost (změřeno, prototyp `q1`):** kód ve flash −2 % (32 bit) až −6 % (16 bit, ale mediány stejné), v SRAM 0 až +8 %, smyčka `ecall` −4 %; tedy kolem −3 %, na hranici rozptylu stroje (tabulka v oddílu 5.11). Odpovídá odhadu z analýzy Q-024 (do 3 %). Nová práce v horké smyčce: porovnání při čtení každého slova předvýběrem a zápis okamžiku u přístupu do paměti kódu (místo dnešního násobení).
- **Formáty:** stav předvýběru dostane jedno pole navíc (okamžik, kdy se sběrnice uvolní) → **stav čipu 15, relace 19** (starší snímky se odmítnou srozumitelnou chybou). Tabulka: význam parametrů `*.same` se mění, staré hodnoty by v novém modelu dávaly jiné takty → **formát tabulky 3** (tabulky formátu 2 se odmítnou, `ch32v003` a `ch32v00x` se přepočítají).
- **Doporučení:** **(a)**. Je to jediná změna, která vysvětlí přes sto měření najednou, a je předpokladem pro Q2, Q3 a zbytek Q5.

### 5.2 Q2: 16bitový skok na 4k + 2 ve flash s `LATENCY` 1

**Oč jde:** 16bitový skok, který leží ve druhé polovině slova a na který se došlo sekvenčně, stojí ve flash s `LATENCY` 1 o takt víc; na 4k, v SRAM ani s `LATENCY` 0 ne.

| Případ (`48/1.FLASH`) | Čip | Emulátor |
|---|---|---|
| `J1.LOOP.C16.K0` / `K2` (`c.bnez` na 4k + 2), `n` = 8 | 54 / 70 | 47 / 63 |
| `J1.JUMP.MIS` (`c.j` na 4k + 2 → 32bitový cíl na 4k + 2), `n` = 8 | 74 | 66 |
| `JALR.CJR.C16` (`c.jr` na 4k + 2), `n` = 8 / 64 | 58 / 394 | 50 / 330 |
| `ALU.C32.MISALIGNED` (etapa 1: blok končí `c.jr ra` na 4k + 2), `n` = 8 / 64 | 28 / 140 | 27 / 139 |

- **Vrátit se:** žádný řádek sondy ani výjimka `DIFFERENT` se na Q2 neodvolává; dotýká se jen kalibračních případů. Zbytek `ALU.C32.MISALIGNED` je dnes vyjmenovaný v `calibration-chip.test.ts` (`RESIDUALS`).
- **Návrh (a):** pravděpodobný mechanismus: druhá polovina slova se provádí, když už běží čtení dalšího slova, a přesměrování čeká, až skončí. Po Q1 (předvýběr zná okamžik, kdy je sběrnice volná) jde o jedno porovnání při přesměrování: nový proud začne nejdřív po dokončení rozpracovaného čtení. Bez Q1 by to bylo zvláštní pravidlo (skok na 4k + 2, 16 bitů, flash, `LATENCY` 1), příznak do záznamu dekódované instrukce.
- **Rychlost (změřeno, prototyp `q2`: čekání na rozpracované slovo při každém přesměrování):** beze změny (0 až 1 %, v rozptylu); jedno porovnání při přesměrování.
- **Formáty:** s Q1 nic navíc (stav už nese okamžik příchodu posledního slova). Jako samostatné pravidlo bez nového parametru: nic.
- **Doporučení:** **(a) až po Q1**, nejdřív ověřit, jestli z Q1 nevyjde sám; jinak samostatné pravidlo bez parametru.

### 5.3 Q3: během vstupu do přerušení jen první slovo obsluhy

**Oč jde:** během vstupu do přerušení čip načte jen první slovo obsluhy, druhé až po vstupu; model načte dvě (`fetch.depth`).

| Případ (SW přerušení, `E` = vstup) | Čip | Emulátor |
|---|---|---|
| `J3.VTF.FLASH.MIS.E` (první instrukce obsluhy je 32bitová na 4k + 2: dvě slova) | 12 | 10 |
| `J3.TABLE.FLASH.MIS.E` | 16 | 14 |
| `J3.VTF.FLASH.ALU1ST.E` (`addi`, pak čtení `CNT`) | 12 | 11 |
| `J3.VTF.FLASH.MIS.HPE.R`, `J3.TABLE.FLASH.MIS.HPE.R` (návrat) | 19 | 18 |
| `J3.VTF.FLASH.ALN.E`, `J3.TABLE.FLASH.ALN.E` (jedno slovo) | 10, 14 | 10, 14 |

- **Vrátit se:** stejné řádky jako u Q1 (`irq.latency`, `val.irq.latency`, `stk.*.sr`, `race.*`, `c6.*`, `c7.3`, `c7.4`, `b6.4`, `b6.5`) a výjimky `DIFFERENT` v `tim-chip`, `adc-chip`, `pwr-chip` a `core-chip.test.ts`. `stk.*.sr` (`probe_rcc_b`) k tomu navrhuje posunout žádost SysTicku o takt (s příznakem `CNTIF`) a `irq.pend.delay` o 1 zmenšit; to je jen data, rozhodne se s Q3. Okno zaseknutí (`race.*`, čip 41 až 45 taktů od startu časovače, model 39 až 43, šířka stejná) je součet doby od žádosti k přijetí a doby `wfi`: posune se s touto změnou.
- **Návrh (a):** při vstupu se stav předvýběru připraví tak, že první slovo obsluhy přijde během vstupu (jako dnes) a další se začne číst až po jeho konci. Žádný nový parametr; mimo horkou smyčku (`Cpu.trap`).
- **Rychlost (změřeno, prototyp `q34` spolu s Q4):** beze změny v běžných smyčkách (0 až 2 %), smyčka `ecall` −1 %: změna je mimo horkou smyčku (`Cpu.trap`).
- **Formáty:** stav čipu ani relace se nemění (používá dnešní pole předvýběru), tabulka také ne. Změní se předpovědi (`vectors/emulator-protocol*.log`).
- **Doporučení:** **(a)**, v jednom kroku s Q1; potom znovu projít řádky sond výše (výjimky `DIFFERENT` odstranit, kde se shodnou).

### 5.4 Q4: výjimky

**Oč jde:** vstup do synchronní výjimky (`ecall`, neplatná instrukce) stojí na čipu 4 takty a s tabulkou vektorů dalších 4 (jako u přerušení); model účtuje `ctrl.trap` = 1, tabulku vůbec a `exec.ecall.*` nikdy nepoužije.

| Případ | Čip | Emulátor |
|---|---|---|
| `EXC.ECALL.DIRECT.RAM.E`, `EXC.ILLEGAL.DIRECT.RAM.E` (jednotný vstup, obsluha v SRAM) | 6, 6 | 4, 4 |
| `EXC.ECALL.TABLE.FLASH.E`, `EXC.ILLEGAL.TABLE.FLASH.E` (tabulka ch32fun, obsluha ve flash) | 10, 10 | 5, 5 |
| návraty `*.R` | 12 / 14 | 12 / 14 |

- **Vrátit se:** žádný řádek sond; `b6.4`, `b6.5` (`core-chip.test.ts`, SWI a `ecall` naráz) jsou o pořadí přijetí, ne o ceně výjimky (Q1, Q3).
- **Návrh (a):** výjimka jako přerušení: `ctrl.trap` = 4, s tabulkou adres navíc `irq.entry.vector.abs`, fetch obsluhy souběžně se vstupem (první slovo se schová, Q3). `exec.ecall.c16`, `exec.ecall.c32` z tabulky vypustit (čip `ecall` neúčtuje nic navíc proti neplatné instrukci). (b) jen `ctrl.trap` = 4 by tabulkovou cestu nechalo o 4 takty kratší.
- **Rychlost (změřeno, prototyp `q34`):** smyčka `ecall` (výjimka v každé iteraci) 16,5 proti 16,7 milionu instrukcí za sekundu, −1 % (v rozptylu); horká smyčka se nemění.
- **Formáty:** dva parametry ubudou → **formát tabulky 3** (stejné zvýšení jako u Q1). Stav čipu ani relace beze změny.
- **Doporučení:** **(a)**.

### 5.5 Q5: `SWIEVR` a počet instrukcí za spouštěcím zápisem

**Hotovo** 2026-12-16 (možnost a: `SWIEVR` jde přes synchronizátor jako hrana; `J4.*.T` sedí). Zbývá (b): počet instrukcí, které proběhnou za zápisem, než se žádost přijme (`J4.PFIC.CNOP.CNT` a `.RAM.CNT`, `J4.EXTI.CNOP.CNT`: čip 2 a 4, model 1 a 3; `J4.*.LWF.T`: čip o takt dřív). Závisí na fetch, proto **(b) jen jako kontrola po Q1**: nový parametr ani pravidlo nenavrhuji.

### 5.6 Q6: DMA proti CPU (`dma.cpu.stall`)

**Oč jde:** přenos DMA SRAM → SRAM nezdrží CPU v žádné změřené smyčce, ani když kód běží ze SRAM; model ho v tom případě zdrží o takt za přenos.

| Případ | OFF | ON čip | ON emulátor |
|---|---|---|---|
| `DMA.STALL` (ALU ve flash) | 1202 | 1201 | 1201 |
| `DMA.STALL.SRAM.ALU` (ALU v SRAM) | 1000 | **1000** | 1200 |
| `DMA.STALL.SRAM.LOAD` / `.STORE` / `.APB.LOAD` | 1600 | 1600 | 1600 |

- **Vrátit se:** `dma.sram` (`probe_usart_a`, výjimka `DIFFERENT` „DMA timing“ v `usart-chip.test.ts`): přenos čtoucí SRAM nezdrží kód v SRAM (čip 0, model 1).
- **Návrh (a):** `dma.cpu.stall` = 0 a parametr i pravidlo J5 ponechat (nezměřený zůstává kód v SRAM, který sám čte nebo zapisuje SRAM; až se to změří, stačí hodnota). (b) pravidlo odstranit: ušetří jeden parametr, ale vezme možnost to později doplnit daty.
- **Rychlost:** jen hodnota v tabulce; horká smyčka ani DMA se nemění (kód se nemění, není co měřit; zdržení se počítá při přenosu DMA, ne v horké smyčce).
- **Formáty:** žádné (nová verze obsahu tabulky, formát 2).
- **Doporučení:** **(a)**.

### 5.7 Q7: začátek a konec přenosu DMA

**Oč jde:** DMA na čipu přenáší později, než model počítá (od žádosti periferie o 3 takty; u přenosu paměť → paměť první čtení o 3 takty a data druhého a dalších přenosů o 6 taktů později), a `TCIF` nastaví 2 takty po posledních datech, model hned.

| Případ | Čip | Emulátor |
|---|---|---|
| `DMA.M2M.W.N8` / `N32` / `N64` (od `EN` k `TCIF` viděnému smyčkou) | 63 / 207 / 399 | 49 / 193 / 385 (−14, sklon 6 sedí) |
| `C5.M2M.LAST.K` `n` = 2 / 4 / 8 | 6 / 18 / 42 | 0 / 12 / 36 |
| `C5.M2M.TC.K` `n` = 1 / 2 / 4 / 8 | 2 / 8 / 20 / 44 | 0 / 0 / 12 / 36 |
| `C5.TS.M2M.FIRST` (zdroj `TIM2->CNT`) | 6 | 3 |
| `C5.TS.P2M.LAT` (žádost TIM2 → čtení periferie) | 3 | 0 |
| `C5.TS.M2M.TCIRQ`, `C5.TS.P2M.TCIRQ` | 24, 25 (23–25) | 17, 17 |

- **Vrátit se:** `dma.latency` (`probe_tim_a`, 3 takty, model 0), `dma.sr` (`probe_usart_a` 7 taktů z flash a 5 ze SRAM; `probe_usart_b` 4; `probe_adc_b` 3), `val.dma.1` (`probe_flash_a3`, čtyři přenosy: čip 52 / 43 taktů, model 35). Výjimky: `tim-chip.test.ts` `dma.latency`, `usart-chip.test.ts` `dma.sr` (dvakrát), `adc-chip.test.ts` `dma.sr` („DMA timing“), `flash-chip.test.ts` `val.dma.1`. A-039: zpoždění žádosti USART o DMA 4 až 7 taktů.
- **Návrh (a):** dva nové parametry: zpoždění prvního přenosu od žádosti (`dma.req.delay`, 3; pro mem → mem od `EN` podle `C5.TS.M2M.FIRST`) a zpoždění `TCIF` za posledními daty (`dma.tc.delay`, 2). Rozdílné hodnoty u USART (4 až 7) podle zdroje dat (flash / SRAM) by vysvětlil souběh s fetch (Q1); to se ověří po implementaci, další parametr nenavrhuji.
- **Rychlost:** mimo horkou smyčku CPU: událost DMA (`dma.ts`) se jen naplánuje o parametr později. Prototyp jsem nepsal: smyčka CPU se nemění, benchmark `dispatch.bench.ts` by dal stejná čísla jako dnes. Dopad na desky s DMA ověří U4 (`bench:board`).
- **Formáty:** dva nové parametry → **formát tabulky 3**; naplánovaný okamžik žádosti a `TCIF` je stav DMA → **stav čipu 15, relace 19** (spolu s Q1 jedno zvýšení).
- **Doporučení:** **(a)**, jinak zůstane šest výjimek v testech sond a 23 měření etap 3 a 4.

### 5.8 Q8: `fetch.sram.enter` a `fetch.depth`

**Oč jde:** skok z flash do SRAM stojí na čipu takt navíc jen tehdy, když cílem je `ret` (prázdný blok, podle kterého byl parametr nafitovaný), a hloubka předvýběru se za pomalým úsekem chová nepravidelně.

| Případ | Čip | Emulátor |
|---|---|---|
| `C1.ALU.IN` (cíl v SRAM začíná `lw CNT`) 48/1, 24/0 | 6, 5 | 7, 7 |
| totéž, cíl ve flash | 6, 5 | 6, 5 |
| `S4.EMPTY` (cíl je `ret`) `.RAM` 48/1, 24/0 | 11, 9 | 11, 10 |
| celé případy `*.RAM` (etapy 1 a 4) | | o 1 víc (48/1), o 1 až 2 víc (24/0) |
| `FETCH.AFTERSLOW` `k` = 0…8 (`48/1.FLASH`) | 26 27 29 29 31 33 35 37 39 | 26 27 28 30 32 34 36 38 40 |

- **Vrátit se:** žádný řádek sond; v testech jen `calibration-chip.test.ts` (`RESIDUALS`: `*.RAM` o takt).
- **Návrh:** `fetch.sram.enter`: čistě daty 2 → 1 sedí na `S4.EMPTY` ve 48 MHz, ale ne na `C1.*.IN` (tam čip 0); jako pravidlo „do SRAM navíc jen u `ret` jako první instrukce“ by to byl nový rozměr bez vysvětlení. Doporučuji rozhodnout **po Q1**: posun sběrnice při skoku do SRAM může rozdíl `ret` / `lw` vysvětlit sám. `fetch.depth`: nechat 2 (celkem čip ušetří 3 takty, model 2; nepravidelnost u `k` = 2 a 3 jednoduchá hloubka nevysvětlí ani s hodnotou 3).
- **Rychlost:** jen hodnoty (bez změny kódu).
- **Formáty:** žádné.
- **Doporučení:** **odložit na po Q1**, hodnoty nechat.

### 5.9 Probuzení ze standby hranou (`wake.standby`, bod 9 E3)

**Oč jde:** probuzení ze standby hranou na PC2 trvá na čipu 247 µs jako probuzení časovačem AWU (`wake.standby` = 5930 taktů HSI, `tolerance` 20), podle fáze hrany vůči HSI (po 2 taktech) ale až asi o 4 µs déle; model trvá vždy stejně.

- Data: `calibration/2026-12-18/probe-link-e3-sleeper<0|1>-*.log`, obě desky jako spáč (11 869 až 12 107 taktů pozorovatele); výjimka v `twoboard-standby-chip.test.ts` (`e3.coarse`, `e3.fine1`, `e3.fine2`, pravidlo `any`).
- **Možnosti:** (a) nemodelovat, rozptyl 4 µs (asi 96 taktů HSI) uložit jako `tolerance` parametru `wake.standby`; (b) mřížka jako u spánku (nový parametr, stav, mechanismus neznámý).
- **Rychlost:** mimo horkou smyčku. **Formáty:** (a) jen obsah tabulky; (b) formát tabulky 3, stav čipu a relace.
- **Doporučení:** **(a)**: mechanismus není změřený (jen „podle fáze, asi o 4 µs“) a 4 µs z 247 je pod přesností, o kterou zadání u spánku stojí.

### 5.10 Protokoly z 2026-12-12 (Q-024)

**Oč jde:** podle Q-024 se protokoly z `calibration/2026-12-12/` měly přesunout do `calibration/`, kde je validační test (`calibration-emulator.test.ts`) porovnává s emulátorem, „až zmizí zbytkové odchylky, nebo je zadavatel přijme jako toleranci“.

- Závěrečné protokoly mají ve všech společných případech stejné mediány jako 2026-12-12 (oddíl 2) a navíc etapu 4 a 2.1.0. Protokoly z 2026-12-12 jsou tím nahrazené.
- **Návrh:** (a) protokoly z 2026-12-12 **nepřesouvat** (zůstanou jako historie, `calibration-chip.test.ts` z nich porovnává etapy 1 až 3); v U4 po změně modelu přesunout do `calibration/` **závěrečné** protokoly z `calibration/2026-12-19/final/` a validační test pustit na ně (deterministické případy přesně, ostatní v `tolerance`); `calibration-chip.test.ts` přepnout na ně. (b) přesunout hned 2026-12-12: validační test by dnes padal (629 neshod).
- **Doporučení:** **(a)**.

### 5.11 Rychlost: měření prototypů

Prototypy (mimo repozitář, jen na měření rychlosti, ne na shodu s čipem): `q1` (datový přístup do paměti kódu zapíše okamžik uvolnění sběrnice, smyčka předvýběru ho porovná při čtení každého slova), `q2` (při přesměrování počká na rozpracované slovo), `q34` (výjimka účtuje vstup jako přerušení a `Cpu.trap` připraví předvýběr s jedním slovem obsluhy). Q6 až Q8 a `wake.standby` jsou jen data nebo kód mimo horkou smyčku CPU. Měřeno benchmarkem smyčky z `dispatch.bench.ts` (`addi`, `add`, `bne`, `lw`, `sw`; kód ve flash i v SRAM, 32 i 16 bitů) a smyčkou `ecall` (obsluha `csrr`, `addi`, `csrw`, `mret`), kalibrovaný model, nejlepší z 5 běhů, varianty střídavě, Intel i7-3770, Node 22, 4 CPU, stroj bez jiné zátěže (2026-12-19 10:56 až 11:22).

| Smyčka (kalibrovaný model) | dnes | `q1` (Q1) | `q2` (Q2) | `q34` (Q3 + Q4) |
|---|---|---|---|---|
| 32 bit, kód ve flash | 16,2 | 15,8 (−2 %) | 16,2 (0 %) | 16,2 (0 %) |
| 16 bit, kód ve flash | 23,5 | 22,0 (−6 %) | 23,4 (0 %) | 23,9 (+2 %) |
| 32 bit, kód v SRAM | 19,0 | 19,2 (+1 %) | 18,9 (−1 %) | 18,9 (−1 %) |
| 16 bit, kód v SRAM | 21,3 | 23,0 (+8 %) | 21,5 (+1 %) | 21,4 (0 %) |
| smyčka `ecall` | 16,7 | 16,0 (−4 %) | 16,0 (−4 %) | 16,5 (−1 %) |

Miliony instrukcí za sekundu, nejlepší ze čtyř běhů (dvě kola po dvou, varianty střídavě). Rozptyl stroje: tentýž kód (`dnes`) dal v obou kolech 16,0 / 16,2, 18,5 / 19,0, 16,3 / 16,7, tedy 1 až 3 %; u 16bitové smyčky dělá zarovnání polí v paměti rozdíl až 20 % mezi běhy (mediány dvojic: 18,1 až 18,6 u všech variant, [../BENCHMARKS.md](../BENCHMARKS.md)). Instrukční model se nemění (vygenerovaný `cpuDispatchFast.ts` prototypů `q1` a `q2` je stejný bajt po bajtu, `q34` mění jen `Cpu.trap`). Úplné výstupy: `docs/BENCHMARKS.md`, oddíl „M16: závěrečné měření“.

### 5.12 Řádky „Vrátit se“ mimo Q1 až Q8

Tři řádky tabulky z [U2A-nalezy.md](U2A-nalezy.md) jsou označené „nová, zadavatel“ a žádná z Q1 až Q8 je nevysvětlí:

- `val.sw.cost.*` (`probe_rcc_a`, výjimka `NOT_EMULATED` v `rcc-chip.test.ts`): přepnutí SYSCLK HSI → PLL → HSI stojí asi 0,1 µs; model přepne hned.
- `d4.*` (`probe_core_b1`, `DIFFERENT` v `core-chip.test.ts`): za zápisem `SYSRESET` proběhne ještě jedna instrukce.
- `adc.pd3` (`probe_link1`, pravidlo `near:1` v `twoboard-link-chip.test.ts`): od zápisu vlastního PD3 do `STRT` o takt.

**Doporučení:** nechat jako známé rozdíly (výjimky v testech zůstanou); `d4.*` a `adc.pd3` se po Q1 a Q3 znovu porovnají, mohou se pohnout.

## 6. Předpoklady

Každý záznam v [../ASSUMPTIONS.md](../ASSUMPTIONS.md) má teď výsledek ověření s odkazem nebo zdůvodnění, proč ověřit nejde; registr `packages/core/src/assumptions.ts` má totéž v poli `result` a test `assumptions.test.ts` hlídá, že dokument a registr mají stejné předpoklady a žádný nemá výsledek prázdný ani „neověřeno (do M16)“. Do registru přibyly A-009, A-015 a A-016, které v něm chyběly. Nic nového se neměřilo.

Bez výsledku na čipu (s důvodem v záznamu):

| Předpoklad | Proč |
|---|---|
| A-043, A-049, A-050 až A-053, A-055, A-056; CH32V00x v A-037 a A-057; krystal v A-028 a A-047 | hardware, který zadavatel nemá (Q-027) |
| A-011 | chování čipu se zastaveným jádrem nejde s `minichlink` změřit (`docs/CORE.md` E4) |
| A-016 | zkrat dvou budičů by mohl čip poškodit |
| A-009, A-012, A-013, A-014, A-048, A-054, A-058 | konvence emulátoru nebo GDB, bez vazby na čip (testy uvedené v záznamu) |
| A-026 (čtení `INDR` přenosem DMA) | žádná sonda ho samostatně neměřila; patří k Q7 |

`QUESTIONS.md`: Q-002 a Q-008 uzavřené co do měření (závěrečné měření výše), Q-020 neověřitelná bez CH32V00x (Q-027), Q-022 ověřená na Linuxu (Windows podle P29 a postupem v [../CALIBRATION.md](../CALIBRATION.md) odd. 3a).

## 7. Benchmark dnešního modelu

[../BENCHMARKS.md](../BENCHMARKS.md), oddíl „M16: závěrečné měření (U3, 2026-12-19)“: výchozí bod pro U4.

## 8. Co dál (U4, po rozhodnutí)

Podle rozhodnutí o Q1 až Q8: implementace (doporučené pořadí Q1 + Q3 + Q4 jako jedno rozšíření, pak Q2 a Q8 podle výsledku, Q7 a Q6 nezávisle), nová tabulka z `calibration/2026-12-19/final/` (`source: measured`), validační test na závěrečných protokolech, přepočet testů a výjimek `DIFFERENT`, benchmark, potvrzení zadavatelem a tag `m16`.
