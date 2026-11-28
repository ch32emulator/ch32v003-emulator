# Benchmarky (BENCHMARKS)

Výsledky měření výkonu (ZADANI.md §13). Stroj: Intel Core i7-3770 @ 3,4 GHz (Ivy Bridge, 2012), 16 GB RAM, Ubuntu 26.04, Node.js v22.22.1 (V8 12.4). Programy jsou svázané `esbuild` (`scripts/run-bench.mjs`), aby se importované konstanty zinlinovaly jako v produkčním balíčku; pod Vitestem (modulový runner) vychází zhruba poloviční výkon.

## M1: varianty dispatch (ZADANI.md §5.7)

`pnpm --filter @ch32v003/core bench` (`packages/core/bench/dispatch.bench.ts`). Smyčka `lw`, `addi`, `add`, `sw`, `addi`, `addi`, `bne` (7 instrukcí na iteraci, 40 M iterací = 280 M instrukcí na běh, nejlepší ze 3 běhů po zahřátí JIT), jednou v 32bitové a jednou v komprimované podobě (zdroje: `riscv64-unknown-elf-as`, hex v souboru benchmarku).

| Model časování | Forma | A: `switch` | B: handlery |
|---|---|---|---|
| instrukční | 32 bit | **50 MIPS** | 27 MIPS |
| instrukční | 16 bit (RVC) | **52 MIPS** | 27 MIPS |
| kalibrovaný (v M1 jen výkonná část, bez fetch) | 32 bit | **52 MIPS** | 27 MIPS |
| kalibrovaný (v M1 jen výkonná část, bez fetch) | 16 bit (RVC) | **52 MIPS** | 27 MIPS |

**Volba: varianta A** (jedna horká funkce se `switch` přes husté číselné kódy s literálními `case` štítky). Je téměř 2× rychlejší než B (volání handleru přes pole funkcí + stav v polích objektu místo v lokálních proměnných). Obě varianty byly ve shodě (430 náhodných programů včetně výjimek). Varianta B po rozhodnutí z kódu zmizela; je k nalezení v gitu na tagu `m1` (`packages/core/src/cpu/cpuDispatchB.ts`, `test/dispatch-variants.test.ts`).

Poznámky k výkonu (nejsou splněním žádného prahu, jen podklad pro pozdější ladění):
- 50 MIPS odpovídá zhruba reálné rychlosti jednoho čipu (≈ 40 MIPS při 48 MHz). Mikroměření na tomto stroji: prázdná smyčka s třemi čtenými `Int32Array` 3 ns/iteraci; `switch` se 50 literálními případy 4–7 ns/iteraci (V8 pro takový `switch` nedělá skokovou tabulku s konstantní cenou); zbytek dělá osm paralelních typovaných polí záznamu cache.
- Náměty na zrychlení (zatím neprovedeno): balit záznam cache do jednoho `Int32Array` se 4 slovy (3 načtení místo 8), fúze častých dvojic instrukcí, vynechání kontroly regionu pro PC ve flash. Změna je interní (nemění API ani chování), takže se dá udělat kdykoli.


## M2: instrukční a kalibrovaný model, rychlá cesta sběrnice, čas

`pnpm --filter @ch32v003/core bench` (stejná smyčka jako výše, `BENCH_RUNS=2`):

| Model časování | Forma | Výkon |
|---|---|---|
| instrukční (`runFast`) | 32 bit | 48 MIPS |
| instrukční (`runFast`) | 16 bit (RVC) | 54 MIPS |
| kalibrovaný (`runCal`) | 32 bit | 18 MIPS |
| kalibrovaný (`runCal`) | 16 bit (RVC) | 24 MIPS |

- Horká smyčka se generuje ze šablony (`dispatch.template.txt`, `scripts/gen-dispatch.mjs`) na dvě funkce: **instrukční model nesmí platit za kód fetch a datových čekacích taktů**. Jedna společná funkce se oběma částmi běžela o čtvrtinu pomaleji i v instrukčním modelu (víc živých hodnot, než je registrů).
- Kalibrovaný model je 2–3× pomalejší než instrukční: výpočet předvýběru (stav ve `Float64Array`, kruhy příchodů a spotřeby) se provádí u každé instrukce. Volání metody modelu z horké smyčky bylo ještě horší (−40 % samo o sobě), proto je výpočet vložený (inline). **Kalibrovaný model je výchozí, takže jeden čip v běhu naplno zvládá zhruba 0,5× reálného času** (pro firmware, který většinu času spí nebo čeká na přerušení, je to v pořádku; nejhorší případ jsou aktivní čekací smyčky na SysTick).
- Náměty na zrychlení (neprovedeno): (1) držet skalární stav předvýběru v lokálních proměnných smyčky a zapisovat ho zpět jen při výstupu (odstraní řetěz store→load přes pole), (2) předpočítat chování rovných bloků, (3) rozpoznat a přeskočit čekací smyčky na SysTick (idle-loop detection), (4) balit záznam cache do jednoho `Int32Array`.

**Rychlá cesta sběrnice s přerušitelným čtením** (`pnpm --filter @ch32v003/core bench:bus`, smyčka 2 načtení + 2 zápisy + `addi` + `bne`, 120 M instrukcí, nejlepší ze 3):

| Přístup | Výkon |
|---|---|
| SRAM (načtení i zápis) | 55 MIPS |
| flash (načtení, zápisy do SRAM) | 48 MIPS |
| periferie bez háčku `syncCheck` | 39 MIPS |
| periferie s háčkem `syncCheck` | 30 MIPS |

Mechanismus (volitelná metoda `syncCheck(offset, width, bus)` periferie, volaná v `Bus.read` před jakýmkoli vedlejším efektem) se projeví **jen v pomalé cestě periferií** a jen u periferií, které háček mají (vstupy, od M4). Rychlá cesta flash/SRAM je beze změny (55 MIPS proti 50–56 MIPS v benchmarku dispatch z M1).

**Převod takty ↔ čas** (`pnpm --filter @ch32v003/core bench:time`, 5 M volání):

| Varianta | Cena |
|---|---|
| `scaleCyclesToNs`, přesný rozklad v `number` | 42 ns |
| totéž v `BigInt` | 107 ns |
| `TimeBase.timeOf` (3 úseky, binární hledání) | 55 ns |
| `TimeBase.firstCycleAtOrAfter` (odhad + ověření přes `timeOf`) | 105 ns |

**Volba: rozklad v `number`** (2,5× rychlejší než `BigInt`, stejná přesnost; ověřeno vlastnostním testem proti `BigInt`, včetně horní meze rozsahu).

Benchmark desky 1, 2, 10 a 20 čipů a paralelních sérií je níže (M8, lockstep); kauzální plánovač přibude v M9.

## Firmware s čekáním na SysTick a s pomalou cestou (M3/M4)

`examples/blink` (kalibrovaný model, `Delay_Ms(250)` čte `SysTick->CNT` v těsné smyčce, tj. každá iterace je čtení periferie přes pomalou cestu): v samostatném Node ≈ 15 Mcykl/s (≈ 0,3× reálného času při 48 MHz), pod Vitestem ≈ 3 Mcykl/s. Kalibrační firmware (celý běh 350 ms času desky, 645 měření + `HWCHECK`) trvá ≈ 3 s. Kandidáti na zrychlení: cache nalezené periferie podle adresy, `calcStop` jen když se změnila fronta plánovače, vstupní synchronizace GPIO (`timeOf`) jen při čtení `INDR`.

## M6/M7: přerušení, EXTI, USART

`pnpm --filter @ch32v003/core bench` po změnách horké smyčky (`mret` s HPE, `wfi` s událostním registrem, vstup do přerušení v `service()`): instrukční model 56 / 57 MIPS (32bit / RVC), kalibrovaný 23 / 26 MIPS (M2: 48 / 54 a 18 / 24; rozdíl je rozptyl stroje a běhu, ne změna kódu: horká smyčka se v M6 změnila jen ve dvou voláních pomalé cesty). EXTI a USART nic neplatí, dokud jsou vypnuté (`anyActive()`, `rxActive()`); plánování pohledu do historie sítě (`plan()`) se děje jen při změně konfigurace, změně pinů čipu a na začátku běhu.


## M8: deska s více čipy v lockstepu a paralelní série

`pnpm --filter @ch32v003/core bench:board` (kalibrovaný model, jedno vlákno, samostatný Node; „× reálný čas“ = emulovaný čas / skutečný čas, 1,0 je tak rychlé jako skutečné čipy; „úseků“ = přepnutí mezi čipy plánovačem):

| scénář | čipů | emulováno | skutečně | × reálný čas | úseků |
|---|---:|---:|---:|---:|---:|
| spící, bez komunikace (`uart_ring_node`, nic nepřipojeno) | 1 | 1000 ms | 0,03 s | 35,8 | 1 |
| | 2 | 1000 ms | 0,03 s | 31,6 | 2 954 |
| | 10 | 1000 ms | 0,07 s | 14,4 | 14 770 |
| | 20 | 1000 ms | 0,05 s | 21,6 | 29 540 |
| spící na EXTI, dvojice čekající jedna na druhou | 2 | 50 ms | 2,08 s | 0,024 | 2 403 591 |
| | 10 | 50 ms | 11,1 s | 0,005 | 12 093 270 |
| | 20 | 50 ms | 24,9 s | 0,002 | 24 186 540 |
| běží, bez komunikace (`blink`) | 1 | 20 ms | 0,07 s | 0,301 | 20 |
| | 2 | 20 ms | 0,51 s | 0,039 | 1 094 052 |
| | 10 | 20 ms | 2,70 s | 0,007 | 5 470 260 |
| | 20 | 20 ms | 6,16 s | 0,003 | 10 940 520 |
| běží s komunikací (`uart_ring`) | 2 | 40 ms | 1,56 s | 0,026 | 1 892 757 |
| | 10 | 40 ms | 2,97 s | 0,013 | 2 453 010 |
| | 20 | 40 ms | 3,57 s | 0,011 | 2 970 270 |
| dva čipy si povídají (`uart_ping`) | 2 | 40 ms | 1,65 s | 0,024 | 1 876 338 |

Lockstep dává instrukci po instrukci (běžící čipy), takže rychlost klesá zhruba s počtem běžících čipů a s tím, jak často se střídají; jeden čip vykonává přes 10 MIPS (`× 0,3` reálného času při 48 MHz), 20 běžících čipů ≈ 0,5 MIPS celkem. **Nejhorší případ je spící čip s aktivním EXTI nebo USART RX**: jeho událost „podívat se do historie sítě“ stojí na konci pokrytého rozsahu, tj. u souseda s takt po taktu. To je přesně to, co řeší kauzální plánovač (M9, horizonty).

**Paralelní série** (`emu run` se `uart_ping` v profilu `standalone`, 100 semínek po 12 ms emulovaného času, 4 jádra hostitele): `--jobs 1` 45,2 s (133 běhů/min), `--jobs 2` 24,7 s (243 běhů/min), `--jobs 4` 18,2 s (330 běhů/min). Běh je dobře paralelizovatelný (nezávislé desky); škálování brzdí hyperthreading hostitele.
