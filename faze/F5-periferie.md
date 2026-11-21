# Fáze F5: Periferie (M11 – M14)

> Zdroj pravdy je `ZADANI.md`. Odkazy `§x.y` míří do `ZADANI.md`. Před začátkem fáze si přečti celé `ZADANI.md`, zejména **§8 (úvod a 8.3–8.7)**, **§6.1 (součástky)** a **§6.4 (citlivé vstupy, lookahead)**.

**Cíl fáze:** všechny číslicové periferie CH32V003 a modely součástek, aby šel vyvíjet a automaticky testovat běžný firmware bez desky a bez senzorů, na jednom čipu i na desce s více čipy. Každá periferie splňuje společné požadavky z úvodu §8.

**Společné pro každý milník fáze:** deska s více čipy, kauzální plánovač a `apps/cli` už existují (F4). Proto každá periferie se vstupem z vnějšku přináší:
- funkci sémantického lookaheadu (§6.4) zdokumentovanou s odkazem do TRM,
- test **kauzální = lockstep** na desce, kde vstup budí jiný čip nebo součástka,
- test snímku uprostřed činnosti periferie → identické pokračování.

Po každém milníku aktualizuj `docs/EXAMPLES.md` (§8.7).

---

## M11: TIM1, TIM2, panely periferií

**Studuj:** §8.3, §5.2 bod 3 (čítače odvozené z taktů), §6.3, §6.4, §12; TRM kapitoly TIM1 (advanced) a TIM2 (general), AFIO (remap kanálů).

**Úkoly:**
- TIM1 a TIM2 podle §8.3: čítání, předdělička, preload, update, výstupní komparace a PWM (vč. komplementárních výstupů, mrtvé doby a breaku u TIM1), záchyt vstupu (filtr, PWM input), enkodér, ETR, master/slave a kaskáda, přerušení, požadavky DMA a spouštěče ADC jako rozhraní (DMA a ADC přijdou v M12).
- Výstupy budí sítě přes plánované události (jen hrany, ne tikání); vstupy (záchyt, enkodér, ETR, break) jsou citlivé vstupy s lookaheadem (§6.4).
- AFIO remap kanálů TIM1/TIM2 podle TRM.
- **Panely periferií** v UI (§12): dekódované registry přes `peek`.
- Zmrazení časovačů s deskou při zastavení (A-011).

**Hotovo, když:**
- projdou `examples/tim1_pwm`, `tim2_pwm`, `tim2_pwm_remap`, `tim1_pwm_complementary_outputs` (včetně mrtvé doby), `tim1_phase_shifted_pwm`, `tim1_tim2_cascade`: test měří periodu, střídu a fázi z historie sítí,
- projdou `examples/input_capture` a `examples/tim2_encoder` s generátorem průběhu na vstupech,
- test: záchyt na čipu B, jehož vstup budí PWM čipu A: kauzální = lockstep,
- test snímku uprostřed běhu PWM a záchytu → identické pokračování,
- benchmark: PWM 1 kHz a 100 kHz na 4 kanálech (MIPS, počet hran za sekundu, paměť historie) v `BENCHMARKS.md`,
- panel TIM funguje v UI a průběh PWM je vidět v logickém analyzátoru (kontrolní seznam v `docs/`).

Tag `m11`.

---

## M12: DMA, ADC, analogový zdroj

**Studuj:** §8.4, §6.3 (analogová hodnota sítě), §11 (A-024, A-026); TRM kapitoly DMA a ADC, datasheet (ADC, Vrefint).

**Úkoly:**
- DMA1 (7 kanálů) podle §8.4: paměť ↔ periferie, paměť → paměť, kruhový režim, priority, příznaky, požadavky USART1, TIM1/TIM2, ADC, SPI, I2C (SPI a I2C napojíš v M13).
- ADC1 podle §8.4: režimy, spouštěče z TIM a EXTI, injektované kanály, analogový watchdog, kalibrace, DMA, doba převodu.
- Součástka **analogový zdroj** (konstanta, seznam kroků v čase, nebo posuvník v UI přes deník) a napětí sítě (§6.3). VDD čipu v konfiguraci.
- USART1 s DMA a IDLE (`usart_dma_rx_circular`, `uart_tx_dma`); varianta `firmware/multi/uart_ping_idle` s DMA + IDLE.
- Kalibrovaný model: takty DMA přenosu a zdržení CPU (§5.11.1 bod 7) jako parametry tabulky. **Kalibrační firmware, etapa 3** (§5.11.3): případy DMA, nová verze `calibration.elf`, v `docs/QUESTIONS.md` „čeká na měření zadavatelem (etapa 3)“.
- Záznamy A-024, A-026 v `ASSUMPTIONS.md`.

**Hotovo, když:**
- projdou `examples/adc_polled`, `adc_fixed_fs`, `adc_injection` (hodnoty odpovídají napětí analogových zdrojů podle A-024),
- projdou `examples/dma_gpio`, `dma_gpio_mem2mem`, `uart_tx_dma`, `usart_dma_rx_circular`, `tim1_capture_dma`,
- `uart_ping_idle` s DMA + IDLE: kauzální = lockstep,
- `examples/adc_dma_opamp` má v `docs/EXAMPLES.md` zdůvodnění (OPA mimo rozsah) nebo projde bez OPA,
- test: změna analogového zdroje z UI přes deník se projeví v ADC na nejbližší hranici dávky a je deterministická při přehrání,
- test snímku uprostřed probíhajícího DMA přenosu a převodu ADC → identické pokračování,
- posuvník analogového zdroje funguje v UI.

Tag `m12`.

---

## M13: I2C, SPI, modely zařízení

**Studuj:** §8.5, §6.1 (součástky s chováním), §6.4 (lookahead I2C/SPI, součástky jako uzly LBTS); TRM kapitoly I2C a SPI; datasheety 24C02 a SSD1306 (jen protokol a příkazy potřebné pro model).

**Úkoly:**
- I2C1 a SPI1 podle §8.5, napojení na DMA.
- Linky I2C jako open-drain sítě s pull-upy; přijímače dekódují z historie (§6.4); clock stretching.
- Modely zařízení podle §8.5: generické I2C a SPI zařízení s mapou registrů a hodnotovými zdroji (konstanta / UI přes deník), EEPROM 24C02, OLED SSD1306 (I2C i SPI) s vizualizací v UI. Formát popisu v `board.json` zdokumentuj v `docs/`.
- Vlastní firmware `firmware/i2c_sensor_read` (čte registry generického I2C zařízení a vypisuje je přes printf).
- Firmwary `firmware/multi/i2c_master_slave` a `spi_master_slave` (§13).
- Volitelné dekodéry I2C/SPI v logickém analyzátoru.

**Hotovo, když:**
- projdou `examples/i2c_oled` a `examples/spi_oled` (obsah framebufferu SSD1306 v testu odpovídá očekávání, displej je vidět v UI),
- projde `firmware/i2c_sensor_read` (hodnoty z generického zařízení, změna hodnoty z UI se projeví),
- `examples/i2c_slave` a `examples/spi_slave` projdou s druhým čipem jako protistranou i proti modelu zařízení,
- `i2c_master_slave` a `spi_master_slave`: kauzální = lockstep; I2C sběrnice s víc čipy (např. 1 master a 10 slave přes `gen.mjs`) projde v `apps/cli`,
- test: EEPROM 24C02 zapíše a přečte stránku včetně doby zápisu (ACK polling),
- test: NACK na neexistující adrese, clock stretching modelu zařízení,
- test snímku uprostřed I2C transakce → identické pokračování.

Tag `m13`.

---

## M14: IWDG, WWDG, PWR, FLASH, úplné RCC, HEX/BIN

**Studuj:** §8.6, §5.10 (SLEEPDEEP), §10.1 (zápis do flash z debuggeru), §11 (A-011, A-025); TRM kapitoly IWDG, WWDG, PWR, FLASH, RCC, option bytes.

**Úkoly:**
- IWDG, WWDG, PWR (sleep, standby, AWU, probuzení z EXTI, PVD), FLASH (programování, mazání, option bytes, zámky, režim bootu), úplné RCC (HSE, CSS, MCO, reset příznaky), loader Intel HEX a BIN (§8.6, §9).
- Standby: stav čipu po probuzení podle TRM (reset s příznakem), deska pokračuje.
- Programování flash zneplatňuje cache a zvyšuje generaci flash (§5.6); snímky ukládají flash, jen když se změnila.
- Variace: doplň položku HSE (§6.8) a náběh HSE.
- Doplnit `docs/EXAMPLES.md` pro všechny příklady CH32V003 (§8.7).

**Hotovo, když:**
- projdou `examples/iwdg` (reset po vypršení, příznak v `RSTSCKR`), `standby_autowake`, `standby_btn` (s tlačítkem nebo generátorem), `flashtest`, `optionbytes`, `optiondata`, `external_crystal` (HSE z konfigurace), `mco_clock_output` (frekvence MCO na síti), `hsitrim`, `sysclk_config`,
- test: watchdog stojí, když je deska zastavená debuggerem (A-011),
- test: firmware načtený z HEX a z BIN se chová stejně jako z ELF,
- test: `apps/cli` s pravidlem „žádný reset watchdogem“ odhalí úmyslně chybný firmware (watchdog se neobnovuje včas jen u části semínek),
- `docs/EXAMPLES.md` má pro každý příklad CH32V003 stav a u nepodporovaných zdůvodnění.

Tag `m14`.
