# U2A: nálezy a otázky (2026-12-13)

Etapa 4 (`firmware/calibration4`, fw 4.0.0) a etapa 3 rozšířená na 3.1.0, změřené na **desce A** (LinkE `7DBE8F06035B`, UID `e8f1abcd-5331be73`). Model ani tabulka se neměnily.

- Protokoly: `calibration/2026-12-13/…-run1.log` a `-run2.log` (etapy 3 a 4, `emu calibrate --stages 3,4 --runs 2`). **Oba běhy jsou shodné ve všech řádcích.** Měřeno jen na jednom kusu.
- Emulátor: `packages/core/test/vectors/emulator-protocol4.log` (etapa 4), etapa 3 v `calibration3-emulator.test.ts`.
- Značení: `R` = kód v SRAM (48 MHz), `F1` = kód ve flash s `LATENCY` 1, `F0` = flash s `LATENCY` 0 (24 MHz). Hodnoty **čip / emulátor**. U bloků je `u = (T64 − T8) / 56` taktů na jednotku, u smyček taktů na iteraci.
- Staré případy etapy 3 mají ve 3.1.0 stejné instrukce i zarovnání jako ve 3.0.0 a na čipu dávají stejná čísla.

## Shrnutí

| # | Zjištění | Kterého jevu se týká |
|---|---|---|
| 1 | Zdržení dat vedle fetch je **obsazení sběrnice**, ne cena instrukce: ukáže se jen, když fetch ten takt potřebuje | J2 |
| 2 | 16bitový skok ve druhé polovině slova (4k + 2), na který se došlo sekvenčně, stojí ve `F1` o takt víc | J1, zbytek C2 |
| 3 | Během vstupu do přerušení čip načte jen **první** slovo obsluhy, model dvě | J3 |
| 4 | Zpoždění žádosti je v taktech, ne v instrukcích; `EXTI->SWIEVR` jde přes synchronizátor jako hrana | J4 |
| 5 | DMA nezdrží CPU v žádné z pěti smyček, ani když kód běží ze SRAM: `dma.cpu.stall` = 0 | J5 |
| 6 | Vstup do výjimky stojí 4 takty (model 1) a čtení tabulky vektorů další 4 (model 0) | parametry A |
| 7 | `data.ahb.load` = 1 (tabulka 2); ostatní měřené parametry ze seznamu A sedí | parametry A |
| 8 | Rozdíly v **chování** DMA, EXTI, TIM a ADC, které nejsou časováním; DMA už opraveno | mimo model časování |

## A. Parametry bez měření

Vzorce jsou v `docs/TIMING.md` („Parametry z etapy 4“) a v komentáři `firmware/calibration4/calibration4.c`; test `calibration4-emulator.test.ts` ověřuje, že z emulátorového protokolu vracejí hodnoty tabulky.

| Parametr | Čip | Tabulka | Poznámka |
|---|---|---|---|
| `exec.shift.c16`, `exec.upper.c16`, `exec.branch.nt.c16` | 1 | 1 | |
| `exec.jalr.c16` | 1 | 1 | z `R`; ve `F1` se přičítá nález 2 (6 / 5 taktů na jednotku) |
| `data.ahb.load` (RCC i `FLASH->ACTLR`) | **1** | 2 | ve všech šesti konfiguracích |
| `data.ahb.store` | 1 | 1 | |
| `data.debug.load` (`DMDATA1`) | 1 | 1 | `data.debug.store` se neměří (zápis do `DMDATA` by rozbil terminál) |
| `exec.mret.c32` | 1 | 1 | (`MRET.LOOP` − `MRET.REF`) / 4 |
| `ctrl.trap` | **4** | 1 | viz níže |
| `exec.ecall.c32` | 0 nad `ctrl.trap` | 1 | `ecall` a neplatná instrukce stojí stejně; **model tento parametr vůbec neúčtuje** (ani `exec.ecall.c16`) |
| `fetch.depth` | 2 nebo 3 | 2 | nerozhodnuto, viz níže |
| `exec.wfi.c32` | – | 1 | neměřeno, viz níže |

**Výjimky** (stamp v obsluze − `CNT` před, v závorce emulátor):

| Cesta | `ecall` | neplatná instrukce | návrat |
|---|---|---|---|
| jednotný vstup, obsluha v SRAM | 6 (4) | 6 (4) | 12 (12) |
| tabulka ch32fun (adresy), obsluha ve flash | 10 (5) | 10 (5) | 14 (14) |

Návraty sedí. Vstup: `E = 2 (čtení CNT) + ctrl.trap + čtení tabulky`. Obě cesty vysvětlí `ctrl.trap` = 4 a čtení tabulky 4 (jako `irq.entry.vector.abs`), přičemž první slovo obsluhy se schová ve vstupu jako u přerušení (J3). Bez schování by vycházelo `ctrl.trap` 3 v SRAM a 2 přes tabulku, což si odporuje.

**`fetch.depth`:** hned za skokem stojí každá 32bitová instrukce ve `F1` 2 takty od první (`FETCH.AFTERJUMP`, čip = emulátor), takže hloubka se tam ukázat nemůže. Za pomalým úsekem (8 × `c.lw` ze SRAM) má série `k` instrukcí (`FETCH.AFTERSLOW`, k = 0…8):

| k | 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 |
|---|---|---|---|---|---|---|---|---|---|
| čip | 26 | 27 | 29 | 29 | 31 | 33 | 35 | 37 | 39 |
| emulátor | 26 | 27 | 28 | 30 | 32 | 34 | 36 | 38 | 40 |

Celkem čip ušetří 3 takty, model 2 (= `fetch.depth`). Nepravidelnost u k = 2 a 3 nevysvětlím; jednoduchá hloubka 3 by dala 28 u k = 2.

**`wfi` bez usnutí se neměřilo** (podle zadání): `wfi`, které neusne, potřebuje čekající povolené přerušení v okamžiku provedení. Žádost blízko `wfi` čip zasekne tak, že ho vysvobodí jen reset (`docs/PROGRAMATOR.md`, past 2), žádost dřív se obslouží ještě před `wfi` a to pak usne, a s MIE = 0 ho čekající žádost nevzbudí vůbec (past 1). Poznámka pro hlavní vlákno: WFE s předem nastavenou událostí (`WFITOWFE` + `SETEVENT`) neusne a etapa 2 ji už provádí (`HWCHECK.WFE`: první `wfi` pod 50 taktů). Jestli se tak smí měřit `exec.wfi.c32`, nechávám na rozhodnutí; neměřil jsem to.

## B. Doměření k analýze Q-024

### B1 (J1): skoky

| Případ | R | F1 | F0 |
|---|---|---|---|
| `J1.LOOP.K0/K1/K2/K4` (32bitový `bnez` zpět) | 4/4 · 5/5 · 6/6 · 8/8 | 6/6 · 8/8 · 10/10 · 14/14 | jako R |
| `J1.LOOP.C16.K0` (`c.bnez` na 4k + 2) | 4/4 | **6/5** | 4/4 |
| `J1.LOOP.C16.K1` (`c.bnez` na 4k) | 5/5 | 6/6 | 5/5 |
| `J1.LOOP.C16.K2` (`c.bnez` na 4k + 2) | 6/6 | **8/7** | 6/6 |
| `J1.LOOP.C16.K3` (`c.bnez` na 4k) | 7/7 | 8/8 | 7/7 |
| `J1.JAL.MIS` (`jal` na 4k + 2 → 4k + 2) | 4/4 | 6/6 | 4/4 |
| `J1.FENCE.MIS` | 4/4 | 6/6 | 4/4 |
| `J1.JUMP.ALN` (`c.j` na 4k → cíl 4k + 4) | 4/4 | 6/6 | 4/4 |
| `J1.JUMP.MIS` (`c.j` na 4k + 2 → 32bitový cíl na 4k + 2) | 5/5 | **8/7** | 5/5 |

**J1 potvrzeno:** skutečný zpětný skok i skok na instrukci přes dvě slova stojí, co model říká (32bitové formy přesně).

**Nový jev (nález 2):** ve `F1` stojí o takt víc 16bitový skok, který leží na 4k + 2 a došlo se na něj sekvenčně: `c.bnez` (K0, K2), `c.j` (`JUMP.MIS`), `c.jr` / `c.jalr` (`JALR.CJR.C16`, `JALR.CJALR.C16`: 6/5) a `c.jr ra` na konci bloku (`C1.ALU16` n = 1 a `C1.C16X8.MIS`: o takt víc; u ALN a n = 8 ne). Týž skok na 4k nebo ve `F0` a `R` nic navíc nestojí. Na skok, na který se přišlo jiným skokem (`JAL.C16`, `BRANCH.T.C16` z etapy 1), se to nevztahuje. 32bitový skok na 4k + 2 došlý sekvenčně se neměřil. Možný mechanismus: druhá polovina slova se provádí, když už běží čtení dalšího slova, a přesměrování na něj čeká. Data to nedokazují.

### B2 (J2): data vedle fetch (takty na iteraci, 8 přístupů + `k` instrukcí ALU)

| Případ | R | F1 | F0 |
|---|---|---|---|
| `J2.SW.K0 … K3` (`sw` SRAM + k × `addi`) | 28/28 · 36/36 · 44/44 · 52/52 | 22/22 · 38/38 · 54/54 · 70/70 | 20/20 … 44/44 |
| `J2.SW.C16.K2 / K4` (`sw` + k × `c.addi`) | **36/44 · 52/60** | 38/38 · 54/54 | 36/36 · 52/52 |
| `J2.LW.K0 … K3` (`lw` SRAM) | 20/20 … 44/44 | 22/22 … 70/70 | 20/20 … 44/44 |
| `J2.LWF.K0 … K3` (`lw` z flash) | 28/28 … 52/52 | **38/37 · 54/45 · 70/54 · 86/70** | 20/20 … 44/44 |
| `J2.LWF.C16.K2 / K4` | 44/44 · 60/60 | 54/53 · 70/69 | 36/36 · 52/52 |
| `J2.JUMP.ALU / SW / LW / LWF` (přístup hned za skokem) | 36/36 · **45/52** · 44/44 · 52/52 | 54/54 · 54/54 · 54/54 · 70/69 | 36/36 · 44/44 · 44/44 · 44/44 |

Odpovědi na otázky analýzy:

- **(a)** Zdržení **není vázané na instrukci, je to sběrnice.** `sw` do SRAM z kódu v SRAM stojí takt navíc, jen když je fetch úzké hrdlo (32bitové instrukce za ním). Za 16bitovými instrukcemi, které berou slovo jen každý druhý takt, se schová (−1 na každý `sw`).
- **(b)** `lw` z flash ve `F1` zastaví předvýběr po dobu čtení dat: každá následující 32bitová instrukce stojí zase 2 takty (4 + 2k), model ji po `lw` pustí za 1 takt.
- **(c)** `sw` do SRAM jako první instrukce za skokem z flash (`F1`) stojí stejně jako jinde (čip = emulátor). Z kódu v SRAM za skokem zdržení skoro zmizí (45 / 52): takt, který `sw` ukradne, by načetl slovo, které následující skok zahodí.
- **(d)** Kód ve flash `F0`, data v SRAM: žádné zdržení, čip = emulátor.

### B3 (J3): vstup do přerušení (SW přerušení, takty; `E` vstup, `R` návrat)

| Obsluha | VTF `E` / `R` | tabulka `E` / `R` | HPE: VTF `E` / `R` |
|---|---|---|---|
| flash, `lw` na 4k | 10/10 · 10/10 | 14/14 · 10/10 | 18/18 · 18/18 |
| flash, `lw` (32bit) na 4k + 2 | **12/10** · 10/10 | **16/14** · 10/10 | 18/18 · 19/18 |
| flash, první `addi`, pak čtení CNT | **12/11** · 10/10 | – | 19/19 · 18/18 |
| flash, první `lw` ze SRAM | 12/12 · 10/10 | – | 20/20 · 18/18 |
| SRAM, `lw` CNT | 10/10 · 11/11 | 14/14 · 11/11 | 19/19 · **18/19** |
| SRAM, první `addi` | 11/11 · 11/11 | – | 20/20 · **18/19** |
| SRAM, první `lw` ze SRAM | 12/12 · 11/11 | – | 21/21 · **18/19** |

Tabulka s HPE a obsluhou v SRAM: `E` 19/19, `R` 18/19.

- **Nález 3:** první slovo obsluhy se schová ve vstupu, **druhé ne** (s obsluhou na 4k + 2 nebo s `addi` před čtením CNT je čip o takt až dva pomalejší než model). Model během vstupu načte `fetch.depth` = 2 slova. S HPE (vstup o 8 delší) se rozdíl neukáže.
- Obsluha začínající `lw` ze SRAM nesoupeří s fetch obsluhy nijak, co by model nevyjadřoval.
- Návrat o takt kratší v SRAM s HPE: viz C4.

### B4 (J4): zpoždění žádosti (počet instrukcí za spouštěcím zápisem · doba vstupu)

| Za zápisem | PFIC z flash | PFIC ze SRAM | EXTI `SWIEVR` z flash | EXTI ze SRAM |
|---|---|---|---|---|
| `nop` (32bit) | 1/1 · 10/10 | **2/1** · 10/10 | **2/1 · 12/10** | – |
| `c.nop` | **2/1** · 10/10 | **2/1** · 10/10 | **4/1 · 12/10** | **4/1 · 12/10** |
| `lw` z flash | 1/1 · **12/13** | 1/1 · **11/12** | 1/1 · **12/13** | – |

- Zpoždění je **v taktech**: čím kratší instrukce, tím víc jich proběhne (`c.nop`, cokoli ze SRAM: 2; 32bitový `nop` z flash: 1). Doba vstupu je přitom stejná jako v emulátoru, čip jen v čekání provede o instrukci víc.
- S pomalou instrukcí za zápisem čip vstoupí o takt dřív než model.
- **`SWIEVR` na čipu projde synchronizátorem** (`sync.exti` = 2: vstup 12 proti 10, o 2 `c.nop` víc). Model softwarové spouštění bere hned.

## C. Zbytkové odchylky po J1–J5

### C1: přechod ze SRAM zpět do flash (a z flash do SRAM)

`IN` = od `CNT` před voláním po čtení `CNT` v cíli, `OUT` = odtud po čtení po návratu (cíl je `lw CNT` + n × X + `ret`).

| Cíl v SRAM | IN, 48 MHz | IN, 24 MHz `LATENCY` 0 | OUT: rozdíl čip − emulátor |
|---|---|---|---|
| X = nic, ALU, `c.addi`, `lw`/`sw` SysTick, `lw` flash | **6/7** | **5/7** | 0 |
| X = `lw` SRAM, `lw` GPIO, n = 8 | 6/7 | 5/7 | **+1** |
| X = `sw` SRAM | 6/7 | 5/7 | **−1** (jev B2) |
| Tentýž cíl ve flash | 6/6 (`F1`) | 5/5 | 0 (kromě nálezu 2) |

`OUT` v SRAM (48 MHz), čip / emulátor:

| X | nic | ALU | ALU 16b | `lw` SRAM | `lw` flash | `lw` SysTick | `sw` SysTick | `sw` SRAM | `lw` GPIO |
|---|---|---|---|---|---|---|---|---|---|
| n = 1 | 6/6 | 7/7 | 7/7 | 8/8 | 9/9 | 8/8 | 8/8 | **8/9** | 8/8 |
| n = 8 | – | 14/14 | 14/14 | **23/22** | 30/30 | 22/22 | 22/22 | **29/30** | **23/22** |

- Zbytek „kód v SRAM, čip o takt rychlejší“ je **na cestě dovnitř**: skok z flash do SRAM, po kterém je první instrukcí `lw`, nestojí na čipu nic navíc oproti cíli ve flash. `fetch.sram.enter` = 2 byl nafitovaný na prázdný blok (`ret` jako první instrukce), kde rozdíl vychází 1 (`S4.EMPTY` 11/11 v `R`, 9/10 v 24 MHz SRAM).
- Zpětná cesta se liší jen podle poslední instrukce, a to o ±1. Proto měly v etapě 1 `LOAD.SRAM.*` a `LOAD.GPIO.*` v SRAM nulový zbytek (−1 dovnitř, +1 zpět).
- 8 × `c.addi` od 4k a od 4k + 2 (`C1.C16X8`): v `F1` 18/18 a **20/19** (nález 2: `c.jr` na 4k + 2).

### C2: cíl volání je 32bitová instrukce na 4k + 2

`C2.CALL.*`: čip = emulátor na 4k i 4k + 2 ve `F1` i `F0` (`IN` 6 / 8 / 8 / 10). Cíl tedy příčinou zbytku `ALU.C32.MISALIGNED` **není**. V tom bloku je `c.jr ra` na 4k + 2: je to nález 2.

### C3: série `c.lw` z flash

`C3.CLW.FLASH` ve `F1`, N = 1, 2, 3, 4, 8, 16: čip − emulátor = 0, +1, +1, +1, +1, +1. V `R` −1 (vstup, C1), ve `F0` 0; `c.lw` ze SRAM sedí všude. Je to jev B2(b): poslední čtení dat z flash zdrží čtení slova s `c.jr ra`.

### C4: návrat z obsluhy v SRAM (celá smyčka přerušení `T`)

| Obsluha | flash | SRAM | flash + HPE | SRAM + HPE |
|---|---|---|---|---|
| `mret` | 16/16 | **17/16** | 32/32 | 33/33 |
| `sw`; `mret` | 18/18 | 19/19 | 34/34 | **35/36** |
| `lw CNT`; `mret` | 18/18 | **19/18** | 34/34 | 35/35 |
| `lw CNT`; `sw`; `mret` | 20/20 | 21/21 | 36/36 | **37/38** |

Zbytek `IRQ.RET.DIRECT.RAM.HPE` (18/19) je **`sw` před `mret` v SRAM**: model za něj účtuje takt J2, čip ne (ukradené slovo `mret` stejně zahodí, jako u B2(c)). Bez HPE se s ním sčítá opačný jev: obsluha v SRAM stojí o takt víc (viditelné bez `sw`).

### C5: DMA (kanál 2, HCLK 48 MHz)

| Případ | Čip | Emulátor | Význam |
|---|---|---|---|
| `C5.M2M.FIRST.K` | 0 | 0 | první přenos je hotový dřív než nejčasnější možné čtení (`sw` `EN`; `jr`; `c.lw`) |
| `C5.M2M.LAST.K` n = 2 / 4 / 8 | 6 / 18 / 42 | 0 / 12 / 36 | data n-tého přenosu o 6 taktů později |
| `C5.M2M.TC.K` n = 1 / 2 / 4 / 8 | 2 / 8 / 20 / 44 | 0 / 0 / 12 / 36 | `TCIF` 2 takty po posledních datech (model hned) |
| `C5.TS.M2M.FIRST` (zdroj `TIM2->CNT`) | 6 | 4 | čas prvního čtení od čtení `CNT` před `EN` |
| `C5.TS.M2M.STEP` 1 / 7 přenosů | 6 / 42 | 4 / 41 | takt přenosu 6 i z APB; v emulátoru čtení běžícího čítače DMA časově neodpovídá přesně |
| `C5.TS.M2M.TCIRQ` | 24 | 17 | od posledního čtení do obsluhy přerušení |
| `C5.TS.P2M.LAT` (žádost TIM2 update) | **3** | 0 | žádost → čtení periferie |
| `C5.TS.P2M.TCIRQ` | 25 (23–25) | 18 | |

Zbytek 14 taktů v `DMA.M2M.*`: samo DMA je o 8 taktů pozadu (6 za přenosy, 2 za `TCIF`); zbylých 6 přičítám čekací smyčce, která `TCIF` uvidí až v dalším průchodu. Tento rozpad smyčky jsem nepočítal po taktech.

## J5 (etapa 3 rozšířená): DMA vedle smyčky CPU

| Případ | OFF | ON čip | ON emulátor |
|---|---|---|---|
| `DMA.STALL` (ALU ve flash, z 3.0.0) | 1202 | 1201 | 1201 |
| `DMA.STALL.SRAM.ALU` (ALU v SRAM) | 1000 | **1000** | 1200 |
| `DMA.STALL.SRAM.LOAD` / `.STORE` (flash, `lw` / `sw` SRAM) | 1600 | 1600 | 1600 |
| `DMA.STALL.APB.LOAD` (flash, čtení GPIO) | 1600 | 1600 | 1600 |

Přenos SRAM → SRAM nezdrží CPU v žádné ze smyček. `dma.cpu.stall` by měl být 0 (dnes odhad 1). Neměřil se kód v SRAM, který zároveň čte nebo zapisuje data v SRAM.

## Rozdíly v chování (ne v časování)

1. **Po dokončení přenosu v normálním režimu zůstává `EN` = 1 a `CNTR` = 0.** `HWCHECK.DMA_DONE`: čip `cfgr=00004ac1 cntr=0 intfr=070`. **Opraveno** (A-026).
2. **Neobsloužená žádost časovače a ADC čeká.** `HWCHECK.DMA_TIMREQ`: čip `CNTR` po zapnutí `UDE` 7 z 8. **Oprava dřívějšího závěru:** nezpůsobil ji `UG` při `UDE` = 0, jak jsem psal; taková událost žádost nezanechá. Šlo o žádost z předchozího kola smyčky, která vznikla při `UDE` = 1 po dočítání kanálu. Rozlišila to sonda `firmware/dma_probe` (`calibration/2026-12-13/dma-probe-….log`, dva shodné běhy). **Opraveno** (A-026).
3. **`EXTI->SWIEVR` se zpožďuje o synchronizátor** jako hrana na pinu (B4). **Opraveno** 2026-12-16 pro CH32V003 (Q5 a, rozhodnutí P8 v [../PRUZKUM-PERIFERII.md](../PRUZKUM-PERIFERII.md), A-010).
4. **Softwarové události časovače se liší od STM32F1.** `CCxG` u výstupního kanálu nedělá nic: žádný příznak ani žádost o DMA (shoda čítače s `CHxCVR` obojí ano). U vstupního kanálu funguje. `TG` nastaví `TIF`, žádost o DMA ale jen při běžícím čítači. Změřeno 2026-12-14 na TIM1 a TIM2 (`DMAPROBE …-cc1g`, `-cc2g`, `-tg`, `… sw`). **Opraveno** (A-041).
5. **Zápis `CTLR2`, který mění i jiný bit než `ADON`, nespustí konverzi ADC** (`DMAPROBE adc conversion-before-dma-bit`), shodně s TRM kap. 9; zápis stejné hodnoty ji spustí (`adc adon-rewritten`). **Opraveno pro CH32V003** (A-024); CH32V00x se chová postaru kvůli `adc_polled` (Q-020).

## Návrhy a otázky pro zadavatele a hlavní vlákno

Nic z toho není provedeno. Rozšíření struktury vyžaduje souhlas (§5.11.4).

**Zadavatel 2026-12-19: „Udělej Q1 až Q8 podle doporučení“** z [U3-nalezy.md](U3-nalezy.md) oddíl 5 (závěrečné měření obou desek): Q1, Q3, Q4, Q6, Q7 (a); Q2 (a) po Q1, pokud z Q1 nevyjde sám; Q5 (b) a Q8 jen vyhodnotit po Q1, hodnoty nechat. Provede U4 ([U4-model-casovani.md](U4-model-casovani.md)).

| # | Otázka | Možnosti | Doporučení | Výsledek (U4) |
|---|---|---|---|---|
| Q1 | J2 je obsazení sběrnice. Přepsat pravidlo? | a) datový přístup posune příchod dalšího slova ve `fetchStart` místo přičtení k instrukci; b) nechat | a): vysvětlí B2 (a), (b), (c), C3, C4 i část C1. Nutno změřit dopad na rychlost horké smyčky. | **U4 (2026-12-19): provedeno (a).** Přístup začne po vydání instrukce, počká na slova, která předvýběr už čte, a drží sběrnici `same` taktů (SRAM čtení 1, zápis 2, flash podle `LATENCY` 1 / 2). Vysvětlí B2 (a)–(d), C3 a C4 se `sw`; C1 `OUT` po osmi přístupech zůstává o takt (U4-nalezy). |
| Q2 | Nález 2 (16bitový skok na 4k + 2 ve `F1`) | a) pravidlo v modelu (jedno porovnání u skoku); b) nechat jako známou odchylku | a) až po Q1: s přepsaným fetch může vyjít sám. | **U4: z Q1 sám nevyšel; přidáno jako pravidlo bez parametru:** přesměrování počká na rozpracované slovo. Všech 36 měření (a `ALU.C32.MISALIGNED`) sedí. |
| Q3 | J3: během vstupu jen jedno slovo obsluhy | a) omezit předvýběr při vstupu na 1 slovo; b) nechat | a): žádný nový parametr. | **U4: provedeno (a)**, „po vstupu“ = po vstupu bez ukládání HPE (ukládání jde do SRAM souběžně, obsluha ve flash dostane další slova během něj: `J3.*.FLASH.*.HPE.E`). Řádky sond: U4-nalezy. |
| Q4 | Výjimky: `ctrl.trap` = 4, tabulka +4, `exec.ecall` se neúčtuje | a) `ctrl.trap` = 4, čtení tabulky i u výjimek (`irq.entry.vector.abs`), fetch obsluhy souběžně; `exec.ecall.*` z tabulky odstranit; b) jen změnit hodnotu | a). Samotná změna hodnoty (b) by tabulkovou cestu nechala o 4 kratší. | **U4: provedeno (a):** `ctrl.trap` 4, tabulka + `irq.entry.vector.abs`, `exec.ecall.*` zrušeny; `EXC.*.E` sedí. |
| Q5 | J4: `SWIEVR` přes `sync.exti`; počet instrukcí za zápisem | a) `SWIEVR` = hrana (chování, ne nový parametr) a `irq.pend.delay` nechat; b) navíc upravit okamžik přijetí | a); (b) až s Q1, protože počty závisejí na fetch. **(a) provedeno 2026-12-16:** `J4.EXTI.*.T` sedí (12), počty instrukcí jsou 2 a 3 proti 2 a 4 na čipu. | **U4: (b) zkontrolováno po Q1:** počty `J4.*.CNT` dál o jednu menší než na čipu (doba vstupu stejná), `J4.*.LWF.T` o takt delší; pravidlo ani parametr nepřibyly, zbytek v U4-nalezy. |
| Q6 | J5: `dma.cpu.stall` | a) hodnota 0 a parametr ponechat; b) pravidlo odstranit | a): pro CPU s daty v SRAM a kódem v SRAM není změřeno. Od 2026-12-16 je změřený kód v SRAM bez přístupů k datům v SRAM: 0 taktů (`dma.sram`, tabulka níže). | **U4: provedeno (a):** `dma.cpu.stall` = 0, `DMA.STALL.SRAM.ALU.ON` a `dma.sram` sedí. |
| Q7 | Start DMA | a) nové parametry (první přenos +6 nebo 3 takty od žádosti, `TCIF` +2); b) nechat | a), spolu s opravou chování 1 a 2. | **U4: provedeno (a):** `dma.req.delay` 3, `dma.tc.delay` 5 (od přenosu; čip zapisuje data 3 takty po čtení a `TCIF` dává 2 takty po datech). `C5.TS.*`, `C5.M2M.TC.K` sedí; `C5.M2M.LAST.K` o 3 a `DMA.M2M.*` (čekací smyčka) zbývají. |
| Q8 | `fetch.sram.enter` a `fetch.depth` | rozhodnout až po Q1 | dnes nerozhodnuto, data jsou v B2 a tabulce `FETCH.AFTERSLOW`. | **U4: Q1 rozdíl nevysvětlil;** `fetch.sram.enter` a `fetch.depth` beze změny, zbytek (394 měření `*.RAM` a `FETCH.AFTERSLOW`) jako známá odchylka, U4-nalezy. |

### Vrátit se při změně časování (zadavatel 2026-12-16)

Vstup do přerušení (Q1, Q3), zdržení CPU přenosem DMA (Q6) a zpoždění DMA (Q7) je časování, o kterém ještě není rozhodnuto. Až se bude model časování revidovat nebo měnit, patří sem i rozdíly z průzkumu TIM1, TIM2, USART1 a ADC (`calibration/2026-12-16/`), které testy `packages/core/test/tim-chip.test.ts`, `usart-chip.test.ts` a `adc-chip.test.ts` zatím vyjímají v tabulce `DIFFERENT` (řádek `val.irq.latency` v `NOT_EMULATED`):

| Řádek sondy | Co je jinak | Otázka |
|---|---|---|
| `irq.latency` (`probe_tim_a`) | počet taktů od přetečení časovače do obsluhy; na čipu závisí i na umístění obsluhy ve flash | Q1, Q3 |
| `dma.latency` (`probe_tim_a`) | od žádosti časovače do čtení DMA: čip 3 takty, model 0 | Q7 |
| `dma.sr` (`probe_usart_a`) | od `TXE` do zápisu `DATAR` přes DMA: čip 7 taktů ze zdroje ve flash (a 5 ze SRAM, předběžné běhy), model 0 | Q7 |
| `dma.sr` (`probe_usart_b`) | od `RXNE` do jeho smazání čtením DMA: čip 4 takty, model 0 | Q7 |
| `dma.sr` (`probe_adc_b`) | od `EOC` do jeho smazání čtením DMA: čip 3 takty, model 0 | Q7 |
| `val.irq.latency` (`probe_adc_b`) | od startu převodu (`EOC` o 112 taktů později) do čtení času v obsluze ve flash: čip 136 taktů, model 135 | Q1, Q3 |
| `dma.sram` (`probe_usart_a`) | přenos čtoucí SRAM **nezdrží** kód běžící ze SRAM (čip 0 taktů, model `dma.cpu.stall` = 1; kód při tom na data v SRAM nesahá): část měření, které u Q6 chybělo, podporuje možnost a) | Q6 |
| `val.sw.cost.*` (`probe_rcc_a`) | přepnutí SYSCLK HSI → PLL → HSI stojí asi 0,1 µs za dvojici (čip ztratí asi 2,4 taktu HSI), změna `HPRE` nic; model přepne hned | nová, zadavatel |
| `stk.*.sr` (`probe_rcc_b`) | `CNTIF` je vidět o takt později než `CNT` = `CMP`; emulátor to dělá, ale žádost o přerušení posílá dál v taktu shody, protože od ní jsou měřené `irq.*`. Skutečná žádost vzniká asi s příznakem: při revizi vstupu do přerušení zvážit posun o takt s `irq.pend.delay` o 1 menším | Q1, Q3 |
| `val.dma.1` (`probe_flash_a3`) | čtyři přenosy DMA paměť → paměť od povolení kanálu do `TCIF`, kód běží ze SRAM: čip 52 taktů z flash a 43 ze SRAM (`val.dma.2`), model 35 v obou případech | Q7 |
| `race.0` až `race.2` (`probe_pwr_b3`) | okno zaseknutí při usínání proti časovači, který žádost dělá: čip 41 až 45 taktů od startu časovače (`wfi` je za 40 `nop`), model 39 až 43; šířka je stejná. Posun je v součtu doby od žádosti k přijetí a doby `wfi` | Q1, Q3 |
| `c6.on` (`probe_core_a3`) | po zapnutí `MIE` (`csrsi mstatus`) s čekajícím přerušením proběhnou na čipu ještě dvě instrukce, v modelu žádná; důsledek: `__enable_irq(); __WFI();` na čipu neusne (`c5.wfi.2`) | Q1, Q3 |
| `c6.mie`, `c6.irer`, `c6.stie`, `c6.thr` (`probe_core_a3`) | žádost SysTicku proti instrukci, která přerušení vypíná: model ji vidí o 2 takty dřív; po `IRER` a prahu čip obsluhu spustí ještě až o 2 instrukce později, model o 1 (pořadí přenesené podle P20 a s `irq.pend.delay`), po vypnutí v SysTicku čip až o 3, model o 2 | Q1, Q3 |
| `c7.3`, `c7.4` (`probe_core_a3`) | late arrival a navazující obsluhy SysTicku a SWI: stejné pořadí, na čipu o jeden až dva kroky později; SWI zapsané do `IPSR` čip vezme o instrukci později | Q1, Q3 |
| `b6.4`, `b6.5` (`probe_core_a2`) | žádost SWI do `IPSR` a `ecall` naráz: na čipu přijde přerušení před výjimkou až se dvěma instrukcemi mezi nimi, v modelu už s jednou | Q1, Q3 |
| `d4.*` (`probe_core_b1`) | za zápisem `SYSRESET` proběhne na čipu ještě jedna instrukce, v modelu žádná | nová, zadavatel |
| `adc.pd3` (`probe_link1`) | od zápisu do vlastního PD3 (spoušť ADC) do `STRT`, viděného smyčkou v SRAM: čip 80 taktů, model 81 (spoušť z PC2 druhého čipu sedí); příčina nerozlišená (zápis do GPIO, nebo smyčka) | nová, zadavatel |

Po změně modelu výjimky z tabulky `DIFFERENT` odstranit a ověřit, že se řádky shodují s čipem. Totéž platí pro další sondy průzkumu: časové rozdíly se stejnou příčinou doplnit do této tabulky. Průzkum GPIO, AFIO a EXTI (`gpio-chip.test.ts`) žádný časový rozdíl nenechal, průzkum RCC (`rcc-chip.test.ts`) řádky `val.sw.cost.*` a `stk.*.sr`, průzkum FLASH (`flash-chip.test.ts`) řádek `val.dma.1`, průzkum PWR (`pwr-chip.test.ts`) řádky `race.*`, průzkum jádra (`core-chip.test.ts`) řádky `c6.*`, `c7.3`, `c7.4`, `b6.4`, `b6.5` a `d4.*`. Zastavení jádra během operace FLASH (P14 a) do modelu časování nepatří a žádný už změřený čas neposunulo.

Otázky k postupu: opravy chování 1, 2, 4 a 5 jsou hotové. Bod 3 (Q5) je hotový od 2026-12-16.

## Poznámky

- `emu calibrate` dál končí `"valid": false` (očekávané: rozdíly výše). Vygenerovanou tabulku z etap 3 a 4 necommituji, obsahuje jediný parametr z měření (`dma.transfer`). Import z etapy 4 zatím nic neodvozuje.
- Etapa 4 na čipu trvá asi 2 minuty (1300 řádků přes ladicí drát), `emu calibrate` má na obraz 3 minuty (`--timeout`).
- Flash etapy 4: 15,5 KB ze 16 KB; další případy už potřebují jiný obraz.
- Na desce A zůstal nahraný `calibration4`.
