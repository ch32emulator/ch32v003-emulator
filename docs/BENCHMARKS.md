# Benchmarky (BENCHMARKS)

Výsledky měření výkonu (ZADANI.md §13). Stroj: Intel Core i7-3770 @ 3,4 GHz (Ivy Bridge, 2012), 16 GB RAM, Ubuntu 26.04, Node.js v22.22.1 (V8 12.4). Programy jsou svázané `esbuild` (`scripts/run-bench.mjs`), aby se importované konstanty zinlinovaly jako v produkčním balíčku; pod Vitestem (modulový runner) vychází zhruba poloviční výkon.

## M1: varianty dispatch (ZADANI.md §5.7)

`pnpm --filter @ch32v003/core bench` (`packages/core/bench/dispatch.bench.ts`). Smyčka `lw`, `addi`, `add`, `sw`, `addi`, `addi`, `bne` (7 instrukcí na iteraci, 40 M iterací = 280 M instrukcí na běh, nejlepší ze 3 běhů po zahřátí JIT), jednou v 32bitové a jednou v komprimované podobě (zdroje: `riscv64-unknown-elf-as`, hex v souboru benchmarku).

| Model časování | Forma | A: `switch` | B: handlery |
|---|---|---|---|
| instrukční | 32 bit | **50 MIPS** | 27 MIPS |
| instrukční | 16 bit (RVC) | **52 MIPS** | 27 MIPS |
| kalibrovaný | 32 bit | **52 MIPS** | 27 MIPS |
| kalibrovaný | 16 bit (RVC) | **52 MIPS** | 27 MIPS |

**Volba: varianta A** (jedna horká funkce se `switch` přes husté číselné kódy s literálními `case` štítky). Je téměř 2× rychlejší než B (volání handleru přes pole funkcí + stav v polích objektu místo v lokálních proměnných). Obě varianty jsou ve shodě (430 náhodných programů, `dispatch-variants.test.ts`).

Kalibrovaný model je v M1 stejně rychlý jako instrukční: takty instrukce se předpočítají do záznamu cache (`cyc`, `cyc2`) při dekódování, za běhu se jen přičítají.

Poznámky k výkonu (nejsou splněním žádného prahu, jen podklad pro pozdější ladění):
- 50 MIPS odpovídá zhruba reálné rychlosti jednoho čipu (≈ 40 MIPS při 48 MHz). Mikroměření na tomto stroji: prázdná smyčka s třemi čtenými `Int32Array` 3 ns/iteraci; `switch` se 50 literálními případy 4–7 ns/iteraci (V8 pro takový `switch` nedělá skokovou tabulku s konstantní cenou); zbytek dělá osm paralelních typovaných polí záznamu cache.
- Náměty na zrychlení (zatím neprovedeno): balit záznam cache do jednoho `Int32Array` se 4 slovy (3 načtení místo 8), fúze častých dvojic instrukcí, vynechání kontroly regionu pro PC ve flash. Změna je interní (nemění API ani chování), takže se dá udělat kdykoli.

(M2: rychlá cesta sběrnice s přerušitelným čtením, převod takty ↔ čas, model časování s fetch.)
