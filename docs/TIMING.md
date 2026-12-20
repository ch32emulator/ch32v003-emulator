# Model časování (TIMING)

Struktura modelu je v kódu (`packages/core/src/timing/`), všechna čísla jsou v tabulce `packages/core/src/timing/tables/ch32v003.timing.json` (ZADANI.md §5.11). Tento dokument popisuje strukturu, význam parametrů a **vzorce odvození parametrů z měření** kalibračním firmwarem (`docs/CALIBRATION.md`). Stav: model po závěrečném měření (2026-12-19, rozšíření J1–J5 podle [ANALYZA-Q024.md](ANALYZA-Q024.md) a Q1 až Q7 podle [ukoly/U3-nalezy.md](ukoly/U3-nalezy.md), oddíl „Rozšíření modelu“ níže), tabulka `ch32v003` 2.0.1 formátu 3. **Pravidla Q1 až Q4 a změřené hodnoty platí jen pro CH32V003** (rozhodnutí zadavatele 2026-12-20, Q-039): přepínač je v popisu čipu (`core.timingRules`), CH32V00x má model z 2026-12-13 a tabulku `ch32v00x` 1.0.1 (oddíl „Jádro V2C a tabulka `ch32v00x`“).

## Struktura (M1)

1. **Vykonání:** instrukce má základní takty podle třídy operace (`ALU`, `SHIFT`, `UPPER`, `BRANCH_NT`, `BRANCH_T`, `JAL`, `JALR`, `LOAD`, `STORE`, `CSR`, `MRET`, `ECALL_EBREAK`, `FENCE`, `WFI`) a podle formy (16 bit / 32 bit; třída existuje jen ve formách, které instrukční sada má). HINT a `c.nop` počítají jako `ALU`. Hodnoty se při dekódování uloží do záznamu cache (`cyc`), takže horká smyčka jen přičítá.
2. **Provedený skok:** každý provedený podmíněný skok, `jal`, `jalr`, `mret` a `fence` přičte `ctrl.flush` (znovunaplnění pipeline) a **vždy** začne nový proud fetch, i když cíl leží hned za ním (J1); podmíněný skok má navíc `exec.branch.t.*` (provedený) místo `exec.branch.nt.*` (neprovedený). `jalr` z kódu ve flash na cíl v SRAM stojí navíc `fetch.sram.enter`. Nový proud počká na slovo, které předvýběr starého proudu právě čte (Q2; jen CH32V003, `core.timingRules.redirectWait`).
3. **Vstup do výjimky:** synchronní výjimka (neplatná instrukce, chyba přístupu, `ecall`, `ebreak` bez debuggeru) vstupuje jako přerušení (Q4): `ctrl.trap` + max(`irq.entry.vector.abs` při tabulce adres, `irq.hpe.push`), první slovo obsluhy přijde během vstupu; `ecall` nic navíc. Jen CH32V003 (`core.timingRules.trapAsInterrupt`); CH32V00x jako do 2026-12-19: `irq.hpe.push` (s HPE), pak `ctrl.trap`, bez čtení tabulky, obsluha jako nový proud od konce vstupu.

4. **Fetch (M2):** instrukční sběrnice dodává 32bitová slova; předvýběr běží před vykonáváním nejvýš o `fetch.depth` slov. Čas jednoho slova je `fetch.flash.word.l0` / `.l1` (podle `FLASH->ACTLR.LATENCY`) pro flash a `fetch.sram.word` pro SRAM. **Každý provedený skok** (jakékoli PC, které nenavazuje na předchozí instrukci: provedený skok, `jal`, `jalr`, `mret`, vstup do výjimky) začne nový proud: první slovo cíle dorazí o jeden čas slova po přesměrování. Instrukce začne, až dorazila **všechna** slova, která zabírá (32bitová instrukce na adrese 4k + 2 zabírá dvě slova), a slovo se uvolní pro předvýběr, když instrukce za ním začala (issue). V ustáleném stavu proto 32bitové instrukce z flash při 48 MHz trvají `fetch.flash.word.l1` = 2 takty a komprimované 1 takt (dvě na slovo); první `fetch.depth` slov po pomalém úseku je už v bufferu („první dvě nekomprimované instrukce za 1 takt“, CaiB). Stav předvýběru (`fs`, kruhy příchodů a spotřeby) je součást stavu čipu a snímku.
5. **Datové přístupy (M2):** čekací takty navíc k instrukci podle oblasti: SRAM (`data.sram.load/store`), flash (`data.flash.load.l0/l1`, zápis CPU do flash se ignoruje), APB1/APB2 (`data.apb.*`), AHB (`data.ahb.*`: RCC, FLASH, EXTEN, později DMA), PFIC a SysTick (`data.core.*`), registry debug modulu (`data.debug.*`). Oblasti definuje `regionOf` v `bus/memmap.ts`. **Souběh s fetch (Q1, od 2026-12-19; dřív J2):** přístup do SRAM nebo flash, ze které zároveň běží kód, začne `exec` taktů po začátku instrukce, počká na slova, která předvýběr už čte, a drží sběrnici `data.<oblast>.<druh>.same` taktů; předvýběr mezitím nečte. Instrukce sama trvá déle jen o to čekání; zdržení se projeví, až předvýběr nestihne další slovo (za 16bitovými instrukcemi nebo před skokem se schová). Jen CH32V003 (`core.timingRules.busData`); CH32V00x má dál J2: `data.*.same` × počet slov kódu, která instrukce začíná, přičtené k instrukci.

**Zdržená instrukce a hranice dávky.** Instrukce se spustí v okamžiku, kdy dorazila všechna její slova; ten okamžik je její čas pro sběrnici a pro hranice dávek (ZADANI.md §6.2). Jestliže by se spustila až na nebo za limitem `runUntil` (nebo před ní má proběhnout událost plánovače), nespustí se: stav předvýběru zůstane beze změny, `runUntil` skončí a `Cpu.stallStart` říká, kdy instrukce začne. Výsledek proto nezávisí na délce dávek (test `fetch-model.test.ts`: kroky po 1–9 taktech dávají přesně stav jednoho dlouhého běhu).

6. **Vstupy (M4):** `sync.gpio.indr` = takty mezi změnou úrovně na pinu a viditelností v `GPIOx_INDR` (vstupní synchronizér, A-010). Instrukční model: 0. Hodnota 2 je potvrzená hranou časovače (2026-12-16, `probe_gpio_b`, [GPIO.md](GPIO.md)); etapa 2 (M6) ji z `BSHR` určit neumí.

7. **Přerušení (M6):** viz sekce „Přerušení“ níže (`irq.*`, `sync.exti`).

**Není modelováno** (kandidáti na rozšíření podle měření, §5.11.4): závislost na zarovnání v rámci řádku flash, rozdíl „první série v běhu“ (7 vs. 8 taktů v CaiB), vliv předchozí instrukce na latenci; zbytkové odchylky o 1 takt v oddílu „Rozšíření modelu“.

Instrukční model (`instruction`) počítá 1 takt na instrukci a výjimku též 1 takt. Kalibrovaný model (`calibrated`) čte všechny hodnoty z tabulky; chybějící nebo neznámý parametr je chyba (`TimingTableError`).

## Přerušení (M6)

**Struktura** (čísla jen v tabulce, kód v `cpu/cpu.ts` `trap`, `mret`, `service`):

```
žádost → přijetí     =  irq.pend.delay                      (žádost periferie nebo zápis do PFIC se stane přijatelnou až po tomto zpoždění, J4)
vstup do přerušení  =  irq.entry.base                      (každý způsob vstupu)
                     + irq.entry.vtf                        (VTF: místo tabulky registr PFIC; výchozí 0)
                     + max(irq.entry.vector.abs,            (mtvec MODE0 = 1, MODE1 = 1: čtení absolutní adresy z tabulky)
                           irq.hpe.push)                    (INTSYSCR.HWSTKEN; ukládání běží souběžně se čtením tabulky, J3)
                       první slovo obsluhy se žádá v okamžiku přijetí a přijde během vstupu, další až po vstupu bez ukládání HPE (Q3);
                       obsluha v SRAM s HPE čeká na konec ukládání
vstup do výjimky    =  ctrl.trap + max(irq.entry.vector.abs, irq.hpe.push)   (Q4; fetch obsluhy jako u přerušení)
návrat (mret)       =  exec.mret + ctrl.flush + irq.hpe.pop (jen když byl vstup s HPE: MPOP); nový proud počká na rozpracované slovo (Q2)
probuzení ze spánku =  první okamžik usnutí + wake.first + k · wake.period [HSI], který najde podmínku (žádost, událost)
                     + wake.start [HSI] + irq.wake [HCLK]   (k první akci jádra; instrukční model: hned)
                       žádost do wake.hang [HCLK] po usnutí: jádro se zasekne (A-037); do wake.near [HSI]: běží wake.near.start [HSI] + irq.wake po usnutí
probuzení ze standby =  žádost + wake.standby [HSI] + irq.wake [HCLK]   (bez mřížky; instrukční model: hned; docs/PWR.md, P18 a)
hrana → příznak EXTI =  sync.exti                           (od taktu hrany, A-010)
žádost DMA → přenos  =  dma.req.delay                       (pulz periferie, kanál paměť → paměť od EN; Q7)
přenos → HTIF / TCIF =  dma.tc.delay                        (Q7)
```

Vstup je každý jednotlivý způsob v tabulce `mtvec`: **jednotný vstup** (MODE0 = 0, báze = obsluha), **tabulka instrukcí** (MODE1 = 0: na `báze + 4n` je instrukce, typicky `j obsluha`; její provedení a přesměrování fetch platí běžným modelem, žádný zvláštní parametr), **tabulka adres** (MODE1 = 1) a **VTF** (nezávisle na `mtvec`). Instrukční model: vstup 1 takt, ostatní 0.

**Odvození parametrů z měření** (kalibrace etapa 2, `firmware/calibration2`, `docs/CALIBRATION.md`). Posloupnost: `lw a0,8(t0)` (CNT) · `sw a1,0(a2)` (spuštění přerušení) · handler: `lw t1,8(t0)` (CNT) … `mret` · 2 × `nop` · `lw a3,8(t0)`. Označení: `E(m)` = medián `IRQ.SW.<m>` (CNT v obsluze − CNT před spuštěním), `R(m)` = medián `IRQ.RET.<m>` (CNT po návratu − CNT v obsluze), `pre` = `exec.load + data.core.load + exec.store + data.core.store` (čtení CNT a spouštěcí zápis; 4 takty v tabulce z M2).

| Parametr | Vzorec |
|---|---|
| `irq.entry.base` | `E(DIRECT.FLASH) − pre − SYNC.NOPS.SW` (instrukce `nop`, které proběhnou, než je žádost přijatelná, stojí po 1 taktu; kontrola: `E(DIRECT.RAM)` = `E(DIRECT.FLASH)`) |
| `irq.entry.vector.abs` | `E(TABLE_ABS.FLASH) − E(DIRECT.FLASH)` |
| `irq.entry.vtf` | `E(VTF.FLASH) − E(DIRECT.FLASH)` |
| `irq.hpe.push` | `E(DIRECT.FLASH.HPE) − E(DIRECT.FLASH)` (kontroly: `E(TABLE_ABS.FLASH.HPE) = E(DIRECT.FLASH) + max(vector.abs, push)`, `E(DIRECT.RAM.HPE) = E(DIRECT.FLASH.HPE) + fetch.sram.word`) |
| `irq.pend.delay` | neodvozuje se (`SYNC.NOPS.SW` = 1 říká jen, že je to 3 nebo 4 takty); 3 posune okno `W-SLEEP-HANG` na naměřené |
| `irq.hpe.pop` | `R(TABLE_ABS.FLASH.HPE) − R(TABLE_ABS.FLASH)` (kontrola s `DIRECT.RAM`) |
| `irq.wake`, `wake.*` | z `CAL` se neodvozují (jedna délka spánku nestačí, import to hlásí); změřeno `firmware/wake_edge`: poslední a první doba spánku kolem hran mřížky na 48, 24, 8 a 3 MHz. `IRQ.TICK.WFI` je kontrola (čip 2776, emulátor 2772). `wake.hang`, `wake.near`, `wake.near.start`: `firmware/wake_window`, žádost posouvaná po 1 taktu kolem `wfi` na 48, 24 a 8 MHz |
| `wake.standby` | z `CAL` se neodvozuje; změřeno `firmware/probe_pwr_b` (`val.wake.*`): perioda AWU minus doba od první instrukce po probuzení do další události. Jen tabulky jádra V2A; tabulce změřené dřív než 2026-12-17 ho emulátor doplní z dodávané |
| `sync.exti` | `E(IRQ.EXTI.TABLE_ABS.FLASH) − E(TABLE_ABS.FLASH)` (obě žádosti čekají `irq.pend.delay`, rozdíl je synchronizátor; `SYNC.NOPS.EXTI` je kontrola) |
| `sync.gpio.indr` | `exec.store + data.apb.store + k`, kde `k` je první počet `nop` mezi zápisem do `BSHR` a čtením `INDR`, pro který `SYNC.GPIO.INDR.K<k>` vidí novou úroveň; `k = 0` znamená „neurčeno“ (viditelné hned za zápisem) |

`IRQ.PHASE.{ALU,LOAD,STORE,JUMP}` (přerušení SysTick přichází při smyčce 16 instrukcí téhož druhu, fáze se posouvá po 1 taktu) a `IRQ.TICK.RUN` ukazují rozptyl latence podle rozpracované instrukce. V emulátoru je 0–1 takt (jemnost převodu na čas). **Pokud na čipu vyjde víc (jako 27–30 u zveřejněné obsluhy), jde o jev, který struktura nevyjadřuje (závislost na rozpracované instrukci, §5.11.4): zastavit a předložit zadavateli.**

**Fit na zveřejněné měření** (`examples/exti_pin_change_isr/README.md`, 48 MHz, pin → pin, `firmware/exti_latency`: stejná „naked“ obsluha jako v příkladu, vyvolaná hranou generátoru na PD3 a pozorovaná jako vzestupná hrana PC1 v historii sítí; hlavní smyčka `nop`):

| Varianta (HPE vyp / zap) | Zveřejněno | Emulátor (`irq.entry.base` 7, `.vector.abs` 2, `.flash` 5, `.hpe.push` 1, `sync.exti` 2) |
|---|---|---|
| obsluha ve flash, „naked“ | 21 / 23 | 21,5 / 22,5 |
| obsluha ve SRAM, „naked“ | 16 / 15 | 14,5 / 15,5 |
| obsluha ve flash, `interrupt` (překladač WCH) | 28 / 29 | GCC prologue: viz níže |
| obsluha ve SRAM, `interrupt` (překladač WCH) | 23 / 28 | GCC prologue: viz níže |

Odchylka „naked“ obsluh je nejvýš 1,6 taktu (test v `interrupts-firmware.test.ts` povoluje 2: zveřejněný rozptyl téhož měření je 3 takty). Rozdíl mezi obsluhou ve flash a ve SRAM (5 taktů) model vysvětluje parametrem `irq.entry.flash` (hypotéza: nesekvenční přístup do flash po přesměrování stojí víc než slovo ve vyrovnaném proudu); obecné přesměrování fetch (skoky) se **nemění**, dokud ho nepotvrdí měření `CAL.JAL.*` / `CAL.IRQ.*` a zadavatel (§5.11.4). Řádek HPE v SRAM (15 < 16) model nevysvětlí (stackování nemůže zkrátit vstup; `irq.hpe.push` = 1 je kompromis mezi +2 a −1).

Řádky `interrupt` nejde s GCC reprodukovat: jejich 28 a 23 taktů pochází z překladače WCH, jehož prologue (uložení registrů) je delší než prologue GCC 14 (`addi sp ; sw a4 ; sw a5 ; li ; lui ; sw`, 6 instrukcí do prvního zápisu na PC1). `firmware/exti_latency` s GCC `interrupt` dává v emulátoru o 3 takty víc než „naked“ ve flash a ve SRAM o 3–4 takty méně než ve flash (test `a compiler-generated handler takes longer …`). Porovnání s překladačem WCH uzavře až měření (etapa 2).

## Odvození parametrů z protokolu `CAL v1`

Označení: `T(případ, N)` = medián (`med`) z řádku `CAL <případ> <konfigurace> n=<N>`; `u(případ) = (T(případ, 64) − T(případ, 8)) / 56` je počet taktů na jednotku sekvence (režie volání se odečte rozdílem). Linearitu kontroluje i `(T(8) − T(1)) / 7`; odchylka víc než o 5 % je nesoulad struktury (§5.11.4). Konfigurace `RAM` = sekvence běží ze SRAM (fetch ze SRAM bez čekacích taktů se považuje za nejblíže čistému vykonání, ověřuje se porovnáním `ALU.C16` a `ALU.C32` v RAM a flash).

| Parametr | Vzorec (konfigurace `48M.ACTLR1.RAM`, pokud není uvedeno jinak) | Poznámka |
|---|---|---|
| `exec.alu.c16` | `u(ALU.C16)` | published = 1 (CaiB) |
| `exec.alu.c32` | `u(ALU.C32)` | ve flash vychází přes 1 díky fetch (hypotéza propustnosti, §5.11.1 bod 2) |
| `exec.shift.c32`, `exec.upper.c32`, `exec.csr.c32`, `exec.fence.c32` | `u(SHIFT.C32)`, `u(UPPER.C32)`, … | |
| `exec.branch.nt.c32` | `u(BRANCH.NT.C32)` | |
| `exec.branch.t.c32`, `ctrl.flush` | `u(BRANCH.T.C32) = exec.branch.t.c32 + ctrl.flush + fetch.sram.word` (skok na následující instrukci začíná nový proud, J1); předpoklad `exec.branch.t.c32 = exec.branch.nt.c32` | kontrola: `JAL.C32`, `JAL.C16`, `BRANCH.T.C16` musí dát stejné `ctrl.flush` |
| `exec.fence.c32` | `u(FENCE.C32) − ctrl.flush − fetch.sram.word` | `fence` začíná nový proud jako skok |
| `fetch.sram.enter` | `T(ALU.C16, 24M.ACTLR0.RAM, 8) − T(ALU.C16, 24M.ACTLR0.FLASH, 8) + fetch.flash.word.l0 − fetch.sram.word` (17 − 16 + 1 − 1 = 1) | volání bloku v SRAM z flash; hodnota 1 podle rozhodnutí zadavatele 2026-12-20 (Q-039), čip i model dávají na tomto případu 1, takže emulátor měřící sám sebe hodnotu vrátí. Známá odchylka: prázdný blok (`EMPTY` 24M.ACTLR0) dává 2 a `C1.*.IN` ve 48 MHz trvá na čipu 6 taktů, v modelu 7 (s hodnotou 1 i 2). Jádro V2C (CH32V00x) jako dřív: `T(EMPTY, 24M.ACTLR0.RAM) − T(EMPTY, 24M.ACTLR0.FLASH) + fetch.flash.word.l0 − fetch.sram.word` |
| `exec.jal.c32` / `c16` | `u(JAL.C32) − ctrl.flush` / `u(JAL.C16) − ctrl.flush` | |
| `exec.jalr.c32` | `u(JALR.PAIR.C32) − u(UPPER.C32) − ctrl.flush − fetch.sram.word` | pár `auipc` + `jalr` |
| `exec.load.c32` | `u(LOAD.SRAM.W32) − (data čekací takty SRAM, M2)` | do M2 se klade rovno `u(LOAD.SRAM.W32)` |
| `exec.store.c32` | totéž pro `STORE.SRAM.W32` | `examples/function_in_ram` ≈ 2 takty `c.sw` do GPIO |
| `fetch.flash.word.l1` / `.l0` | `u(ALU.C32)` v konfiguraci `48M.ACTLR1.FLASH` / `24M.ACTLR0.FLASH` (v ustáleném stavu je instrukce omezená fetchí: takty na instrukci = takty na slovo) | `scripts/calibration-import.mjs` |
| `fetch.sram.word` | `u(ALU.C32)` v RAM, jen když je větší než `exec.alu.c32` | |
| `fetch.depth` | z chování první série (`ALU.C32.COLD`, počet instrukcí s 1 taktem na začátku) | ručně, import ho nevyvozuje |
| `data.<oblast>.load/store` | `u(LOAD/STORE.<oblast>.W32) − exec.load/store.c32` v RAM; pro SRAM z konfigurace `24M.ACTLR0.FLASH` (kód v jiné paměti než data, fetch nebrzdí) | `exec.load/store.c32` se klade rovno `exec.alu.c32` |
| `data.sram.load.same`, `data.sram.store.same` | `u(…SRAM.W32, 48M.ACTLR1.RAM) − fetch.sram.word` | Q1 (formát 3): blok přístupů v téže paměti je omezený sběrnicí, na instrukci slovo a přístup; u čtení, které samo trvá `u`, vzorec předpokládá držení sběrnice po celé čekání (do formátu 2: rozdíl proti kódu v jiné paměti, J2) |
| `data.flash.load.same.l1` / `.l0` | `u(LOAD.FLASH.W32, 48M.ACTLR1.FLASH) − fetch.flash.word.l1` / `u(LOAD.FLASH.W32, 24M.ACTLR0.FLASH) − fetch.flash.word.l0` | Q1, jako výše. Jádro V2C (bez Q1) dál podle J2: `u(…, kód ve stejné paměti) − u(…, kód v jiné paměti)` (`48M.ACTLR2.FLASH` − `.RAM`, `24M.ACTLR1.*`, `24M.ACTLR0.FLASH` − `.RAM`; SRAM `48M.ACTLR2.RAM` − `24M.ACTLR0.FLASH`) |
| `dma.transfer` | `(T(DMA.M2M.W.N64) − T(DMA.M2M.W.N8)) / 56` (kontrola: bajt a půlslovo totéž) | etapa 3; `dma.cpu.stall` se neodvozuje (J5) |

### Parametry z etapy 4 (dříve bez měření)

`u` je z konfigurace `48M.ACTLR1.RAM` (u smyček na iteraci), `f` = `ctrl.flush`, `w` = `fetch.sram.word`. Od U4 (2026-12-19) je import odvozuje (`deriveStage4` v `scripts/lib/calibration.mjs`) a tabulka `ch32v003` 2.0.0 je z nich; dřív ručně, [ukoly/U2A-nalezy.md](ukoly/U2A-nalezy.md).

| Parametr | ID měření | Vzorec |
|---|---|---|
| `exec.shift.c16` | `SHIFT.C16` | `u` |
| `exec.upper.c16` | `UPPER.C16` | `u` |
| `exec.branch.nt.c16` | `BRANCH.NT.C16` | `u` |
| `exec.jalr.c16` | `JALR.CJR.C16` (kontrola `JALR.CJALR.C16`) | `u − exec.alu.c16 − f − w` |
| `data.ahb.load` | `LOAD.AHB.W32`, `LOAD.AHB.FLASHIF.W32` | `u − exec.load.c32` |
| `data.ahb.store` | `STORE.AHB.W32` | `u − exec.store.c32` |
| `data.debug.load` | `LOAD.DEBUG.W32` | `u − exec.load.c32` |
| `data.debug.store` | – | neměří se (zápis do `DMDATA` patří terminálu) |
| `exec.mret.c32` | `MRET.LOOP`, `MRET.REF` | `(u(LOOP) − u(REF)) / 4 + exec.alu.c32 − f − w` |
| `ctrl.trap` | `EXC.ILLEGAL.DIRECT.RAM.E` (`48M.ACTLR1`) | `E − (exec.load.c32 + data.core.load)`: první slovo obsluhy se schová ve vstupu (Q4); kontroly `EXC.ECALL.DIRECT.RAM.E` = `EXC.ILLEGAL.DIRECT.RAM.E` (`ecall` nic navíc) a `EXC.*.TABLE.FLASH.E` = jednotný vstup + `irq.entry.vector.abs` |
| `exec.ecall.c16`, `exec.ecall.c32` | – | zrušeny (formát 3, Q4) |
| `fetch.depth` | `FETCH.AFTERSLOW` (`48M.ACTLR1.FLASH`), kontrola `FETCH.AFTERJUMP` | počet `k`, pro které `T(k) − T(k−1)` = `exec.alu.c32`; na čipu nepravidelné, nerozhodnuto |
| `exec.wfi.c32` | – | `wfi` bez usnutí se bezpečně neměří |
| `dma.cpu.stall` | `DMA.STALL.SRAM.ALU.ON/OFF` (etapa 3) | 0, když se `ON` a `OFF` rovnají (na čipu 1000 a 1000); jinak import hodnotu nechá (počet přenosů za dobu smyčky neví) |
| `dma.req.delay` | `C5.TS.P2M.LAT` n = 1 … 4 | žádost TIM2 → čtení `TIM2->CNT` přenosem (na čipu 3 u všech čtyř); kontrola `C5.TS.M2M.FIRST` |
| `dma.tc.delay` | `C5.M2M.TC.K`, `C5.TS.M2M.TCIRQ`, `C5.TS.P2M.TCIRQ` | import neodvozuje (oddíl „2026-12-19“ v „Rozšíření modelu“); 5, ověřuje validační test |

Zdroje publikovaných hodnot: CaiB/CH32V003-Architecture-Exploration `Analysis/InstructionTimingProcess.md` (komprimované ALU 1 takt/instrukci, nekomprimované 5 → 8 a 9 → 16 taktů v sérii, první série odchylka), `examples/function_in_ram/function_in_ram.c:47` (zápis do GPIO ≈ 2 takty), `examples/exti_pin_change_isr/README.md` (latence EXTI 15–29 taktů; použije se v M6).

## Jádro V2C a tabulka `ch32v00x` (M21)

Hlavička tabulky má pole `core` (`V2A`, výchozí u starších tabulek; `V2C`): určuje, které parametry tabulka musí mít. **Tabulka `ch32v00x.timing.json`** (CH32V002 … V007) má všechny parametry V2A a navíc `exec.mul.c32` (`mul`, `mulh`, `mulhsu`, `mulhu`), `fetch.flash.word.l2` a `data.flash.load.l2` (`FLASH_ACTLR.LATENCY` = 2). Všechny hodnoty jsou odhady (`source: estimate`): převzaté z V2A, `mul` = 1 takt, třetí latence o takt víc než druhá (A-051). Struktura modelu se nezměnila (§5.11.4); `MUL` je třída operace s parametrem `exec.mul.c32`.

Kalibrační firmware se překládá i pro CH32V00x (`firmware/build.sh calibration-v00x`, `firmware/prebuilt/calibration-v00x.elf`, verze 1.1.0): přibyl případ `MUL.C32`, na 48 MHz se měří s `LATENCY` 2 (konfigurace `48M.ACTLR2.*`), hlavička protokolu má `target=CH32V00x` a `scripts/calibration-import.mjs` podle ní vybere tabulku. V emulátoru běží jako regresní test (`calibration-v00x.test.ts`, předpověď v `packages/core/test/vectors/emulator-protocol-v00x.log`). Odvození: `exec.mul.c32` = (T64 − T8) / 56 z `MUL.C32` v RAM; `fetch.flash.word.l2` a `data.flash.load.l2` stejně jako `l1` u V003, ze konfigurací `48M.ACTLR2.*`; `l1` a `l0` z `24M.ACTLR1.*` a `24M.ACTLR0.*`. Etapy 2 a 3 pro V00x jsou M24.

**Pravidla a hodnoty jen pro CH32V003 (rozhodnutí zadavatele 2026-12-20, Q-039: „Všechny tyto měřené a kalibrované věci platí jenom pro ch32v003.“).** Popis čipu má v `core.timingRules` čtyři přepínače pravidel z 2026-12-19: `busData` (Q1), `redirectWait` (Q2), `handlerFirstWord` (Q3), `trapAsInterrupt` (Q4). CH32V003 je má zapnuté, CH32V00x vypnuté, takže jádro V2C se chová přesně jako před U4 (`b4a9e74`): J2 (`data.*.same` × slova kódu, která instrukce začíná), přesměrování bez čekání na rozpracované slovo, fetch obsluhy od přijetí přerušení s `fetch.depth` slovy, výjimka s `ctrl.trap` po vstupu bez čtení tabulky. Horká smyčka se generuje pro každé jádro zvlášť (`scripts/gen-dispatch.mjs`, značky `//@rule:…` v `cpu/dispatch.template.txt`): `cpuDispatchCalV2C.ts` je stejný jako v `b4a9e74`, `cpuDispatchCal.ts` (V2A) stejný jako po U4, CH32V003 tedy nezpomalí a V2C neplatí za pravidla, která nemá. `Cpu.trap` čte Q3 a Q4 z popisu čipu. Tabulka `ch32v00x` 1.0.1 (formát 3) má hodnoty 0.4.0 z 2026-12-13 (`ctrl.trap` 1, `data.ahb.load` 2, `dma.cpu.stall` 1, `data.sram.load.same` 0, `data.sram.store.same` 1, `data.flash.load.same.l0/l1/l2` 0/1/1), nové `dma.req.delay` a `dma.tc.delay` 0 (DMA jako dřív) a nemá zrušené `exec.ecall.*` (horká smyčka je nikdy nepřičítala). Import (`scripts/lib/calibration.mjs`) odvozuje pro protokol V2C `data.*.same` a `fetch.sram.enter` vzorci před U4. Ověření: předpověď `vectors/emulator-protocol-v00x.log` je stejná jako v `b4a9e74`. `firmware/multi/i2c_master_slave` s CH32V006 jako slave (`mixed-board.test.ts`) dál vrací první bajt 0x80: rozhoduje o tom změřené `data.ahb.load` 1 masteru CH32V003, ne model V2C ([ukoly/U4-nalezy.md](ukoly/U4-nalezy.md) oddíl 9.2).

## Rozšíření modelu

Každé rozšíření struktury (§5.11.4) se zapíše sem: jev, měření, nové parametry, a do A-005.

### 2026-12-13: model po měření na čipu (J1–J5, souhlas zadavatele 2026-12-13)

Podklad: [ANALYZA-Q024.md](ANALYZA-Q024.md), protokoly `calibration/2026-12-12/` (dva kusy, shodné). Verze formátu tabulky 2 (tabulka formátu 1 se odmítne srozumitelnou chybou).

| Jev | Změna struktury | Parametry |
|---|---|---|
| J1 | provedený skok, `jal`, `jalr`, `mret`, vstup do přerušení a `fence` vždy začínají nový proud fetch (`fs[SEQ_OFF] = −1`); `fence` stojí `ctrl.flush`; `jalr` z flash do SRAM navíc `fetch.sram.enter` | `fetch.sram.enter` (nový, 2) |
| J2 | přístup k datům v paměti, ze které běží kód: + `same` × počet slov kódu, která instrukce začíná | `data.sram.load.same` 0, `data.sram.store.same` 1, `data.flash.load.same.l0` 0, `.l1` 1 (V2C `.l2`) |
| J3 | vstup = `irq.entry.base` + `irq.entry.vtf` + max(`vector.abs`, `hpe.push`); fetch obsluhy se žádá v okamžiku přijetí (`Cpu.stallBase`), obsluha v SRAM s HPE až po vstupu | `irq.entry.flash` zaniká |
| J4 | každá žádost o přerušení je pro jádro přijatelná až `irq.pend.delay` taktů po příchodu (PFIC `visibleAt`, událost `PFIC_VISIBLE`); bit v registrech je vidět hned | `irq.pend.delay` (nový, 3) |
| J5 | `dma.cpu.stall` zdrží CPU jen tehdy, když běží z SRAM a přenos používá SRAM | význam `dma.cpu.stall` (hodnota zatím odhad) |

**Výsledek proti protokolům 2026-12-12:** sklon (takty na instrukci) sedí ve všech případech etap 1–3. **Zbývají odchylky o 1 takt, konstantní pro celý případ** (nezávislé na N), které struktura nevysvětluje a které jsou v testu `calibration-chip.test.ts` vyjmenované:
- konfigurace `*.RAM`: `LOAD.FLASH.*`, `LOAD.SYSTICK.*`, `STORE.SYSTICK.W32`, `STORE.SRAM.*` a `ALU.C16`(`.COLD`) pro N = 8 a 64: čip o takt rychlejší (souvisí s přechodem z SRAM zpět do flash podle posledních instrukcí bloku),
- `ALU.C32.MISALIGNED` ve flash s `LATENCY` 1: čip o takt pomalejší (cíl skoku je 32bitová instrukce na 4k + 2),
- `LOAD.FLASH.W32.C16` ve flash s `LATENCY` 1 pro N = 8 a 64: čip o takt pomalejší,
- `IRQ.PHASE.ALU` (čip 13–14, emulátor 12), `IRQ.RET.DIRECT.RAM.HPE` (čip 18, emulátor 19),
- `DMA.M2M.*`: čip o 14 taktů pomalejší při stejném sklonu (doba od povolení kanálu k prvnímu přenosu).

Doměřeno v etapě 4 (2026-12-13, `calibration/2026-12-13/`, rozbor a navržené úpravy [ukoly/U2A-nalezy.md](ukoly/U2A-nalezy.md)). Model se zatím neměnil, platí tento seznam a protokoly zůstávají v `calibration/2026-12-12/`. Závěrečné měření obou desek 2026-12-19 dalo tytéž hodnoty (oddíl „Závěrečné měření 2026-12-19“ níže, otázky Q1 až Q8 k rozhodnutí v [ukoly/U3-nalezy.md](ukoly/U3-nalezy.md)).

### 2026-12-19: model po závěrečném měření (Q1 až Q7, rozhodnutí zadavatele 2026-12-19)

Podklad: závěrečné protokoly (`calibration/2026-12-19-<UID>-run<k>.log`, dvě desky po dvou bězích, etapy 1 až 4, všechny čtyři se stejnými mediány), rozbor [ukoly/U3-nalezy.md](ukoly/U3-nalezy.md) oddíl 5, rozhodnutí „Udělej Q1 až Q8 podle doporučení“, provedení a výsledky [ukoly/U4-nalezy.md](ukoly/U4-nalezy.md). Formát tabulky 3 (tabulky formátu 1 a 2 se odmítnou srozumitelnou chybou), stav čipu 15, relace 19.

| Jev | Změna struktury | Parametry |
|---|---|---|
| Q1 (J2 přepsáno) | datový přístup do paměti, ze které běží kód (kód v SRAM a data v SRAM, kód ve flash a čtení z flash), se nepřičítá k instrukci: začne `exec` taktů po začátku instrukce (po vydání), nejdřív počká na slova, která předvýběr už začal číst (instrukce o to déle trvá), a pak drží sběrnici `same` taktů; předvýběr během té doby nečte. `CalibratedTimingModel.dataSame`, stav `fs[BUS_FREE]` | význam `data.sram.load.same` (1), `data.sram.store.same` (2), `data.flash.load.same.l0` (1), `.l1` (2), V2C `.l2`: doba držení sběrnice |
| Q2 | přesměrování (provedený skok, `mret`, `fence`) počká na slovo, které předvýběr starého proudu právě čte (projeví se jen u flash s `LATENCY` ≥ 1, kde slovo trvá déle než takt): `redirectAt` | žádný |
| Q3 | při vstupu do přerušení přijde během vstupu jen první slovo obsluhy (žádá se při přijetí, obsluha v SRAM s HPE po uložení); další slovo předvýběr čte až po vlastním vstupu (`irq.entry.*`, u výjimky `ctrl.trap`, a čtení tabulky); ukládání HPE běží do SRAM souběžně, obsluha ve flash proto další slova dostane během něj (`Cpu.handlerFetch`) | žádný |
| Q4 | výjimka vstupuje jako přerušení: `ctrl.trap` + max(`irq.entry.vector.abs` při tabulce adres, `irq.hpe.push`), fetch obsluhy souběžně (Q3); `ecall` a `ebreak` nic navíc | `ctrl.trap` 4; `exec.ecall.c16`, `exec.ecall.c32` zrušeny |
| Q6 | jen hodnota: přenos DMA nezdrží CPU (pravidlo J5 a parametr zůstávají) | `dma.cpu.stall` 0 |
| Q7 | první přenos žádosti periferie (pulz: časovače, ADC, USART) a kanálu paměť → paměť od zápisu `EN` přijde `dma.req.delay` po ní; `HTIF` a `TCIF` se nastaví `dma.tc.delay` po svém přenosu (událost `DMA_FLAG`). Žádost úrovní (I2C, SPI) bez zpoždění, neměřeno (A-026) | `dma.req.delay` 3, `dma.tc.delay` 5 (nové) |

**Odvození** nových významů a parametrů je v tabulkách odvození výše (`data.*.same`: blok v téže paměti je omezený sběrnicí, `u = slovo + same`; `ctrl.trap` a `dma.req.delay` z etapy 4). `dma.tc.delay` import neodvozuje (žádný případ ho neukazuje samostatně): 5 = `TCIF` za posledním čtením přenosu; čip zapisuje data přenosu 3 takty po čtení a `TCIF` nastaví 2 takty po datech (`C5.M2M.LAST.K`, `C5.M2M.TC.K`), model zapisuje data v okamžiku přenosu; kontrola `C5.TS.M2M.TCIRQ` (24) a `C5.TS.P2M.TCIRQ` (25) sedí přesně.

**Q5 (b), Q8 a `wake.standby`** (vyhodnoceno po Q1, struktura beze změny): počty instrukcí za spouštěcím zápisem (`J4.*.CNT`) jsou dál o jednu menší než na čipu při stejné době vstupu; Q1 nevysvětlí ani rozdíl volání do SRAM podle první instrukce cíle (`fetch.depth` 2 zůstává; `fetch.sram.enter` jen daty 2 → 1 podle rozhodnutí 2026-12-20, tabulka 2.0.1), ani nepravidelnost `FETCH.AFTERSLOW`; `wake.standby` má `tolerance` 96 (asi 4 µs probuzení hranou podle fáze vůči HSI). Zbytek je vyjmenovaný v `packages/core/test/vectors/calibration-residuals.json` a rozebraný v [ukoly/U4-nalezy.md](ukoly/U4-nalezy.md).

**Výsledek proti závěrečným protokolům:** emulátor s tabulkou `ch32v003` 2.0.0 reprodukoval **1600 z 2054** měření (dřív 1425), s tabulkou 2.0.1 (`fetch.sram.enter` 1, 2026-12-20) **1701 z 2054**. Test `calibration-chip.test.ts` porovnává všechny čtyři etapy se všemi čtyřmi protokoly a zbytek kontroluje přesně.

**Platnost (rozhodnutí zadavatele 2026-12-20, Q-039):** pravidla Q1 až Q4 a nové hodnoty platí jen pro CH32V003, který jediný byl měřený (přepínač `core.timingRules` v popisu čipu); CH32V00x se chová jako před U4 (oddíl „Jádro V2C a tabulka `ch32v00x`“). Zpomalení horké smyčky asi o 7 % u firmwaru z flash na 48 MHz zadavatel přijal („Zpomalení do 10 % mi nevadí“), stejně tak tři výklady při provedení (Q3 u HPE, `dma.tc.delay` 5, Q2 jen u skoků).

## Závěrečné měření 2026-12-19: srovnání s tabulkou (U3)

Protokoly `calibration/2026-12-19/final/` (desky A a B, po dvou bězích, etapy 1 až 4; rozbor [ukoly/U3-nalezy.md](ukoly/U3-nalezy.md)). Všechny čtyři běhy mají stejné mediány, rozptyl mezi běhy a kusy je proto u všech parametrů 0. „Změřeno“ je z `emu calibrate --merge` ze čtyř protokolů (`2026-12-19-merged-4.timing.json`), u parametrů etapy 4, které import neodvozuje, ručně podle vzorců výše. **Tabulka se tehdy neměnila** (§5.11.4); po rozhodnutí o Q1 až Q8 ji U4 vyměnil, oddíl „Tabulka `ch32v003` 2.0.0“ níže.

| Parametr | Dosavadní hodnota (zdroj) | Změřeno | Rozdíl | Rozptyl | Z čeho |
|---|---|---|---|---|---|
| `exec.alu.c16` | 1 (published) | 1 | 0 | 0 | import (`emu calibrate --merge`, 4 protokoly): ALU.C16 48M.ACTLR1.RAM (T64-T8)/56 |
| `exec.alu.c32` | 1 (estimate) | 1 | 0 | 0 | import (`emu calibrate --merge`, 4 protokoly): ALU.C32 48M.ACTLR1.RAM (T64-T8)/56 |
| `exec.shift.c16` | 1 (estimate) | 1 | 0 | 0 | `SHIFT.C16` |
| `exec.shift.c32` | 1 (estimate) | 1 | 0 | 0 | import (`emu calibrate --merge`, 4 protokoly): SHIFT.C32 48M.ACTLR1.RAM (T64-T8)/56 |
| `exec.upper.c16` | 1 (estimate) | 1 | 0 | 0 | `UPPER.C16` |
| `exec.upper.c32` | 1 (estimate) | 1 | 0 | 0 | import (`emu calibrate --merge`, 4 protokoly): UPPER.C32 48M.ACTLR1.RAM (T64-T8)/56 |
| `exec.branch.nt.c16` | 1 (estimate) | 1 | 0 | 0 | `BRANCH.NT.C16` |
| `exec.branch.nt.c32` | 1 (estimate) | 1 | 0 | 0 | import (`emu calibrate --merge`, 4 protokoly): BRANCH.NT.C32 48M.ACTLR1.RAM (T64-T8)/56 |
| `exec.branch.t.c16` | 1 (estimate) | 1 | 0 | 0 | import (`emu calibrate --merge`, 4 protokoly): assumed equal to exec.alu.c16 |
| `exec.branch.t.c32` | 1 (estimate) | 1 | 0 | 0 | import (`emu calibrate --merge`, 4 protokoly): assumed equal to exec.branch.nt.c32 |
| `exec.jal.c16` | 1 (estimate) | – | – | – | import ho neodvozuje (`JAL.C16` sedí s 1) |
| `exec.jal.c32` | 1 (estimate) | 1 | 0 | 0 | import (`emu calibrate --merge`, 4 protokoly): assumed equal to exec.alu.c32 (jal minus refill) |
| `exec.jalr.c16` | 1 (estimate) | 1 | 0 | 0 | `JALR.CJR.C16`, `JALR.CJALR.C16` (`.RAM`; ve flash `LATENCY` 1 navíc Q2) |
| `exec.jalr.c32` | 1 (estimate) | 1 | 0 | 0 | import (`emu calibrate --merge`, 4 protokoly): JALR.PAIR.C32 minus UPPER.C32 minus ctrl.flush minus fetch.sram.word |
| `exec.load.c16` | 1 (estimate) | – | – | – | import ho neodvozuje (rovno `exec.load.c32`, `c.lw` sedí v `LOAD.SRAM.W32.C16`) |
| `exec.load.c32` | 1 (estimate) | 1 | 0 | 0 | import (`emu calibrate --merge`, 4 protokoly): assumed equal to exec.alu.c32 |
| `exec.store.c16` | 1 (estimate) | – | – | – | import ho neodvozuje (rovno `exec.store.c32`, `STORE.SRAM.W32.C16` z flash sedí) |
| `exec.store.c32` | 1 (estimate) | 1 | 0 | 0 | import (`emu calibrate --merge`, 4 protokoly): assumed equal to exec.alu.c32 |
| `exec.csr.c32` | 1 (estimate) | 1 | 0 | 0 | import (`emu calibrate --merge`, 4 protokoly): CSR.C32 48M.ACTLR1.RAM (T64-T8)/56 |
| `exec.mret.c32` | 1 (estimate) | 1 | 0 | 0 | `MRET.LOOP` − `MRET.REF` (28 − 20) / 4 + 1 − 1 − 1 |
| `exec.ecall.c16` | 1 (estimate) | – | – | – | neměří se (`c.ebreak` bez debuggeru zastaví jádro) |
| `exec.ecall.c32` | 1 (estimate) | 0 navíc | −1 | 0 | `EXC.ECALL.*.E` = `EXC.ILLEGAL.*.E` (6, 10); model parametr neúčtuje (Q4) |
| `exec.fence.c32` | 1 (measured) | 1 | 0 | 0 | import (`emu calibrate --merge`, 4 protokoly): FENCE.C32 48M.ACTLR1.RAM minus ctrl.flush minus fetch.sram.word (a fence restarts the fetch) |
| `exec.wfi.c32` | 1 (estimate) | – | – | – | neměří se (`wfi` bez usnutí bezpečně nejde, U2A) |
| `fetch.flash.word.l0` | 1 (estimate) | 1 | 0 | 0 | import (`emu calibrate --merge`, 4 protokoly): ALU.C32 24M.ACTLR0.FLASH (T64-T8)/56 |
| `fetch.flash.word.l1` | 2 (published) | 2 | 0 | 0 | import (`emu calibrate --merge`, 4 protokoly): ALU.C32 48M.ACTLR1.FLASH (T64-T8)/56 |
| `fetch.sram.word` | 1 (estimate) | 1 | 0 | 0 | `ALU.C32` v `48M.ACTLR1.RAM`: 1 takt na instrukci jako `exec.alu.c32` (import parametr zapíše, jen když vyjde větší) |
| `fetch.depth` | 2 (published) | 2 až 3 | – | 0 (nerozhodnuto) | `FETCH.AFTERSLOW` 26 27 29 29 31 … 39 (model 26 27 28 30 … 40): čip ušetří 3 takty, nepravidelně (Q8) |
| `fetch.sram.enter` | 2 (measured) | 2 | 0 | 0 | import (`emu calibrate --merge`, 4 protokoly): EMPTY 24M.ACTLR0.RAM minus EMPTY 24M.ACTLR0.FLASH (the jump from flash into SRAM, docs/ANALYZA-Q024.md J1); podle `C1.*.IN` ale 0 a podle `S4.EMPTY` 1 (Q8) |
| `data.sram.load` | 1 (measured) | 1 | 0 | 0 | import (`emu calibrate --merge`, 4 protokoly): LOAD.SRAM.W32 24M.ACTLR0.FLASH (T64-T8)/56 − 1.00 |
| `data.sram.store` | 1 (measured) | 1 | 0 | 0 | import (`emu calibrate --merge`, 4 protokoly): STORE.SRAM.W32 24M.ACTLR0.FLASH (T64-T8)/56 − 1.00 |
| `data.sram.load.same` | 0 (measured) | 0 | 0 | 0 | import (`emu calibrate --merge`, 4 protokoly): LOAD.SRAM.W32 48M.ACTLR1.RAM minus 24M.ACTLR0.FLASH (code in the same memory as the data) |
| `data.sram.store.same` | 1 (measured) | 1 | 0 | 0 | import (`emu calibrate --merge`, 4 protokoly): STORE.SRAM.W32 48M.ACTLR1.RAM minus 24M.ACTLR0.FLASH (code in the same memory as the data) |
| `data.flash.load.same.l0` | 0 (measured) | 0 | 0 | 0 | import (`emu calibrate --merge`, 4 protokoly): LOAD.FLASH.W32 24M.ACTLR0.FLASH minus 24M.ACTLR0.RAM (code in the same memory as the data) |
| `data.flash.load.same.l1` | 1 (measured) | 1 | 0 | 0 | import (`emu calibrate --merge`, 4 protokoly): LOAD.FLASH.W32 48M.ACTLR1.FLASH minus 48M.ACTLR1.RAM (code in the same memory as the data) |
| `data.flash.load.l0` | 1 (measured) | 1 | 0 | 0 | import (`emu calibrate --merge`, 4 protokoly): LOAD.FLASH.W32 24M.ACTLR0.RAM (T64-T8)/56 − 1.00 |
| `data.flash.load.l1` | 2 (measured) | 2 | 0 | 0 | import (`emu calibrate --merge`, 4 protokoly): LOAD.FLASH.W32 48M.ACTLR1.RAM (T64-T8)/56 − 1.00 |
| `data.apb.load` | 1 (measured) | 1 | 0 | 0 | import (`emu calibrate --merge`, 4 protokoly): LOAD.GPIO.W32 48M.ACTLR1.RAM (T64-T8)/56 − 1.00 |
| `data.apb.store` | 1 (published) | 1 | 0 | 0 | import (`emu calibrate --merge`, 4 protokoly): STORE.GPIO.W32 48M.ACTLR1.RAM (T64-T8)/56 − 1.00 |
| `data.ahb.load` | 2 (estimate) | 1 | −1 | 0 | `LOAD.AHB.W32`, `LOAD.AHB.FLASHIF.W32`, všech šest konfigurací |
| `data.ahb.store` | 1 (estimate) | 1 | 0 | 0 | `STORE.AHB.W32` |
| `data.core.load` | 1 (estimate) | 1 | 0 | 0 | import (`emu calibrate --merge`, 4 protokoly): LOAD.SYSTICK.W32 48M.ACTLR1.RAM (T64-T8)/56 − 1.00 |
| `data.core.store` | 1 (estimate) | 1 | 0 | 0 | import (`emu calibrate --merge`, 4 protokoly): STORE.SYSTICK.W32 48M.ACTLR1.RAM (T64-T8)/56 − 1.00 |
| `data.debug.load` | 1 (estimate) | 1 | 0 | 0 | `LOAD.DEBUG.W32` |
| `data.debug.store` | 1 (estimate) | – | – | – | neměří se (zápis do `DMDATA` patří terminálu) |
| `ctrl.trap` | 1 (estimate) | 4 | +3 | 0 | `EXC.*.DIRECT.RAM.E` 6 = 2 (čtení `CNT`) + 4; tabulka `EXC.*.TABLE.FLASH.E` 10 = + 4 (Q4) |
| `ctrl.flush` | 1 (measured) | 1 | 0 | 0 | import (`emu calibrate --merge`, 4 protokoly): BRANCH.T.C32 48M.ACTLR1.RAM minus BRANCH.NT.C32 minus fetch.sram.word |
| `sync.gpio.indr` | 2 (measured) | – | – | – | import neurčí (`SYNC.GPIO.INDR.K0` už vidí); 2 z `probe_gpio_b` |
| `irq.entry.base` | 5 (measured) | 5 | 0 | 0 | import (`emu calibrate --merge`, 4 protokoly): IRQ.SW.DIRECT.FLASH 48M.ACTLR1 minus the CNT read, the trigger store and the SYNC.NOPS.SW nops |
| `irq.entry.vector.abs` | 4 (measured) | 4 | 0 | 0 | import (`emu calibrate --merge`, 4 protokoly): IRQ.SW.TABLE_ABS.FLASH minus IRQ.SW.DIRECT.FLASH |
| `irq.entry.vtf` | 0 (measured) | 0 | 0 | 0 | import (`emu calibrate --merge`, 4 protokoly): IRQ.SW.VTF.FLASH minus IRQ.SW.DIRECT.FLASH |
| `irq.hpe.push` | 8 (measured) | 8 | 0 | 0 | import (`emu calibrate --merge`, 4 protokoly): IRQ.SW.DIRECT.FLASH.HPE minus IRQ.SW.DIRECT.FLASH |
| `irq.hpe.pop` | 8 (measured) | 8 | 0 | 0 | import (`emu calibrate --merge`, 4 protokoly): IRQ.RET.TABLE_ABS.FLASH.HPE minus IRQ.RET.TABLE_ABS.FLASH; s obsluhou v SRAM 7 (nesoulad struktury, Q1) |
| `irq.wake` | 23 (measured) | – | – | – | etapy ho neměří (`firmware/wake_edge`, `wake_window`, `probe_pwr_b`); hodnota z měření 2026-12-12 |
| `irq.pend.delay` | 3 (measured) | – | – | – | `SYNC.NOPS.SW` = 1 (import neurčí; `J4.*`: Q5 b) |
| `wake.hang` | 5 (measured) | – | – | – | etapy ho neměří (`firmware/wake_edge`, `wake_window`, `probe_pwr_b`); hodnota z měření 2026-12-12 |
| `wake.near` | 11 (measured) | – | – | – | etapy ho neměří (`firmware/wake_edge`, `wake_window`, `probe_pwr_b`); hodnota z měření 2026-12-12 |
| `wake.near.start` | 29 (measured) | – | – | – | etapy ho neměří (`firmware/wake_edge`, `wake_window`, `probe_pwr_b`); hodnota z měření 2026-12-12 |
| `wake.first` | 1050 (measured) | – | – | – | etapy ho neměří (`firmware/wake_edge`, `wake_window`, `probe_pwr_b`); hodnota z měření 2026-12-12 |
| `wake.period` | 603 (measured) | – | – | – | etapy ho neměří (`firmware/wake_edge`, `wake_window`, `probe_pwr_b`); hodnota z měření 2026-12-12 |
| `wake.start` | 507 (measured) | – | – | – | etapy ho neměří (`firmware/wake_edge`, `wake_window`, `probe_pwr_b`); hodnota z měření 2026-12-12 |
| `wake.standby` | 5930 (measured) | – | – | – | etapy ho neměří (`firmware/wake_edge`, `wake_window`, `probe_pwr_b`); hodnota z měření 2026-12-17; hranou podle fáze až o 4 µs déle (E3, oddíl 5.9 nálezů) |
| `sync.exti` | 2 (measured) | 2 | 0 | 0 | import (`emu calibrate --merge`, 4 protokoly): IRQ.EXTI.TABLE_ABS.FLASH minus IRQ.SW.TABLE_ABS.FLASH |
| `dma.transfer` | 6 (measured) | 6 | 0 | 0 | import (`emu calibrate --merge`, 4 protokoly): DMA.M2M.W.N64 minus DMA.M2M.W.N8 48M.ACTLR1, / 56 |
| `dma.cpu.stall` | 1 (estimate) | 0 | −1 | 0 | `DMA.STALL.SRAM.ALU.ON` = `.OFF` = 1000 (kód v SRAM), ostatní smyčky také beze změny (Q6) |

Liší se tedy jen `data.ahb.load` (−1, čistě data), `ctrl.trap` (+3) a `exec.ecall.*` (Q4), `dma.cpu.stall` (−1, Q6); `fetch.depth` a `fetch.sram.enter` čekají na Q8 a Q1. Ostatní parametry, které etapy měří, se s tabulkou shodují.

## Tabulka `ch32v003` 2.0.0 (2026-12-19) a 2.0.1 (2026-12-20): srovnání a odvození všech parametrů

**2.0.1 (2026-12-20)** se od 2.0.0 liší jen `fetch.sram.enter` 2 → 1 (rozhodnutí zadavatele, Q-039): import ho nově odvozuje z `ALU.C16` ve 24 MHz s `LATENCY` 0 (N = 8: 17 − 16 + 1 − 1 = 1 na čipu i v modelu; `C1.NONE.IN` ve 48 MHz dává na čipu taky 1, model tam ale trvá 7 taktů s hodnotou 1 i 2, takže odvození z něj by se z protokolu emulátoru nevrátilo), `emu calibrate --merge` čtyř závěrečných protokolů dá přesně tabulku 2.0.1. Shoda **1701 z 2054** (2.0.0: 1600). Projeví se jen ve 24 MHz s `LATENCY` 0: 172 měření opraveno, 71 rozbito (čip tam je o takt pomalejší než emulátor; prázdný blok `EMPTY` dává 2), 52 se přiblížilo o takt. Ve 48 a 24 MHz s `LATENCY` 1 dávají hodnoty 1 a 2 stejné časy (vstup do SRAM se tam překryje s čekáním na rozpracované slovo flash; 0 nebo 3 by časy posunuly), zbylých 85 + 85 měření tam nespraví žádná hodnota. Seznam zbytku: `packages/core/test/vectors/calibration-residuals.json`.

Z protokolů `calibration/2026-12-19-<UID>-run<k>.log` (dvě desky po dvou bězích, etapy 1 až 4) `emu calibrate --merge` s modelem po Q1 až Q7; rozptyl mezi čtyřmi protokoly je u všech parametrů 0 (stejné mediány), `tolerance` je proto jen z rozptylu uvnitř běhu (přerušení, synchronizátory, probuzení) a u `wake.standby` z fáze hrany (U4). „1.1.0“ je dosavadní tabulka (2026-12-17), „Odvození“ je `ref` nové tabulky bez seznamu protokolů. Parametry, které etapy neměří, mají měření ze sond (`wake.*`, `irq.wake`, `sync.gpio.indr`, `irq.pend.delay`) nebo zůstávají odhadem s důvodem.

| Parametr | 1.1.0 | 2.0.0 | `tolerance` | Odvození |
|---|---|---|---|---|
| `exec.alu.c16` | 1 (published) | 1 (measured) | 0 | CAL ALU.C16 48M.ACTLR1.RAM (T64-T8)/56 |
| `exec.alu.c32` | 1 (estimate) | 1 (measured) | 0 | CAL ALU.C32 48M.ACTLR1.RAM (T64-T8)/56 |
| `exec.shift.c16` | 1 (estimate) | 1 (measured) | 0 | CAL SHIFT.C16 48M.ACTLR1.RAM (T64-T8)/56 |
| `exec.shift.c32` | 1 (estimate) | 1 (measured) | 0 | CAL SHIFT.C32 48M.ACTLR1.RAM (T64-T8)/56 |
| `exec.upper.c16` | 1 (estimate) | 1 (measured) | 0 | CAL UPPER.C16 48M.ACTLR1.RAM (T64-T8)/56 |
| `exec.upper.c32` | 1 (estimate) | 1 (measured) | 0 | CAL UPPER.C32 48M.ACTLR1.RAM (T64-T8)/56 |
| `exec.branch.nt.c16` | 1 (estimate) | 1 (measured) | 0 | CAL BRANCH.NT.C16 48M.ACTLR1.RAM (T64-T8)/56 |
| `exec.branch.nt.c32` | 1 (estimate) | 1 (measured) | 0 | CAL BRANCH.NT.C32 48M.ACTLR1.RAM (T64-T8)/56 |
| `exec.branch.t.c16` | 1 (estimate) | 1 (measured) | 0 | assumed equal to exec.alu.c16 |
| `exec.branch.t.c32` | 1 (estimate) | 1 (measured) | 0 | assumed equal to exec.branch.nt.c32 |
| `exec.jal.c16` | 1 (estimate) | 1 (estimate) | 0 | Jump instruction itself; refill in ctrl.flush; CAL.JAL.C16; JAL.C16 agrees with 1 in all six configurations of the final measurement (2026-12-19), the importer does not derive it |
| `exec.jal.c32` | 1 (estimate) | 1 (measured) | 0 | assumed equal to exec.alu.c32 (jal minus refill) |
| `exec.jalr.c16` | 1 (estimate) | 1 (measured) | 0 | CAL JALR.CJR.C16 48M.ACTLR1.RAM (T64-T8)/56 minus exec.alu.c16, ctrl.flush, fetch.sram.word |
| `exec.jalr.c32` | 1 (estimate) | 1 (measured) | 0 | CAL JALR.PAIR.C32 minus UPPER.C32 minus ctrl.flush minus fetch.sram.word |
| `exec.load.c16` | 1 (estimate) | 1 (estimate) | 0 | Issue cycle only; wait states of the data access are added by the data-access model (M2); CAL.LOAD.* |
| `exec.load.c32` | 1 (estimate) | 1 (measured) | 0 | assumed equal to exec.alu.c32 |
| `exec.store.c16` | 1 (estimate) | 1 (estimate) | 0 | Issue cycle only; ch32fun function_in_ram.c:47 reports about 2 cycles for a c.sw to GPIO BSHR in total (issue 1 + APB wait 1); CAL.STORE.* |
| `exec.store.c32` | 1 (estimate) | 1 (measured) | 0 | assumed equal to exec.alu.c32 |
| `exec.csr.c32` | 1 (estimate) | 1 (measured) | 0 | CAL CSR.C32 48M.ACTLR1.RAM (T64-T8)/56 |
| `exec.mret.c32` | 1 (estimate) | 1 (measured) | 0 | CAL (MRET.LOOP minus MRET.REF) 48M.ACTLR1.RAM per iteration / 4 + exec.alu.c32 minus ctrl.flush and fetch.sram.word |
| `exec.fence.c32` | 1 (measured) | 1 (measured) | 0 | CAL FENCE.C32 48M.ACTLR1.RAM minus ctrl.flush minus fetch.sram.word (a fence restarts the fetch) |
| `exec.wfi.c32` | 1 (estimate) | 1 (estimate) | 0 | wfi itself; wake-up latency belongs to the interrupt model (M6) |
| `fetch.flash.word.l0` | 1 (estimate) | 1 (measured) | 0 | CAL ALU.C32 24M.ACTLR0.FLASH (T64-T8)/56 |
| `fetch.flash.word.l1` | 2 (published) | 2 (measured) | 0 | CAL ALU.C32 48M.ACTLR1.FLASH (T64-T8)/56 |
| `fetch.sram.word` | 1 (estimate) | 1 (estimate) | 0 | ALU.C32 48M.ACTLR1.RAM: 1 cycle per instruction like exec.alu.c32, so the SRAM delivers a word per cycle (not slower); the bus of the SRAM is the limit of J2.SW.K* in SRAM (u = fetch.sram.word + data.sram.store.same); final measurement 2026-12-19, calibrati… |
| `fetch.depth` | 2 (published) | 2 (published) | 0 | CaiB: after a slow prefix the first two uncompressed instructions of a series take 1 cycle each; FETCH.AFTERSLOW (48M.ACTLR1.FLASH, k = 0..8) saves 3 cycles on the chip, irregularly (26 27 29 29 31 ...); kept at 2 by the decision Q8 (2026-12-19), docs/ukoly… |
| `fetch.sram.enter` | 2 (measured) | 2 (measured), **2.0.1: 1 (measured)** | 0 | 2.0.0: EMPTY 24M.ACTLR0.RAM minus EMPTY 24M.ACTLR0.FLASH (the call of an empty block in SRAM, J1), measured 2026-12-12 and again 2026-12-19; 2.0.1: CAL ALU.C16 24M.ACTLR0.RAM minus ALU.C16 24M.ACTLR0.FLASH (N = 8) plus fetch.flash.word.l0 minus fetch.sram.word (decided 2026-12-20, Q-039; EMPTY 24M.ACTLR0 gives 2, C1.*.IN at 48 MHz 6 on the chip, 7 in the model) |
| `data.sram.load` | 1 (measured) | 1 (measured) | 0 | CAL LOAD.SRAM.W32 24M.ACTLR0.FLASH (T64-T8)/56 − 1.00 |
| `data.sram.store` | 1 (measured) | 1 (measured) | 0 | CAL STORE.SRAM.W32 24M.ACTLR0.FLASH (T64-T8)/56 − 1.00 |
| `data.sram.load.same` | 0 (measured) | 1 (measured) | 0 | CAL LOAD.SRAM.W32 48M.ACTLR1.RAM (T64-T8)/56 minus fetch.sram.word (the code in the same memory holds the bus: a word and the access per instruction) |
| `data.sram.store.same` | 1 (measured) | 2 (measured) | 0 | CAL STORE.SRAM.W32 48M.ACTLR1.RAM (T64-T8)/56 minus fetch.sram.word (the code in the same memory holds the bus: a word and the access per instruction) |
| `data.flash.load.same.l0` | 0 (measured) | 1 (measured) | 0 | CAL LOAD.FLASH.W32 24M.ACTLR0.FLASH (T64-T8)/56 minus fetch.flash.word.l0 (the code in the same memory holds the bus: a word and the access per instruction) |
| `data.flash.load.same.l1` | 1 (measured) | 2 (measured) | 0 | CAL LOAD.FLASH.W32 48M.ACTLR1.FLASH (T64-T8)/56 minus fetch.flash.word.l1 (the code in the same memory holds the bus: a word and the access per instruction) |
| `data.flash.load.l0` | 1 (measured) | 1 (measured) | 0 | CAL LOAD.FLASH.W32 24M.ACTLR0.RAM (T64-T8)/56 − 1.00 |
| `data.flash.load.l1` | 2 (measured) | 2 (measured) | 0 | CAL LOAD.FLASH.W32 48M.ACTLR1.RAM (T64-T8)/56 − 1.00 |
| `data.apb.load` | 1 (measured) | 1 (measured) | 0 | CAL LOAD.GPIO.W32 48M.ACTLR1.RAM (T64-T8)/56 − 1.00 |
| `data.apb.store` | 1 (published) | 1 (measured) | 0 | CAL STORE.GPIO.W32 48M.ACTLR1.RAM (T64-T8)/56 − 1.00 |
| `data.ahb.load` | 2 (estimate) | 1 (measured) | 0 | CAL LOAD.AHB.W32 48M.ACTLR1.RAM (T64-T8)/56 minus exec.load.c32 |
| `data.ahb.store` | 1 (estimate) | 1 (measured) | 0 | CAL STORE.AHB.W32 48M.ACTLR1.RAM (T64-T8)/56 minus exec.store.c32 |
| `data.core.load` | 1 (estimate) | 1 (measured) | 0 | CAL LOAD.SYSTICK.W32 48M.ACTLR1.RAM (T64-T8)/56 − 1.00 |
| `data.core.store` | 1 (estimate) | 1 (measured) | 0 | CAL STORE.SYSTICK.W32 48M.ACTLR1.RAM (T64-T8)/56 − 1.00 |
| `data.debug.load` | 1 (estimate) | 1 (measured) | 0 | CAL LOAD.DEBUG.W32 48M.ACTLR1.RAM (T64-T8)/56 minus exec.load.c32 |
| `data.debug.store` | 1 (estimate) | 1 (estimate) | 0 | Debug module registers; not measured |
| `ctrl.trap` | 1 (estimate) | 4 (measured) | 0 | CAL EXC.ILLEGAL.DIRECT.RAM.E 48M.ACTLR1 minus the CNT read (the first word of the handler comes during the entry, Q4) |
| `ctrl.flush` | 1 (measured) | 1 (measured) | 0 | CAL BRANCH.T.C32 48M.ACTLR1.RAM minus BRANCH.NT.C32 minus fetch.sram.word |
| `sync.gpio.indr` | 2 (measured) | 2 (measured) | 1 | GPIOPROBE edge.indr.*: the edge of a timer shows in INDR in the same cycle as with 2 here (firmware/probe_gpio_b, calibration/2026-12-16, two CH32V003F4P6, two runs each), the same as INTFR with sync.exti = 2; the share of the output of the timer in the sum… |
| `irq.entry.base` | 5 (measured) | 5 (measured) | 1 | CAL IRQ.SW.DIRECT.FLASH 48M.ACTLR1 minus the CNT read, the trigger store and the SYNC.NOPS.SW nops |
| `irq.entry.vector.abs` | 4 (measured) | 4 (measured) | 1 | CAL IRQ.SW.TABLE_ABS.FLASH minus IRQ.SW.DIRECT.FLASH |
| `irq.entry.vtf` | 0 (measured) | 0 (measured) | 1 | CAL IRQ.SW.VTF.FLASH minus IRQ.SW.DIRECT.FLASH |
| `irq.hpe.push` | 8 (measured) | 8 (measured) | 1 | CAL IRQ.SW.DIRECT.FLASH.HPE minus IRQ.SW.DIRECT.FLASH |
| `irq.hpe.pop` | 8 (measured) | 8 (measured) | 1 | CAL IRQ.RET.TABLE_ABS.FLASH.HPE minus IRQ.RET.TABLE_ABS.FLASH |
| `irq.wake` | 23 (measured) | 23 (measured) | 1 | HCLK cycles between the end of the wake-up (wake.start) and the first action of the core; refitted 2026-12-13 with the interrupt entry of J3 (docs/ANALYZA-Q024.md): IRQ.TICK.WFI 2775 (chip 2771-2783) and the 280 points of firmware/wake_sweep within 3 cycles… |
| `irq.pend.delay` | 3 (measured) | 3 (measured) | 0 | SYNC.NOPS.SW = 1: one 2-cycle nop after the triggering store to PFIC_IPSR runs before the entry, so the request becomes takeable 3 or 4 cycles after the store (J4); 3 also moves the window of W-SLEEP-HANG onto the measured one (docs/PROGRAMATOR.md); cycles … |
| `wake.hang` | 5 (measured) | 5 (measured) | 1 | positions N of a wfi, the same 5 HCLK cycles at 48, 24 and 8 MHz (a WFE: 4); counted here from the end of the wfi, on the chip from 2 cycles before its start, because the model takes a pending interrupt without the delay of the pipeline; firmware/wake_windo… |
| `wake.near` | 11 (measured) | 11 (measured) | 1 | the last request served early: 20 to 22 cycles behind the start of the wfi at 48 MHz, 11 to 12 at 24, 4 at 8; firmware/wake_window on a CH32V003F4P6, calibration/2026-12-12/wake_window-e8f1abcd.log (docs/PROGRAMATOR.md, A-037) |
| `wake.near.start` | 29 (measured) | 29 (measured) | 2 | such a sleep takes the same time whenever the request comes: 168 cycles at 48 MHz, 135 at 24 from the same start, the part that does not follow HCLK; firmware/wake_window on a CH32V003F4P6, calibration/2026-12-12/wake_window-e8f1abcd.log (docs/PROGRAMATOR.m… |
| `wake.first` | 1050 (measured) | 1050 (measured) | 2 | the longest sleep still served by the first moment, the same in time at 48, 24, 8 and 3 MHz; firmware/wake_edge on a CH32V003F4P6, calibration/2026-12-12/wake_edge-db0dabcd.log (docs/PROGRAMATOR.md, A-037) |
| `wake.period` | 603 (measured) | 603 (measured) | 2 | steps of that length: 1206 cycles at 48 MHz, 603 at 24, 201 at 8, 75 at 3; firmware/wake_edge on a CH32V003F4P6, calibration/2026-12-12/wake_edge-db0dabcd.log (docs/PROGRAMATOR.md, A-037) |
| `wake.start` | 507 (measured) | 507 (measured) | 2 | shortest latency (the request just in time) at 48, 24, 8 and 3 MHz, the part that does not follow HCLK; firmware/wake_edge on a CH32V003F4P6, calibration/2026-12-12/wake_edge-db0dabcd.log (docs/PROGRAMATOR.md, A-037) |
| `wake.standby` | 5930 (measured) | 5930 (measured) | 96 | from the event of the AWU to the first instruction behind the wfe, the part that does not follow HCLK: the same at 48, 24 and 8 MHz, from flash and SRAM, after 0.3 to 9 ms of standby, with and without the debug module; firmware/probe_pwr_b on two CH32V003F4… |
| `sync.exti` | 2 (measured) | 2 (measured) | 1 | CAL IRQ.EXTI.TABLE_ABS.FLASH minus IRQ.SW.TABLE_ABS.FLASH |
| `dma.transfer` | 6 (measured) | 6 (measured) | 0 | CAL DMA.M2M.W.N64 minus DMA.M2M.W.N8 48M.ACTLR1, / 56 |
| `dma.cpu.stall` | 1 (estimate) | 0 (measured) | 0 | CAL DMA.STALL.SRAM.ALU.ON = DMA.STALL.SRAM.ALU.OFF 48M.ACTLR1 (code in SRAM beside a SRAM-to-SRAM transfer, J5) |
| `dma.req.delay` | – (nový) | 3 (measured) | 0 | CAL C5.TS.P2M.LAT 48M.ACTLR1 n=1..4 (request of TIM2 → read of TIM2->CNT) |
| `dma.tc.delay` | – (nový) | 5 (measured) | 0 | C5.M2M.TC.K n=1/2/4/8 = 2/8/20/44 and C5.TS.M2M.TCIRQ 24, C5.TS.P2M.TCIRQ 25 (23-25): TCIF comes 5 cycles after the transfer (read) of the last unit, 2 after its data, which the chip writes 3 cycles after the read (the model writes them at the transfer, C5.… |
| `exec.ecall.c16` | 1 (estimate) | zrušen (Q4) | – | `ecall` stojí jen vstup do výjimky (`EXC.ECALL.*.E` = `EXC.ILLEGAL.*.E`) |
| `exec.ecall.c32` | 1 (estimate) | zrušen (Q4) | – | `ecall` stojí jen vstup do výjimky (`EXC.ECALL.*.E` = `EXC.ILLEGAL.*.E`) |

Liší se tedy (hodnotou) `data.sram.load.same` 0 → 1, `data.sram.store.same` 1 → 2, `data.flash.load.same.l0` 0 → 1, `.l1` 1 → 2 (nový význam, Q1), `data.ahb.load` 2 → 1, `ctrl.trap` 1 → 4 (Q4), `dma.cpu.stall` 1 → 0 (Q6), nové `dma.req.delay` 3 a `dma.tc.delay` 5 (Q7), zrušené `exec.ecall.*` (Q4); `wake.standby` má `tolerance` 96. Ostatní hodnoty zůstaly, mění se jen zdroj (`measured` s odkazem na závěrečné protokoly).

## Kalibrace uživatelem a výběr tabulky (M24, §5.11.6)

- **Výběr:** popis čipu jmenuje výchozí tabulku; `board.json` ji mění v `chips[].timing.table` (id `ch32v003` / `ch32v00x`, cesta relativní k souboru desky, nebo tabulka jako data), `emu run|sweep` volbou `--timing-table [čip=]<soubor|id>`. `core` soubory nečte: cesty čte hostitel (`resolveTimingTables`) a deska je dál soběstačná (Save board, soubor relace obsahuje tabulku i otisk). Tabulka musí být pro jádro dílu.
- **Hlavička** (nepovinné, starší tabulky se načtou): `part`, `protocols`, `pieces`, `valid`. Tabulka s `"valid": false` dává varování `W-TIMING`.
- **`emu calibrate`** (`apps/cli/src/calibrate.ts`): odvození stejnými vzorci jako import (`scripts/lib/calibration.mjs`), z více protokolů medián parametrů a `tolerance` = rozptyl mezi protokoly (nebo větší rozptyl uvnitř jednoho). Validační test: emulátor s novou tabulkou pustí tytéž obrazy, medián každého případu musí padnout do naměřeného `max − min` (deterministické přesně). Neshoda struktury nebo validace → `valid: false`; model se nerozšiřuje.

## Začátek fetch skokového cíle a události (M9)

Fetch cíle skoku (redirect) začíná v taktu, ve kterém skok skončil. Dřív ho posunula každá událost fronty čipu, která zdržené instrukci „skočila do cesty“ (`cycles = čas události`, instrukce čekala na fetch): časování pak záviselo na tom, které události ve frontě jsou. Události, které se jen dívají do historie sítí (`EXTI_PLAN`, `USART_RX_PLAN`), ale mají v lockstepu a v kauzálním plánovači různé časy, takže výsledek závisel na plánovači (§13: nezávislost na plánování). Nyní si čip pamatuje takt konce skoku (`Cpu.stallPc` / `stallBase`, součást snapshotu) a fetch cíle od něj počítá, ať je mezitím vykonána jakákoli událost. Důsledek: rozptyl latence EXTI → obsluha podle fáze hrany vůči smyčce hlavního programu je až ~2 takty (dřív pod 1 takt); **střední hodnoty publikovaných latencí zůstaly v toleranci 2 taktů** (test `interrupts-firmware`). Struktura modelu ani tabulka se nezměnily; změna je oprava závislosti časování na nepozorovatelných událostech (§5.11.4: zapsat do A-005).
