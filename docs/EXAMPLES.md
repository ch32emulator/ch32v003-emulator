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
| `adc_injection` | M12 | auto | tamtéž: `IDATAR1…4` = kódy PA2, PA1, PC4, PD2. Příklad zápisem `CTLR1` vynuluje `CALVOL` a pak kalibruje, výsledky jsou proto na čipu i v emulátoru asi o 100 kódů nižší (`W-ADC`, [ADC.md](ADC.md)) |
| `adc_fixed_fs` | M12 | auto | tamtéž (s HSE z konfigurace čipu): TIM1 TRGO spouští ADC, kruhové DMA plní vyrovnávací paměť kódy PC4, perioda vzorkování = `(ATRLR + 1)(PSC + 1)` taktů |
| `adc_dma_opamp` | M12, M22 | auto | v M12 bez OPA; od M22 je OPA ideální prvek (A-057, řádek `adc_dma_opamp (CH32V003, M22)` níže): příklad se spojitým skenem PD4, PD3, PD2, PC4 do `adc_buffer` přes DMA projde proti analogovým zdrojům a OPA |
| `dma_gpio` | M12 | auto | TIM1 CC1 žádá DMA kanál 2, zápis bajtů do `GPIOC->OUTDR` po 12 taktech (4 MHz), PC0 přepíná s periodou 12 taktů |
| `dma_gpio_mem2mem` | M12 | auto | paměť → `GPIOC->OUTDR`, jeden bajt za `dma.transfer` taktů, přerušení `TC` překreslí buffer |
| `uart_tx_dma` | M12 | auto | DMA kanál 4 krmí USART1 (TXE), „Hello World!\r\n“ každou sekundu, LED na PD6 přepíná po každé zprávě |
| `usart_dma_rx_circular` | M12 | auto | rámce `toggle\r\n` z generátoru, DMA kanál 5 kruhově, PC7 přepne a odpověď „Horay!“ |
| `tim1_capture_dma` | M12 | auto | záchyt hran PD3 → PD2 přes DMA kanál 2 do `reply_buffer`, rozdíly záchytů ≈ perioda smyčky; DMA žádá i srovnání nenakonfigurovaného kanálu před nastavením `CC1S` (nuly na začátku výpisu) |
| `tim1_phase_shifted_pwm` | M11 + M12 | auto (CH3), PC6 přes DMA nepokryto | DMA kanály 2 a 3 z `CC1`/`CC2` jsou v M12 funkční, měření fáze PC6 není v testech (zbývá doplnit) |
| (vlastní, 2 čipy) `uart_ping_idle` s DMA + IDLE | M12 | auto | `uart_ping_idle_dma_{a,b}.elf` (`-DUSE_DMA=1`): příjem kruhovým DMA, přerušuje jen IDLE; `causal-vs-lockstep.test.ts`: kauzální = lockstep (dev, standalone se semínky, jiná dávka) |
| (vlastní) `calibration3` | M12 | auto | etapa 3 kalibrace (DMA): `calibration3-emulator.test.ts`; měření na čipu: Q-012 |
| `iwdg` | M14 | auto (varianta), originál s `EMU_SLOW=1` | `watchdog.test.ts`: `firmware/prebuilt/iwdg_fast.elf` (originál s desetkrát kratšími prodlevami a `RLDR` 0x199, `firmware/build.sh iwdg_fast`): po nenakrmení vyprší IWDG a čip se resetuje s `IWDGRSTF` v `RSTSCKR`; originál (vyprší po 4,096 s, ≈ 130 s testu) jen s `EMU_SLOW=1`. Příklad nepíše `0xAAAA` před `0xCCCC`, první doba je proto 4096 dílků i s `RLDR` 0x199 (varování `W-IWDG-START`, [PWR.md](PWR.md)) |
| `flashtest` | M14 | auto | `flash.test.ts`: odemknutí `KEYR` i `MODEKEYR`, mazání stránky na 0x08003700 (3,1 ms = 150 000 taktů SysTicku), 16 slov přes `FTPG` + `BUFLOAD`, `STRT`, výpis `Test results: PASS` |
| `standby_autowake` | M14 | auto (varianta), originál s `EMU_SLOW=1` | `m14-examples.test.ts`: `standby_autowake_fast.elf` (5 ms místo 5 s, předdělička AWU 64): čip jde do standby, AWU ho probudí po ≈ 32 ms, vypíše `awake, n` a usne znovu; originál (předdělička 4096, 2,05 s, 5 s zpoždění na začátku) jen s `EMU_SLOW=1`. Příklad zapisuje do EXTI bez `AFIOEN` (varování `W-CLK`) |
| `standby_btn` | M14 | auto (dvě varianty) | tamtéž: originál zapisuje do `PWR_CTLR` bez `PWREN`, `PDDS` se proto ztratí a čip se resetuje při každém `wfe`, jako na skutečném čipu ([PWR.md](PWR.md), změřeno `half.4`); test to ověřuje i s varováními `W-CLK` a `W-PWR-RESET`. Varianta `standby_btn_clock` hodiny zapíná: sestupná hrana na PD2 (generátor, nebo druhý čip `multi/pin_pulser`) probudí čip z události EXTI 2; kauzální = lockstep (jiná dávka, standalone se semínkem) |
| `optionbytes` | M14 | auto | tamtéž: smaže option bytes, zapíše `RDPR` a `USER` (boot oblast, PD7 jako NRST): `After Clear:ffff`, `After Write:10ef`, paměť na 0x1FFFF800 odpovídá |
| `optiondata` | M14 | auto | tamtéž: počítadlo startů v `Data0` přežije reset (`Boot count is 0`, po resetu `1`), `WRPR` se přepíše beze změny |
| `external_crystal` | M14 | auto | tamtéž: HSE z konfigurace čipu (`hseAvailable`) je systémové hodiny (24 MHz, `SWS` = HSE), LED na PD0 bliká po 250 ms; bez oscilátoru zůstane `SystemInit` čekat na `HSERDY` |
| `mco_clock_output` | M14 | auto (varianta) | tamtéž: `mco_clock_output_fast.elf` (20 ms na nastavení): frekvence na síti PC4 = nic / SYSCLK 48 MHz / HSI 24 MHz / HSE 24 MHz / PLL 48 MHz / nic (`ClockDriver`, A-047) |
| `hsitrim` | M14 | auto | tamtéž: znaky `.` a `,` z konzole mění `HSITRIM`, frekvence HSI na PC4 se mění po 60 kHz na krok |
| `sysclk_config` | M14 | auto | tamtéž: HSE + PLL (48 MHz) s CSS a MCO; `Board.failHse` → NMI, přechod na HSI, výpis `HSE Fail, switched to HSI, no PLL`; část `xtal_pin_test` (PA1, PA2 jako GPIO a TIM1) HSE neovlivní (neemuluje se, A-047) |
| (vlastní) `j4m6_pins`, `j4m6_conflict` | M20 | auto | `packages.test.ts`, `apps/cli/test/cli.test.ts`: sdružený vývod 8 pouzdra SOP8 bez konfliktu a s konfliktem dvou výstupů |
| (vlastní) `wdg_margin` | M14 | auto | `apps/cli/test/cli.test.ts`: IWDG s rezervou 1 ms; s variacemi HSI a LSI selže pravidlo `nowatchdogreset` přesně u semínek, kde je HSI na své LSI příliš pomalé (docs/boards/wdg-margin.json) |
| (vlastní, 2 čipy) `multi/pin_pulser` + `standby_btn_clock` | M14 | auto | `m14-examples.test.ts`: spící čip se budí hranami druhého čipu, kauzální = lockstep |
| `blink_raw`, `direct_gpio`, `struct_direct_gpio`, `struct_gpio`, `branchless_gpio_lib`, `breathe`, `template` | M14 | auto (smoke) | `examples-smoke.test.ts`: běží 100 ms bez výjimky; `struct_gpio` vypíše `CFGLR: 44444444`, `template` `+0` / `-1`; chování pinů se dál nekontroluje |
| `constructors`, `cpp_virtual_methods` | M14 | auto (smoke) | tamtéž: `Constructors called: 2`, `Value: 11` (C++ startovací kód projde) |
| `random_numbers` | M14 | auto (smoke) | tamtéž: vypíše čísla; po návratu z `main` skočí jádro na `ra`, který drží vzor registrů po zapnutí (A-027): v profilu `dev` náhodný, jedna výjimka |
| `bldc_gimbal`, `cap_touch_adc`, `cap_touch_exti`, `gpio_and_adc`, `tim1_capture_dma_pwm_in` | M14 | auto (smoke) | tamtéž: běží bez výjimky a vypisují hodnoty (bez připojené součástky: nulové nebo konstantní); `cap_touch_exti` měří dobu přeběhu pinu přes slabý pull, tu emulátor nenapodobuje, takže dotyk nepozná (P7 a, [GPIO.md](GPIO.md)); `bldc_gimbal` používá třífázové PWM, jeho záběr se nekontroluje |
| `dma_gpio_ws2812`, `ws2812bdemo` | M38 | auto | `ws2812.test.ts`: barvy na součástce `ws2812` jsou přesně ty, které program počítá (160 LED, 191 LED). U `ws2812bdemo` nedostane data **poslední LED**: ovladač `ws2812b_dma_spi_led_driver.h` vypne kruhové DMA dřív, než se odešle půlka bufferu s koncem pásku. Týká se pásků se 7 až 9, 15 až 17, 23 až 25 … LED, na skutečném čipu to popisuje [cnlohr/ch32fun#236](https://github.com/cnlohr/ch32fun/issues/236). Mezera 129 µs u `dma_gpio_ws2812` je pro novější LED krátká (`W-WS2812-GAP`) |
| (vlastní) `encoder_exti` | M40 | auto | enkodér čtený přerušením na sestupné hraně A: čisté kontakty počítá správně, se zákmity chybně; `encoder.test.ts`, deska `encoder-bounce.json` |
| (vlastní) `ds18b20_read` | M40 | auto | hledání čidel a čtení teploty knihovnou `static_onewire.h` z ch32fun, reset prodloužený na 1 ms; `onewire.test.ts` |
| (vlastní) `seven_segment`, `seven_segment_4` | M39 | auto | počítadlo na jedné číslici a na čtyřech s přepínáním; `observers.test.ts`, `part-examples.test.ts` |
| (vlastní) `buzzer_tones` | M39 | auto | stupnice C dur přes PWM TIM2 na PD4, frekvence na bzučáku do 1 %; tamtéž |
| (vlastní) `ws2812_strip` | M38 | auto | 8 LED na PC6, duha a bílá tečka; `part-examples.test.ts` |
| `color_lcd`, `hc595_demo`, `spi_max7219`, `spi_dac`, `spi_24L01_rx`, `spi_24L01_tx`, `spi_lora_sx126x`, `spi_lora_sx127x` | M14 | auto (smoke), model zařízení chybí | tamtéž: SPI master / vysílání bitů běží bez výjimky, protistrana na desce není (MISO plove): výpisy `LoRa version: 0x00`, `initializing radio…`; modely displeje, radia, DAC a posuvných registrů nejsou součástí F5 (obecné `spi-device` je jen mapa registrů) |
| `bootload` | M14 | ne (boot oblast) | běží bez výjimky (smoke), ale příklad je boot loader, který zapisuje flash a přeskakuje do boot oblasti; boot oblast se neemuluje (A-045) |
| `app_without_flash` | M14 | ne | kód je slinkovaný do RAM (zavádí ho programátor): emulátor nahrává jen flash, segment se nenačte (`W-ELF`), na adrese 0 není co spustit |
| `dma_scheduled_io` | M14 | ne | příklad pro větší čip (SRAM 8 KB, 2 stavy čekání flash): zásobník nad 0x20000800 vyvolá hned výjimku 5/7 jako na čipu (A-008, `docs/CORE.md`); u CH32V003 nemá smysl |
| `i2c_oled` | M13 | auto | `i2c.test.ts`: SSD1306 128×32 (`ssd1306-i2c`), po inicializaci je v GDDRAM první testovací obraz (`RAM[i] = i`), kauzální = lockstep, snímek uprostřed přenosu; `docs/boards/i2c-oled.json` |
| `i2c_slave` | M13 | auto | `i2c.test.ts`: protistrana = skriptovaný master (`i2c-master`): zápis registru 0 rozsvítí LED na PA2, čtení vrací zapsané registry, NACK na cizí adrese; s druhým čipem jako protistranou `multi/i2c_master_slave` (stejná knihovna `i2c_slave.h`) |
| `spi_oled` | M13 | auto | `spi.test.ts`: SSD1306 128×64 na SPI (`ssd1306-spi`, jednovodičové vysílání mastera); při každém refreshi je v GDDRAM buffer firmwaru z předchozího refreshe (hra Life), kauzální = lockstep; `docs/boards/spi-oled.json` |
| `spi_slave` | M13 | auto | `spi.test.ts`: protistrana = skriptovaný master (`spi-master`, protokol z README) i druhý čip (`multi/spi_master_slave`), odpověď `xx yy BE EF`, kauzální = lockstep |
| `dma_spi` | M13 | auto | `spi.test.ts`: vysílání přes DMA kanál 3, obecné SPI zařízení dostane `00 01 … 07` (registry 0..6 = 1..7) |
| Arduino skici `firmware/arduino/*` (`arduino_*.elf`) | M43 | auto | `arduino-examples.test.ts` (každá skica na své desce `docs/boards/arduino-*.json`), `arduino-sources.test.ts`; přeložené Arduino CLI s jádrem 1.0.8 |
| (vlastní) `serial_echo` | M42 | auto | `serial-monitor.test.ts` (9600, 115200 a 230400 Bd, 1000 znaků tam a zpět) a `part-examples.test.ts`: `docs/boards/serial-echo.json` |
| (vlastní) `i2c_scan` | M41 | auto | `i2c-af.test.ts`: hledání adres jako knihovna `Wire` z Arduina, zápis a čtení 24C02 s nesmazaným `AF`, kauzální = lockstep |
| (vlastní) `i2c_sensor_read`, `i2c_eeprom`, `multi/i2c_master_slave` | M13 | auto | `i2c.test.ts`; 1 master a 10 slave: `apps/cli` test s `docs/boards/i2c-bus.gen.mjs` |

## Příklady `examples_x00x` (rodina CH32V00x, F10)

`firmware/build.sh x00x` je překládá pro CH32V002 (16 KB / 4 KB) a CH32V006 (62 KB / 8 KB), `dual_usart` jen pro CH32V006 (USART2). ELF jsou `firmware/prebuilt/x00x_<příklad>_<díl>.elf`. Poznámky o rozdílech proti CH32V003: [V00X.md](V00X.md).

| Příklad | Milník | Stav | Poznámka |
|---|---|---|---|
| `blink` | M21 | auto | `v00x-examples.test.ts`: CH32V002F4P6 i CH32V006F8P7, PD0/PD4/PD6/PC0 se přepínají společně s periodou 250 ms (historie sítě), ELF `rv32e_c_zmmul` se načte bez varování; na CH32V003 stejný ELF varuje (`Tag_RISCV_arch`) |
| `adc_polled` | M21 | auto | tamtéž: kód 12 bitů napětí na PD4 (kanál 7) na obou dílech, změna napětí z UI se projeví v dalších řádcích; start převodu zápisem `CTLR2 |= 0x10` (Q-020, A-052) |
| `dual_usart` | M22 | auto | `v00x-usart2.test.ts`: CH32V006, USART1 (PD5) i USART2 (PD2, přemapování 3) vysílají současně banner a `tick N via USARTn` při 115200 Bd, nezávislý dekodér z historie sítí, oba modely časování |
| `pvd_voltage_detector` | M22 | auto | `v00x-examples.test.ts`: CH32V002 i CH32V006, `PLS` = 1 (2,22 / 2,21 V podle RM a datasheetu; komentář příkladu uvádí jiná čísla), `Normal` při 3,3 V, `BELOW THRESHOLD!` pod 2,21 V, hystereze do 2,22 V |
| `standby_autowake` (varianta `_fast`) | M22 | auto | tamtéž: standby, probuzení událostí AWU (čára 9 EXTI) po 32,8 ms (předdělička 64, okno 63); originál (5 s zpoždění) stejně jako u CH32V003 jen s `EMU_SLOW=1` |
| (vlastní) `calibration` pro CH32V00x | M21 | auto | `calibration-v00x.test.ts`: případ `MUL.C32`, konfigurace s `LATENCY` 0, 1, 2, protokol = předpověď tabulky `ch32v00x`; měření na čipu: M24 |
| `adc_dma_opamp` (CH32V003, M22) | M22 | auto | `dma-adc-firmware.test.ts`: ideální OPA v `EXTEN_CTR` (A-057): PD4 čte výstup OPA (sledovač: PD4 spojený s PA1, vstup PA2), změna napětí z UI se projeví v dalším průchodu |
| (vlastní) TIM3, TKEY, OPA, CMP1 | M22 | auto | `v00x-tim3.test.ts`, `v00x-analog.test.ts`: počítání a shody TIM3 včetně DMA a spouštění ADC, TKEY s dotykovou plochou, OPA (PGA, sledovač, otevřená smyčka, zámky), CMP1 (hystereze), kauzální = lockstep na desce se zdroji a plochou |
