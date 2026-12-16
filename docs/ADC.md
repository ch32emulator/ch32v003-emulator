# ADC, DMA a analogový zdroj (M12, ADC podle čipu M16)

`packages/core/src/peripherals/adc.ts` (CH32V003), `adc-v00x.ts` (CH32V00x, neměřeno), `pinwatch.ts`, `opa.ts`, `dma.ts`, `components/analog.ts`; TRM kap. 8 (DMA), 9 (ADC), 17 (OPA); předpoklady A-024, A-026, A-057 (`docs/ASSUMPTIONS.md`), rozpory s TRM Q-032.

## Analogový zdroj

Součástka `analog` (`board.json`): `{ "id": "pot", "type": "analog", "volts": 1.65, "min": 0, "max": 3.3, "steps": [{ "tNs": 1000000, "volts": 3.3 }] }`, vývod `out`. Dává síti **napětí** (`NetSet.analogVolts`); číslicovou úroveň sítě nemění (je ve vysoké impedanci). Hodnota se mění seznamem kroků v čase desky a z UI **posuvníkem** přes deník vstupů (`Board.setAnalog`, zpráva `setAnalog`): změna dostane nejbližší hranici dávky jako čas (§6.6), takže je deterministická a stejná pro oba plánovače (čip nikdy nečte napětí času za koncem dávky). Čip má v konfiguraci `vdd` (1,8–5,5 V, výchozí 3,3 V): reference ADC. Síť bez analogového zdroje se čte jako 0 V nebo VDD podle logické úrovně.

## Co dělá ADC čipu CH32V003

Změřeno 2026-12-16 na deskách A i B, na každé dva běhy (`firmware/probe_adc_a`, `probe_adc_b`, záznamy `calibration/2026-12-16/probe-adc-*.log`); emulátor se tím řídí (`packages/core/test/adc-chip.test.ts`). V závorce je jméno případu sondy (a, b = která sonda). „Takt“ je takt HCLK, `D` je dělička `ADCPRE` (2 až 128).

### Čas

- **Všechno se děje na hranách ADCCLK**, které běží volně a se zápisy do ADC nesouvisejí (a `time.phase`). Start počká na nejbližší hranu `S`, proto se čas do `EOC` liší až o `D − 1` taktů podle toho, kam zápis padne. Fázi posune jen změna `ADCPRE`. V emulátoru leží hrany na násobcích `D` od zapnutí.
- Převod obsadí převodník na `(vzorkování + 11) · D` taktů, další převod skupiny naváže hned (a `cont`, `scan`).
- Napětí se bere na `S + (vzorkování + 1) · D` (a `sample.fall`).
- `STRT` přijde takt ADCCLK po `S`, `RDATAR` takt ADCCLK po konci převodu a `EOC` o 2 takty HCLK později (a `start.sr`, `time.data`, `time.smp`). Nejkratší převod s `ADCPRE` = /2 tak má `EOC` 34 taktů po zápisu, /4 64 taktů, /8 124 taktů.
- Po `ADON` čip na nic nečeká: převod spuštěný hned dá `EOC` ve stejné době a plný rozsah správně (a `tstab`, `val.tstab`). Dobu `tSTAB` z datasheetu si firmware musí hlídat sám.
- `SAMPTRx` změněný během převodu platí hned, počítá se od startu převodu (a `mid.samptr2`).
- Změnu `ADCPRE` během převodu emulátor použije až od dalšího převodu. Na čipu působí hned a při zmenšení děličky se navíc ztratí asi 70 taktů (a `val.adcpre-late`); nemodeluje se.

### Start a skupiny

- `SWSTART` spustí převod jen s `EXTSEL` = 111, `EXTTRIG` není potřeba. Bit se čte jako 1, dokud převod nezačne; s jiným `EXTSEL` nebo bez `ADON` zůstane nastavený (a `start.c2`, `start.c2-extsel0`, `start.before-adon`).
- Zápis `ADON` = 1 do zapnutého ADC beze změny jiného bitu spustí regulární skupinu **vždy**, i s vybranou a povolenou vnější spouští (a `start.extsel`). Je o takt pomalejší než `SWSTART`.
- Start skupiny, která právě běží, se ztratí, platí to i pro spouště (a `again.*`, b `pin.again`, `inj.again`).
- **`EOC` přijde až na konci skupiny**, ne po každém převodu (a `scan.2`, `disc.eoc`), bez `SCAN` po každém. Přijde i s `JEOC` (b `inj.time`). Maže ho čtení `RDATAR` v libovolné šířce, čtení `IDATARx` ne (a `eoc.clear`). Žádost o DMA přijde po každém regulárním převodu.
- **Zápis do kteréhokoli `RSQRx`**, i stejné hodnoty, běžící převod zahodí a skupina začne znovu od začátku (a `mid.rsqr*`, `scan.rsqr*`). `ISQR`, `CTLR1` a prahy běžící převod neruší.
- Bez `SCAN` se převede jen první kanál. `DISCEN` a `JDISCEN` ale projdou celou sekvenci po částech i bez `SCAN`; `DISCNUM` platí jen pro regulární skupinu, vložená jde vždy po jednom kanálu (a `disc.*`, b `jdisc.*`). `DISCEN` s `CONT` udělá jednu část a skončí.
- `CONT` a `SCAN` se dají vypnout za běhu: `CONT` nechá skupinu doběhnout, vypnutý `SCAN` ji ukončí po běžícím převodu; s `CONT` pak opakuje kanál, u kterého skončil (a `cont.scan-off`).
- **Vložený start běžící regulární převod zahodí**, převede vloženou skupinu a regulární převod zopakuje celý; výsledky a pořadí regulární skupiny se nezmění (b `inj.in-regular`, `inj.in-scan`). Regulární start během vložené skupiny se provede po ní.
- `CONT` opakuje i vloženou skupinu, když na převodník nečeká regulární (b `inj.cont`, `inj.cont-both`). Příklad `adc_injection` na to spoléhá.
- S `JL` < 3 začíná vložená skupina na `JSQ(4 − JL)`, výsledky jdou od `IDATAR1` a odečítá se `IOFR` téhož čísla jako `IDATAR` (b `inj.scan`, `inj.offset`).
- `JAUTO` přidá vloženou skupinu po regulární. Mezi skupinami je pauza 1 ADCCLK, s `ADCPRE` = /2 dva (b `jauto.gap`); při vloženém startu bez `JAUTO` pauza není. `DISCEN` se s `JAUTO` neuplatní.

### Spouště

- `EXTSEL` a `JEXTSEL` vybírají jeden signál a skupinu spustí jeho **náběžná hrana**, když je nastavený `EXTTRIG` / `JEXTTRIG`. Hranou je i výběr signálu, který už je nahoře (b `pin.high-enable`); samotné povolení `EXTTRIG` nebo `ADON` hranou není.
- Signál kanálu časovače je jeho **výstup** po polaritě, `CCxE` a u TIM1 `MOE`. Bez nich ADC nic nespustí, záchyt také ne. PWM režim 2 spouští při shodě, PWM režim 1 na začátku periody (b `trig.modes`, `trig.output-times`, `trig.capture`). Zpoždění není žádné, `TRGO` je o takt později (b `trig.time`).
- Spoušť z pinu nepotřebuje EXTI ani zvláštní režim pinu, stačí pulz 2 taktů (b `pin.*`):

| Skupina | bit `AFIO_PCFR1` | 0 | 1 |
|---|---|---|---|
| regulární (`EXTSEL` = 110) | 18 (`ADC_ETRGREG_RM`) | PD3 | PC2 (změřeno jen slabým pullem: spouští) |
| vložená (`JEXTSEL` = 110) | 17 (`ADC_ETRGINJ_RM`) | PD1 (odvozeno: spouštěl ji provoz na SWIO) | PA2 |

- `DLYR` zdrží spoušť jedné skupiny (`DLYSRC`) o `DLYVLU` taktů ADCCLK; další hrana během zpoždění se ztratí. Zdrží i `JSWSTART`, `SWSTART` a `ADON` ne (b `delay.*`).

### Hodnoty a kalibrace

- Emulátor převádí **ideálně**: `round(V / VDD · 1023)`, bez šumu (rozhodnutí P5 a). Zarovnání vlevo je `<< 6`, u vložených `<< 5` se znaménkem v bitu 15; `ALIGN` platí při čtení, ne při převodu (a `mid.align`, b `inj.align`).
- `RSTCAL` se čte jako 0 hned. `CAL` trvá dva převody s nejkratším vzorkováním, tedy 29 ADCCLK bez ohledu na `SAMPTRx`, a v `RDATAR` nechá kód Vcal (a `cal.*`).
- **Kalibrace změří Vcal a rozdíl proti očekávané hodnotě odečítá od všech dalších výsledků.** Očekává 1/4, 2/4, 3/4 a 4/4 VDD pro `CALVOL` 00 až 11, záporný rozdíl nepoužije, dno je 0 a kód 1023 zůstává. Platí do další kalibrace nebo resetu ADC, `RSTCAL` ani `ADON` ji nezruší (a `val.calvol`).
- **Past:** `CALVOL` je po resetu 01, ale obyčejný zápis `CTLR1` (např. `CTLR1 = ADC_SCAN`) ho vynuluje. Kalibrace s 00 pak sníží **všechny** výsledky asi o 100 kódů (0,3 V). Dělá to i příklad `adc_injection` z ch32fun. Emulátor to udělá také a ohlásí `W-ADC`.
- Kanál 8 = Vref 1,2 V, kanál 9 = Vcal. Kanály 10 až 15 nejsou připojené (emulátor dává polovinu VDD), 16 až 31 jsou znovu 0 až 15 (a `val.none`).
- Hlídač porovnává kalibrovaný kód před odečtením `IOFRx` a před zarovnáním, ostře (> `WDHTR`, < `WDLTR`), s prahy platnými na konci převodu. **`AWD` není trvalý:** každý hlídaný převod ho nastaví, nebo smaže. Přerušení hlídače sken nezastaví (b `awd.*`).
- Registry: `WDHTR` je po resetu 0x3FF, `CTLR1` 0x02000000; zápis bajtu nebo půlslova se rozkopíruje do celého registru; bez hodin se zápisy ztrácejí, čtení vrací naposled přečtenou hodnotu a převod stojí (a `regs.*`, `clock-off`).

### Co emulátor o skutečném převodníku neříká

| | deska A (`e8f1abcd`) | deska B (`db0dabcd`) | ideál |
|---|---|---|---|
| 0 V bez kalibrace / po ní | 2 až 4 / 0 | 0 (výjimečně 1) / 0 | 0 |
| VDD | 1023 | 1023 | 1023 |
| Vref bez kalibrace / po ní | 378 / 375 | 372 / 372 | 372 |
| Vcal 2/4 | 514 / 511 | 511 / 511 | 512 |
| Vcal 3/4 | 771 / 767 | 766 / 766 | 767 |
| Vcal s `CALVOL` = 00 | 360 | 357 | 358 (0,35 VDD) |

- Rozptyl jednoho vstupu je v 256 převodech nejvýš 3 kódy, stejně při ADCCLK 6, 12 i 24 MHz. Vref po kalibraci při 24 MHz na desce B klesl na 369.
- **Krátké vzorkování a vysoká napětí:** vzorkovací kondenzátor se z výstupu GPIO na 0 vybije za několik taktů, ale na VDD se nabíjí asi 0,4 µs (a `val.sample.rise`). Nejkratší vzorkování při 24 MHz (0,125 µs) na přepnutí z 0 na VDD nestačí, výsledek vyjde hluboko pod 1023.
- **Slabý zdroj si pamatuje předchozí kanál:** se slabým pullem a 3 takty při 6 MHz vyšlo místo 1023 jen 776 a místo 0 ještě 230; od 30 taktů je to v pořádku (a `val.charge`).
- Plovoucí pin drží náboj, v emulátoru čte 0 (a `val.mode`).

## OPA jako komparátor (CH32V003)

Zesilovač budí PD4 v každém vstupním režimu pinu, i s pullem (b `opa.adc.*`): výstup vidí ADC (kanál 7), `INDR`, EXTI i vstupy časovačů. Výjimkou je **analogový režim**, v něm `INDR` čte 0 a časovač hrany nepočítá (b `opa.tim2`). Emulátor má ideální komparátor: nad polovinou VDD je výstup 1. Na čipu o stejných napětích rozhoduje ofset kusu (deska A dává 1, deska B při 0 V 0) a výstup přejde za 0,4 µs nahoru a 0,9 µs dolů; obojí se nemodeluje. Digitální vstupy se sledují po hranách, změna analogového zdroje se na výstupu projeví na začátku dalšího běhu čipu (A-057).

## Lookahead ADC

ADC vzorkuje síť ve vlastních událostech, takže sám nic neomezuje. Citlivým vstupem je pin spouště (když je vybraný) a vstupy zapnutého zesilovače, oboje sleduje `PinWatch` stejně jako EXTI. **Omezení:** čtení **digitální** úrovně sítě buzené jiným čipem (bez analogového zdroje) potřebuje platnou historii toho čipu; jako u DMA čtení `INDR` se použije historie, která tam je (A-026), takže pro automatické testy kauzální = lockstep používej analogový zdroj (vzor `test/adc-multi.test.ts`).

## DMA1

7 kanálů, paměť ↔ periferie, mem→mem, kruhový režim, priority, příznaky `HTIF`/`TCIF`/`TEIF`, přerušení (úrovňové), požadavky podle TRM tab. 8-2: ADC (kanál 1), SPI1 (2, 3, v M13), USART1 TX (4) a RX (5) úrovní `TXE`/`RXNE`, I2C1 (6, 7, v M13), TIM1 (CC1 → 2, CC2 → 3, CC3 → 6, CC4/COM/TRIG → 4, UP → 5), TIM2 (CC3 → 1, UP → 2, CC1 → 5, CC2/CC4 → 7) pulzem. Jeden přenos jedné jednotky trvá `dma.transfer` taktů a v kalibrovaném modelu zdrží CPU o `dma.cpu.stall`; zápisy do periferií nesou čas přenosu (`ChipContext.busTimeNs`). Lookahead: DMA žádný citlivý vstup nemá; jeho požadavky odvozené ze vstupů (záchyt časovače, USART RX s IDLE) jsou součástí lookaheadu těchto periferií (`docs/TIM.md`, `docs/USART.md`: USART s `DMAR` je asynchronní odběratel).

Přerušení `EOC` s DMA: DMA čtením `RDATAR` příznak smaže 3 takty po nastavení, přerušení ale vznikne a obsluha už `EOC` nevidí (b `irq.regular-dma`, `dma.sr`). To je odpověď na otázku v komentáři příkladu `adc_fixed_fs`.
