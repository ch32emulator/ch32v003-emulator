# Jádro, výjimky, PFIC, lockup, reset a ladicí modul (podle čipu, M16)

`packages/core/src/cpu/cpu.ts`, `cpu/decode.ts`, `peripherals/pfic.ts`, `bus/bus.ts`, `peripherals/debugmod.ts`, `exten.ts`, `esig.ts`, `machine.ts` (`powerOn`, `resetChip`, lockup); popis čipu `chips/ch32v003.chip.json` (`core.measured`); manuál QingKe V2 V1.1 kap. 2, 3, 5 a 6, TRM V1.3 kap. 17; předpoklady A-005, A-008, A-011, A-018, A-020, A-022, A-027, A-030, A-033 až A-035, A-037 (`docs/ASSUMPTIONS.md`), rozpory s manuálem Q-037.

Změřeno 2026-12-18 na deskách A i B, na každé dva běhy (`firmware/probe_core_a` části 1 až 3, `probe_core_b` části 1 a 3; studený start `probe_core_b` část 2, pět zapnutí na každé desce; záznamy `calibration/2026-12-18/probe-core-*.log`; skript `firmware/probe_common/core_bench.sh`). Obě desky dávají totéž až na tovární data a dobu odezvy programátoru. Emulátor se tím řídí (`packages/core/test/core-chip.test.ts`). V závorce je jméno případu sondy.

**CH32V00x není změřený.** Všechno, co je níž, platí v emulátoru jen pro CH32V003 (položka `core.measured` popisu čipu); CH32V00x se chová dál podle manuálu.

## Pravidla pro firmware

1. **Kritickou sekci uzavírej `csrc mstatus` (`__disable_irq()`), ne zápisem do `IRER`, prahu nebo povolení přerušení v periferii.** Po zápisu do `IRER`, `ITHRESDR` nebo `CTLR` SysTicku může obsluha toho přerušení ještě začít, a to až o 3 instrukce později (c6). Po `csrc mstatus` už nikdy.
2. **Po zapnutí přerušení (`csrs mstatus`) proběhnou ještě dvě instrukce, než čip vezme čekající přerušení** (c6.on). `__enable_irq(); __WFI();` s čekajícím přerušením proto neusne: `wfi` se provede dřív než obsluha a vrátí se hned (c5.wfi.2).
3. **Po každém přerušení i výjimce je nastavená událost pro WFE**, už od vstupu do obsluhy (c8). Další WFE (ch32fun `__WFE`, `WFITOWFE`) se proto vrátí hned. Kdo chce na WFE opravdu čekat, ať napřed událost spotřebuje (`SETEVENT` a jedno WFE).
4. **NMI přijde i s `MIE` = 0 a přeruší každou obsluhu**, i obsluhu výjimky a druhou úroveň (pak běží jako třetí). Návratové adresy všech úrovní přitom zůstanou správně (c4).
5. **Výjimka v obsluze výjimky jádro zablokuje (lockup).** Se zapnutým `LKUPEN` (výchozí) to čip resetuje, v `RSTSCKR` pak **není žádný příznak**, jen `LKUPRST` (bit 7 `EXTEN_CTR`). Program, který po startu zjišťuje příčinu resetu, musí číst i `EXTEN_CTR`. Bez `LKUPEN` jádro stojí, dokud ho neresetuje watchdog (d1).
6. **Reset nemaže `mscratch`, `mepc` a `mcause`.** Po lockupu v nich je výjimka, která ho způsobila; po zapnutí napájení zbytky z bootloaderu (`mepc` 0x3fe). Nuluje se `mstatus`, `mtvec` a `INTSYSCR` (d3, d6).
7. **Kód přepsaný do SRAM spusť až za `fence`, `fence.i` nebo skokem**, když leží v nejbližším slově za instrukcí zápisu: jinak se provede ještě stará instrukce (a4).
8. **Čtení za koncem flash a SRAM a v dalších dírách vyvolá výjimku 5** (zápis 7, skok 1), na rozdíl od periferií a vyšších adres, které čtou 0 (b4, mapa níž). Ladicí kód, který prochází paměť, musí s výjimkou počítat.
9. **HPE potřebuje zarovnaný `sp` v SRAM.** S nezarovnaným `sp` čip rámec uloží, ale po `mret` vrátí do registrů nesmysly; s `sp` za koncem SRAM se rámec zrcadlí na začátek SRAM a přepíše proměnné (b7).
10. **`ebreak` s připojeným programátorem i bez něj vyvolá výjimku 3** (b3). Ladicí výpisy přes `ebreak` na CH32V003 nefungují.

## Instrukce

- **16bitové kódy (a1):** 40 896 kódů (všechny kromě skoků, větvení a `c.ebreak`, ty zvlášť) se na obou deskách chová stejně jako dekodér emulátoru: 18 744 nelegálních, 22 152 proběhne, z nich 555 nic nezmění (HINT a podobné). Registry x16 až x31 jsou nelegální i ve skocích (`c.jr`, `c.jalr`), `c.jr x0` je nelegální.
- **32bitové kódy (a2):** jeden zástupce každé kombinace opkódu, `funct3` a `funct7` (bez skoků, větvení a `SYSTEM`) dává totéž co dekodér: `A`, `M`, `F`, vlastní opkódy a dlouhé instrukce jsou nelegální.
- **`SYSTEM` (a3, b3):** `ecall`, `ebreak`, `mret` a `wfi` se rozeznávají jen podle `funct12`; pole `rd` a `rs1` se přehlíží (s nenulovým `rd` se nic nezapíše). `dret`, `sret`, `uret`, `sfence.vma` a ostatní jsou nelegální; `dret` neskočí na `dpc`.
- **CSR (a5):** `mcause` drží jen bit 31 a bity 7:0; `dpc` a `mepc` nemají bit 0; `dcsr` se z programu nezapíše a čte se 0x400000C3 s programátorem, 0x40000003 po studeném startu; `mscratch`, `dscratch0/1` a `DBGMCU_CR` (0x7C0) drží všech 32 bitů. Zápis do CSR jen pro čtení (`mvendorid`, `marchid`, `misa`, `cycle` …) výjimku nevyvolá.
- **Zápis do vlastního kódu (a4):** instrukce v prvním slově (4 bajty) za koncem instrukce zápisu se provede postaru, další už nově; `fence`, `fence.i` i skok mezi nimi stačí. Totéž pro zápis slova, půlslova i bajtu.

## Kde čip najde kód a data (b1, b2, b4)

| Oblast | Čtení | Skok |
|---|---|---|
| flash 0x0 až 0x3FFF a zrcadlo 0x08000000 | data | kód |
| 0x4000 až 0x07FFFFFF, 0x08004000 až 0x1FFFEFFF | **výjimka 5** (zápis 7) | **výjimka 1** |
| systémová flash 0x1FFFF000 až 0x1FFFF77F | bootloader | kód bootloaderu (provede se) |
| 0x1FFFF780 až 0x1FFFF7BF | výjimka 5 | výjimka 1 |
| 0x1FFFF7C0 až 0x1FFFF83F: tovární data, `ESIG`, option bytes | data | kód (option bytes: 0xA55A je nelegální) |
| 0x1FFFF840 až 0x1FFFFFFF | výjimka 5 | výjimka 1 |
| SRAM 0x20000000 až 0x200007FF | data | kód |
| 0x20000800 až 0x2FFFFFFF | výjimka 5 | výjimka 1 |
| 0x30000000 až 0x3FFFFFFF | poslední hodnota na sběrnici | |
| periferie 0x40000000 a díry mezi nimi, 0x50000000 až 0xDFFFFFFF | registr, nebo 0 | **provede, co přečte** (0 = nelegální instrukce, výjimka 2) |
| ladicí modul 0xE0000000 až 0xE0000FFF | program ladicího modulu, `DMDATA0/1` | |
| 0xE0001000 až 0xE000DFFF, 0xE0010000 až 0xE00FFFFF | výjimka 5 | |
| PFIC 0xE000E000, SysTick 0xE000F000 (každých 256 B znovu) | registry | provede, co přečte |
| 0xE0100000 až 0xFFFFFFFF | 0 | |

32bitová instrukce na posledním půlslově flash nebo SRAM vyvolá výjimku 1 s `mepc` na její adrese (b2).

## Výjimky a PFIC

- **Pořadí, když přijdou naráz (b6):** když mezi zápisem do `IPSR` a `ecall` není žádná nebo jen jedna instrukce, poběží nejdřív obsluha výjimky; se dvěma instrukcemi mezi nimi nejdřív obsluha přerušení (emulátor už s jednou, časování).
- **Výjimka v obsluze přerušení** (b6) je druhá úroveň a vrátí se správně. **Přerušení během obsluhy výjimky** počká na její `mret`, i s `INESTEN`.
- **`GISR` a `IACTR` počítají i obsluhu výjimky** (c3): v ní je `GISR` 0x101 a `IACTR` bit 3 (jako by běželo přerušení 3). Ve třetí úrovni (NMI) je `NESTSTA` 0x07.
- **NMI a EXC přes `IPSR`** (c4): NMI přijde hned i s `MIE` = 0 a přeruší obsluhu přerušení i výjimky; `mcause` 0x80000002. EXC (`mcause` 0x80000003) čeká na `MIE` jako běžné přerušení.
- **Existují jen přerušení 2, 3, 12, 14 a 16 až 38** (c1): ostatní bity `ISR`, `IPR` a priority v `IPRIOR` se čtou 0 a zápis je nezmění. `IPRIOR` drží bity 7:6.
- **Registry jen pro zápis** (`IENR`, `IRER`, `IPSR`, `IPRR`, `CFGR`) se čtou 0, zápis bajtu a půlslova platí jen pro svou část (c2).
- **Práh** (c5): přerušení s prioritou ≥ `ITHRESDR` se neobslouží, zakryté čekající přerušení `wfi` neprobudí.
- **Priorita změněná v obsluze** (c7.0): platí hned. **Late arrival a tail-chaining** (c7): pořadí stejné jako v emulátoru (posunuté o takty, časování). S HPE ale druhá obsluha řetězu najde v `a0` hodnotu, kterou tam nechala první, protože čip ještě nevrátil všechny registry (c7.1).
- **`wfi` v obsluze** (c9) probudí jen přerušení, které ji smí přerušit (vyšší úroveň s `INESTEN`); bez `INESTEN` nebo s nižší prioritou čip spí do resetu.
- **VTF** (c1, c10): jen dva kanály, číslo přerušení má 6 bitů, adresa drží bity 31:28 a 19:1. VTF funguje i pro NMI, i s `mtvec` = 0, ne pro výjimky. **Dva kanály se stejným číslem: čip skočí na bitový OR obou adres.**
- **`PFIC_CFGR` s `KEY1` a `KEY2`** a vyhrazené bity `SCTLR` nic nedělají (c11).

## HPE a `EABIEN` (b7)

- Rámec HPE leží na `sp` − 4 až `sp` − 40 (x1, x5 až x7, x10 až x15), `sp` se posune o 48, jak říká manuál.
- **Adresy rámce v oblasti 0x2xxxxxxx se zrcadlí do SRAM** (bity 10:0): rámec za koncem SRAM přepíše její začátek, rámec na 0x30000000 přistane na jejím konci. Pod 0x20000000 se zápis ztratí a `mret` vrátí do registrů hodnotu, která zbyla na sběrnici.
- **Nezarovnaný `sp`:** slova rámce se zapíšou zarovnaně, ale `mret` vrátí do registrů nesmysly (0x20002000 …).
- **`EABIEN`** (bit 2 `INTSYSCR`): HPE uloží jen x1, x5, x10, x11, x12, x13 a x15 na `sp` − 4 až `sp` − 28; `sp` se posune pořád o 48.

## Lockup, reset a zapnutí (d1 až d6)

- **Lockup** (d1): výjimka v obsluze výjimky, i když ta přerušila obsluhu přerušení, a také výjimka při vstupu do obsluhy (vektor do prázdna, `mtvec` do oblasti s výjimkou). S `LKUPEN` = 1 reset bez příznaku v `RSTSCKR`, v `EXTEN_CTR` bit 7 (`LKUPRST`, maže se zápisem 1, reset ho nechá). `mcause` a `mepc` ukazují druhou výjimku.
- **Bez `LKUPEN`** (d2, P19 a): jádro stojí, obsluha neběží dokola (zablokuje se na první výjimce v obsluze). Reset (IWDG) vrátí `LKUPEN` na 1.
- **Registry po resetu** (d3, softwarový reset přes `CFGR` i `SCTLR`, IWDG, lockup): x1 až x15 zůstanou, stejně tak `mscratch`, `mepc`, `mcause`, `DBGMCU_CR`, `dpc`, `dscratch1`; `mstatus` = 0x1800, `mtvec` = 0, `INTSYSCR` = 0.
- **Za zápisem `SYSRESET`** proběhne ještě jedna instrukce, druhá už ne (d4; emulátor žádná, časování).
- **`DMDATA0/1` přežijí reset** (d5, A-020).
- **Studený start** (d6, `minichlink -ktf`, 4 s, `-k3`, pět zapnutí na každé desce): uživatelský program běží až za bootloaderem (`START_MODE` = 1), v `RSTSCKR` je jen `SFTRSTF`. Registry jsou zbytky bootloaderu, pro desku skoro stejné (x2 = 0x200007E8, x14 = 0xE000E000 a x15 = 0xBEEF0080 jsou adresa a hodnota jeho resetu přes `CFGR`, x5 = 0x674); několik registrů a `mscratch`, `mcause`, `dpc` se mezi zapnutími liší v jednotlivých bitech. `mepc` = 0x3FE (adresa v bootloaderu), `DBGMCU_CR` = 0, `dcsr` = 0x40000003 (jednou 0x40000083). SRAM je pro desku z velké části stejná, mezi zapnutími se liší jednotlivé bity. `DMDATA0/1` čtou stálé slovo kusu (deska B 0x7B3595F3 a jednou 0xC931485A, deska A 0x7B203573).

## Ladicí modul (e1 až e4)

- **Odezva programátoru** (e1, WCH-LinkE 2.18, `minichlink`): od zápisu `DMDATA0` s bitem 7 do potvrzení 1,5 až 4,4 ms, průměr 2,0 až 2,4 ms (100 vzorků na desku).
- **`DMDATA0/1`** (e2): zápis bajtu nebo půlslova se ztratí, platí jen zápis slova. `DMSTATUS_SENTINEL` čte 0. Na 0xE0000000 až 0xE00000BF je program, který tam nahrál programátor (`csrw dscratch0, a0` …).
- **`DBGMCU_CR`** (a5, d3, e3): drží všech 32 bitů, reset ho nemění, programátor ho při připojení nastaví na 0x300.
- **Co běží, když programátor drží jádro** (E4, P21): **nezměřeno**, viz níž.

## Co emulátor nedělá

- **Zápis do kódu těsně před ním** (a4, P22 a): emulátor provede novou instrukci a ohlásí `W-SMC`.
- **Čtení bez registru** vrací v emulátoru 0, na čipu poslední hodnotu na sběrnici (0x30000000 a výš, rámec HPE pod SRAM). Program ladicího modulu na 0xE0000000, tovární data před `ESIG` a opakování registrů SysTicku po 256 B emulátor nemá.
- **Bootloader** v systémové flash emulátor nemá (čte 0xFF, skok tam je nelegální instrukce); registry po zapnutí proto losuje (A-027), ne zbytky bootloaderu.
- **Kód mimo flash a SRAM** emulátor dekóduje bez vedlejších účinků čtení (`Bus.peek`) a časuje ho jako SRAM; hlásí `W-FETCH`.
- **HPE s nezarovnaným `sp`:** emulátor registry vrátí správně a ohlásí `W-HPE-SP`.
- **Tail-chaining s HPE:** emulátor vrátí všechny registry dřív, než vstoupí do další obsluhy (c7.1).
- **Počty taktů a instrukcí** (přerušení po zapnutí `MIE` o dvě instrukce později, instrukce za `SYSRESET`, posun žádostí o takt) jsou věc modelu časování a čekají na jeho revizi (`docs/ukoly/U2A-nalezy.md`, „Vrátit se při změně časování“). Pořadí podle P20 (a) emulátor přebírá: po zápisu `IRER` nebo prahu ještě vezme přerušení, jehož žádost už byla na cestě (`irq.pend.delay` taktů).
- **`ebreak` v profilu `dev`** zastaví desku (ZADANI.md §5.9, záměr); čip vyvolá výjimku 3.
- **Zastavené jádro:** v emulátoru stojí celá deska (A-011, P21 a).

## Co se neměřilo

- **Co běží při zastaveném jádře (E4).** `minichlink` 2.18 umí jádro zastavit a rozběhnout bez restartu (`-kr`, `-e`, za `-h`, které nechá programátor připravený), ověřeno s `printf_probe`. S měřicím firmwarem (`firmware/probe_core_e4`, čítače SysTick, TIM1, TIM2, DMA a watchdogy) ale zastavení čip **restartovalo** nebo ho nechalo stát, a výsledky obou desek si odporují (`calibration/2026-12-18/probe-core-e4-*.log`): s `DBGMCU_CR` 0, 0x33 i 0x3300 a na desce B i s 0x300 skončila sekunda zastavení resetem od IWDG nebo WWDG, na desce A s 0x300 jádro zůstalo stát bez resetu. Podle P21 se dál nehledalo; význam bitů `DBGMCU_CR` zůstává podle RM V1.9 (`docs/PROGRAMATOR.md`).
- NMI během lockupu bez `LKUPEN` (NMI nejde vyvolat zvenčí, hodinová kontrola `CSS` potřebuje HSE).
- Reset přes NRST (PD7) a option bytes (zakázáno). `LDOTRIM` a bit 15 `EXTEN_CTR` (zakázáno).
- Kanály VTF ve spánku, `SLEEPONEXIT` s výjimkou; reset uprostřed vstupu do obsluhy.
- CH32V00x (není čip).
