# Pokrytí příkladů ch32fun (EXAMPLES)

Stav příkladů z `ch32fun/examples` pro CH32V003 (ZADANI.md §8.7). Stav: `auto` = projde automatický test, `ručně` = projde ručně, `ne` = nepodporováno (důvod).

| Příklad | Milník | Stav | Poznámka |
|---|---|---|---|
| `blink` | M2 | auto (jen start) | `packages/core/test/machine-blink.test.ts`: dosáhne `main`, projde `SystemInit` (8 → 24 → 48 MHz), smyčka čekání na SysTick běží; průběh pinů přibude v M4 (GPIO) |
