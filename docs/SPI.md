# SPI1 a zařízení SPI (M13)

## Periferie čipu (`packages/core/src/peripherals/spi.ts`)

- Registry podle TRM 14.3: `CTLR1`, `CTLR2`, `STATR`, `DATAR`, `CRCR`, `RCRCR`, `TCRCR`, `HSCR`. Model registrů STM32F1, otevřené body v A-044.
- Piny: `AFIO_PCFR1.SPI1RM` 0 → NSS PC1, SCK PC5, MISO PC7, MOSI PC6; 1 → NSS PC0 (ostatní stejně).
- **Master:** vlastní hodiny (událost `SPI1_RUN`), SCK = PCLK / 2^(BR+1), CPOL / CPHA, 8 / 16 bitů, slova bez mezery, když software stihne zapsat další (TXE), MISO se vzorkuje čtením sítě (událost počká na zaostávající budič, §6.4 pravidlo 1), jednovodičové vysílání (BIDIMODE + BIDIOE, `spi_oled`), NSS výstupem (SSOE), CRC, DMA (kanál 3 TX, kanál 2 RX; `dma_spi`).
- **NSS mastera** (`SSOE`): 1, od prvního slova 0 do vypnutí `SPE` (CH32V003, změřeno na PC0, `GPIOPROBE nss`); CH32V00x 0 hned od `SPE`. Bez hodin SPI piny nebudí nic.
- **Slave:** přijímač z historie SCK a NSS (§6.4 pravidlo 4, `SPI1_PLAN`), reakce 2 takty po hraně, MISO jen při výběru, softwarový NSS (SSM + SSI). SCK a NSS jsou citlivé vstupy s lookaheadem 20 ns.

## Zařízení (`packages/core/src/components/spidev.ts`, popis v `docs/BOARD-JSON.md`)

| Typ | Co dělá |
|---|---|
| `spi-device` | obecné zařízení: první bajt po výběru = příkaz (bit 7 čtení, bity 6..0 registr), dál data s autoinkrementem; zdroje hodnot z UI |
| `ssd1306-spi` | OLED řadič na 4vodičovém SPI (`cs`, `dc`, `res`, `sck`, `mosi`), obraz v UI |
| `spi-master` | skriptovaný master (protistrana čipu ve slave režimu) |

## Firmwary a testy

- `examples/spi_oled` (`docs/boards/spi-oled.json`), `examples/spi_slave` (`docs/boards/spi-slave.json`, se skriptovaným masterem), `examples/dma_spi`, `firmware/multi/spi_master_slave` (master pro `spi_slave` na druhém čipu, `docs/boards/spi-master-slave.json`).
- `packages/core/test/spi.test.ts`: obraz SSD1306 = buffer firmwaru při každém refreshi, `spi_slave` proti skriptovanému masteru i proti druhému čipu (kauzální = lockstep), DMA.
