# Model časování (TIMING)

Struktura modelu je v kódu (`packages/core/src/timing/`), všechna čísla jsou v tabulce `packages/core/src/timing/tables/ch32v003.timing.json` (ZADANI.md §5.11). Tento dokument popisuje strukturu, význam parametrů a **vzorce odvození parametrů z měření** kalibračním firmwarem (`docs/CALIBRATION.md`). Stav: M2 (vykonání, skoky, fetch a datové přístupy). Přerušení přibudou v M6, DMA v M12.

## Struktura (M1)

1. **Vykonání:** instrukce má základní takty podle třídy operace (`ALU`, `SHIFT`, `UPPER`, `BRANCH_NT`, `BRANCH_T`, `JAL`, `JALR`, `LOAD`, `STORE`, `CSR`, `MRET`, `ECALL_EBREAK`, `FENCE`, `WFI`) a podle formy (16 bit / 32 bit; třída existuje jen ve formách, které instrukční sada má). HINT a `c.nop` počítají jako `ALU`. Hodnoty se při dekódování uloží do záznamu cache (`cyc`), takže horká smyčka jen přičítá.
2. **Provedený skok:** každý provedený podmíněný skok, `jal`, `jalr` a `mret` přičte `ctrl.flush` (znovunaplnění pipeline); podmíněný skok má navíc `exec.branch.t.*` (provedený) místo `exec.branch.nt.*` (neprovedený).
3. **Vstup do výjimky:** `ctrl.trap` taktů za každou synchronní výjimku (neplatná instrukce, chyba přístupu, `ecall`, `ebreak` bez debuggeru). Latence přerušení je samostatná věc (M6).

4. **Fetch (M2):** instrukční sběrnice dodává 32bitová slova; předvýběr běží před vykonáváním nejvýš o `fetch.depth` slov. Čas jednoho slova je `fetch.flash.word.l0` / `.l1` (podle `FLASH->ACTLR.LATENCY`) pro flash a `fetch.sram.word` pro SRAM. **Každý provedený skok** (jakékoli PC, které nenavazuje na předchozí instrukci: provedený skok, `jal`, `jalr`, `mret`, vstup do výjimky) začne nový proud: první slovo cíle dorazí o jeden čas slova po přesměrování. Instrukce začne, až dorazila **všechna** slova, která zabírá (32bitová instrukce na adrese 4k + 2 zabírá dvě slova), a slovo se uvolní pro předvýběr, když instrukce za ním začala (issue). V ustáleném stavu proto 32bitové instrukce z flash při 48 MHz trvají `fetch.flash.word.l1` = 2 takty a komprimované 1 takt (dvě na slovo); první `fetch.depth` slov po pomalém úseku je už v bufferu („první dvě nekomprimované instrukce za 1 takt“, CaiB). Stav předvýběru (`fs`, kruhy příchodů a spotřeby) je součást stavu čipu a snímku.
5. **Datové přístupy (M2):** čekací takty navíc k instrukci podle oblasti: SRAM (`data.sram.load/store`), flash (`data.flash.load.l0/l1`, zápis CPU do flash se ignoruje), APB1/APB2 (`data.apb.*`), AHB (`data.ahb.*`: RCC, FLASH, EXTEN, později DMA), PFIC a SysTick (`data.core.*`), registry debug modulu (`data.debug.*`). Oblasti definuje `regionOf` v `bus/memmap.ts`.

**Zdržená instrukce a hranice dávky.** Instrukce se spustí v okamžiku, kdy dorazila všechna její slova; ten okamžik je její čas pro sběrnici a pro hranice dávek (ZADANI.md §6.2). Jestliže by se spustila až na nebo za limitem `runUntil` (nebo před ní má proběhnout událost plánovače), nespustí se: stav předvýběru zůstane beze změny, `runUntil` skončí a `Cpu.stallStart` říká, kdy instrukce začne. Výsledek proto nezávisí na délce dávek (test `fetch-model.test.ts`: kroky po 1–9 taktech dávají přesně stav jednoho dlouhého běhu).

6. **Vstupy (M4):** `sync.gpio.indr` = takty mezi změnou úrovně na pinu a viditelností v `GPIOx_INDR` (vstupní synchronizér, A-010). Instrukční model: 0. Odvození z měření: etapa 2 (M6).

**Není modelováno** (kandidáti na rozšíření podle měření, §5.11.4): souběh datových přístupů a fetch na stejné sběrnici (načtení z flash při běhu z flash, přístup do SRAM při běhu ze SRAM), závislost na zarovnání v rámci řádku flash, rozdíl „první série v běhu“ (7 vs. 8 taktů v CaiB), vliv předchozí instrukce na latenci.

Instrukční model (`instruction`) počítá 1 takt na instrukci a výjimku též 1 takt. Kalibrovaný model (`calibrated`) čte všechny hodnoty z tabulky; chybějící nebo neznámý parametr je chyba (`TimingTableError`).

## Odvození parametrů z protokolu `CAL v1`

Označení: `T(případ, N)` = medián (`med`) z řádku `CAL <případ> <konfigurace> n=<N>`; `u(případ) = (T(případ, 64) − T(případ, 8)) / 56` je počet taktů na jednotku sekvence (režie volání se odečte rozdílem). Linearitu kontroluje i `(T(8) − T(1)) / 7`; odchylka víc než o 5 % je nesoulad struktury (§5.11.4). Konfigurace `RAM` = sekvence běží ze SRAM (fetch ze SRAM bez čekacích taktů se považuje za nejblíže čistému vykonání, ověřuje se porovnáním `ALU.C16` a `ALU.C32` v RAM a flash).

| Parametr | Vzorec (konfigurace `48M.ACTLR1.RAM`, pokud není uvedeno jinak) | Poznámka |
|---|---|---|
| `exec.alu.c16` | `u(ALU.C16)` | published = 1 (CaiB) |
| `exec.alu.c32` | `u(ALU.C32)` | ve flash vychází přes 1 díky fetch (hypotéza propustnosti, §5.11.1 bod 2) |
| `exec.shift.c32`, `exec.upper.c32`, `exec.csr.c32`, `exec.fence.c32` | `u(SHIFT.C32)`, `u(UPPER.C32)`, … | |
| `exec.branch.nt.c32` | `u(BRANCH.NT.C32)` | |
| `exec.branch.t.c32`, `ctrl.flush` | `u(BRANCH.T.C32) = exec.branch.t.c32 + ctrl.flush`; předpoklad `exec.branch.t.c32 = exec.branch.nt.c32` ⇒ `ctrl.flush = u(BRANCH.T.C32) − u(BRANCH.NT.C32)` | kontrola: `JAL.C32`, `JAL.C16`, `BRANCH.T.C16` musí dát stejné `ctrl.flush` |
| `exec.jal.c32` / `c16` | `u(JAL.C32) − ctrl.flush` / `u(JAL.C16) − ctrl.flush` | |
| `exec.jalr.c32` | `u(JALR.PAIR.C32) − u(UPPER.C32) − ctrl.flush` | pár `auipc` + `jalr` |
| `exec.load.c32` | `u(LOAD.SRAM.W32) − (data čekací takty SRAM, M2)` | do M2 se klade rovno `u(LOAD.SRAM.W32)` |
| `exec.store.c32` | totéž pro `STORE.SRAM.W32` | `examples/function_in_ram` ≈ 2 takty `c.sw` do GPIO |
| `fetch.flash.word.l1` / `.l0` | `u(ALU.C32)` v konfiguraci `48M.ACTLR1.FLASH` / `24M.ACTLR0.FLASH` (v ustáleném stavu je instrukce omezená fetchí: takty na instrukci = takty na slovo) | `scripts/calibration-import.mjs` |
| `fetch.sram.word` | `u(ALU.C32)` v RAM, jen když je větší než `exec.alu.c32` | |
| `fetch.depth` | z chování první série (`ALU.C32.COLD`, počet instrukcí s 1 taktem na začátku) | ručně, import ho nevyvozuje |
| `data.<oblast>.load/store` | `u(LOAD/STORE.<oblast>.W32) − exec.load/store.c32` v RAM | souběh fetch a data na sběrnici SRAM se projeví v `u` (viz §5.11.4); `exec.load/store.c32` se klade rovno `exec.alu.c32` |

Zdroje publikovaných hodnot: CaiB/CH32V003-Architecture-Exploration `Analysis/InstructionTimingProcess.md` (komprimované ALU 1 takt/instrukci, nekomprimované 5 → 8 a 9 → 16 taktů v sérii, první série odchylka), `examples/function_in_ram/function_in_ram.c:47` (zápis do GPIO ≈ 2 takty), `examples/exti_pin_change_isr/README.md` (latence EXTI 15–29 taktů; použije se v M6).

## Rozšíření modelu

Každé rozšíření struktury (§5.11.4) se zapíše sem: jev, měření, nové parametry, a do A-005.
