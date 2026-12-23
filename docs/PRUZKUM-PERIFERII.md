# Průzkum periferií na čipu (M16, od 2026-12-14)

Zadavatel 2026-12-14 rozhodl: úkoly U2B (etapa 5) a U3 (dvě desky) se **odkládají**. Místo nich se periferie projdou systematicky jedna po druhé a emulátor se opraví v dávkách. Důvod: rozdíly mezi čipem a emulátorem se dosud nacházely náhodou, při měření něčeho jiného (DMA, softwarové události časovače, start ADC). Každá taková oprava stojí vlastní kolo sondy, testů, verze formátů a sloučení. Úplný průzkum jedné periferie najde rozdíly naráz.

Větev `m16-periph` (z `f10` na `615e48e`). Po každé dávce se slučuje do `f10` a přenáší na sdílení.

## Postup pro každou periferii

1. **Soupis otázek** (tento dokument). Všechno, co TRM neříká, říká nejasně nebo si odporuje; předpoklady z `ASSUMPTIONS.md`; místa, kde emulátor domýšlí podle STM32F1; kontroly z U2B a U3, které periferie pokrývá. U každé otázky: co dělá emulátor dnes a jak se to na čipu zjistí. **Soupis projde zadavatel, než se začne měřit.**
2. **Sonda** `firmware/probe_<periferie>`: výpis řádků `<PERIFERIE>PROBE <případ> <krok> <hodnoty>`, jako `firmware/dma_probe`. Varianty se volí tak, aby od sebe oddělily možná vysvětlení, ne jen „projde / neprojde“. Časy se měří čítačem (SysTick nebo druhý časovač) v taktech.
3. **Měření** na desce A i B, dva běhy každá, do `calibration/<datum>/probe-<periferie>-<UID>.log`.
4. **Test** `packages/core/test/<periferie>-chip.test.ts`: stejná sonda v emulátoru, výpis řádek po řádku proti záznamu čipu. Rozdíly mezi kusy se v testu nepřipouštějí bez vysvětlení v nálezech.
5. **Jedna oprava** emulátoru za periferii (nebo pár sousedních), jedno zvýšení verze snímků a relací, `ASSUMPTIONS.md` (výsledek ověření), commit, sloučení do `f10`.

Co čip dělá jinak než TRM, se zapíše jako otázka do `QUESTIONS.md` a emulátor se řídí čipem (vzor Q-029). Časování CPU (model J1–J5, otázky Q1–Q8 v `ukoly/U2A-nalezy.md`) do průzkumu nepatří; rozhoduje o něm zadavatel zvlášť.

## Pravidla pro sondy

- Desky podle `ukoly/README.md`: programátor vždy vybraný sériovým číslem; option bytes jen se svolením.
- **Volné piny** (smí se budit): PC0, PC3, PC4, PD0, PD2, PD3, PD4, PA1, PA2. **Vyhrazené** pro pozdější propojení desek: PC1, PC2, PC5, PC6, PC7, PD5, PD6: zůstávají vstupem; smí se na nich zapnout jen slabý pull-up nebo pull-down (to je bezpečné i po propojení, I2C má na PC1 a PC2 pull-up 5,1 kΩ). **Nikdy** PD1 (SWIO) a PD7 (NRST).
- Vstupy se budí z vlastního výstupu na **stejném pinu**: buď GPIO výstup ovládaný programem, nebo výstup jiného kanálu či časovače, jehož hrany jsou známé na takt (vstupní cesta pinu čte i výstup alternativní funkce).
- Každý krok s dlouhou prodlevou, aby výsledek nezávisel na časování výpisu; kde se měří čas, měří se čítačem, ne výpisem.

## Pořadí

| # | Periferie | Předpoklady | Ze zrušených úkolů | Stav |
|---|---|---|---|---|
| – | DMA1 | A-026 | | **hotovo** 2026-12-14 (`dma_probe`, deska A) |
| 1 | TIM1, TIM2 | A-040, A-041 | U2B `TIM_FILTER`, `TIM_ENCODER`, `TIM_BREAK` | **hotovo** 2026-12-16 (`probe_tim_a`, `probe_tim_b`, desky A i B), výsledky na konci oddílu 1 |
| 2 | USART1 (na jedné desce: přijímač v polovičním duplexu na PC0) | A-017, A-039 | U3 `USART_TX`, `USART_SAMPLE`, `USART_IDLE` | **hotovo** 2026-12-16 (`probe_usart_a`, `probe_usart_b`, desky A i B), výsledky na konci oddílu 2 |
| 3 | ADC | A-024, část A-057 | U2B `ADC` | **hotovo** 2026-12-16 (`probe_adc_a`, `probe_adc_b`, desky A i B), výsledky na konci oddílu 3 |
| 4 | GPIO, AFIO, EXTI | A-010, A-015, A-036 | U2B `FLOAT` | **hotovo** 2026-12-16 (`probe_gpio_a`, `probe_gpio_b`, desky A i B), výsledky na konci oddílu 4 |
| 5 | RCC, hodiny, SysTick, MCO | A-028, A-031, A-032, A-047 | U2B `CLOCKS`, `SYSTICK`, `CLOCKOUT` | **hotovo** 2026-12-16 (`probe_rcc_a`, `probe_rcc_b`, desky A i B), výsledky na konci oddílu 5 |
| 6 | FLASH, option bytes | A-025, A-045 | U2B `FLASH_AND`, `OPTIONBYTES` | **hotovo** 2026-12-17 (`probe_flash_a`, `probe_flash_b`, desky A i B), výsledky na konci oddílu 6 |
| 7 | PWR, standby, AWU, watchdogy | A-046, A-037 | U2B `STANDBY` | **hotovo** 2026-12-17 (`probe_pwr_a`, `probe_pwr_b`, desky A i B), výsledky na konci oddílu 7 |
| 8 | Jádro, výjimky, ladicí modul, stav po zapnutí | A-018, A-020, A-027, A-030 | U2B `FETCHFAULT`, `DMDATA_RESET`, `DEBUGHOST`, `RESET_STATE` | **změřeno** 2026-12-18 (`probe_core_a`, `probe_core_b`, desky A i B), výsledky na konci oddílu 8; sloučeno do `f10` 2026-12-18 |
| 9 | I2C1, SPI1, USART mezi deskami | A-017, A-039, A-042, A-044 | U3 (propojení drátů) | **změřeno** 2026-12-18 (`probe_i2c`, `probe_spi`, `probe_link`, obě desky propojené, drát 9 jen pro E6), výsledky na konci oddílu 9; sloučeno do `f10` 2026-12-19 |
| – | závěrečné měření všech etap na obou deskách | | U3 bod 4–5 | na konec M16 |

Pořadí je podle toho, co firmware používá nejvíc a co jde na jedné desce. Co potřebuje hardware, který zadavatel nemá (Q-027), se nedělá.

---

## 1. TIM1 a TIM2: soupis otázek

Zdroje: TRM kap. 10 (TIM1) a 11 (TIM2), `packages/core/src/peripherals/tim.ts`, `docs/TIM.md`, A-040, A-041. Emulátor má programovací model časovačů STM32F1; tam, kde TRM mlčí, se chová jako STM32F1. Už změřeno: softwarové události `CC1G`, `CC2G`, `TG` a žádosti o DMA (A-041, `dma_probe`).

**Piny** (TRM 7.3.2.1, `ch32v003.chip.json`). TIM1 výchozí mapování: CH1 PD2, CH2 PA1, CH3 PC3, CH4 PC4, CH1N PD0, CH2N PA2 (vše volné), CH3N PD1 (**zakázaný**), ETR PC5 a BKIN PC2 (vyhrazené). TIM2 výchozí: CH1/ETR PD4, CH2 PD3, CH3 PC0 (volné), CH4 PD7 (**zakázaný**). Užitečné souběhy na jednom pinu: **PD4** = TIM2 CH1 a TIM1 ETR (přemapování 2); **PD2** = TIM1 CH1 a TIM2 CH3 (přemapování 1); kanál může číst vstup jiného kanálu téhož časovače (`CCxS` = 10, nepřímý záchyt), takže výstup CH1 na PD2 je přesný zdroj hran pro záchyt CH2 z TI1.

Sloupec **Emulátor** říká, co emulátor dělá dnes a podle čeho; **Jak** je návrh varianty sondy.

### A. Čítač, předdělička, aktualizace

| # | Otázka | Emulátor | Jak |
|---|---|---|---|
| A1 | V kterém taktu po zápisu `CEN` se čítač poprvé posune (pro `PSC` = 0, 1, 7)? | po `PSC + 1` taktech (A-040, odhad) | `CNT` čtený těsně po zápisu `CEN` v sledu instrukcí se známou délkou, posun po taktu (jako sledy v `calibration4`) |
| A2 | Zápis `CNT` za běhu: kdy platí, restartuje předděličku? | restartuje fázi předděličky | dvojí čtení `CNT` po zápisu, `PSC` > 0 |
| A3 | `PSC` zapsaný za běhu platí až od aktualizace? | ano (STM32F1) | perioda dvou přetečení po zápisu `PSC` |
| A4 | `ATRLR` bez a s `ARPE`; zápis `ATRLR` menší než současný `CNT` (doběhne čítač do 0xFFFF?) | bez `ARPE` hned, doběhne do 0xFFFF (STM32F1) | doba do `UIF` po zápisu |
| A5 | `ATRLR` = 0: čítá, stojí, nastavuje se `UIF`? | podle STM32F1 (čítač stojí) | `CNT` a `UIF` po čase |
| A6 | Čítání dolů a středově (`CMS` 1–3): hodnoty `CNT` u obratu, kdy se nastaví `UIF`, čtení `DIR`, zápis `DIR` za běhu, přepnutí `CMS` za běhu | STM32F1 | vzorkování `CNT` a `INTFR` v řadě okamžiků |
| A7 | `UG` při `URS` = 0 / 1, `UDIS`; `UG` v čítání dolů (`CNT` = `ATRLR`?) a při `CEN` = 0 | STM32F1; `UG` při `CEN` = 0 už změřen pro DMA | `INTFR`, `CNT` po `UG` |
| A8 | `OPM`: maže se `CEN` při aktualizaci, a kdy; `OPM` s čítáním dolů | STM32F1 | `CTLR1`, `CNT` po doběhnutí |
| A9 | TIM1 `RPTCR`: `UIF` po `RPTCR + 1` přetečeních, zápis `RPTCR` za běhu, ve středovém režimu počítá obě otočky? | STM32F1 | počet přetečení mezi `UIF` |
| A10 | Šířka a zápis registrů: 32bitové čtení vrací horní polovinu 0? bajtový zápis? rezervované bity se čtou 0? | 16 bitů, rezervované 0 (TRM) | zápis 0xFFFFFFFF do všech registrů, čtení zpět; zápis bajtem |
| A11 | Hodnoty po resetu (TRM: vše 0; `ATRLR` 0 na V003) a po resetu periferie přes RCC; přístup bez hodin (`TIMxEN` = 0) | podle TRM; bez hodin varování `W-CLK` | čtení po resetu, zápis a čtení s vypnutými hodinami |

### B. Příznaky a přerušení

| # | Otázka | Emulátor | Jak |
|---|---|---|---|
| B1 | Čtení `CHxCVR` maže `CCxIF` (TRM 10.3.1) i u výstupního kanálu, nebo jen při záchytu? | maže při každém čtení | `INTFR` před a po čtení |
| B2 | Zápis 1 do bitu `INTFR`: bez účinku (rc_w0)? Zápis 0 do příznaku, který se v témže taktu nastavuje? | rc_w0 | zápis 0xFFFF a vzory |
| B3 | Příznaky se nastavují i bez povoleného přerušení; přerušení je úrovňové (znovu po `mret`, když příznak trvá)? | ano (A-040) | obsluha, která příznak nemaže, počítá vstupy |
| B4 | Za kolik taktů po události (přetečení, shoda) se vstoupí do obsluhy přerušení? | model J3 + časovač | SysTick v obsluze proti známému okamžiku přetečení |

### C. Výstupní porovnání a PWM

| # | Otázka | Emulátor | Jak |
|---|---|---|---|
| C1 | Okamžik shody: `CCxIF` a hrana pinu v taktu, kdy `CNT` = `CHxCVR`, nebo o takt později? S `PSC` > 0 na začátku tiku? | v tiku shody (A-040) | záchyt vlastního výstupu jiným kanálem, `CNT` čtený vedle |
| C2 | PWM 1 a 2 na okrajích: `CHxCVR` = 0, = `ATRLR`, > `ATRLR`; čítání dolů a středové; v kterých fázích středového režimu se nastaví `CCxIF` (`CMS` 1/2/3) | STM32F1 | střída a fáze záchytem; `INTFR` v obou směrech |
| C3 | `OCxPE`: nová hodnota až od aktualizace; zápis `CHxCVR` za běhu bez `OCxPE` (shoda „přeskočená“ zápisem za čítač?) | STM32F1 | záchyt hran po zápisu |
| C4 | Režimy 001/010/011 (aktivní, neaktivní, přepnutí při shodě), vynucené 100/101, zmrazený 000; změna `OCxM` za běhu: kdy se projeví na pinu | STM32F1 | úroveň pinu přes `INDR` po krocích |
| C5 | Pin kanálu s `CCxE` = 0, když je GPIO jako alternativní funkce: budí 0, nebo plove? | slabá 0 (A-040, STM32F1) | pin nejdřív výstup 1, pak AF s `CCxE` = 0, čtení `INDR` po čase (plovoucí pin drží náboj) a se slabým pull-up/down ve vstupu sousedního režimu |
| C6 | Polarita `CCxP`; `OCxFE` (rychlé povolení), `OCxCE` (nulování z ETR) | `OCxFE` bez účinku, `OCxCE` nepodporováno (`W-TIM`) | výstup s ETR na PD4 (TIM1, přemapování 2) |

### D. TIM1: komplementární výstupy, mrtvá doba, `MOE`, break

| # | Otázka | Emulátor | Jak |
|---|---|---|---|
| D1 | Mrtvá doba přesně v taktech pro všechna čtyři pásma `DTG` a `CKD`; zpožďuje i když je zapnutý jen jeden z výstupů? | podle TRM 10.4.18 / STM32F1; jen když jsou zapnuté oba (A-041) | CH1 PD2 a CH1N PD0, hrany čtené záchytem TIM2 (CH3 na PD2 přemapováním 1) a `INDR` |
| D2 | Úrovně výstupů pro všechny kombinace `MOE`, `OSSI`, `OSSR`, `OISx`, `OISxN`, `CCxE`, `CCxNE` | tabulka STM32F1; `OSSR` nepodporováno | `INDR` obou pinů pro každou kombinaci |
| D3 | `AOE`: `MOE` se nastaví při další aktualizaci | STM32F1 | |
| D4 | Break: úrovňový nebo hranový, polarita `BKP`, `BIF`, okamžik vypnutí výstupů, `MOE` jde nastavit, dokud vstup trvá? | úrovňový (A-041) | **BKIN je vždy na vyhrazeném pinu (PC2, PC1).** Návrh: budit ho jen slabým pull-up/pull-down GPIO (bezpečné i po propojení desek), viz otázka P1 |
| D5 | `BG` (softwarový break), `COMG`, `CCPC`, `CCUS` | `BG` podle STM32F1, `CCPC`/`CCUS`/`COMG` nepodporováno | jako softwarové události v `dma_probe` |
| D6 | `LOCK` (úrovně ochrany `BDTR`) | nepodporováno | zápis po nastavení `LOCK`, čtení zpět |

### E. Záchyt vstupu a filtr

| # | Otázka | Emulátor | Jak |
|---|---|---|---|
| E1 | Zpoždění od hrany na pinu do zachycené hodnoty (synchronizátor) | 2 takty (A-040, odhad) | výstup CH1 na PD2, nepřímý záchyt CH2 z TI1; zachycená hodnota proti hodnotě shody |
| E2 | Filtr `ICxF`: počet vzorků a jejich takt (`fCK_INT`, `fDTS`/2 … podle `CKD`); **potlačí krátký puls?** | jen zpozdí hranu o N vzorků, krátké pulsy nepotlačuje (A-040, varování) | pulsy známé délky z PWM druhého kanálu (délka = střída), pro každé `ICxF` nejkratší puls, který projde |
| E3 | `ICxPSC` (každá 2., 4., 8. hrana); co se stane s předděličkou při zápisu `CCxE` | STM32F1 | počet záchytů |
| E4 | Obě hrany (`CCxP` + `CCxNP` u CH32?), `CCxOF`, mazání `CCxIF` čtením | STM32F1 | |
| E5 | **CH32 rozšíření** `CAPLVL` (úroveň v bitu 16 `CHxCVR`) a `TMR_CAP_OV_EN` (0xFFFF, když bylo přetečení před záchytem) | uloží se, neemuluje se (`W-TIM`) | záchyt s oběma bity, 32bitové čtení `CHxCVR` |
| E6 | PWM vstup (`CC1S` = 01, `CC2S` = 10, podřízený reset z `TI1FP1`) | STM32F1 | perioda a střída vlastního PWM |

### F. Enkodér

| # | Otázka | Emulátor | Jak |
|---|---|---|---|
| F1 | Tabulka směrů (TRM tab. 10-1 je v textu manuálu poškozená) pro `SMS` = 001, 010, 011 a obě polarity | STM32F1 (A-041) | TI1 PD2 a TI2 PA1 (TIM1) jako GPIO výstupy, všech 16 přechodů, `CNT` a `DIR` po každém |
| F2 | Přetečení a podtečení v enkodéru (`ATRLR`, `UIF`), filtr na vstupech | STM32F1 | |

### G. Externí hodiny, podřízené režimy, kaskáda

| # | Otázka | Emulátor | Jak |
|---|---|---|---|
| G1 | Režim externích hodin 2 (`ECE`): `ETP`, `ETPS`, `ETF`; nejvyšší frekvence ETR, kterou čítač stihne | STM32F1, bez omezení frekvence | TIM2 CH1 PWM na PD4 → TIM1 ETR (přemapování 2), zkracovat periodu |
| G2 | Režim externích hodin 1 z `TI1F_ED`, `TI1FP1`, `ITRx`; zpoždění od hrany do posunu `CNT` | STM32F1 + synchronizátor 2 takty | |
| G3 | Podřízené režimy reset, hradlování, spuštění: zpoždění od spouště, `TIF`, `UIF` při resetu | STM32F1 | |
| G4 | **Tabulka `ITRx` (TRM tab. 10-2 je neúplná):** TIM1 ← TIM2 na kterém `ITR`, TIM2 ← TIM1 na kterém | TIM1 → TIM2 na `ITR0`, TIM2 → TIM1 na `ITR1` | každé `TS` = 000…011 zvlášť, kterým se čítač posune |
| G5 | `MMS` (reset, enable, update, compare pulse, `OCxREF`): okamžik `TRGO` vůči události; `MSM` | STM32F1; `MSM` nepodporováno | kaskáda TIM1 → TIM2 jako externí hodiny, `CNT` obou |

### H. DMA

| # | Otázka | Emulátor | Jak |
|---|---|---|---|
| H1 | `CCDS` (žádost kanálu při aktualizaci místo při shodě) | **neemulováno** | jako `dma_probe` |
| H2 | Režim dávek `DMACFGR` / `DMAADR` | nepodporováno (`W-TIM`) | dávka do bufferu, co se zapíše kam |
| H3 | Okamžik žádosti vůči události (o kolik taktů později DMA čte `CNT`) | 0 (C5 v `U2A-nalezy.md`: čip 3) | navázat na `C5.TS.P2M.LAT` |

### I. Ladění

| # | Otázka | Emulátor | Jak |
|---|---|---|---|
| I1 | Zastaví se časovač, když debugger zastaví jádro (`DBGMCU_CR`, TRM 10.3.11)? | celá deska stojí (A-011) | nepovinné: zastavení přes `minichlink`, porovnání `CNT` |

### Rozhodnutí k soupisu (zadavatel 2026-12-16)

- **P1 (break):** navrženo měřit na jedné desce bez propojení, BKIN (PC2) budit slabým pull-upem a pull-downem GPIO. Měřit **před** propojením desek: zapojení je i potom bezpečné, ale vnější pull-up 5,1 kΩ na PC1 a PC2 by vnitřní pull-down přetlačil a vstup by nešel stáhnout do 0. Slabý pull mění úroveň pomalu, takže polarita, příznaky a `MOE` se zjistí, přesné zpoždění v taktech od hrany BKIN ne; to zůstane v `ASSUMPTIONS.md` jako neměřené.
- **P2 (rozsah):** schváleno. Dvě sondy, `probe_tim_a` (A, B, C, H) a `probe_tim_b` (D, E, F, G), jedna oprava emulátoru za obě. I1 nepovinně.
- **P3 (desky):** schváleno. Každá sonda hned na obou deskách, na každé dva běhy.

### Výsledky (2026-12-16)

- **Záznamy:** `calibration/2026-12-16/probe-tim-{a,b}-<UID>.log`. Na každé desce dva běhy, všechny shodné, desky se liší jen UID.
- **Chování čipu** je popsané v [TIM.md](TIM.md), oddíl „Co dělá čip“; rozpory s TRM v [QUESTIONS.md](QUESTIONS.md) Q-030; předpoklady A-040 a A-041 jsou ověřené.
- **Emulátor** po opravě vypíše obě sondy stejně jako čip (`packages/core/test/tim-chip.test.ts`) až na čtyři vyjmenované případy:

| Řádek | Proč zůstal |
|---|---|
| `irq.latency` (B4) | Časování CPU (vstup do obsluhy z flash), ne časovač: čísla se změnila i na čipu, když linker obsluhu posunul. Patří k Q1 a Q3 v [ukoly/U2A-nalezy.md](ukoly/U2A-nalezy.md). |
| `dma.latency` (H3) | Žádost → čtení DMA trvá na čipu 3 takty, v modelu 0. Patří ke Q7, o které zadavatel ještě nerozhodl. |
| `off-pins`, `off-pins.gpio` (C5) | Na čipu plovoucí pin drží náboj; model náboj nemá a plovoucí pin čte jako 0. Které piny plovou, emulátor ví (`gpio.test.ts`). |

- **Nezměřeno a proč:** zpoždění breaku v taktech (BKIN jen se slabým pullem, P1); `CH3N` (PD1) a TIM2 `CH4` (PD7), zakázané piny, a `ETR` na PC5, vyhrazený pin (ETR se měřil na PD4); chování při zastavení debuggerem (I1, nepovinné); CH32V00x (není čip). Zbylé odhady jsou vyjmenované v A-040.
- **Vedlejší opravy:** DMA čte registr časovače v čase přenosu, ne na hranici instrukce (krok čtení `TIM2->CNT` vyšel 6 taktů jako na čipu, `C5.TS.M2M.STEP`); předpověď etapy 4 (`emulator-protocol4.log`) se tím změnila. `MCO` se zapne i tehdy, když pin změnou režimu nezmění, co budí (dosud to zakrývala falešná klidová úroveň vypnutého časovače).
- **Poučení pro další sondy:** (1) Sekvence přístupů generovaná do SRAM (`firmware/probe_common/probe.h`) dá výsledek takt po taktu a nezávisí na překladači; použij ji znovu. (2) První verze měřila výstupy při `CEN` = 0 a nic neodlišila, protože čip referenci ve stoje nepřepočítává: u každého statického případu měj i variantu s běžícím čítačem. (3) Případ, ve kterém něco běží, nesmí přes výpis řádku pokračovat, jinak závisí na rychlosti terminálu. (4) Čtení `CHxCVR` maže příznak: nejdřív příznak, pak hodnotu.
- **Programátory:** při prvním nahrávání přestaly oba LinkE přes USB/IP odpovídat (`urb->status -104`, ještě před zápisem do flash). USB reset z VM nepomohl, Windows pak odmítal nové připojení (`Device busy (exported)`); fungovaly až po opětovném připojení. Příčina není známá. Výpis 375 řádků potom trval asi 10 s.

---

## 2. USART1: soupis otázek

**Stav: schváleno zadavatelem 2026-12-16 s rozsahem P4 (a), změřeno a přeneseno týž den, výsledky na konci oddílu.**

Zdroje: TRM kap. 12, 7.3.2.1 (mapování), tab. 8-2 (DMA), `packages/core/src/peripherals/usart.ts`, `docs/USART.md`, A-017, A-039, `examples/uart_tx_dma` a `usart_dma_rx_circular` z ch32fun. Kde TRM mlčí, je jako vzor možného chování uvedený USART z STM32F1 (stejné registry); je to domněnka, ne zdroj.

### Jak měřit na jedné desce

Přijímací pin RX je ve všech čtyřech mapováních vyhrazený (PD6, PD5, PC1) nebo zakázaný (PD1). Budit ho naplno nejde, ani na něj přivést TX. Řešení:

| Co | Mapování | Pin | Jak |
|---|---|---|---|
| vysílač | 3 | TX = PC0 | stejný pin je vstup TIM2 CH3: záchyt přes DMA dá čas každé hrany v taktech |
| přijímač | 3, poloviční duplex (`HDSEL`) | PC0 (`SW_RX`) | přijímač čte pin TX; rámce na něm vyrobí GPIO výstup sledem zápisů ze SRAM, přesně na takt (`TE` = 0) |
| přijímač v plném duplexu (kontrola, že se chová stejně) a LIN | 0 | RX = PD6 | jen slabý pull-up / pull-down, pomalá rychlost (bit aspoň 100 µs) |
| hodiny CK | 0 | PD4 | vstup TIM2 CH1; TX na PD5 zůstane vstupem |
| CTS | 1 | CTS = PC3, TX = PD0 | oba piny volné; `RE` = 0, protože RX je tu PD1 (SWIO) |

Na jedné desce **nejde změřit RTS** (PC2 a PC7 jsou vyhrazené) a synchronní příjem skutečných dat. Zůstanou v `ASSUMPTIONS.md` jako neměřené.

### Kde už teď čekám rozdíl

Při čtení TRM a kódu vyšlo pět míst, kde emulátor nejspíš čip nevystihuje:

1. **Klidový rámec po `TE`** (B1): TRM 12.2 říká, že po nastavení `TE` se odešle klidový rámec (10 nebo 11 bitů). Emulátor žádný neposílá, první bajt odejde hned.
2. **Paritní bit v `DATAR`** (C8): emulátor ho z přijatého bajtu odstraní, TRM o tom mlčí a STM32F1 ho v datech nechává.
3. **Mazání `TC`** (A3): TRM chce čtení `STATR` a pak zápis `DATAR`. Emulátor maže `TC` samotným zápisem; projeví se to u vysílání přes DMA, kde `STATR` nikdo nečte.
4. **Fáze generátoru rychlosti** (B2): emulátor začne start bit takt po zápisu, čip nejspíš čeká na generátor (A-039).
5. **Utišený režim `RWU`** (E1): emulátor ho tiše ignoruje a bajty přijímá.

### A. Registry a příznaky

| # | Otázka | Emulátor | Jak |
|---|---|---|---|
| A1 | Hodnoty po resetu; které bity každý registr drží (i rezervované `CTLR2` 4 a 7); zápis bajtem a půlslovem | podle TRM, `CTLR2` drží 15 bitů | zápis 0xFFFFFFFF a čtení zpět, s `UE` = 0 |
| A2 | Přístup bez hodin `USART1EN`; reset přes RCC uprostřed rámce | varování `W-CLK`; reset hned | |
| A3 | Co smaže `TC`: zápis 0; zápis `DATAR` po čtení `STATR`; zápis `DATAR` bez čtení; zápis přes DMA | každý zápis `DATAR` | čtyři varianty zvlášť; `TC` čtený během rámce |
| A4 | Zápis do `STATR`: 1 do všech bitů, 0 do `TXE`, `IDLE`, `ORE`, `FE`, `NE`, `PE` | jen `TC`, `RXNE`, `LBD`, `CTS` se mažou nulou | |
| A5 | Mazání chyb a `IDLE` dvojicí `STATR` → `DATAR`: stačí čtení `DATAR`? opačné pořadí? příznak, který přijde mezi oběma čteními? počítá se čtení `DATAR` přes DMA? | jen v pořadí `STATR`, `DATAR`; nový příznak sled zruší; DMA se počítá | vynucené `FE` a `ORE` |
| A6 | `UE` 1 → 0 → 1: co se stane s příznaky, s rozdělaným rámcem a s bajtem, který čeká | příznaky jako po resetu, rámec doběhne | |
| A7 | `BRR` = 0, 1 až 15 a 16; zápis `BRR` uprostřed rámce | 0 nevysílá; 1 až 15 bere doslova; platí od dalšího rámce | |

### B. Vysílač

| # | Otázka | Emulátor | Jak |
|---|---|---|---|
| B1 | Klidový rámec po `TE` = 1: zdrží první bajt? jak dlouho (8 a 9 bitů)? nastaví `TC`? stane se to znovu po `TE` 0 → 1? | **není** | zápis `DATAR` hned po `TE` a dlouho po něm |
| B2 | Doba od zápisu `DATAR` do start bitu: závisí na fázi generátoru? od čeho se fáze počítá (`UE`, `TE`, zápis `BRR`)? | 1 takt | zápis posouvaný po taktu přes celý bit, hrana záchytem |
| B3 | Délky jednotlivých bitů pro `BRR` 16, 17, 39, 417, 5000; jsou bity s neceločíselným dělením stejně dlouhé? | přesně `BRR` taktů | záchyt všech hran bajtu 0x55 |
| B4 | Okamžik `TXE` (po zápisu do volného i obsazeného vysílače) a `TC` (proti konci stop bitu) | `TXE` se start bitem, `TC` s koncem stop bitu | `STATR` čtený takt po taktu |
| B5 | Zápis `DATAR`, když `TXE` = 0: přepíše čekající bajt? | přepíše | tři zápisy za sebou |
| B6 | Délka stop bitů 0,5 / 1 / 1,5 / 2; navazují rámce bez mezery? | podle TRM, bez mezery | záchyt hran dvou bajtů |
| B7 | Slovo 9 bitů, parita sudá a lichá; co pošle 8. a 9. bit `DATAR` s paritou a bez ní | parita nahradí poslední bit | tvar rámce |
| B8 | Zápis `DATAR` při `UE` = 0 nebo `TE` = 0: ztratí se, nebo se odešle po zapnutí? změní `TXE` a `TC`? | ignoruje se | |
| B9 | Úroveň pinu TX jako alternativní funkce: `UE` = 0, `TE` = 0, bez hodin, `TE` vypnuté během rámce | vždy 1 | `level()` z `probe.h` (pozná plovoucí pin) |
| B10 | `SBK`: délka přerušení, stop bit za ním, kdy se bit smaže, `SBK` během rámce, s čekajícím bajtem a držený | rámec nul; `SBK` během rámce nahradí příští bajt | |
| B11 | Změna `M`, `PCE`, `PS`, `STOP` uprostřed rámce: platí hned, nebo od dalšího? | od dalšího | |

### C. Přijímač

| # | Otázka | Emulátor | Jak |
|---|---|---|---|
| C1 | **Kde se vzorkuje bit** (A-017): které z 16 vzorků rozhodují a kdy přesně | vzorky 8, 9, 10; většina | jedna hrana posouvaná po taktu, pro každý bit zvlášť; hranice změny hodnoty a `NE` |
| C2 | Start bit: nejkratší puls, který spustí příjem; co se stane po falešném startu; mřížka vzorků proti hraně; hlásí se `NE` ve start bitu? | přesná hrana, rozhodnou 3 vzorky | pulsy délky 1 takt až 1 bit |
| C3 | Okamžik `RXNE` od hrany start bitu | 9 + 10/16 bitu (slovo 8) | `STATR` takt po taktu |
| C4 | Tolerance rychlosti: největší odchylka bez chyby, pro 8 a 9 bitů a `BRR` s dělením a bez (TRM: aspoň 3 %) | vyplývá z C1 | rámce s prodlouženým a zkráceným bitem; ověření C1 |
| C5 | `FE`: nízký stop bit; nastaví se i `RXNE`? co když linka zůstane dole (hlásí se další rámce)? | `FE` i `RXNE`; další rámec až po hraně | |
| C6 | Stop bity 0,5 / 1,5 / 2 v příjmu: který se kontroluje, kdy přijde `RXNE` | vždy první | |
| C7 | `ORE`: zůstane starý bajt? kdy se nastaví? co vrátí druhé čtení `DATAR`? | starý zůstane, nový se ztratí | |
| C8 | Parita: je paritní bit v `DATAR`? `PE` současně s `RXNE`? | **bit se odstraní**; současně | bajty s dobrou a špatnou paritou |
| C9 | `IDLE`: kdy přesně po posledním bajtu (8 a 9 bitů); nastaví se po zapnutí `RE` bez předchozího bajtu; podruhé bez nového bajtu? | rámec po konci stop bitu; jen po bajtu, jednou | |
| C10 | `RE` zapnuté při nízké lince nebo uprostřed rámce; `RE` vypnuté uprostřed rámce | čeká na hranu; rozdělaný rámec se zahodí | |
| C11 | Platí C1, C3, C5 a C9 i v plném duplexu? | stejný přijímač | PD6 se slabým pullem, pomalu |

### D. Přerušení a DMA

| # | Otázka | Emulátor | Jak |
|---|---|---|---|
| D1 | Který příznak žádá o přerušení s kterým povolením; `ORE` s `RXNEIE`; `FE` / `NE` / `ORE` s `EIE` bez `DMAR` | TRM tab. 12-1; `EIE` jen s `DMAR` | matice příznak × povolení |
| D2 | Je žádost úrovňová (po návratu znovu)? | ano | obsluha, která příznak nemaže |
| D3 | DMA vysílání: první žádost hned po `DMAT`; mezery mezi bajty; `TC` na konci; `DMAT` vypnutý a zapnutý | žádost = `TXE` | záchyt hran, `CNTR` |
| D4 | DMA příjem: smaže `RXNE`; pozdní čtení a `ORE`; `IDLE` s kruhovým bufferem | žádost = `RXNE` | podle `usart_dma_rx_circular` |
| D5 | Zapomene se žádost DMA, když se `DMAT` / `DMAR` vypne dřív, než ji kanál obslouží? | ano (úroveň) | u časovačů a ADC žádost na čipu čeká (A-026) |

Zpoždění od příznaku do přenosu DMA a do obsluhy přerušení se zapíše, ale emulátor se podle něj teď neupraví: patří k Q1, Q3 a Q7 v [ukoly/U2A-nalezy.md](ukoly/U2A-nalezy.md).

### E. Další režimy

| # | Otázka | Emulátor | Jak |
|---|---|---|---|
| E1 | `RWU`: probuzení klidem linky a adresou (`WAKE`, `ADD`); nastavují se v utišení `RXNE`, `IDLE` a chyby? kdy `RWU` nejde zapsat (TRM 12.10.4, pozn. 1 a 2)? | **tiše ignorováno**, bajty se přijmou | rámce na PC0 |
| E2 | Poloviční duplex `HDSEL`: budí se pin v klidu, nebo se pustí? slyší přijímač vlastní vysílání? zůstane pin RX bez vlivu? | nepodporováno (`W-USART`) | PC0 jako push-pull i otevřený kolektor |
| E3 | Synchronní režim, výstup CK: klidová úroveň, počet a poloha hran pro `CPOL`, `CPHA`, `LBCL`, slovo 8 a 9 | nepodporováno | PD4, záchyt hran |
| E4 | CTS: zdrží další rámec, nebo i rozdělaný? `CTS` příznak při obou hranách? s `CTSE` = 0? | nepodporováno | PC3 ovládaný programem, TX na PD0 |
| E5 | LIN: délka přerušení se `SBK` a `LINEN` (13 bitů?); `LBD` po 10 a 11 bitech, jeho okamžik, spolu s `FE` a `RXNE` | `LBD` jen při rámci samých nul; `SBK` bez 13 bitů | vysílání PC0, příjem PD6 slabým pullem |
| E6 | IrDA a čipová karta: drží se bity registrů? tvar impulsů na TX (3/16 bitu?) | nepodporováno | viz P4 |

### Rozhodnutí k soupisu (zadavatel 2026-12-16: „Ano, schvaluji (a)“)

- **P4 (rozsah dalších režimů):** co z oddílu E má emulátor po měření opravdu umět?
  - (a) **schváleno:** `RWU`, poloviční duplex, CK, CTS a LIN změřit a emulovat; u IrDA a čipové karty jen ověřit registry a nechat varování `W-USART`;
  - (b) všechno včetně IrDA a čipové karty;
  - (c) jen `RWU` a poloviční duplex, u ostatního nechat varování.
  - Důvod pro (a): IrDA a čipová karta potřebují hardware, který není (Q-027), a ch32fun pro ně nemá příklad pro tento čip. Poloviční duplex je nutný v každém případě, bez něj by emulátor sondu přijímače nespustil.

Ostatní podle rozhodnutí k oddílu 1: dvě sondy (`probe_usart_a`: A, B, D a vysílací část E; `probe_usart_b`: C a přijímací část E), každá na obou deskách, dva běhy, jedna oprava emulátoru za obě. V `docs/USART.md` a A-039 se přitom opraví i zastaralé věty (DMA je emulované od M12, `NE` se ve start bitu hlásí).

### Výsledky (2026-12-16)

- **Záznamy:** `calibration/2026-12-16/probe-usart-{a,b}-<UID>.log`. Na každé desce dva běhy, všechny shodné, desky se liší jen UID.
- **Chování čipu** je popsané v [USART.md](USART.md), rozpory s TRM v [QUESTIONS.md](QUESTIONS.md) Q-031; předpoklady A-017 a A-039 jsou ověřené.
- **Pět očekávaných rozdílů se potvrdilo všech pět:** klidový rámec po `TE`, paritní bit v `DATAR`, `TC` nemazaný samotným zápisem, start bit na hranici generátoru, utišený režim `RWU`.
- **Co nikdo nečekal:** bit z neshodných vzorků není většina (C1); `RXNE` přijde až na konci stop bitu (C3); `IDLE` má i s `M` = 1 jen 10 bitů (C9); `BRR` < 16 vysílá jako 16 (A7); zápis do `DATAR` bez `TE` se neztratí (B8); příznak `CTS` nejde smazat (A4, E4); s `LINEN` se bajty přijímají až po přerušení (E5); TX před prvním bitem plove (B9).
- **Emulátor** po přestavbě vypíše obě sondy stejně jako čip (`packages/core/test/usart-chip.test.ts`) až na vyjmenované řádky:

| Řádek | Proč zůstal |
|---|---|
| a `dma.sr`, b `dma.sr` (D3, D4) | Žádost → přenos DMA trvá na čipu 4 až 7 taktů, v modelu 0. Patří ke Q7. |
| a `dma.sram` | Přenos čtoucí SRAM na čipu nezdrží kód ze SRAM, model ho zdrží o takt (`dma.cpu.stall` = 1). Patří ke Q6. |
| a `ck.re1`, `ck.re2`, `ck.ue-off`, `levels` (B9, E3) | Na čipu plovoucí pin drží náboj; model náboj nemá a plovoucí pin čte jako 0. |
| a `irda`, `irda.lp`, `smartcard`, `smartcard.sr` (E6) | IrDA a čipová karta se neemulují (P4 a), posílá se obyčejný rámec. |

- **Nezměřeno a proč:** RTS (PC2 a PC7 jsou vyhrazené) a příjem dat v synchronním režimu; změna `M`, `PCE`, `STOP` a `BRR` uprostřed přijímaného rámce (v soupisu nebyla); hledání přerušení LIN na pinu RX během polovičního duplexu (při zkouškách s plovoucím PC1 se `LBD` objevoval nahodile, se slabým pull-upem ne); CH32V00x (není čip). Příjem mezi dvěma čipy s různými hodinami je v bodě 9 pořadí.
- **Okrajový případ, který emulátor nemá:** `SBK` nastavené a smazané hned po sobě těsně před hranicí bitu pošlo na čipu jen 9 nul místo 10 (předběžný běh, v konečné sondě není).
- **Vedlejší opravy:** reset USART1 přes `RCC_APB2PRSTR` v popisu CH32V003 chyběl, emulátor ho ignoroval. Žádosti USART o DMA teď čekají na kanál jako u časovačů.
- **Poučení pro další sondy:** (1) Případ zapsaný jako seznam kroků (`Q(...)` v `firmware/probe_common/usart.h`) je krátký a dá se snadno obměňovat; hodí se i pro ADC. (2) Vstupy periferie na vyhrazených pinech drž slabým pullem, plovoucí PC1 a PC6 dávaly nahodilé příznaky. (3) Sekvence má registry jen na pět různých hodnot, šestá stojí 2 takty navíc a posune výsledek. (4) DMA v případu časuj tak, aby o výsledku nerozhodovalo jeho zpoždění. (5) Nejdřív pusť krátké pokusy a konečnou sondu sestav až z toho, co ukážou. (6) Hrubší krok s dohledáním změny zkrátí sondu v emulátoru asi na polovinu beze změny výsledku.

---

## 3. ADC: soupis otázek

**Stav: schváleno zadavatelem 2026-12-16 s P5 (a) a P6 (a), změřeno a přeneseno týž den, výsledky na konci oddílu.**

Zdroje: TRM kap. 9, 3.4.2 (`ADCPRE`), 7.3.2.1 (přemapování spouští), 17.2.1 (OPA), datasheet tab. 3-5, 3-23 a 3-24, `packages/core/src/peripherals/adc.ts`, `docs/ADC.md`, A-024, A-026, A-057, příklady ch32fun `adc_polled`, `adc_fixed_fs`, `adc_dma_opamp`, `adc_injection`. Kde TRM mlčí, je jako vzor uvedený ADC z STM32F1; je to domněnka, ne zdroj. Už změřeno (`dma_probe`, 2026-12-14): start zápisem `ADON` a žádost o DMA z převodu.

### Jak měřit na jedné desce

| Co | Jak |
|---|---|
| vstupní napětí | Šest z osmi vstupů je na volných pinech: IN0 PA2, IN1 PA1, IN2 PC4, IN3 PD2, IN4 PD3, IN7 PD4. Pin se budí vlastním GPIO na 0 nebo VDD. IN5 (PD5) a IN6 (PD6) jsou vyhrazené, jen slabý pull. |
| napětí uprostřed rozsahu | vnitřní kanály Vref (1,2 V) a Vcal (2/4 a 3/4 VDD); jiný přesný zdroj není (Q-027) |
| okamžik odběru | pin se přepne z 0 na VDD v přesném taktu sledu ze SRAM, okamžik se posouvá po taktu; kód se změní tam, kde ADC napětí bere |
| pořadí kanálů | každý pin jiná úroveň, výsledky přes DMA do paměti |
| doby | `STATR` a `CTLR2` čtené takt po taktu jako u USART1 |

Krajní napětí dá kód u 0 nebo u 1023, ale poslední bity šumí. Sonda proto tiskne **třídu** (dole, uprostřed, nahoře), aby dva běhy šly porovnat řádek po řádku; skutečné kódy a jejich rozptyl vypíše zvlášť a test je porovná s tolerancí.

**Hodiny ADC:** při 3,3 V dovoluje datasheet nejvýš 12 MHz (TRM 24 MHz). Hodnoty se proto měří při 6 a 12 MHz. Časy i při 24 MHz, protože tak ADC nastavuje ch32fun (48 MHz / 2).

### Kde už teď čekám rozdíl

Z porovnání TRM s kódem emulátoru (rozhodne měření):

1. **`EOC` po vloženém převodu** (C1): podle TRM 9.2.4 se nastaví `EOC` i `JEOC`, emulátor nastaví jen `JEOC`.
2. **Souvislý režim vložené skupiny** (D3): emulátor ji s `CONT` opakuje jen při `JAUTO`. Příklad `adc_injection` z ch32fun ale spoléhá na to, že po jednom `JSWSTART` běží pořád dokola.
3. **Zpoždění spouště `DLYR`** (E3): emulátor ho neumí, do registru nejde ani zapsat.
4. **Vložený převod uprostřed běžícího** (D4): podle TRM se běžící převod přeruší a potom zopakuje, emulátor ho nechá doběhnout.
5. **Fáze hodin ADC** (B2): emulátor začne převod hned v taktu zápisu, čip nejspíš čeká na hranu ADCCLK (stejně to bylo u generátoru USART1).
6. **Zápis `RSQRx` nebo `ISQR` během převodu** (C6): podle TRM se převod ukončí a začne nový, emulátor jen vrátí pořadí na začátek.
7. **Vložená skupina bez `SCAN`** (D2): podle TRM jen první kanál, emulátor převede celou.
8. **`CALVOL` po resetu** (A1): popis bitů říká 01, tabulka registrů 0; emulátor má 0.
9. **Spouště z pinů** (E4): emulátor je neumí.

### A. Registry a příznaky

| # | Otázka | Emulátor | Jak |
|---|---|---|---|
| A1 | Hodnoty po resetu (hlavně `CALVOL`) a které bity každý registr drží, i rezervované; zápis do `IDATARx` a `RDATAR` | vše 0; masky zčásti širší než v TRM | zápis 0xFFFFFFFF a čtení zpět, `ADON` = 0 |
| A2 | Přístup bez hodin `ADC1EN`; reset přes RCC uprostřed převodu | varování `W-CLK`; převod zmizí | |
| A3 | `STATR`: mazání zápisem 0, vliv zápisu 1; mažou se `STRT` a `JSTRT` samy? | jen zápisem 0 | |
| A4 | Co maže `EOC`: čtení `RDATAR` slovem, půlslovem, bajtem, přes DMA; maže ho i čtení `IDATARx`? | každé čtení `RDATAR`; `IDATARx` ne | |
| A5 | `SWSTART`, `JSWSTART`: čtou se jako 1? jak dlouho? | vždy 0 | `CTLR2` takt po taktu |
| A6 | Vypnutí `ADON` během převodu: příznaky, `RDATAR`, co se stane po zapnutí | převod zmizí, data zůstanou | |

### B. Čas převodu

| # | Otázka | Emulátor | Jak |
|---|---|---|---|
| B1 | Doba od startu do `EOC` pro všech 8 vzorkovacích dob a několik `ADCPRE`; platí „vzorkování + 11“? | ano, přesně | `STATR` takt po taktu |
| B2 | Závisí start na fázi ADCCLK? Od čeho se fáze počítá (zápis `ADCPRE`, `ADON`, start)? | žádná fáze | start posouvaný po taktu přes celou periodu ADCCLK |
| B3 | **Kdy přesně se bere napětí** (konec vzorkování)? | vzorkování od startu | hrana na pinu posouvaná po taktu |
| B4 | Všech 32 kódů `ADCPRE` proti tabulce TRM; změna `ADCPRE` uprostřed převodu | podle TRM; platí od dalšího převodu | |
| B5 | `tSTAB` po `ADON`: odloží čip převod spuštěný příliš brzy, nebo vrátí špatnou hodnotu? | odloží o 7 µs | start hned po `ADON` a později |
| B6 | Mezera mezi převody v souvislém režimu a ve skenu | žádná | časy více `EOC` za sebou |
| B7 | Délka `RSTCAL` a `CAL` pro různé `ADCPRE`; `CAL` bez `RSTCAL`; `CAL` během převodu | 9 a 83 taktů ADCCLK (odhad podle STM32F1) | `CTLR2` takt po taktu |
| B8 | Co je v `RDATAR` po kalibraci (TRM: kalibrační kód); nastaví se `EOC`? | 0; ne | |

### C. Regulární skupina

| # | Otázka | Emulátor | Jak |
|---|---|---|---|
| C1 | `EOC` ve skenu: po každém převodu, nebo až na konci skupiny? Nastaví ho i vložená skupina? | po každém; vložená **ne** | `EOC` mazaný mezi převody |
| C2 | `SCAN` = 0 a `L` > 0: převede se jen první kanál? | ano | |
| C3 | Nespojitý režim: délky skupin, poslední neúplná, návrat na začátek, `DISCEN` bez `SCAN`; příklad z TRM 9.2.4 | podle TRM; bez `SCAN` jen první kanál | |
| C4 | Nový start během převodu (`SWSTART`, `ADON`, spoušť): zahodí se, zařadí, nebo převod začne znovu? | zahodí se | start posouvaný přes převod |
| C5 | `SWSTART` bez `EXTTRIG` a s jiným `EXTSEL`; `SWSTART` zapsaný spolu s `ADON` | startuje jen s `EXTSEL` = 111, `EXTTRIG` netřeba | |
| C6 | Zápis `RSQRx`, `SAMPTRx` a `CTLR1` během převodu | jen návrat na začátek pořadí | doba do `EOC` a kanál výsledku |
| C7 | Vypnutí `CONT` a `SCAN` za běhu: kdy se převody zastaví? | po běžícím převodu / po skupině | |
| C8 | Nepřečtený `RDATAR`: přepíše se novým výsledkem? | ano | |
| C9 | Neexistující kanály 10 až 17 | kód 0 | |

### D. Vložená skupina

| # | Otázka | Emulátor | Jak |
|---|---|---|---|
| D1 | `JL` < 4: které `JSQx` se převedou a do kterého `IDATARx` výsledek přijde; který `IOFRx` platí | `JSQ(4 − JL)` a dál, `IDATAR1` a dál | různé úrovně na pinech |
| D2 | `SCAN` = 0: převede se jen první kanál? | **celá skupina** | |
| D3 | `CONT` bez `JAUTO`: opakuje se vložená skupina sama (příklad `adc_injection`)? | **ne**, jednou | |
| D4 | Vložený start uprostřed regulárního převodu: přeruší ho? Zopakuje se přerušený převod celý? | **doběhne**, pak vložené | start posouvaný po taktu přes převod |
| D5 | Vložené takty při přepnutí skupin (TRM: 1 ADCCLK, při `ADCPRE` = 2 dva) | žádné | časy `EOC` a `JEOC` |
| D6 | `JAUTO`: se skenem, bez něj, s `CONT`; spolu s vnější spouští | po konci regulární skupiny | |
| D7 | `JDISCEN`: délka skupiny, kdy přijde `JEOC` | délka podle `DISCNUM` | příklad z TRM 9.2.4 |
| D8 | Regulární start během vložené skupiny: provede se po ní? | ano | |
| D9 | Zarovnání vlevo a vpravo, `IOFRx` a záporný výsledek (znaménko) | vlevo `<< 6`, u vložených znaménko v bitu 16 | záporný výsledek: 0 V s offsetem |

### E. Spouště

| # | Otázka | Emulátor | Jak |
|---|---|---|---|
| E1 | Zdroje regulární a vložené skupiny z TIM1 a TIM2 podle tab. 9-1 a 9-2; musí být u kanálu zapnutý `CCxE`? reaguje i záchyt a softwarová událost? | podle tabulky, bez `CCxE` | každý `EXTSEL` a `JEXTSEL` zvlášť |
| E2 | Zpoždění od události časovače do startu převodu | 0 | okamžik odběru proti `CNT` |
| E3 | **`DLYR`**: zpoždění v taktech ADC, volba skupiny, spoušť během zpoždění; platí i pro `SWSTART`? | **neemulováno** | |
| E4 | **Spoušť z pinu** PD3 (regulární) a PA2 (vložená): která hrana, potřebuje EXTI nebo režim pinu, zpoždění | **neemulováno** (`W-ADC`) | pin budí vlastní GPIO |
| E5 | Pozor na rozpor TRM: vložená spoušť je podle tab. 9-2 na PD1 / PA2, popis `ADC_ETRGINJ_RM` mluví o PD3 / PC2 | – | PA2 a PD3 s oběma hodnotami `ADC_ETRGINJ_RM`; PC2 a PD1 se nebudí |
| E6 | `ADON` s vybranou vnější spouští (`EXTTRIG` = 1) | nestartuje | |

### F. Přerušení, DMA, analogový hlídač

| # | Otázka | Emulátor | Jak |
|---|---|---|---|
| F1 | Matice příznak × povolení (`EOCIE`, `JEOCIE`, `AWDIE`); je žádost úrovňová? | ano, úrovňová | jako u USART1 |
| F2 | Přerušení z `EOC`, když výsledky bere DMA (`adc_fixed_fs` hlásí, že nefunguje) | DMA čtením `EOC` smaže | |
| F3 | DMA ve skenu a v souvislém režimu: žádost po každém převodu; `RDATAR` čtený 8, 16 a 32 bity; co se stane, když DMA nestíhá | po každém; čeká jedna žádost | |
| F4 | Hlídač: porovnání ostré (> a <), platí pro regulární i vložené; porovnává se před odečtením `IOFRx` a před zarovnáním? | ostré, syrová hodnota | prahy kolem kódu 0, 1023 a Vref |
| F5 | Změna prahů během převodu (TRM: platí od dalšího) | platí hned | |
| F6 | Zastaví přerušení hlídače sken (TRM, `AWDIE`)? | ne | |

### G. Hodnoty

| # | Otázka | Emulátor | Jak |
|---|---|---|---|
| G1 | Kód při 0 a VDD; rozptyl; vliv kalibrace | přesně 0 a 1023 | 256 převodů na každý vstup, nejmenší, největší a průměr |
| G2 | Vref a Vcal 2/4 a 3/4; Vcal při `CALVOL` = 00 a 11; potřebná vzorkovací doba | 372; 512 a 767; neplatné hodnoty jako 2/4 | obě desky |
| G3 | Režim pinu: měří ADC i pin nastavený jako výstup, plovoucí vstup, se slabým pullem? | režim nehraje roli | IN2, IN3 |
| G4 | Náboj z předchozího kanálu při krátkém vzorkování a slabém zdroji | žádný | 0 a VDD střídavě se slabým pullem |

Zpoždění od `EOC` do přenosu DMA a do obsluhy přerušení se zapíše, ale emulátor se podle něj teď neupraví: patří ke Q1, Q3, Q6 a Q7 ([ukoly/U2A-nalezy.md](ukoly/U2A-nalezy.md)).

### H. Operační zesilovač jako komparátor (P6)

| # | Otázka | Emulátor | Jak |
|---|---|---|---|
| H1 | `OPA_EN`: výstup na PD4 pro všechny kombinace 0 a VDD na PA2 (+) a PA1 nebo PD0 (−), `OPA_NSEL` | ideální, VDD když V+ > V−, jinak 0 V | úroveň PD4 přes ADC IN7 |
| H2 | Vidí výstup zesilovače i `INDR` a vstupy časovače na PD4? V jakém režimu pinu? | ne, jen ADC | |

Kladný vstup 1 (PD7, NRST) se neměří. Zesílení a přesnost bez zdroje napětí změřit nejdou (Q-027).

### Rozhodnutí k soupisu (zadavatel 2026-12-16: „Ano, P5 (a) a P6 (a)“)

- **P5 (šum a nepřesnost):** má emulátor po měření napodobovat i chybu převodníku?
  - (a) **schváleno:** ne. Převod zůstane ideální a opakovatelný; chyba, rozptyl a skutečný Vref obou desek se zapíšou do `docs/ADC.md`;
  - (b) ano, posun a šum jako volitelné nastavení čipu v `board.json`, výchozí vypnuto.
  - Důvod pro (a): dvě desky nestačí na to, aby se z nich dal určit typický čip, a firmware se s ideálním převodníkem ladí snáz. (b) jde doplnit kdykoli později.
- **P6 (rozsah):** co kromě oprav doplnit?
  - (a) **schváleno:** spouště z pinů PD3 a PA2, `DLYR` a krátký oddíl H; varianty na PC2 a PD1 odvodit od změřených a označit jako neměřené;
  - (b) totéž bez oddílu H; zesilovač zůstane v A-057 neověřený;
  - (c) jen opravy toho, co emulátor už umí.
- Ostatní podle rozhodnutí k oddílům 1 a 2: dvě sondy (`probe_adc_a`: A, B, C, G; `probe_adc_b`: D, E, F, H), každá na obou deskách, dva běhy, jedna oprava emulátoru za obě. Propojení desek ani nové součástky nejsou potřeba.

### Výsledky (2026-12-16)

- **Záznamy:** `calibration/2026-12-16/probe-adc-{a,b}-<UID>.log`, v každém souboru dva běhy za sebou (každý začíná řádkem `uid=`). Třídy, časy a příznaky jsou ve všech bězích a na obou deskách stejné; řádky `val…` (syrové kódy) se liší o jednotky.
- **Chování čipu** je popsané v [ADC.md](ADC.md), rozpory s TRM v [QUESTIONS.md](QUESTIONS.md) Q-032; předpoklad A-024 je ověřený, A-057 pro OPA CH32V003 také.
- **Z devíti očekávaných rozdílů se potvrdilo všech devět:** `EOC` s `JEOC`, opakování vložené skupiny s `CONT`, `DLYR`, přerušení běžícího převodu vloženým, fáze ADCCLK, zápis `RSQRx` (`ISQR` ale převod neruší), vložená skupina bez `SCAN`, `CALVOL` po resetu 01, spouště z pinů.
- **Co nikdo nečekal:** kalibrace odečítá rozdíl Vcal a s `CALVOL` = 00 posune všechny výsledky o 100 kódů (G2; dělá to i příklad `adc_injection`); `CAL` trvá 29 ADCCLK, ne 83 (B7); `EOC` je až na konci skupiny (C1); `ADON` spouští i s vnější spouští (E6); po `ADON` se nečeká (B5); časovač spouští výstupem kanálu, ne shodou (E1); `AWD` není trvalý (F4); `JDISCEN` ignoruje `DISCNUM` (D7); `DLYR` zdrží i `JSWSTART` (E3).
- **Emulátor** po přestavbě vypíše obě sondy stejně jako čip (`packages/core/test/adc-chip.test.ts`) až na vyjmenované řádky:

| Řádek | Proč zůstal |
|---|---|
| b `dma.sr` (F3) | `EOC` → přenos DMA trvá na čipu 3 takty, v modelu 0. Patří ke Q7. |
| b `opa.tim2.0` (H2) | Pin v analogovém režimu je na čipu odpojený i od vstupů časovače, v emulátoru jen od `INDR`. **Vyřešeno v oddílu 4** (2026-12-16), řádek už se shoduje. |
| `val.…` s tolerancí | 0, VDD, Vref a Vcal do 10 kódů (`val.smp` do 16), převod v emulátoru je ideální (P5 a). |
| `val.sample.rise`, `val.charge`, `val.mode`, `val.none`, `val.vcal.xx3`, `val.calvol.3` | Nabíjení vzorkovacího kondenzátoru, náboj předchozího kanálu a plovoucího pinu, nepřipojené vstupy: neemuluje se (P5 a). |
| `val.adcpre-late` | Změna `ADCPRE` uprostřed převodu: na čipu platí hned a při zmenšení děličky se ztratí asi 70 taktů, v emulátoru až od dalšího převodu. |
| `val.irq.latency`, `val.opa.*` | Vstup do obsluhy z flash (Q1, Q3); ofset a zpoždění zesilovače. |

- **Nezměřeno a proč:** čas spouště z PC2 (vyhrazený pin, jen slabý pull; že spouští, změřeno je) a spoušť z PD1 (SWIO, odvozeno z rušení ladicím drátem); DMA, které nestíhá (nejkratší převod trvá 28 taktů, přenos 6); napětí mezi 0 a VDD na pinech, zesílení a přesnost OPA (není zdroj, Q-027); kladný vstup OPA na PD7 (NRST); CH32V00x (není čip).
- **Okrajové případy, které emulátor nemá:** zkrácení `SAMPTRx` až po začátku vlastního převodu (předběžný běh: čip převod buď hned ukončí, nebo ho protáhne na 256 taktů ADCCLK); změna `ADCPRE` během převodu.
- **Vedlejší opravy:** ADC CH32V00x má vlastní neměřený model (`adc-v00x.ts`), chování se nezměnilo. Panel registrů ADC ukazuje `DLYR` a neukazuje neexistující `TSVREFE`.
- **Poučení pro další sondy:** (1) Když periferie běží podle vlastních hodin, najdi nejdřív jejich fázi a každý sled na ni zarovnej (`sync()` a `j_align()` v `firmware/probe_common/adc.h`), jinak jsou výsledky náhodné o celou periodu. (2) Zápis na APB ze SRAM stojí 2 takty, počítej s tím v časech od prvního kroku. (3) Pořadí kanálů se dá přečíst ze tří běhů s číslem kanálu zakódovaným do úrovní pinů (`ids()`). (4) Příprava případu sama spouští převody (`UG`, přepnutí mapování): po ní počkej a příznaky smaž až potom. (5) Spoušť na PD1 hýbe ladicí výpis. (6) Záporná hodnota v kroku přepíše jeho kód operace; meze cyklu hlídej.

---

## 4. GPIO, AFIO a EXTI: soupis otázek

**Stav: hotovo 2026-12-16, výsledky na konci oddílu.** Soupis schválil zadavatel s P7 (a), P8 (a) a P9 (a).

Zdroje: TRM kap. 7 (GPIO, AFIO), 6.4 a 6.5.1 (EXTI), 3.4.4 a 3.4.7 (reset a hodiny portů), datasheet tab. 3-16, `packages/core/src/peripherals/gpio.ts`, `afio.ts`, `exti.ts`, `nets/netset.ts`, A-010, A-015, A-036, příklady ch32fun `exti_pin_change_isr`, `cap_touch_exti`, `vector_free_table_irq`. Sloupec **Emulátor** vychází ze čtení kódu. Kde TRM mlčí, je vzorem STM32F1; je to domněnka, ne zdroj.

**Už změřeno** a neopakuje se: příznak EXTI vznikne jen s `INTENR`, zápis 1 do `INTFR` maže i `SWIEVR`, požadavek na přerušení je úroveň samotného `INTFR` (`HWCHECK.EXTI*`, 2026-12-12); výstup zesilovače na PD4 vidí `INDR` a časovač v každém vstupním režimu kromě analogového (`probe_adc_b`); pin časovače bez `CCxE` nebo bez hodin (TIM oddíl 1).

### Jak měřit na jedné desce

| Co | Jak |
|---|---|
| pin jako vstup, a přitom buzený | Zesilovač (OPA) budí **PD4** nezávisle na režimu pinu. Je to jediný silný zdroj úrovně pro pin, který je zrovna vstupem. Úroveň se volí přes PA2 a PA1. Na PD4 jsou i EXTI4, TIM2 CH1 a ETR, TIM1 ETR (přemapování 2). |
| přesná hrana | výstup časovače na PC0, PC3, PC4, PD2, PD3 nebo PD4; okamžik hrany je znám na takt z `CNT` |
| zpoždění | `INDR` a `INTFR` čtené takt po taktu proti této hraně, sled ze SRAM |
| dva piny na jedné čáře EXTI | čára 0: PC0 a PD0; 2: PA2 a PD2; 3: PC3 a PD3; 4: PC4 a PD4. Všechny piny jsou volné. |
| plovoucí pin a slabý pull | pin se nabije vlastním výstupem, pak se přepne na vstup a čte se v rostoucích odstupech |

**Co se měřit nebude:**
- `SWCFG` = 100 (vypnutí ladicího drátu): programátor by ztratil spojení s deskou. Zápisy do `PCFR1` proto drží bity 26:24 vždy na 0.
- Cokoli, co mění režim nebo pull na PD1 a PD7; čte se jen jejich `INDR`.
- Strmost hran pro 2, 10 a 50 MHz a proud výstupů (není osciloskop). Vliv na zpoždění v taktech ano (E4).
- Zkrat dvou výstupů (A-016).

Zámek `LCKR` platí do resetu, proto je v sondě poslední a končí softwarovým resetem.

### Kde už teď čekám rozdíl

Z porovnání TRM s kódem emulátoru (rozhodne měření):

1. **Reset portů a AFIO přes `RCC_APB2PRSTR`** (A4): emulátor ho ignoruje, totéž chybělo u USART1.
2. **Port bez hodin** (A3): emulátor zápis provede a jen varuje. U všech dosud měřených periferií se zápis ztratil.
3. **Zápis bajtu** (A2): emulátor změní jen ten bajt. U TIM, USART a ADC ho čip rozkopíroval do celého registru. U `INTFR` navíc emulátor zápisem dolního bajtu smaže i příznaky čar 8 a 9.
4. **Analogový režim** (B2): vstup časovače, EXTI a USART se v emulátoru na režim pinu neptá.
5. **Falešná hrana EXTI při změně nastavení** (D2): emulátor ji nikdy nevyvolá. Na čipu přepnutí čáry v `EXTICR` na pin s jinou úrovní nejspíš hranu vyrobí.
6. **Dvě periferie na jednom pinu** (B3): v emulátoru vyhraje ta, která zapsala naposled. Na čipu to bude pevné pořadí nebo součet úrovní.
7. **`PA12_RM`** (C3): emulátor bit uloží, ale nic neudělá.
8. **`TIM1_IREMAP`** (C4; LSI na vstupu TIM1 CH1): emulátor bit uloží, ale nic neudělá.
9. **`SWIEVR`** (E3): příznak je v emulátoru hned, na čipu podle měření z 2026-12-13 později, jako po hraně na pinu (Q5).
10. **Plovoucí pin** (F1): emulátor čte hned 0. Na čipu pin drží poslední úroveň, dokud se nevybije.

### A. Registry

| # | Otázka | Emulátor | Jak |
|---|---|---|---|
| A1 | Hodnoty po resetu a které bity registry drží, i pro piny, které na čipu nejsou (PA0, PA3 až PA7) | `CFGLR` a `OUTDR` drží všech 8 pinů; `INDR` neexistujícího pinu je 0 | zápis vzorů a čtení zpět; PD1 a PD7 beze změny |
| A2 | Zápis a čtení bajtu a půlslova ve všech registrech, hlavně `BSHR`, `BCR`, `OUTDR`, `INTFR`, `EXTICR` | změní jen zapsanou část | všechny čtyři adresy |
| A3 | Bez hodin portu nebo `AFIOEN`: ztratí se zápis? co vrátí čtení? budí pin dál svou úroveň? | zápis platí, čtení také, varování `W-CLK` | úroveň pinu přes druhou periferii |
| A4 | Reset přes `RCC_APB2PRSTR`: co vynuluje, kdy pin přestane budit, zruší i zámek `LCKR`? Maže `AFIORST` i EXTI? | **ignoruje se** | |
| A5 | `BSHR` s oběma bity, `BCR`; zapisují i do pinu ve vstupním režimu (volba pullu)? | `BS` vyhrává; ano | |
| A6 | Zámek: správné a chybné sekvence, jiný zápis nebo čtení uprostřed, čtení `LCKK`; chrání i `OUTDR`? jde přidat další pin? | podle TRM; zápis jinam nevadí; `OUTDR` nechrání; další pin nejde | porty A a C, pak reset |

### B. Režimy pinu a cesta vstupu

| # | Otázka | Emulátor | Jak |
|---|---|---|---|
| B1 | `INDR` ve všech 16 kombinacích `CNF` a `MODE`, i v rezervované `CNF` = 11 | analogový 0, rezervovaný jako plovoucí, výstup čte skutečnou úroveň | PD4 buzený zesilovačem, výstupy samy sebou |
| B2 | Které vstupy odpojí analogový režim: EXTI, TIM záchyt a ETR (USART se odvodí, jeho vstup na PD4 není) | **žádné**, jen `INDR` | PD4 |
| B3 | Dvě periferie na jednom pinu v alternativním režimu: kdo budí (PD4: TIM2 CH1, USART CK, TIM1 CH4; PC0: TIM2 CH3, TIM1 CH3, USART TX; PC4: TIM1 CH4, MCO; PD2, PD3) | **poslední zápis vyhrává** | dvojice s opačnými úrovněmi, obě pořadí zapnutí |
| B4 | Co budí pin v alternativním režimu, když jeho jediná periferie mlčí: SPI `NSS` na PC0, I2C `SDA` na PD0, MCO na PC4 | plove, nebo klidová úroveň | pull před přepnutím, pak `INDR` |
| B5 | Otevřený kolektor s 1 a přepnutí z výstupu na vstup s pullem: platí `OUTDR` hned jako volba pullu? | ano | |
| B6 | `INDR` pinu PD7 (NRST) a PD1 (ladicí drát), jen čtení | plovoucí, tedy 0 | |

### C. AFIO

| # | Otázka | Emulátor | Jak |
|---|---|---|---|
| C1 | Které bity `PCFR1` drží; platí přemapování i po vypnutí `AFIOEN`? | podle TRM; ano | bez bitů 26:24 |
| C2 | `EXTICR` s rezervovaným kódem 01 (port B není) a s pinem, který chybí (PA0, PA3) | čára je mrtvá | hrany na PC0, PD0, PC3, PD3 |
| C3 | `PA12_RM` = 1: přestanou PA1 a PA2 fungovat jako GPIO, EXTI a výstup časovače? | **nic** | |
| C4 | `TIM1_IREMAP`: nahradí LSI pin CH1, i pro filtr, enkodér a spouštění? Kmitočet LSI obou desek | **nic** | záchyt TIM1 CH1 |
| C5 | Přemapování za běhu časovače: kdy se uvolní starý pin a začne budit nový; vznikne přepnutím vstupu hrana? | hned; hrana podle úrovní | |

### D. EXTI

| # | Otázka | Emulátor | Jak |
|---|---|---|---|
| D1 | Hrana při `INTENR` = 0: pamatuje si ji čip a nastaví příznak po pozdějším zapnutí? Totéž pro `SWIEVR` | ne | |
| D2 | **Falešná hrana** po změně `RTENR`, `FTENR`, `EXTICR`, režimu pinu (analogový a zpět), pullu a hodin portu, když se úroveň liší | nikdy; jen změna úrovně na síti | obě úrovně, obě hrany |
| D3 | `SWIEVR`: druhý zápis 1 bez smazání; zápis 0; zápis 1 při stojícím příznaku; čáry 8 a 9 a jejich přerušení 17 a 21 | jen změna 0 na 1 | |
| D4 | Smazání příznaku v taktu, kdy přichází nová hrana: ztratí se? | rozhodne pořadí událostí | hrana časovače posouvaná po taktu |
| D5 | Nejkratší pulz, který čára zachytí; dvě hrany těsně za sebou | každý | pulz časovače 1 až 4 takty |
| D6 | Víc čar naráz, obě hrany na jedné čáře, nová hrana při stojícím příznaku | jedno přerušení pro čáry 0 až 7; další hrana se ztratí | |
| D7 | **Pozdní smazání příznaku:** vstoupí se do obsluhy znovu, když je `INTFR` smazán těsně před `mret`? Kolik taktů stačí? | podle zpoždění žádosti (J4) | 0 až 6 `nop` mezi smazáním a `mret` |
| D8 | `EVENR`: událost před `wfe` se zapamatuje? probudí i bez `INTENR`? Co když jsou zapnuté oba? | ano; ano; obojí | s pojistkou IWDG |
| D9 | Funguje EXTI bez `AFIOEN` nebo bez hodin portu? | ano | nastavit, vypnout hodiny, hrana |

### E. Časy

| # | Otázka | Emulátor | Jak |
|---|---|---|---|
| E1 | Od hrany na pinu do `INDR` | 2 takty, **odhad**; dosud se změřilo jen „nejvýš 2“ | hrana časovače, čtení po taktu |
| E2 | Od hrany na pinu do `INTFR` | 2 takty (změřeno nepřímo přes přerušení) | totéž |
| E3 | Od zápisu `SWIEVR` do `INTFR` | 0 | čtení po taktu |
| E4 | Od zápisu `BSHR` do změny pinu, pro tři rychlosti `MODE` a pro push-pull i otevřený kolektor | 0 | záchyt časovačem na témže pinu |
| E5 | Doba přeběhu přes slabý pull-up a pull-down (asi 45 kΩ a kapacita pinu) | 0 | výstup na jednu úroveň, pak opačný pull |

Vstup do přerušení (Q1, Q3) se neměří, patří k revizi časování.

### F. Plovoucí pin

| # | Otázka | Emulátor | Jak |
|---|---|---|---|
| F1 | Jak dlouho pin po odpojení drží 0 a 1 (`HWCHECK.FLOAT`); liší se po výstupu a po pullu? | nedrží, čte 0 | odstupy od 1 µs do 10 s, všechny volné piny |
| F2 | Co čte nikdy nebuzený pin po resetu a je to stálé? | 0 | 256 čtení na každém volném pinu |
| F3 | Vyrobí pomalé vybíjení víc hran EXTI? | ne | počet příznaků během vybíjení |

### Rozhodnutí k soupisu (zadavatel 2026-12-16: „Ano, všude (a)“)

- **P7 (plovoucí pin a slabý pull):** má emulátor po měření napodobovat i náboj pinu a pomalý přeběh přes pull?
  - (a) **schváleno:** ne. Plovoucí pin bude číst dál 0 s varováním A-015 a pull přepne hned; změřené doby se zapíšou do dokumentace;
  - (b) pin drží poslední úroveň, dokud ho něco nezačne budit, varování zůstane;
  - (c) jako (b) a navíc doba přeběhu přes pull a doba vybití z nastavení desky.
  - Důvod pro (a): obě doby závisejí na drátech, desce a teplotě, takže přesné číslo by neplatilo jinde. Firmware, který na tom stojí, má většinou chybu a varování ji ukáže lépe než náhodou správná hodnota. Cena: `cap_touch_exti` (dotyk měřený dobou přeběhu) bude v emulátoru dál jen běžet bez užitečného výsledku.
- **P8 (zpoždění vstupu a `SWIEVR`):** smí se změřené časy E1 až E3 rovnou přenést?
  - (a) **schváleno:** ano. `sync.gpio.indr` dostane změřenou hodnotu místo odhadu a `SWIEVR` se zpozdí jako hrana na pinu, což je varianta a) otázky Q5. Zbytek modelu časování (Q1 až Q4, Q6 až Q8) zůstane beze změny;
  - (b) jen zapsat a nechat na revizi časování.
  - Důvod pro (a): jde o chování vstupní cesty pinu, ne o rychlost procesoru, a bez toho by test proti čipu musel tyto řádky vyjímat. Kdyby to posunulo už změřené latence přerušení, neupraví se nic a rozhodne zadavatel.
- **P9 (rozsah):** co kromě oprav doplnit?
  - (a) **schváleno:** `PA12_RM` a `TIM1_IREMAP` (LSI do TIM1, hodí se i pro příští bod, hodiny);
  - (b) jen opravy; u obou bitů ohlásit varování, že se neemulují.

Ostatní podle rozhodnutí k oddílům 1 až 3: dvě sondy (`probe_gpio_a`: A, B, C; `probe_gpio_b`: D, E, F), každá na obou deskách, dva běhy, jedna oprava emulátoru za obě. Propojení desek ani nové součástky nejsou potřeba. Chování CH32V00x se nezmění, dokud ho nikdo nezměří; kde kód sdílí, zůstane mu dnešní varianta.

### Výsledky (2026-12-16)

- **Záznamy:** `calibration/2026-12-16/probe-gpio-{a,b}-<UID>.log`, v každém souboru dva běhy za sebou (každý začíná řádkem `uid=`). Všechny řádky jsou ve všech bězích a na obou deskách stejné kromě `val.…` (kmitočet LSI, napětí, doby přeběhu a vybití).
- **Chování čipu** je popsané v [GPIO.md](GPIO.md), rozpory s TRM v [QUESTIONS.md](QUESTIONS.md) Q-033; předpoklady A-010, A-015 a A-036 jsou ověřené.
- **Z deseti očekávaných rozdílů se potvrdilo devět:** reset portů, port bez hodin, zápis bajtu, analogový režim, falešná hrana, dvě periferie na pinu (součet úrovní), `PA12_RM`, `TIM1_IREMAP`, plovoucí pin. `SWIEVR` (bod 9) je v `INTFR` vidět hned za zápisem jako dřív, zpoždění 2 taktů ukazuje přerušení (`J4.EXTI.*`).
- **Co nikdo nečekal:** zámek `LCKR` na čipu není; EXTI běží bez `AFIOEN`; `SWIEVR` je úroveň, kterou chytí i pozdější `INTENR`; přemapování časovače je hrana na jeho vstupu; mazání a vypínání EXTI má kolem hrany okno 2 až 3 taktů; NSS s `SSOE` čeká v 1 na první přenos; PD7 má pull-up; port A drží jen bity PA1 a PA2.
- **Emulátor** po opravě vypíše obě sondy stejně jako čip (`packages/core/test/gpio-chip.test.ts`) až na vyjmenované řádky:

| Řádek | Proč zůstal |
|---|---|
| a `z.reserved`, `z.silent`, `z.pa12.switch`, b `z.capture.od`, `z.capture.cfglr` | Pin, který nikdo nebudí, drží na čipu náboj, v emulátoru čte 0 (P7 a). |
| b `sleep.after-irq` | Po spánku, který ukončilo přerušení, se další `WFE` na čipu vrátí hned: přerušení po sobě nechá událost. Patří k jádru (bod 8 pořadí, A-037). |
| `val.lsi.*` | LSI desek má 116,6 a 122,0 kHz, emulátor typických 128 kHz. Které hrany se počítají a které ne, sedí. |
| `val.pull.*`, `val.float.*`, `val.pa12*` | Doba přeběhu, vybíjení a napětí plovoucího pinu se nenapodobují (P7 a). |
| `val.pd1` | SWIO drží v 1 programátor. |

- **Stará výjimka `opa.tim2.0`** v `adc-chip.test.ts` (pin v analogovém režimu) je vyřešená a vyřazená.
- **P8 (zpoždění):** `sync.gpio.indr` = 2 potvrzeno, hodnota se nezměnila, jen už není odhad. `SWIEVR` jde přes `sync.exti`; žádná naměřená latence v `calibration-chip.test.ts` se tím nepohnula, jen předpověď etapy 4 (`J4.EXTI.*`) se přiblížila čipu. Zbytek časování je beze změny.
- **Nezměřeno a proč:** analogový režim na vstupech USART, SPI, I2C a na spoušti ADC (vyhrazené piny, nebo pin nejde v analogovém režimu budit; odvozeno od časovačů a EXTI, spoušť ADC zůstala postaru); `SWCFG` = 100; strmost hran a proud; zpoždění `BSHR` → `INDR` pod 2 takty (schované za zápisem); pozdní smazání příznaku s `HPE`; CH32V00x (není čip).
- **Vedlejší opravy:** MCO se sčítá s výstupem TIM1 na PC4; SPI bez hodin nebudí piny; NSS mastera.
- **Poučení pro další sondy:** (1) Pin, jehož port nemá hodiny nebo je odpojený, čti přes ADC (`lv()` v `firmware/probe_common/gpio.h`). (2) PC0 na obou deskách něco stahuje k zemi, pro plovoucí stavy a pull se nehodí. (3) Výstup s periodou 2 takty (MCO) čte `INDR` pořád ve stejné fázi; jestli kmitá, pozná EXTI. (4) Závody měř hranou časovače, ne zápisem `BSHR`, ten dovolí jen odstupy od 2 taktů. (5) Případ po případu resetuj i periferii, na kterou se zrovna nedíváš: zapomenutý `MODF` z předchozího kroku zkazil první měření NSS.


---

## 5. RCC, hodiny, SysTick a MCO: soupis otázek

**Stav: hotovo 2026-12-16, výsledky na konci oddílu.** Schváleno zadavatelem 2026-12-16 („Ano, všude (a)“: P10 a, P11 a, P12 a).

Zdroje: TRM kap. 3 (RCC), 6.5.4 (SysTick), 17 (EXTEN), datasheet tab. 3-9 až 3-12, `packages/core/src/peripherals/rcc.ts`, `systick.ts`, `mco.ts`, `lsi.ts`, `exten.ts`, A-028, A-031, A-032, A-047, Q-005, ch32fun `SystemInit` (`ch32fun.c:2160–2245`), příklady `hsitrim`, `mco_clock_output`, `sysclk_config`, `external_crystal`, `systick_irq`. Sloupec **Emulátor** vychází ze čtení kódu, sonda v něm zatím neběžela.

**Už změřeno** a neopakuje se: `RCC_CFGR0` = 0x20 a HCLK 8 MHz po resetu (A-031); reset a hodiny DMA, TIM, USART, ADC, GPIO a AFIO přes registry RCC (oddíly 1 až 4); zpoždění a opakování `SWIE` (A-036); doby čtení a zápisu registrů SysTick (etapy 1 až 4); kmitočet LSI proti HSI (116,6 a 122,0 kHz); MCO se na PC4 sčítá s výstupem TIM1.

### Jak měřit na jedné desce

| Co | Jak |
|---|---|
| nezávislé hodiny | **LSI** na vstupu TIM1 CH1 (`TIM1_IREMAP`). LSI nezávisí na HSI, PLL ani `HPRE`, takže poměr HCLK : LSI ukáže každou změnu HCLK. Přesnost omezuje kolísání LSI, proto průměr přes mnoho period. |
| skutečný kmitočet | čip vypíše značku po pevném počtu taktů a počítač změří čas mezi značkami přes desítky sekund; tak se zjistí HSI, a z něj LSI |
| vysoký kmitočet na MCO | PC4 čtený TIM1 CH4 a EXTI4 při známém HCLK. HSI při HCLK 48 MHz má periodu 2 takty. Kmitočet stejný nebo vyšší než HCLK se takto přímo změřit nedá, zjistí se jen, jestli výstup kmitá. |
| doba náběhu PLL a LSI | SysTick od zápisu zapínacího bitu do příznaku |
| SysTick sám | čtení `CNT` a `SR` takt po taktu ze SRAM, pro srovnání TIM2 na HCLK |
| HSE bez krystalu | viz P10 |

**Pojistka.** Část případů může čipu zastavit hodiny. Před každým takovým případem běží IWDG (má vlastní LSI), číslo případu je v SRAM a po resetu sonda pokračuje dalším. Výsledek „čip se zastavil“ je platná odpověď. Kdyby nepomohl ani IWDG, stačí vypnout a zapnout napájení přes programátor.

**Co se měřit nebude:**
- Skutečný krystal, jeho náběh a tolerance (Q-027, krystal není).
- `LATENCY` = 0 při 48 MHz a kmitočty nad 48 MHz (mimo povolené meze).
- `LDOTRIM` v `EXTEN_CTR` (napětí jádra); zápisy ho nechají beze změny.
- Reset od watchdogů a ze standby, AWU: bod 7 pořadí. `LKUPEN` a zastavení SysTick v ladění: bod 8.

### Kde už teď čekám rozdíl

1. **Přerušení RCC (vektor 19) v emulátoru chybí** (D1): `HSIRDYF`, `PLLRDYF`, `LSIRDYF` i jejich povolovací bity se ukládají, přerušení ale nikdo nevyvolá.
2. **`SW` na zdroj, který ještě neběží** (B3): emulátor zápis uloží, ale k přepnutí už nedojde, ani když se zdroj rozběhne. Na čipu se podle TRM jen nemá přepínat předčasně; podle vzoru STM32F1 se přepne, jakmile je zdroj připravený.
3. **Přerušení SysTick je v emulátoru hrana** (E5): vznikne jen v okamžiku shody. U EXTI se ukázala úroveň; když bude i tady, obsluha, která nesmaže `CNTIF`, se bude volat stále dokola a zapnutí `STIE` při stojícím `CNTIF` přerušení vyvolá.
4. **Vypnutí LSI a HSE** (C3): TRM říká, že příznak připravenosti zmizí až za 3 takty LSI (6 taktů HSE), v emulátoru hned.
5. **Zápis bajtu** do registrů RCC a SysTick (A2): emulátor změní jen ten bajt, u dosud měřených periferií ho čip rozkopíroval.
6. **`RCC_AHBPCENR`** (A1): po resetu je 0x14, ale emulátor drží jen bity 0 a 2, takže po prvním zápisu bit 4 zmizí.
7. **`RCC_AHBPCENR.SRAMEN`** (A4): v emulátoru nedělá nic.
8. **`HSICAL`** je v emulátoru 0x80, desky mají 0x58 (A) a 0x42 (B). Rozhoduje jen o tom, co program přečte.
9. **`EXTEN_CTR`** (A5): emulátor uloží všech 32 bitů, po resetu 0. TRM uvádí po resetu 0xA00.
10. **Doba zachycení PLL** (C1): 100 µs je odhad bez zdroje (Q-005).

### A. Registry

| # | Otázka | Emulátor | Jak |
|---|---|---|---|
| A1 | Hodnoty po resetu a které bity registry drží, i rezervované (`PPRE` v `CFGR0` 10:8, `AHBPCENR` bit 4, `APBxPRSTR`) | podle TRM, navíc `CFGR0` 10:8 | zápis vzorů a čtení zpět |
| A2 | Zápis bajtu a půlslova v RCC a v SysTick | změní jen zapsanou část | všechny čtyři adresy |
| A3 | Co z RCC a SysTick vynuluje softwarový reset (`LSION`, `HSITRIM`, PLL, `STK_CTLR`, `CNT`, `CMP`) a liší se reset přes `PFIC_CFGR` a `PFIC_SCTLR`? | všechno, oba stejně | stav uložený na první instrukci po resetu |
| A4 | `SRAMEN` = 0 za běhu: přestane SRAM odpovídat, nebo platí jen ve spánku? | nic | čtení z kódu ve flash, s pojistkou |
| A5 | `EXTEN_CTR`: hodnota po resetu a které bity drží (bez `LDOTRIM` a `LKUPEN`) | 0; drží všechny | |
| A6 | `RMVF`: zůstane zapsaný jako 1? vzniknou při něm nové příznaky resetu? | nepamatuje si ho; ano | dva softwarové resety za sebou |

### B. Systémové hodiny

| # | Otázka | Emulátor | Jak |
|---|---|---|---|
| B1 | Skutečný dělicí poměr všech 16 hodnot `HPRE` | podle TRM | HCLK proti LSI |
| B2 | Dělají něco bity `CFGR0` 10:8 (předdělička APB jako u větších čipů)? | ne | TIM1, TIM2 a SysTick proti sobě |
| B3 | `SW` na nepřipravený zdroj: co ukáže `SWS`, přepne se později samo, nebo se čip zastaví? Totéž `SW` = 11 | **nepřepne se nikdy**, varování | PLL zapnutý těsně před `SW`; HSE bez krystalu; s pojistkou |
| B4 | Za kolik taktů po `SW` platí `SWS` a kolik času přepnutí stojí | hned, nic | čtení `SWS` po taktu, SysTick proti LSI |
| B5 | Vypnutí zdroje, který se používá: `HSION` při SYSCLK z HSI, `HSION` při PLL z HSI, `PLLON` při SYSCLK z PLL | ignoruje se s varováním | s pojistkou |
| B6 | `PLLSRC` změněný za běhu PLL | ignoruje se s varováním | čtení zpět a HCLK |
| B7 | Změna `HPRE` za běhu: nastane hned a ovlivní to běžící časovač a děličku /8 SysTicku? | hned, fáze děličky drží | SysTick proti TIM2 |

### C. Náběhy a kmitočty

| # | Otázka | Emulátor | Jak |
|---|---|---|---|
| C1 | Doba od `PLLON` do `PLLRDY`, 100 opakování; liší se první zapnutí? | 100 µs, **odhad** | SysTick |
| C2 | Doba od `LSION` do `LSIRDY`, 100 opakování | 80 µs (datasheet) | SysTick |
| C3 | Kdy po vypnutí zmizí `LSIRDY`, `PLLRDY` a `HSERDY`; co když se zdroj hned zase zapne? | hned | čtení po taktu |
| C4 | Krok `HSITRIM`: kmitočet pro všech 32 hodnot, rovnoměrnost, kdy změna platí | 60 kHz na krok, hned | HCLK proti LSI |
| C5 | Skutečný kmitočet HSI a LSI na obou deskách, po zapnutí a po několika minutách | 24 MHz a 128 kHz | značky pro počítač |

### D. Přerušení RCC, CSS a HSE

| # | Otázka | Emulátor | Jak |
|---|---|---|---|
| D1 | Příznaky `LSIRDYF`, `HSIRDYF`, `PLLRDYF`: vzniknou i bez povolení? Je přerušení 19 úroveň příznaku? Vyvolá ho i pozdější povolení? | příznak ano, **přerušení nikdy** | |
| D2 | Mazání: bity `xxRDYC`, zápis do samotných příznaků, smazání při běžícím zdroji | jen bity `xxRDYC` | |
| D3 | `HSEON` bez krystalu: zůstane `HSERDY` v 0? přestanou PA1 a PA2 fungovat jako GPIO? | v 0; fungují dál | |
| D4 | `HSEBYP` s hodinami na OSC_IN (PA1): za jak dlouho přijde `HSERDY`, co dělá `HSEBYP` zapsaný při `HSEON` = 1? | 6 taktů HSE; ignoruje se | podle P10 |
| D5 | PLL z HSE a MCO z HSE: skutečný kmitočet | dvojnásobek a jednonásobek | podle P10, hodiny 4 až 8 MHz |
| D6 | Výpadek HSE s `CSSON`: za jak dlouho přijde NMI, `CSSF`, vypnutí HSE a PLL, návrat na HSI; `CSSC`; opakuje se NMI, dokud `CSSF` stojí? | hned; jedno NMI | podle P10 |
| D7 | Výpadek HSE se `CSSON` a brzda TIM1 (TRM 3.3.6) | neemuluje se | podle P10, TIM1 bez vnější brzdy |
| D8 | Výpadek HSE **bez** `CSSON`, když z něj běží SYSCLK: zastaví se čip? | běží dál s varováním | podle P10, s pojistkou |

### E. SysTick

| # | Otázka | Emulátor | Jak |
|---|---|---|---|
| E1 | První tik po `STE`, pro HCLK a HCLK/8; běží dělička /8 volně, nebo ji nuluje zápis `CTLR` či `CNT`? | fáze od posledního zápisu `CTLR` nebo `CNT` | čtení po taktu, zápis posouvaný o 0 až 7 taktů |
| E2 | Perioda se `STRE`: `CMP` + 1 tiků? a pro `CMP` = 0 a 1 | `CMP` + 1 | |
| E3 | Okamžik `CNTIF` proti `CNT` == `CMP`, pro HCLK i HCLK/8 | tentýž takt | |
| E4 | Shoda bez počítání: zápis `CMP` = `CNT`, zápis `CNT` = `CMP`, za běhu i ve stoje; `CMP` = 0 po resetu; `CNT` > `CMP` se `STRE` | příznak jen při dopočítání; doběhne do 2³² | |
| E5 | **Přerušení 12: úroveň, nebo hrana?** Zapnutí `STIE` při stojícím `CNTIF`; obsluha, která `CNTIF` nesmaže; smazání `CNTIF` při čekajícím přerušení | **hrana** při shodě | počet vstupů do obsluhy |
| E6 | Pozdní smazání `CNTIF` těsně před `mret` | jedno přerušení | 0 až 6 `nop` |
| E7 | `SR`: zápis 1, zápis 0 v taktu shody, zápis jiných bitů | 1 nic; pořadí událostí | posun po taktu |
| E8 | Které bity `CTLR` čip drží (počítání dolů a `INIT`, které mají větší čipy WCH); čtení adres +0x0C a +0x14 | jen bity z TRM; 0 | |
| E9 | Přetečení přes 2³², zastavení a nové spuštění `STE`, zápis `CNT` za běhu | pokračuje od hodnoty | |

### F. MCO

| # | Otázka | Emulátor | Jak |
|---|---|---|---|
| F1 | Které zdroje kmitají pro všech 8 hodnot `MCO`; je 111 celý kmitočet PLL, nebo polovina? | 100 až 111 podle TRM, 111 celý | PC4 |
| F2 | Režim pinu: push-pull, otevřený kolektor, rychlosti `MODE`; bez hodin portu | jen push-pull | s pullem |
| F3 | Zdroj, který neběží (HSE, PLL): úroveň pinu | plove | pull, pak `INDR` |
| F4 | Přepnutí zdroje a SYSCLK za běhu: vznikne krátký pulz? | nový úsek začíná 1 | EXTI4 |
| F5 | MCO ze SYSCLK při `HPRE` > 1 ukazuje SYSCLK, ne HCLK? | SYSCLK | HCLK/8, perioda by jinak byla jiná |

### Rozhodnutí k soupisu (zadavatel 2026-12-16: „Ano, všude (a)“)

- **P10 (HSE bez krystalu):** bez hodin na PA1 (OSC_IN) zůstanou D4 až D8, tedy i CSS, nezměřené.
  - (a) **schváleno:** zkusit hodiny z vlastního čipu bez drátů. PA1 je zároveň výstup TIM1 CH2, takže časovač může na pin dát 4 až 24 MHz a `HSEBYP` si je možná přečte z téhož pinu. Jestli to čip dovolí, se zjistí hned na začátku. Když ne, HSE a CSS zůstanou podle TRM s poznámkou „neověřeno“;
  - (b) jeden drát na desce A z PC4 (MCO) na PA1. Výsledek je jistější a čip jde z HSE trvale provozovat jako ze SYSCLK. Drát se musí po měření odpojit;
  - (c) HSE a CSS neměřit.
  - Důvod pro (a): nestojí nic a nepotřebuje zásah do desky. Drát se dá doplnit později, hodí se k propojení desek v bodě 9.
- **P11 (kmitočet LSI):** obě desky jsou 5 a 9 % pod 128 kHz, datasheet dovoluje 100 až 150 kHz. V emulátoru je 128 kHz pevně, takže program s IWDG nebo AWU nikdy nepotká skutečný rozptyl.
  - (a) **schváleno:** výchozí hodnota zůstane 128 kHz, kmitočet půjde nastavit u čipu na desce (`clock.lsiHz`) a režim variací ho bude losovat v mezích datasheetu, stejně jako dnes HSI. Doby náběhu PLL a LSI se nahradí změřenými;
  - (b) jen nahradit doby náběhu změřenými.
  - Důvod pro (a): watchdog nastavený příliš těsně je častá chyba, kterou jinak odhalí až konkrétní kus.
- **P12 (zastavené hodiny):** když měření ukáže, že si program může hodiny zastavit (B3, B5, D8), co s tím v emulátoru?
  - (a) **schváleno:** udělat to jako čip. Jádro i periferie stojí, emulátor to ohlásí varováním s příčinou a čip probudí jen reset (IWDG, NRST, vypnutí napájení);
  - (b) nechat dnešní chování: zápis se ignoruje a přijde varování.
  - Důvod pro (a): program, který na čipu zamrzne, nesmí v emulátoru projít. Kdyby čip zápis také ignoroval, není co rozhodovat.

Ostatní podle rozhodnutí k oddílům 1 až 4: dvě sondy (`probe_rcc_a`: A, B, C; `probe_rcc_b`: D, E, F), každá na obou deskách, dva běhy, jedna oprava emulátoru za obě. Option bytes se nemění. Chování CH32V00x se nezmění, dokud ho nikdo nezměří. Časování CPU se nemění; kdyby něco z B4 nebo E1 posunulo už změřené časy, neupraví se nic a rozhodne zadavatel.

### Výsledky (2026-12-16)

- **Záznamy:** `calibration/2026-12-16/probe-rcc-{a,b}-<UID>.log`, v každém souboru dva běhy za sebou. Všechny řádky jsou ve všech bězích a na obou deskách stejné kromě `val.…` (kmitočty, doby náběhu, fáze děličky /8, napětí). C5 je zvlášť v `probe-rcc-clock-<UID>.log`.
- **Chování čipu** je popsané v [RCC.md](RCC.md), rozpory s TRM v [QUESTIONS.md](QUESTIONS.md) Q-034; předpoklady A-028, A-031, A-032 a A-047 jsou ověřené (co ne, je u nich napsáno), Q-005 uzavřená.
- **P10 (a) se povedlo:** HSE si hodiny z TIM1 CH2 přečte z téhož pinu PA1, s `HSEBYP` i bez něj, od 1 do 12 MHz. D4 až D7 jsou změřené; D8 a přechod z HSE na HSI (část D6) jen s omezením: časovač, který hodiny dělá, stojí s HCLK.
- **P12:** přes `SW`, `HSION`, `PLLON` a `PLLSRC` si program hodiny zastavit nemůže, emulátor takový zápis ignoruje dál. Zastaví je `PWRRST` a ztráta HSE bez CSS; to dělá i emulátor (`W-RCC-STOP`).
- **Deset očekávaných rozdílů:** potvrdilo se šest: přerušení RCC (1), `SW` čeká na zdroj (2), SysTick je úroveň (3), `EXTEN_CTR` po resetu (9, ale 0x40, ne 0xA00), doba PLL (10) a zápis bajtu u SysTicku (5, jenže se ztratí; u RCC platí jen ten bajt). `LSIRDY` mizí hned jako v emulátoru (4), `AHBPCENR` je po resetu 4 (6) a `SRAMEN` nedělá nic ani na čipu (7). `HSICAL` (8) se dál liší, rozhoduje jen o tom, co program přečte.
- **Co nikdo nečekal:** `PWRRST` zastaví čip; DMA ve spánku stojí; `CNT` a `CMP` přežijí reset; `HSERDY` čeká 1,024 ms; příznaky připravenosti vzniknou jen s povoleným přerušením; PLL je zdvojovač s krátkými pulzy; CSS nebrzdí TIM1; bit 15 `EXTEN_CTR` je zámek do vypnutí napájení.
- **Emulátor** po opravě vypíše obě sondy stejně jako čip (`packages/core/test/rcc-chip.test.ts`), první sondu bez výjimky, druhou až na tyto řádky:

| Řádek b | Proč zůstal |
|---|---|
| `css.sys-hse`, `css.sys-pll` | Čip zůstane stát i s `CSSON`, protože se s HCLK zastaví i hodiny pro HSE. Emulátor se drží TRM; ověří to dvě desky ([ukoly/U3-dve-desky.md](ukoly/U3-dve-desky.md)). |
| `mco.hse`, `mco.shape.*`, `mco.on.*`, `mco.off` | HSE emulátoru je z nastavení desky, ne z pinu PA1, jeho fáze tedy není fáze čipu; výstup PLL je obdélník, na čipu krátké pulzy. |
| `mco.code`, `mco.sysclk` | Pin bez budiče drží na čipu náboj (P7 a); kmitočet od poloviny HCLK výš emulátor vzorkuje s časem zaokrouhleným na 1 ns; ADC nevidí strmost hrany. |
| `hse.pins.1` | OSC_OUT (PA2) ukazuje obrácenou úroveň PA1, jen když oscilátor běží bez krystalu. |
| `val.sw.cost.*`, `val.css.time`, `val.mco.swing.*`, `val.pll.dead-hse`, `val.first` | Doba přepnutí hodin (0,1 µs), doba CSS (1 až 2 µs), strmost pinu, pulzy PLL, hodnoty jednoho kusu. |

- **Časování:** žádný už změřený čas se nepohnul (`calibration-chip.test.ts`, `sleep-chip.test.ts` beze změny). `CNTIF` je na čipu vidět o takt později, než ho emulátor dával; žádost o přerušení ale zůstala, kde byla, protože parametry `irq.*` jsou měřené od `CNT` = `CMP`. Cena přepnutí hodin (B4) je v tabulce „Vrátit se při změně časování“ ([ukoly/U2A-nalezy.md](ukoly/U2A-nalezy.md)).
- **P11 v praxi:** losované LSI mění i výsledky sérií se `standalone`: firmware s IWDG a malou rezervou teď selže u víc semínek než dřív (`firmware/wdg_margin`, `apps/cli/test/cli.test.ts`). To je záměr.
- **Nezměřeno a proč:** krystal (není); CSS, když z HSE běží SYSCLK (viz výš); náběh HSI a `HSIRDYF` (HSI se nedá vypnout, dokud z něj čip běží); `LDOTRIM`, `LKUPEN`, bity 8 až 11 `EXTEN_CTR` (zákaz, sousedi `LDOTRIM`); přesný kmitočet MCO od HCLK výš; DMA ve spánku bez programátoru; CH32V00x (není čip).
- **Jedna nehoda:** předběžná verze sondy zapsala do `EXTEN_CTR` bajt 4 na adresu +2. Čip bajt rozkopíroval, a tím se na pár µs nastavil `LDOTRIM`, na který se sahat nemělo, na obou deskách (`probe-rcc-exten15.log`). Hned další zápis ho vrátil na 0. Konečná sonda píše do `EXTEN_CTR` jen slova.
- **Poučení pro další sondy:** (1) Než případ zastaví hodiny, počkej, až programátor přečte poslední znaky, a po resetu mu dej 0,5 s, jinak je opakuje nebo ztratí; totéž při HCLK pod 1 MHz a po změně `HSITRIM`. (2) Stav z první instrukce po resetu chytá `probe_common/startup_rcc.S`, výsledky přežijí v posledních 192 bajtech SRAM (`rcc.h`, `struct keep`). (3) LSI stojí na TIM1 (`TIM1_IREMAP`) jako nezávislé hodiny, ale má-li běžet IWDG, nejde vypnout. (4) `Delay_Us` používá SysTick: v případech, které ho mění, čekej na `nop`. (5) Zápis bajtu do neznámého registru může trefit zakázaný bit: registry s takovými bity piš jen po slovech. (6) Po `minichlink -t -f` se deska A ozvala až po dvojím `minichlink -3`.

---

## 6. FLASH a option bytes: soupis otázek

**Stav: hotovo 2026-12-17, výsledky na konci oddílu.** Schváleno zadavatelem 2026-12-17 („Ano, všude (a)“: P13 a, P14 a, P15 a, P16 a).

Zdroje: TRM kap. 16, datasheet tab. 3-14 a 3-15, `packages/core/src/peripherals/flashreg.ts`, `optionbytes.ts`, `packages/core/src/bus/bus.ts`, A-025, A-045, Q-015, `ch32v003hw.h`, příklady `flashtest`, `optionbytes`, `optiondata`, `bootload`, `minichlink.c`. Sloupec **Emulátor** vychází ze čtení kódu, sonda v něm zatím neběžela.

**Už změřeno** a neopakuje se: tovární `USER` = 0xF5, `RDPR` = 0xA5 a `FLASH_OBR` = 0x03FFFFD4; po zapnutí napájení proběhne tovární bootloader, po ostatních resetech ne (`docs/PROGRAMATOR.md`); doby čtení a zápisu `FLASH_ACTLR` a čtení dat z flash (etapy 1 až 4). Rychlé mazání a programování stránky používá `firmware/wake_probe` a na čipu funguje, doby ale nikdo neměřil.

### Jak měřit

| Co | Jak |
|---|---|
| kam se píše | poslední dva sektory, 0x08003800 až 0x08003FFF. Sonda se musí vejít pod ně (14 KB). |
| co dělá čip během operace | kód v SRAM, vektory přerušení také v SRAM. Pro srovnání tentýž kód ve flash. |
| doba operace | SysTick od `STRT` (nebo od zápisu do flash) do `BSY` = 0; TIM2 vedle toho ukáže, jestli periferie běží dál |
| výjimka při zakázaném přístupu | obsluha výjimky zapíše `mcause`, `mepc` a `mtval` a pokračuje dalším případem |
| mazání celé flash | poslední případ, ze SRAM. Smaže i sondu, výsledek proto vypíše krátký kód v SRAM. Před druhým během se sonda nahraje znovu. |
| stav po resetu | číslo případu a výsledky v SRAM za resetem, jako v `probe_rcc_a` |

**Opotřebení.** Datasheet zaručuje 10 000 cyklů. Žádná stránka se za jeden běh nesmaže víc než stokrát a opakovaná měření se střídají po stránkách. Mazání celé flash a option bytes proběhnou nejvýš v desítkách cyklů.

**Co se měřit nebude:**
- **Zapnutí ochrany čtení** (`RDPR` jiné než 0xA5) a její zrušení: smaže flash, pravidlo zadavatele.
- **Zápis do oblasti bootloaderu** 0x1FFFF000. Čip ho po odemčení dovolí (píše tam `minichlink` i příklad `bootload`) a tovární bootloader by se tím zničil.
- `RST_MODE`: zapne reset na PD7 (NRST), na který se nesahá.
- `LATENCY` = 0 nad 24 MHz; programování při VDD mimo napájení z programátoru; programování s vypnutým HSI (jen z HSE, krystal není).
- Výpadek napájení během zápisu a životnost.

### Kde už teď čekám rozdíl

1. **Doby operací** (C1): emulátor má 100 µs na půlslovo, 1 ms na stránku a 10 ms na mazání celé flash, všechno odhady. Datasheet uvádí pro všechny čtyři operace stejně 2,4 až 3,1 ms. Programování po půlslovech je tedy na čipu asi třicetkrát pomalejší než v emulátoru.
2. **Jádro při operaci nestojí** (C2): v emulátoru program ve flash běží dál a může čekat na `BSY`. Na čipu nejspíš stojí, dokud operace neskončí (naznačuje to komentář ve `flashtest`), a přerušení se o tu dobu zpozdí. Viz P14.
3. **Přerušení FLASH (vektor 18) chybí** (D1): `EOPIE` a `ERRIE` se ukládají, přerušení ale nikdo nevyvolá.
4. **Špatný klíč** (A3): podle TRM zamkne řadič až do resetu a vyvolá chybu sběrnice. V emulátoru jde odemknutí hned zopakovat.
5. **Zápis jinak než po půlslovech** při `PG` (B2): podle TRM chyba sběrnice. V emulátoru se zápis ignoruje s varováním.
6. **Zápis do registrů při `BSY` = 1** (A5): TRM ho zakazuje, emulátor ho přijme a nová operace tu předchozí zruší.
7. **`BUFLOAD`** (B5): v emulátoru nedělá nic, slovo je v bufferu už po zápisu. Program, který na `BUFLOAD` zapomene, tak v emulátoru projde. Podle `minichlink` je na V003 nutný po každém slově.
8. **`STRT`** (A6) se v emulátoru čte vždy 0, podle TRM je 1 až do konce operace.
9. **Systémová flash** (F2): emulátor ji má jen ke čtení a samé 0xFF.

### A. Registry a odemykání

| # | Otázka | Emulátor | Jak |
|---|---|---|---|
| A1 | Hodnoty po resetu a které bity drží `ACTLR`, `STATR`, `CTLR` a `ADDR`; čte se `ADDR` zpátky? co vrátí registry klíčů? | `STATR` 0x8000, `CTLR` 0x8080, `ADDR` se čte; klíče 0 | zápis vzorů při HCLK do 24 MHz, bez `STRT` |
| A2 | Zápis bajtu a půlslova do `CTLR`, `ADDR` a `ACTLR` | změní jen zapsanou část | všechny čtyři adresy, bez režimů mazání |
| A3 | Špatný klíč, klíče v opačném pořadí, KEY1 dvakrát, jiný zápis mezi klíči: zůstane zámek do resetu, přijde výjimka? Totéž `MODEKEYR` a `OBKEYR` | odemknutí jde hned zopakovat, bez výjimky | každý případ za vlastním resetem |
| A4 | Zámky proti sobě: zápis `CTLR` při `LOCK` = 1; zůstane `FLOCK` odemčený po novém zamčení `LOCK`? jde rychlý režim bez `MODEKEYR`? | zápis se ignoruje; ano; ne | |
| A5 | Zápis `CTLR`, `ADDR`, `STATR`, klíčů a dat do flash při `BSY` = 1: ignoruje se, počká, nebo přijde výjimka? | přijme se, nová operace zruší předchozí | ze SRAM během mazání stránky |
| A6 | `STRT` během operace, `EOP` a jeho mazání (zápis 1, další operace), `EOP` po neúspěšné operaci | `STRT` se čte 0; jen zápisem 1; nenastaví se | čtení po taktu |

### B. Programování a mazání

| # | Otázka | Emulátor | Jak |
|---|---|---|---|
| B1 | Půlslovo přes už naprogramované: součin (AND), odmítnutí, nebo přepis? Nastaví se nějaký příznak? | AND, bez chyby | vzory 0x5AA5 přes 0xFF00, zápis 0x0000, tatáž hodnota |
| B2 | `PG` a zápis bajtu nebo slova: výjimka? zapíše se něco? | nic, varování | `mcause`, `mepc`, obsah |
| B3 | Zápis do flash bez `PG` a se zamčeným řadičem: ignoruje se, nebo výjimka? | nic, varování | |
| B4 | Zápis a `ADDR` přes zrcadlo 0x00000000 místo 0x08000000 | stejné | `minichlink` tvrdí, že přes 0 psát nejde |
| B5 | Rychlé programování: slovo bez `BUFLOAD`; méně než 16 slov; slovo dvakrát; pořadí na přeskáčku; vynechaný `BUFRST`; slova z jiné stránky, než je `ADDR` | `BUFLOAD` nemá vliv; nezapsaná slova zůstanou; zápis slova přepíše i `ADDR`, platí poslední hodnota | jedna stránka na případ, obsah i sousední stránky |
| B6 | Rychlé programování přes neprázdnou stránku | AND | |
| B7 | `FTER` a `PER` s `ADDR` uprostřed bloku: co přesně se smaže? | zarovná se dolů na 64 B a 1 KB | vzor v okolních stránkách |
| B8 | Víc režimů najednou (`FTER` + `FTPG`, `PER` + `PG`), `STRT` bez režimu, `ADDR` mimo flash | `FTER` má přednost; nic; nic s varováním | bez kombinací s `MER` a `OBER` |
| B9 | `MER`: smaže i option bytes? jde spustit bez `ADDR`? | jen hlavní flash; ano | poslední případ sondy |

### C. Doby a běh jádra

| # | Otázka | Emulátor | Jak |
|---|---|---|---|
| C1 | Doba půlslova, `BUFRST`, `BUFLOAD`, stránky, `FTER`, `PER` a `MER`; závisí na HCLK nebo na `HSITRIM`? | 100 µs, 0, 0, 1 ms, 3 ms, 3 ms, 10 ms, **odhady**; nezávisí | ze SRAM, 20 opakování, HCLK 48, 24 a 8 MHz |
| C2 | **Stojí jádro, když při operaci běží z flash?** Od kterého taktu a do kdy, běží SysTick a časovače dál? | běží dál | týž kód ve flash a v SRAM |
| C3 | Kód v SRAM čte data z flash při `BSY` = 1: čeká, nebo dostane nesmysl? | přečte hned nový obsah | z jiné i ze stejné stránky |
| C4 | Přerušení během operace: obsluha v SRAM přijde hned? obsluha nebo tabulka vektorů ve flash až po konci? | hned | TIM2 uprostřed mazání |
| C5 | `wfi` při `BSY` = 1 a DMA, které čte z flash během operace | běží | |
| C6 | Kdy je vidět nový obsah: při startu, nebo na konci? Provede se stará, už načtená instrukce za zápisem? | při startu; nová | čtení po taktu; přepis funkce ve flash |
| C7 | Softwarový reset uprostřed mazání: dokončí se, co zůstane ve stránce? | stránka je už smazaná, `BSY` 0 | reset ze SRAM 0,5 až 2,5 ms po `STRT` |

### D. Přerušení FLASH

| # | Otázka | Emulátor | Jak |
|---|---|---|---|
| D1 | `EOPIE`: vyvolá konec operace přerušení 18? je to úroveň příznaku `EOP`? přijde i po `BUFRST` a `BUFLOAD`, a při pozdějším povolení? | **nikdy** | počet vstupů do obsluhy v SRAM |
| D2 | `ERRIE` a chyba zápisu do chráněné oblasti | **nikdy** | jen s P13 (a) |

### E. Option bytes

Všechno kromě E1 závisí na P13.

| # | Otázka | Emulátor | Jak |
|---|---|---|---|
| E1 | Celý blok 64 B a `OBR`, `WPR` po resetu; co je za adresou +0x10 | zbytek bloku 0xFF | jen čtení |
| E2 | `OBER`: doba, obsah po smazání, drží `OBR` a `WPR` do resetu staré hodnoty? | 3 ms; 0xFF; ano | hned za mazáním se zapíše `RDPR` |
| E3 | `OBPG`: potřebuje `STRT` (TRM ho chce, příklady ho nepíšou)? ignoruje horní bajt? přepis už zapsané hodnoty | ne; ano; AND | na `Data0`, `Data1` |
| E4 | Dvojice bez správné inverze: `OBERR` a hodnota v `OBR` | `OBERR` = 1, pole má výchozí hodnotu | smazané `Data1`, nikdy `RDPR` |
| E5 | Platí změna po softwarovém resetu, nebo až po vypnutí napájení (TRM říká obojí)? | po každém resetu | |
| E6 | **Polarita `STANDBY_RST`** (Q-015, TRM proti SDK): probudí se standby s 0 a s 1 resetem, nebo pokračuje? | 0 = reset (podle SDK) | AWU, obsah SRAM a `RSTSCKR` |
| E7 | `IWDG_SW` = 0: po jakých resetech watchdog běží a s jakou periodou? `START_MODE` = 0: co ukáže `RSTSCKR` po zapnutí? | po všech, 128 ms při 128 kHz; `PORRSTF` a `PINRSTF` | `RSTSCKR`, SysTick |
| E8 | `WRPR`: co udělá `PG`, `FTPG`, `FTER`, `PER` a `MER` na chráněném sektoru? přijde `WRPRTERR`, `EOP`, výjimka? | `WRPRTERR` hned; `MER` projde | poslední sektor |

### F. Oblast bootloaderu

| # | Otázka | Emulátor | Jak |
|---|---|---|---|
| F1 | `BOOT_MODEKEYR`: odemkne `STATR.LOCK`? drží `MODE` a co ho vrátí: reset, zamčení, vypnutí napájení? | ano; jen vypnutí napájení | zápis `MODE` a hned zpátky 0, žádný reset s `MODE` = 1 |
| F2 | Jde systémová flash číst za běhu programu? | samé 0xFF | jen součet a počet neprázdných slov, obsah se neukládá |

### Rozhodnutí k soupisu (zadavatel 2026-12-17: „Ano, všude (a)“)

- **P13 (změny option bytes):** pravidla je dovolují jen se svolením a `WRPR` zakazují. Řadič přitom umí smazat jen celý blok, takže při každé změně je na pár milisekund smazaný i `RDPR`. Kdyby přesně v té chvíli vypadlo napájení, čip by se zapnul s ochranou čtení. Podle TRM 16.5.4 ji jde zrušit (`minichlink -p`), jen se přitom smaže flash. Přijít není o co, firmware je v repozitáři.
  - (a) **schváleno:** povolit `Data0`, `Data1`, bity 0, 2 a 5 v `USER` a ve `WRPR` jen ochranu posledního 1 KB. `RDPR` se po každém smazání zapíše jako první a vždy 0xA5. Sonda si před resetem ověří, že tam je, a na konci vrátí tovární hodnoty. Začne deska A, B až po jejím úspěšném konci;
  - (b) totéž bez `WRPR`. Ochrana zápisu (E8, D2) zůstane podle TRM neověřená;
  - (c) option bytes jen číst. Neověřené zůstane E2 až E8, i polarita `STANDBY_RST`.
  - Důvod pro (a): mazání bloku nese stejné riziko v (a) i (b) a ochrana posledního sektoru nic dalšího neohrozí. Polarita `STANDBY_RST` rozhoduje, jestli se program po standby restartuje.
- **P14 (jádro stojí během zápisu do flash):** když C2 potvrdí, že čip při operaci spuštěné z flash stojí, co s tím v emulátoru?
  - (a) **schváleno:** udělat to jako čip v obou modelech časování. Jádro běžící z flash se na 2 až 3 ms zastaví, periferie běží dál, přerušení počkají;
  - (b) jen varování, jádro poběží dál jako dnes.
  - Důvod pro (a): ztracené znaky USARTu a zmeškaná přerušení při ukládání nastavení jsou častá chyba a v emulátoru teď nejsou vidět. Modelu časování instrukcí (Q1 až Q8) se to netýká.
- **P15 (bootloader):**
  - (a) **schváleno:** měřit jen registry a čitelnost (F1, F2). Emulátor bude po resetu s `MODE` = 1 dál čekat s varováním `W-BOOT`;
  - (b) navíc čip do bootloaderu opravdu poslat a zjistit, kterým resetem se tam dostane a kterým zpátky. Tovární bootloader nejspíš obsluhuje USART na PD5 a PD6, tedy na vyhrazených pinech.
  - Důvod pro (a): s vlastním bootloaderem emulátor stejně pracovat neumí a vyhrazené piny zůstanou v klidu.
- **P16 (doby zápisu v režimu variací):**
  - (a) **schváleno:** výchozí hodnoty budou změřené a režim variací je bude losovat v mezích datasheetu 2,4 až 3,1 ms, stejně jako LSI (P11 a);
  - (b) jen nahradit odhady změřenými hodnotami.
  - Důvod pro (a): program, který čeká pevnou dobu místo na `BSY`, se tak pozná. Změřené doby mimo tyto meze rozsah rozšíří.

Ostatní podle rozhodnutí k oddílům 1 až 5: dvě sondy (`probe_flash_a`: A, B, C, D1 a F; `probe_flash_b`: E a D2), každá na obou deskách, dva běhy, jedna oprava emulátoru za obě. Chování CH32V00x se nezmění, dokud ho nikdo nezměří. Při opravě dostane zápis do flash z debuggeru vlastní číslo předpokladu: A-025 je teď v `ASSUMPTIONS.md` dvakrát.

### Výsledky (2026-12-17)

- **Záznamy:** `calibration/2026-12-17/probe-flash-{a,b}-<UID>.log`, v každém souboru dva běhy za sebou. `probe_flash_a` se pod testovací sektory nevejde najednou, proto má čtyři části (`probe_flash_a1` až `a4`), `probe_flash_b` dvě. Všechny řádky jsou ve všech bězích a na obou deskách stejné kromě `val.…`, kalibrace HSI v `RCC_CTLR` a bitu `OBERR`, který na čipu zůstal z běhu předtím.
- **Chování čipu** je popsané v [FLASH.md](FLASH.md), rozpory s TRM v [QUESTIONS.md](QUESTIONS.md) Q-035. Předpoklady A-025 a A-045 jsou ověřené (co ne, je u nich napsáno), Q-015 uzavřená. Zápis do flash z debuggeru má nové číslo A-058.
- **P13 (a):** option bytes se měnily jen v povoleném rozsahu, na konci mají obě desky tovární hodnoty (výpis `calibration/2026-12-17/probe-flash-options.txt`, čtený po vypnutí napájení). Polaritu `STANDBY_RST` rozhodlo měření ve prospěch SDK: 1 = bez resetu.
- **P14 (a):** čip potvrdil, že jádro běžící z flash během operace stojí, a emulátor to dělá v obou modelech časování a plánovačích. Stojí i přerušení.
- **P15 (a):** `MODE` šlo odemknout, zapsat a vrátit. Bootloader jde číst a po všech měřeních má stejný součet jako na začátku.
- **P16 (a):** výchozí doby jsou změřené, režim variací losuje 2,4 až 3,13 ms (horní mez rozšířená o naměřených 3,125 ms).
- **Devět očekávaných rozdílů:** potvrdilo se osm: doby (1), stojící jádro (2), přerušení 18 (3), zámek po špatném klíči (4, ale bez výjimky), zápis během `BSY` (6), `BUFLOAD` (7), `STRT` (8, čte se 1 jen 0,8 µs) a obsah systémové flash (9, v emulátoru zůstává 0xFF). Zápis bajtu nebo slova při `PG` (5) čip ignoruje stejně jako emulátor.
- **Co nikdo nečekal:**
  - Program v SRAM, který sáhne na flash do 1 µs po `BSY` = 0, zasekne čip do resetu. Totéž udělá vymazání `FTER` během mazání, a to i z programu ve flash, když přijde hned za `STRT`.
  - Řadič počítá takty HSI a `PER` maže 16 stránek po sobě, trvá tedy 50 ms.
  - Půlslovo zastaví jádro i při běhu ze SRAM.
  - Bit režimu a `STRT` v jednom zápisu nespustí nic.
  - `OBERR` vydrží do vypnutí napájení.
  - Reset při vstupu do standby nenechá příznak.
- **Emulátor** po opravě vypíše obě sondy stejně jako čip (`packages/core/test/flash-chip.test.ts`) až na vyjmenované řádky, všechny jsou s důvodem v testu a v [FLASH.md](FLASH.md), oddíl „Co emulátor nedělá“.
- **Časování CPU** se nepohnulo. Doba přenosu DMA z flash je v tabulce „Vrátit se při změně časování“ ([ukoly/U2A-nalezy.md](ukoly/U2A-nalezy.md)).
- **Nad rámec soupisu:** nenahraná flash má v emulátoru 0xFF, dřív měla 0.
- **Nezměřeno a proč:** ochrana čtení, `RST_MODE` a reset do bootloaderu (zákaz); reset uprostřed programování (jádro při něm stojí); CH32V00x (není čip). Na dvě desky z této periferie nezbývá nic.
- **Jedna nehoda:** po měření ukázal kontrolní `minichlink -i` na desce B tovární hodnoty, jenže čip restartoval do nahrané sondy `probe_flash_b2` a ta začala znovu: `USER` zůstal asi půl hodiny 0xD5 (`START_MODE` = 0, v povoleném rozsahu, `RDPR` v pořádku). Odhalil to test, který porovnává záznamy (`read.option`). Blok je obnovený a dva běhy části a3 na desce B změřené znovu. Sonda b2 teď po skončení zapíše značku a znovu se nerozběhne.
- **Poučení pro další sondy:** (1) Případ, který může čip zaseknout, dej do vlastní fáze s IWDG, výsledky nech v SRAM a reset pusť přímo ze SRAM. Vypíše je až další start. (2) Když se výsledek vypisuje až po resetu, pozná se podle počtu hotových kroků i to, kde přesně se čip zasekl. (3) `minichlink -i` čip restartuje a sondu spustí znovu. Sonda, která mění trvalý stav, proto musí poznat, že už skončila, a na konci má na desce zůstat neškodný firmware. (4) Testovací oblast nejdřív naplň, jinak výpis závisí na tom, co v ní zbylo. (5) Kratší meze čekání než 50 ms vydávají `PER` za zaseknutí.

---

## 7. PWR, standby, AWU a watchdogy: soupis otázek

**Stav: schváleno zadavatelem 2026-12-17 („Ano, všude (a)“: P17 a, P18 a), změřeno týž den, výsledky na konci oddílu.** Sloupec Emulátor popisuje stav před opravou.

Zdroje: TRM V1.3 kap. 2 (PWR), 4 (IWDG) a 5 (WWDG), datasheet tab. 3-4, 3-8, 3-12 a 3-13, `packages/core/src/peripherals/pwr.ts`, `watchdog.ts`, `rcc.ts` (`enterStandby`), `exti.ts` (čáry 8 a 9), `cpu/cpu.ts` (`standby`), A-011, A-037, A-046, `docs/PROGRAMATOR.md`, `ch32v003hw.h`, příklady `standby_autowake`, `standby_btn`, `iwdg`. Sloupec **Emulátor** vychází ze čtení kódu, sonda v něm zatím neběžela.

**Už změřeno** a neopakuje se:
- `STANDBY_RST` a `IWDG_SW` (oddíl 6, Q-015); `PWRRST` přes RCC zastaví hodiny čipu (oddíl 5);
- příznaky `IWDGRSTF` a `WWDGRSTF` v `RSTSCKR`, SRAM reset přežije (`firmware/wake_edge`);
- spánek bez standby: probuzení, zaseknutí, WFE a `wfi` (`docs/PROGRAMATOR.md`), události EXTI ve spánku (oddíl 4); DMA ve spánku stojí (oddíl 5);
- LSI 117,9 kHz (A) a 123,3 kHz (B);
- jedno standby s AWU na 64 ms (`firmware/wake_probe`, deska B): program pokračuje za `WFE`, hodiny jsou HSI, `PLLON` = 0 a SysTick ve standby stál.

### Jak měřit na jedné desce

| Co | Jak |
|---|---|
| výsledky ze standby | po standby programátor s čipem nemluví, výsledky proto čekají v SRAM a vypíše je až start po resetu od programátoru |
| **doba probuzení ze standby** | za běhu se změří perioda AWU. Po probuzení se měří, za jak dlouho přijde další událost AWU; co do periody chybí, je doba probuzení. LSI kolísá asi o 1 %, při periodě 1 ms je to chyba kolem 10 µs. |
| **hrana na pinu ve standby** bez drátu | pin nabitý na 1 a odpojený sám spadne do 0 za sekundy (oddíl 4: PA1 asi 1,3 s, PD4 asi 8 s, jediná hrana). Kdy přesně, se neví, zjistí se tedy jen, jestli čip probudí. |
| PVD | napájení je pevné, mění se práh `PLS`. `VDD` se zjistí z ADC přes vnitřní referenci. |
| perioda watchdogu | program zapisuje SysTick do SRAM pořád dokola, poslední hodnota po resetu je okamžik resetu |
| čítač WWDG | čtení `CTLR` po taktu proti SysTicku |

**Pojistka.** Každý případ se standby nebo WWDG běží pod IWDG. Kde IWDG nejde použít (D7, standby s vypnutým LSI), může čip spát, dokud se nevypne napájení přes programátor. Sonda začíná několika sekundami čekání, aby šel čip znovu nahrát.

**Co se měřit nebude:**
- Option bytes: zůstanou tovární, všechno potřebné je změřené.
- Změna napájecího napětí a tedy skutečné prahy PVD, hystereze, POR a PDR (napájí programátor); spotřeba (není měřák).
- Reset přes NRST (PD7, zakázaný).
- Přesná doba od hrany na pinu do probuzení a příjem USARTu, SPI a I2C do spícího čipu: potřebuje druhou desku, přejde do [ukoly/U3-dve-desky.md](ukoly/U3-dve-desky.md).
- Zastavení watchdogů při ladění (`DBGMCU_CR`): bod 8. V emulátoru stojí při zastavení celá deska (A-011, záměr).

### Kde už teď čekám rozdíl

1. **Periferie ve standby běží dál** (D3): časovače, SysTick, USART, ADC, SPI, I2C i WWDG v emulátoru pokračují a emulátor jen varuje (DMA už stojí, stejně jako ve spánku). Podle TRM se jim hodiny zastaví, u SysTicku je to změřené. Viz P17.
2. **Probuzení ze standby** (D1) trvá v emulátoru 14 taktů. Datasheet uvádí 200 µs a staré měření naznačuje asi 0,3 ms (SysTick napočítal mezi usnutím a další instrukcí 7434 taktů HSI). Viz P18.
3. **Čítač WWDG** (C2): v emulátoru začíná každým zápisem `CTLR` nový dílek 4096 taktů. Podle TRM je čítač volně běžící, první dílek je tedy nejspíš kratší a watchdog zasáhne až o dílek dřív.
4. **WWDG bez `EWI`** (C4): podle TRM se `EWIF` nastaví vždy, v emulátoru jen se zapnutým přerušením. A `EWI` jde podle TRM vypnout jen resetem, v emulátoru i zápisem.
5. **WWDG bez hodin** (C5): podle TRM se vypnutím `WWDGEN` zastaví. V emulátoru čítá dál a čip resetuje.
6. **`WDGTB` změněný za běhu** (C3): emulátor přepočítá novou děličkou i čas, který už uběhl.
7. **IWDG bez LSI** (B2): změna `PSCR` a `RLDR` se přenáší do domény LSI. Když LSI neběží, `PVU` a `RVU` nejspíš zůstanou stát. V emulátoru zmizí po 3 periodách vždy. Rozhoduje to, s jakou periodou watchdog začne, když se konfiguruje před spuštěním jako v příkladu `iwdg`.
8. **Co standby probudí** (D2): v emulátoru stačí povolená čára EXTI, i když není povolené přerušení v PFIC a program spí přes `wfi`. Ve spánku událost `wfi` neprobudí.
9. **Perioda AWU** (A3): v emulátoru je první událost po `AWUWR` + 1 dílcích a další vždy po 64. Stejně dobře může být každá po `AWUWR` + 1. Dosud se zkoušelo jen okno 63, kde obojí vychází stejně.

### A. Registry PWR, AWU a PVD

| # | Otázka | Emulátor | Jak |
|---|---|---|---|
| A1 | Které bity registry drží, zápis bajtu a půlslova; čtou se a píšou bez `PWREN`? | bity podle TRM; změní jen zapsanou část; hodiny nepotřebují | zápis vzorů s `PWREN` i bez něj |
| A2 | Předděličky: poměr všech 16 kódů `AWUPSC` | podle TRM | SysTick mezi událostmi, kódy 14 a 15 s malým oknem |
| A3 | **První událost a perioda** pro `AWUWR` 0, 1, 3, 31, 63 | `AWUWR` + 1, pak 64 | `EXTI_INTFR` čáry 9, zápis `AWUEN` v různé fázi LSI |
| A4 | Zápis `AWUWR` a `AWUPSC` za běhu, `AWUEN` vypnutý a zapnutý: začne čítač znovu? | ano | posun další události |
| A5 | AWU s LSI vypnutým, vypnutým za běhu a zapnutým až po `AWUEN`; zapne `AWUEN` LSI sám? | bez LSI při `AWUEN` nečítá a **nerozběhne se ani potom**; vypnutí za běhu ho **nezastaví**; nezapne | `LSIRDY`, `INTFR` |
| A6 | Čára 9: na kterou hranu přijde příznak, jak dlouhý je pulz? přijde při obou hranách dvakrát? | na kteroukoli, jednou | `RTENR` a `FTENR` zvlášť i spolu, mazání hned po příznaku |
| A7 | Přerušení 21 a 17 (AWU, PVD): obsluha, příznak, událost bez přerušení | jako EXTI | počet vstupů |
| A8 | PVD: `PVD0` pro všech 8 prahů; kterou hranou se přechod hlásí na čáře 8; je hrana i při vypnutí `PVDE`? | 1 = pod prahem; růst = pokles napětí; **při vypnutí ne** | změna `PLS` a `PVDE` při pevném `VDD` |
| A9 | Za jak dlouho po `PVDE` a `PLS` je `PVD0` platný? | hned | čtení po taktu |

### B. IWDG

| # | Otázka | Emulátor | Jak |
|---|---|---|---|
| B1 | Registry: drží bity podle TRM, `CTLR` se čte 0, zápis bajtu; zamkne znovu jakýkoli jiný klíč? jde po jednom `0x5555` zapsat obojí? | ano; 0; ano; ano | |
| B2 | **`PVU` a `RVU`**: doba, chování s vypnutým LSI; co se čte a co udělá druhý zápis, dokud stojí (TRM: neplatné) | 3 periody LSI, i bez LSI; čte se nová hodnota, zápis platí | čtení `STATR` proti SysTicku, LSI zapnutý i vypnutý |
| B3 | **Perioda**: `RLDR` + 1, nebo `RLDR` dílků? pro `RLDR` 0, 1, 10 a všechny `PR`; kolísá o fázi děličky? | přesně `RLDR` + 1, od zápisu | poslední zapsaný SysTick, proti LSI na TIM1 |
| B4 | První perioda po pořadí z ch32fun (`PSCR`, `RLDR`, hned `0xCCCC`) proti `0xAAAA` před spuštěním a čekání na `STATR` = 0 | stejná, nová | `RLDR` malé, aby stará hodnota 0xFFF byla poznat |
| B5 | `PSCR` a `RLDR` zapsané za běhu: platí hned, nebo až po `0xAAAA`? `0xCCCC` podruhé nakrmí? | až po krmení; ano | |
| B6 | Rychlé krmení: `0xAAAA` pořád dokola a jednou těsně před koncem | každé platí hned | |
| B7 | Co z IWDG nuluje reset (`PSCR`, `RLDR`, běžící `PVU`); zastaví ho softwarový reset? | všechno; ano | stav na první instrukci po resetu |

### C. WWDG

| # | Otázka | Emulátor | Jak |
|---|---|---|---|
| C1 | Registry po resetu, držené bity, zápis bajtu; zápis a čtení bez `WWDGEN`; `WWDGRST` přes RCC za běhu (podle TRM vypne) | podle TRM; s varováním projde; vypne | |
| C2 | **Čítač**: běží i s `WDGA` = 0 a přeteče z 0 na 0x7F? běží předdělička volně, nebo ji nuluje zápis? | běží, **zastaví se na 0**; **nuluje ji každý zápis** | `CTLR` po taktu, zápis posouvaný po 512 taktech |
| C3 | `WDGTB` za běhu: kdy platí? | **přepočítá i minulost** | změna uprostřed dílku |
| C4 | **`EWIF` a přerušení 16**: nastaví se bez `EWI`? úroveň, nebo hrana? jde smazat, dokud je čítač 0x40? jde `EWI` vypnout? přijde při zápisu `T` = 0x40? | **jen s `EWI`**; úroveň; ano; **ano**; ne | počet vstupů, `STATR` |
| C5 | **Vypnutí `WWDGEN`** za běhu a nové zapnutí | **čítá dál** | |
| C6 | Okno: reset při `T` > `W`, nebo už při rovnosti? platí pro zápis, který teprve zapíná `WDGA`? a s `W` < 0x40? | `T` > `W`; ne; reset | jeden zápis na případ, po resetu `RSTSCKR` |
| C7 | Reset při přechodu 0x40 → 0x3F: kolik taktů; zápis s `T6` = 0; zapnutí `WDGA` bez `T`, když čítač doběhl pod 0x40 | hned | poslední zapsaný SysTick |
| C8 | Běží WWDG ve spánku a probudí přerušení `EWI` spící jádro? | ano | `wfi`, obsluha nakrmí |

### D. Standby

| # | Otázka | Emulátor | Jak |
|---|---|---|---|
| D1 | **Doba probuzení**: závisí na HCLK před usnutím, `HPRE`, `LATENCY`, délce standby? rozběhne se SysTick dřív než jádro? | 14 taktů; ne | AWU, popis výš |
| D2 | **Co probudí**: AWU bez povolené čáry 9; čára jen v `EVENR`, jen v `INTENR`, s povolením v PFIC i bez něj; `wfi` i `WFE`; MIE 0 a 1 | AWU vždy, jinak povolená čára | všechny kombinace s AWU, výběr s padajícím pinem |
| D3 | **Periferie přes standby**: stojí čítače TIM1, TIM2 a SysTick a pokračují od stejné hodnoty? co rozvysílaný znak USARTu (vysílač na PC0), běžící převod ADC, přenos DMA, WWDG? | **běží dál**, jen DMA stojí | hodnoty před a po |
| D4 | RCC po probuzení: `HPRE`, `PLLSRC`, `HSITRIM`, `CSSON`, `LATENCY`, MCO; jde PLL hned zapnout? | `SW` a PLL pryč, ostatní zůstane | `CTLR`, `CFGR0`, `ACTLR` hned za `WFE` |
| D5 | **Událost těsně kolem usnutí**: zasekne se čip jako ve spánku? Totéž přerušení, které už čeká, a `SLEEPONEXIT` | probudí se, nezasekne; čekající přerušení jiné periferie počká | SysTick a TIM2 posouvané po taktu přes `wfi`, jako `wake_race`; pull proti nabitému pinu |
| D6 | Po probuzení: běží nejdřív obsluha? zůstane událost pro další WFE? jde hned spát znovu? | ano; ne; ano | pořadí značek v SRAM, smyčka jako `standby_autowake` |
| D7 | LSI ve standby: běží AWU s `LSION` = 1; bez LSI čip spí; IWDG čítá dál a resetuje; vynuluje standby `RLDR` (poznámka v TRM 4.3.3)? | ano; ano; ano; ne | `RSTSCKR`, perioda po probuzení |
| D8 | Piny: drží výstup GPIO, PWM zastavené uprostřed a pull? | GPIO ano; **PWM kmitá dál** | úroveň hned po probuzení, hrana zachycená EXTI |
| D9 | `SLEEPDEEP` bez `PDDS` a `PDDS` bez `SLEEPDEEP`: obyčejný spánek? | ano, první s varováním | doba spánku proti mřížce 603 taktů HSI |
| D10 | Usnutí během mazání flash (program v SRAM): počká standby na konec? | počká | obsah stránky a doba |

### E. Bez ladicího modulu

| # | Otázka | Emulátor | Jak |
|---|---|---|---|
| E1 | Platí D1 a D3 i po studeném startu, kdy se programátor k čipu nepřipojil? | nerozlišuje | vypnutí napájení, `minichlink -k3`, výsledky do flash jako `wake_probe` |
| E2 | Stojí DMA ve spánku i tehdy (zbylo z oddílu 5)? | stojí | totéž |

### Rozhodnutí k soupisu (zadavatel 2026-12-17: „Ano, všude (a)“)

- **P17 (periferie ve standby):** když D3 potvrdí, že se periferie zastaví, co s tím v emulátoru?
  - (a) **schváleno:** udělat to jako čip. Časovače, SysTick, USART, ADC, SPI, I2C a WWDG se zastaví a po probuzení pokračují tam, kde byly; běží jen LSI, IWDG, AWU a EXTI. Varování `W-PWR-STANDBY` zůstane;
  - (b) nechat dnešní varování, periferie poběží dál.
  - Důvod pro (a): program, který měří čas časovačem přes standby nebo při něm vysílá, dnes v emulátoru projde a na čipu ne. Je to ale největší zásah z celého oddílu, týká se i desek s více čipy a kroku zpět.
- **P18 (doba probuzení ze standby):** je to časování, o kterém rozhoduje zadavatel. Model spánku (`wake.*`) se nezmění v žádné variantě.
  - (a) **schváleno:** změřenou dobu přidat jako nový parametr do kalibrovaného modelu. Instrukční model se probudí hned, stejně jako dnes ze spánku;
  - (b) jen ji zapsat mezi věci, ke kterým se vrátíme při revizi časování.
  - Důvod pro (a): nic už změřeného neposune a u programů na baterii rozhoduje o tom, jestli stihnou reagovat.

Ostatní podle rozhodnutí k oddílům 1 až 6: dvě sondy (`probe_pwr_a`: A, B, C; `probe_pwr_b`: D a E), každá na obou deskách, dva běhy, jedna oprava emulátoru za obě. Chování CH32V00x se nezmění, dokud ho nikdo nezměří. Na konci zůstane na deskách neškodný firmware. Při opravě se v komentářích `watchdog.ts` a v panelu Peripherals (`regmap.ts`) opraví čísla kapitol TRM (dnes 14 a 15, v TRM V1.3 jsou to 4 a 5).

### Výsledky (2026-12-17)

- **Záznamy:** `calibration/2026-12-17/probe-pwr-{a,b}-<UID>.log`, v každém souboru dva běhy za sebou. Obě sondy mají čtyři části (`probe_pwr_a1` až `a4`, `b1` až `b4`). Řádky bez `val.` jsou na obou deskách a ve všech bězích stejné až na ty, o kterých rozhoduje kmitočet LSI nebo napájení (`awu.first`, `iwdg.upd`, `pvd.level`) a na hodnoty na hraně měření (o jednu hranu LSI).
- **Chování čipu** je popsané v [PWR.md](PWR.md), rozpory s TRM v [QUESTIONS.md](QUESTIONS.md) Q-036. Předpoklad A-046 je ověřený, A-037 doplněný o standby.
- **P17 (a): měření ji potvrdilo.** TIM1, TIM2, SysTick, USART, ADC, SPI, WWDG i DMA ve standby stojí a po probuzení pokračují od stejné hodnoty. Emulátor dělá totéž v obou modelech časování a v obou plánovačích, s krokem zpět i s relací uloženou uprostřed standby (`pwr-multi.test.ts`).
- **P18 (a):** probuzení trvá 5930 taktů HSI (247 µs) na obou deskách, ať byl HCLK 48, 24 nebo 8 MHz. Je to nový parametr `wake.standby` tabulky `ch32v003` (verze 1.1.0). Parametry `wake.*` z 2026-12-12 se nezměnily a instrukční model se probudí hned. Doby, za které čip do standby dojde (24 a 30 µs po `wfi`), jsou konstanty periferie v `pwr.ts`.
- **Devět očekávaných rozdílů:** potvrdilo se všech devět. U čítače WWDG (3) ještě jinak, než se čekalo: s `WDGA` = 0 nejen neběží volně, ale stojí. Totéž u bodu 8: AWU není výjimka a probouzí jen jako každá jiná čára.
- **Co nikdo nečekal:**
  - `SLEEPDEEP` bez `PDDS` čip resetuje, bez příznaku. Stačí k tomu zapomenout `PWREN`.
  - `0xCCCC` nespustí IWDG s `RLDR`, ale s 0xFFF. Týká se to i příkladu `iwdg` z ch32fun.
  - Příznak, který zůstal v `EXTI_INTFR`, zabrání zastavení hodin. Čára s `INTENR` bez PFIC hodiny rozběhne, ale jádro neprobudí.
  - Prvních 30 µs po `wfi` čip ještě spí jen obyčejně, a na konci té doby má druhé okno, ve kterém ho žádost zasekne.
  - Registry PWR a WWDG bez hodin zápis zahodí.
- **Emulátor** po opravě vypíše obě sondy stejně jako čip (`packages/core/test/pwr-chip.test.ts`) až na vyjmenované řádky, všechny jsou s důvodem v testu a v [PWR.md](PWR.md), oddíl „Co emulátor nedělá“. Cestou se opravila i chyba z bodu 5: TIM1 nepočítal LSI, které se zapnulo až po nastavení časovače.
- **Časování CPU** se nepohnulo.
- **Nezměřeno a proč:** skutečné prahy PVD a spotřeba (napájí programátor, není měřák); `USER` bit 1 = 1 (option bytes se neměnily); I2C ve standby (vyhrazené piny); hrana na pinu s přesným časem a příjem do spícího čipu (dvě desky, [ukoly/U3-dve-desky.md](ukoly/U3-dve-desky.md)); CH32V00x (není čip).
- **Nehody a odchylky od postupu:** čip se ani jednou nezasekl natrvalo. Případ bez LSI, který ho mohl uspat, probudil vybíjející se pin na obou deskách a napájení se vypínalo jen kvůli skupině E. Option bytes zůstaly tovární. Pravidlo „nejdřív v emulátoru“ jsem nedodržel u několika mezilehlých verzí při ladění (malé úpravy, na desku A šly rovnou, jedna i na desku B); měly tytéž zápisy jako verze, které emulátorem prošly, a záznamy z nich nejsou.
- **Poučení pro další sondy:** (1) Po sérii krátkých resetů přestane programátor číst výpis. Výsledky nech v SRAM a vypiš je až nově připojenému terminálu. (2) Značka ve flash, kterou maže jen nahrání celého obrazu 16 KB, spolehlivě odliší nový běh od restartu přes `minichlink -i`. (3) Pojistka z IWDG potřebuje `0xAAAA`, jinak čeká 4096 dílků místo nastavené doby. (4) Doby v doméně LSI počítej hranami LSI na TIM1 (`TIM1_IREMAP`), ne v taktech: výsledky jsou pak celá čísla stejná na obou deskách. (5) Reset bez příznaku v `RSTSCKR` existuje, sonda ho musí umět ohlásit zvlášť.

---

## 8. Jádro, výjimky, ladicí modul a stav po zapnutí: soupis otázek

**Stav: schváleno zadavatelem 2026-12-18 („Ano, všude (a)“: P19 a, P20 a, P21 a, P22 a), změřeno týž den, výsledky na konci oddílu.** Sloupec Emulátor popisuje stav před opravou.

Zdroje: manuál QingKe V2 V1.1 kap. 2 (výjimky), 3 (PFIC), 5 (spánek) a 6 (ladění), TRM V1.3 kap. 17 a 18, `packages/core/src/cpu/cpu.ts`, `cpu/csr.ts`, `cpu/decode.ts`, `bus/bus.ts`, `peripherals/pfic.ts`, `debugmod.ts`, `exten.ts`, `machine.ts` (`powerOn`, `resetChip`), předpoklady A-005, A-008, A-018, A-020, A-022, A-027, A-030, A-034, A-035, A-037, `docs/PROGRAMATOR.md`, `ch32fun.h`. Sloupec **Emulátor** vychází ze čtení kódu. Očekávané rozdíly 1 až 6 a 8 jsou na straně emulátoru navíc vyzkoušené krátkým programem (2026-12-17); sonda v něm zatím neběžela.

**Už změřeno** (etapy 1 až 3 a předchozí oddíly) a neopakuje se:
- nezarovnaný přístup (4 a 6), nelegální instrukce (2), `ecall` (11), `mtval` vždy 0, všech 4096 CSR čitelných bez výjimky, `fence.i` jako prázdná instrukce, instrukce XW, `mret` a `MPIE`;
- které bity drží `mstatus`, `mtvec` a `INTSYSCR`; čtyři způsoby vstupu do obsluhy; rámec HPE, skrytá kopie `mepc` a `mcause`, tři úrovně;
- vnořování ve třech variantách a jeden případ prahu `ITHRESDR` (`hpe_test`);
- `lw` a `sw` na 0x50000000: čte se 0, bez výjimky;
- spánek, jeho mřížka a zaseknutí; `RCC_*` po resetu; SRAM reset přežije;
- `DMDATA0/1` bez programátoru; `EXTEN_CTR` je po resetu **0x40**, tedy `LKUPEN` = 1 (oddíl 5).

### Jak měřit na jedné desce

| Co | Jak |
|---|---|
| instrukce | sonda složí kód v SRAM, spustí ho s vlastní obsluhou výjimek a vypíše `mcause`, posun `mepc` a změněné registry |
| případy, které čip zaseknou nebo resetují | běží pod IWDG (s `0xAAAA`), značka a počítadlo v SRAM; výsledek vypíše až další start |
| stav po resetu | vlastní začátek programu uloží x1 až x15 a CSR dřív, než na ně sáhne (vzor `startup_pwr.S`) |
| studený start | `minichlink -ktf`, 4 s, `-k3`; výsledek do flash, vypíše se při dalším připojení (vzor `wake_probe`) |
| zastavené jádro | programátor jádro zastaví bez resetu a znovu rozběhne; program zapisuje čítače do SRAM pořád dokola a po rozběhu vypíše skok. Že to `minichlink` umí bez restartu čipu, se musí nejdřív ověřit (`-A`, `-e`, nebo jeden dlouhý server `-G`). |

**Pojistka.** Sonda začíná několika sekundami čekání, aby šel čip znovu nahrát. Piny nebudí žádné.

**Co se měřit nebude:**
- Option bytes a ochrana čtení. Reset přes NRST (PD7, zakázaný).
- `LDOTRIM` a bit 15 `EXTEN_CTR`.
- Breakpointy a krokování přes programátor: emulátor má vlastní GDB server, jehož chování určuje zadání (A-033).
- Takty instrukcí a vstupu do přerušení (Q1 až Q8): sem patří jen to, **co a v jakém pořadí** se stane.

### Kde už teď čekám rozdíl

1. **Výjimka v obsluze výjimky (lockup)** (D1): `LKUPEN` je po resetu zapnutý a podle TRM čip při zablokování jádra resetuje. Emulátor bit jen ukládá a ve výjimkách se točí pořád dokola.
2. **NMI při vypnutých přerušeních** (C4): „nemaskovatelné“ přerušení v emulátoru na `MIE` = 0 čeká jako každé jiné.
3. **Událost po přerušení** (C8): po spánku ukončeném přerušením se další `WFE` na čipu vrátí hned (změřeno v oddílu 4), v emulátoru usne.
4. **Neexistující přerušení** (C1): emulátor má všech 256. Čip má zdroje jen do čísla 38, bity nad nimi se nejspíš čtou 0.
5. **Výjimka v PFIC** (C3): emulátor počítá v `GISR` a `IACTR` jen přerušení. Že běží obsluha výjimky, v nich vidět není.
6. **Kód přepsaný těsně před provedením** (A4): emulátor provede vždy nový. Čip má další slova už načtená, a provede tedy nejspíš starý.
7. **`ebreak` s připojeným programátorem** (B3): `dcsr` na čipu má `ebreakm` = 0, takže `ebreak` nejspíš vyvolá výjimku 3 i s terminálem. Emulátor v profilu `dev` zastaví desku. To je záměr ze zadání (§5.9) a zůstane tak. Měření jen potvrdí, co čeká uživatele na desce.
8. **Skok mimo paměť programu** (B1): emulátor vyvolá výjimku 1 všude mimo flash a SRAM. Čip tam datové čtení přejde bez výjimky, u instrukcí to nevíme. Systémová flash s bootloaderem spustitelná je.

### A. Instrukce

| # | Otázka | Emulátor | Jak |
|---|---|---|---|
| A1 | **Všechny 16bitové kódy**: které jsou nelegální a které nic nedělají (rezervované tvary RVC, registry x16 až x31, HINT)? | podle specifikace a A-023 | projde se 49 152 kódů kromě skoků a přístupů do paměti, ty zvlášť výběrem; seznam se porovná s dekodérem |
| A2 | 32bitové kódy: rezervované `funct3` a `funct7`, opkódy `A`, `M`, `F` a vlastní (custom) | výjimka 2 | jeden zástupce na každou kombinaci opkódu, `funct3` a `funct7` |
| A3 | Instrukce `SYSTEM`: `dret`, `sret`, `uret`, `sfence.vma`, `wfi` s nenulovým `rd` nebo `rs1` | výjimka 2 | `mcause` |
| A4 | **Zápis do vlastního kódu v SRAM**: kolik instrukcí za `sw` se provede ještě postaru? pomůže `fence`, `fence.i`, skok? | žádná, nový kód platí hned | přepsaná instrukce 0 až 8 míst za zápisem, zarovnaná i ne |
| A5 | CSR: které bity drží `mepc`, `mcause`, `mscratch` a 0x7C0? zápis do CSR jen pro čtení | `mepc` bez bitu 0, ostatní všechny; bez výjimky | zápis vzorů |

### B. Výjimky a přístup mimo paměť

| # | Otázka | Emulátor | Jak |
|---|---|---|---|
| B1 | **Skok na nespustitelnou adresu** (A-030): 0x50000000, registry GPIO, za konec flash (0x4000, 0x08004000) a SRAM (0x20000800), systémová flash, option bytes | výjimka 1, `mepc` = cílová adresa; v systémové flash také | `mcause`, `mepc`, návratová adresa v `ra`; do systémové flash se skočí jen na jednu instrukci, kterou sonda předem přečte |
| B2 | 32bitová instrukce přes konec flash a SRAM | výjimka 1 | poslední půlslovo SRAM |
| B3 | `ebreak` a `c.ebreak` s programátorem i po studeném startu bez něj; `mepc` | v profilu `dev` zastaví, v `standalone` výjimka 3 | |
| B4 | **Čtení a zápis mimo paměť**: konec flash a SRAM (zrcadlí se?), díry mezi periferiemi, oblast jádra 0xE000xxxx, 0xFFFFFFFC. Vznikne někdy výjimka 5 nebo 7? | čte 0, zápis nic, varování | hodnota a `mcause`; zápis jen tam, kde nehrozí jiný registr |
| B5 | Výjimka dřív, než program nastaví `mtvec` | skočí na 0, program začne znovu bez resetu | počítadlo startů a `RSTSCKR` |
| B6 | Výjimka v obsluze přerušení a přerušení v obsluze výjimky, s `INESTEN` i bez; kdo poběží dřív, když přijdou naráz | podle A-034, A-035 | pořadí značek |
| B7 | HPE se špatným `SP`: nezarovnaný, mimo SRAM; co dělá `EABIEN` | zápis mimo se ztratí, po návratu jsou registry 0; nezarovnaný `SP` se neohlásí; `EABIEN` nic | rámec v SRAM, stav po návratu |

### C. PFIC

| # | Otázka | Emulátor | Jak |
|---|---|---|---|
| C1 | Které bity drží `ISR`, `IPR`, `IPRIOR`, `ITHRESDR`, `VTFIDR`, `VTFADDRR`, `SCTLR`? existují kanály VTF 2 a 3? | 256 přerušení, horní dva bity priority, dva kanály | zápis jedniček, čtení |
| C2 | Co vrací registry jen pro zápis (`IENR`, `IRER`, `IPSR`, `IPRR`, `CFGR`); zápis bajtu a půlslova | 0; zápis části platí | `NVIC_*` z ch32fun proti přímému zápisu |
| C3 | `GISR` a `IACTR` v obsluze přerušení, výjimky a ve druhé úrovni; `GPENDSTA` u nepovoleného přerušení | výjimka se nepočítá; nepovolené ano | čtení v obsluze |
| C4 | **NMI (2) a EXC (3) vyvolané přes `IPSR`**: přijdou s `MIE` = 0? v obsluze přerušení, výjimky a v druhé úrovni? jaký je `mcause`? | čekají na `MIE`; 0x80000002 a 0x80000003 | vypnuté `MIE`, pořadí značek |
| C5 | Práh `ITHRESDR`: všechny kombinace se čtyřmi prioritami; platí i pro běžící obsluhu a probouzení ze spánku (zbylo z A-037)? | neobslouží prioritu ≥ práh; spící jádro neprobudí | matice 4 × 4, `wfi` pod IWDG |
| C6 | **Vypnutí přerušení**: může obsluha začít ještě po `csrc mstatus`, po zápisu `IRER`, `INTENR` periferie nebo prahu? a kolik instrukcí se provede po zapnutí `MIE`? | po vypnutí nikdy | žádost posouvaná po taktu, `mepc`; viz P20 |
| C7 | Priorita změněná za běhu obsluhy; přerušení s vyšší prioritou, které přijde během vstupu do obsluhy nižší (late arrival), a navazující obsluhy (tail-chaining): pořadí a obsah registrů | platí hned; obsluhy jdou za sebou, každá s vlastním uložením registrů | TIM2 proti SysTicku po taktu, `mepc`, registry na začátku obsluhy |
| C8 | **Událost pro `WFE`**: nechá ji po sobě každé přerušení, i bez spánku? výjimka? `mret` bez obsluhy? | žádné | `WFE` hned po každém případu |
| C9 | `wfi` uvnitř obsluhy: probudí ho přerušení stejné nebo nižší priority, které teď nejde obsloužit? | ne, čip spí dál | pod IWDG |
| C10 | VTF: kanál pro výjimku (číslo 3), dva kanály se stejným číslem, kanál s `mtvec` = 0 | pro výjimku neplatí; první vyhrává; platí | která obsluha běžela |
| C11 | `PFIC_CFGR` s `KEY1` a `KEY2` | nic | registry před a po; reset je vrátí |

### D. Lockup, reset a zapnutí

| # | Otázka | Emulátor | Jak |
|---|---|---|---|
| D1 | **Lockup**: co ho vyvolá (výjimka v obsluze výjimky, ve třetí úrovni, vektor do prázdna)? resetuje čip? zůstane `LKUPRST` a příznak v `RSTSCKR`? | nezná ho, výjimky běží dokola | počítadlo startů, `EXTEN_CTR` a `RSTSCKR` na první instrukci |
| D2 | Totéž s `LKUPEN` = 0: čip stojí, nebo se točí ve výjimkách? obslouží NMI? | točí se | podle P19, pod IWDG |
| D3 | **Registry x1 až x15 a CSR po resetu** (softwarový, IWDG, lockup): co se zachová? | x1 až x15 zůstanou, CSR 0 | hodnoty nastavené těsně před resetem |
| D4 | Kolik instrukcí proběhne po zápisu `SYSRESET`; totéž s čekajícím přerušením | žádná | počítadlo za zápisem |
| D5 | `DMDATA0/1` po resetu (A-020), s programátorem | zachovají se | známá hodnota v `DMDATA1` |
| D6 | **Studený start** (A-027): x1 až x15, CSR, `RSTSCKR`, `EXTEN_CTR`, SRAM; co je pokaždé stejné a co náhodné | registry a SRAM losované, `RSTSCKR` podle `START_MODE` | obě desky, pět zapnutí |

### E. Ladicí modul

| # | Otázka | Emulátor | Jak |
|---|---|---|---|
| E1 | **Doba odpovědi hostitele** (A-018): od zápisu `DMDATA0` do potvrzení | 64 taktů (1,3 µs), ve variacích až jednotky ms | SysTick, 100 vzorků |
| E2 | `DMDATA0/1`: zápis bajtu a půlslova, čtení `DMSTATUS_SENTINEL`, ostatní adresy 0xE00000xx | část slova se zapíše; 0 | `DMDATA1` a čekání na potvrzení |
| E3 | `DBGMCU_CR` (0x7C0): které bity drží, zachová se po resetu? platí bity 0, 1, 4, 5 z TRM, nebo 8, 9, 12, 13 z hlavičky SDK? | drží všechny, nic nedělají | zápis vzorů, pak E4 |
| E4 | **Co běží při zastaveném jádře**: SysTick, TIM1, TIM2, IWDG, WWDG, DMA, s bity `DBGMCU_CR` i bez nich | stojí celá deska (A-011, záměr) | zastavení programátorem, skok čítačů; viz P21 |

### Rozhodnutí k soupisu (zadavatel 2026-12-18: „Ano, všude (a)“)

- **P19 (zápis `LKUPEN`):** při průzkumu RCC byl tento bit zakázaný, protože sousedí s `LDOTRIM`. Pro D2 je potřeba ho vypnout.
  - (a) **schváleno:** povolit změnu jen bitu 6, ostatní bity se zapíšou tak, jak se přečetly. Reset ho vrátí na 1;
  - (b) nevypínat, změří se jen chování se zapnutým hlídáním.
  - Důvod pro (a): hlavička SDK bit zná a bez D2 nebude jasné, co se stane programu, který hlídání vypne.
- **P20 (přerušení po jeho vypnutí):** když C6 ukáže, že obsluha na čipu může začít ještě po instrukci, která přerušení vypnula, co s tím v emulátoru?
  - (a) **schváleno:** přenést jen toto pořadí, protože na něm stojí každá kritická sekce. Počty taktů zůstanou a dopíšou se k věcím pro revizi časování (Q1, Q3);
  - (b) nechat všechno na revizi časování a zatím jen popsat.
  - Důvod pro (a): je to chyba, kterou program na desce udělá jednou za hodně běhů. Právě takovou má emulátor ukázat.
- **P21 (zastavené jádro a `DBGMCU_CR`):** v emulátoru se při ladění zastaví čas celé desky (A-011).
  - (a) **schváleno:** nechat to tak. Skutečné chování změřit, popsat v `PROGRAMATOR.md` a v emulátoru opravit jen to, které bity registr drží;
  - (b) při zastavení nechat běžet periferie, které na čipu běží.
  - Důvod pro (a): zastavený čas je pro ladění více čipů a krok zpět výhoda, (b) by ji zrušilo.
- **P22 (kód přepsaný těsně před provedením):** když A4 potvrdí, že čip provede starou instrukci:
  - (a) **schváleno:** emulátor na takový zápis upozorní varováním, ale provede dál novou instrukci;
  - (b) provést starou jako čip.
  - Důvod pro (a): v běžném firmwaru se to nestává (kód se do SRAM kopíruje dávno před spuštěním), a (b) by zasáhlo do nejrychlejší smyčky emulátoru.

Ostatní podle rozhodnutí k oddílům 1 až 7: dvě sondy (`probe_core_a`: A, B, C; `probe_core_b`: D a E), každá na obou deskách, dva běhy, jedna oprava emulátoru za obě. Kde se čip liší od manuálu, řídí se emulátor čipem. Chování CH32V00x se nezmění, dokud ho nikdo nezměří. Na konci zůstane na deskách neškodný firmware.


### Výsledky (2026-12-18)

- **Záznamy:** `calibration/2026-12-18/probe-core-a-<UID>.log` (části a1, a2, a3, dva běhy za sebou), `probe-core-b-<UID>.log` (b1, b3, dva běhy), `probe-core-b2-<UID>.log` (studený start: záznam s programátorem a pět zapnutí bez něj), `probe-core-e4-<UID>.log` (pokus o E4, surové výpisy SRAM). Skript `firmware/probe_common/core_bench.sh`. Řádky bez `val.` jsou na obou deskách a ve všech bězích stejné až na tovární data za systémovou flash (`b4.sysend`: UID, kalibrace) a zbytky, které nechá programátor (`start`, `e2.scan`). Option bytes jsou tovární (`probe-core-options.txt`).
- **Chování čipu** je popsané v [CORE.md](CORE.md) (pravidla pro firmware na začátku), rozpory s manuálem v [QUESTIONS.md](QUESTIONS.md) Q-037, výsledky ověření předpokladů v `ASSUMPTIONS.md` (A-005, A-008, A-011, A-018, A-020, A-022, A-027, A-030, A-033 až A-035, A-037).
- **A1:** všech 40 896 spuštěných 16bitových kódů (bez skoků, větvení a `c.ebreak`, ty výběrem) i zástupci 32bitových kódů dávají přesně totéž co dekodér emulátoru (18 744 nelegálních, 555 bez účinku).
- **P19 (a):** s `LKUPEN` = 0 jádro při lockupu stojí (obsluha neběží dokola) a čeká na IWDG; reset vrátil `LKUPEN` na 1. Ostatní bity `EXTEN_CTR` se zapisovaly tak, jak se přečetly (bit 7 `LKUPRST` se tím zápisem jedničky smazal).
- **P20 (a):** C6 to potvrdilo: po zápisu `IRER`, prahu nebo vypnutí přerušení v SysTicku obsluha ještě začne, až o 2 (PFIC) nebo 3 (SysTick) instrukce později; po `csrc mstatus` nikdy. Emulátor přebral pořadí: přerušení, jehož žádost už byla na cestě, vezme ještě `irq.pend.delay` taktů po zápisu (`Pfic.lingerAfter`). Počty instrukcí a to, že po zapnutí `MIE` proběhnou ještě dvě instrukce, jsou v tabulce „Vrátit se při změně časování“ (`ukoly/U2A-nalezy.md`).
- **P21 (a):** `minichlink` umí jádro zastavit a rozběhnout bez restartu (`-h`, pak `-kr` a `-e`; ověřeno s `printf_probe`). S měřicím firmwarem ale zastavení čip restartovalo nebo ho nechalo stát a výsledky desek si odporují, **E4 je proto nezměřené** (popis v `PROGRAMATOR.md` a `CORE.md`). `DBGMCU_CR` drží všech 32 bitů a reset ho nemění: emulátor to dělal už dřív, nic se neměnilo. V emulátoru dál stojí celá deska (A-011).
- **P22 (a):** A4 potvrdilo: instrukce v prvním slově za instrukcí zápisu se provede postaru (`fence`, `fence.i` i skok pomohou). Emulátor provede novou a ohlásí `W-SMC`; v horké smyčce je to jedno odečtení a porovnání u zápisu do SRAM. Rychlost smyčky před opravou a po ní: `docs/BENCHMARKS.md`.
- **Osm očekávaných rozdílů:** potvrdilo se všech osm. (1) Lockup čip resetuje, ale **bez příznaku v `RSTSCKR`**, jen s `LKUPRST`. (2) NMI přijde s `MIE` = 0 a přeruší i obsluhu výjimky a druhou úroveň. (3) Událost nechá každý vstup do obsluhy, i výjimky. (4) Existují jen přerušení 2, 3, 12, 14 a 16 až 38. (5) Obsluha výjimky je v `GISR` a v `IACTR` (bit 3). (6) Viz P22. (7) `ebreak` vyvolá výjimku 3 i s programátorem; emulátor v profilu `dev` zastaví desku (záměr). (8) Výjimka 1 jen za koncem flash a SRAM a v několika dírách; jinde čip provede, co čte (registry periferií, systémovou flash, option bytes, nulu jako nelegální instrukci).
- **Co nikdo nečekal:**
  - `ecall`, `ebreak`, `mret` a `wfi` přehlíží pole `rd` a `rs1`; `mcause` drží jen bit 31 a bity 7:0.
  - **Reset nemaže `mscratch`, `mepc` a `mcause`.** Po zapnutí v nich jsou zbytky bootloaderu (`mepc` = 0x3FE).
  - Čtení a zápis za koncem flash a SRAM vyvolají výjimku 5 a 7 (dřív se měřilo jen 0x50000000, kde se čte 0).
  - Dva kanály VTF se stejným číslem: jádro skočí na **bitový OR obou adres**. VTF má jen dva kanály, 6bitové číslo a adresu v bitech 31:28 a 19:1, funguje i pro NMI.
  - Rámec HPE se v oblasti 0x2xxxxxxx zrcadlí do SRAM; `EABIEN` ukládá jen 7 registrů; nezarovnaný `sp` vrátí do registrů nesmysly; tail-chaining s HPE nechá druhé obsluze v `a0` hodnotu první.
  - Za zápisem `SYSRESET` proběhne ještě jedna instrukce. Zápis bajtu nebo půlslova do `DMDATA0/1` se ztratí. Programátor odpovídá za 1,5 až 4,4 ms.
- **Emulátor** po opravě vypíše všechny části stejně jako čip (`packages/core/test/core-chip.test.ts`) až na vyjmenované řádky, každý s důvodem v testu a v [CORE.md](CORE.md) „Co emulátor nedělá“: časování (`c6.*`, `c7.3`, `c7.4`, `b6.4`, `b6.5`, `d4.*`, `c5.wfi.2`), P22 (`a4.*`), bootloader a tovární data, zbytky na sběrnici, program ladicího modulu, nezarovnaný `sp` u HPE, tail-chaining s HPE a `DBGMCU_CR` od programátoru. Stav čipu verze 12, relace formát 16. CH32V00x se nemění (položka `core.measured` je jen v popisu CH32V003).
- **Časování CPU** se nepohnulo (`timing/` beze změny).
- **Nezměřeno a proč:** E4 (viz P21); NMI během lockupu (NMI nejde vyvolat zvenčí); reset přes NRST, option bytes, `LDOTRIM` a bit 15 `EXTEN_CTR` (zakázáno); CH32V00x (není čip). Nic z oddílu nepotřebuje dvě desky, do [ukoly/U3-dve-desky.md](ukoly/U3-dve-desky.md) proto nic nepřibylo.
- **Poučení pro další sondy:** (1) Kód testovaný přes harness (registry nastavené na vzor, konec `ecall`) je rychlý a obecný (`probe_common/core.h`), obsluha přerušení uvnitř ale potřebuje správné `gp` a `sp`. (2) Hash bez násobení: jádro V2A nemá `mul` a softwarové násobení zpomalí sondu desetkrát. (3) Dlouhé řádky dělí `print_log` na pokračování `+`, test je musí spojit. (4) Při ladění sondy na čipu se vyplatí oddělit chyby sondy od chování čipu malými kroky: tři ze čtyř prvních „rozdílů“ byly chyby sondy (`gp` v obsluze, přímé čtení adresy s výjimkou, přetečení zásobníku).
- **Nehody a odchylky od postupu:** viz závěrečná zpráva úkolu (`docs/PREDANI.md`).

---

## 9. I2C1, SPI1, USART mezi deskami a zbytek pro dvě desky: soupis otázek

**Stav: schváleno zadavatelem 2026-12-18 („Ano, všude (a)“: P23 a, P24 a, P25 a), změřeno týž den, výsledky na konci oddílu; desky propojené podle tabulky (drát 9 byl zapojený jen pro E6).** Sloupec Emulátor popisuje stav před opravou.

Zdroje: TRM V1.3 kap. 12 (USART), 13 (I2C), 14 (SPI), 7.3.2.1 (`AFIO_PCFR1`), datasheet (piny; vývod SMBA čip nemá), `packages/core/src/peripherals/i2c.ts`, `spi.ts`, `usart.ts`, `gpio.ts`, předpoklady A-017, A-039, A-042, A-044, [USART.md](USART.md) „Neměřeno“, [ukoly/U3-dve-desky.md](ukoly/U3-dve-desky.md) (oddíl „Z průzkumu na jedné desce“), `ch32v003hw.h` (`SPI_CTLR1_LSBFIRST`, `SPI_HSCR_HSRXEN`). I2C a SPI se zatím na čipu neměřily vůbec, kromě klidových úrovní (`GPIOPROBE z.silent`, `nss`).

**Už změřeno** (oddíly 2, 4, 5, 7) a neopakuje se: vysílač a přijímač USART na jedné desce (vzorkování, příznaky, `IDLE`, LIN, CTS, poloviční duplex, CK jako výstup); NSS mastera se `SSOE` na PC0; uvolněné linky I2C při `PE` = 1 budí push-pull 1; bez hodin periferie nebudí piny; analogový režim odřízne pin od časovačů a EXTI.

### Propojení desek

Mapování podle TRM 7.3.2.1 (ověřeno): USART1 mapování 0 TX PD5, RX PD6, RTS PC2, CK PD4; mapování 2 TX PD6, RX PD5; mapování 3 CK PC5, TX PC0, RX PC1, CTS PC6, RTS PC7. I2C1 mapování 0 SCL PC2, SDA PC1; mapování 1x SCL PC5, SDA PC6. SPI1 mapování 0 NSS PC1, SCK PC5, MISO PC7, MOSI PC6.

| Drát | Deska A (LinkE `7DBE8F06035B`) | Deska B (LinkE `69618F06EEFE`) | K čemu |
|---|---|---|---|
| 1 | G | G | společná zem, zapojit první |
| 2 | PD5 | PD6 | USART: TX A → RX B |
| 3 | PD6 | PD5 | USART: TX B → RX A |
| 4 | PC1 | PC1 | I2C SDA, SPI NSS, RX USART v mapování 3 |
| 5 | PC2 | PC2 | I2C SCL, RTS USART, spoušť ADC |
| 6 | PC5 | PC5 | SPI SCK, CK USART v mapování 3 |
| 7 | PC6 | PC6 | SPI MOSI |
| 8 | PC7 | PC7 | SPI MISO |
| R1 | 5,1 kΩ mezi PC1 a V | – | pull-up SDA |
| R2 | 5,1 kΩ mezi PC2 a V | – | pull-up SCL |
| (9) | PC4 | PA1 | jen podle P25, dočasně: hodiny HSE pro desku B |

- **V** desek se **nespojuje**: každou desku napájí její LinkE. Zem spojuje drát 1 (a USB obou LinkE).
- Žádný drát na PD1 (SWIO), PD7 (NRST) a na volné piny (PC0, PC3, PC4, PD0, PD2, PD3, PD4, PA1, PA2), kromě dočasného drátu 9. Starší sondy volné piny budí.
- Dráty co nejkratší (do 15 cm) a bez sériových rezistorů: rezistor s kapacitou pinu by zpozdil hrany o desítky ns, tedy o takt a víc, a zkreslil měření zpoždění.
- **Pravidlo budičů:** na každé síti budí nejvýš jeden čip. I2C jen open-drain (periferie nebo GPIO open-drain), TX a MOSI, SCK, NSS jen strana, která je v dané části master nebo vysílač, MISO jen vybraný slave. Dokud se sondy nedohodnou, kdo je kdo, drží oba čipy propojené piny jako vstupy. `printf_probe` je nebudí, propojení je s ním bezpečné.
- **Vypínání:** když se jedna deska vypíná (studený start, `-ktf`), druhá musí mít propojené piny jako vstupy, jinak by ji napájela přes ochranné diody pinů. Jinak se vypínají obě.
- **Kontrola zapojení (krok 0 měření):** každý drát se ověří jen slabými pully (jedna strana pull-up nebo pull-down, druhá plovoucí vstup čte), obě úrovně a oba směry; na PC1 a PC2 se navíc pozná pull-up 5,1 kΩ (přetlačí vnitřní pull-down). Při chybě se neměří dál.
  - **Provedeno 2026-12-18** (`firmware/probe_wires`, obě desky naráz přes `probe_common/bench.py --prefix WIRES`, záznamy `calibration/2026-12-18/probe-wires-<UID>.log`): všech 30 fází na obou deskách podle očekávání. Dráty 2 až 8 vedou v obou směrech, žádné záměny ani zkraty mezi nimi, PC1 a PC2 čtou 1 i s pull-downem na obou deskách (pull-upy 5,1 kΩ jsou zapojené). Na deskách je znovu `printf_probe` (zpětně přečtený), option bytes tovární. Měřicí session může krok 0 zopakovat stejným obrazem (`prebuilt/probe_wires.elf`).

### Jak měřit

| Co | Jak |
|---|---|
| role | jedna sonda pro obě desky, roli určí UID; obě běží naráz, výpis z obou terminálů |
| čas mezi deskami | hodiny desek se liší, takže čas se měří vždy na **jedné** desce: obě hrany (vlastní i protějšku) zachytí časovač téže desky na propojených pinech (TIM2 mapování 01: CH1 PC5, CH2 PC2, CH4 PC1; TIM1 mapování 01: CH1 PC6, CH2 PC7; TIM2 mapování 11: CH3 PD6, CH4 PD5). Vstupní cesta pinu čte i výstup alternativní funkce, zpoždění záchytu je změřené (oddíl 1) |
| přesné podněty | protějšek místo periferie dělá hrany programem (GPIO open-drain na I2C, push-pull na SPI a USART jen tam, kde měřená deska pin nebudí), po krocích jednoho taktu; tak se oddělí zpoždění periferie od chyby vzorkování |
| periferie proti periferii | každá otázka nejdřív „bit-bang“ proti periferii, potom skutečná periferie proti periferii (I2C master A se slave B a obráceně, SPI totéž, USART obě strany) |
| standby | jako v oddílu 7 (IWDG, značka v SRAM); budicí desku nikdy nevypínat |

**Co se měřit nebude:** I2C mapování 01 a USART mapování 1 (PD1 je SWIO); SMBus jako protokol (čip nemá vývod SMBA; registry ano, B1); úplné řízení toku RTS → CTS mezi čipy (RTS je na PC2 nebo PC7, CTS na PD3, PC3 nebo PC6: dnešní dráty je nespojí); poloviční duplex USART mezi čipy (dva výstupy na jednom drátu); takty CPU a DMA (Q1 až Q8); etapa 6 kalibrace a závěrečné měření (P23).

### Kde už teď čekám rozdíl

1. **Perioda SCL** (B2): emulátor počítá vysokou fázi od uvolnění SCL. Skutečná linka s pull-upem 5,1 kΩ stoupá stovky ns a čip (jako STM32F1) nejspíš počítá vysokou fázi až od chvíle, kdy SCL uvidí vysoko. 100 kHz bude na čipu pomalejších.
2. **BUSY při cizím masteru** (B12): emulátor bez vlastní adresy cizí provoz nevidí (A-042), TRM říká, že `BUSY` se mění i s `PE` = 0.
3. **PEC, POS, LAST** (B9, B10, B14): emulátor jen varuje (`W-I2C`).
4. **`LSBFIRST`** (C1): TRM bit 7 `CTLR1` vede jako rezervovaný a říká „jen MSB první“, ch32fun ho definuje a blokové schéma ho kreslí. Emulátor ho ignoruje.
5. **RXONLY mastera, jednovodičový příjem mastera a jednovodičový slave** (C13): emulátor jen varuje (`W-SPI`).
6. **`HSRXEN`** (C6): v emulátoru bez účinku.
7. **RTS** (D2): emulátor ho nedělá (`W-USART`).

### A. Zapojení

| # | Otázka | Emulátor | Jak |
|---|---|---|---|
| A1 | Jsou dráty 1 až 8 a pull-upy podle tabulky? | – | krok 0 výše |
| A2 | Klidové úrovně SCK, MOSI a MISO vypnutého SPI (s hodinami a bez nich, `SPE` = 0 a 1 bez slova) | SCK na `CPOL`, MOSI 0, MISO plove; bez hodin nic | protějšek čte pin s pull-upem a pak s pull-downem |

### B. I2C1

| # | Otázka | Emulátor | Jak |
|---|---|---|---|
| B1 | Které bity drží registry: `CTLR1` bity 1, 3, 4 (SMBus podle STM32F1, TRM je vede jako rezervované), `STAR1` bity 14 a 15 (`TIMEOUT`, `SMBALERT`), registr na 0x20 (TRM 13.3 zmiňuje `RTR`), `CKCFGR` bity 12 a 13 | `CTLR1` maska 0x9fe1, na 0x20 nic | zápis jedniček a čtení, jedna deska |
| B2 | Perioda SCL a délka obou fází pro standard 100 kHz a fast 400 kHz s `DUTY` 0 a 1, `CCR` pod minimem, `FREQ` jiné než skutečný kmitočet | vzorce STM32F1, nic nezávisí na `FREQ`, linka bez náběhu | master A na neexistující adresu; A zachytí vlastní SCL (TIM2 CH2), B nezávisle totéž |
| B3 | START, opakovaný START a STOP: doby od SDA k SCL, volná sběrnice mezi STOP a dalším STARTem; závisí na `FREQ`? | SDA klesne, SCL po `T_high`; STOP obráceně | jako B2, obě linky (TIM2 CH2, CH4) |
| B4 | Kdy master mění SDA po sestupné hraně SCL (doba držení), závisí na `FREQ`? | hned po hraně | jako B3 |
| B5 | Za kolik taktů po hraně SCL odpoví slave (ACK, datový bit) a kdy vzorkuje | 3 takty PCLK | B bit-bang master posouvá okamžik čtení SDA po taktu; potom A zachytí SCL i SDA při přenosu periferie B |
| B6 | Natahování hodin slave: po `ADDR`, při `BTF`, za jak dlouho po vymazání pustí SCL; `NOSTRETCH` = 1: `OVR`, podtečení (co se pošle dvakrát) | podle STM32F1, opakuje předchozí bajt | A slave, B master (bit-bang i periferie), A zachytí SCL |
| B7 | Master proti natažené SCL: kdy začne vysoká fáze po náběhu | 3 takty po náběhu | B drží SCL nízko o krocích taktu, A zachytí |
| B8 | Příznaky a jejich mazání: `SB`, `ADDR` (TRM ho vede jako RW0, text jako čtení `STAR1` a `STAR2`), `BTF`, `STOPF`, `ADD10`, `TxE` a `RxNE` po STARTu a STOPu, `AF` při NACK, přerušení událostí a chyb | podle STM32F1 | stavy po každém kroku obou stran |
| B9 | Master přijímač: jeden, dva (`POS`) a víc bajtů; kdy musí software smazat `ACK` a nastavit `STOP` | `POS` neemulováno | A master čte z B slave, varianty pořadí zápisů |
| B10 | DMA: žádosti kanálů 6 a 7, `LAST` (NACK posledního bajtu) | `LAST` neemulováno | A master s DMA, B slave |
| B11 | Chyby: `BERR` (START nebo STOP uprostřed bajtu), `ARLO` (druhý master táhne SDA dolů, když A posílá 1), co pak udělají linky | podle TRM, master `BERR` sběrnici nepustí | B bit-bang na open-drain GPIO |
| B12 | `BUSY` a čekání STARTu, když vysílá cizí master: A s `PE` = 0, s `PE` = 1 bez adresy, s adresou | bez adresy cizí provoz nevidí | B master, A čte `STAR2` a žádá START během přenosu |
| B13 | Adresy: 10bitová, dvojí (`ENDUAL`, `DUALF`), všeobecné volání (`ENGC`, `GENCALL`), `R` po opakovaném STARTu, vlastní adresa mastera | podle TRM | B master adresuje A slave |
| B14 | PEC: `ENPEC`, `PEC`, `PECERR`, hodnota `STAR2.PEC` | neemulováno | obě strany s PEC, B jednou se špatným bajtem |
| B15 | Vstupní filtr: krátké pulzy na SCL a SDA (1 až 10 taktů) | žádný filtr, jen zpoždění | B dělá pulzy GPIO, A slave hlásí, co viděl |
| B16 | `SWRST` a `PE` = 0 uprostřed přenosu: linky, příznaky, stav sběrnice | linky pustí, vše smaže | obě role |
| B17 | Mapování 1x (SCL PC5, SDA PC6) funguje | ano | pull-upy dělá protějšek vnitřními pully, pomalu |

### C. SPI1

| # | Otázka | Emulátor | Jak |
|---|---|---|---|
| C1 | Registry: drží bit 7 `CTLR1` (`LSBFIRST`) a posílá pak LSB první? `STATR` bity 3 a 2 (`UDR`, `CHSID`), `HSCR`, reset `STATR` 0x0002 a `CRCR` 0x0007 | bit 7 bez účinku | zápis a čtení; s B jako slave se pozná pořadí bitů |
| C2 | Master: za kolik taktů po zápisu `DATAR` první hrana SCK, mezera mezi slovy těsně za sebou (8 a 16 bitů) | začne v taktu zápisu, bez mezery | A zachytí vlastní SCK (TIM2 CH1) |
| C3 | Kmitočet SCK pro `BR` 0 až 7 a střída při `BR` = 0 | PCLK / 2^(BR+1), střída 1:1 | jako C2 |
| C4 | Kdy master mění MOSI proti hranám SCK pro `CPHA` 0 a 1, úroveň MOSI mezi slovy a po nich | MSB na začátku slova, mezi slovy 0 | A zachytí SCK i MOSI (TIM1 CH1) |
| C5 | Zpoždění MISO slave za posouvací hranou SCK a kdy slave vzorkuje MOSI | 2 takty PCLK | A slave, B bit-bang master po taktu; potom periferie B a A zachytí |
| C6 | Nejvyšší kmitočet, se kterým slave spolehlivě přijímá a vysílá; účinek `HSRXEN` u mastera při `BR` = 0 | spolehlivě do PCLK / 8, `HSRXEN` bez účinku | B master `BR` 0 až 3, s `HSRXEN` i bez, kontrolní součet |
| C7 | Co pošle slave, kterému software nic nezapsal (podtečení) | znovu obsah posuvného registru | A slave bez zápisu, různé předchozí slovo |
| C8 | MISO slave s NSS = 1, mezi slovy a po posledním bitu | NSS = 1: plove | B čte MISO s pull-upem a s pull-downem |
| C9 | NSS pinem: výběr a zrušení výběru uprostřed slova (počítadlo bitů, data), master se `SSOE` proti cizímu NSS, `MODF` a co pak zbude z `SPE` a `MSTR` | `MODF` smaže `SPE` a `MSTR` | B budí PC1 (A bez `SSOE`) |
| C10 | `BSY`, `TXE`, `RXNE` proti hranám SCK (master i slave) | podle A-044 | čtení `STATR` v těsné smyčce a záchyt SCK |
| C11 | `OVR`: které slovo zůstane v `DATAR`, mazání | nové slovo se ztratí | A slave nečte, B pošle tři slova |
| C12 | CRC v 8 a 16 bitech, `CRCNEXT`, `CRCERR`, vlastní polynom | STM32F1 | obě strany s CRC, jednou se špatným |
| C13 | Jednovodičový režim (`BIDIMODE`) mastera k příjmu, slave, `RXONLY` mastera | jen vysílání mastera | **jen** s rolemi, kde na MOSI budí jediný čip; přepnutí směru jen s protějškem jako vstupem |
| C14 | Žádosti DMA (kanály 2 a 3) proti `TXE` a `RXNE` | jako u časovačů (A-026) | A master s DMA, B slave |

### D. USART mezi deskami

| # | Otázka | Emulátor | Jak |
|---|---|---|---|
| D1 | Skutečná tolerance rychlosti mezi dvěma čipy: první krok `BRR`, kdy přijímač hlásí `NE`, `FE` nebo chybný bajt, obě strany a obě role | model vzorkování A-017 a variace HSI | B vysílá s `BRR` posunutým po malých krocích, A přijímá; pak obráceně; poměr HSI desek se změří zvlášť (jedna deska vysílá známý počet bitů, druhá je změří časovačem) |
| D2 | RTS: kdy klesne a stoupne proti `RXNE` a čtení `DATAR` | neemulováno | A mapování 0 (RTS PC2), B vysílá na PD6 a čte PC2 jako vstup |
| D3 | Synchronní příjem (`CLKEN`, `RE`): na které hraně CK se bere bit pro `CPOL` a `CPHA`, vliv `LBCL` | podle STM32F1 | A mapování 3 (CK PC5, RX PC1), B sleduje CK a mění PC1 pomalu (velké `BRR`) |
| D4 | RX na PD5 se skutečnými daty | stejné jako PD6 | obě desky mapování 2 (TX PD6, RX PD5): dráty 2 a 3 pak vedou správně |
| D5 | Analogový režim na vstupech RX, SCK, MOSI, NSS, SCL a SDA: vidí periferie 0, vznikne start bit nebo hrana? | analogový režim dává všem digitálním vstupům 0 | B vysílá nebo drží 1, A přepíná pin do analogového režimu a zpět |

### E. Zbytek pro dvě desky (z U3, oddíl „Z průzkumu na jedné desce“)

| # | Otázka | Emulátor | Jak |
|---|---|---|---|
| E1 | Spoušť ADC z PC2 (`ADC_ETRGREG_RM` = 1): zpoždění od hrany ke spuštění převodu | bez zpoždění, jako PD3 | B dává hranu na PC2, A zachytí hranu (TIM2 CH2) a čas `STRT` |
| E2 | Spoušť ADC z PC2 v analogovém režimu | spoušť jde dál | jako E1, PC2 v analogovém režimu |
| E3 | Probuzení ze standby hranou: doba od hrany do první instrukce; zasekne čip hrana v okně zastavování hodin (724 až 727 taktů HSI po `wfi`)? | `wake.standby` 247 µs; zaseknutí jen od SysTicku | B posouvá hranu na PC2 po taktu proti usnutí A, A odpoví na PC5 |
| E4 | Příjem USART, SPI a I2C do čipu, který usnul uprostřed znaku | přijímač pokračuje od místa, kde stál | B vysílá, A usne uprostřed znaku |
| E5 | I2C slave, který usne během natahování hodin: drží SCL v 0? | drží (hodiny stojí, linka zůstane) | A slave usne po `ADDR`, B čte SCL |
| E6 | CSS, když z HSE běží SYSCLK (přímo a přes PLL), a MCO a PLL z HSE nad HCLK | nevyzkoušeno | jen s drátem 9 (P25): A dává MCO nebo výstup časovače na PC4, B bere HSE z PA1; A hodiny vypne, B je pod IWDG |

### Rozhodnutí k soupisu (zadavatel 2026-12-18: „Ano, všude (a)“)

- **P23 (rozsah bodu 9):**
  - (a) **schváleno:** změřit tento soupis jako body 1 až 8 (sondy, obě desky, test proti čipu, jedna oprava). Úkol U3 (etapa 6 kalibrace, `emu calibrate` pro dvě desky, závěrečné měření všech etap) připravím zvlášť až po sloučení bodu 9;
  - (b) spojit bod 9 s U3 do jednoho úkolu.
  - Doporučuji (a): závěrečné měření má smysl až s opraveným emulátorem a etapa 6 převezme hotové sondy.
- **P24 (co emulátor neumí a čip ano):**
  - (a) **schváleno:** emulovat, co se na čipu změří a funguje: PEC, `POS`, `LAST`, `RXONLY` a jednovodičový příjem SPI, `LSBFIRST` (pokud funguje), RTS. SMBus jen jako registry;
  - (b) jen popsat, varování zůstanou.
  - Doporučuji (a), jako u USART (P4 a): příklady ch32fun tyto bity nepoužívají, ale kód převzatý ze STM32F1 nebo z knihovny WCH ano (`LAST` při čtení přes DMA, `POS` při čtení dvou bajtů). Emulátor, který je jen ohlásí, by se pak choval jinak než čip.
- **P25 (dočasný drát 9, PC4 desky A na PA1 desky B):**
  - (a) **schváleno:** měřicí session požádá zadavatele o zapojení až po částech A až E5 a po měření E6 o odpojení;
  - (b) ne, E6 zůstane neměřené.
  - Doporučuji (a): jinak se CSS se SYSCLK z HSE nezměří nikdy a drát je potřeba jen na pár minut.

Ostatní podle rozhodnutí k oddílům 1 až 8: sondy (`probe_i2c`, `probe_spi`, `probe_link` pro D a E), obě desky naráz, dva běhy, jedna oprava emulátoru za celý oddíl. Kde se čip liší od TRM, řídí se emulátor čipem; CH32V00x se nemění. Option bytes se nemění. Na konci zůstane na obou deskách `printf_probe`, propojení může zůstat.


### Výsledky (2026-12-18)

- **Záznamy** (`calibration/2026-12-18/`): `probe-i2c-<UID>.log` (části 1 a 2, dva běhy za sebou), `probe-spi-<UID>.log` (totéž), `probe-link-<UID>.log` (D1 až D5, E1, E2; dva běhy), `probe-link-e45-sleeper<0|1>-<UID>.log` (E4, E5: spí deska A, resp. B; výsledky vypisuje druhá deska, záznam spící desky končí jejím prvním standby), `probe-link-e3-sleeper<0|1>-<UID>.log` (E3), `probe-link-e6-<UID>.log` a `probe-link-e6-extra-db0dabcd454dbe73.log` (E6 s drátem 9: dva běhy a osm dalších). Kontrola zapojení na začátku zopakovaná (`probe_wires`, stejné jako ráno). Skripty `firmware/probe_common/twoboard.sh` (obraz na obě desky naráz), `link.h` (role podle UID, handshake, poměr hodin, záznam hran časovačem přes DMA). Obrazy `firmware/prebuilt/probe_i2c1`, `probe_i2c2`, `probe_spi1`, `probe_spi2`, `probe_link1`, `probe_link3s0`, `probe_link3s1`, `probe_link4`, `probe_link5s0`, `probe_link5s1`.
- **Chování čipu** je popsané v [I2C.md](I2C.md), [SPI.md](SPI.md) a [USART.md](USART.md) (pravidla pro firmware na začátku), rozpory s TRM v [QUESTIONS.md](QUESTIONS.md) Q-038, výsledky ověření v `ASSUMPTIONS.md` (A-017, A-039, A-042, A-044). Obě desky dávají totéž; mezi běhy se liší jen řádky závislé na analogu (náběh linky ±1 takt), na fázi hodin dvou desek a na hranicích tolerance rychlosti, každý uvedený v testu.
- **Hodiny desek:** deska A je o 0,13 % rychlejší než B (`hsi`: 1 922 500 taktů A na 1 920 000 taktů B). Emulátor v testu dostane stejný poměr.
- **Sedm očekávaných rozdílů:** (1) **potvrzeno:** vysoká fáze SCL se počítá od viděného náběhu (`T_high` + 1), perioda 100 kHz je o náběh a takt delší (484 místo 480 taktů). (2) **potvrzeno:** `BUSY` sleduje cizí přenos i bez adresy a START na něj čeká; s `PE` = 0 se ale nemění (TRM opak). (3) **PEC, `POS`, `LAST` fungují** a emulují se; PEC slave vysílače je na čipu chybný. (4) **`LSBFIRST` funguje**, emuluje se. (5) **RXONLY, jednovodičový příjem mastera i jednovodičový slave fungují**, emulují se (master hodiny generuje bez přestávky). (6) **`HSRXEN` nemá viditelný účinek** do PCLK/2 (registr se čte 0); emulátor beze změny. (7) **RTS funguje** (nahoře od konce datových bitů do čtení `DATAR`), emuluje se.
- **Co nikdo nečekal:**
  - I2C: `FREQ` určuje dobu držení dat (`floor(FREQ/4)` + 5 taktů) a funguje i nad 36; START, opakovaný START a STOP se řídí `T_low`; `CCR` 0 je 4096, vysoká fáze 1 takt master po STARTu zastaví; slave pouští natažené SCL až `floor(4·FREQ/3)` + 8 taktů po přístupu; žádný vstupní filtr (puls 1 taktu je hrana); `PE` = 0 přenos zmrazí (linky zůstanou, příznaky také); `ADDR` nejde smazat zápisem 0; po NACK přijímač mastera dál nečte; podtečení slave s `NOSTRETCH` posílá adresu čtení.
  - SPI: SCK budí master už s `MSTR`, MOSI je v klidu 1; slovo začíná takt po zápisu, `RXNE` přijde takt po poslední hraně, ne po posledním vzorku; MISO slave jde přímo od SCK (méně než takt), slave přijímá i ve standby; zápis `CTLR1` při `MODF` nenastaví `SPE` ani `MSTR`; posuvný registr slave přežije reset periferie.
  - USART: synchronní příjem vzorkuje hranami CK a bez `LBCL` bajt nedokončí; analogový režim na RX udělá start bit.
  - E1 a E2: spoušť ADC z PC2 má stejné zpoždění jako z PD3 a v analogovém režimu nespustí (emulátor spouštěl).
  - E3: probuzení hranou PC2 ze standby trvá 247 µs, podle fáze hrany (po 2 taktech HSI) asi o 4 µs déle; hrana v okně zastavování hodin čip nezasekla (zasekává SysTick, A-046; emulátor zasekával i událostí z pinu, opraveno). E5: slave, který usne po `ADDR`, drží SCL dole celé standby.
  - E6: CSS při SYSCLK z HSE přepne na HSI a vyvolá NMI podle TRM, přímo i přes PLL; s PLL z HSE se ale čip jednou z deseti výpadků zasekl až do resetu od IWDG (Q-038 bod 14).
- **Emulátor** po opravě (I2C, SPI, RTS, spoušť ADC, `Dma.remaining`, okno zaseknutí jen bez události z pinu; jen u CH32V003, CH32V00x postaru) vypíše všechny části jako čip (`packages/core/test/twoboard-*-chip.test.ts`; část 4, E6, se nespouští, protože HSE napájené z pinu emulátor nemá, jen vnitřní oscilátor s výpadkem `failHse`; E3 běží asi 4 minuty) až na vyjmenované řádky s důvodem: náběh linky přes pull-up (ideální sítě), fáze hodin dvou čipů a dotazovacích smyček, synchronní příjem USART (opraven 2026-12-19, Q-038 bod 13: řádky `sync.*` se shodují), PEC slave vysílače, SPI s DMA v obou směrech, obsah posuvného registru slave, příjem SPI ve standby, delší probuzení podle fáze hrany, plovoucí linky (A-015) a nedeterministické případy čipu (`NOSTRETCH`, čtení bez `POS`). Stav čipu verze 13, relace formát 17.
- **Časování CPU** se nepohnulo (`timing/` beze změny); do tabulky „Vrátit se při změně časování“ (`ukoly/U2A-nalezy.md`) přibyl jeden řádek (ADC z vlastního pinu o takt).
- **Nezměřeno a proč:** SMBus jako protokol (čip nemá SMBA; registry ano: bity SMBus nedrží), I2C mapování 01 a USART mapování 1 (PD1 = SWIO), úplné řízení toku RTS → CTS a poloviční duplex mezi čipy (dráty je nespojí), master SPI se `SSOE` proti cizímu NSS (dva budiče na jedné síti, pravidlo budičů), MCO z HSE a PLL z HSE nad HCLK (MCO desky B nevede na žádný drát), ladění dvou desek, CH32V00x. Etapa 6 kalibrace a závěrečné měření podle P23 až po sloučení.
- **Nehody a odchylky od postupu:** viz závěrečná zpráva úkolu (`docs/PREDANI.md`).

