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

(Záznamy A-008 a A-013 přibudou v M2.)

### A-001: Nezarovnaný load/store
- **Popis:** Manuál QingKe V2 (tab. 2-1) uvádí výjimky 4 (load misaligned) a 6 (store misaligned), ale nepopisuje, zda jádro nezarovnaný přístup skutečně odmítne nebo ho obslouží.
- **Zvolené chování:** Každý load/store s adresou nezarovnanou na šířku přístupu vyvolá výjimku 4 / 6, `mtval` = adresa, `mepc` = PC instrukce, bez zápisu do `rd` a bez zápisu do paměti.
- **Zdroj nejistoty:** Manuál (výjimky), RISC-V Privileged spec; chování HW nezdokumentováno.
- **Ověření na HW:** `HWCHECK.MISALIGNED` (lw/lh/sw/sh na adrese +1).
- **Výsledek ověření:** neověřeno (do M16)

### A-002: Obsah `mtval`
- **Popis:** Manuál `mtval` (0x343) vůbec nepopisuje, ale ch32fun ho čte v crash handleru (`ch32fun.c:843`).
- **Zvolené chování:** Standardní RISC-V sémantika: u nezarovnaného přístupu a access fault adresa přístupu, u illegal instruction bity instrukce (16bitová zero-extended), u ecall/ebreak 0, u instruction access fault adresa nedostupné části instrukce.
- **Zdroj nejistoty:** RISC-V Privileged spec; ch32fun.
- **Ověření na HW:** `HWCHECK.MTVAL`, `HWCHECK.MISALIGNED`.
- **Výsledek ověření:** neověřeno (do M16)

### A-003: Neznámé CSR, `fence.i`, posuny s `shamt[5]=1`
- **Popis:** Manuál nepopisuje chování nedefinovaných CSR; jádro nemá Zifencei; RVC spec označuje `c.slli/c.srli/c.srai` a `slli/srli/srai` se `shamt[5]=1` na RV32 za vyhrazené.
- **Zvolené chování:** Neznámé CSR: tolerantně čtení 0, zápis ignorován (varování A-003), přísně výjimka 2. Zápis do read-only CSR (`marchid`, …): tolerantně ignorován s varováním, přísně výjimka 2. `fence.i` a posuny se `shamt[5]=1`: výjimka 2.
- **Zdroj nejistoty:** RISC-V Unprivileged + Privileged spec (Zicsr pravidla), QingKe manuál.
- **Ověření na HW:** `HWCHECK.ILLEGAL` (csr 0x123, fence.i, c.slli/srli/srai, mul, addi x16), `HWCHECK.CSRDUMP`.
- **Výsledek ověření:** neověřeno (do M16)

### A-004: INTSYSCR bit 3
- **Popis:** Manuál (kap. 3.2) označuje bity 31:3 za rezervované (MRO), ale ch32fun při `FUNCONF_ENABLE_HPE` zapisuje `0x0b` (`ch32fun.c:1149–1150`), tj. i bit 3.
- **Zvolené chování:** Bity 3:0 se ukládají a čtou zpět, bit 3 nemá účinek; bity 31:4 se čtou jako 0.
- **Zdroj nejistoty:** QingKe manuál kap. 3.2; ch32fun.
- **Ověření na HW:** `HWCHECK.INTSYSCR`.
- **Výsledek ověření:** neověřeno (do M16)

### A-005: Struktura a hodnoty modelu časování; viditelnost zápisu do RAM pro fetch
- **Popis:** Manuál uvádí jen dvoustupňovou pipeline a statickou predikci skoků, žádné počty taktů. Model je řízený tabulkou `ch32v003.timing.json`, struktura v kódu (ZADANI.md §5.11); každá hodnota má `source` (`measured`/`published`/`estimate`) a `ref`. Zápis do SRAM je pro fetch viditelný hned u další instrukce (reálné jádro může mít předvýběr; `examples/self_modify_code` proto používá `fence`).
- **Zvolené chování:** M1: výkonná část (třídy operací, penalizace provedeného skoku, vstup do výjimky). Hodnoty: komprimovaná ALU 1 takt (published, CaiB), ostatní odhady dokud zadavatel neprovede měření etapy 1 (Q-002). Fetch a datové přístupy: M2.
- **Zdroj nejistoty:** CaiB/CH32V003-Architecture-Exploration, `examples/function_in_ram` (komentář), `examples/self_modify_code`.
- **Ověření na HW:** `CAL.*` (etapa 1), `docs/TIMING.md`.
- **Výsledek ověření:** neověřeno (do M16)

### A-006: Access fault je přesný
- **Popis:** Manuál (tab. 2-1) uvádí výjimky 5 a 7 jako nepřesné asynchronní (jádro nečeká na dokončení přístupu).
- **Zvolené chování:** Emulátor je dělá přesné: `mepc` = PC load/store instrukce, instrukce se nedokončí (žádný zápis do `rd`).
- **Zdroj nejistoty:** QingKe manuál kap. 2.1.
- **Ověření na HW:** `HWCHECK.UNMAPPED` (mepc, zda se `a0` změnilo).
- **Výsledek ověření:** neověřeno (do M16)

### A-007: `mimpid`, `mvendorid`, `mhartid`
- **Popis:** Manuál uvádí u `mimpid` jen rozložení polí (tab. 7-4); `mvendorid` a `mhartid` nezmiňuje. Pozor: reset hodnoty polí z tab. 7-4 by daly `0xDC688001` (viz Q-001).
- **Zvolené chování:** Všechny tři se čtou jako 0 (zadání §5.8). Zápis je ignorován (tolerantně) nebo výjimka 2 (přísně).
- **Zdroj nejistoty:** QingKe manuál kap. 7.2.
- **Ověření na HW:** `HWCHECK.IDREGS`.
- **Výsledek ověření:** neověřeno (do M16)

### A-021: `mtvec`: nezarovnaná báze a výklad MODE1
- **Popis:** Manuál požaduje zarovnání báze na 1 KB, v kap. 2.2 a 3.2 popisuje MODE0/MODE1 nekonzistentně.
- **Zvolené chování:** Použije se výklad ze ZADANI.md §5.9 bod 6 (odpovídá použití v ch32fun, `mtvec = InterruptVector | 3`): MODE0 = 0 jednotný vstup; MODE0 = 1 položka `báze + 4n`, MODE1 = 1 absolutní adresa, MODE1 = 0 instrukce. Báze s nenulovými bity 9:2 se použije tak, jak je, a vznikne varování A-021.
- **Zdroj nejistoty:** QingKe manuál kap. 2.2, 3.2; ch32fun.c:1157–1158.
- **Ověření na HW:** `HWCHECK.MTVEC`.
- **Výsledek ověření:** neověřeno (do M16)

### A-022: Debug CSR (`dcsr`, `dpc`, `dscratch0/1`) z M-módu
- **Popis:** Manuál je označuje DRW (jen debug režim).
- **Zvolené chování:** Tolerantně úložiště + varování A-022, přísně výjimka 2.
- **Zdroj nejistoty:** QingKe manuál tab. 7-1.
- **Ověření na HW:** `HWCHECK.DEBUGCSR`.
- **Výsledek ověření:** neověřeno (do M16)

### A-023: Kódování a sémantika XW
- **Popis:** 8 komprimovaných load/store instrukcí rozšíření XW (`Xwchc`) není v manuálu WCH, kódování pochází z LLVM (`RISCVInstrInfoXwch.td`, commit `3c5f929ad093`) a potvrzují ho měření CaiB (`NewInstructionNotes.md`). Dekodér je dekóduje vždy (sloty `c.fld/c.fsd/c.fldsp/c.fsdsp` a rezervovaný funct3 = 100 v kvadrantu 0 s bity 12:11 = 00).
- **Zvolené chování:** Rozbalení na standardní `lbu`/`lhu`/`sb`/`sh` (relativně k registru nebo `sp`); ostatní kódování ve slotu stack-skupiny jsou rezervovaná (výjimka 2).
- **Zdroj nejistoty:** LLVM, CaiB; ověřeno proti `llvm-mc` (24 vektorů v `packages/core/test/vectors/decoder.json`).
- **Ověření na HW:** `HWCHECK.XW` (8 instrukcí na čipu).
- **Výsledek ověření:** neověřeno (do M16)

### A-029: `mret` nastaví MPIE = 1
- **Popis:** Manuál říká jen, že se po `mret` obnoví MIE z MPIE a MPOP z MPPOP.
- **Zvolené chování:** Standardní RISC-V chování: MPIE ← 1 (po `mret` čte `mstatus` s MPIE = 1).
- **Zdroj nejistoty:** RISC-V Privileged spec.
- **Ověření na HW:** `HWCHECK.MRET`.
- **Výsledek ověření:** neověřeno (do M16)

### A-030: Fetch z nespustitelné adresy
- **Popis:** Manuál (tab. 2-1) uvádí výjimku 1 (fetch command access error), nepopisuje podmínky.
- **Zvolené chování:** Fetch mimo flash (aliasy 0x0 a 0x0800_0000) a SRAM vyvolá výjimku 1 s `mtval` = adresa; 32bitová instrukce na poslední půlslově oblasti také (`mtval` = adresa druhé půlslabiky).
- **Zdroj nejistoty:** QingKe manuál tab. 2-1.
- **Ověření na HW:** `HWCHECK.FETCHFAULT` (zatím neimplementováno ve firmwaru; doplnit v etapě 2).
- **Výsledek ověření:** neověřeno (do M16)

### W-FLASHWRITE: Zápis CPU do flash bez řadiče FLASH
- **Popis:** Zápis instrukcí `sb/sh/sw` do flash adres.
- **Zvolené chování:** Ignoruje se s varováním `W-FLASHWRITE`, v přísném režimu access fault 7. Programování flash řeší M14 (FLASH periferie).
- **Zdroj nejistoty:** TRM (FLASH), zadání §10.1.
- **Ověření na HW:** —
- **Výsledek ověření:** neověřeno (do M16)

