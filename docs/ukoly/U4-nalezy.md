# U4: model časování po závěrečném měření, nálezy a souhrn pro zadavatele (2026-12-19)

Zadání: [U4-model-casovani.md](U4-model-casovani.md) (rozhodnutí zadavatele 2026-12-19: „Udělej Q1 až Q8 podle doporučení“, rozbor [U3-nalezy.md](U3-nalezy.md) oddíl 5). Větev `m16-periph`, nic není sloučené do `f10`, žádný tag. Desky se neměřily, všechno je z protokolů `calibration/2026-12-19-<UID>-run<k>.log`.

## Shrnutí

- **Shoda s čipem:** emulátor s novou tabulkou `ch32v003` 2.0.0 reprodukuje **1600 z 2054** měření (dřív 1425). Zbylých 454 je vyjmenovaných přesně (případ, konfigurace, N, čip, emulátor, důvod) v `packages/core/test/vectors/calibration-residuals.json`; test `calibration-chip.test.ts` porovná všechny čtyři etapy se všemi čtyřmi protokoly a seznam hlídá. **394 z nich je volání ze flash do SRAM a zpět (Q8),** kde rozhodnutí zachovalo hodnoty.
- **Změny modelu** přesně v rozsahu rozhodnutí: Q1 (datový přístup drží sběrnici), Q2 (přesměrování čeká na rozpracované slovo, bez parametru), Q3 (při vstupu jen první slovo obsluhy), Q4 (výjimka jako přerušení, `exec.ecall.*` zrušeny), Q6 (`dma.cpu.stall` 0), Q7 (`dma.req.delay`, `dma.tc.delay`), `wake.standby` jen `tolerance`. Q5 (b) a Q8 vyhodnocené po Q1: bez změny, zbytek níže.
- **Formáty:** stav čipu 15, relace 19, tabulka formátu 3 (formát 1 a 2 se odmítne srozumitelnou chybou); `ch32v00x` převedená na formát 3 (1.0.0, bez nových měření, zdroj odhad).
- **Rychlost:** smyčky z flash na 48 MHz (`LATENCY` 1) a 16bitová smyčka v SRAM asi o 7 % pomalejší, desky s DMA asi o 6 %; ostatní smyčky 2 až 3,5 % (oddíl 6). Nad původní mezí 5 %, **zadavatel to 2026-12-20 přijal** (Q-039).
- **Rozhodnutí zadavatele 2026-12-20 a jeho provedení: oddíl 9.** Tabulka `ch32v003` 2.0.1 (`fetch.sram.enter` 1) dává **1701 z 2054**; pravidla Q1 až Q4 a nové hodnoty platí jen pro CH32V003, CH32V00x se chová jako před U4. **Výsledek potvrzený 2026-12-20 („Potvrzuji M16.“), tag `m16`.**

## 1. Co se změnilo v kódu

| Kde | Co |
|---|---|
| `cpu/dispatch.template.txt` (→ `cpuDispatchCal*.ts`), `cpu/fetchslots.ts` | Q1: čtení a zápis do paměti, ze které běží kód, volá `busData` (jedna funkce pro horkou smyčku i model): přístup začne `exec` taktů po začátku instrukce, nejdřív nechá předvýběr začít slova, která může začít dřív (instrukce na ně čeká), pak drží sběrnici `same` taktů (`fs[BUS_FREE]`); každé další slovo začne nejdřív potom. Q2: při přesměrování, když slovo starého proudu trvá déle než takt (flash s `LATENCY` ≥ 1), inline kopie `CalibratedTimingModel.redirectAt` |
| `timing/model.ts` | `dataSame`, `redirectAt`, `dmaReqDelay`, `dmaTcDelay`; třída `ECALL_EBREAK` nese `ctrl.trap` (horká smyčka ji nepřičítá) |
| `cpu/cpu.ts` | Q3, Q4: `trap` účtuje výjimku jako přerušení (`ctrl.trap` + max(čtení tabulky, HPE)), `handlerFetch` připraví proud obsluhy (první slovo během vstupu, další po vstupu bez ukládání HPE) |
| `peripherals/dma.ts` | Q7: `due` (žádost pulzem a kanál paměť → paměť od `EN` až `dma.req.delay` po ní), příznaky `HTIF`/`TCIF` událostí `DMA_FLAG` `dma.tc.delay` po přenosu; stav DMA tři pole navíc |
| `timing/params.ts`, `table.ts`, `tables/*.json` | formát 3, nové a zrušené parametry, tabulka `ch32v003` 2.0.0 a `ch32v00x` 1.0.0 |
| `scripts/lib/calibration.mjs` | `data.*.same` podle nového významu (`u − slovo`), nové `deriveStage4` (parametry etapy 4, `ctrl.trap`, `dma.req.delay`, `dma.cpu.stall`, kontroly výjimek) |
| testy | `calibration-chip.test.ts` (všechny etapy, přesný seznam zbytku), `calibration-emulator.test.ts` (validační test na závěrečných protokolech), společný `helpers/calibrationChip.ts`, předpovědi `vectors/emulator-protocol*.log` přegenerované, výjimky v testech sond (oddíl 4) |

## 2. Q1 až Q8: provedení a výsledek

| # | Provedeno | Výsledek na protokolech |
|---|---|---|
| Q1 | (a) jako výše. Doba držení sběrnice (`same`) se odvozuje z bloku v téže paměti: `u − slovo` (čtení SRAM 1, zápis SRAM 2, čtení flash `LATENCY` 0: 1, `LATENCY` 1: 2). Varianty začátku přístupu jsem porovnal: od začátku instrukce 487 neshod, se shodou času ve prospěch předvýběru 580, zvolená 454 | opraveno 90 měření (`J2.*`, `C3.CLW.FLASH`, `LOAD.FLASH.W32.C16`, `C4.RT.*.RAM.HPE.T`, `IRQ.RET.DIRECT.RAM.HPE`); 10 se rozešlo (návrat z obsluhy v SRAM bez HPE, oddíl 3) |
| Q2 | z Q1 sám **nevyšel** (`J1.LOOP.C16.*` dál o takt), proto pravidlo bez parametru: nový proud počká na slovo, které předvýběr starého proudu čte | opraveno všech 48 měření nálezu 2 (`J1.LOOP.C16.*`, `J1.JUMP.MIS`, `JALR.CJ*R.C16`, `C1.ALU16.OUT`, `C1.C16X8.MIS`, `ALU.C32.MISALIGNED`) |
| Q3 | (a); **výklad u HPE:** „po vstupu“ = po vlastním vstupu (`irq.entry.*`, u výjimky `ctrl.trap`, a čtení tabulky), ukládání HPE jde do SRAM souběžně. S doslovným „až po celém vstupu“ by vyšly o 1–2 takty pomaleji `J3.VTF.FLASH.MIS.HPE.E`, `J3.TABLE.FLASH.MIS.HPE.E`, `J3.VTF.FLASH.ALU1ST.HPE.E` (čip 18, 18, 19) | opraveny 3 vstupy (`J3.VTF.FLASH.MIS.E`, `J3.TABLE.FLASH.MIS.E`, `J3.VTF.FLASH.ALU1ST.E`); návrat `J3.*.FLASH.MIS.HPE.R` (2 měření) zůstává |
| Q4 | (a) | opraveny všechny `EXC.*.E` (4) |
| Q5 (b) | po Q1 zkontrolováno: počty `J4.*.CNT` dál o jednu menší než na čipu při stejné době vstupu, `J4.*.LWF.T` o takt delší; pravidlo ani parametr nepřibyly | zbývá 8 měření |
| Q6 | (a) | `DMA.STALL.SRAM.ALU.ON` sedí |
| Q7 | (a): `dma.req.delay` 3, `dma.tc.delay` **5** (doporučení uvádělo 2 „po posledních datech“; čip ale zapisuje data přenosu 3 takty po jeho čtení a model data zapisuje v okamžiku přenosu, takže od přenosu je to 5; stejná struktura, jiná hodnota) | sedí `C5.TS.*`, `C5.M2M.TC.K`, `C5.M2M.FIRST.K`; zbývá `C5.M2M.LAST.K` (o 3, data) a `DMA.M2M.*` (čekací smyčka, o 3 až 6) |
| Q8 | po Q1: Q1 rozdíl `ret` / `lw` při skoku do SRAM nevysvětlí (první instrukce `lw CNT` čte jádrovou sběrnici, Q1 se jí netýká); `fetch.sram.enter` a `fetch.depth` beze změny | zbývá 394 + 14 měření, oddíl 3 |
| `wake.standby` | `tolerance` 96 (asi 4 µs) | – |

**Q2 jen u skoků:** zkusil jsem čekání na rozpracované slovo i u vstupu do přerušení (vstup je také nový proud, J1): rozbilo by všech 46 změřených vstupů o takt (`irq.entry.base` byl odvozený bez něj) a `IRQ.PHASE.*` by nespravilo. Nezavedeno.

## 3. Co zbývá (454 měření, `vectors/calibration-residuals.json`)

| Důvod | Měření | Emulátor − čip | Případy |
|---|---|---|---|
| Q8: volání ze flash do SRAM a zpět (`fetch.sram.enter` 2) | 394 | +1 (342), +2 (52) | všech 78 případů s kódem v SRAM: `C1.*.IN`, `C2.CALL.*.IN` a celé případy `*.RAM` etap 1 a 4; ve 24 MHz s `LATENCY` 0 téměř všechny (224), ve 48 a 24 MHz s `LATENCY` 1 jen ty, které se nevyrovnají návratem (po 85) |
| Q8: `fetch.depth` (`FETCH.AFTERSLOW`, flash `LATENCY` 1) | 14 | −1 (k = 2), +1 (k = 3 … 8) | čip 26 27 29 29 31 … 39, emulátor 26 27 28 30 32 … 40 |
| návrat z obsluhy v SRAM bez HPE | 12 | −1 | `IRQ.RET.*.RAM`, `J3.*.RAM.*R`, `EXC.*.DIRECT.RAM.R`, `C4.RT.*.RAM.T`: čip je o takt pomalejší než z obsluhy ve flash, s HPE ne. Do U4 to schovávalo staré J2 (`sw` v obsluze o takt dražší). Odtud trvá nesoulad struktury importu `irq.hpe.pop` (flash 8, SRAM 7): **nezmizel**, jen je teď vidět na návratu bez HPE |
| C1 `OUT`: osm čtení (SRAM, GPIO) nebo zápisů (SRAM) z kódu v SRAM před návratem | 9 | −1 | `C1.LW.SRAM.OUT`, `C1.SW.SRAM.OUT`, `C1.LW.GPIO.OUT` (n = 8) ve třech konfiguracích; u čtení GPIO jde o periferii, ne o paměť kódu |
| DMA: čekací smyčka (`c.lw INTFR; c.andi; c.beqz`) | 9 | −3 (N32), −6 | čip vidí `TCIF` po 8 taktech smyčky, model po 7 (`c.beqz` na 4k) |
| Q5 (b) | 8 | −1 (počty), +1 (`LWF.T`) | `J4.*` |
| DMA: data přenosu o 3 takty později | 3 | −3 | `C5.M2M.LAST.K` |
| fáze přerušení proti smyčce 2taktových instrukcí | 3 | −2 | `IRQ.PHASE.ALU/LOAD/STORE`: čip 13–14, emulátor 12–13 (`JUMP` a `TICK.RUN` v rozptylu) |
| návrat z obsluhy ve flash na 4k + 2 s HPE | 2 | −1 | `J3.VTF.FLASH.MIS.HPE.R`, `J3.TABLE.FLASH.MIS.HPE.R` |

**Q8 jen daty:** `fetch.sram.enter` = 1 by dalo **1701 z 2054**. Úplná shoda by chtěla nové pravidlo (vstup do SRAM stojí podle `LATENCY` a podle první instrukce cíle), které rozhodnutí vyloučilo. **Zadavatel 2026-12-20 rozhodl `fetch.sram.enter` = 1; provedeno, zbytek po změně v oddílu 9.** (Oprava: 172 opravených a 71 rozbitých měření je ve 24 MHz s `LATENCY` 0, ne ve 48 a 24 MHz s `LATENCY` 1, jak tu stálo: s `LATENCY` 1 dávají hodnoty 1 a 2 stejné časy.)

Nic z toho není schované do `tolerance`: jediná nová `tolerance` je u `wake.standby` (rozptyl, rozhodnutí 5.9); `irq.*` a `sync.exti` mají dál 1 z rozptylu uvnitř běhu (`IRQ.PHASE.*`, `IRQ.TICK.RUN` 12–14 na obou kusech).

## 4. Řádky „Vrátit se“ a výjimky v testech sond

Všechny testy sond `*-chip.test.ts` jsem s novým modelem pustil (průzkumy TIM, USART, ADC, RCC, FLASH, PWR, jádro, GPIO, DMA, spánek a čtyři testy dvou desek). Řádky tabulky „Vrátit se při změně časování“ z [U2A-nalezy.md](U2A-nalezy.md) a co se v testech změnilo:

| Řádek (sonda, test) | Čip | Emulátor dřív → teď | Výjimka |
|---|---|---|---|
| `dma.latency` (`probe_tim_a`, `tim-chip`) | 3 3 3 3 4 4 4 4 | 0 → **stejně jako čip** | **odstraněna** (Q7) |
| `dma.sr` (`probe_adc_b`, `adc-chip`) | 50=10 62=12 65=10 | 50=10 → **stejně** | **odstraněna** (Q7) |
| jedenácté `a3` (`probe_core_a1`, `core-chip`; SysTick předchozího případu podle doby výpisu, mimo tabulku) | 30230073 b:p9:0:-:0 | …:1:… → **stejně** | **odstraněna** (závisí na době výpisu, může se pohnout znovu) |
| `dma.sram` (`probe_usart_a`) | přechody 11, 27, 43, … | 10, 26, … (zdržení CPU) → 12, 28, … | zůstává: perioda sedí (Q6), přenos o takt později než na čipu |
| `dma.sr` (`probe_usart_a`, `probe_usart_b`) | `TXE` smazán 6 až 7 taktů po žádosti (zdroj ve flash), `RXNE` 4 | 0 → 1 až 3, 3 | zůstává: model 3 (`dma.req.delay`), další parametr se podle rozhodnutí Q7 nenavrhuje (A-039) |
| `val.dma.1`, `val.dma.2` (`probe_flash_a3`, `NOT_EMULATED`) | 52 (zdroj flash), 43 (SRAM) | 35, 35 → 48, 48 | zůstává (zdrojová paměť přenosu se nemodeluje) |
| `irq.latency` (`probe_tim_a`) | TIM1 13 3 16 …, TIM2 16 6 19 … | stejné pro oba časovače | zůstává (Q1, Q3 nevysvětlí: obsluhy na jiných adresách) |
| `val.irq.latency` (`probe_adc_b`, `NOT_EMULATED`) | 136 | 135 → 135 | zůstává |
| `race.0` až `race.2` (`probe_pwr_b3`) | okno zaseknutí 41 až 45 taktů | posunuté o 2 → `race.0` a `race.1` se změnily v posledních pozicích (11111122 → 11111222), `race.2` a `race.3` beze změny | zůstává (hodnoty emulátoru přepsané) |
| `c5.wfi.2`, `c6.*`, `c7.3`, `c7.4`, `b6.4`, `b6.5` (`probe_core_a*`) | o jednu až dvě instrukce později | beze změny | zůstávají (pořadí přijetí přerušení proti instrukcím, souvisí s Q5 b, struktura beze změny) |
| `d4.*` (`probe_core_b1`) | za zápisem `SYSRESET` ještě jedna instrukce | beze změny | zůstává (mimo Q1 až Q8) |
| `stk.*.sr` (`probe_rcc_b`) | `CNTIF` o takt po shodě | beze změny | bez výjimky (řádky sedí); posun žádosti SysTicku s `irq.pend.delay` o 1 menším jsem nedělal: rozhodnutí ho neobsahuje a žádný případ ho od dnešního stavu neodliší |
| `val.sw.cost.*` (`probe_rcc_a`, `NOT_EMULATED`) | přepnutí SYSCLK asi 0,1 µs | beze změny | zůstává (mimo Q1 až Q8) |
| `adc.pd3` (`probe_link1`, `twoboard-link-chip`, pravidlo `near:1`) | 80 | 81 → **80 na obou deskách** | **odstraněno** |

**Nové rozdíly, které změna modelu přinesla** (výjimky doplněné s důvodem):

- `val.div8.*` (`probe_rcc_b`, `NOT_EMULATED`): fázová sonda děličky SysTicku posouvá fázi smyčkou `for (w …) nop` (`c.nop` na 4k + 2 jako cíl skoku, `c.addi`, `c.j` na 4k + 2, `c.bnez` na 4k). Iterace trvá s Q2 v modelu 12 taktů (`c.j` čeká na slovo, které předvýběr čte o dvě slova dál), na čipu lichý počet: model proto vidí jen každou druhou fázi (`hi` = 31), čip všech osm. Bez Q2 by sonda seděla (ověřeno). Kalibrační případy tento vzor nemají (`J1.LOOP.C16.K2` se stejným „slovem o dvě dál“ Q2 potvrzuje, cíl skoku tam ale leží na 4k). **Rozlišující případ k měření** (návrh do soupisu, neměřeno): smyčka vstupující na 4k + 2 (`c.nop` na 4k + 2, `c.addi`, `c.j` na 4k + 2 na `c.bnez` na 4k zpět) ve 48 MHz z flash, takty na iteraci (model 12, bez Q2 11).
- `mixed-board.test.ts` (CH32V003 jako master I2C, CH32V006 jako slave, firmware `i2c_master_slave`): první čtený bajt je teď 0x80 místo 0x00 („BAD“). Způsobuje to Q2 na jádru V2C (tabulka `ch32v00x` jsou odhady převzaté z V2A, `LATENCY` 2 = slovo 3 takty): obsluha slave, která čeká ve `wfi`, doběhne o několik taktů později; bez Q2 na V2C vychází „ok“. CH32V00x zadavatel nemá (Q-027), nic z toho není změřené. Test teď hlídá nový výstup s vysvětlením; rozhodnutí, zda Q2 platí i pro V2C, je v Q-039.
- `val.lsi.again.*` (`probe_rcc_a`): dva kusy dávají 464 a 494 taktů (LSI kusů se liší o 6,3 %), emulátor teď 494; tolerance porovnání 6 % → 7 % podle rozptylu kusů (jako u `val.pll.settle`).

## 5. Zbytek M16 (`faze/F7-kalibrace.md`)

- **Každý parametr tabulky má v `TIMING.md` ID měření a odvození:** 47 parametrů odvozuje import ze závěrečných protokolů (odkaz na případ a protokol v `ref`); `dma.tc.delay` ručně (`C5.M2M.TC.K`, `C5.TS.*.TCIRQ`); `wake.*`, `irq.wake`, `sync.gpio.indr` a `irq.pend.delay` z dřívějších sond (etapy je neměří); bez měření zůstaly `exec.jal.c16`, `exec.load.c16`, `exec.store.c16` (rovné 32bitovým, kontrolní případy sedí), `exec.wfi.c32`, `data.debug.store` (zápis do `DMDATA` patří terminálu) a `fetch.sram.word` (1, omezeno shora `ALU.C32` v SRAM). Srovnání: [../TIMING.md](../TIMING.md) „Tabulka `ch32v003` 2.0.0“.
- **Osm řádků `hwcheck`, které se liší od emulátoru** (`2026-12-19-merged-4-report.txt`), jsou **hodnoty závislé na běhu**, žádný rozdíl chování: `DEBUGCSR dpc` (0x3D6, 0x43C: kde programátor zastavil jádro; emulátor 0), `dscratch0/1` (0x200006AB, 0x80: zbytek ladicího kódu programátoru), `CSRDUMP 340` (`mscratch` = 0x20000000: startovací kód ho plní z `t0`, ve kterém po resetu programátorem zůstala hodnota bootloaderu; emulátor má v `t0` vylosovaný obsah, A-027), `CSRDUMP 7c0` (`DBGMCU_CR` = 0x300 nastavil programátor, A-011; emulátor 0 a řádek nevypíše) a dvě slova pod rámcem HPE (`sp+0`, `sp+4`: čip je nechá být, A-034, jsou v nich zbytky dřívějších výpisů, které se v emulátoru liší čísly).
- **`HWCHECK.RESET_STATE`, A-027, `ramInit`:** po `SYSRESET` zůstávají x1 až x15 i SRAM (značka přežila) na obou kusech, emulátor stejně; po resetu programátorem má čip v registrech zbytky bootloaderu (pro kus skoro stejné) a v SRAM data předchozího programu, emulátor po nahrání losuje jako po zapnutí (`ramInit` `random`). Nic se nemění: nahrání v emulátoru je zapnutí, A-027 to zapisuje.
- **A-028 (variace):** rozptyl uvnitř běhu potvrdil dnešní rozsahy: latence přerušení ±1 (`IRQ.PHASE.*`, `IRQ.TICK.RUN` 12–14), probuzení z `wfi` po mřížce (`IRQ.TICK.WFI` 2771–2783, `wake.*` 1 až 2), DMA s přerušením ±1 (`C5.TS.P2M.TCIRQ` 23–25). Náběh PLL měřený SysTickem se v závěrečném měření neopakoval (sonda `probe_rcc_a`, 2026-12-16).

## 6. Rychlost

Podrobně [../BENCHMARKS.md](../BENCHMARKS.md), oddíl „M16: model po U4“ (proti `766d4f7`, střídavě, nejlepší běh ve dvou kolech):

| Smyčka / deska | Rozdíl |
|---|---|
| 32 bit a 16 bit z flash, `LATENCY` 0 | −2,9 %, −3,4 % |
| 32 bit z SRAM | −1,6 % |
| **16 bit z SRAM** (kód i data v SRAM: Q1 na každém přístupu) | **−7,3 %** |
| `ecall` | −1,8 % |
| **32 bit a 16 bit z flash, `LATENCY` 1** (skutečný firmware na 48 MHz: Q2 na každém provedeném skoku) | **−7,1 %, −7,1 %** |
| desky s DMA (`adc_dma_opamp`, `dma_scheduled_io`) | asi −6 % |

- Prototypy U3 měřily jen `LATENCY` 0, kde Q2 nic nedělá, a Q1 v podobě, která nečekala na rozpracovaná slova; odhad „kolem −3 %“ proto platil jen pro tu podobu.
- Co jsem zkoušel: Q1 jako proměnná v každé instrukci (4 až 7 % u všech smyček), jako funkce v místě přístupu (dnešní), jen v osmi případech load/store, mikrooptimalizace `busData` (bez zlepšení); Q2 jako volání metody (13 až 16 % na `LATENCY` 1) a inline (dnešní, 7 %). Levná podoba Q2 z prototypu U3 by ztratila všech 48 měření Q2.
- **Předloženo zadavateli (Q-039):** (a) přijmout asi 7 % u kódu, kterého se Q1 a Q2 týkají (běžný firmware na 48 MHz z flash), (b) dál optimalizovat, (c) Q2 zjednodušit nebo nechat volitelné (ztráta 48 měření). **Rozhodnuto 2026-12-20: (a)**, „Zpomalení do 10 % mi nevadí, řekl bych že se to dalo očekávat.“ Po oddělení pravidel pro CH32V003 (oddíl 9) je horká smyčka CH32V003 beze změny a CH32V00x má zase rychlost z `766d4f7`.

## 7. Co zadavatel potvrzuje nebo rozhoduje

Zapsáno jako Q-039 v [../QUESTIONS.md](../QUESTIONS.md). Rozhodnuto 2026-12-20 (oddíl 9), výsledek potvrzený 2026-12-20.

## 8. Kontroly

Úplný běh `pnpm test`, `pnpm lint`, `pnpm typecheck` na čistém stromu `71f8aba` (poslední commit s kódem `a7147da`), 2026-12-20: vše zelené (core 105 souborů / 1605 testů, 4 přeskočené, z toho dvě srovnání s předpovědí etap 1 a 2, která se při změřených protokolech nepouštějí; cli 43, docs 12, gdb 61, desktop 237). Výstup: `/home/otik/.config/Claude/side-session-notes/local_2af9823a-63f8-4a81-a614-b87d3e5a3000/m16-periph-u4-checks-8022972.out`.

**Po rozhodnutí 2026-12-20:** Úplný běh (`pnpm test`, `pnpm lint`, `pnpm typecheck`) po rozhodnutí 2026-12-20, 2026-12-20, vše zelené: core 105 souborů / 1607 testů (4 přeskočené), cli 43, docs 12, gdb 61, desktop 237. Běžel na `69a700f` s jedinou necommitnutou změnou (odvození `fetch.sram.enter` z `ALU.C16`), která pak beze změny vznikla jako `28382f5` (poslední commit s kódem; hash diffu ve výstupu). Předchozí běh na `e6c0f7d` padl v `apps/cli` `calibrate.test.ts` (odvození z `C1.NONE.IN`, oddíl 9.1). Výstup: `/home/otik/.config/Claude/side-session-notes/local_354190ea-aee3-436f-af90-a5a0e51bd08d/m16-periph-u4b-checks-final.out`.

## 9. Rozhodnutí zadavatele 2026-12-20 a provedení

**Rozhodnutí (doslova, Q-039):**
- „Zpomalení do 10 % mi nevadí, řekl bych že se to dalo očekávat.“ Změřené zpomalení (asi 7 %) je přijaté.
- Tři výklady při provedení (Q3 u HPE, `dma.tc.delay` 5, Q2 jen u skoků) přijaté: jsou blíž čipu a bez vlivu na funkčnost.
- „Všechny tyto měřené a kalibrované věci platí jenom pro ch32v003.“
- Souhlas s oběma návrhy: `fetch.sram.enter` = 1 (data) a pravidla U4 jen pro CH32V003, CH32V00x zpět k chování před U4.

### 9.1 `fetch.sram.enter` = 1 (tabulka `ch32v003` 2.0.1)

- **Import** (`scripts/lib/calibration.mjs`) odvozuje parametr nově z `ALU.C16` ve 24 MHz s `LATENCY` 0, N = 8: `.RAM` − `.FLASH` + `fetch.flash.word.l0` − `fetch.sram.word` = 17 − 16 + 1 − 1 = **1**, na čipu i v modelu. Poznámka v `ref` a v importu: prázdný blok (`EMPTY` 24M.ACTLR0) dává 2 a `C1.*.IN` ve 48 MHz trvá na čipu 6 taktů, v modelu 7 (známá odchylka, hodnota 1 je podle rozhodnutí zadavatele). Zadání původně jmenovalo `C1.NONE.IN` ve 48 MHz (na čipu taky 1), model tam ale dává 7 s hodnotou 1 i 2, takže emulátor měřící sám sebe (`apps/cli` `calibrate.test.ts`, kulatý oběh) vrátil 2 a tabulka neprošla validací; koordinační session proto rozhodla odvozovat z `ALU.C16`. `emu calibrate --merge` čtyř závěrečných protokolů dá přesně tabulku 2.0.1 (žádný rozdíl), takže hodnotu nepřepíše. Protokol jádra V2C se odvozuje jako dřív z `EMPTY`.
- **Shoda: 1701 z 2054** (2.0.0: 1600), ověřeno `emu calibrate --merge` i testem `calibration-chip.test.ts`; seznam zbytku (353) přepsaný (`UPDATE_CALIBRATION_RESIDUALS=1`), předpovědi `emulator-protocol.log` a `emulator-protocol4.log` přepsané (`UPDATE_EMULATOR_PROTOCOL=1`, změnily se jen řádky `24M.ACTLR0.RAM`).
- **Kde se to projeví:** jen ve 24 MHz s `LATENCY` 0: 172 měření opraveno (emulátor byl o takt pomalejší), 71 nově o takt rychlejší než čip, 52 se přiblížilo (z +2 na +1). Ve 48 a 24 MHz s `LATENCY` 1 dávají hodnoty 1 a 2 stejné časy (ověřeno: 0 i 3 už časy posunou), zbylých 85 + 85 měření tam o takt pomalejších nespraví žádná hodnota. V oddílu 3 stálo, že se opraví měření s `LATENCY` 1: to byla chyba popisu, celkové číslo sedí.

| Důvod (`calibration-residuals.json`) | Měření | Emulátor − čip |
|---|---|---|
| Q8: volání ze flash do SRAM a zpět (`fetch.sram.enter` 1) | 293 | +1 (85 ve 48 MHz, 85 ve 24 MHz s `LATENCY` 1, 52 ve 24 MHz s `LATENCY` 0), −1 (71 ve 24 MHz s `LATENCY` 0) |
| Q8: `fetch.depth` (`FETCH.AFTERSLOW`) | 14 | ±1 |
| návrat z obsluhy v SRAM bez HPE | 12 | −1 |
| C1 `OUT`: osm čtení / zápisů z kódu v SRAM | 9 | −1 |
| DMA: čekací smyčka | 9 | −3, −6 |
| Q5 (b) | 8 | ±1 |
| DMA: data přenosu o 3 takty později | 3 | −3 |
| fáze přerušení proti smyčce 2taktových instrukcí | 3 | −2 |
| návrat z obsluhy ve flash na 4k + 2 s HPE | 2 | −1 |

**Testy sond po změně** (všechny `*-chip.test.ts`: TIM, USART, ADC, RCC, FLASH, PWR, jádro, GPIO, DMA, spánek, čtyři testy dvou desek): pohnul se jen `probe_link` část 1 (`twoboard-link-chip.test.ts`): `adc.pd3` a `adc.pc2` dávají na obou deskách 79 a 69, čip 80 a 70. Sonda spouští hranu a čte `STRT` rutinami v SRAM volanými z flash (`j_*`, `strt_time`), proto je zkrácení vstupu do SRAM vidět. Výjimka `[AB].adc.(pd3|pc2)` s pravidlem `near:1` a důvodem (do U4 tam byla pro `adc.pd3` stejná, U4 ji odstranil). Ostatní řádky oddílu 4 beze změny.

### 9.2 Pravidla U4 jen pro CH32V003

- **Přepínač v popisu čipu:** `core.timingRules` (`packages/core/src/chips/*.chip.json`, typ `CoreTimingRules` v `chips/chip.ts`) se čtyřmi přepínači `busData` (Q1), `redirectWait` (Q2), `handlerFirstWord` (Q3), `trapAsInterrupt` (Q4) a `ref`. CH32V003 má všechny zapnuté, CH32V00x vypnuté. Žádná globální konstanta (ZADANI.md §1.2).
- **Horká smyčka:** šablona `cpu/dispatch.template.txt` má značky `//@rule:<pravidlo>`, `//@rule:!<pravidlo>`, `//@rule:a|b` a bloky `//@rule-begin:…`; řádek může mít víc značek (`//@cal @rule:busData`). `scripts/gen-dispatch.mjs` předá pravidla jádra do `expand` (`scripts/lib/dispatch.mjs`), čipy se stejným jádrem se musí v pravidlech shodovat. Výsledek: `cpuDispatchCal.ts` (V2A) je stejný jako po U4, `cpuDispatchCalV2C.ts` stejný jako v `766d4f7` (obojí kromě dvou řádků komentáře v hlavičce).
- **`Cpu.trap` a `raise`:** Q3 (`handlerFetch`) a Q4 (výjimka jako přerušení) podle `core.timingRules`; bez nich staré J3 (fetch obsluhy od přijetí, obsluha v SRAM s HPE od konce vstupu) a výjimka: `irq.hpe.push` při HPE, pak `ctrl.trap` v `raise`, bez čtení tabulky.
- **Tabulka `ch32v00x` 1.0.1** (formát 3): hodnoty 0.4.0 z 2026-12-13 (`ctrl.trap` 1, `data.ahb.load` 2, `dma.cpu.stall` 1, `data.sram.load.same` 0, `data.sram.store.same` 1, `data.flash.load.same.l0/l1/l2` 0/1/1, `fetch.sram.enter` 2), `dma.req.delay` a `dma.tc.delay` 0, bez zrušených `exec.ecall.*` (horká smyčka je nikdy nepřičítala).
- **Import:** pro protokol V2C odvozuje `data.*.same` vzorcem J2 (kód ve stejné paměti minus v jiné) a `fetch.sram.enter` z `EMPTY` jako dřív; test `calibration-v00x.test.ts` (odvozené hodnoty = tabulka) prochází.
- **Ověřeno:** `vectors/emulator-protocol-v00x.log` je bajtově stejný jako v `766d4f7`; nový test v `chips.test.ts` (značky pravidel, CH32V003 zapnuté, ostatní vypnuté, čipy se stejným jádrem a jinými pravidly odmítnuté). Stav čipu ani formát relace se nezměnily (pravidla nejsou stav, rozložení stavu je pro obě jádra stejné), verze zůstávají 15 a 19.
- **`mixed-board.test.ts` (CH32V003 master, CH32V006 slave): „slave 10: 00 5a a0 ok“ se nevrátilo**, zůstává „80 5a a0 BAD“. CH32V006 se přitom chová přesně jako před U4 (viz výše). Rozhoduje master CH32V003 se změřeným modelem: se změřeným `data.ahb.load` 1 (do U4 odhad 2) první bajt prohraje závod s obsluhou slave, která čeká ve `wfi`. S hodnotou 2 na CH32V003 vychází „ok“ (vyzkoušeno, s vypnutými pravidly na CH32V003 dál „BAD“); ostatní hodnoty 2.0.1 a `fetch.sram.enter` výsledek nemění. Výrok U4 (oddíl 4), že „bez Q2 na V2C vychází ok“, platil pro tabulku `ch32v00x` 1.0.0 (V2C s `data.ahb.load` 1 a s Q1, Q3, Q4). Test hlídá dnešní výstup s tímto vysvětlením. Bez CH32V00x se nedá ověřit, který výsledek odpovídá čipu (Q-027).


### 9.3 Rychlost

Podrobně [../BENCHMARKS.md](../BENCHMARKS.md), oddíl „M16: pravidla U4 jen pro CH32V003“. Horká smyčka CH32V003 je tentýž kód jako po U4, **nezpomalila**: mediány nejlepších běhů ze šesti střídavých procesů −2 % (32 bit z flash, `LATENCY` 1), −1 % (16 bit), +2 % (`ecall`), smyčky s `LATENCY` 0 a v SRAM ±2 %, vše v rozptylu (nejlepší běh téhož kódu kolísá mezi procesy až o 12 %). CH32V00x má zase rychlost z `766d4f7` (tentýž kód). Zpomalení CH32V003 proti `766d4f7` zůstává asi 7 % (oddíl 6), přijaté zadavatelem.
