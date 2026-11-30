# Pokrytí příkladů ch32fun (EXAMPLES)

Stav příkladů z `ch32fun/examples` pro CH32V003 (ZADANI.md §8.7). Stav: `auto` = projde automatický test, `ručně` = projde ručně, `ne` = nepodporováno (důvod).

| Příklad | Milník | Stav | Poznámka |
|---|---|---|---|
| `blink` | M2, M4 | auto | `machine-blink.test.ts`: start a `SystemInit` (8 → 24 → 48 MHz); `board-gpio.test.ts`: PD0/PD4/PD6/PC0 se přepínají s periodou `Delay_Ms(250)` (historie sítě, čas desky v ns), oba modely časování |
| `debugprintfdemo` | M3 | auto | `packages/core/test/debug-host.test.ts`: střídavě `+N` a `-N[c]`, vstup z konzole přes deník, průchod `DebugPrintfBufferFree` do 1000 taktů |
| `self_modify_code` | M3 | auto | tamtéž: výpis nenulových CSR odpovídá modelu (§5.8), varování jsou deduplikovaná (A-003 ×4079) |
| `function_in_ram` | M4 | auto | `board-gpio.test.ts`: PD0/PD4/PC0 s periodou 250 ms, PD0 a PD4 jedním zápisem `BSHR`, dávka `c.sw` po ≈ 2 taktech |
| (vlastní) `button_input` | M4 | auto | tlačítko z UI přes deník, vypíše změnu `PD3` na nejbližší hranici dávky |
| (vlastní) `debug_target` | M5 | auto | `packages/gdb/test/gdb-batch.test.ts` (gdb-multiarch): reset halt, load, breakpoint, step/next/finish, proměnné, struktura, Ctrl-C |
| (vlastní) `pio_blink` | M5 | auto (ELF z překladače WCH i náhradní GCC) | `packages/gdb/test/pio-blink.test.ts`: XW instrukce běží a jdou krokovat přes stub; ruční ověření z PlatformIO: Q-007 (potvrzeno) |
| `blink` (ladění) | M5 | auto | breakpoint do C kódu a krokování po řádcích přes gdb-multiarch |
| `systick_irq` | M6 | auto | `interrupts-firmware.test.ts`: `Milliseconds taken: 500`, `millis()` počítá 1 přerušení za ms bez ztráty, oba modely časování |
| `exti_pin_change_isr` | M6 | auto | s generátorem na PD3 (`docs/boards/exti-generator.json`): po každé vzestupné hraně PD3 puls na PC1; latence pin–pin proti zveřejněnému měření (`docs/TIMING.md`) |
| `vector_free_table_irq` | M6 | auto | beze změny: přímý `mtvec` (`FUNCONF_TINYVECTOR`), vlastní výstup PD3 vyvolává EXTI3 |
| `vector_free_table_irq_vtf` (varianta, `TEST_VTF 1`) | M6 | auto | VTF kanál 0 (IRQ 20), `mtvec = 0`; `firmware/build.sh` ji generuje sed z originálu |
| (vlastní) `hpe_test` | M6 | auto | HPE s vnořením 2 úrovní (priority, práh), obnova x1, x5–x7, x10–x15, pořadí obsluhy |
| (vlastní) `exti_latency` | M6 | auto | 6 variant obsluhy (flash/SRAM, „naked“/`interrupt`, HPE) pro fit latence |
| (vlastní) `calibration2` | M6 | auto | etapa 2 kalibrace v emulátoru (`calibration2-emulator.test.ts`); měření na čipu: Q-008 |
| `uartdemo` | M7 | auto | `usart-firmware.test.ts`: výstup PD5 dekódovaný nezávislým dekodérem z historie sítě = `Count: N`, 115200 Bd, `BRR` = 417, oba modely časování |

| `tim1_pwm` | M11 | auto | `tim-firmware.test.ts`: CH1N (PD0) a CH4 (PC4) aktivní v nule, perioda 256 taktů (187,5 kHz), střída = `CH1CVR`/`CH4CVR`, mění se s hlavní smyčkou |
| `tim2_pwm` | M11 | auto | tamtéž: CH1 (PD4), CH2 (PD3), CH4 (PD7), polarita z `CCER`, preload `OCxPE` + `ARPE` |
| `tim2_pwm_remap` | M11 | auto | tamtéž: PWM na PD4/PD3, po přepnutí `AFIO_PCFR1.TIM2RM` na PC1/PC7 (za běhu, bez nové inicializace), výpis `Full Remapping` |
| `tim1_pwm_complementary_outputs` | M11 | auto | tamtéž: CH1 (PC6) a CH1N (PC3) s dílčím remapem 1, perioda 10 · 10001 taktů, mezera mezi aktivními stavy = mrtvá doba `DTG` (rozlišení čtvrtina taktu) |
| `tim1_phase_shifted_pwm` | M11 (část), M12 | auto (CH3), DMA část M12 | CH3 na PC3 měřena v M11; fázově posunutý PC6 řídí DMA z `CC1`/`CC2` (M12) |
| `tim1_tim2_cascade` | M11 | auto | TIM1 (TRGO při aktualizaci) → TIM2 (ITR0, externí hodiny 1): výpis `s.ms` po 500 ms |
| `input_capture` | M11 | auto | vlastní výstup PD0 zavedený na PD2 (CH1): záchyty vzestupné a sestupné hrany, `TIM1_CC` obsluha čte `CH1CVR` (čtení maže `CC1IF`), poloviny periody 1000–1200 µs (`Delay_Ms(1)` + `printf`) |
| `tim2_encoder` | M11 | auto | generátory na PC5/PC2 (kvadraturní posloupnost, vpřed i zpět): `relative` = součet kroků, režim `SMS` = 011 |
| (vlastní, 2 čipy) PWM A → záchyt B | M11 | auto | `tim-multi.test.ts`: kauzální = lockstep (dev, standalone se semínkem, jiná dávka), zastavení v obsluze `TIM1_CC_IRQHandler` s rollbackem |
| `adc_polled` | M12 | auto | `dma-adc-firmware.test.ts`: analogový zdroj na PD4 (A7), výpis `adc: <kód>` odpovídá napětí (A-024); změna posuvníkem přes deník se projeví v dalších řádcích |
| `adc_injection` | M12 | auto | tamtéž: `IDATAR1…4` = kódy PA2, PA1, PC4, PD2 |
| `adc_fixed_fs` | M12 | auto | tamtéž (s HSE z konfigurace čipu): TIM1 TRGO spouští ADC, kruhové DMA plní vyrovnávací paměť kódy PC4, perioda vzorkování = `(ATRLR + 1)(PSC + 1)` taktů |
| `adc_dma_opamp` | M12 | auto bez OPA | OPA je mimo rozsah (`EXTEN_OPA_EN` se ukládá bez účinku); příklad se spojitým skenem PD4, PD3, PD2, PC4 do `adc_buffer` přes DMA projde proti analogovým zdrojům |
| `dma_gpio` | M12 | auto | TIM1 CC1 žádá DMA kanál 2, zápis bajtů do `GPIOC->OUTDR` po 12 taktech (4 MHz), PC0 přepíná s periodou 12 taktů |
| `dma_gpio_mem2mem` | M12 | auto | paměť → `GPIOC->OUTDR`, jeden bajt za `dma.transfer` taktů, přerušení `TC` překreslí buffer |
| `uart_tx_dma` | M12 | auto | DMA kanál 4 krmí USART1 (TXE), „Hello World!\r\n“ každou sekundu, LED na PD6 přepíná po každé zprávě |
| `usart_dma_rx_circular` | M12 | auto | rámce `toggle\r\n` z generátoru, DMA kanál 5 kruhově, PC7 přepne a odpověď „Horay!“ |
| `tim1_capture_dma` | M12 | auto | záchyt hran PD3 → PD2 přes DMA kanál 2 do `reply_buffer`, rozdíly záchytů ≈ perioda smyčky; DMA žádá i srovnání nenakonfigurovaného kanálu před nastavením `CC1S` (nuly na začátku výpisu) |
| `tim1_phase_shifted_pwm` | M11 + M12 | auto (CH3), PC6 přes DMA nepokryto | DMA kanály 2 a 3 z `CC1`/`CC2` jsou v M12 funkční, měření fáze PC6 není v testech (zbývá doplnit) |
| (vlastní, 2 čipy) `uart_ping_idle` s DMA + IDLE | M12 | auto | `uart_ping_idle_dma_{a,b}.elf` (`-DUSE_DMA=1`): příjem kruhovým DMA, přerušuje jen IDLE; `causal-vs-lockstep.test.ts`: kauzální = lockstep (dev, standalone se semínky, jiná dávka) |
| (vlastní) `calibration3` | M12 | auto | etapa 3 kalibrace (DMA): `calibration3-emulator.test.ts`; měření na čipu: Q-012 |
| `iwdg` | M14 | auto (varianta), originál s `EMU_SLOW=1` | `watchdog.test.ts`: `firmware/prebuilt/iwdg_fast.elf` (originál s desetkrát kratšími prodlevami a `RLDR` 0x199, `firmware/build.sh iwdg_fast`): po nenakrmení vyprší IWDG a čip se resetuje s `IWDGRSTF` v `RSTSCKR`; originál (vyprší po 4,096 s, ≈ 130 s testu) jen s `EMU_SLOW=1` |
| `flashtest` | M14 | auto | `flash.test.ts`: odemknutí `KEYR` i `MODEKEYR`, mazání stránky na 0x08003700 (3 ms = 144 000 taktů SysTicku), 16 slov přes `FTPG` + `BUFLOAD`, `STRT`, výpis `Test results: PASS` |
| `standby_autowake`, `standby_btn` | M14 | nepodporováno zatím | PWR (standby, AWU, `SLEEPDEEP`) není implementováno |
| `optionbytes`, `optiondata` | M14 | nepodporováno zatím | option bytes (`OBPG`, `OBER`, `OBKEYR`, systémová flash 0x1FFFF800) nejsou implementovány (A-025) |
| `external_crystal`, `mco_clock_output`, `hsitrim`, `sysclk_config` | M14 | částečně | HSE z konfigurace čipu, `HSITRIM` a `SW`/`SWS` běží od M2 (`adc_fixed_fs` používá HSE); MCO na pin a CSS nejsou implementovány |
| `i2c_oled` | M13 | auto | `i2c.test.ts`: SSD1306 128×32 (`ssd1306-i2c`), po inicializaci je v GDDRAM první testovací obraz (`RAM[i] = i`), kauzální = lockstep, snímek uprostřed přenosu; `docs/boards/i2c-oled.json` |
| `i2c_slave` | M13 | auto | `i2c.test.ts`: protistrana = skriptovaný master (`i2c-master`): zápis registru 0 rozsvítí LED na PA2, čtení vrací zapsané registry, NACK na cizí adrese; s druhým čipem jako protistranou `multi/i2c_master_slave` (stejná knihovna `i2c_slave.h`) |
| `spi_oled` | M13 | auto | `spi.test.ts`: SSD1306 128×64 na SPI (`ssd1306-spi`, jednovodičové vysílání mastera); při každém refreshi je v GDDRAM buffer firmwaru z předchozího refreshe (hra Life), kauzální = lockstep; `docs/boards/spi-oled.json` |
| `spi_slave` | M13 | auto | `spi.test.ts`: protistrana = skriptovaný master (`spi-master`, protokol z README) i druhý čip (`multi/spi_master_slave`), odpověď `xx yy BE EF`, kauzální = lockstep |
| `dma_spi` | M13 | auto | `spi.test.ts`: vysílání přes DMA kanál 3, obecné SPI zařízení dostane `00 01 … 07` (registry 0..6 = 1..7) |
| (vlastní) `i2c_sensor_read`, `i2c_eeprom`, `multi/i2c_master_slave` | M13 | auto | `i2c.test.ts`; 1 master a 10 slave: `apps/cli` test s `docs/boards/i2c-bus.gen.mjs` |
