# SPI1 a zařízení SPI (M13)

## Periferie čipu (`packages/core/src/peripherals/spi.ts`)

- Registry podle TRM 14.3: `CTLR1`, `CTLR2`, `STATR`, `DATAR`, `CRCR`, `RCRCR`, `TCRCR`, `HSCR`. Model registrů STM32F1, otevřené body v A-044.
- Piny: `AFIO_PCFR1.SPI1RM` 0 → NSS PC1, SCK PC5, MISO PC7, MOSI PC6; 1 → NSS PC0 (ostatní stejně).
- **Master:** vlastní hodiny (událost `SPI1_RUN`), SCK = PCLK / 2^(BR+1), CPOL / CPHA, 8 / 16 bitů, MSB i LSB první, slova bez mezery, když software stihne zapsat další (TXE), MISO se vzorkuje čtením sítě (událost počká na zaostávající budič, §6.4 pravidlo 1), jednovodičové vysílání i příjem (BIDIMODE, BIDIOE), RXONLY, NSS výstupem (SSOE), CRC, DMA (kanál 3 TX, kanál 2 RX; `dma_spi`); časy podle čipu (oddíl níže).
- **NSS mastera** (`SSOE`): 1, od prvního slova 0 do vypnutí `SPE` (CH32V003, změřeno na PC0, `GPIOPROBE nss`); CH32V00x 0 hned od `SPE`. Bez hodin SPI piny nebudí nic.
- **Slave:** přijímač z historie SCK a NSS (§6.4 pravidlo 4, `SPI1_PLAN`), MISO v taktu hrany, příznaky 2 takty po ní, MISO jen při výběru, softwarový NSS (SSM + SSI), jednovodičový režim a RXONLY, CRC i s `CRCNEXT`. SCK a NSS jsou citlivé vstupy s lookaheadem 20 ns. Master bez `SSOE` a s `SSM` = 0 hlídá NSS stejně (`MODF`).

## Jak se SPI1 chová na čipu (změřeno 2026-12-18)

Změřeno mezi dvěma propojenými deskami (NSS PC1, SCK PC5, MOSI PC6, MISO PC7) sondou `firmware/probe_spi` (části 1 a 2), obě desky, dva běhy: `calibration/2026-12-18/probe-spi-<UID>.log`. Emulátor se tím řídí (`packages/core/test/twoboard-chip.test.ts`). Časy mastera jsou ze stop (`t.*`: pin a `STATR` čtené k taktů po zápisu, piny přes `INDR` se zpožděním vstupu), slave proti masteru z programu desky B (záchyt SCK a MISO časovačem TIM1).

### Pravidla pro firmware

1. **SCK budí master hned po `MSTR` = 1, i bez `SPE`.** Úroveň `CPOL` je na pinu dřív, než se SPI zapne.
2. **MOSI je v klidu 1** (po `SPE`, před prvním slovem); s `CPHA` = 0 je za slovem 0 (bit nasunutý z MISO).
3. **`LSBFIRST` (bit 7 `CTLR1`) funguje**, i když ho TRM vede jako vyhrazený a píše „jen MSB první“.
4. **RXONLY a jednovodičový příjem mastera hodiny generují bez přestávky**, dokud je `SPE` = 1; po `SPE` = 0 se dokončí rozdělané slovo.
5. **Po `MODF` nejde zápisem `CTLR1` znovu nastavit `SPE` a `MSTR`**; ten zápis jen smaže `MODF` (po čtení `STATR`). Teprve další zápis je nastaví.
6. Slave, kterému software nic nezapsal, pošle **obsah posuvného registru, který přežije i reset periferie** (jednou 0xFF, podruhé zbytek předchozího přenosu); slovo zapsané jednou posílá dokola.

### Master

| Co | Na čipu | Případ |
|---|---|---|
| začátek slova | takt po zápisu `DATAR`; `TXE` a `BSY` hned | `t.br*` |
| první hrana SCK | `2^BR` taktů po začátku; se `SSOE` (NSS klesne s prvním slovem) o 2 takty později | `t.br*`, `t.ssoe` |
| perioda SCK | PCLK / 2^(BR+1), střída 1:1 i při `BR` = 0 | `t.br0`, `t.br7` |
| `RXNE` a `BSY` = 0 | takt po poslední hraně (`CPHA` = 0); s `CPHA` = 1 `BSY` takt po ní, `RXNE` o takt později | `t.*`, `t.mode*` |
| další slovo zapsané za běhu | navazuje bez mezery; jeho `TXE` 2 takty po poslední hraně | `t.two`, `t.two0` |
| MOSI | 1 v klidu po `SPE`; s `CPHA` = 0 za slovem 0, s `CPHA` = 1 a v jednovodičovém vysílání zůstane poslední bit | `t.spe`, `t.mode*`, `t.bidi` |
| NSS (`SSOE`) | klesne s prvním slovem, do `SPE` = 0 | `t.ssoe` |
| RXONLY | hodiny pořád, `BSY` = 1, `RXNE` po každém slově | `t.rxonly`, `rx.0` |
| jednovodičový příjem (`BIDIMODE`, `BIDIOE` = 0) | hodiny pořád, data z MOSI, `BSY` = 0 | `t.bidirx`, `rx.1`, `rx.2` |
| `HSRXEN` | v nastavení a příjmu do PCLK/2 není vidět rozdíl; registr se čte 0 | `t.hsrxen`, `speed.hsrxen` |
| `MODF` | NSS stažené cizím čipem (master bez `SSOE`, `SSM` = 0): `MODF`, `SPE` a `MSTR` = 0 | `modf` |

### Slave

- **MISO se mění méně než takt po hraně SCK** (0 až 1 takt podle fáze hodin; posuvný registr jde přímo od SCK, `slave.words`). Vzorkuje MOSI v hraně: změna aspoň takt před hranou se ještě vezme, změna ve stejném taktu už ne (`sample.m0`, `sample.m1`).
- MISO budí jen vybraný slave (NSS 0 nebo `SSM` a `SSI` 0) a ne s RXONLY; před první hranou ukazuje MSB zapsaného slova, mezi slovy MSB dalšího (`miso-levels`, `idle`).
- `BSY` od první hrany slova do posledního vzorkovacího taktu (`flags`); `RXNE` s ním. Druhé slovo bez čtení: `OVR`, v `DATAR` zůstane první; `OVR` smaže čtení `DATAR` a potom `STATR` (to už ho ukáže smazaný, `ovr`).
- NSS = 1 uprostřed slova zahodí rozpracované bity příjmu (`nss-mid`); co pak pošle MISO, emulátor nevystihuje (níže).
- Jednovodičový režim slave (data na MISO) vysílá i přijímá, RXONLY slave přijímá a MISO plove (`sl1.*`).
- Ve standby (E4, `probe_link`) slave přijímá dál: slovo, jehož část přišla, když čip spal, je po probuzení celé v `DATAR` a MISO se během standby posouvá.

### CRC, DMA

- CRC 8 i 16 bitů podle STM32F1 i s vlastním polynomem; `CRCNEXT` se po odeslání CRC smaže, master i slave; `RCRCR` = CRC přijatých dat (bez přijatého CRC), špatné CRC = `CRCERR` (`crc.*`).
- DMA: `RXDMAEN` → kanál 2, `TXDMAEN` → kanál 3, podle TRM, u mastera i slave (`dmamap.*`). Rychlý přenos s DMA na obou stranách v obou směrech dává zdvojené a vynechané bajty, na čipu i v emulátoru, ale každý jinak (`speed.*`); příčinu jsme nenašli (Q-038).

### Co emulátor nedělá

- Obsah posuvného registru slave, kterému nikdo nic nezapsal (emulátor 0), a co pošle MISO po NSS = 1 uprostřed slova.
- Příjem slave ve standby (emulátor slave ve standby zastaví, A-046).
- Zdvojování bajtů s DMA v obou směrech (`speed.*`), MOSI, které na čipu plove a ukazuje přeslech od SCK (`t.rxonly`, `t.bidirx`).

## Zařízení (`packages/core/src/components/spidev.ts`, popis v `docs/BOARD-JSON.md`)

| Typ | Co dělá |
|---|---|
| `spi-device` | obecné zařízení: první bajt po výběru = příkaz (bit 7 čtení, bity 6..0 registr), dál data s autoinkrementem; zdroje hodnot z UI |
| `ssd1306-spi` | OLED řadič na 4vodičovém SPI (`cs`, `dc`, `res`, `sck`, `mosi`), obraz v UI |
| `spi-master` | skriptovaný master (protistrana čipu ve slave režimu) |

## Firmwary a testy

- `examples/spi_oled` (`docs/boards/spi-oled.json`), `examples/spi_slave` (`docs/boards/spi-slave.json`, se skriptovaným masterem), `examples/dma_spi`, `firmware/multi/spi_master_slave` (master pro `spi_slave` na druhém čipu, `docs/boards/spi-master-slave.json`).
- `packages/core/test/spi.test.ts`: obraz SSD1306 = buffer firmwaru při každém refreshi, `spi_slave` proti skriptovanému masteru i proti druhému čipu (kauzální = lockstep), DMA.
