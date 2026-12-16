# RCC, hodiny, SysTick a MCO (podle čipu, M16)

`packages/core/src/peripherals/rcc.ts`, `systick.ts`, `mco.ts`, `lsi.ts`, `exten.ts`; zastavení hodin `Machine.stopClock`; TRM kap. 3, 6.5.4 a 17; předpoklady A-028, A-031, A-032, A-047 (`docs/ASSUMPTIONS.md`), rozpory s TRM Q-034.

Změřeno 2026-12-16 na deskách A i B, na každé dva běhy (`firmware/probe_rcc_a`, `probe_rcc_b`, záznamy `calibration/2026-12-16/probe-rcc-*.log`); emulátor se tím řídí (`packages/core/test/rcc-chip.test.ts`). V závorce je jméno případu sondy (a, b = která sonda). „Takt“ je takt HCLK.

**CH32V00x není změřený** a chová se v emulátoru dál postaru: varianta `v00x` periferií RCC, SysTick, EXTEN a DMA v popisu čipu. Nic z toho, co je níž, pro něj neplatí.

Krystal na deskách není. Hodiny pro HSE dával TIM1 CH2 téhož čipu na PA1 = OSC_IN, bez drátu (rozhodnutí P10 a): HSE si je z pinu přečte s `HSEBYP` i bez něj.

## Registry RCC a reset

- Po softwarovém resetu, přes `PFIC_CFGR` i `PFIC_SCTLR` stejně (a `reset.*`): `CTLR` 0x83 a `HSICAL`, `CFGR0` 0x20, `AHBPCENR` **4** (TRM 0x14), `EXTEN_CTR` **0x40** (TRM 0xA00), ostatní 0. `HSIRDYF` po resetu nestojí.
- **SysTick reset nevynuluje celý:** `CTLR` a `SR` ano, **`CNT` a `CMP` si nechají hodnotu** (a `reset.cnt`). Po zapnutí jsou náhodné (a `val.first`), v emulátoru podle `ramInit`.
- `RMVF` zůstane 1, dokud ho program nevynuluje nebo nepřijde reset; novým příznakům resetu nebrání (a `rmvf*`).
- Bity podle TRM, navíc `CFGR0` 10:8; ty nic nedělají (a `hold.*`, `ppre`). Zápis bajtu nebo půlslova změní jen svou část (a `w.*`), jinak než u GPIO.
- **`SRAMEN` = 0 nedělá nic**, za běhu ani ve spánku (a `sramen.*`).
- **DMA ve spánku stojí** (a `sramen.sleep`): dokud jádro spí (`wfi` i WFE), DMA nic nepřenese, ať čte SRAM, nebo flash, ať zapisuje do periferie, nebo z ní. Z 21 žádostí časovače za 2 ms zbyla po probuzení jedna. Časovač přitom běží dál. TRM 2.3 říká, že ve spánku běží všechny periferie. Emulátor hlásí `W-DMA-SLEEP`.
- **`EXTEN_CTR`** drží jen bity zesilovače (18:16), `LKUPEN` a podle TRM `LDOTRIM` (nezkoušeno). **Bit 15 TRM nezná:** jednou zapsaná 1 přežije každý reset až do vypnutí napájení a bity zesilovače pak nejdou zapsat. Emulátor hlásí `W-EXTEN`. Sonda ho už nepíše; doklad je `calibration/2026-12-16/probe-rcc-exten15.log`.

## Co hodiny zastaví a co ne

- **Samotný `SW`, `HSION`, `PLLON` ani `PLLSRC` čip nezastaví.** Vypnutí používaného zdroje i změna `PLLSRC` při zapnutém PLL se ignorují, bit se čte postaru (a `off.*`, `pllsrc.*`).
- **`SW` na nepřipravený zdroj čeká:** `SWS` zůstane a čip běží dál ze starého zdroje. Jakmile je nový zdroj připravený, přepne se sám, i když se zapne až později (a `sw.early`, `sw.never`). `SW` = 11 se ignoruje, `SW` zůstane, jak byl (a `sw.3*`).
- **`RCC_APB1PRSTR.PWRRST` zastaví hodiny celého čipu** (a `pwrrst.*`), ať běží z PLL, nebo z HSI, s hodinami PWR i bez nich. Přežije ho jen zápis 1 a hned za ním 0 bez jediné instrukce mezi tím. Běžný „reset periferie“ PWR tedy čip zasekne.
- **HSE, které ztratí hodiny, když z něj běží SYSCLK** přímo nebo přes PLL, zastaví čip. Stejně dopadne `SW` na HSE, které má `HSERDY` = 1, ale hodiny už ne (b `hse.sys*`).
- Zastavený čip probudí jen reset: IWDG (má vlastní LSI), NRST, vypnutí napájení. **Emulátor dělá totéž** (P12 a): jádro spí, události periferií se zahodí, výstupy drží úroveň, SysTick stojí, běží jen IWDG; varování `W-RCC-STOP` jmenuje příčinu.

## Náběhy a kmitočty

| Co | Čip | Emulátor |
|---|---|---|
| PLL: od `PLLON` do `PLLRDY` | 5 taktů HSI (0,2 µs) a 2 takty HCLK navíc, vždy stejně (a `pll.on*`, 32 pokusů); kmitočet je správný hned (a `val.pll.settle`) | 200 ns a 2 takty |
| PLL vypnutý a hned zapnutý | `PLLRDY` zmizí hned, náběh stejný (a `pll.off*`) | totéž |
| LSI: od `LSION` do `LSIRDY` | 20,6 µs (A), 19,8 µs (B), vždy stejně, asi 2,4 periody LSI (a `val.lsi.on`); datasheet má 80 µs | 20,2 µs |
| `LSIRDY` po vypnutí | zmizí hned (a `val.lsi.off`); TRM má 3 takty LSI | hned |
| HSE: od `HSEON` do `HSERDY` | **24 576 taktů HSI = 1,024 ms** od prvních hodin, ať mají 1, nebo 12 MHz, s `HSEBYP` i bez (b `val.hse.up*`); po výpadku počítá znovu; TRM má pro bypass 6 taktů HSE | totéž; krystal navíc náběh podle `clock.hseStartupNs` |
| `HSERDY` po vypnutí | zmizí hned (b `hse.off.trace`) | hned |
| `HSITRIM` | 57 až 66 kHz na krok, krajní hodnoty −3,9 až −4,4 % a +3,5 až +4,1 %, na desce B jednou klesne (30 proti 29); platí hned (a `val.trim*`) | 60 kHz na krok, hned |
| `SWS` po zápisu `SW` | první čtení hned za zápisem ukáže starý zdroj (a `sw.*.sws`) | totéž |
| přepnutí HSI → PLL → HSI | stojí asi 0,1 µs za dvojici (a `val.sw.cost.pair`) | nic; viz [ukoly/U2A-nalezy.md](ukoly/U2A-nalezy.md) |
| `HPRE` | 16 poměrů podle TRM, změna nestojí nic a časovače ani SysTick neposune (a `hpre.*`, `div.*`) | totéž |

**Skutečné kmitočty** (značky po 24 milionech taktů HSI proti hodinám počítače, 5 minut po zapnutí napájení, `calibration/2026-12-16/probe-rcc-clock-*.log`; nejistota asi 0,03 %):

| | Deska A | Deska B |
|---|---|---|
| HSI, první minuta | 23,977 MHz (−0,10 %) | 23,988 MHz (−0,05 %) |
| HSI, pátá minuta | 23,983 MHz (−0,07 %) | 23,985 MHz (−0,06 %) |
| LSI při HCLK 24 MHz | 117,9 kHz | 123,3 kHz |
| LSI při HCLK 48 MHz (a `val.pll.settle`) | 117,0 kHz | 122,7 kHz |

Za 5 minut se nezměnilo nic, co by měření rozlišilo. LSI je při menším HCLK asi o 0,5 až 1 % rychlejší (i a `val.hpre.awu`), nejspíš podle odběru čipu.

**LSI v emulátoru** má 128 kHz, jde nastavit u čipu (`clock.lsiHz`) a režim variací ho losuje v mezích datasheetu 100 až 150 kHz (P11 a). Platí pro IWDG, AWU i vstup TIM1 (`TIM1_IREMAP`). Watchdog nastavený příliš těsně se proto ukáže i v emulátoru.

## Přerušení RCC

- **Příznak připravenosti vznikne, jen když je v tu chvíli povolené jeho přerušení** (b `flag.ie`). Když se povolí později, nestane se nic, ani když zdroj běží.
- Maže ho jen jeho bit `xxRDYC`; zápis do příznaku ani `IE` = 0 ho nesmažou a sám se nevrátí (b `flag.clear`).
- Přerušení 19 je **úroveň**: obsluha, která příznak nesmaže, se volá znovu (b `flag.level`). Čekající přerušení zůstane čekat i po smazání příznaku (b `flag.pend`).

## HSE a CSS

- `HSEBYP` se dá změnit i při `HSEON` = 1 (b `hse.byp`); TRM to zakazuje.
- `HSEON` bez hodin: `HSERDY` zůstane 0, PA1 funguje jako GPIO. Bez `HSEBYP` je PA2 = OSC_OUT výstup oscilátoru a ukazuje obrácenou úroveň PA1 (b `hse.pins.*`); to emulátor nedělá.
- **`HSERDY` po ztrátě hodin zůstane 1**, když je CSS vypnutý (b `hse.gone`). Zapnutí `CSSON` potom ztrátu najde hned (b `css.late`).
- **CSS při SYSCLK z HSI** (b `css.hsi`, `css.pll`): `HSEON` a `HSERDY` se vynulují, PLL z HSE se vypne také, `CSSON` zůstane, NMI přijde za 1 až 2 µs (v emulátoru hned) a opakuje se, dokud `CSSF` stojí (b `css.keep`).
- **Brzda TIM1 se nekoná** (b `css.brake`): `MOE` ani `BIF` se po výpadku nezmění. TRM 3.3.6 ji slibuje.
- **CSS při SYSCLK z HSE** se na jedné desce ověřit nedá: hodiny, které dělá časovač, se zastaví spolu s HCLK a čip zůstane stát i s `CSSON` (b `css.sys-hse`, `css.sys-pll`). Jestli by výpadek skutečného krystalu dopadl lépe, nevíme. Emulátor se drží TRM (přepne na HSI), **neověřeno**; měření je v [ukoly/U3-dve-desky.md](ukoly/U3-dve-desky.md).

## SysTick

- **Jeden tik dělá všechno:** když tik najde `CNT` = `CMP`, nastaví `CNTIF` a `CNT` pokračuje od 0 (`STRE`), nebo o 1 dál. Perioda je tedy `CMP` + 1, i pro `CMP` = 0, a `CNTIF` je vidět o jeden tik později než shoda (b `stk.re*`, `stk.one3`, `div8.pairs`).
- Start s `CNT` = `CMP` (po resetu 0 a 0) nastaví příznak prvním tikem (b `stk.zero`, `stk.same5`). Ve stoje shoda nic nedělá (b `stk.stopped`). `CNT` nad `CMP` běží se `STRE` až do 2³² (b `stk.above.re`).
- **Zápis platí o takt později:** tik na konci taktu zápisu jde ještě podle starých hodnot (b `stk.stop`, `stk.stop-match`, `stk.cmp-to`). Zápis 0 do `SR` v taktu shody vyhraje a příznak nevznikne (b `stk.clear`).
- **Dělička /8 běží volně** a nenuluje ji nic (b `div8.*`). Po `STE` se první tik o 2 až 3 takty zpozdí.
- **Zápis bajtu a půlslova se ztratí** v celém SysTicku, čtení je v pořádku (b `stk.w.*`, `stk.r`). Emulátor hlásí `W-SYSTICK`.
- `CTLR` drží bity 0 až 3 a 31, počítání dolů čip nemá; ostatní adresy čtou 0 (b `stk.hold`).
- **Přerušení 12 je úroveň** (b `irq.*`): obsluha, která nesmaže `CNTIF`, se volá znovu; pozdější `STIE` přerušení vyvolá; `IPRR` při stojícím `CNTIF` nepomůže; po smazání `CNTIF` zůstane čekat. Smazání těsně před `mret` druhý vstup nevyvolá.

## MCO na PC4

- 100 SYSCLK (ne HCLK, b `mco.sysclk`), 101 HSI, 110 HSE, 111 PLL. Kmitá jen v režimu AF push-pull; hodiny portu ani AFIO k tomu nepotřebuje (b `mco.mode`, `mco.clocks`).
- **Vybraný zdroj, který neběží, drží pin v 0;** kódy 000 až 011 pin pustí (b `mco.code`, `mco.off`).
- **„PLL“ je zdvojovač:** na výstupu nejsou hodiny se střídou 50 %, ale krátké pulzy na hranách vstupu, kratší než 42 ns (b `mco.shape.*`). Proto je připravený hned a s vstupem hned zmizí (b `val.pll.dead-hse`). Emulátor dává obdélník dvojnásobného kmitočtu.
- Přepnutí zdroje platí hned, bez čekání na hranu (b `mco.on.*`, `mco.off.*`). Fáze HSE na MCO je proti PA1 bez `HSEBYP` obrácená.

## Co se neměřilo

- Krystal, jeho náběh a výpadek za běhu (není); přepnutí z HSE na HSI přes CSS (viz výš).
- Kmitočet MCO stejný nebo vyšší než HCLK: zjištěno jen, že kmitá.
- `LDOTRIM`, `LKUPEN` a bity `EXTEN_CTR` 8 až 11; kmitočty nad 48 MHz; `LATENCY` = 0 nad 24 MHz.
- `HSIRDYF` a náběh HSI: HSI se nedá vypnout, dokud z něj čip běží.
- DMA ve spánku bez připojeného programátoru; reset od watchdogů a ze standby (bod 7 pořadí), `LKUPEN` a SysTick v ladění (bod 8).
