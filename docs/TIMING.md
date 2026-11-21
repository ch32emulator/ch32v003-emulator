# Model časování (TIMING)

Struktura modelu je v kódu (`packages/core/src/timing/`), všechna čísla jsou v tabulce `packages/core/src/timing/tables/ch32v003.timing.json` (ZADANI.md §5.11). Tento dokument popisuje strukturu, význam parametrů a **vzorce odvození parametrů z měření** kalibračním firmwarem (`docs/CALIBRATION.md`). Stav: M1 (vykonání a skoky). Fetch a datové přístupy přibudou v M2, přerušení v M6, DMA v M12.

## Struktura (M1)

1. **Vykonání:** instrukce má základní takty podle třídy operace (`ALU`, `SHIFT`, `UPPER`, `BRANCH_NT`, `BRANCH_T`, `JAL`, `JALR`, `LOAD`, `STORE`, `CSR`, `MRET`, `ECALL_EBREAK`, `FENCE`, `WFI`) a podle formy (16 bit / 32 bit; třída existuje jen ve formách, které instrukční sada má). HINT a `c.nop` počítají jako `ALU`. Hodnoty se při dekódování uloží do záznamu cache (`cyc`), takže horká smyčka jen přičítá.
2. **Provedený skok:** každý provedený podmíněný skok, `jal`, `jalr` a `mret` přičte `ctrl.flush` (znovunaplnění pipeline); podmíněný skok má navíc `exec.branch.t.*` (provedený) místo `exec.branch.nt.*` (neprovedený).
3. **Vstup do výjimky:** `ctrl.trap` taktů za každou synchronní výjimku (neplatná instrukce, chyba přístupu, `ecall`, `ebreak` bez debuggeru). Latence přerušení je samostatná věc (M6).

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
| `fetch.*` (M2) | rozdíl `u(X)` ve flash a v RAM pro ALU 16/32 bit, závislost na `ACTLR`, zarovnání (`ALU.C32.MISALIGNED`), studený fetch (`*.COLD`) | |
| `data.*` (M2) | `u(LOAD.<oblast>.Wn) − u(ALU.C32)` v RAM | souběh fetch a data na sběrnici SRAM se projeví v `u` (viz §5.11.4) |

Zdroje publikovaných hodnot: CaiB/CH32V003-Architecture-Exploration `Analysis/InstructionTimingProcess.md` (komprimované ALU 1 takt/instrukci, nekomprimované 5 → 8 a 9 → 16 taktů v sérii, první série odchylka), `examples/function_in_ram/function_in_ram.c:47` (zápis do GPIO ≈ 2 takty), `examples/exti_pin_change_isr/README.md` (latence EXTI 15–29 taktů; použije se v M6).

## Rozšíření modelu

Každé rozšíření struktury (§5.11.4) se zapíše sem: jev, měření, nové parametry, a do A-005.
