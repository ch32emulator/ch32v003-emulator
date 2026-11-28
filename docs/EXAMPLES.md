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

