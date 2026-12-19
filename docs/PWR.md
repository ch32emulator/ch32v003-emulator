# PWR, standby, AWU, PVD a watchdogy (podle čipu, M16)

`packages/core/src/peripherals/pwr.ts`, `watchdog.ts`; zastavené hodiny `Machine.stopClocks` a `startClocks`, hrany LSI `lsi.ts`; TRM kap. 2, 4 a 5; předpoklady A-011, A-037, A-046 (`docs/ASSUMPTIONS.md`), rozpory s TRM Q-036.

Změřeno 2026-12-17 na deskách A i B, na každé dva běhy (`firmware/probe_pwr_a`, `probe_pwr_b`, záznamy `calibration/2026-12-17/probe-pwr-*.log`). Emulátor se tím řídí (`packages/core/test/pwr-chip.test.ts`, `pwr-multi.test.ts`). V závorce je jméno případu sondy (a, b = která sonda).

**CH32V00x není změřený** a chová se v emulátoru dál postaru (`pwr-v00x.ts`, `watchdog-v00x.ts`, varianta `v00x`). Nic z toho, co je níž, pro něj neplatí.

## Pravidla pro firmware

1. **Před zápisem do PWR zapni hodiny (`RCC_APB1PCENR.PWREN`).** Bez nich se zápis ztratí. Když se tak ztratí `PDDS`, `wfi` se `SLEEPDEEP` čip **resetuje** (viz 2).
2. **`SLEEPDEEP` bez `PDDS` čip při `wfi` hned resetuje** a v `RSTSCKR` po tom není žádný příznak.
3. **Standby vždy končí událostí nebo přerušením, na které jádro opravdu čeká:** buď `EVENR` a `WFE`, nebo `INTENR`, povolené přerušení v PFIC a `MIE` = 1. Samotné AWU nestačí.
4. **Před usnutím smaž příznaky v `EXTI_INTFR`.** Když tam nějaký stojí, hodiny se nezastaví a čip jen spí se spotřebou běžného spánku.
5. **Po probuzení počítej s 250 µs** a s tím, že `SYSCLK` je HSI. `PLL` zapni znovu.
6. **Co má časovač, USART, SPI nebo ADC dokončit, ať dokončí před usnutím.** Ve standby všechno stojí a po probuzení pokračuje tam, kde to přestalo.
7. **IWDG nastavuj v pořadí `0x5555`, `PSCR`, `RLDR`, `0xAAAA`, `0xCCCC`.** Bez `0xAAAA` začne čítač od 0xFFF, ať je v `RLDR` cokoli, a první doba je až 4096 dílků. Příklad `iwdg` z ch32fun `0xAAAA` nemá.
8. **`0xCCCC` běžící IWDG nekrmí,** to umí jen `0xAAAA`.
9. **WWDG krm s rezervou jednoho dílku:** nový `T` začíná uprostřed rozběhnutého dílku.

## Standby

**Jak čip usíná** (b `race.*`, `val.race.*`). `wfi` se `SLEEPDEEP` a `PDDS` začne jako obyčejný spánek, se stejnou pastí v okamžiku usnutí (5 taktů HCLK, `docs/PROGRAMATOR.md`):

| Doba od `wfi` | Co se děje | Žádost, která přijde v tu dobu |
|---|---|---|
| do 570 taktů HSI (24 µs) | obyčejný spánek | budí jako ve spánku: první okamžik 1050 taktů HSI po usnutí |
| 570 až 724 taktů HSI (30 µs) | flash je vypnutá, hodiny ještě běží, i PLL | jádro běží za 247 µs, hodiny se nezastaví, PLL zůstane |
| 724 až 727 taktů HSI | hodiny se zastavují | **čip se zasekne až do resetu** (žádost SysTicku; obě desky); událost z pinu pro WFE (`EVENR`) ho nezasekne, jádro běží jako ze standby (E3 dvou desek, 2026-12-18) |
| potom | standby: běží jen LSI, AWU, IWDG a EXTI | HSI se rozběhne hned, jádro za 247 µs |

**Probuzení hranou na pinu** (dvě desky, `firmware/probe_link` část 5, E3, `calibration/2026-12-18/probe-link-e3-*.log`): od hrany na PC2 (událost EXTI pro WFE) do první instrukce 247 µs, nebo asi o 4 µs (200 taktů druhé desky při 48 MHz) později; delší a kratší doba se střídají s fází hrany po 2 taktech HSI spícího čipu. Emulátor má jen kratší (`wake.standby`), střídání nemodeluje. Hrana v okně zastavování hodin čip nezasekne (skenováno po taktu přes celé okno). Příjem USARTu, SPI a I2C do spícího čipu: [ukoly/U3-dve-desky.md](ukoly/U3-dve-desky.md) (E4, E5).

**Probuzení trvá 5930 taktů HSI (247 µs)**, datasheet uvádí 200 µs. Nezáleží na HCLK před usnutím, na `HPRE`, `LATENCY`, délce standby (0,3 až 9 ms), ani na tom, jestli je čekající kód ve flash nebo v SRAM (b `val.wake.*`), a po studeném startu bez programátoru je to totéž (b `val.cold`). Obě desky se liší nejvýš o 20 taktů. Hodiny periferií se přitom rozběhnou hned, takže časovače a SysTick těch 247 µs napočítají.

**Co čip probudí** (b `wake.awu.*`, `wake.pin.*`, `wake.clock.*`):

| Nastavení čáry EXTI (AWU nebo pin) | `wfi` | `WFE` |
|---|---|---|
| nic, nebo čára bez vybrané hrany | nic | nic |
| `EVENR` | nic, hodiny dál stojí | **probudí** |
| `INTENR` bez povolení v PFIC | hodiny se rozběhnou, **jádro spí dál** | stejně; se `SEVONPEND` probudí |
| `INTENR`, PFIC, `MIE` = 1 | **probudí**, obsluha běží první | **probudí** |
| `INTENR`, PFIC, `MIE` = 0 | jádro spí dál (hodiny nejspíš běží, odvozeno z řádku s `INTENR` bez PFIC) | stejně |

- Řádek „hodiny se rozběhnou, jádro spí dál“ je drahá past: čip zůstane v obyčejném spánku, dokud ho neprobudí jiné přerušení. To pak trvá zase 247 µs (b `val.wake.late`).
- **Příznak v `INTFR`, který čeká už před usnutím,** zastavení hodin zabrání (b `before.1`, `before.2`). Čekající přerušení jiné periferie, které není povolené, nevadí (b `before.3`).
- Událost, která čip probudila, je tím spotřebovaná. Jít hned zase spát jde, i dvacetkrát po sobě (b `after.1`, `after.2`). `SLEEPONEXIT` přes standby funguje (b `after.3`).

**Co ve standby stojí** (P17 a; b `val.wake.*`, `periph.*`): TIM1, TIM2 i s předděličkou, SysTick, USART1 uprostřed znaku, ADC uprostřed převodu, SPI1, WWDG a DMA. Po probuzení pokračují přesně tam, kde přestaly, a převod i znak se dokončí. I2C se neměřilo (piny jsou vyhrazené), emulátor ho zastaví stejně.

**Piny** drží úroveň: výstup GPIO, pull i PWM zastavené uprostřed, beze hrany (b `pins`).

**RCC po probuzení** (b `rcc.*`): `HSEON`, `HSEBYP`, `PLLON` a `SW` jsou 0, `HSION` 1. Zůstane `HPRE`, `PLLSRC`, `HSITRIM`, `CSSON`, `MCO`, `ADCPRE` i `LATENCY`. PLL jde zapnout hned.

**IWDG** ve standby čítá dál a čip resetuje, jeho registry zůstanou (b `dog.*`; poznámka TRM 4.3.3 tvrdí, že `RLDR` standby vynuluje). Drží zapnuté LSI i při `LSION` = 0. **Bez LSI AWU čip neprobudí,** pin ano (b `nolsi`).

**Usnutí během mazání flash** (program v SRAM): hodiny běží, dokud mazání neskončí, teprve pak čip usne (b `flash.erase`).

**Resety místo standby** (b `half.*`): `SLEEPDEEP` bez `PDDS` je režim Stop a reset při něm zapíná bit 1 v `USER` = 0, což je tovární hodnota (`OB_STOP_RST` v `ch32v003hw.h`, TRM bit nepopisuje). Přijde hned při `wfi` a nenechá příznak, stejně jako reset podle `STANDBY_RST` ([FLASH.md](FLASH.md)). Bit 1 = 1 jsme nezkoušeli (zákaz), emulátor s ním jen spí a varuje. Příklad `standby_btn` z ch32fun zapisuje `PDDS` bez `PWREN`, a čip se proto resetuje při každém pokusu o usnutí; spustit jsme ho nemohli, protože nastavuje i PD7.

## AWU

Počítá náběžné hrany LSI (a `awu.*`):

- `AWUEN` se chytí nejbližší hranou. **První událost přijde po 1 + (`AWUWR` + 1) · dělička hranách, každá další po (`AWUWR` + 1) · dělička.** Dělička odpovídá TRM pro všech 16 kódů.
- `AWUWR` a `AWUPSC` zapsané za běhu platí hned a nic nezačínají znovu. Když už čítač novou mez minul, musí dojít až na svůj konec (okno 64 dílků, předdělička 65 536 hran, tedy 0,5 s). Znovu začne jen `AWUEN` 0 → 1.
- Bez LSI stojí a po jeho zapnutí pokračuje. `AWUEN` samo LSI nezapne.
- Na čáře 9 je pulz dlouhý jednu periodu LSI: `RTENR` i `FTENR` fungují, s oběma přijdou dva příznaky za sebou. S `AWUWR` = 0 a bez děličky zůstane signál po první události v 1 a další hrana nepřijde.
- Přerušení 21 a 17 jsou úroveň podle `INTFR` jako ostatní čáry EXTI (a `irq.*`).

## PVD

- `PVD0` = 1 pod prahem, s hysterezí podle TRM, i když se mění `PLS` (a `pvd.level.*`). Přechod pod práh je náběžná hrana čáry 8, návrat sestupná, vypnutí `PVDE` při `PVD0` = 1 také (a `pvd.edge.*`).
- `PVD0` platí za 0,1 µs po `PVDE` a za 0,6 µs po změně `PLS` (a `val.pvd.time.*`). V emulátoru hned.
- Napětí desek: A 3,28 V, B 3,30 V (měřeno vnitřní referencí).

## Registry PWR

Po resetu nula, `AWUWR` 0x3F. Zápis bajtu a půlslova se rozkopíruje do celého registru (a `w.*`). Bez `PWREN` se zápis ztratí a čtení vrátí hodnotu posledního přístupu (a `noclock*`); emulátor hlásí `W-CLK`.

## IWDG

`f` je poslední hrana LSI před zápisem. Doby v hranách LSI sedí na obou deskách stejně.

- **Nový `PSCR` i `RLDR` platí od hrany `f` + 2** a v tu chvíli zmizí `PVU`, `RVU` (a `iwdg.upd.*`), tedy za 8 až 17 µs; TRM má až 5 period. Bez LSI čekají, než se rozběhne. `RLDR` se do té doby čte postaru, `PSCR` hned nově. Druhý zápis mezitím platí (a `iwdg.upd.twice`).
- **`PSCR` platí i bez krmení** a předděličku spustí od začátku, i když se hodnota nezměnila (a `iwdg.live.*`). `RLDR` se použije až při krmení.
- **`0xCCCC` spustí čítač od 0xFFF,** ne od `RLDR` (a `iwdg.order`, první tři hodnoty: 4096 dílků místo 21). Podruhé už nedělá nic.
- **`0xAAAA` načte `RLDR` na hraně `f` + 3,** i před spuštěním. Předdělička běží dál, takže od krmení do resetu uplyne `RLDR` až `RLDR` + 1 dílků. Krmení v posledních 3 periodách LSI přijde pozdě (a `iwdg.late`).
- Perioda po startu s `0xAAAA` je přesně `RLDR` + 1 dílků pro všechny děličky (a `iwdg.period`); `PR` = 7 je jako 6. Rychlé krmení pořád dokola funguje.
- Přístup zavře každý jiný klíč než 0x5555. Na jedno 0x5555 jde zapsat obojí. Zápis bajtu se rozkopíruje (`0x55` odemkne).
- Reset, i softwarový, IWDG zastaví a registry vynuluje.

Emulátor hlásí `W-IWDG-START`, když program spustí IWDG bez `0xAAAA` a v `RLDR` má jinou hodnotu než 0xFFF.

## WWDG

- **S `WDGA` = 0 čítač stojí** (a `wwdg.dec.off`, `wwdg.stands`), i když TRM 5.2.1 říká, že běží pořád. Předdělička začne od nuly zápisem, který nastaví `WDGA`.
- **Zápis `T` ani `WDGTB` předděličku nenuluje** (a `wwdg.dec.write`), první dílek po nakrmení je proto kratší. Změna `WDGTB` platí hned; když předdělička novou mez minula, dojde nejdřív na 32 768 (a `wwdg.tb.3-0`: dílek až osmkrát delší).
- **Bez `WWDGEN` všechno stojí** a po zapnutí hodin pokračuje (a `wwdg.clock.*`). Zápis se ztratí. `WWDGRST` v RCC běžící WWDG vypne (a `wwdg.rst`).
- **`EWIF` se nastaví i bez `EWI`,** ale jen přechodem na 0x40, ne zápisem `T` = 0x40 (a `wwdg.ewi.*`). Smazat jde hned. `EWI` jde jen nastavit, vypne ho až reset. Přerušení 16 je úroveň a probudí i spící jádro.
- **Okno:** reset při `T` > `W` ve chvíli zápisu, při rovnosti ne. Neplatí pro zápis, který teprve zapíná `WDGA`. Stačí i zápis bez bitu `WDGA` (a `wwdg.window`). Zápis s `T6` = 0 resetuje za 3 takty.

## Co emulátor nedělá

| Řádek | Proč |
|---|---|
| `race.0` až `race.3` | okno zaseknutí při usínání je v modelu spánku o 2 takty jinde a událost ztracená takt před ním chybí; je to starý známý rozdíl (A-037), časování CPU se neměnilo |
| `val.pvd.time.*` | zpoždění komparátoru 0,1 až 0,6 µs |
| `iwdg.hole`, `wwdg.hole` | adresy bez registru ukazují na čipu starou hodnotu sběrnice, v emulátoru 0 |
| `val.wake.7` | LSI je 8 ms po standby asi o 0,3 % rychlejší |
| `val.race.6`, `.7` | hranice zastavení hodin na čipu kolísá o 3 takty HCLK |
| ladicí spojení | skutečný programátor čip po standby ztratí ([PROGRAMATOR.md](PROGRAMATOR.md)), v emulátoru výpis i ladění fungují dál |
| `attached`, `cold` | `DBGMCU_CR` a ladicí registry |

Počet cyklů čipu (`cycles` v aplikaci) jsou odběhlé takty HCLK. Ve standby ukazuje čas v taktech HSI a po probuzení se vrátí na hodnotu z chvíle, kdy se hodiny zastavily.

## Co se neměřilo

- Skutečné prahy PVD, hystereze, spotřeba, jiné napájecí napětí a teplota; CH32V00x.
- Hrana na pinu jako přerušení (ne událost) v okně zastavení hodin; AWU v tom okně (emulátor zasekne jako u SysTicku, odvozené).
- I2C ve standby, HSE a CSS ve standby s krystalem, MCO na pinu ve standby (emulátor dá 0).
- `USER` bit 1 = 1 (zákaz měnit option bytes); reset přes NRST (zákaz).
- Zastavení watchdogů při ladění (`DBGMCU_CR`): bod 8 pořadí.
