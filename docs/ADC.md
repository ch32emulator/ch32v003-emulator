# ADC, DMA a analogový zdroj (M12)

`packages/core/src/peripherals/adc.ts`, `dma.ts`, `components/analog.ts`; TRM kap. 8 (DMA), 9 (ADC); předpoklady A-024, A-026 (`docs/ASSUMPTIONS.md`).

## Analogový zdroj

Součástka `analog` (`board.json`): `{ "id": "pot", "type": "analog", "volts": 1.65, "min": 0, "max": 3.3, "steps": [{ "tNs": 1000000, "volts": 3.3 }] }`, vývod `out`. Dává síti **napětí** (`NetSet.analogVolts`); číslicovou úroveň sítě nemění (je ve vysoké impedanci). Hodnota se mění seznamem kroků v čase desky a z UI **posuvníkem** přes deník vstupů (`Board.setAnalog`, zpráva `setAnalog`): změna dostane nejbližší hranici dávky jako čas (§6.6), takže je deterministická a stejná pro oba plánovače (čip nikdy nečte napětí času za koncem dávky). Čip má v konfiguraci `vdd` (1,8–5,5 V, výchozí 3,3 V): reference ADC. Síť bez analogového zdroje se čte jako 0 V nebo VDD podle logické úrovně.

## ADC1

Kód = `round(V / VDD · 1023)`, doba převodu `(vzorkování + 11) · ADCPRE` taktů HCLK, napětí se vzorkuje na konci vzorkovací doby (A-024). Regulární a injektovaná skupina, scan, souvislý a nespojitý režim, `JAUTO`, zarovnání, offsety `IOFRx`, analogový watchdog, kalibrace, DMA kanál 1 s každým převodem, spouštěče `SWSTART`/`JSWSTART` a časovače (TIM1 TRGO, CC1, CC2, CC3, CC4, TIM2 TRGO, CC1…CC4). Rozhraní časovače: `Tim.onTrigger(zdroj, takt)`.

**Lookahead ADC:** ADC nemá vstup, na který by reagoval asynchronně: vzorkuje síť jen ve vlastních událostech (konec převodu), které startuje CPU nebo časovač téhož čipu. Analogové zdroje jsou čisté funkce času, takže nic neomezují (`sensitiveInputs()` ADC je prázdné). **Omezení:** čtení **digitální** úrovně sítě buzené jiným čipem (bez analogového zdroje) potřebuje platnou historii toho čipu; jako u DMA čtení `INDR` se použije historie, která tam je (A-026), takže pro automatické testy kauzální = lockstep používej analogový zdroj.

## DMA1

7 kanálů, paměť ↔ periferie, mem→mem, kruhový režim, priority, příznaky `HTIF`/`TCIF`/`TEIF`, přerušení (úrovňové), požadavky podle TRM tab. 8-2: ADC (kanál 1), SPI1 (2, 3, v M13), USART1 TX (4) a RX (5) úrovní `TXE`/`RXNE`, I2C1 (6, 7, v M13), TIM1 (CC1 → 2, CC2 → 3, CC3 → 6, CC4/COM/TRIG → 4, UP → 5), TIM2 (CC3 → 1, UP → 2, CC1 → 5, CC2/CC4 → 7) pulzem. Jeden přenos jedné jednotky trvá `dma.transfer` taktů a v kalibrovaném modelu zdrží CPU o `dma.cpu.stall`; zápisy do periferií nesou čas přenosu (`ChipContext.busTimeNs`). Lookahead: DMA žádný citlivý vstup nemá; jeho požadavky odvozené ze vstupů (záchyt časovače, USART RX s IDLE) jsou součástí lookaheadu těchto periferií (`docs/TIM.md`, `docs/USART.md`: USART s `DMAR` je asynchronní odběratel).
