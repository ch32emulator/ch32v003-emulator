# Analýza k Q-024: úprava modelu časování podle měření z 2026-12-12

Podklad pro rozhodnutí zadavatele podle ZADANI.md §5.11.4 (rozšíření struktury jen se souhlasem). Sepsáno 2026-12-13 z protokolů v `calibration/2026-12-12/` (dva kusy, po dvou bězích, shodné hodnoty) a z předpovědi emulátoru s dodávanou tabulkou (`packages/core/test/vectors/emulator-protocol*.log`). Takty jsou na instrukci, `u = (T64 − T8) / 56`, není-li uvedeno jinak.

Konfigurace: `R` = kód v SRAM, `F1` = kód ve flash s `LATENCY` = 1 (48 i 24 MHz dávají totéž), `F0` = flash s `LATENCY` = 0 (24 MHz).

## Shrnutí

Rozdíly mezi čipem a emulátorem vysvětluje **pět jevů**. Žádný z nich nepotřebuje obecný vyhodnocovač podmínek ani nic, co by zpomalilo horkou smyčku víc než o jedno porovnání u load a store:

| # | Jev | Druh úpravy | Nové parametry |
|---|---|---|---|
| J1 | Každý provedený skok a `fence` začíná nový proud fetch, i když cíl leží hned za ním | oprava struktury (bez nových čísel) | žádné |
| J2 | Datový přístup na stejné sběrnici, ze které se bere kód, zdrží fetch | nový pevný rozměr „stejná oblast jako kód“ | 4 (+1 pro V2C) |
| J3 | Fetch obsluhy přerušení běží souběžně se vstupem, HPE souběžně se čtením tabulky | změna struktury vstupu | 0 (`irq.entry.flash` zaniká) |
| J4 | Přerušení vyvolané zápisem se vezme až po další instrukci | nový parametr | 1 |
| J5 | DMA zdržuje CPU jen při přístupu na společnou sběrnici | změna významu `dma.cpu.stall` | 0 |

Čistě datové opravy, které jdou s tím: `data.apb.load` 2 → 1 (čtení GPIO: čip 2, emulátor 3), `dma.transfer` 2 → 6 a hodnoty odvozené znovu podle nových vzorců (níže).

**Rozptyl latence podle rozpracované instrukce je malý** (`IRQ.PHASE.*` 12–14, `IRQ.TICK.RUN` 12–14): závislost na předchozí instrukci, které se zadání obávalo (§5.11.3), se nemodeluje; stačí `tolerance` 1 u parametrů vstupu do přerušení.

## J1: skok na následující instrukci a `fence`

| Případ | R | F1 | F0 | Emulátor (všude) |
|---|---|---|---|---|
| `BRANCH.T.C32`, `.C16`, `JAL.C32`, `.C16` | 3 | 4 | 3 | 2 |
| `FENCE.C32` | 3 | 4 | 3 | 1 (R, F0) / 2 (F1) |
| `JALR.PAIR.C32` (`auipc` + `jalr`) | – | 6 | 4 | 4 / 3 |

**Příčina:** kalibrační bloky skáčou na **bezprostředně následující** instrukci (`beq x0,x0,.+4`). Model pozná přesměrování jen podle toho, že další PC nenavazuje (`timing/model.ts`, `fetchStart`: `off !== fs[FS.SEQ_OFF]`), takže tyto skoky bere jako sekvenční běh a čekání na první slovo cíle vynechá. Čip vyprázdní frontu vždy. `fence` se na čipu chová stejně (po něm se znovu načte následující instrukce).

**Návrh:** provedený skok, `jal`, `jalr`, `mret` a `fence` vždy začnou nový proud fetch. Pak `takty = exec (1) + ctrl.flush (1) + čas slova cíle`: R 1 + 1 + 1 = 3, F1 1 + 1 + 2 = 4, F0 3; `JALR.PAIR` F1 2 + 4 = 6, F0 1 + 3 = 4. **Sedí všechny řádky skoků a `fence` ve všech šesti konfiguracích, se stávajícími hodnotami** `ctrl.flush` = 1 a `exec.fence.c32` = 1.

**Dopad na běžný firmware:** malý. Smyčky skáčou zpět, tedy na nesouvislou adresu, a model je už dnes počítá správně (3 / 4 takty). Mění se jen skoky „přes nic“ a `fence`.

**Import:** dnešní vzorec `ctrl.flush = u(BRANCH.T) − u(BRANCH.NT)` (dává 2) se změní na `u(BRANCH.T) − u(BRANCH.NT) − fetch.<oblast>.word`, se stejným výsledkem ve všech šesti konfiguracích. Pro `exec.fence.c32` totéž.

**Doměřit (etapa 4):** skutečný zpětný skok smyčky (R, F1, F0) a skok na 32bitovou instrukci na adrese 4k + 2 ve flash (cíl zabírá dvě slova).

## J2: souběh datového přístupu a fetch na stejné sběrnici

| Případ | R | F1 | F0 | Emulátor R / F1 / F0 |
|---|---|---|---|---|
| `STORE.SRAM.W32` (`sw`, `sh`, `sb`) | 3 | 2 | 2 | 1 / 2 / 1 |
| `STORE.SRAM.W32.C16` (`c.sw`) | 2,5 | 2 | 2 | 1 / 1 / 1 |
| `LOAD.FLASH.W32` (`lw`, `lh`, `lb`) | 3 | 4 | 2 | 3 / 3 / 2 |
| `LOAD.FLASH.W32.C16` (`c.lw`) | 3 | 3,5 | 2 | 3 / 3 / 2 |
| `LOAD.SRAM.*` | 2 | 2 | 2 | 2 / 2 / 2 |
| návrat z přerušení (`IRQ.RET.DIRECT`), obsluha s `sw` do SRAM | 11 | 10 | – | 11 / 12 |

**Pravidlo, které sedí na všechny řádky:** instrukce, která přistupuje k datům ve **stejné oblasti, ze které se bere kód**, stojí navíc `c` taktů za každé slovo kódu, které sama začíná. 32bitová instrukce začíná slovo vždy (+c), komprimované začínají slovo každá druhá (+c/2 v průměru, proto 2,5 a 3,5).

| Oblast a druh | `c` | Kontrola |
|---|---|---|
| zápis do SRAM | 1 | R: 2 + 1 = 3, `c.sw` 2 + 0,5 = 2,5; F: 2 |
| čtení ze SRAM | 0 | 2 všude |
| čtení z flash, `LATENCY` = 1 | 1 | F1: 3 + 1 = 4, `c.lw` 3,5; R: 3 |
| čtení z flash, `LATENCY` = 0 | 0 | F0: 2 všude |

Základní ceny se tím mění na `data.sram.store` = 1 (dnes 0), `data.flash.load.l1` = 2, `.l0` = 1, `data.sram.load` = 1 (beze změny).

**Návrh:** nový pevný rozměr datového přístupu „data ve stejné oblasti jako kód“ (§5.11.1: rozměry jsou pevné v kódu) s parametry `data.sram.load.same`, `data.sram.store.same`, `data.flash.load.same.l0`, `data.flash.load.same.l1`; pro tabulku V2C navíc `data.flash.load.same.l2` (odhad). Oblast kódu je známá při dekódování (cache flash a SRAM jsou oddělené), příznak „instrukce začíná slovo“ také; za běhu přibude jen porovnání oblasti dat s oblastí kódu u load a store.

**Co měření nerozhodlo** (proto doměřit v etapě 4, než se to naprogramuje):
1. Jestli zdržení patří instrukci, nebo sběrnici: smíšená sekvence `sw` + několik ALU ze SRAM (pokud zdržení „zmizí“ za ALU instrukcemi, jde o obsazení sběrnice a model se udělá přes posun příchodu slova v `fetchStart`, ne přičtením k instrukci).
2. `sw` do SRAM z flash s `LATENCY` = 1 hned po skoku (studený proud).

## J3: vstup do přerušení a HPE

| Případ (`IRQ.SW.*`, vstup) | Čip | Emulátor |
|---|---|---|
| `DIRECT.RAM`, `DIRECT.FLASH`, `VTF.RAM`, `VTF.FLASH` | 10 | 12 / 18 / 12 / 18 |
| `TABLE_ABS.FLASH` | 14 | 20 |
| `TABLE_INSN.FLASH` | 14 | 22 |
| `DIRECT.FLASH.HPE` | 18 | 19 |
| `TABLE_ABS.FLASH.HPE` | 18 | 21 |
| `DIRECT.RAM.HPE` | 19 | 13 |
| `IRQ.EXTI.TABLE_ABS.FLASH` | 16 | 20 |
| Návrat `IRQ.RET.*` bez HPE / s HPE | 10–11 / 18 | 11–12 / 12–13 |

**Pozorování:**
- Vstup **nezávisí na oblasti obsluhy** (flash 10 = SRAM 10). Import proto dnes vyvozuje `irq.entry.flash` = −1 (záporné → nesoulad struktury). Fetch první instrukce obsluhy tedy na čipu běží souběžně s uložením stavu a čtením vektoru a v době vstupu se schová.
- `TABLE_INSN` = vstup 10 + skok `j obsluha` ve flash 4 = 14. To potvrzuje J1 (cena skoku ve flash).
- HPE stojí +8 u přímého vstupu, ale jen +4 u tabulky adres: **ukládání registrů běží souběžně se čtením vektoru** (8 > 4, takže vychází stejně 18).
- S HPE a obsluhou v SRAM +1 (19): ukládání do zásobníku obsadí SRAM, fetch obsluhy ze SRAM musí počkat. Je to pravidlo J2 pro vstup do přerušení.
- Návrat s HPE: +8 (`irq.hpe.pop` 8) bez ohledu na oblast. Návrat bez HPE: flash 10, SRAM 11; rozdíl je zápis `sw` v obsluze ze SRAM (J2).

**Návrh struktury vstupu:**
```
vstup = irq.entry.base + max(irq.entry.vector.abs (jen tabulka adres), irq.hpe.push (jen HPE))
první instrukce obsluhy začne v max(konec vstupu, příchod jejích slov)
  slova obsluhy se žádají už v okamžiku přijetí přerušení (souběžně se vstupem),
  ale je-li obsluha v SRAM a HPE zapnuté, až po uložení registrů (sběrnice SRAM je obsazená)
návrat = exec.mret + ctrl.flush + irq.hpe.pop (s HPE) + fetch cíle (J1)
```
Parametr `irq.entry.flash` zaniká (zvýší se verze formátu tabulky). Očekávané hodnoty: `irq.entry.vector.abs` 4, `irq.hpe.push` 8, `irq.hpe.pop` 8, `irq.entry.base` a `exec.mret` se dopočítají tak, aby přesně sedělo všech 22 řádků `IRQ.SW.*`, `IRQ.RET.*`, `IRQ.EXTI.*` (předpoklad, ověří validační test).

**Doměřit (etapa 4):** obsluha ve flash, jejíž první instrukce je 32bitová na adrese 4k + 2 (dvě slova; zjistí, jestli se fetch obsluhy opravdu celý schová); tabulka adres s HPE a obsluhou v SRAM.

## J4: přerušení vyvolané zápisem se vezme o instrukci později

`SYNC.NOPS.SW`: čip 1, emulátor 0 (mezi zápisem do `PFIC_IPSR` a vstupem proběhne ještě jeden `nop`); `SYNC.NOPS.EXTI`: čip 2, emulátor 0. `firmware/hpe_test` to ukázal také (jedno pořadí obsluh o instrukci později).

**Návrh:** parametr `irq.pend.delay`: o kolik později se žádost vyvolaná zápisem na sběrnici (PFIC, EXTI `SWIEVR`) stane viditelnou pro jádro. **Měření zatím nerozlišuje, jestli jde o takty, nebo o instrukce.** Doměřit: za spouštěcím zápisem místo `nop` pomalou instrukci (čtení z flash, 4 takty). Pokud se přerušení vezme před ní, jde o takty.

Pravděpodobně vysvětlí i to, proč okno zaseknutí při usínání (`W-SLEEP-HANG`, A-037) začíná v emulátoru o 3 takty později než na čipu. Ověří se po implementaci testem `sleep-chip.test.ts`.

Mění stav čipu (zpožděná žádost), a proto i verzi formátu snímků a relací.

## J5: DMA

- Jeden přenos paměť → paměť trvá **6 taktů** (bajt, půlslovo i slovo stejně; `DMA.M2M.*`: 63, 207, 399 pro N = 8, 32, 64). Emulátor 2. Datová oprava `dma.transfer` = 6; **import etapu 3 dnes neodvozuje**, to je třeba doplnit.
- Smyčka ALU instrukcí ve flash vedle běžícího přenosu SRAM → SRAM: **beze změny** (1202 / 1201). Emulátor ji zpomalí o 66 %: zdržení dnes dostává každá instrukce.

**Návrh:** `dma.cpu.stall` platí jen pro přístupy CPU do SRAM (data i fetch kódu ze SRAM) během přenosu. Hodnota je zatím neznámá a zůstává odhadem, dokud ji neurčí etapa 3 rozšířená o dvě smyčky: kód v SRAM a kód ve flash se čtením SRAM. Mění stav jen tím, že se ptá na oblast, verzi formátu nemění.

## Dopad

- **Rychlost:** J1 je příznak v dekódovaném záznamu, J3, J4 a J5 leží mimo horkou smyčku. J2 přidá u load a store jedno porovnání. Očekávám zpomalení kalibrovaného modelu do 3 %, ověří `bench` (`BENCHMARKS.md`). Pokud by vyšlo víc, zastavím se a ozvu.
- **Formáty:** tabulka časování: nová verze formátu (nové parametry, `irq.entry.flash` zaniká; `ch32v00x.timing.json` se upraví stejně, hodnoty V2C zůstanou odhady převzaté z V2A). Snímky a relace: nová verze kvůli J4; starší soubory se odmítnou srozumitelnou chybou (ZADANI.md §1.2 bod 6).
- **Testy:** testy, které časování odvozují z tabulky, se přepočítají samy. Test fitu na zveřejněné latence EXTI (`interrupts-firmware.test.ts`, A-038) se nahradí porovnáním s vlastním měřením, které je přesnější než README ch32fun.
- **Validační test:** po úpravě se protokoly přesunou z `calibration/2026-12-12/` do `calibration/` a `calibration-emulator.test.ts` je musí splnit (deterministické řádky přesně, ostatní v toleranci).

## Doporučení

1. **Schválit J1–J5 jako jedno rozšíření** (jedno zvýšení verzí formátů, jedno přeměření). Body „doměřit“ se změří **předem** v etapě 4 na obou deskách, aby se struktura programovala jen jednou.
2. J1 a datové opravy (`data.apb.load`, `dma.transfer`) jsou nezávislé na doměření a mohou jít první.
3. Bez souhlasu se nic z J1–J5 neprogramuje. Do té doby se dělá jen etapa 4 firmwaru a úpravy importu, které model nemění.
