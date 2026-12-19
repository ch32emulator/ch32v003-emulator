# Předpoklady (ASSUMPTIONS)

Nezdokumentované nebo nejisté chování HW, které emulátor řeší po svém (ZADANI.md §11). Každý předpoklad má ID, odpovídá mu záznam v `packages/core/src/assumptions.ts` a (po M16) výsledek ověření na čipu.

## Šablona záznamu

```
### A-NNN: <název>
- **Popis:** co se děje / co manuál neříká.
- **Zvolené chování:** co dělá emulátor (tolerantní / přísný režim).
- **Zdroj nejistoty:** odkud předpoklad pochází (manuál, ch32fun, standard RISC-V, …).
- **Ověření na HW:** ID případu `hwcheck` / `CAL` (ZADANI.md §5.11.3).
- **Výsledek ověření:** (doplní se po měření; do té doby „neověřeno“).
```

## Záznamy

### A-001: Nezarovnaný load/store
- **Popis:** Manuál QingKe V2 (tab. 2-1) uvádí výjimky 4 (load misaligned) a 6 (store misaligned), ale nepopisuje, zda jádro nezarovnaný přístup skutečně odmítne nebo ho obslouží.
- **Zvolené chování:** Každý load/store s adresou nezarovnanou na šířku přístupu vyvolá výjimku 4 / 6, `mtval` = adresa, `mepc` = PC instrukce, bez zápisu do `rd` a bez zápisu do paměti.
- **Zdroj nejistoty:** Manuál (výjimky), RISC-V Privileged spec; chování HW nezdokumentováno.
- **Ověření na HW:** `HWCHECK.MISALIGNED` (lw/lh/sw/sh na adrese +1).
- **Výsledek ověření:** potvrzeno: výjimka 4 / 6, `mepc` = PC instrukce (2026-12-12, dva kusy CH32V003, `docs/MERENI-2026-12-12.md`); `mtval` viz A-002.

### A-002: Obsah `mtval`
- **Popis:** Manuál `mtval` (0x343) vůbec nepopisuje, ale ch32fun ho čte v crash handleru (`ch32fun.c:843`).
- **Zvolené chování:** `mtval` se čte vždy 0 a zápis se ignoruje. Adresu přístupu nebo bity instrukce si emulátor pamatuje jen pro ladicí API (`Cpu.faultValue`), firmware je nevidí. Crash handler ch32fun proto v emulátoru i na čipu vypíše `mtval` 0.
- **Zdroj nejistoty:** RISC-V Privileged spec; ch32fun.
- **Ověření na HW:** `HWCHECK.MTVAL`, `HWCHECK.MISALIGNED`.
- **Výsledek ověření:** **vyvráceno a opraveno** (2026-12-12, dva kusy CH32V003, `docs/MERENI-2026-12-12.md`): původně standardní sémantika RISC-V; na čipu 0 po všech výjimkách i po zápisu (`HWCHECK.MTVAL_WRITE`, jeden kus).

### A-003: Neznámé CSR, `fence.i`, posuny s `shamt[5]=1`
- **Popis:** Manuál nepopisuje chování nedefinovaných CSR; jádro nemá Zifencei; RVC spec označuje `c.slli/c.srli/c.srai` a `slli/srli/srai` se `shamt[5]=1` na RV32 za vyhrazené.
- **Zvolené chování:** Neznámé CSR: tolerantně čtení 0, zápis ignorován (varování A-003), přísně výjimka 2. Zápis do read-only CSR (`marchid`, …): tolerantně ignorován s varováním, přísně výjimka 2. `fence.i` nedělá nic (rezervovaná pole se ignorují), ostatní `funct3` MISC-MEM a posuny se `shamt[5]=1`: výjimka 2.
- **Zdroj nejistoty:** RISC-V Unprivileged + Privileged spec (Zicsr pravidla), QingKe manuál.
- **Ověření na HW:** `HWCHECK.ILLEGAL` (csr 0x123, fence.i, c.slli/srli/srai, mul, addi x16), `HWCHECK.CSRDUMP`.
- **Výsledek ověření:** **`fence.i` vyvráceno a opraveno** (2026-12-12, dva kusy CH32V003, `docs/MERENI-2026-12-12.md`): na čipu projde jako prázdná instrukce. Potvrzeno: neznámé CSR se čtou 0 bez výjimky (4096 z 4096 čitelných), posuny a `mul` jsou nelegální, `funct3` 2–7 také (`HWCHECK.MISCMEM`, jeden kus). CSR 0x7C0 (`DBGMCU_CR`) má na čipu po startu 0x300, emulátor 0; může to nastavovat programátor, neměněno.

### A-004: INTSYSCR bit 3
- **Popis:** Manuál (kap. 3.2) označuje bity 31:3 za rezervované (MRO), ale ch32fun při `FUNCONF_ENABLE_HPE` zapisuje `0x0b` (`ch32fun.c:1149–1150`), tj. i bit 3.
- **Zvolené chování:** Existují jen bity 2:0; bit 3 a vyšší se čtou 0 a nemají účinek (ch32fun zapisuje 0x0B, přečte se 0x03).
- **Zdroj nejistoty:** QingKe manuál kap. 3.2; ch32fun.
- **Ověření na HW:** `HWCHECK.INTSYSCR`.
- **Výsledek ověření:** **vyvráceno a opraveno** (2026-12-12, dva kusy CH32V003, `docs/MERENI-2026-12-12.md`): původně se ukládal i bit 3.

### A-005: Struktura a hodnoty modelu časování; viditelnost zápisu do RAM pro fetch
- **Popis:** Manuál uvádí jen dvoustupňovou pipeline a statickou predikci skoků, žádné počty taktů. Model je řízený tabulkou `ch32v003.timing.json`, struktura v kódu (ZADANI.md §5.11); každá hodnota má `source` (`measured`/`published`/`estimate`) a `ref`. Zápis do SRAM je pro fetch viditelný hned u další instrukce (reálné jádro může mít předvýběr; `examples/self_modify_code` proto používá `fence`).
- **Zvolené chování:** M1: výkonná část (třídy operací, penalizace provedeného skoku, vstup do výjimky). M2: **fetch** (předvýběr s hloubkou, čas slova podle oblasti a `FLASH->ACTLR`, restart proudu při každém provedeném skoku, instrukce začíná, když dorazila všechna její slova) a **datové přístupy** (čekací takty podle oblasti: SRAM, flash, APB, AHB, PFIC/SysTick, debug modul). Nemodeluje se souběh datových přístupů a fetch na stejné sběrnici (možné rozšíření podle měření, §5.11.4). Hodnoty: komprimovaná ALU 1 takt a čas slova flash při 48 MHz (2 takty) z CaiB (published), ostatní odhady dokud zadavatel neprovede měření etapy 1 (Q-002).
- **Zdroj nejistoty:** CaiB/CH32V003-Architecture-Exploration, `examples/function_in_ram` (komentář), `examples/self_modify_code`.
- **Ověření na HW:** `CAL.*` (etapa 1; etapa 4: `SHIFT/UPPER/BRANCH/JALR.*C16`, `LOAD/STORE.AHB.*`, `LOAD.DEBUG.W32`, `FETCH.*`, `MRET.*`, `J1.*`, `J2.*`, `C1.*`–`C3.*`, `firmware/calibration4`), `docs/TIMING.md`.
- **Výsledek ověření:** **struktura upravena podle měření a se souhlasem zadavatele** (2026-12-13, dva kusy CH32V003, `docs/ANALYZA-Q024.md`, `docs/TIMING.md` „Rozšíření modelu“): každý provedený skok a `fence` začíná nový proud fetch, souběh dat a fetch na stejné paměti, skok z flash do SRAM; takty na instrukci sedí ve všech případech etapy 1, zbývají konstantní odchylky o 1 takt u několika případů (seznam v `calibration-chip.test.ts`, doměří etapa 4). Viditelnost zápisu do RAM pro fetch neověřena. **Viditelnost zápisu do SRAM pro fetch změřena** (2026-12-18, dva kusy CH32V003, `docs/CORE.md`, `firmware/probe_core_a`, `probe_core_b`): instrukce v prvním slově za instrukcí zápisu se provede ještě postaru, `fence`, `fence.i` nebo skok mezi nimi stačí (a4). Emulátor provádí dál novou instrukci a hlásí `W-SMC` (P22 a); horká smyčka tím nezpomalila (`docs/BENCHMARKS.md`). **Závěrečné měření** (2026-12-19, obě desky, po dvou bězích, etapy 1 až 4, `calibration/2026-12-19/final/`): všechny běhy a kusy dávají stejné mediány jako 2026-12-12 a 2026-12-13; emulátor reprodukuje 1425 z 2054 měření, zbytek a navržené změny struktury (Q1 až Q8) čekají na rozhodnutí zadavatele, [ukoly/U3-nalezy.md](ukoly/U3-nalezy.md).
- **M9:** fetch cíle skoku začíná v taktu konce skoku, nezávisle na událostech mezitím (`docs/TIMING.md`, „Začátek fetch skokového cíle a události“).

### A-006: Access fault je přesný
- **Popis:** Manuál (tab. 2-1) uvádí výjimky 5 a 7 jako nepřesné asynchronní (jádro nečeká na dokončení přístupu).
- **Zvolené chování:** Emulátor je dělá přesné: `mepc` = PC load/store instrukce, instrukce se nedokončí (žádný zápis do `rd`).
- **Zdroj nejistoty:** QingKe manuál kap. 2.1.
- **Ověření na HW:** `HWCHECK.UNMAPPED` (mepc, zda se `a0` změnilo).
- **Výsledek ověření:** **potvrzeno** (2026-12-18, dva kusy CH32V003, `docs/CORE.md` „Kde čip najde kód a data“, `firmware/probe_core_a` b4, test `core-chip.test.ts`): čtení a zápis v oblastech `core.measured.busFaults` vyvolá výjimku 5 / 7 a `mepc` ukazuje na instrukci přístupu (záznam `!500`: příčina 5, `mepc` − PC = 0); jinde čip výjimku nevyvolá (A-008). Dřívější „částečně“ (2026-12-12, `docs/MERENI-2026-12-12.md`): na 0x50000000 výjimka nevznikla.

### A-007: `mimpid`, `mvendorid`, `mhartid`
- **Popis:** Manuál uvádí u `mimpid` jen rozložení polí (tab. 7-4); `mvendorid` a `mhartid` nezmiňuje. Pozor: reset hodnoty polí z tab. 7-4 by daly `0xDC688001` (viz Q-001).
- **Zvolené chování:** `mimpid` = 0xDC688001 (reset hodnoty polí z tab. 7-4, hodnota je v popisu čipu `core.mimpid`), `mvendorid` a `mhartid` = 0. Zápis je ignorován (tolerantně) nebo výjimka 2 (přísně).
- **Zdroj nejistoty:** QingKe manuál kap. 7.2.
- **Ověření na HW:** `HWCHECK.IDREGS`.
- **Výsledek ověření:** **`mimpid` vyvráceno a opraveno** (dřív 0, Q-001), ostatní potvrzeno (2026-12-12, dva kusy CH32V003, `docs/MERENI-2026-12-12.md`).

### A-021: `mtvec`: nezarovnaná báze, výklad MODE1 a vztah k VTF
- **Popis:** Manuál požaduje zarovnání báze na 1 KB, v kap. 2.2 a 3.2 popisuje MODE0/MODE1 nekonzistentně. `examples/vector_free_table_irq` zarovnává obsluhu na 1 KB jen u přímého zápisu `mtvec`, ne u VTF („Alignment only needed on direct MTVEC writing, not VFT“).
- **Zvolené chování:** Platí výklad ze ZADANI.md §5.9 bod 6 (odpovídá ch32fun, `mtvec = InterruptVector | 3`): MODE0 = 0 jednotný vstup na základně; MODE0 = 1 položka `báze + 4n`, MODE1 = 1 absolutní adresa (bit 0 se ignoruje), MODE1 = 0 instrukce (skočí se na ni). Bity 9:2 báze se při zápisu zahodí a vznikne varování A-021. **VTF (M6) je nezávislé na `mtvec`**: kanál se zapnutým bitem 0 a odpovídajícím číslem v `VTFIDR` skáče přímo na svou adresu (i při `mtvec = 0` jako ve variantě `vector_free_table_irq_vtf`); synchronní výjimky VTF nepoužívají.
- **Zdroj nejistoty:** QingKe manuál kap. 2.2, 3.2, 3.5; ch32fun.c:1157–1158; `examples/vector_free_table_irq`.
- **Ověření na HW:** `HWCHECK.MTVEC` (stage 1), `CAL IRQ.SW.{TABLE_ABS,TABLE_INSN,DIRECT,VTF}.*` (stage 2: všechny způsoby vstupu na čipu).
- **Výsledek ověření:** **nezarovnaná báze vyvrácena a opravena** (2026-12-12, dva kusy CH32V003, `docs/MERENI-2026-12-12.md`): bity 9:2 na čipu neexistují (zápis 0x103 se přečte 0x003, 0xFFFFFFFF jako 0xFFFFFC03; `HWCHECK.MTVEC_MASK`, jeden kus). Všechny čtyři způsoby vstupu (`IRQ.SW.*`) na čipu fungují podle výkladu ze zadání.

### A-022: Debug CSR (`dcsr`, `dpc`, `dscratch0/1`) z M-módu
- **Popis:** Manuál je označuje DRW (jen debug režim).
- **Zvolené chování:** Tolerantně úložiště + varování A-022, přísně výjimka 2.
- **Zdroj nejistoty:** QingKe manuál tab. 7-1.
- **Ověření na HW:** `HWCHECK.DEBUGCSR`.
- **Výsledek ověření:** částečně (2026-12-12, dva kusy CH32V003, `docs/MERENI-2026-12-12.md`): `dcsr` 0x400000C3, zápis z M-módu nemá účinek; `dpc`, `dscratch0/1` se uloží (`dpc` bez bitu 0). Emulátor ukládá i `dcsr`. Obsah je ovlivněný připojeným programátorem, proto neměněno. **Doplněno a emulátor upraven** (2026-12-18, dva kusy CH32V003, `docs/CORE.md`, `firmware/probe_core_a`, `probe_core_b`): `dcsr` se z programu nezapíše a čte 0x400000C3 s programátorem, 0x40000003 po studeném startu; `dpc` nemá bit 0; `dscratch0/1` drží všech 32 bitů (a5, d6).

### A-023: Kódování a sémantika XW
- **Popis:** 8 komprimovaných load/store instrukcí rozšíření XW (`Xwchc`) není v manuálu WCH, kódování pochází z LLVM (`RISCVInstrInfoXwch.td`, commit `3c5f929ad093`) a potvrzují ho měření CaiB (`NewInstructionNotes.md`). Dekodér je dekóduje vždy (sloty `c.fld/c.fsd/c.fldsp/c.fsdsp` a rezervovaný funct3 = 100 v kvadrantu 0 s bity 12:11 = 00).
- **Zvolené chování:** Rozbalení na standardní `lbu`/`lhu`/`sb`/`sh` (relativně k registru nebo `sp`); ostatní kódování ve slotu stack-skupiny jsou rezervovaná (výjimka 2).
- **Zdroj nejistoty:** LLVM, CaiB; ověřeno proti `llvm-mc` (24 vektorů v `packages/core/test/vectors/decoder.json`).
- **Ověření na HW:** `HWCHECK.XW` (8 instrukcí na čipu).
- **Výsledek ověření:** potvrzeno: všech 8 instrukcí (2026-12-12, dva kusy CH32V003, `docs/MERENI-2026-12-12.md`).

### A-029: `mret` nastaví MPIE = 1
- **Popis:** Manuál říká jen, že se po `mret` obnoví MIE z MPIE a MPOP z MPPOP.
- **Zvolené chování:** Standardní RISC-V chování: MPIE ← 1 (po `mret` čte `mstatus` s MPIE = 1).
- **Zdroj nejistoty:** RISC-V Privileged spec.
- **Ověření na HW:** `HWCHECK.MRET`.
- **Výsledek ověření:** potvrzeno: 0x1888 po `mret` s 0x1880 (2026-12-12, dva kusy CH32V003, `docs/MERENI-2026-12-12.md`).

### A-030: Fetch z nespustitelné adresy
- **Popis:** Manuál (tab. 2-1) uvádí výjimku 1 (fetch command access error), nepopisuje podmínky.
- **Zvolené chování:** Fetch mimo flash (aliasy 0x0 a 0x0800_0000) a SRAM vyvolá výjimku 1 s `mtval` = adresa; 32bitová instrukce na poslední půlslově oblasti také (`mtval` = adresa druhé půlslabiky).
- **Zdroj nejistoty:** QingKe manuál tab. 2-1.
- **Ověření na HW:** `HWCHECK.FETCHFAULT` (zatím neimplementováno ve firmwaru; doplnit v etapě 2).
- **Výsledek ověření:** **Vyvráceno a opraveno** (2026-12-18, dva kusy CH32V003, `docs/CORE.md`, `firmware/probe_core_a`, `probe_core_b`): výjimka 1 jen v oblastech `core.measured.busFaults` (za koncem flash a SRAM a v dírách kolem systémové flash, b1, b2); jinde jádro provede, co čte: registr periferie, systémovou flash, option bytes, 0 jako nelegální instrukci (výjimka 2). Emulátor kód mimo flash a SRAM dekóduje bez vedlejších účinků čtení a hlásí `W-FETCH`.

### W-FLASHWRITE: Zápis CPU do flash bez řadiče FLASH
- **Popis:** Zápis instrukcí `sb/sh/sw` do flash adres.
- **Zvolené chování:** Ignoruje se s varováním `W-FLASHWRITE`, v přísném režimu access fault 7. Programování flash řeší M14 (FLASH periferie).
- **Zdroj nejistoty:** TRM (FLASH), zadání §10.1.
- **Ověření na HW:** —
- **Výsledek ověření:** **potvrzeno** (2026-12-17, dva kusy CH32V003, [FLASH.md](FLASH.md), `firmware/probe_flash_a` `pg.byte`, `pg.word`, test `flash-chip.test.ts`): zápis CPU do flash bez režimu řadiče (i při zámku) čip tiše ignoruje, výjimka nepřijde. Přísný režim (výjimka 7) je volba emulátoru.

### A-008: Čtení nenamapované adresy
- **Popis:** Manuál nepopisuje chování CPU při přístupu na adresu bez paměti nebo periferie (mimo access fault v tab. 2-1).
- **Zvolené chování:** Tolerantně čtení vrátí 0, zápis se ignoruje a vznikne varování `A-008` (deduplikované). Přísně nastane přesný access fault 5 / 7 s adresou v `mtval` (A-006). Zápis CPU do flash bez řadiče FLASH se chová stejně (varování `W-FLASHWRITE`).
- **Zdroj nejistoty:** QingKe manuál kap. 2.1 (tab. 2-1).
- **Ověření na HW:** `HWCHECK.UNMAPPED` (`lw` / `sw` na `0x50000000`).
- **Výsledek ověření:** potvrzeno pro 0x50000000: čtení 0, zápis bez účinku, bez výjimky (2026-12-12, dva kusy CH32V003, `docs/MERENI-2026-12-12.md`). **Rozšířeno a opraveno** (2026-12-18, dva kusy CH32V003, `docs/CORE.md`, `firmware/probe_core_a`, `probe_core_b`): čtení a zápis za koncem flash a SRAM, v dírách kolem systémové flash a v části oblasti jádra vyvolají výjimku 5 a 7 i v tolerantním režimu (mapa `core.measured.busFaults`, `docs/CORE.md`); ostatní adresy bez registru čtou 0 (čip: poslední hodnotu na sběrnici, neemulováno).

### A-013: Rozlišení času desky, zaokrouhlení, pořadí událostí (návrh)
- **Popis:** Čas desky je celé číslo v nanosekundách (`number`, rozsah 2⁵³ ns ≈ 104 dní). Převod taktů na čas je po částech lineární (úsek na každou frekvenci HCLK), `timeOf(c) = startTimeNs + floor((c − startCycle) × 10⁹ / freqHz)` počítané přesně bez `BigInt` (zbytek + dělení po třech číslicích základu 1000). `firstCycleAtOrAfter(t)` je definovaná výhradně přes `timeOf`.
- **Zvolené chování:** (1) Rozlišení 1 ns je asi 1/20 taktu při 48 MHz; pořadí událostí ve stejné nanosekundě určuje klíč `(čas, index, pořadí)` (M8). (2) **Instrukce přistupuje ke sběrnici v čase svého začátku**; začátek je poté, co dorazila všechna její slova z předvýběru (instrukce se zdrženou fetchí začne později a hranice dávky se vztahuje k tomuto začátku; zdržená instrukce se u limitu nespustí a stav modelu zůstane nezměněn). (3) Změna HCLK začíná nový úsek na taktu, ve kterém běží zapisující instrukce (její začátek). (4) Doba náběhu oscilátorů a PLL je ve skutečném čase (ns), ne v taktech: při změně frekvence se naplánované události přepočítají. (5) Při překročení rozsahu se deska zastaví s důvodem `timeRange`.
- **Zdroj nejistoty:** vlastní rozhodnutí (ZADANI.md §6.2).
- **Ověření na HW:** — (jde o konvenci emulátoru)
- **Výsledek ověření:** bez vazby na HW: konvence emulátoru (čas desky v ns, klíč `(čas_ns, index, pořadí)`, ZADANI.md §6.2), ověřuje se testy `timebase.test.ts`, `scheduler.test.ts` a `board.test.ts`.

### A-011: Zmrazení celé desky při ladění bez ohledu na `DBGMCU_CR`
- **Popis:** Na skutečném čipu se při zastavení jádra debuggerem časovače a watchdogy zastaví jen podle `DBGMCU_CR` (ch32fun ho čte i zapisuje, `ch32fun.h:819–827`); manuál QingKe V2 to nepopisuje úplně.
- **Zvolené chování:** Při zastavení (breakpoint kteréhokoli čipu, pauza, krok) **stojí čas celé desky**: žádný čip nic nevykoná, nenaskočí SysTick, TIM, USART ani watchdog, bez ohledu na `DBGMCU_CR`. Zastavení je řez v klíči zastavení (A-012). `DBGMCU_CR` se zatím jen ukládá. Záměrná odchylka od HW.
- **Zdroj nejistoty:** ZADANI.md §10.4, §15 bod 16; `ch32fun.h:819–827`.
- **Ověření na HW:** — (jde o konvenci emulátoru; zastavení watchdogů podle `DBGMCU_CR` patří do bodu 8 průzkumu periferií)
- **Výsledek ověření:** bez vazby na HW pro emulátor (zastavení celé desky je konvence ladění, ZADANI.md §10.4; testy `watchdog.test.ts`, `pwr-chip.test.ts`). Chování čipu při zastaveném jádře **neověřitelné** s dostupným programátorem (2026-12-18, dva kusy CH32V003, `docs/CORE.md`, `firmware/probe_core_e4`): zastavení přes `minichlink` s měřicím firmwarem čip restartovalo a výsledky desek si odporují (P21 a). `DBGMCU_CR` drží všech 32 bitů a reset ho nemění (emulátor beze změny).

### A-012: Zastavení desky je řez v klíči zastavení
- **Popis:** Čip A zastaví s klíčem `kA = (tA, A, …)` (breakpoint, `ebreak`, krok, chyba v přísném režimu). Instrukce A s klíčem `kA` se nevykoná.
- **Zvolené chování:** V lockstepu je zastavení přesně v okamžiku, kdy je instrukce s klíčem `kA` globálně nejmenší: každý čip vykonal všechny instrukce a události s klíčem `< kA`, žádnou s klíčem `≥ kA` (čip s nižším indexem tedy vykonal i instrukci ve stejné nanosekundě, čip s vyšším ne). Čas desky je `tA`. Nic se nevrací ani nezarovnává (`docs/LOCKSTEP.md`). Kauzální plánovač (M9) dává stejný stav zarovnáním ze snímků. Čip s instrukcí zdrženou čekáním na fetch má klíč v čase jejího začátku; instrukce, která limit přesáhla, „odnese“ čítač taktů čipu za řez (instrukce je nedělitelná).
- **Zdroj nejistoty:** vlastní rozhodnutí (ZADANI.md §6.2, §7.2).
- **Ověření na HW:** — (konvence emulátoru)
- **Výsledek ověření:** bez vazby na HW: konvence emulátoru (řez při zastavení, ZADANI.md §6.2, §7.2), ověřuje se testy `board.test.ts` a `causal-align.test.ts`.

### A-014: Signál stop reply pro čipy, které zastavení nezpůsobily (režim „Zastavit všechny relace“)
- **Popis:** V režimu „Zastavit všechny relace“ (§10.4; `board.json` `gdb.stopAll`, přepínač v hlavním okně) dostane relace čipu, který zastavení nezpůsobil, stop reply. Protokol GDB nemá „zastaveno cizí příčinou“, volba signálu je na nás.
- **Zvolené chování:** `SIGINT` (2), stejný jako u Pause (`T02`): GDB vypíše „Program received signal SIGINT“, zobrazí stav čipu v řezu a `continue` pokračuje bez dalších kroků; čip je držený relací, deska pokračuje až po Continue ve všech relacích. Relace čipu, jehož zastavení vyhrálo, dostane `SIGTRAP` (`T05`). Ve výchozím režimu ostatní relace stop reply nedostanou.
- **Zdroj nejistoty:** protokol GDB (`T` pakety); chování klientů VS Code (Cortex-Debug, Native Debug) a PlatformIO.
- **Ověření:** automaticky s `gdb-multiarch` 17.1 (`packages/gdb/test/gdb-multi.test.ts`); VS Code a PlatformIO ručně (Q-010).
- **Výsledek ověření:** bez vazby na čip (protokol GDB): `gdb-multiarch` 17.1 ověřeno (`packages/gdb/test/gdb-multi.test.ts`, `multi.test.ts`); VS Code a PlatformIO čekají na ruční ověření zadavatelem (Q-010).

### A-028: Rozsahy variací a nominální doby náběhu
- **Popis:** Nominální doby náběhu v hodinové konfiguraci čipu: HSI 10 µs (datasheet tab. 3-11 `tSU(HSI)`), HSE 2 ms (datasheet tab. 3-10 `tSU(HSE)`, maximum, typ. hodnota není uvedena), LSI 80 µs (tab. 3-12). Dobu zachycení PLL datasheet neuvádí.
- **Zvolené chování:** Nominální hodnoty jsou v popisu čipu (`clock` v `packages/core/src/chips/*.chip.json`). **CH32V003 podle měření:** PLL 200 ns (5 taktů HSI), LSI 20,2 µs, `HSERDY` nejdřív po 24 576 taktech HSI = 1,024 ms ([RCC.md](RCC.md)); CH32V00x má dál odhad PLL 100 µs a LSI z datasheetu. Režim variací (`packages/core/src/board/variations.ts`, §6.8) losuje bezstavově `draw(semínko, index čipu, účel, klíč jevu)`: **HSI** jednou při zapnutí v rozsahu datasheetu V1.1 tab. 3-11 (`room`: −1,2 … +1,6 %, 0…70 °C; `full`: ±2,2 %, −40…85 °C; rozlišení 1 ppm, výsledek v celých Hz); **LSI** jednou při zapnutí 100…150 kHz (tab. 3-12; P11 a); **doba PLL** při každém `PLLON`: CH32V003 168…208 ns (co nechává otevřené rozlišení měření), CH32V00x 20…200 µs (odhad; klíč = čas zapisující instrukce); **latence přerušení** ± `tolerance` parametru `irq.entry.base` (1 takt; klíč = čas vstupu do přerušení); **synchronizace vstupů** ± `tolerance` `sync.exti` (pro každou hranu EXTI) a `sync.gpio.indr` (pro poslední hranu pinu čtenou z `INDR`; hrany generátoru, které jsou funkcí času, jitter `INDR` nemají); **zpoždění debug hostitele** 1 µs … 1 ms (A-018: od desítek taktů po ms jako minichlink; klíč = čas zápisu `DMDATA0`); **vzor RAM a registrů** `ramInit = random` se semínkem desky (profil `dev`: semínko 0). **HSE (M14, A-047):** frekvence krystalu se losuje jednou při zapnutí v toleranci `clock.hseTolerancePpm` (výchozí ±50 ppm) kolem jmenovitého `clock.hseHz`; doba náběhu HSE při každém `HSEON` v rozsahu 0,5…2 ms, u CH32V003 nejméně 1,024 ms (2 ms je údaj datasheetu, tab. 3-10). HSI startup se nelosuje (datasheet uvádí jen typickou hodnotu). Lookahead se počítá z dolní meze rozsahu (EXTI má 0, USART RX z nejvyšší frekvence 48 MHz + tolerance).
- **Zdroj nejistoty:** CH32V003 Datasheet V1.1 kap. 3.3.6; náběh krystalu a rozptyl mezi více kusy.
- **Ověření na HW:** `RCCPROBE pll.on*`, `val.pll.*`, `val.lsi.*`, `val.hse.up*`, `val.trim` (`firmware/probe_rcc_a`, `probe_rcc_b`).
- **Výsledek ověření:** **změřeno 2026-12-16** na dvou kusech (Q-005): PLL 5 taktů HSI při každém zapnutí, LSI 20,6 a 19,8 µs, kmitočty HSI a LSI v [RCC.md](RCC.md) leží v mezích datasheetu. Náběh krystalu neověřitelný bez HW (krystal zadavatel nemá, Q-027).

### A-031: Reset hodnota `RCC_CFGR0` (HCLK po resetu)
- **Popis:** ZADANI.md (§5.8, §6.2, §8.1) uvádí `RCC_CFGR0` po resetu `0x00000020` (HPRE = 0010: HCLK = HSI/3 = 8 MHz) s odkazem na TRM. **TRM V1.3 (tab. 3-1, kap. 3.4.2) i datasheet (kap. 3.3.3: „24MHz RC oscillator is used as the default CPU clock“) uvádějí `0x00000000`, tj. 24 MHz.** Viz Q-004.
- **Zvolené chování:** Platí hodnota ze zadání (`RCC_CFGR0_RESET = 0x20` v `rcc.ts`) a testy HCLK 8 MHz po resetu. Změna je jedna konstanta.
- **Zdroj nejistoty:** rozpor zadání × TRM/datasheet (zrcadlo TRM V1.3: github.com/wuxx/nanoCH32V003/doc/CH32V003RM_EN.PDF).
- **Ověření na HW:** `HWCHECK.RESET_STATE` (kalibrační firmware zachytí `RCC_CTLR`, `RCC_CFGR0`, `RCC_RSTSCKR` na první instrukci po resetu).
- **Výsledek ověření:** potvrzeno `RCC_CFGR0` = 0x20 po softwarovém resetu (2026-12-12, dva kusy CH32V003, `docs/MERENI-2026-12-12.md`); i po zapnutí napájení (jeden kus, `docs/PROGRAMATOR.md`). Znovu 2026-12-16 po resetu přes `PFIC_CFGR`, `PFIC_SCTLR` i programátorem, dva kusy (`RCCPROBE reset.*`, [RCC.md](RCC.md)).

### A-032: Sémantika SysTick
- **Popis:** TRM (kap. 6.5.4) popisuje registry `CTLR`, `SR`, `CNT`, `CMP`, nepopisuje přesně periodu při `STRE`, fázi děličky /8, okamžik nastavení `CNTIF` ani to, jestli je přerušení úroveň.
- **Zvolené chování (CH32V003, podle měření):** tik, který najde `CNT` = `CMP`, nastaví `CNTIF` a `CNT` jde na 0 (`STRE`), nebo o 1 dál: perioda `CMP` + 1, příznak se čte o tik později než shoda; start s `CNT` = `CMP` ho nastaví hned. Zápis platí od dalšího taktu, zápis 0 do `SR` v taktu shody vyhraje. Dělička /8 běží volně (v emulátoru na násobcích 8 taktů od zapnutí), po `STE` se zpozdí o 3 takty. Přerušení 12 je úroveň (`CNTIF` a `STIE`). Zápis bajtu a půlslova se ztratí. Reset nechá `CNT` a `CMP`. Žádost do PFIC vzniká v taktu shody, tedy takt před čtením příznaku: parametry `irq.*` jsou měřené od `CNT` = `CMP` a tak zůstávají (`docs/TIMING.md`). Popis: [RCC.md](RCC.md). **CH32V00x:** dřívější model (`SysTickV00x`), neměřeno.
- **Zdroj nejistoty:** TRM kap. 6.5.4.
- **Ověření na HW:** `RCCPROBE stk.*`, `div8.*`, `irq.*` (`firmware/probe_rcc_b`), `reset.*` (`probe_rcc_a`).
- **Výsledek ověření:** **změřeno a přeneseno** (2026-12-16, dva kusy, vždy stejně; test `rcc-chip.test.ts`). Zpoždění startu /8 je změřené jen na 2 až 3 takty.

### A-018: Zpoždění emulovaného debug hostitele
- **Popis:** `printf` z ch32fun jde přes registry `DMDATA0/1`; skutečný programátor (minichlink, `DefaultPollTerminal`, `minichlink.c:3167–3209`) je čte v dotazovací smyčce po milisekundách. Emulátor hraje roli hostitele od taktu 0 (ZADANI.md §8.1).
- **Zvolené chování:** Zápis do `DMDATA0` s nastaveným bitem 7 naplánuje potvrzení za `debugHostDelayCycles` taktů (výchozí 64, `DEFAULT_DEBUG_HOST_DELAY_CYCLES`, konfigurovatelné per čip). Hostitel potvrzuje **každý** stav s bitem 7: `0x80` (po `SetupDebugPrintf`), `0x84` (`poll_input`), `0xC0`/`0xCx` (timeout) i zprávy s 1–7 znaky; vyzvedne znaky podle `(DMDATA0 & 0xF) − 4`, zapíše `DMDATA1 = 0` a `DMDATA0` = čekající vstup (bajty 1–3, počet + 4, bit 7 = 0) nebo 0. Časování firmwaru s `printf` je proto rychlejší než na HW. V režimu variací (M8) se zpoždění losuje z rozsahu od desítek taktů po jednotky ms.
- **Zdroj nejistoty:** minichlink (zdroj), skutečná doba odezvy závisí na programátoru a USB.
- **Ověření na HW:** `HWCHECK.DEBUGHOST` (M16; měření doby mezi zápisem a potvrzením přes SysTick).
- **Výsledek ověření:** **Změřeno** (2026-12-18, dva kusy CH32V003, `docs/CORE.md`, `firmware/probe_core_a`, `probe_core_b`): WCH-LinkE 2.18 s `minichlink` potvrdí za 1,5 až 4,4 ms, průměr 2,0 až 2,4 ms (e1). Rozsah variací upraven na 1,5 až 4,5 ms; výchozí zpoždění 64 taktů zůstává záměrně krátké.

### A-019: `DMSTATUS_SENTINEL`
- **Popis:** `DidDebuggerAttach()` (`ch32fun.h:1104`) čte `0xE00000FC`; význam registru není v debug manuálu.
- **Zvolené chování:** 0 = debugger připojen. Bez něj čtou `DMDATA0`, `DMDATA1` i sentinel **totéž náhodné nenulové slovo** (losování ze semínka, stálé do dalšího zapnutí) a zápisy se zahodí, jak to dělá čip; `ebreak` vyvolá výjimku 3 místo zastavení. Zda `printf` čeká na timeout a zda skončí `while( !DebugPrintfBufferFree() )`, proto rozhoduje semínko: bity 7:6 = 10 čekají u každého `printf`, bit 7 = 1 smyčku nikdy neukončí (`ch32fun.c:1744–1767`).
- **Zdroj nejistoty:** ch32fun.
- **Ověření na HW:** `HWCHECK.SENTINEL` (čtení bez a s připojeným programátorem).
- **Výsledek ověření:** potvrzeno a emulátor upraven (2026-12-12, jeden kus, `docs/PROGRAMATOR.md`, Q-025). Rozdělení hodnoty mezi kusy neznáme, losuje se rovnoměrně.

### A-020: Registry debug modulu přežijí reset čipu
- **Popis:** Manuál nepopisuje, zda `SYSRESET` nuluje `DMDATA0/1`.
- **Zvolené chování:** Nenuluje (data čekající na potvrzení se potvrdí znovu); nuluje je jen zapnutí (`powerOn`). GDB relace dostane po `monitor reset halt` stop reply jen při zastavení před první instrukcí (ZADANI.md §8.1).
- **Zdroj nejistoty:** debug manuál mlčí.
- **Ověření na HW:** `HWCHECK.DMDATA_RESET`.
- **Výsledek ověření:** **Potvrzeno** (2026-12-18, dva kusy CH32V003, `docs/CORE.md`, `firmware/probe_core_a`, `probe_core_b`): `DMDATA1` přežije softwarový reset i reset od IWDG (d5). Zápis bajtu nebo půlslova se ztratí (e2), emulátor upraven.

### A-027: Obsah SRAM a registrů po zapnutí a po resetu
- **Popis:** RISC-V hodnotu registrů x1–x15 a SRAM po zapnutí nedefinuje; TRM neuvádí, zda reset (SYSRESET, watchdog, probuzení ze standby) SRAM zachová.
- **Zvolené chování:** Po zapnutí a „studeném startu“ se SRAM a x1–x15 naplní podle `ramInit` (`zero`, `fill`, `random` = bezstavové losování `draw(ramSeed, čip, ram, adresa)`; profil `dev` používá `random` se semínkem 0, `standalone` se semínkem desky). Reset čipu (SYSRESET, watchdog) a reset desky bez studeného startu SRAM zachová; registry x1–x15 po resetu zachovají také (jádro je při resetu nenuluje, nebylo ověřeno).
- **Zdroj nejistoty:** vlastní rozhodnutí; kalibrační firmware zachytí x1–x15 na první instrukci po resetu a otisk SRAM po zapnutí a po SYSRESET.
- **Ověření na HW:** `HWCHECK.RESET_STATE`.
- **Výsledek ověření:** částečně (2026-12-12, jeden kus, `docs/PROGRAMATOR.md`): po zapnutí je RAM náhodná, ale pro daný kus z velké části stejná; reset ji zachová. `RSTSCKR` po zapnutí ukazuje v uživatelském programu jen `SFTRSTF`, protože čip prošel bootloaderem (`START_MODE` = 1); emulátor upraven (Q-025). **Změřeno a emulátor upraven** (2026-12-18, dva kusy CH32V003, `docs/CORE.md`, `firmware/probe_core_a`, `probe_core_b`): reset (softwarový, IWDG, lockup) zachová x1 až x15 a také `mscratch`, `mepc` a `mcause`; `mstatus`, `mtvec` a `INTSYSCR` nuluje (d3). Po zapnutí jsou v registrech zbytky bootloaderu, pro kus skoro stejné, `mepc` = 0x3FE (d6); emulátor bootloader nemá a registry dál losuje, CSR po zapnutí nuluje.

### A-033: Sémantika ladění: `ebreak`, spánek a krok
- **Popis:** Chování ladicího rozhraní reálného čipu při pokračování po `ebreak`, při zastavení spícího jádra a při kroku přes `wfi` je dáno programátorem a debug modulem, ne manuálem.
- **Zvolené chování:** (1) Pokračování po zastavení na `ebreak` ho přeskočí (jinak by jádro zastavilo na téže instrukci donekonečna). (2) Zastavené spící jádro si spánek pamatuje a po pokračování usne znovu (žádné falešné probuzení). (3) Krok vykoná jednu instrukci; vstup do přerušení a první instrukce obsluhy se počítají jako jeden krok. (4) Krok spícího čipu čeká na jeho probuzení, nejvýš `maxIdleNs` (1 ms času čipu); pak čip zůstane na místě s varováním `W-STEP-SLEEP` (ZADANI.md §10.4). (5) Breakpoint na aktuálním PC se při pokračování a při kroku jednou přeskočí, ať zastavení způsobilo cokoli.
- **Zdroj nejistoty:** vlastní rozhodnutí (emulátor není programátor).
- **Ověření na HW:** — (konvence emulátoru)
- **Výsledek ověření:** bez vazby na HW pro emulátor (sémantika ladicího API, ZADANI.md §5.9; test `debug-api.test.ts`). Na čipu změřeno (2026-12-18, dva kusy CH32V003, `docs/CORE.md` b3, d6): `ebreak` (i `c.ebreak` a `ebreak` s nenulovým `rd` nebo `rs1`) vyvolá výjimku 3 s programátorem i bez něj; emulátor v profilu `dev` dál zastaví desku (záměr), v `standalone` vyvolá výjimku 3 jako čip.

### A-010: Synchronizace vstupu GPIO (INDR) a EXTI
- **Popis:** TRM (obr. 7-2, kap. 7.2.6, obr. 6-1) kreslí vstupní cestu jen jako Schmittův klopný obvod, vstupní datový registr a hranový detektor; počet taktů mezi změnou úrovně na pinu a jejím viditelným efektem v `GPIOx_INDR` a v příznaku EXTI neuvádí. TRM jen říká, že data pinů se vzorkují „při každém taktu APB2“.
- **Zvolené chování:** `INDR` čte síť v čase `čas(takt − sync.gpio.indr)` (2 takty, tabulka časování; instrukční model 0). Čtení čipu tedy nevidí změnu z posledních `sync` taktů, **ani vlastního výstupu** pinu. EXTI (M6) odvozuje hrany z **historie sítě** (citlivý vstup, ZADANI.md §6.4 pravidlo 2 a 4) a nastaví příznak o `sync.exti` taktů (2) po taktu, ve kterém hrana vznikla (zápis pinu: takt začátku zapisující instrukce, A-013). Obě zpoždění jsou skryta za dobou zapisující instrukce (store = 2 takty), takže je lze změřit jen nepřímo (`CAL SYNC.NOPS.*`, `SYNC.GPIO.INDR.K*`, import to u neurčitelných hodnot hlásí). Latence pin–pin z `examples/exti_pin_change_isr/README.md` obsahuje `sync.exti` i vstup do přerušení (A-038). V analogovém režimu (CNF = 00) vidí 0 všechny číslicové vstupy pinu, i s hranou při přepnutí ([GPIO.md](GPIO.md)). `SWIEVR` jde u CH32V003 přes stejné zpoždění jako hrana (Q5 v `ukoly/U2A-nalezy.md`, varianta a).
- **Zdroj nejistoty:** TRM; zveřejněné měření latence EXTI → pin (15–29 taktů).
- **Ověření na HW:** `CAL SYNC.GPIO.INDR.K0…K6`, `CAL SYNC.NOPS.SW / .EXTI` (kalibrace etapa 2, `firmware/calibration2`), `CAL J4.EXTI.*` (etapa 4: `SWIEVR`), `GPIOPROBE edge.*`, `bshr.*`, `window.*`, `capture.*` (`firmware/probe_gpio_b`).
- **Výsledek ověření:** ověřeno (2026-12-16, dva kusy CH32V003): hrana časovače se v `INDR` i v `INTFR` ukáže ve stejném taktu jako v emulátoru s hodnotou 2 pro obě zpoždění. Samo `BSHR` → `INDR` rozlišit nejde (≤ 2 takty, schované za zápisem), 2 je tedy součet s výstupem časovače, jehož podíl je v A-040 odhad. `J4.EXTI.*` potvrzuje 2 takty pro `SWIEVR`. CH32V00x neměřeno.

### A-015: Plovoucí vstup (síť bez budiče) a alternativní funkce bez periferie
- **Popis:** Plovoucí vstup na skutečném čipu čte náhodně (šum, svod). Emulátor musí být deterministický.
- **Zvolené chování:** Síť, kterou nic nebudí (nebo ji budí dva protichůdné slabé budiče), čte 0 (`NetSet.floatingLevel`, konfigurovatelné) a každé čtení `INDR` s takovým pinem (ve vstupním módu, ne analogovém) vyvolá varování A-015 se seznamem pinů (deduplikované podle id, čipu a pc). Náboj pinu ani doba přeběhu přes slabý pull se nenapodobují (rozhodnutí P7 a, 2026-12-16). Pin v módu „alternativní funkce“, na který žádná periferie nemá výstup, nebudí nic a varuje `W-GPIO-AF`. PD7 má u CH32V003 pull-up, dokud je v option bytes funkce reset.
- **Zdroj nejistoty:** vlastní rozhodnutí (ZADANI.md §6.3).
- **Ověření na HW:** `HWCHECK.FLOAT`, provedeno jako `GPIOPROBE val.float.*`, `val.pull.*` (`firmware/probe_gpio_b`).
- **Výsledek ověření:** ověřeno (2026-12-16, dva kusy CH32V003): pin, který od resetu nikdo nebudil, čte stále 0, takže výchozí hodnota sedí. Pin odpojený od 1 ji drží 1 až 8 s a při pomalém poklesu vyrobí tisíce hran EXTI, od 0 ji drží přes 10 s; pull přeběhne za 8 až 28 taktů. Emulátor to podle P7 (a) nedělá, hodnoty jsou v [GPIO.md](GPIO.md).

### A-016: Zkrat dvou silných budičů
- **Popis:** Dva push-pull výstupy (nebo výstup a sepnuté tlačítko) s různou úrovní na jedné síti spojí VDD a GND; skutečný čip by se poškodil nebo napětí uvázne mezi.
- **Zvolené chování:** Tolerantně varování A-016 (při změně budiče a při čtení `INDR`) a síť čte **nízkou úroveň** (`NetSet.shortLevel`, nižší výstupní odpor N-MOS je jen předpoklad). Přísně: instrukce se dokončí a čip se zastaví s důvodem `fault`. Zkrat dvou slabých budičů je plovoucí síť (A-015).
- **Zdroj nejistoty:** vlastní rozhodnutí (ZADANI.md §6.3, §11); datasheet neuvádí výstupní odpory.
- **Ověření na HW:** — (zkrat se na čipu neověřuje).
- **Výsledek ověření:** **neověřitelné záměrně**: zkrat dvou silných budičů by čip mohl poškodit, na deskách se proto nezkouší (pravidlo budičů, [PRUZKUM-PERIFERII.md](PRUZKUM-PERIFERII.md) oddíl 9). Chování emulátoru ověřují testy `nets.test.ts`, `gpio.test.ts` a `board-gpio.test.ts`.

### A-009: Target description pro RV32E (GDB)
- **Popis:** GDB musí znát sadu registrů RV32E (x0–x15 + pc, 32 bit). Zadání (§10.3) předpokládá, že aktuální GDB přijme `riscv:rv32e` s 16 registry; jinak se použije varianta s 32 registry.
- **Zvolené chování:** `target.xml` s `<architecture>riscv:rv32e</architecture>` a feature `org.gnu.gdb.riscv.cpu` (16 registrů + `pc`, pořadí paketu `g`). **Ověřeno s `gdb-multiarch` 17.1 (Ubuntu 26.04)**, i s `set arch riscv:rv32` z výchozích příkazů PlatformIO; varianta s 32 registry se nepoužívá. Neověřeno: `riscv-none-elf-gdb` (xPack) a GDB od WCH (Q-007).
- **Zdroj nejistoty:** GDB `riscv-tdep.c` / `features/riscv/rv32e-xregs.xml`; chování starších GDB.
- **Ověření na HW:** — (týká se jen GDB; ověření ručně podle `docs/GDB.md`).
- **Výsledek ověření:** bez vazby na čip (popis cíle pro GDB): `gdb-multiarch` 17.1 ověřeno (`packages/gdb/test/gdb-batch.test.ts`); ostatní klienti ručně (Q-007).

### A-058: Zápis do flash z debuggeru a obsah systémové flash (do 2026-12-17 A-025)
- **Popis:** Programátor zapisuje flash přes FLASH periferii a bootloader; GDB `load` posílá obyčejné zápisy do paměti (`M`/`X`) na adresy flash.
- **Zvolené chování:** Zápis do uživatelské flash (alias 0x0 i 0x0800_0000) z debuggeru je povolený jen za zastavení čipu; jde přímo do pole flash bez FLASH periferie, zneplatní cache dekódovaných instrukcí (`[A − 2, A + w)`), zvýší generaci flash a zapíše `flashWrite` do deníku vstupů. Za běhu je odmítnutý (`E01`). Mazání se neemuluje (zápis přepíše bajty). Po zápisu UI ukazuje „flash differs from ELF“. Systémová flash a option bytes: M14, A-045.
- **Zdroj nejistoty:** vlastní rozhodnutí (emulátor není programátor); rychlost zápisu a omezení stránek HW se nemodelují.
- **Ověření na HW:** — (konvence emulátoru).
- **Výsledek ověření:** bez vazby na HW: konvence emulátoru (emulátor není programátor), ověřuje se testy `debug-api.test.ts` a `packages/gdb/test/session.test.ts`. Skutečný zápis přes řadič FLASH je změřený zvlášť (A-025, A-045).

### A-034: Rámec HPE (hardwarový prologue/epilogue) a zachování `mepc`
- **Popis:** Manuál (kap. 3.4, tab. 3-3) uvádí uložení x1, x5, x6, x7, x10–x15 na `N−4 … N−40` a `SP = N−48`, ne obsah slov `N−44` a `N−48` ani to, co chrání `mepc` při vnoření (obsluhy s „WCH-Interrupt-fast“ nesou jen `mret`, vnoření ale funguje).
- **Zvolené chování:** HPE (`INTSYSCR.HWSTKEN`) se uplatní u **přerušení i u synchronních výjimek**; slova `N−44` a `N−48` zůstanou nedotčená. Příznak vyhození rámce je MPOP (`mstatus` bit 23), MPPOP (bit 24) ho při vnoření drží. **`mepc` a `mcause` při vnoření chrání jádro samo, s HPE i bez něj:** má jednu skrytou kopii. Vstup uvnitř obsluhy do ní uloží hodnoty přerušené obsluhy, `mret` zpět do obsluhy je vrátí. Třetí úroveň kopii přepíše, takže první obsluha přijde o svou návratovou adresu. Po návratu do hlavního programu zůstávají v CSR hodnoty poslední výjimky nebo přerušení.
- **Zdroj nejistoty:** QingKe manuál kap. 3.4, 2.2; ch32fun issue #90 (HPE nezachovává s0/s1); `firmware/hpe_test`.
- **Ověření na HW:** `HWCHECK.HPE_FRAME` (`firmware/calibration2`: 12 slov od SP po vstupu), `HWCHECK.NEST`, `HWCHECK.NEST_MEPC`, `HWCHECK.ECALL_HPE`.
- **Výsledek ověření:** **vyvráceno a opraveno** (2026-12-12, jeden kus CH32V003, etapa 2 verze 2.1.0, `docs/MERENI-2026-12-12.md`): dřív emulátor ukládal `mepc` do `N−44`, bez HPE ho nechránil a výjimky do zásobníku neukládal. `HWCHECK.NEST_MEPC`, `.ECALL_HPE`, `.HPE_FRAME` (rámec na obou kusech). Tři úrovně s HPE čip shodí (MPOP / MPPOP drží jen dvě). **Doplněno a emulátor upraven** (2026-12-18, dva kusy CH32V003, `docs/CORE.md`, `firmware/probe_core_a`, `probe_core_b`): adresy rámce HPE v 0x2xxxxxxx se zrcadlí do SRAM, nezarovnaný `sp` vrátí do registrů nesmysly (emulátor jen hlásí `W-HPE-SP`), `EABIEN` ukládá jen x1, x5, x10 až x13 a x15 (b7). NMI jako třetí úroveň vrátí všechny úrovně správně (c4): emulátor pro ni drží zvláštní kopii `mepc` a `mcause`. Tail-chaining s HPE nechá druhé obsluze část registrů první (c7.1, neemulováno).

### A-035: Priority, práh a vnořování přerušení
- **Popis:** Manuál (kap. 3.1 IPRIOR/ITHRESDR, 3.3) říká: bity 7:6 priorita (menší = naléhavější), při vnořování je bit 7 bit preempce, maximálně 2 úrovně, MIE se nemaže před poslední úrovní; práh blokuje priority ≥ ITHRESDR (0 = bez prahu). Nepopisuje chování bez INESTEN při softwarově povoleném MIE, výjimky jako úrovně a pořadí NMI/EXC.
- **Zvolené chování:** Z čekajících povolených přerušení se vybírá nejmenší `(priorita[7:6], číslo)`; NMI (2) a EXC (3) mají pevné priority −2 a −1, jsou nad všemi a práh se jich netýká. Vnořování jen při INESTEN = 1, nejvýš 2 úrovně (synchronní výjimka v obsluze se počítá jako úroveň) a jen přerušení s **menším bitem 7** než vnitřní obsluha (se stejným bitem 7, i s menší hodnotou bitu 6, se čeká na `mret`). Bez INESTEN nepřeruší nic, ani při softwarově povoleném MIE. MIE se při vstupu nemaže na 1. úrovni (INESTEN), na 2. úrovni (poslední) ano. Řetězení („tail-chaining“) a pozdní příchod (manuál 3.6) se nemodelují (jen stav je shodný, ne takty a hodnoty nezálohovaných registrů).
- **Zdroj nejistoty:** QingKe manuál kap. 3.1, 3.3, 3.6.
- **Ověření na HW:** `HWCHECK.NEST` (varianty A, B, C v `firmware/calibration2`).
- **Výsledek ověření:** potvrzeno ve variantách A, B, C (2026-12-12, dva kusy CH32V003, `docs/MERENI-2026-12-12.md`) a všechny čtyři případy `firmware/hpe_test` (jeden kus). ITHRESDR jen v jednom případu `hpe_test`. **Doplněno a emulátor upraven** (2026-12-18, dva kusy CH32V003, `docs/CORE.md`, `firmware/probe_core_a`, `probe_core_b`): NMI přijde i s `MIE` = 0 a přeruší každou obsluhu; obsluha výjimky se počítá v `GISR` a `IACTR`; existují jen přerušení 2, 3, 12, 14 a 16 až 38; práh potvrzen maticí 4 × 4 (c1 až c5). Po zápisu `IRER` nebo prahu může obsluha ještě začít (P20 a, přeneseno), po zapnutí `MIE` proběhnou ještě dvě instrukce (časování, neemulováno).

### A-036: EXTI: příznaky, události a úroveň požadavku
- **Popis:** TRM kap. 6.4 popisuje blokové schéma a kroky použití; neříká, zda hrana nastaví `INTFR` i při zakázaném přerušení, co dělá `EVENR` s příznakem, jak se chová `SWIEVR` po vymazání příznaku a zda je požadavek do PFIC úrovňový.
- **Zvolené chování:** Hrana (vybraná `RTENR`/`FTENR`) nastaví `INTFR[x]` jen při `INTENR[x] = 1`; s `EVENR[x] = 1` vyvolá událost pro WFE (bez příznaku). `SWIEVR` se u CH32V003 chová jako úroveň: příznak nastaví náběh součinu `SWIEVR` ∧ `INTENR`, 2 takty po zápisu jako u hrany; zápis 1 do `INTFR` maže příznak i odpovídající bit `SWIEVR`. Požadavek na PFIC (IRQ 20, linky 8 a 9: IRQ 17 a 21) je úroveň **samotného `INTFR`**: `INTENR` rozhoduje jen o tom, jestli se příznak nastaví. Nevymazaný příznak ho vyvolá znovu po `mret` i po smazání čekajícího bitu v PFIC (`IPRR`), a to i když se `INTENR` mezitím vynuluje. Zapnutí linky nevyvolá falešnou hranu; u CH32V003 ji ale vyvolá každá změna úrovně čáry, i bez pohybu pinu (`EXTICR`, `AFIORST`, analogový režim, `PA12_RM`), a nastavení i mazání se posuzují kolem hrany na takt ([GPIO.md](GPIO.md), „Závody“). CH32V00x zůstává u dřívějšího chování (`SWIEVR` 0 → 1 jako hrana hned, žádná hrana z nastavení, registry za `AFIOEN`). Linky 8 a 9 (PVD, AWU) mají zdroje až v M14. Zápis `SWIE` v SysTick CTLR je také úroveň (manuál 4.2): obsluha musí `SWIE` vymazat, jinak se opakuje.
- **Zdroj nejistoty:** TRM kap. 6.4, 6.5.1; manuál QingKe kap. 4.2.
- **Ověření na HW:** `HWCHECK.EXTI`, `HWCHECK.EXTI_LEVEL`, `HWCHECK.SWIE` (`firmware/calibration2`), `GPIOPROBE` (`firmware/probe_gpio_a`, `probe_gpio_b`).
- **Výsledek ověření:** příznaky a `SWIE` potvrzeny (2026-12-12, dva kusy CH32V003, `docs/MERENI-2026-12-12.md`); **požadavek vyvrácen a opraven** (dřív `INTFR ∧ INTENR`): `HWCHECK.EXTI_LEVEL` na obou kusech, `HWCHECK.EXTI_REQUEST` na jednom. **Dál ověřeno 2026-12-16** na obou kusech celým průzkumem EXTI: čáry 8 a 9 přes `SWIEVR` a přerušení 17 a 21 (`sw.irq89`), události (`sleep.*`), falešné hrany (`false.*`, opraveno), `SWIEVR` jako úroveň (`late.sw`, opraveno), EXTI bez hodin (`no-clock`, opraveno).

### A-037: Spánek, událostní registr a WFE
- **Popis:** Manuál (kap. 5, PFIC_SCTLR) popisuje WFITOWFE, SEVONPEND, SETEVENT, SLEEPONEXIT, SLEEPDEEP, ne to, zda je událost latch a kdy se spotřebuje. ZADANI.md §5.10 říká, že SEVONPEND probouzí i nepovolená přerušení; manuál to uvádí u WFE.
- **Zvolené chování:** Událostní registr (1 bit) nastaví zápis SETEVENT, událost EXTI (`EVENR`) a při SEVONPEND každá nová žádost o přerušení. `wfi` s WFITOWFE (= WFE) spotřebuje registrovanou událost bez spánku (ch32fun `__WFE`: SETEVENT + dvě `wfi`: první se vrátí hned, druhá spí). **Probudí:** přerušení, které jde obsloužit (povolené, čekající, MIE = 1), a u WFE také událost; s MIE = 0 běžné `wfi` neprobudí nic. **Kdy:** jádro se po podmínce dívá jen `wake.first + k·wake.period` taktů HSI po usnutí a běží `wake.start` taktů HSI a `irq.wake` taktů HCLK po okamžiku, který ji našel (instrukční model se probouzí hned). Podmínka do `wake.hang` taktů HCLK po usnutí jádro **zasekne až do resetu** (`W-SLEEP-HANG`), do `wake.near` taktů HSI spánek předčasně ukončí (`wake.near.start`). SLEEPONEXIT uspí jádro po `mret` z poslední úrovně; čeká-li přitom přerušení, jádro se zasekne také. Standby: A-046.
- **Rozhodnutí zadavatele:** 2026-12-12 schváleno přenesení měření (Q-025). Dřív, 2026-11-28, potvrzeno, že se má implementovat podle manuálu, ne podle formulace v ZADANI.md §5.10.
- **Zdroj nejistoty:** QingKe manuál kap. 5, 3.1; ch32fun.h:574–582; TRM 6.4.2.
- **Ověření na HW:** `HWCHECK.WFE` (`firmware/calibration2`).
- **Výsledek ověření:** změřeno a emulátor upraven (2026-12-12, dva kusy, `docs/PROGRAMATOR.md`, Q-025, Q-026; `sleep-chip.test.ts`). **Neměřeno:** CH32V00x (hodnoty převzaté; Q-027), hodiny z HSE s vypnutým HSI (krystal zadavatel nemá, Q-027), přerušení zakryté prahem `ITHRESDR`, **Standby** změřeno 2026-12-17: 247 µs, parametr `wake.standby` (A-046). **Neemulováno:** událost ztracená 3 takty před WFE s MIE = 0; okno zaseknutí je v emulátoru o 3 takty později než na čipu (proti časovači, který žádost dělá, o 2 takty dřív: `race.*` v `pwr-chip.test.ts`). **Doplněno a emulátor upraven** (2026-12-18, dva kusy CH32V003, `docs/CORE.md`, `firmware/probe_core_a`, `probe_core_b`): událost pro WFE nastaví každý vstup do obsluhy přerušení i výjimky, `mret` ne (c8). Práh: přerušení zakryté prahem `wfi` neprobudí (c5). `wfi` v obsluze probudí jen přerušení, které ji smí přerušit (c9).

### A-038: Časování vstupu do přerušení a návratu (M6)
- **Popis:** Manuál latenci přerušení neuvádí; zveřejněné je jen měření pin–pin v `examples/exti_pin_change_isr/README.md` (15–29 taktů při 48 MHz podle HPE, umístění obsluhy a prologu).
- **Zvolené chování:** Vstup do přerušení = `irq.entry.base` + (`irq.entry.vector.abs` při MODE1 = 1; `irq.entry.vtf` u VTF) + `irq.entry.flash` (obsluha ve flash) + `irq.hpe.push` (HPE) + čekání na první slovo obsluhy podle modelu fetch; `mret` navíc `irq.hpe.pop`; probuzení z `wfi` viz A-037; EXTI `sync.exti` (A-010). Hodnoty (odhady) jsou **dofitované** na čtyři zveřejněné hodnoty „naked“ obsluhy (flash 21/23, SRAM 16/15 bez/s HPE) s chybou ≤ 1,6 taktu; GCC prologue `interrupt` je jiný než překladače WCH (zveřejněných 28/23 taktů nelze s GCC reprodukovat, viz `docs/TIMING.md`). `irq.entry.flash` je nový rozměr oproti M2 (obecné přesměrování fetch do flash se nemění, §5.11.4). Rozptyl 27–30 podle kódu hlavní smyčky se nemodeluje (v režimu variací je `tolerance` parametru).
- **Zdroj nejistoty:** README příkladu; fit v `docs/TIMING.md`.
- **Ověření na HW:** `CAL IRQ.SW.*`, `IRQ.RET.*`, `IRQ.PHASE.*`, `IRQ.TICK.*`, `IRQ.EXTI.*` (kalibrace etapa 2), `CAL EXC.*`, `J3.*`, `J4.PFIC.*`, `C4.RT.*` (etapa 4).
- **Výsledek ověření:** **struktura upravena podle měření a se souhlasem zadavatele** (2026-12-13, `docs/ANALYZA-Q024.md` J3, J4): vstup nezávisí na oblasti obsluhy (fetch obsluhy běží souběžně), HPE souběžně se čtením tabulky (+8), návrat s HPE +8, žádost přijatelná 3 takty po příchodu. Všech 22 případů `IRQ.SW.*`, `IRQ.RET.*`, `IRQ.EXTI.*` sedí kromě `IRQ.RET.DIRECT.RAM.HPE` (o 1 takt) a `IRQ.PHASE.ALU` (o 1 takt pod rozptylem čipu); `irq.wake` přepočítán na 23. Rozptyl podle rozpracované instrukce je na čipu 12–14 taktů, nemodeluje se. Etapa 4 (2026-12-13) a závěrečné měření obou desek (2026-12-19) to potvrdily; zbývající rozdíly vstupu a návratu (první slovo obsluhy, `sw` před `mret` v SRAM, výjimky) jsou otázky Q1, Q3 a Q4 v [ukoly/U3-nalezy.md](ukoly/U3-nalezy.md).

### A-017: Přijímač USART: vzorkování, start bit, příznaky
- **Popis:** TRM kap. 12 neuvádí, ve kterých z 16 vzorků za bit rozhoduje přijímač, jak se detekuje start bit, ani kdy přesně se nastaví `RXNE`, `PE`, `IDLE`, `NE` a `LBD`. Do 2026-12-16 se emulátor řídil domněnkami podle STM32F1.
- **Zvolené chování (změřeno na čipu, emulátor se jím řídí):** podrobně s názvy případů sondy v [USART.md](USART.md), oddíl „Přijímač“. RX se dekóduje z **historie sítě** (ZADANI.md §6.4). Nejdůležitější:
  - start bit = tři ticky vysoko a jeden nízko; kontrolují ho vzorky 2, 4, 6 a 7, 8, 9 (z každé trojice smí být vysoko jeden, pak `NE`);
  - bit rozhodují vzorky 6, 7, 8; při neshodě `NE` a hodnota `s8 ^ (s7 & ~s6)`, **ne většina**;
  - `RXNE`, `ORE`, `FE`, `NE` na konci stop bitu, `PE` na konci slova; paritní bit zůstává v `DATAR`; `ORE` potlačí `FE` nového bajtu;
  - `IDLE` 10 bitů a 10 ticků po konci stop bitu, i s `M` = 1;
  - po `UE` se čeká celý bit generátoru, než se začne hledat start bit.
- **Zdroj nejistoty:** TRM kap. 12.2, 12.3, 12.10. Na jedné desce se měřilo v polovičním duplexu na PC0 (hrany z GPIO, přesně na takt) a v plném duplexu na PD6 jen slabým pullem (100 µs na bit, výsledky stejné).
- **Ověření na HW:** `USARTPROBE` (`firmware/probe_usart_b`).
- **Výsledek ověření:** **změřeno a přeneseno** 2026-12-16 (desky A i B, na každé dva běhy, všechny shodné; `calibration/2026-12-16/`, test `usart-chip.test.ts`). 2026-12-18 mezi dvěma čipy (`probe_link`, `twoboard-link-chip.test.ts`): tolerance −5 % až +4,3 %, RX na PD5 (mapování 2) a standby uprostřed znaku jako v modelu. **Synchronní příjem** (2026-12-19, Q-038 bod 13, jen CH32V003): RX se bere na zachycovací hraně impulzu vlastního CK (`CPHA` = 0 první, 1 druhá hrana; obě uprostřed bitu), bez start bitu, bez kontroly stop bitu; bez `LBCL` bajt nepřijde; všech 9 případů `sync.*` obou desek jako čip. V synchronním režimu **odhadnuto** (záznamy to nepokrývají, sonda posílá jen 8 bitů bez parity a jeden bajt): `RXNE` na hraně posledního bitu, parita a `PE` spolu s `RXNE`, `ORE` jako asynchronně, `M` = 1 = 9 impulzů, tichý režim a adresa jako asynchronně; `IDLE`, `NE` a hledání přerušení nejsou. Neměřeno: změna `M`, `PCE`, `STOP` a `BRR` uprostřed přijímaného rámce, hledání přerušení na RX během polovičního duplexu, CH32V00x.
### A-039: USART: vysílač, generátor rychlosti a další režimy
- **Popis:** TRM neuvádí fázi generátoru přenosové rychlosti vůči zápisu do `DATAR`, rozložení zlomku, úroveň TX při vypnutém vysílači ani podrobnosti dalších režimů.
- **Zvolené chování (změřeno na čipu, emulátor se jím řídí):** podrobně v [USART.md](USART.md). Nejdůležitější:
  - rámec začíná na hranici bitu generátoru, který běží od zapnutí (až o bit později než zápis); po `TE` se pošle klidový rámec;
  - `BRR` < 16 se chová jako 16; zlomek prodlužuje ticky v pevném pořadí;
  - zápis `DATAR` bez `UE` nebo `TE` počká na zapnutí; `TC` smaže jen dvojice čtení `STATR` a zápis `DATAR`, nebo zápis 0;
  - TX plove, dokud vysílač neudělal první bit, a po vypnutí;
  - `CTS` zápisem smazat nejde, zápis 0 ho nastaví;
  - žádost o DMA čeká na kanál jako u časovačů (A-026).
  `RWU`, poloviční duplex, CK, CTS, LIN a RTS se emulují (P4 a, P24 a). IrDA a čipová karta ne (varování `W-USART`), registry se drží. Přerušení USART je úrovňové (`flag ∧ enable`).
- **Zdroj nejistoty:** TRM kap. 12.
- **Ověření na HW:** `USARTPROBE` (`firmware/probe_usart_a`, LIN a poloviční duplex `probe_usart_b`).
- **Výsledek ověření:** **změřeno a přeneseno** 2026-12-16 (desky A i B, na každé dva běhy, všechny shodné). RTS změřeno mezi dvěma deskami 2026-12-18 a emulováno (P24 a: nahoře od konce datových bitů do čtení `DATAR`, po zapnutí do první hranice bitu; [USART.md](USART.md)). Zpoždění žádosti o DMA (4 až 7 taktů) zůstává na Q7.
### A-040: Časovače TIM1/TIM2: čítač, zpoždění, filtr, výstupy
- **Popis:** TRM kap. 10 a 11 neuvádějí, ve kterém taktu se co projeví (start čítače, zápis registru za běhu, příznaky, vstupy), jak přesně pracuje digitální filtr a na jaké úrovni je pin vypnutého výstupu. Do 2026-12-16 se emulátor řídil časovači STM32F1.
- **Zvolené chování (změřeno na čipu, emulátor se jím řídí):** podrobně s názvy případů sondy v [TIM.md](TIM.md), oddíl „Co dělá čip“. Nejdůležitější odlišnosti od STM32F1 a TRM:
  - `ATRLR` je po resetu 0xFFFF; `ATRLR` = 0 čítač zastaví bez jakéhokoli příznaku.
  - Předdělička drží fázi při zastavení i při zápisu `CNT`; vynuluje ji `UG` a aktualizace.
  - `UG` zastaveného čítače `CNT` nevynuluje (registry nahraje, `UIF` nastaví); u běžícího působí o takt později a s `OPM` ho zastaví.
  - Výstupní reference `OCxREF` se přepočítá jen s tikem čítače, při zápisu `CEN` a při `UG` běžícího čítače. Zápis režimu (i vynuceného) nebo `CHxCVR` při `CEN` = 0 na pinu nic neudělá.
  - `CCxIF` přijde takt po shodě; `CHxCVR` větší než `ATRLR` příznak nastaví na konci každé periody (výstup nezmění).
  - `CMS` se za běhu nedá změnit, `DIR` se dá psát jen v hranovém režimu; středové čítání od hodnoty ≥ `ATRLR` pokračuje nahoru.
  - Filtr chce N **po sobě jdoucích** stejných vzorků, krátké pulsy potlačí. Bity `OCxM` výstupního kanálu zároveň filtrují jeho pin pro sousední kanál.
  - Pin vypnutého výstupu: TIM1 drží 0 (s `OSSR` neaktivní úroveň, s `MOE` = 0 `OISx`), TIM2 plove; bez hodin plovou všechny.
  - Zápis bajtu se zapíše do obou polovin registru; bez hodin se zápisy ztrácejí a čtení vrací naposled přečtenou hodnotu.
- **Odhady, které zbyly:** vstupní synchronizátor je dál 2 takty (součet od hrany k výsledku je změřený, dělení na synchronizátor a zpracování ne); čítání nahoru přes 0xFFFF ve středovém režimu; pořadí předděličky `ETPS` a filtru `ETF`; `MSM` v hradlovaném režimu (změřeno jen spuštění a reset); TIM1 a TIM2 na CH32V00x používají totéž bez měření.
- **Zdroj nejistoty:** TRM kap. 10.2, 10.3, 11.2, 11.3 (blokové schéma bez časování).
- **Ověření na HW:** `TIMPROBE` (`firmware/probe_tim_a`, `firmware/probe_tim_b`).
- **Výsledek ověření:** **změřeno a přeneseno** 2026-12-16 (desky A i B, na každé dva běhy, všechny shodné; `calibration/2026-12-16/`, test `tim-chip.test.ts`). Neměřeno na pinech PC5 (`ETR`), PD1 (`CH3N`) a PD7 (`TIM2_CH4`).

### A-041: Časovače TIM1/TIM2: enkodér, podřízené režimy, break, klidové úrovně, softwarové události
- **Popis:** tabulku směrů enkodéru (TRM tab. 10-1) text manuálu uvádí jen neúplně, tabulka `ITRx` (10-2) je v něm rozpadlá a chování podřízených režimů, breaku, `COM`, `LOCK` a klidových úrovní TRM popisuje stručně.
- **Zvolené chování (změřeno na čipu, emulátor se jím řídí):** podrobně v [TIM.md](TIM.md). Enkodér a `ITRx` (TIM2 → TIM1 `ITR1`, TIM1 → TIM2 `ITR0`) jako STM32F1. Odlišnosti a doplnění:
  - `TRGO` je u `MMS` = 001 a 100–111 úroveň (hradluje po celou dobu), jinak puls jednoho taktu; k druhému časovači jde 2 takty.
  - Enkodér: předdělička platí, `DIR` sleduje i hrany, které se v režimu 1 a 2 nepočítají; obě hrany v jednom taktu nezmění nic.
  - Podřízený reset zastaveného čítače nemaže `CNT` a nenastaví `TIF`. `MSM` zdrží podřízený časovač o 3 takty.
  - Break: `BIF` se nedá smazat, dokud je vstup aktivní; `MOE` také nejde nastavit. `OSSI` nemá na výstup vliv: s `MOE` = 0 jsou na pinech vždy `OISx` / `OISxN`, a kdyby byly aktivní oba, neaktivní úrovně.
  - `LOCK` se bere z **prvního** zápisu `BDTR` po resetu, i když je v něm 0.
  - Mrtvá doba podle TRM, jen 1 takt se prodlouží na 2.
  - `CCxG` výstupního kanálu nedělá nic (příznak, DMA ani výstup); `TG` nastaví `TIF` vždy, žádost o DMA jen při `CEN` = 1.
  - `CCxNP` u vstupu nic nedělá (záchyt obou hran není); `TMR_CAP_OV_EN` dá 0xFFFF prvnímu záchytu každého kanálu po aktualizaci; u `CAPLVL` se žádný účinek nenašel (`W-TIM`).
- **Zdroj nejistoty:** TRM tab. 10-1, 10-2, kap. 10.3.6–10.3.10, 10.4. **Break na pinu:** `BKIN` je na PC2 a budil se jen slabým pull-upem a pull-downem, jeho zpoždění v taktech proto změřené není (použije se vstupní synchronizátor); přepnutí polarity `BKP` působí do 2 taktů.
- **Ověření na HW:** `TIMPROBE` (`firmware/probe_tim_b`), `DMAPROBE …-cc1g`, `…-cc2g`, `…-tg` (`firmware/dma_probe`).
- **Výsledek ověření:** **změřeno a přeneseno** 2026-12-16 (desky A i B, shodné běhy, test `tim-chip.test.ts`); softwarové události 2026-12-14 (`dma-chip.test.ts`).

### A-024: ADC: čas, skupiny, spouště, kalibrace, převod napětí na kód
- **Popis:** TRM kap. 9 neuvádí, kdy přesně převod začne a kdy se bere napětí, co dělá kalibrace s výsledky, na co reagují spouště a jak se chovají skupiny v souběhu; na několika místech si odporuje. Do 2026-12-16 se emulátor řídil TRM a domněnkami podle STM32F1.
- **Zvolené chování (změřeno na čipu CH32V003, emulátor se jím řídí):** podrobně s názvy případů sondy v [ADC.md](ADC.md). Nejdůležitější:
  - start čeká na hranu volně běžícího ADCCLK, převod trvá (vzorkování + 11) taktů ADCCLK, napětí se bere o takt ADCCLK za vzorkováním; po `ADON` se nečeká;
  - `EOC` až na konci skupiny a také s `JEOC`; vložený start běžící převod zahodí a zopakuje; zápis `RSQRx` skupinu začne znovu; start běžící skupiny se ztratí;
  - spoušť je náběžná hrana vybraného signálu (výstup kanálu po `CCxE`, polaritě a `MOE`, `TRGO`, pin); `ADON` spouští bez ohledu na `EXTSEL`; `DLYR` zdrží spouště a `JSWSTART`;
  - kalibrace odečítá `kód Vcal − očekávaný` od všech výsledků; s `CALVOL` = 00 je to asi 100 kódů (`W-ADC`);
  - `AWD` nastaví i smaže každý hlídaný převod.
- **Rozhodnutí zadavatele (P5 a):** samotný převod je **ideální** a bez šumu: `round(V / VDD · 1023)`, VDD je položka `vdd` čipu. Skutečné kódy obou desek jsou v [ADC.md](ADC.md).
- **Odhady, které zbyly:** Vcal s `CALVOL` = 00 je 0,35 VDD (změřeno 360 a 357 při jediném napájení, jestli závisí na VDD, se neví); fáze ADCCLK proti programu (na čipu závisí na historii `ADCPRE`, v emulátoru násobky děličky); změna `ADCPRE` během převodu platí až od dalšího; nepřipojené kanály 10–15 dávají polovinu VDD; plovoucí pin čte 0; konkrétní síť bez analogového zdroje dává 0 V nebo VDD z logické úrovně (omezení vůči jiným čipům viz [ADC.md](ADC.md)). **CH32V00x** má vlastní, neměřený model (A-052).
- **Zdroj nejistoty:** TRM kap. 9, 7.3.2.1, datasheet tab. 3-23. PC2 jako spoušť změřen jen slabým pullem (bez času), PD1 (SWIO) odvozen z toho, že převody spouštěl provoz ladicího drátu. ADCCLK 24 MHz je při 3,3 V mimo datasheet (nejvýš 12 MHz), hodnoty tam vyšly stejně.
- **Ověření na HW:** `ADCPROBE` (`firmware/probe_adc_a`, `firmware/probe_adc_b`), `DMAPROBE adc` (`firmware/dma_probe`).
- **Výsledek ověření:** **změřeno a přeneseno** 2026-12-16 (desky A i B, na každé dva běhy; `calibration/2026-12-16/`, test `adc-chip.test.ts`). Časy, pořadí a příznaky jsou shodné ve všech bězích, syrové kódy se liší o jednotky. Neměřeno: CH32V00x, napětí mezi 0 a VDD na pinech (není přesný zdroj, Q-027), jiné napájení než 3,3 V.

### A-026: DMA: doba přenosu, zdržení CPU, zápis CNTR, čtení INDR
- **Popis:** TRM kap. 8 neuvádí, kolik taktů trvá přenos jedné datové jednotky, ani o kolik zdržuje CPU na sběrnici. Registry `CNTR`, `PADDR` a `MADDR` popisuje jako nezapisovatelné při `EN` = 1 (čip je zapsat nechá, Q-029). Kdy vzniká, čeká a zaniká žádost o DMA z časovače nebo ADC, neuvádí.
- **Zvolené chování:** jeden přenos = čtení zdroje + zápis cíle za `dma.transfer` taktů; kalibrovaný model navíc zdrží CPU o `dma.cpu.stall` (1) taktů za přenos, instrukční ne (parametry tabulky, `docs/TIMING.md`). Přenos se děje v čase události DMA (zápis do GPIO nese čas přenosu, ne okamžik instrukce pod ní). Arbitráž je po jednom přenosu: priorita `PL`, pak nižší číslo kanálu. **Registry (změřeno):** po dokončení v normálním režimu zůstává `EN` = 1 a `CNTR` = 0, `EN` maže jen chyba přenosu; `CNTR` čte zbývající přenosy i s vypnutým kanálem; povolení kanálu bere adresy z `PADDR` / `MADDR` a počet nechá; zápis při `EN` = 1 platí (počet je i hodnota pro kruhový režim a adresy nechá, adresa nahradí běžnou adresu); dočítání do nuly vrací adresy na začátek. **Žádost (změřeno):** žádost z události časovače nebo z konverze ADC, která vznikla při zapnutém povolení (`UDE`, `CC1DE`, `DMA`) a nikdo ji neobsloužil, čeká (jedna na kanál), i když se povolení potom vypne nebo je kanál vypnutý; zruší ji reset periferie v RCC. Událost při vypnutém povolení žádost nezanechá. Pro TIM3 (CH32V00x) a pro `CC2`–`CC4`, spouště a `COM` se použije totéž bez měření. **Spánek (změřeno 2026-12-16, CH32V003):** dokud jádro spí, DMA stojí; žádosti čekají (jedna na kanál) a obslouží se po probuzení, varování `W-DMA-SLEEP` (`RCCPROBE sramen.sleep`, [RCC.md](RCC.md)); CH32V00x přenáší dál, neměřeno. **Jiné čipy (od 2026-12-17):** přenos, který čte registr závislý na síti jiného čipu (`GPIOx_INDR`, přijímače) nebo zapisuje registr, který zapíná vstup (EXTI, časovač, …), na ten čip čeká jako instrukce ([CAUSAL.md](CAUSAL.md) pravidla 1 a 5). `INDR` se vzorkuje v čase přenosu, i když přenos padne dovnitř instrukce nebo vstupu do přerušení (dřív po jejich konci, až o 10 taktů později). **Omezení:** ADC čtoucí digitální úroveň sítě buzenou jiným čipem na něj nečeká: použije se historie, která tam je, výsledek není nezávislý na plánovači (analogové zdroje jsou čisté funkce času a omezení nemají).
- **Zdroj nejistoty:** TRM kap. 8 (8.2.1, 8.2.2); STM32F1 RM (arbitráž); vlastní odhad dob; měření na desce A.
- **Ověření na HW:** `CAL DMA.M2M.*`, `DMA.STALL.*` (`firmware/calibration3`, etapa 3, Q-012), `CAL C5.*`, `HWCHECK.DMA_DONE`, `HWCHECK.DMA_TIMREQ` (`firmware/calibration4`), `DMAPROBE` (`firmware/dma_probe`).
- **Výsledek ověření:** **doba přenosu změřena** (2026-12-12, dva kusy, etapa 3): 6 taktů na přenos pro všechny šířky (`dma.transfer` = 6); od povolení kanálu k prvnímu přenosu čip o 14 taktů pomalejší než model (neopraveno). Smyčka ve flash vedle přenosu SRAM → SRAM se nezpomalí: `dma.cpu.stall` platí jen pro CPU běžící z SRAM (J5), hodnota zatím odhad. **Chování registrů a žádostí změřeno a přeneseno** (2026-12-13, jeden kus, dva shodné běhy, `calibration/2026-12-13/dma-probe-e8f1abcd5331be73.log`, test `dma-chip.test.ts`). Čtení `INDR` přenosem DMA (okamžik vzorkování) žádná sonda samostatně neměřila; patří k otázce Q7 o zpoždění DMA, rozbor v [ukoly/U3-nalezy.md](ukoly/U3-nalezy.md). `dma.cpu.stall` = 0 a zpoždění startu jsou otázky Q6 a Q7 tamtéž.

### A-025: FLASH: doby programování a mazání, odemykání, zastavené jádro
- **Popis:** TRM kap. 16 popisuje registry a postup, ale ne doby operací, stav jádra během nich ani důsledky chyb; datasheet má pro všechny operace totéž rozpětí.
- **Zvolené chování:** **CH32V003 podle měření** (`docs/FLASH.md`): doby v taktech HSI (stránka 3,125 ms, `PER` 50 ms, `MER` 3,38 ms, `FTPG` 2,795 ms, půlslovo 2,80 ms, `BUFRST` a `BUFLOAD` mikrosekundy), jádro stojí, dokud flash neodpovídá (`Cpu.flashWait`, oba modely časování), dvě zaseknutí (`W-FLASH-HANG`), zámek klíčů do resetu (`W-FLASH-KEY`), přerušení 18 jako úroveň. Obsah se změní až na konci operace. Režim variací losuje tři doby v mezích 2,4 až 3,13 ms (položka `flash`). **Odhad zůstal:** reset uprostřed mazání nechá stránku do 35 µs netknutou a do 400 µs samé nuly (změřeno jen 20, 50, 300 a 500 µs), reset uprostřed programování nechá data naprogramovaná; `FTER` nebo `PER` s `FTPG` jen maže. **CH32V00x** (`flashreg-v00x.ts`) zůstává u starých odhadů: 3 ms, 1 ms, 100 µs, `MER` 10 ms, jádro běží dál.
- **Zdroj nejistoty:** TRM kap. 16 a datasheet tab. 3-14 proti čipu (Q-035); CH32V00x nikdo neměřil.
- **Ověření na HW:** `firmware/probe_flash_a` (desky A i B, 2026-12-17).
- **Výsledek ověření:** **ověřeno** pro CH32V003 (`flash-chip.test.ts`), až na odhady výše.

### A-042: I2C1: časování hodin, synchronizátor, příznaky a natahování hodin
- **Popis:** TRM kap. 13 popisuje registry a sekvence (13.3–13.6) jen slovně: neuvádí, kdy přesně v rámci periody SCL master mění a vzorkuje SDA, jak dlouho trvá START / STOP, o kolik se reakce periferie (ACK, data slave, natažení SCL, příznaky) opozdí za hranou na pinu, co se stane s bajtem, který slave vysílač připravil do DATAR a master ho už nečetl (NACK), ani jak se chová monitor sběrnice, když periferie nemá adresu.
- **Zvolené chování (změřeno na čipu 2026-12-18, emulátor se jím řídí u CH32V003; CH32V00x postaru):** podrobně v [I2C.md](I2C.md). Periody podle `CKCFGR` (`CCR` 0 = 4096); vysoká fáze `T_high` + 1 od viděného náběhu SCL; START, opakovaný START a STOP podle `T_low` (START: SDA `T_low` po zápisu, SCL `T_low` + 3 po SDA; STOP: SDA takt po zápisu, SCL `T_low` + 3, SDA `T_low` + 1 po náběhu); master i slave mění SDA `floor(FREQ/4)` + 5 taktů po pádu SCL; slave pouští natažené SCL `floor(4·FREQ/3)` + 8 taktů po přístupu, který ho povolí; vysoká fáze 1 takt master po STARTu zastaví. Monitor sběrnice běží při `PE` = 1 vždy (líně, bez citlivých vstupů, dokud nejde o slave nebo čekání), `BUSY` sleduje i cizí přenos a nízkou linku, při `PE` = 0 čte 0. `PE` = 0 v přenosu nic nemaže a linky neuvolní. PEC, `POS`, `LAST` emulovány (P24 a); PEC slave vysílače podle TRM (čip posílá jiný bajt, Q-038). Žádný vstupní filtr. `ADDR` jen čtením `STAR1` a `STAR2`.
- **Zdroj nejistoty:** TRM kap. 13 (bez časových diagramů), STM32F1 RM kap. 26 (stejný model registrů), knihovny ch32fun (`ssd1306_i2c.h`, `examples/i2c_slave`).
- **Ověření na HW:** `HWCHECK.I2C` (M16): perioda SCL pro několik CCR / DUTY, zpoždění ACK slave za hranou, délka natažení po ADDR, chování DATAR po NACK.
- **Výsledek ověření:** **změřeno a přeneseno** 2026-12-18 (`firmware/probe_i2c` části 1 a 2 na dvou propojených deskách, obě desky, dva běhy; `calibration/2026-12-18/probe-i2c-*.log`, test `twoboard-i2c-chip.test.ts`, rozpory s TRM Q-038). Emulátor nemá náběh linky přes pull-up (ideální sítě): vzestupné hrany jsou o 2 až 4 takty dřív. Neměřeno: SMBus jako protokol (čip nemá SMBA), mapování 01 (PD1 = SWIO), I2C CH32V00x.
### A-043: Modely zařízení I2C / SPI
- **Popis:** datasheety 24C02 a SSD1306 popisují protokol, ne časování jednotlivých hran modelu; obecná zařízení (`i2c-device`, `spi-device`) nemají předlohu.
- **Zvolené chování:** zařízení I2C mění SDA `holdNs` (výchozí 50 ns) po sestupné hraně SCL a vzorkuje SDA v náběžné hraně; natahuje SCL o `stretchNs` po každém bajtu (výchozí 0). Reakce součástky na změnu vstupu nastane nejdřív o 1 ns později (Q-013). **24C02:** stránka 8 bajtů, adresa se uvnitř stránky přetáčí, zápis se provede při STOP (neúplný bajt se zahodí, čtení během cyklu zápisu nejde, zařízení neodpovídá na adresu po `writeCycleNs`, výchozí 5 ms = t_WR max z datasheetu), sekvenční čtení přetáčí přes celou paměť. **SSD1306:** příkazy podle tabulky 9 datasheetu, režimy adresování, okna sloupců a stránek, vypnutí, inverze, přemapování segmentů a COM, multiplex, offset, startovní řádek; časování, nabíjecí pumpa a předpětí bez vlivu na obraz; rolování (`0x26`, `0x27`, `0x29`, `0x2A`, `0x2E`, `0x2F`, `0xA3`) se neemuluje (varování `W-SSD1306`); čtení stavu vrací jen bit D6 (displej vypnutý). **Obraz panelu:** panel má `height` řádků (32 / 64) a je zapojený jako běžné moduly, pro které knihovny nastavují přemapování segmentů A1 a skenování COM C8: s nimi je GDDRAM na panelu vzpřímeně (řádek RAM r na řádku panelu r); A0 zrcadlí vodorovně, C0 svisle; nastavení COM pinů (`0xDA`) zapojení neovlivňuje.
- **Zdroj nejistoty:** datasheety Microchip 24AA02/24LC02B a Solomon SSD1306 rev 1.1.
- **Ověření na HW:** `HWCHECK.I2C_DEVICES` (M16): skutečný 24C02 a SSD1306 se stejným firmwarem.
- **Výsledek ověření:** neověřitelné bez HW, který zadavatel nemá (Q-027): skutečný 24C02 a SSD1306 zadavatel nemá; I2C1 a SPI1 čipu, proti kterým modely běží, jsou změřené (A-042, A-044).

### A-044: SPI1: časování, slave, NSS, prázdný vysílací registr
- **Popis:** TRM kap. 14 neuvádí, za kolik taktů po zápisu DATAR začne master vysílat, kdy přesně mění a vzorkuje data, o kolik se slave opozdí za hranou SCK, jakou úroveň má MISO neadresovaného slave, co pošle slave, kterému software nic nezapsal, ani přesné chování BSY.
- **Zvolené chování (změřeno na čipu 2026-12-18, emulátor se jím řídí u CH32V003; CH32V00x postaru):** podrobně v [SPI.md](SPI.md). Master začne slovo takt po zápisu `DATAR`, se `SSOE` první hranu o 2 takty později; `RXNE` a `BSY` = 0 takt po poslední hraně (`CPHA` = 1: `RXNE` o takt později); další slovo bez mezery, jeho `TXE` 2 takty po poslední hraně. SCK budí master od `MSTR`, MOSI od `SPE` (klid 1, za slovem s `CPHA` = 0 nasunutý bit). Slave mění MISO takt po hraně SCK (na čipu 0 až 1), `BSY` slave od první hrany do posledního vzorku. `LSBFIRST`, RXONLY a jednovodičový příjem mastera (hodiny bez přestávky, po `SPE` = 0 dokončí slovo), jednovodičový slave, CRC slave s `CRCNEXT`, `MODF` od pinu NSS u mastera bez `SSOE` (zápis `CTLR1` při `MODF` nenastaví `SPE`, `MSTR`); `OVR` smaže čtení `DATAR` a `STATR` už v tom čtení.
- **Zdroj nejistoty:** TRM kap. 14 (bez časových diagramů), STM32F1 RM kap. 25 (stejný model registrů), příklady ch32fun `spi_slave`, `spi_oled`, `dma_spi`.
- **Ověření na HW:** `HWCHECK.SPI` (M16): zpoždění MISO slave za hranou SCK, chování při nezapsaném DATAR, BSY.
- **Výsledek ověření:** **změřeno a přeneseno** 2026-12-18 (`firmware/probe_spi` části 1 a 2 na dvou propojených deskách, obě desky, dva běhy; `calibration/2026-12-18/probe-spi-*.log`, test `twoboard-spi-chip.test.ts`, Q-038). Nepřeneseno: obsah posuvného registru slave bez zápisu (přežije reset), MISO po NSS = 1 uprostřed slova, příjem slave ve standby, zdvojování bajtů s DMA v obou směrech (nevysvětleno). Neměřeno: SPI CH32V00x.
### A-045: Option bytes, ochrana flash, režim bootu, systémová flash
- **Popis:** TRM kap. 16.5 popisuje strukturu volicích slov (bajt a jeho inverzní kód), odemknutí, programování a mazání, ale ne tovární obsah, chování po nesouladu dvojice, podrobnosti ochrany proti čtení ani to, co chip dělá v bootloaderu. Zdroje se rozcházejí: (1) TRM uvádí `STANDBY_RST` jako „1: low-power reset zapnut“, SDK (`ch32v003hw.h:3233–3235`, `OB_STDBY_NoRST = 0x0004`, `OB_STDBY_RST = 0x0000`) a ch32fun `optionbytes.c` opačně (bit 1 = bez resetu); (2) reset hodnota `FLASH_OBR` 0x03FFFFFE v TRM znamená `RDPRT = 1`, tj. čip chráněný proti čtení, což neodpovídá továrnímu čipu; (3) `FLASH_STATR` má podle tabulky reset 0, podle popisu bitu `LOCK` (bit 15) 1; (4) TRM zmiňuje „stránky 0–32 (2 KB)“ i „0–31 (4 KB)“ chráněné při ochraně čtení.
- **Zvolené chování:** blok 64 B na `0x1FFFF800` (`OptionBytes`): `RDPR`, `USER`, `Data0`, `Data1`, `WRPR0..3`, každý s inverzním kódem (`board.json` `optionBytes`, jinak továrně `RDPR = 0xA5` = bez ochrany čtení, `USER = 0xF5` podle čipu, data 0xFF, `WRPR` 0xFFFFFFFF); je energeticky nezávislý (přežije reset, power-on i snímek). `FLASH_OBR` a `FLASH_WPR` se načtou při každém resetu (`FlashRegs.reset`): `OBR` = `OBERR` | `RDPRT`·2 | `USER[5:0]`·4 | 3 << 8 | Data0 << 10 | Data1 << 18 (bit 7 = `START_MODE`, `FLASH_OBR_STATR_MODE` v `ch32v003hw.h:1392`). Dvojice bez souladu (např. po smazání 0xFF, 0xFF) → `OBERR` a pole má výchozí hodnotu. **`STANDBY_RST` podle SDK a ch32fun** (USER bit 2 = 0 → vstup do standby je reset s `LPWRRSTF`; výchozí bit = 1 → bez resetu; Q-015). **Továrně `FLASH_OBR` = 0x03FFFFD4** (ne 0x03FFFFFE), **`STATR` po resetu 0x8000** (`LOCK` boot zóny). Odemknutí `OBKEYR` (KEY1, KEY2) nastaví `CTLR.OBWRE` (maže se zápisem 0); s `LOCK = 0` a `OBWRE = 1` smaže `OBER` + `STRT` celý blok (3 ms), `OBPG` dovolí zápis půlslova do `0x1FFFF800…`: uloží se dolní bajt a jeho inverze, buňka se mění jen z 1 na 0 (AND, 100 µs); zápis bez odemknutí, slovem nebo bajtem se ignoruje s varováním `W-FLASH`. Ochrana proti zápisu po sektorech 1 KB podle `WPR` (bit 0 = chráněno; čip chráněný proti čtení chrání navíc prvních 2 KB, volím variantu „2 KB = stránky 0–31 po 64 B“): programování a mazání stránky tam nastaví `STATR.WRPRTERR` (bit 4, maže se zápisem 1) a nic nezmění, mazání celé flash (`MER`) jde vždy. Zápis kódu 0xA5 do `RDPR` čipu chráněného proti čtení smaže nejdřív celou hlavní flash (TRM 16.5.2). **Ochrana proti čtení se jinak neemuluje** (debugger čte dál). `IWDG_SW = 0` (USER bit 0): IWDG se po každém resetu spustí sám (výchozí `PR` = 0, `RLDR` = 0xFFF) a drží zapnuté LSI. `RST_MODE` (PD7 jako NRST) se neemuluje (deska nemá vývod NRST). **Režim bootu:** `BOOT_MODEKEYR` (KEY1, KEY2) vymaže `STATR.LOCK` (bit 15), pak zápis `STATR.MODE` (bit 14) zvolí boot oblast pro další **softwarový** reset (zámek se smaže při power-on); `USER.START_MODE` (bit 5, „Power-on startup mode“, RM V1.9) se týká jen zapnutí: bootloader proběhne a softwarovým resetem spustí uživatelský program, emulátor proto začne rovnou v programu a `RSTSCKR` ukáže jen `SFTRSTF`; ostatní resety boot oblast nevolí. **Bootloader se neemuluje:** systémová flash `0x1FFFF000…0x1FFFF77F` je jen ke čtení a čte se 0xFF (`SystemFlash`, zápis varuje `W-SYSFLASH`), čip s vybranou boot oblastí po resetu čeká (spánek, varování `W-BOOT`) jako skutečný bootloader na programátor. Čip se vrátí až dalším resetem bez volby boot oblasti.
- **Zdroj nejistoty:** TRM kap. 16, rozpor TRM a SDK (viz výše), ch32fun `optionbytes.c`, `optiondata.c`.
- **Ověření na HW:** `HWCHECK.OPTIONBYTES` (M16): tovární obsah a `FLASH_OBR`/`STATR` po resetu, polarita `STANDBY_RST`, chování po smazání bloku.
- **Výsledek ověření:** **ověřeno pro CH32V003** 2026-12-17 (`firmware/probe_flash_b`, desky A i B, `docs/FLASH.md`, Q-015, Q-035). Emulátor se proti popisu výše řídí čipem v těchto bodech: programování bez `STRT` trvá 2,80 ms a mazání 3,125 ms, jádro při nich stojí; smazaná dvojice platí jako 0xFF bez `OBERR`; `OBERR` zůstane do vypnutí napájení; reset při vstupu do standby nenechá příznak; bez bootloaderu ukáže `RSTSCKR` jen `PORRSTF`. Polarita `STANDBY_RST` podle SDK a `MER` přes chráněný sektor se potvrdily. Neměřila se ochrana čtení, `RST_MODE` a reset s `MODE` = 1 (P13 a, P15 a). CH32V00x platí podle popisu výše. Dřív (2026-12-12, jeden kus): `USER` = 0xF5, `RDPR` = 0xA5, `FLASH_OBR` = 0x03FFFFD4, žádný bootloader po resetu z IWDG, WWDG a softwaru. U CH32V00x `USER` neměřen (převzato). Zbytek neověřen.

### A-046: PWR: standby, AWU, PVD, watchdogy
- **Popis:** TRM kap. 2 popisuje režimy slovně: neuvádí, co přesně čip probudí, kdy se zastaví hodiny, jak počítá AWU, ani že registry potřebují `PWREN`. Kap. 4 a 5 neříkají, odkud začne čítač IWDG a co dělá předdělička WWDG.
- **Zvolené chování (CH32V003, podle čipu, [PWR.md](PWR.md)):** standby zastaví HCLK čipu asi 30 µs po `wfi` (instrukční model hned), všechno kromě LSI, AWU, IWDG a EXTI stojí a pokračuje od stejné hodnoty (P17 a). Hodiny rozběhne příznak EXTI, nebo událost při `WFE`; jádro probudí totéž co ve spánku a běží `wake.standby` (5930 taktů HSI) po žádosti (P18 a). Příznak čekající v `INTFR` zastavení zabrání (`W-PWR-PENDING`). `SLEEPDEEP` bez `PDDS` je při `USER` bit 1 = 0 okamžitý reset bez příznaku (`W-PWR-RESET`). Registry potřebují `PWREN` (`W-CLK`). AWU, PVD, IWDG a WWDG podle PWR.md; varování `W-PWR-STANDBY` (co při vstupu běželo a zastavilo se), `W-PWR-AWU`, `W-IWDG-START` (start bez `0xAAAA`).
- **Odvozené, neměřené:** I2C a příjem USARTu stojí jako ostatní; vstup, který po probuzení vidí jinou úroveň než před ním, dostane hranu; MCO je ve standby 0; okno zaseknutí při zastavování hodin platí i pro přerušení z pinu a AWU (měřeno SysTickem; událost z pinu pro WFE okno nezasekne, změřeno 2026-12-18, E3 dvou desek, emulátor upraven); probuzení hranou o 4 µs později podle fáze hrany se nemodeluje; `USER` bit 1 = 1 znamená obyčejný spánek (`W-PWR-STOP`); zpoždění komparátoru PVD (do 0,6 µs) se neemuluje.
- **CH32V00x (neměřeno):** dřívější model (`pwr-v00x.ts`, `watchdog-v00x.ts`): periferie ve standby běží dál, AWU probouzí přímo, první událost po (`AWUWR` + 1) dílcích a pak každých 64, IWDG od startu s `RLDR`, předděličku WWDG nuluje každý zápis.
- **Zdroj nejistoty:** TRM kap. 2, 4 a 5, příklady `standby_autowake`, `standby_btn`, `iwdg`.
- **Ověření na HW:** `PWRPROBE` (`firmware/probe_pwr_a`, `probe_pwr_b`); `LINKPROBE e3.*` (`firmware/probe_link` část 5, dvě desky, `twoboard-standby-chip.test.ts`).
- **Výsledek ověření:** změřeno 2026-12-17 na dvou kusech, po dvou bězích, emulátor upraven (Q-036, `pwr-chip.test.ts`, `pwr-multi.test.ts`). Skutečné prahy PVD a spotřeba neměřeny (napájí programátor).

### A-047: MCO, CSS a HSE (úplné RCC)
- **Popis:** TRM 3.3 nepopisuje, jak se chová pin MCO (fáze, střída, prioritu proti TIM1_CH4 na PC4), co přesně znamená selhání krystalu pro simulaci, ani kdy je bypass připraven.
- **Zvolené chování:** **MCO** na PC4 (jen když je pin alternativní funkce push-pull): `MCO[2:0]` = 100 SYSCLK, 101 HSI, 110 HSE (jen běží-li), 111 výstup PLL (zdvojený vstup, jen běží-li); střída 50 %, první půlperioda 1; signál není z událostí, ale funkce času (`ClockDriver`, segmenty podle změn frekvence), hrana `k` v `start + ceil(k · 0,5 s / f)`; s výstupem časovače na PC4 se MCO sčítá logicky: je vidět, jen když je druhý výstup v 0 (CH32V003, změřeno 2026-12-16, `GPIOPROBE af.pc4.*`; CH32V00x: platí poslední zápis); extrakce hran sítě pro UI je omezena na 200 000 hran na volání. vybraný zdroj, který neběží, drží pin v 0 (CH32V003, změřeno). **Bypass** (`HSEBYP`): CH32V003 ho vezme kdykoli a `HSERDY` přijde po 24 576 taktech HSI (změřeno); CH32V00x ho při `HSEON` = 1 ignoruje s `W-RCC-HSEBYP` a čeká 6 taktů HSE (TRM 3.4.1). Deska bez oscilátoru (`hseAvailable: false`) nenaběhne nikdy; hodiny, které na PA1 dělá jiný čip nebo časovač, emulátor za HSE nebere. **CSS:** `Board.failHse(čip)` (vstup z desky, deník `hseFail`) simuluje selhání: s `CSSON` a `HSERDY` se HSE vypne, systémové hodiny z HSE (přímo i přes PLL, který se vypne) přejdou na HSI, nastaví se `CSSF` a požádá se NMI (ch32fun `NMI_Handler` maže `CSSF` zápisem `CSSC`); brzda TIM1 se nekoná (změřeno, `css.brake`); bez `CSSON` u CH32V003 `HSERDY` zůstane 1 (`W-RCC-HSEFAIL`) a čip, který z HSE běží, se zastaví (`W-RCC-STOP`, P12 a); u CH32V00x jen klesne `HSERDY`. NMI je úroveň, dokud stojí `CSSF`. **LSI:** start IWDG ho zapne a drží do resetu (CH32V003: `LSION` ukazuje zápis programu, `LSIRDY` zůstane 1). `RSTSCKR.LPWRRSTF` (bit 31) po resetu low-power. Počty resetů podle zdroje drží `Machine.resetCounts` (pravidlo `nowatchdogreset` v `apps/cli`). **Variace HSE** (§6.8, A-028): `clock.hseHz` je jmenovitá frekvence krystalu, skutečná se losuje jednou při zapnutí v ±`clock.hseTolerancePpm` (výchozí 50) jen u čipu s oscilátorem (`hseAvailable`); `hseStartup` 0,5…2 ms při každém `HSEON`.
- **Zdroj nejistoty:** TRM kap. 3, datasheet tab. 3-10, příklady `mco_clock_output`, `hsitrim`, `sysclk_config`, `external_crystal`.
- **Ověření na HW:** `RCCPROBE hse.*`, `css.*`, `mco.*`, `pwrrst.*`, `hold.*` (hodiny pro HSE z TIM1 CH2 téhož čipu, P10 a).
- **Výsledek ověření:** **změřeno a přeneseno 2026-12-16** (dva kusy, [RCC.md](RCC.md), Q-034). **Neověřeno:** přechod z HSE na HSI přes CSS, když z HSE běží SYSCLK (čip zůstal stát, protože se s HCLK zastavily i hodiny pro HSE), a skutečný krystal. **Doplněno 2026-12-18** (bod 9 E6 průzkumu, HSE z druhé desky drátem 9, `calibration/2026-12-18/probe-link-e6-*.log`, Q-038 bod 14): CSS při SYSCLK z HSE, přímo i přes PLL, přepne na HSI a vyvolá NMI podle TRM; s PLL z HSE se čip jednou z deseti výpadků zasekl až do resetu od IWDG. Emulátor to dělá přes `failHse`; část E6 testu `twoboard-link-chip.test.ts` se nespouští (HSE z pinu emulátor nemá). Skutečný krystal neověřitelný bez HW (Q-027). Nenapodobuje se: výstup PLL jako krátké pulzy, obrácená úroveň na OSC_OUT, doba 1 až 2 µs do NMI.



### A-048: Ladění pozpátku: deník bez ořezávání, kroky spícího čipu, výstup konzole
- **Popis:** ZADANI.md §6.3 a §7.1 říkají, že se historie sítí a deník vstupů čistí podle nejstaršího kontrolního bodu; §7.4 nedefinuje, co je „poslední vykonaná instrukce“ spícího čipu ani pořadí zásahů ve stejné nanosekundě; nic neříká o tom, co s výstupem konzole při přehrávání.
- **Zvolené chování:** (1) **Historie sítí** se oříznou na nejstarší kontrolní bod; **deník vstupů se neořezává** (jeden vstup = desítky bajtů; soubor relace obsahuje jen vstupy od nejstaršího bodu). (2) **Reverse step** vrací před poslední krok čipu, jak ho dělá `step` (vstup do přerušení + první instrukce obsluhy = jeden krok); u čipu, který **spí**, je to instrukce, kterou usnul (`Cpu.sleepSince`), ne „prázdný“ krok `W-STEP-SLEEP` na hranici dávky. (3) **Reverse continue**: nejpozdější zásah podle klíče `(čas, index)`, tj. při shodě času je později čip s **větším** indexem (řez `(t, i)`: čipy s nižším indexem už vykonaly instrukce v `t`); zásah v řezu, kde deska stojí, se nepočítá; žádný zásah = začátek záznamu. (4) Výstup konzole, který UI už dostalo (`deliveredNs`), se při přehrávání nedoručí znovu; vstup v minulosti zahodí výstup za řezem (§7.3). (5) Vstup se použije při **příchodu do jeho řezu** (stav v řezu = po všech vstupech s řezem ≤ k). (6) Přehrání je **tiché**: breakpointy se projdou (`Cpu.bpSuppress`), zastavení a resume se neposílají, nic se nezapisuje do deníku.
- **Zdroj nejistoty:** §6.3, §7.1, §7.4, §10.4 (krok spícího čipu), A-033 (halt spícího čipu).
- **Ověření na HW:** bez vazby na HW (emulátorová funkce).
- **Výsledek ověření:** bez vazby na HW (funkce emulátoru): testy `reverse.test.ts`, `session.test.ts`, `packages/gdb/test/gdb-reverse.test.ts`.

### A-049: Pouzdra: nevyvedený GPIO, sdružený vývod, SWIO na vývodu 8 CH32V003J4M6 (M20)
- **Popis:** Datasheet (V1.1, tab. 2-1) říká, které GPIO jsou na kterém vývodu, ale ne, jak se chová GPIO bez vývodu a co udělá výstup na vývodu, na kterém je i debug rozhraní.
- **Zvolené chování:** (1) **Nevyvedený GPIO** má na čipu vlastní plošku: výstup nebudí nic venku, ale čip na něm přečte svou úroveň; jako vstup je plovoucí (A-015). (2) **GPIO na jednom vývodu** jsou jeden ideální drát: vstupy čtou společnou úroveň, dva výstupy s různou úrovní jsou zkrat (A-016). (3) **SWIO (PD1) na vývodu 8 J4M6:** emulovaný debug hostitel (printf) a GDB výstupem na PD4 / PD5 netrpí; na skutečném čipu se výstup pere s programátorem. Emulátor na to upozorní (ERC-003). PD1 se chová jako běžný GPIO i bez `AFIO_PCFR1.SWCFG` = 100 (stejně jako u ostatních pouzder).
- **Zdroj nejistoty:** Datasheet 1.4.16: debug funkce pinu je po zapnutí i resetu zapnutá; RM 7.3.2.1: `SWCFG` = 100 ji vypne a pin je GPIO. Jak se PD1 chová jako GPIO při zapnutém SDI a jak spojení ruší jiný výstup na stejném vývodu, zdroje neuvádějí.
- **Ověření na HW:** `HWCHECK.PACKAGE` (M16, potřebuje CH32V003J4M6): úroveň PD1 a PD5 při buzení PD4; připojení `minichlink` při trvalém výstupu na PD4.
- **Výsledek ověření:** neověřitelné bez HW, který zadavatel nemá (Q-027): potřebuje CH32V003J4M6 (pouzdro SOP8). Chování modelu ověřují testy `packages.test.ts`.

### A-050: Jádro V2C: identita, XW, dělení (M21)
- **Popis:** RM CH32V00x říká jen „RV32EmC“ a že „m“ je podmnožina násobení; neuvádí `misa`, `marchid`, jestli jádro dekóduje rozšíření XW (komprimované load/store, A-023) ani co dělá `div`.
- **Zvolené chování:** `marchid` = 0xDC68D843 (QingKe V2 manual 7.2: kód verze C = 3 místo A = 1 u V2A), `misa` = 0x40801014 (`E`, `C`, **`M`** = bit 12, MXL = 1; 0x40800014 u V2A). **XW se dekóduje i na V2C** (ZADANI.md 5.6: jádro V2C = V2A + násobení). `mul`, `mulh`, `mulhsu`, `mulhu` jsou legální, **`div`, `divu`, `rem`, `remu` jsou nelegální** (výjimka 2, `mtval` = bity instrukce); `mul*` na V2A nelegální. ELF s `zmmul` na V2A: varování při načtení a výjimka 2 při vykonání (`loader/elf.ts`).
- **Zdroj nejistoty:** `misa`, `marchid`: odvozeno ze vzoru V2A, žádný zdroj je neuvádí; XW na V2C: není v RM; `div*`: RM říká „multiplication subset“, `ch32fun` překládá s `zmmul`.
- **Ověření na HW:** `HWCHECK.V2C` (čip CH32V00x): čtení `misa`, `marchid`; jedna instrukce XW (`c.lbu`); `div` s ověřením výjimky 2.
- **Výsledek ověření:** neověřeno (zadavatel nemá CH32V00x). Chování změřené na V2A 2026-12-12 (`mtval` 0, `fence.i`, `INTSYSCR`, maska `mtvec`, kopie `mepc`, `mimpid`) platí v emulátoru i pro V2C jako předpoklad. (Q-027: zadavatel nemá CH32V00x, neověřitelné bez HW).

### A-051: Časování jádra V2C (M21)
- **Popis:** Nikdo nezměřil cykly instrukcí jádra V2C ani flash s latencí 2. Zdroje (CaiB) měřily jen CH32V003.
- **Zvolené chování:** Tabulka `ch32v00x.timing.json` (hlavička `core: "V2C"`) obsahuje **hodnoty tabulky V2A převzaté jako odhady** (`source: estimate`, zdůvodnění s původním zdrojem) a tři parametry navíc: `exec.mul.c32` = 1 (násobení jako ALU, jednocyklové násobičky odhad), `fetch.flash.word.l2` = 3 a `data.flash.load.l2` = 3 (podle vzoru l0 = 1, l1 = 2: jeden cyklus navíc). Struktura modelu se nemění (ZADANI.md 5.11.4).
- **Zdroj nejistoty:** žádný zdroj; ch32fun volí LATENCY 2 nad 25 MHz („per TRM“, `ch32fun.c:1988`).
- **Ověření na HW:** `CAL.MUL.C32`, `CAL.FETCH.L2`, `CAL.LOAD.FLASH.L2` na čipu CH32V00x (M24, `emu calibrate`); regresní test `calibration-v00x.elf` v emulátoru.
- **Výsledek ověření:** neověřitelné bez HW, který zadavatel nemá (Q-027) (zadavatel nemá CH32V00x); ověří uživatel s čipem přes `emu calibrate` (M24) nebo sondou podle řádku „Ověření na HW“.

### A-052: ADC CH32V00x: 12 bitů, doby převodu, start převodu (M21)
- **Popis:** RM CH32V00x kap. 9 dává registry a časy, ale neurčuje zaokrouhlení kódu, přesný okamžik odběru napětí, výstup kanálu 9 (OPA) bez emulace OPA, chování `ADON` = 1 u zapnutého ADC při změně jiných bitů, ani analogové hlídače 1 a 2.
- **Zvolené chování:** Kód = `round(V / VDD · 4095)` (jako A-024). Převod trvá (vzorkování + 12,5) taktů ADC (RM 9.2.2); vzorkování podle `ADC_CTLR3.ADC_LP` (reset 1: 3,5 / 7,5 / 13,5 / 28,5 / 41,5 / 55,5 / 71,5 / 239,5; 0: 3,5 / 7,5 / 11,5 / 19,5 / 35,5 / 55,5 / 71,5 / 239,5); napětí se odebírá na konci vzorkování. Zarovnání doleva `<< 4`. Kanál 9 = výstup OPA čte do M22 0 V. `CTLR3`, `WDTR1`, `WDTR2`, `CTLR1.BUFEN/TKITUNE/TKENABLE`, `CTLR2.TGREGU/TGINJE` se ukládají bez účinku (analogové hlídače 1 a 2 a hlídání skenu `AWD_SCAN` se nemodelují, `AWDx_RES` se nenastaví). Zápis `ADON` = 1 do zapnutého ADC startuje převod jako u V003 (A-024), **i když se změní jiný bit** (RM: „a new conversion will not be started“, Q-020).
- **Zdroj nejistoty:** RM 9.2.2, 9.3; příklad `examples_x00x/adc_polled` zapisuje `CTLR2 |= 0x10` a čeká na `EOC`.
- **Ověření na HW:** `HWCHECK.ADC_V00X` (čip CH32V00x): kód vstupu, doba převodu při `ADC_LP` = 0 a 1, start zápisem `ADON` = 1 se změnou jiného bitu.
- **Výsledek ověření:** neověřitelné bez HW, který zadavatel nemá (Q-027) (zadavatel nemá CH32V00x); ověří uživatel s čipem přes `emu calibrate` (M24) nebo sondou podle řádku „Ověření na HW“.

### A-053: Ostatní registry CH32V00x: RCC, FLASH, PWR, EXTEN, TIM (M21)
- **Popis:** RM CH32V00x popisuje registry sdílených periferií, ale neurčuje účinek nových bitů a neřeší, co se stane s hodnotami mimo tabulky.
- **Zvolené chování:** **RCC**: reset `CTLR` 0x0050XX83, `HBPCENR` 4; `HSE_SI`, `HSE_LP`, `SYSCM_EN`, `HSI_LP`, `ADC_CLK_ADJ` se ukládají bez účinku; `ADC_CLK_MODE` = 1 → ADCCLK = HCLK. **FLASH**: `LATENCY` 0, 1, 2 platné, 3 varování `W-FLASH-LATENCY`; stránka rychlého programování 256 B (z popisu čipu), mazání 1 KB, `BER32` maže 32 KB od 0x08000000 (nebo celou flash, je-li menší); `FLASH_WPR` jeden bit = 2 KB. **PWR**: `CTLR` reset 0x408, `PLS` [6:5] se čtyřmi prahy; `FLASH_LP`, `LDO_MODE` se ukládají. **EXTEN**: reset 0x40. **TIM1, TIM2**: `ATRLR` reset 0xFFFF; TIM2 `DTCR` a doplňkové výstupy `CH1N`/`CH2N` se do M22 nemodelují. **GPIOB** je plná instance `Gpio` již od M21 (potřebují ji přemapování); USART2, TIM3 a OPA/CMP přibyly v M22 (A-055 až A-057). Periferie s `supported: false` v popisu čipu se v mapě objeví jako `Unsupported`: přístup je varování `W-UNSUPPORTED` (čte 0), v přísném režimu access fault (popis V00x tento příznak už nepoužívá).
- **Zdroj nejistoty:** RM CH32V00x 2.4, 3.4, 7.3, 11.4, 12.4, 18.3, 20; `ch32x00xhw.h`.
- **Ověření na HW:** `HWCHECK.V00X_REGS` (čip CH32V00x): čtení resetových hodnot po resetu, zápis `LATENCY` = 3, `BER32`, zápis `WPR` po resetu.
- **Výsledek ověření:** neověřitelné bez HW, který zadavatel nemá (Q-027) (zadavatel nemá CH32V00x); ověří uživatel s čipem přes `emu calibrate` (M24) nebo sondou podle řádku „Ověření na HW“.

### A-054: Přemapování na pin, který die nemá (M21)
- **Popis:** Tabulky 7-8 až 7-13 RM CH32V00x platí pro celou rodinu a odkazují i na piny PA0, PA3…PA7, PB0…PB6, které die CH32V002 a CH32V004 nemají (jen PA1, PA2, PC, PD); datasheet tyto kódy u V002/V004 nejmenuje. Vyhrazené kódy (TIM1 10–15, SPI a USART2 111, I2C 1xx = jeden kód) RM nepopisuje.
- **Zvolené chování:** Signál zůstane na pinu **výchozího mapování** (kód 0), když vybrané mapování nemá na tomto die pin; vyhrazené kódy jsou výchozí mapování. Firmware to u skutečného čipu nepoužívá (pin neexistuje).
- **Zdroj nejistoty:** RM 7.2.11, 7.3.2.2.
- **Ověření na HW:** bez ověření (nesmysl na hardwaru, jen aby model nespadl).
- **Výsledek ověření:** bez vazby na HW: přemapování na pin, který die nemá, na skutečném čipu nemá smysl; jen aby model nespadl (test `chips-v00x.test.ts`).

### A-055: Dotyková plocha a převod TKEY (M22)
- **Popis:** RM CH32V00x kap. 10 popisuje registry (`TKEY_CHG` zápisem do adresy `IDATAR1`, `TKEY_DISCHG` zápisem do adresy `RDATAR` startuje převod) a časový diagram, ale neříká, jak hodnota převodu závisí na kapacitě plochy; datasheet kapacity ani časové konstanty nedává.
- **Zvolené chování:** Převod startuje zápis `TKEY_DISCHG` při `ADON` = 1 a `CTLR1.TKENABLE` = 1; první kanál pravidelné skupiny (`RSQR3[4:0]`, jen 0–7) se nabíjí `TKEY_CHG` taktů HBCLK po vybíjení `TKEY_DISCHG` taktů, potom běží běžný převod (12,5 taktů ADC). Plocha je člen RC: napětí po nabíjení `V = VDD · tCHG / (tCHG + τ)`, kód `round(V / VDD · 4095)`; τ je `tau` součástky `touch-pad` (výchozí **30 taktů**) nebo `touchedTau` (výchozí **90 taktů**: prst ztrojnásobí kapacitu), pin bez plochy má τ nedotčené plochy. `TKITUNE`, `BUFEN`, `DRV_OUTEN` se ukládají bez účinku. Stav plochy mění UI (`Board.setTouch`, deník vstupů, v čase nejbližší hranice dávky).
- **Zdroj nejistoty:** RM 10.1–10.3 (bez čísel kapacit), žádný příklad ch32fun pro TKEY V00x.
- **Ověření na HW:** `HWCHECK.TKEY` (čip CH32V006 s plochou): kód při různých `TKEY_CHG`, dotyk a bez něj.
- **Výsledek ověření:** neověřitelné bez HW, který zadavatel nemá (Q-027) (zadavatel nemá CH32V00x); ověří uživatel s čipem přes `emu calibrate` (M24) nebo sondou podle řádku „Ověření na HW“.

### A-056: TIM3 (streamlined timer) (M22)
- **Popis:** RM kap. 13 popisuje čtyři kanály jen porovnáním (bez pinů), DMA žádosti kanálů 3 a 4 a spouštění ADC; neříká, kdy přesně po `CEN` začne čítat, co dělá `CNT` větší než `ATRLR` ani chování režimů podřízeného časovače.
- **Zvolené chování:** Čítač čítá takty HCLK bez předděličky od zápisu `CEN` (první hodnota se změní o 1 po prvním taktu), nahoru, dolů nebo středově (`CMS`); aktualizace (přetečení / podtečení, `UDIS` = 0) načte předdefinované registry (`ARPE`, `OCxPE`). Shoda kanálu `k` je okamžik, kdy čítač nabyde hodnoty `CHkCVR` (hodnota > `ATRLR` nikdy neshoduje; ve středovém režimu `CMS` = 01 jen při čítání dolů, 10 jen nahoru, 11 obojí); kanály 1 a 2 dávají událost spouště ADC (`JEXTSEL` = 100, 101), kanály 3 a 4 při `CC3DE` / `CC4DE` žádost DMA (kanály 1 a 4). Podřízené režimy `SMS` ≠ 000 se nemodelují (`W-TIM3`, čítač čítá HCLK); `CNT` > `ATRLR` po zápisu začíná od 0.
- **Zdroj nejistoty:** RM 13.2–13.4, tab. 8-2 a poznámky (2), tab. 9-4.
- **Ověření na HW:** `HWCHECK.TIM3` (čip CH32V006): perioda a poloha shod kanálů 3 a 4 přes DMA do GPIO, spouštění ADC.
- **Výsledek ověření:** neověřitelné bez HW, který zadavatel nemá (Q-027) (zadavatel nemá CH32V00x); ověří uživatel s čipem přes `emu calibrate` (M24) nebo sondou podle řádku „Ověření na HW“.

### A-057: OPA a CMP jako ideální prvky (M22)
- **Popis:** RM kap. 17 popisuje zapojení OPA, PGA, CMP1 a CMP2, zesílení a předpětí vzorci (tab. 17-1, 17-2) s `VREF`, polling vstupů, resety a přerušení. Datasheet dává jen elektrické vlastnosti. Obvod zpětné vazby vnějšího zapojení není ze sítí zjistitelný.
- **Zvolené chování:** **Ideální prvky** nad napětím sítí (analogový zdroj, jinak 0 V nebo VDD z logické úrovně); vstupy se mění na hranicích dávek, proto se výstupy hodnotí při každém zápisu registrů a na začátku každého běhu čipu. **OPA** (CH32V005/006/007): vstup `PSEL1` (PA2, PD7, PD3, PD1), `NSEL1` 000/001 vnější záporný vstup PA1/PD0, 011–110 PGA se ziskem 4/8/16/32 (`FB_EN1` = 1, záporný vstup vnitřní zem nebo PA4 při `PGADIF`): `výstup = omez(VB + G · (V+ − V−), 0, VDD)`, `VB` = 0 bez `VBEN`, VDD/2 (`VBSEL` = 0) nebo VDD/4; bez zpětné vazby uvnitř je zesilovač **sledovač**, je-li výstupní pin a záporný vstup jedna síť (`výstup = V+`), jinak otevřená smyčka (VDD, je-li V+ > V−, jinak 0 V); vzorce RM s `VREF` (tab. 17-1, 17-2) se nepoužijí. Výstup vidí ADC: kanál pinu výstupu (`MODE1` = 00 PD4, 01 PA5) a vnitřní kanál 9; na digitální úroveň pinu OPA nic nepíše. **CMP2** (`CMP_EN2`): výstup OPA proti `VBCMP` (tab. 17-3, `VBCMPSEL` 00–10, kde `VINP` je V+ OPA); výstup (brzdný zdroj TIM1, reset `RST_EN2`) se nikam nepřipojuje. **CMP1** (jen CH32V007): V+ (PC5 / PB3 / PD2) > V− (PC2 / PD5 / PA6), hystereze ±24 mV (`HYEN1`), výstup na PC0 (`MODE1` = 00, pin musí být alternativní funkce); vstupy časovačů (`MODE1` = 01, 10) a brzda TIM1 se nepřipojují. Polling vstupů (`POLL_*`), přerušení a resety OPA/CMP se ukládají bez účinku. Zámky: `OPA_LOCK` a `CMP_LOCK` (reset 1) se odemykají posloupností `0x45670123`, `0xCDEF89AB` do `OPA_KEY` / `CMP_KEY`; zápis 1 do bitu zamkne znovu. **OPA CH32V003** (`EXTEN_CTR` bity 16–18; datasheet tab. 2-1: OPN0 = PA1, OPN1 = PD0, OPP0 = PA2, OPP1 = PD7, OPO = PD4): týž ideální zesilovač bez PGA, výstup PD4 (ADC kanál 7) budí i digitální úroveň pinu (nad VDD/2 je 1).
- **Zdroj nejistoty:** RM CH32V00x 17.2 (vzorce, obrázky), TRM CH32V003 kap. 17, `examples/adc_dma_opamp`.
- **Ověření na HW:** `HWCHECK.OPA` (CH32V006 / V007): zisk PGA, sledovač, nasycení, práh CMP2, hystereze CMP1; `HWCHECK.OPA003` (CH32V003): výstup OPA při sledovači.
- **Výsledek ověření:** OPA CH32V003 jako komparátor **změřen a přenesen** 2026-12-16 (`ADCPROBE opa.*`, desky A i B): `OPA_NSEL` podle datasheetu, výstup budí PD4 v každém vstupním režimu i s pullem a vidí ho `INDR`, EXTI a časovače, v analogovém režimu pinu ne. O stejných napětích rozhoduje ofset kusu, zpoždění je 0,4 µs nahoru a 0,9 µs dolů (nemodeluje se). Neměřeno: kladný vstup PD7 (NRST), sledovač a zesílení (není zdroj napětí, Q-027), OPA a CMP CH32V00x
