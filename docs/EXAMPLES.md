# Pokrytí příkladů ch32fun (EXAMPLES)

Stav příkladů z `ch32fun/examples` pro CH32V003 (ZADANI.md §8.7). Stav: `auto` = projde automatický test, `ručně` = projde ručně, `ne` = nepodporováno (důvod).

| Příklad | Milník | Stav | Poznámka |
|---|---|---|---|
| `blink` | M2 | auto (jen start) | `packages/core/test/machine-blink.test.ts`: dosáhne `main`, projde `SystemInit` (8 → 24 → 48 MHz), smyčka čekání na SysTick běží; průběh pinů přibude v M4 (GPIO) |
| `debugprintfdemo` | M3 | auto | `packages/core/test/debug-host.test.ts`: střídavě `+N` a `-N[c]`, vstup z konzole přes deník, průchod `DebugPrintfBufferFree` do 1000 taktů |
| `self_modify_code` | M3 | auto | tamtéž: výpis nenulových CSR odpovídá modelu (§5.8), varování jsou deduplikovaná (A-003 ×4079) |
| `function_in_ram` | M4 | — | přeložený, test s GPIO přibude v M4 |

