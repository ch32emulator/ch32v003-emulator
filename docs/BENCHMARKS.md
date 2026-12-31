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

## M9: kauzální plánovač proti lockstepu

`pnpm --filter @ch32v003/core bench:board causal` a `… lockstep` (kalibrovaný model, jedno vlákno; × reálný čas = emulovaný / skutečný čas; úseků = přepnutí mezi čipy). Kauzální plánovač navíc ukládá snapshot čipu při prvním běhu čipu v dávce (spící čip, který jen přeskakuje čas, jen svůj čítač taktů).

| scénář | čipů | lockstep × | kauzální × | zrychlení | úseků lockstep | úseků kauzální |
|---|---:|---:|---:|---:|---:|---:|
| sleeping, no communication (uart_ring_node, nothing connected) | 1 | 22.750 | 20.236 | 1× | 1 | 1 |
| sleeping, no communication (uart_ring_node, nothing connected) | 2 | 18.387 | 16.158 | 1× | 2954 | 2 |
| sleeping, no communication (uart_ring_node, nothing connected) | 10 | 6.884 | 5.749 | 1× | 14770 | 10 |
| sleeping, no communication (uart_ring_node, nothing connected) | 20 | 6.270 | 8.796 | 1× | 29540 | 20 |
| sleeping on EXTI, pairs waiting for each other (gpio_exti_handshake after the last handshake) | 1 | 80.526 | 50.545 | 1× | 1 | 1 |
| sleeping on EXTI, pairs waiting for each other (gpio_exti_handshake after the last handshake) | 2 | 0.131 | 0.111 | 1× | 64736 | 32903 |
| sleeping on EXTI, pairs waiting for each other (gpio_exti_handshake after the last handshake) | 10 | 0.024 | 0.015 | 1× | 326605 | 179765 |
| sleeping on EXTI, pairs waiting for each other (gpio_exti_handshake after the last handshake) | 20 | 0.007 | 0.005 | 1× | 653210 | 359530 |
| running, no communication (blink) | 1 | 0.275 | 0.416 | 2× | 20 | 20 |
| running, no communication (blink) | 2 | 0.021 | 0.162 | 8× | 1094052 | 40 |
| running, no communication (blink) | 10 | 0.002 | 0.031 | 16× | 5470260 | 200 |
| running, no communication (blink) | 20 | 0.001 | 0.016 | 16× | 10940520 | 400 |
| running with communication (uart_ring, token round the ring) | 1 | 0.297 | 0.344 | 1× | 40 | 40 |
| running with communication (uart_ring, token round the ring) | 2 | 0.113 | 1.362 | 12× | 74493 | 36 |
| running with communication (uart_ring, token round the ring) | 10 | 0.075 | 0.518 | 7× | 89495 | 79 |
| running with communication (uart_ring, token round the ring) | 20 | 0.038 | 0.595 | 16× | 107225 | 147 |
| two chips talking (uart_ping) | 2 | 0.054 | 1.594 | 30× | 233230 | 87 |

**Práh §13 (kauzální ≥ 5× rychlejší než lockstep na `uart_ping` se 2 čipy): splněn**, test `causal-align.test.ts` ho měří při každém běhu (naměřeno desítky ×). `uart_ring` s N = 10 a 20 běží kauzálně zhruba stejně rychle jako jeden čip, v lockstepu desítky až stovky × pomaleji.

**Pomalý případ zůstává:** spící čip s citlivým vstupem a lookaheadem 0 (EXTI) hlídá souseda, který běží dlouhou smyčku: soused smí postoupit jen o jednu instrukci na úsek (`gpio_exti_handshake`, řádky „spící na EXTI“). Zpřesnění by znamenalo dolní mez reakce čipu (probuzení + vstup do přerušení + první instrukce obsluhy ≈ desítky taktů), tedy další odvozená čísla z tabulky časování; neděláno (rizikové a netýká se prahu).

**Počet rollbacků:** zarovnání při zastavení obnoví jen čipy napřed (`Board.stats.rollbacks`); v testech zastavení jde o jednotky na zastavení, běh bez zastavení žádné nemá. Snapshot fáze stojí desítky µs na čip a dávku (jen u čipů, které v dávce vykonaly něco víc než přeskok času).


## M11: časovače TIM1 a TIM2 (PWM 1 kHz a 100 kHz na 4 kanálech)

`node scripts/run-bench.mjs packages/core/bench/tim.bench.ts` (instrukční model, HCLK 48 MHz, TIM1 PWM 1 na čtyřech kanálech, `j .` nebo `wfi`; samostatný Node, vlastní stroj):

| PWM | čip | rychlost | hran na pinech za s reálného času | historie |
|---|---|---|---|---|
| 1 kHz | běží | 1,4× reálného času (67 Mcykl/s) | 8 300 | 2 002 změn na pin za 1 s |
| 1 kHz | spí (`wfi`) | 17× (828 Mcykl/s) | 103 600 | tamtéž |
| 100 kHz | běží | 0,5× (24 Mcykl/s) | 298 000 | 20 002 změn na pin za 100 ms |
| 100 kHz | spí | 1,2× (58 Mcykl/s) | 726 000 | tamtéž |

Cena jedné události časovače (jeden tik, který něco mění: shoda nebo aktualizace) je ≈ 2–3 µs; podstatná část je `Scheduler.cancel` + `schedule` v `replan()` a zápis do historie sítě. Paměť historie: 16 B na změnu (index klíče + hodnota) → PWM 100 kHz na čtyřech kanálech vyrábí ≈ 6,4 MB/s času desky, proto se historie čistí podle `NetSet.trim` a limitu (§6.3). Kandidáti na zrychlení: neplánovat znovu, když se nejbližší tik nezměnil; vynechat události pro kanály bez povolení, příznaku nebo výstupu.


## M15: kontrolní body a ladění pozpátku

`node scripts/run-bench.mjs packages/core/bench/reverse.bench.ts` (vlastní Node s `--expose-gc`, kalibrovaný model, **výchozí nastavení**: kontrolní bod každých 10 ms, rozpočet 64 MiB; 2026-12-05, tento stroj). Paměť = odhad `estimateBytes` a změřený přírůstek haldy po `gc()`:

| deska | emulováno | kontrolních bodů | paměť na kontrolní bod (odhad / změřeno) | celkem | reverse step | reverse continue přes celý záznam |
|---|---|---|---|---|---|---|
| 1 čip, `blink` | 400 ms | 41 | 21,7 KiB / 20,9 KiB | 0,87 MiB | 47 ms | 0,99 s |
| 2 čipy, `uart_ping` | 400 ms | 41 | 43,3 KiB / 39,7 KiB | 1,73 MiB | 27 ms | 27 ms |
| 10 čipů, `uart_ring` | 200 ms | 21 | 218,8 KiB / 191,7 KiB | 4,49 MiB | 35 ms | 9 ms |

- **Kontrolní bod stojí ≈ 21 KiB na čip** (RAM 2 KiB, zbytek jsou registry periferií jako pole čísel; flash je sdílená mezi body, 16 KB jen při změně). Při výchozím rozpočtu 64 MiB je to ≈ **3 000 bodů = 30 s** záznamu jednoho čipu, ≈ 1 500 bodů (15 s) u dvou čipů, ≈ 300 bodů (3 s) u deseti; potom se starší polovina ředí a dosah roste (rozestup se zdvojnásobí na půlce, …). Rozpočet jde zvýšit `reverse.budgetMiB` v `board.json`, rozestup `reverse.intervalMs`.
- **Historie sítí** se uchovávají zpět k nejstaršímu bodu: 21 B na změnu (`HISTORY_ENTRY_BYTES`); 100 kHz PWM na jednom pinu je ≈ 2 MB/s záznamu.
- **Cena záznamu za běhu:** uložení bodu je desítky µs až jednotky ms (desítky čipů); měření běhu s a bez záznamu kolísá o ±15 % (benchmarky jsou krátké: 1 čip +14 %, ostatní v šumu spícího provozu), `retain()` při dávce bez bodu nic nedělá.
- **Reverse step** je přehrání z nejbližšího bodu (≤ 10 ms, v minulosti ~ 25 ms pro běžící čip) plus krokování okna (256 cyklů, pak ×8, dokud nejsou aspoň dva kroky). **Spící čip** (usnul před 300 ms): okno vede přímo k `wfi` (`Cpu.sleepSince`), bez toho by hledání přehrávalo celé spaní (1,5–2,7 s).
- **Reverse continue** přehrává záznam od nejbližšího bodu zpět po úsecích a nese cenu přehrání celého záznamu, když zásah není (0,99 s pro 400 ms `blink`, tj. ≈ 0,4× reálného času se zapnutými breakpointy; čipy spí rychleji).

## M19: kompaktní samostatné kontrolní body

`pnpm --filter @ch32v003/core bench:reverse` a `node scripts/run-bench.mjs packages/core/bench/reach.bench.ts` (2026-12-06, stejný stroj jako M15). Oba programy používají jen veřejné API desky, takže stejný soubor změřil i původní kód (commit `1943eec`; jediná úprava: oprava obnovy časovače, bez které měření v M15 skončí výjimkou, viz [REVERSE.md](REVERSE.md)). Střídavě, jedno vlákno, kalibrovaný model, **výchozí nastavení** obou verzí.

| | M15 | M19 | poměr |
|---|---:|---:|---:|
| **velikost dalšího bodu**, `blink` (1 čip) | 21,3 KiB | **1,10 KiB** (halda 1,27) | 19× |
| `uart_ping` (2 čipy) | 42,5 KiB | 2,43 KiB | 17× |
| `uart_ring` (10 čipů) | 211 KiB | 11,1 KiB | 19× |
| **samostatný reverse step**, `blink` | 20,1 ms | **2,1 ms** | 9,6× |
| `uart_ping` | 23,0 ms | **2,5 ms** | 9,2× |
| `uart_ring` 10 | 30,8 ms | 3,5 ms | 8,9× |
| reverse stepy za sebou, `blink` / `uart_ping` | 42,2 / 42,0 ms | 1,4 / 2,1 ms | 30× / 20× |
| **seek do náhodného místa posledních 1 s**, `blink` | 10,9 ms | **1,3–2,1 ms** | 5,3–8,6× |
| `uart_ping`, dokud čipy bdí (prvních 8 ms) | 8,8 ms | **1,4 ms** | 6,4× |
| `uart_ping`, celý záznam (98 % je spánek) | 0,18 ms | 0,20 ms | beze změny |
| reverse continue přes celý záznam (1 s `blink`) | 2,28 s | 2,41 s | beze změny |
| **běh se záznamem**, `blink` 1 s (medián z 5) | 2575 ms | 2362 ms | v rozptylu |
| `uart_ping` 400 ms | 57 ms | 50 ms | v rozptylu |
| `uart_ring` 10, 200 ms | 115 ms | 41 ms | 2,8× |
| **dosah rozpočtu 4 MiB**, výchozí rozestup | 1,9 s | **17,9 s** | 9,4× |
| dosah 4 MiB, rozestup 10 ms | 1,9 s | **44,8 s** | 24× |
| 3000 reverse stepů přes `Delay_Ms` | 162,6 s | 2,6 s | 63× |

- **Dosah** = čas desky, než se záznam jednoho čipu (`blink`) poprvé nevejde do rozpočtu a začne se ředit. Měřeno s rozpočtem 4 MiB, protože celý rozpočet 64 MiB by znamenal hodinu běhu. Přepočet z velikosti bodu pro **64 MiB**: M15 ≈ 30 s, M19 ≈ 9 minut pro jeden čip, ≈ 4 minuty pro dva, ≈ 33 s pro deset běžících čipů; potom se ředí a dosah dál roste.
- **Cíl „seek ≥ 5×“ u `uart_ping`** platí tam, kde se něco přehrává. Skok do spánku stál 0,2 ms už v M15 (obnova a několik prázdných dávek) a nezrychlil se.
- **Kde je čas:** skok = obnova (desítky µs) + přehrání od nejbližšího bodu. Body po 1 ms přehrání zkrátily z ≈ 5 na ≈ 0,5 ms času desky, pomocný bod 8 000 cyklů před místem práce ho zkrátí při krocích za sebou ještě víc. Uložení bodu stojí ≈ 25 µs na čip v zahřátém běhu a ≈ 70 µs, když mezi body běží firmware.

**Velikost stránky** (velikost dalšího bodu; časy se v rozptylu měření neliší):

| stránka | `blink` | `uart_ping` | `uart_ring` 10 | položek tabulky flash 16 K / 62 K |
|---|---:|---:|---:|---:|
| 128 B | 1,04 KiB | 1,81 KiB | 7,95 KiB | 128 / 496 |
| **256 B** | 1,10 KiB | 2,43 KiB | 11,1 KiB | 64 / 248 |
| 512 B | 1,07 KiB | 2,87 KiB | 13,3 KiB | 32 / 124 |

Volba: 256 B. Menší stránka ušetří u spících desek asi čtvrtinu, ale zdvojnásobí tabulky čipů s větší RAM a flash (F10, V4).

**Horká smyčka:** beze změny rychlosti. První verze nastavovala u každého zápisu příznak stránky a ve smyčce plné zápisů stála asi 8 % (nejlepší běhy 52 → 47 MIPS). Konečná verze pozná změněnou stránku z položek cache instrukcí, které zápis stejně nuluje ([REVERSE.md](REVERSE.md)). Měřeno střídavě, na jednom připnutém jádře, všechny běhy:

| MIPS | M15 | M19 |
|---|---|---|
| sběrnice, SRAM | 47, 52, 55 | 49, 51, 53 |
| sběrnice, flash | 47, 50, 52 | 47, 50, 50 |
| instrukční model, 32 bit / RVC | 44, 48 / 56, 57 | 48, 48 / 60, 60 |
| kalibrovaný model, 32 bit / RVC | 16, 17 / 25, 25 | 16, 17 / 25, 25 |

`bench:board causal`: všechny scénáře v rozptylu (`uart_ping` 1,24 → 1,62×, `blink` 1 čip 0,36 → 0,40×, 20 spících čipů 8,2 → 7,6×).

## M21: jádro V2C (Zmmul)

Srovnání `m20` → M21 (`pnpm --filter @ch32v003/core bench`, 2026-12-11, týž stroj, jeden pár měření střídavě, ostatní procesy vypnuté): **CH32V003 bez zhoršení.** Vygenerované soubory horké smyčky V2A (`cpuDispatchFast.ts`, `cpuDispatchCal.ts`) jsou **bajt po bajtu stejné jako v M20**, V2C má vlastní dvojici (`cpuDispatchFastV2C.ts`, `cpuDispatchCalV2C.ts`) s `case 51…54`.

| MIPS (dispatch, nejlepší ze 3 běhů) | M20 | M21 |
|---|---|---|
| instrukční model, 32 bit / RVC | 62 / 64 | 61 / 61 |
| kalibrovaný model, 32 bit / RVC | 25 / 27 | 24 / 28 |

Rozdíly jsou v rozptylu měření (stejné číslo se mezi běhy liší o 5 %). Dekodér má jeden parametr navíc (`zmmul`), který se vyhodnotí jen v 32bitové větvi `funct7 = 1`.

## M23: smíšená deska

`pnpm emu sweep --board docs/boards/mixed-ping.gen.mjs --param part=CH32V003F4P6,CH32V006F8P7 --seeds 1 --until 2s` (2026-12-12, stroj z úvodu, `real_ms` z reportu, 3 běhy): čip A CH32V003 posílá bajty, čip B odpovídá ozvěnou.

| deska | `real_ms` na 2 s času desky | poměr k reálnému času |
|---|---|---|
| CH32V003 + CH32V003 | 348 – 378 | ≈ 5,5× rychleji |
| CH32V003 + CH32V006 | 404 – 523 | ≈ 4,8× rychleji |

Jádro V2C má vlastní horkou smyčku, V2A se v M22 a M23 neměnilo. Kontrola přepětí (`ERC-005`) běží jen u výstupů, na jejichž síti je pin jiného čipu (zjišťuje se jednou na pin).

## M20: čip sestavený z popisu

Srovnání `m19` → M20, střídavě na stejném stroji (2026-12-07). Velikosti flash a SRAM jsou nově hodnoty za běhu (dřív konstanty v kódu), báze pamětí vkládá generátor horké smyčky.

| MIPS (připnuté jádro, všechny běhy) | M19 | M20 |
|---|---|---|
| instrukční model, 32 bit / RVC | 47, 49 / 60, 60 | 50, 49 / 61, 60 |
| kalibrovaný model, 32 bit / RVC | 17, 17 / 26, 26 | 18, 18 / 27, 26 |
| sběrnice, SRAM (4 běhy) | 48–59 | 51–60 |
| sběrnice, flash (4 běhy) | 45–55 | 49–58 |

`bench:board causal` (× reálný čas, nejlepší ze tří běhů):

| scénář | čipů | M19 | M20 |
|---|---:|---:|---:|
| spící, bez komunikace | 1 / 20 | 20,8 / 8,9 | 19,5 / 9,0 |
| spící na EXTI, dvojice čekají na sebe | 2 / 10 / 20 | 0,136 / 0,016 / 0,005 | 0,149 / 0,019 / 0,006 |
| běžící (`blink`) | 1 / 2 / 20 | 0,39 / 0,19 / 0,018 | 0,41 / 0,20 / 0,019 |
| `uart_ring` | 2 / 10 / 20 | 1,32 / 0,69 / 0,67 | 1,84 / 0,57 / 0,62 |
| `uart_ping` | 2 | 1,89 | 1,81 |

Scénáře s komunikací trvají jen desítky ms, jejich běhy se v obou verzích liší až o 40 % a rozsahy se překrývají (`uart_ring` 10: M19 0,50–0,69, M20 0,51–0,57). **Past:** první verze M20 procházela přijímače (EXTI, USART, I2C, SPI, TIM) obecnou smyčkou a síť linky EXTI hledala v mapě; desky čekající na EXTI tím byly **2,5× pomalejší**. `Machine` proto periferie, které má každý čip, volá jménem a přes seznam jdou jen další instance (`moreReceivers`).

## M18: web dokumentace (`apps/docs`) a živý emulátor

Měřeno 2026-12-06 na vývojovém stroji (Ubuntu; Chromium v panelu aplikace pro prohlížeč, Electron 45 pod `xvfb`). Sestavení: `pnpm --filter @ch32v003/docs build` (VitePress 1.6.4), 22 stránek (5 lekcí z jednoho zdroje dat), 14 s.

| co | velikost / doba |
|---|---|
| **sestavený web celkem** | **2,43 MB** v 93 souborech (JS 0,94 MB, z toho Worker emulátoru 0,36 MB, CSS 0,12 MB, HTML 0,47 MB, písma 0,64 MB, 5 obrazů firmwaru 0,26 MB) |
| přenos se `gzip -9` | JS ≈ 279 KB, CSS ≈ 22 KB, HTML ≈ 44 KB, firmware ≈ 92 KB (písma jsou už zabalená) |
| **načtení widgetu** (od `onMounted` po desku připravenou: Worker nastartuje, `openBoard`, firmware a zdroje načteny, první stav) | **174 ms** v prohlížeči (http, první načtení lekce 1) · **34 ms** v Electronu (soubory přes schéma `ch32docs`, `SMOKE DOCS`) |
| běh ve Workeru | stejný `core` a stejný `BoardHost` jako proces utility, **stejná rychlost jako v Node**: lekce 1 (aktivní čekání na SysTick, kalibrovaný model) ≈ 0,3× reálného času v prohlížeči i v Node (oprava 2026-12-06: dřívější údaj „do `blink 2` za zlomek sekundy“ nebyl změřený správně) |

**Po přestavbě na celé okno aplikace (Q-019, 2026-12-06):** web **2,65 MB** v 93 souborech (JS 1,14 MB, z toho Worker 0,36 MB; CSS 0,13 MB; HTML 0,48 MB; písma 0,64 MB; firmware 0,26 MB; přibyly zdroje ch32fun 0,12 MB uvnitř JS). Načtení widgetu: **214 ms** v prohlížeči (Getting started, produkční sestavení), **81 ms** v Electronu (`SMOKE DOCS`). Při běhu má hlavní vlákno stránky v reálném čase rezervu (zpoždění časovače 50 ms za 3 s běhu ≈ 20 ms); ve vývojovém serveru (`pnpm dev`, Vue v režimu vývoje) je při běhu vytížené, proto se rychlost posuzuje na `build` + `preview`.

- Web si stáhne jen firmware a zdroje použité lekcemi (`scripts/gen-assets.mjs` vypíše explicitní importy: 5 z 90 předpřeložených obrazů), ne celý `firmware/prebuilt` (5,9 MB).
- Doba načtení se měří přímo ve widgetu (`window.__emuLoadMs`); `apps/desktop/src/main/docs.ts` `smokeDocs` ji vypíše při `pnpm --filter @ch32v003/desktop smoke`.
- Test `apps/docs/test/worker.test.ts` porovnává Worker s `core` v Node (konzole a všechny hrany sítí lekcí 1 a 4 jsou shodné).

## M16: model časování po měření na čipu (J1–J5, 2026-12-13)

Měřeno 2026-12-13 na vývojovém stroji (Ubuntu 26.04 v Hyper-V, Node 22), `pnpm --filter @ch32v003/core bench` (smyčka `addi`, `add`, `bne`, `lw`, `sw`, 280 M instrukcí, nejlepší ze 3), střídavě původní kód (162ce00, samostatný pracovní strom) a nový:

| model | před (dva běhy) | po (dva běhy) |
|---|---|---|
| instrukční 32 bit | 43–51 MIPS | 49–51 MIPS |
| instrukční 16 bit | 50–52 MIPS | 48–53 MIPS |
| kalibrovaný 32 bit | 16–19 MIPS | 16–20 MIPS |
| kalibrovaný 16 bit | 21–22 MIPS | 21–23 MIPS |

Rozdíl je pod rozptylem stroje (běhy téhož kódu se liší až o 15 %). Nová práce v horké smyčce: zápis `fs[SEQ_OFF] = −1` u provedeného skoku (J1), počet slov kódu, která instrukce začíná, a násobení u přístupu do SRAM a flash (J2), porovnání oblasti u `jalr`; zpoždění žádostí (J4) a vstup do přerušení (J3) jsou mimo horkou smyčku.

## M16: jádro čekající na flash (2026-12-17)

Horká smyčka má místo velikosti flash proměnnou `flashSpan`, která je při zavřené flash 0 ([FLASH.md](FLASH.md)). Smyčka z `dispatch.bench.ts`, srovnání s `348ca60` na stroji s dalšími spuštěnými programy:

| Model | Forma | Dřív | Teď |
|---|---|---|---|
| instrukční | 32 bit | 47 až 51 MIPS | 50 až 51 MIPS |
| instrukční | 16 bit | 57 až 63 MIPS | 58 až 60 MIPS |
| kalibrovaný | 32 bit | 16 až 18 MIPS | 16 až 17 MIPS |
| kalibrovaný | 16 bit | 25 až 27 MIPS | 19 až 25 MIPS |

**Past při měření:** u kalibrovaného modelu a 16bitové formy rozhoduje vzájemné zarovnání typovaných polí v paměti. Samotný benchmark dává 19 až 20 MIPS, i se starým souborem smyčky; když se před ním alokuje pole navíc, dává 23 až 25 (starý strom 25 až 26). Skutečná cena změny je tedy nejvýš několik procent.

## M16: standby, který zastaví hodiny (2026-12-17)

Horká smyčka CPU se nezměnila, přibyla jedna podmínka v `Cpu.service` (událost mohla posunout osu cyklů) a jedna v `Scheduler.runDue`. Srovnání s `d224dcc`, střídavě tři běhy `dispatch.bench.ts`:

| Model | Forma | Dřív | Teď |
|---|---|---|---|
| instrukční | 32 bit | 48 až 49 MIPS | 48 až 49 MIPS |
| instrukční | 16 bit | 56 MIPS | 56 až 57 MIPS |
| kalibrovaný | 32 bit | 16 MIPS | 16 MIPS |
| kalibrovaný | 16 bit | 25 MIPS | 24 až 25 MIPS |

Desky s 1 až 20 čipy (`bench:board causal`, jeden běh) dávají stejné počty úseků a časy v mezích šumu.

## M16: jádro podle čipu (2026-12-18)

Do horké smyčky přibylo u zápisu do SRAM jedno odečtení a porovnání: zápis do 12 bajtů za vlastní instrukcí zavolá `Cpu.codeAhead` (varování `W-SMC`, P22 a). Ostatní změny (výjimky sběrnice, kód mimo flash a SRAM, NMI, lockup, PFIC) jsou mimo horkou cestu. `dispatch.bench.ts`, nejlepší z 5 běhů, hned po sobě: strom `baf364c` (před opravou, kopie z `git archive`) a strom s opravou.

| Model | Forma | Před | Po |
|---|---|---|---|
| instrukční | 32 bit | 49 MIPS | 55 MIPS |
| instrukční | 16 bit | 50 MIPS | 53 MIPS |
| kalibrovaný | 32 bit | 19 MIPS | 21 MIPS |
| kalibrovaný | 16 bit | 25 MIPS | 24 MIPS |

Rozdíly jsou v šumu stroje (týž benchmark před opravou při jiné zátěži dal 58, 53, 22 a 24 MIPS); měřitelné zpomalení není.

## M16: I2C1, SPI1 a USART mezi dvěma čipy (2026-12-18)

Horká smyčka CPU se nezměnila (změny jsou v `i2c.ts`, `spi.ts`, `usart.ts`, `adc.ts`, `dma.ts`). `dispatch.bench.ts`, nejlepší ze 3: před opravou samostatně (stroj bez zátěže) 56 / 55 MIPS instrukční a 22 / 25 MIPS kalibrovaný model (32 bit / RVC). Potom střídavě strom `cb2f321` (před opravou, kopie z `git archive`) a strom s opravou, při souběžně běžících testech emulátoru (zatížený stroj, dva páry):

| Model | Forma | Před | Po |
|---|---|---|---|
| instrukční | 32 bit | 44, 44 MIPS | 46, 44 MIPS |
| instrukční | 16 bit | 44, 43 MIPS | 47, 44 MIPS |
| kalibrovaný | 32 bit | 17, 17 MIPS | 16, 17 MIPS |
| kalibrovaný | 16 bit | 19, 18 MIPS | 19, 19 MIPS |

Rozdíly jsou v šumu; měřitelné zpomalení není. **Desky se dvěma čipy a I2C:** monitor sběrnice běží při `PE` = 1 vždy, ale bez citlivých vstupů a událostí, dokud periferie nemá adresu a master nečeká (jinak by plánovač desky dělal kroky po 40 ns i u čistého mastera). Testy `twoboard-*-chip.test.ts` jsou přesto pomalé (I2C část 1 asi 26 minut, USART asi 11 minut): sondy zachytávají propojené linky časovačem, jehož záchyt má lookahead 0, takže druhý čip pak běží po malých krocích.

## M16: závěrečné měření (U3, 2026-12-19): výchozí bod pro U4

Dnešní model (větev `m16-periph`, model ani tabulka časování od 2026-12-17 beze změny), stroj bez jiné zátěže (Intel i7-3770, 4 CPU, Node 22.22.1), `pnpm --filter @ch32v003/core bench` (smyčka `addi`, `add`, `bne`, `lw`, `sw`; 280 M instrukcí, nejlepší ze 3):

| Model | 32 bit | 16 bit (RVC) |
|---|---|---|
| instrukční | 51 MIPS | 52 MIPS |
| kalibrovaný | 21 MIPS | 24 MIPS |

**Prototypy změn Q1 až Q4** (rozbor [ukoly/U3-nalezy.md](ukoly/U3-nalezy.md), oddíl 5.11; prototypy nejsou v repozitáři, slouží jen k měření rychlosti). Vlastní benchmark se stejnou smyčkou ve flash i v SRAM a se smyčkou `ecall` (výjimka v každé iteraci, obsluha `csrr`, `addi`, `csrw`, `mret`), kalibrovaný model, každá varianta vlastním bundlem esbuild, střídavě ve dvou kolech po dvou bězích, nejlepší ze čtyř. Absolutní čísla jsou nižší než u `dispatch.bench.ts` (jiný bundle a rozložení paměti), srovnávat jde jen sloupce mezi sebou:

| Smyčka | dnes | Q1 (obsazení sběrnice) | Q2 (čekání na rozpracované slovo) | Q3 + Q4 (vstup do výjimky a přerušení) |
|---|---|---|---|---|
| 32 bit, flash | 16,2 | 15,8 | 16,2 | 16,2 |
| 16 bit, flash | 23,5 | 22,0 | 23,4 | 23,9 |
| 32 bit, SRAM | 19,0 | 19,2 | 18,9 | 18,9 |
| 16 bit, SRAM | 21,3 | 23,0 | 21,5 | 21,4 |
| `ecall` | 16,7 | 16,0 | 16,0 | 16,5 |

Rozptyl téhož kódu mezi koly je 1 až 3 % (16bitová smyčka víc, zarovnání polí v paměti, viz M16 2026-12-17). Q1 vychází asi o 3 % pomaleji u kódu ve flash (do 6 % u nejlepšího běhu 16bitové smyčky, mediány dvojic stejné), Q2 a Q3 + Q4 jsou v rozptylu.

## M16: model po U4 (2026-12-19): Q1 až Q7

Kód U4 (větev `m16-periph`) proti výchozímu bodu `766d4f7` (model před U4), stroj bez jiné zátěže (Intel i7-3770, 4 CPU, Node 22.22.1). Benchmark smyček z U3 (`addi`, `add`, `bne`, `lw`, `sw`; kód ve flash i v SRAM, 32 i 16 bit; smyčka `ecall` s obsluhou zarovnanou na 1 KB, jinak na CH32V003 skočí na 0, A-021), kalibrovaný model, každá varianta vlastním bundlem esbuild, střídavě, nejlepší z běhů ve dvou kolech (MIPS). Benchmark U3 běžel s `LATENCY` 0, kde se Q2 neuplatní; skutečný firmware na 48 MHz má `LATENCY` 1, proto jsou flash smyčky změřené i tak.

| Smyčka | `766d4f7` | U4 | Rozdíl |
|---|---|---|---|
| 32 bit, flash, `LATENCY` 0 | 21,0 | 20,4 | −2,9 % |
| 16 bit, flash, `LATENCY` 0 | 23,8 | 23,0 | −3,4 % |
| 32 bit, SRAM | 18,9 | 18,6 | −1,6 % |
| **16 bit, SRAM** (kód i data v SRAM, Q1) | 21,9 | 20,3 | **−7,3 %** |
| `ecall` | 17,0 | 16,7 | −1,8 % |
| **32 bit, flash, `LATENCY` 1** (48 MHz) | 21,2 | 19,7 | **−7,1 %** |
| **16 bit, flash, `LATENCY` 1** (48 MHz) | 24,1 | 22,4 | **−7,1 %** |

- Řádky s `LATENCY` 0 a SRAM jsou změřené před přepisem Q2 do šablony (inline), který se při slově o jednom taktu neprovádí.
- Smyčka `ecall` je mezi procesy dvojí (V8 ji přeloží jednou na 16,7, jindy na 14,2 MIPS, základ 16,3 až 17,0); v tabulce nejlepší běh.
- Na `LATENCY` 1 stálo Q2 jako volání metody u každého provedeného skoku 13 až 16 %, inline 7 %. Podoba z prototypu U3 (čekat jen na slovo, které už je spočítané) je levná, ale nevysvětlí žádné z 48 měření Q2 (validace 500 neshod místo 454).
- Q1 jako proměnná v každé instrukci (varianta A) stál 4 až 7 % u všech smyček, jako funkce volaná v místě přístupu (dnešní) jen u přístupů do paměti kódu; ani mikrooptimalizace `busData` ani volání jen v osmi případech load/store 16bitovou smyčku v SRAM nezrychlily.

**Desky s DMA** (1 čip, kalibrovaný model, 1 s emulovaného času, nejlepší ze 4, dvě kola; × reálný čas): `adc_dma_opamp` 0,34 → 0,32, `dma_scheduled_io` 8,10 → 7,59 (asi −6 %, rozptyl kol až 10 %), `dma_gpio_mem2mem` 0,07 → 0,06. `board.bench` (sítě, plánovač) beze změny v rozptylu, `dispatch.bench` kalibrovaný 21 / 23 MIPS (dřív 21 / 24).

**Mez zadání (5 %) byla překročená** u 16bitové smyčky v SRAM a u smyček z flash na 48 MHz (asi 7 %) a u desek s DMA (asi 6 %); předloženo zadavateli (Q-039, [ukoly/U4-nalezy.md](ukoly/U4-nalezy.md) oddíl 6). **Zadavatel zpomalení přijal** (2026-12-20, Q-039): „Zpomalení do 10 % mi nevadí, řekl bych že se to dalo očekávat.“

## M16: pravidla U4 jen pro CH32V003 (2026-12-20)

Rozhodnutí zadavatele 2026-12-20 (Q-039): pravidla Q1 až Q4 jen pro CH32V003, CH32V00x jako před U4 (`core.timingRules` v popisu čipu, horká smyčka generovaná podle pravidel jádra). Vygenerovaný `cpuDispatchCal.ts` (V2A) je stejný jako po U4 a `cpuDispatchCalV2C.ts` stejný jako v `766d4f7` (kromě dvou řádků komentáře); v kódu mimo horkou smyčku přibyly jen větve v `Cpu.trap` a `raise`. Stejný stroj a benchmark jako výše (`u4.bench.ts` z poznámek U4, pro V2C varianta s `runCalV2C`, popisem CH32V006F8P7 a tabulkou `ch32v00x`, `LATENCY` 2 místo 1), každá varianta vlastním bundlem, střídavě; MIPS, nejlepší běh procesu, v závorce medián nejlepších běhů ze všech procesů.

| Smyčka | před (`d510098`) | po | Procesů |
|---|---|---|---|
| V003 32 bit, flash, `LATENCY` 0 | 19,6 / 18,8 | 19,4 / 18,2 | 2 |
| V003 16 bit, flash, `LATENCY` 0 | 23,7 / 22,3 | 23,6 / 24,3 | 2 |
| V003 32 bit, SRAM | 18,5 / 19,6 | 18,4 / 19,1 | 2 |
| V003 16 bit, SRAM | 20,8 / 21,8 | 20,7 / 21,5 | 2 |
| V003 32 bit, flash, `LATENCY` 1 | 22,6 (20,1) | 20,3 (19,7) | 6 |
| V003 16 bit, flash, `LATENCY` 1 | 24,9 (22,6) | 23,2 (22,4) | 6 |
| V003 `ecall` | 17,0 (15,1) | 15,8 (15,4) | 6 |

| Smyčka (V2C) | `766d4f7` | po | Procesů |
|---|---|---|---|
| 32 bit, flash, `LATENCY` 0 | 21,3 / 21,7 | 21,5 / 22,1 | 2 |
| 16 bit, flash, `LATENCY` 0 | 24,4 / 24,5 | 24,3 / 25,6 | 2 |
| 32 bit, SRAM | 19,4 / 19,4 | 19,2 / 20,0 | 2 |
| 16 bit, SRAM | 21,4 / 22,1 | 20,8 / 24,5 | 2 |
| 32 bit, flash, `LATENCY` 2 | 19,5 / 23,9 | 20,1 / 22,8 | 2 |
| 16 bit, flash, `LATENCY` 2 | 23,2 / 28,3 | 23,4 / 26,4 | 2 |

- **CH32V003 nezpomalil:** horká smyčka je tentýž kód; mediány ze šesti procesů se liší o −2 % (32 bit, `LATENCY` 1), −1 % (16 bit) a +2 % (`ecall`), tedy v rozptylu. Nejlepší běh téhož kódu kolísá mezi procesy až o 12 % (32 bit, `LATENCY` 1 před změnou: 18,9 až 22,6), `ecall` je dál dvojí (12,8 až 17,0).
- **CH32V00x má zase rychlost z `766d4f7`** (tentýž kód, rozdíly v rozptylu); U4 ho zpomaloval stejně jako V003.
- Výstupy: `bench.out`, `bench2.out` ve složce poznámek koordinační session (`/home/otik/.config/Claude/side-session-notes/local_354190ea-aee3-436f-af90-a5a0e51bd08d/`).

## M32: potvrzování publikací (2026-12-27)

`pnpm --filter @ch32v003/desktop window-load` po `build` (`apps/desktop/scripts/window-load.mjs`): sestavený emulátor a skutečné okno Electronu pod `xvfb`, skript mezi nimi počítá zprávy. Fronta = odeslané a oknem ještě nezpracované zprávy. Před = 1.2.0 (`07b3e48`), oba kódy střídavě, dva běhy po 10 s.

| Deska | | Rychlost | Zpráv/s | Nejdelší fronta | Potvrzení (medián / nejvíc) | *Pause* vidět v okně za |
|---|---|---|---|---|---|---|
| 1 čip `lesson_blink`, plná rychlost | před | 0,397 až 0,400× | 140 | 4 | – | 22 až 33 ms |
| | po | 0,399 až 0,405× | 26 | 1 | 4 / 77 ms | 15 až 22 ms |
| 16 čipů `lesson_blink`, plná rychlost | před | 0,022× | 380 až 391 | 19 až 32 | – | 60 až 188 ms (5 běhů) |
| | po | 0,023× | 23 | 1 | 6 / 89 ms | 69 až 322 ms (5 běhů) |
| `generator-input` (1 kHz), okno zpomalené o 300 ms na zprávu | před | 0,339× | 181 | asi 1090 po 6 s | – | nedočkalo se (přes 10 s) |
| | po | 0,271× | 3 | 1 | 320 / 346 ms | 601 ms |

- **`generator-input` 60 s v běžném okně:** fronta 1, potvrzení 5 ms (nejvíc 91 ms), stránka odpovídá do 14 ms, *Pause* vidět za 16 ms. Deska přitom běží 0,36× reálného času, tedy asi 720 řádků konzole za skutečnou sekundu.
- **Běžné desky nezpomalily** (rozdíly v rozptylu). Pokles 0,339 → 0,271× u zpomaleného okna není srovnatelný: běh „po“ šel současně s 60s měřením na témže počítači.
- **Příkaz *Pause* dorazil k emulátoru i před změnou** do 50 ms, Chromium kliknutí předřadí. Okno ho ale ukázalo, až když zpracovalo celou frontu.
- Zpráv ubylo hlavně proto, že `boardState` chodil z řidiče desky asi 80× za sekundu navíc.

## M33: meze otázky při zahlcení (2026-12-27)

Skutečné okno Electronu pod `xvfb`, `window-load` po `build`. Meze jsou v `apps/desktop/src/utility/overload.ts`: pozdní je potvrzení po 500 ms, okno nestíhá, když pozdní publikace zabraly přes polovinu posledních 3 s.

| Zkouška | Výsledek |
|---|---|
| `question`: `generator-input`, okno zpomalené o 700 ms na zprávu | pozastaveno 3,2 s po *Run*, po *Leave it paused* a novém *Run* za 4,2 s; otázka jmenuje `gen` a `chip0` a ukáže se do 0,8 s |
| *Continue with less console output*, dalších 9 s | deska běží, v konzoli řádky `… lines skipped …`, bez další otázky |
| `hidden`: totéž okno skryté, 9 s | bez otázky |
| `boards`: všech 41 ukázek a lekcí, reálný čas i plná rychlost po 5 s | bez otázky; medián potvrzení do 37 ms, nejdelší 363 ms |
| `boards --throttle 4`: 7 z nich, procesor okna zpomalený 4× | bez otázky; medián do 61 ms, nejdelší 295 ms |
| `generator --throttle 6` | bez otázky; medián 60 ms, nejdelší 325 ms |
| `generator --throttle 20` | pozastaveno za 3,1 s (medián 943 ms) |
| Sestavený web v čistém okně, stránka blokovaná po 700 ms | bez blokování žádná otázka, s ním za 2,9 s; po *Continue* běží dál |

- **Znovu otevřená ukázka** (nález zadavatele, Q-047): `generator-input` otevřený v téže aplikaci několikrát za sebou, *Run*, po otázce *Continue*. Emulátor si odpověď nepamatuje, zpomalení 20× je ale na hraně.

| Zpomalení | Otázka po otevření |
|---|---|
| 20× | nestálá: jednou přišla po 1. a 2. otevření a po 3. a 4. ne, podruhé vůbec; okno po prvních sekundách potvrzuje za 200 až 300 ms (dřív přes 500 ms) |
| 20× a v konzoli *show all* | 4 ze 4 (3,4 až 5,7 s) |
| 40× | 4 ze 4 po *Continue*, 4 ze 4 po *Continue with less console output* (3,9 až 5,7 s) |

- **Mez 500 ms sedí:** `boards` běžely ve třech oknech naráz a vedle nich testy `core` a sestavení webu, tedy na přetíženém počítači. Běžná deska má k mezi stále daleko, protože se nepočítá jedno dlouhé potvrzení, ale většina času.
- ***Pause* u okna zpomaleného o 300 ms na zprávu** (`generator-slow`): emulátor zastaví do 0,2 s, okno to ukáže střídavě za 0,5 a za 2,1 s. Sestavení z 1.2.1 se chová stejně (tři střídavé běhy), M33 to tedy nezměnil; příčinu jsem nehledal. Měření M32 zachytilo jen kratší hodnotu.
- **Běžné desky nezpomalily** (střídavě s 1.2.1, po dvou bězích, vedle testů `core`): 1 čip 0,303 a 0,329× proti 0,306 a 0,305×, 16 čipů 0,017 a 0,018× proti 0,018 a 0,017×.

## M34: pojistka (2026-12-27)

Skutečná aplikace pod `xvfb` na Ubuntu, `smoke` (čtvrtá část). Čas od zamrznutí po použitelnou aplikaci, z toho 10 s je mez `STUCK_MS`; otázku test potvrdí hned.

| Zkouška | Výsledek |
|---|---|
| nekonečná smyčka v hlavním okně | 11,0 s, deska na stejném čase, konzole stejná |
| nekonečná smyčka v editoru | 11,3 s, neuložená kresba zpátky |
| nekonečná smyčka v emulátoru | 10,8 s, táž deska na čase 0, jde spustit |
| ukončený proces emulátoru | 0,3 s, bez otázky |
| zastavený proces (`SIGSTOP`) | 12,8 s (2 s se čeká na `SIGTERM`) |
| konec aplikace se zamrzlým hlavním oknem | křížkem 0,5 s; *Quit* také skončí |
| sestavený web, smyčka ve Workeru, dvakrát po sobě | otázka za 10,6 a 10,3 s, po restartu 0,3 a 0,4 s |

## M36: schéma v panelu Board (2026-12-29)

`window-load` jako u M32, sestavení před M36 (`f7c4d00`) a po něm střídavě, dva běhy po 10 s.

| Deska | | Rychlost | Zpráv/s | Potvrzení (medián / nejvíc) | *Pause* vidět v okně za |
|---|---|---|---|---|---|
| 16 čipů `lesson_blink`, plná rychlost | před | 0,028× | 27 až 28 | 5 / 72 až 99 ms | 65 až 85 ms |
| | po | 0,027 až 0,028× | 27 až 28 | 5 / 145 až 146 ms | 55 až 57 ms |
| `generator-input` (1 kHz) | před | 0,449 až 0,452× | 28 | 4 / 54 až 57 ms | 159 až 179 ms |
| | po | 0,450 až 0,455× | 28 | 4 / 81 až 89 ms | 16 až 24 ms |

- **Běžné potvrzování se nezměnilo**, fronta je dál nejvýš 1. Nejdelší potvrzení je o 25 až 75 ms delší, nejspíš první vykreslení schématu. Mez otázky z M33 je 500 ms.

## M37: velikost a načtení webu (2026-12-29)

Sestavený web před M37 (`6b92fb6`) a po něm, Chrome bez okna, stránka lekce 1, střídavě po 7 načteních bez mezipaměti.

| | před | po |
|---|---|---|
| Lekce připravená (medián, nejméně až nejvíc) | 126 ms (113 až 131) | 119 ms (113 až 147) |
| Stažená data stránky | 1739 KB | 1767 KB |
| Společný skript `theme` po kompresi gzip | 155 KB | 163 KB |

- **Editor** (`EmulatorPage`, 62 KB před kompresí) se načítá jen se stránkou *Emulator*.
- **ZIP:** vlastní kód 6 KB před kompresí, bez knihovny.

## M38: pásek WS2812 (2026-12-30)

Rychlost emulace (emulovaný / skutečný čas) bez pásku a s ním. Jádro v Node.js, medián 7 běhů střídavě:

| Program | Bez pásku | S páskem | Zpomalení |
|---|---|---|---|
| `ws2812bdemo`, 191 LED | 0,163× | 0,146× | 12 % |
| `dma_gpio_ws2812`, 160 LED | 0,032× | 0,031× | 5 % |
| `ws2812_strip`, 8 LED (ukázka) | 0,359× | 0,352× | 2 % |

Okno aplikace (`window-load leds-off` a `leds`, 191 LED, jeden běh po 8 s):

| | Rychlost | Zpráv/s | Potvrzení (medián / nejvíc) |
|---|---|---|---|
| bez pásku | 0,160× | 25 | 6 / 108 ms |
| s páskem, první verze | 0,092× | 26 | 7 / 184 ms |
| s páskem, po opravě | 0,131× | 26 | 8 / 206 ms |

- **Oprava:** `Board.pinsView` počítal jas (podíl času v 1 za 50 ms) každé součástce, i když ho používá jen LED. U datového vodiče to bylo 21 % času. Teď se počítá jen pro LED.
- **Pomalý je hlavně program:** jádro v něm nikdy nespí a DMA přenáší tisíce slov za snímek.

## M39: sedmisegment a bzučák (2026-12-31)

Jeden pohled okna na stav desky (`Board.pinsView`, 26 až 30× za sekundu), jádro v Node.js, 400 měření po 300 ms času desky:

| Deska | Medián | 95 % |
|---|---|---|
| `spi-oled` (SSD1306) | 0,118 ms | 0,176 ms |
| `i2c-oled` (SSD1306) | 0,073 ms | 0,132 ms |
| `seven-segment` | 0,044 ms | 0,121 ms |
| `seven-segment-4` (přepínání po 1 ms) | 0,107 ms | 0,172 ms |
| `buzzer` | 0,031 ms | 0,072 ms |

Čtyřmístný displej stojí stejně jako displej SSD1306. Průběh každé sítě se čte jednou pro všechny segmenty.

## M41: čekání na I2C (2026-12-31)

Kód před M41 a po něm, střídavě na jinak nezatíženém stroji (Node 22, kalibrovaný model, jeden čip a 24C02):

| | před | po |
|---|---|---|
| hledání adres jako knihovna `Wire` z Arduina, 60 ms času desky | 13,6 s, 511 433 úseků | 0,80 s, 941 úseků |
| hledání všech 112 adres (450 ms) | asi 100 s (přepočet) | 4,6 s (0,098×) |
| `bench:board`, „one chip waiting for the I2C bus“ (`i2c_scan`, 8 ms i s rozběhem V8) | 0,003× | 0,026× |

Ostatní scénáře `bench:board` jsou v rozptylu mezi běhy. Podklad F16 uváděl 3 až 5 minut: odhad vycházel z měření, při kterém běžely čtyři procesy najednou. Deska, kde na jedné sběrnici visí víc čipů s vlastní adresou, se nezrychlila (3 ms času desky asi 57 000 úseků, dřív 62 000).

## M42: sériový monitor (2026-12-31)

Program `serial_echo` (čeká ve smyčce na znak), 1 s času desky, kalibrovaný model, Node 22, tři běhy:

| | doba běhu |
|---|---|
| bez monitoru | 0,97 až 1,09 s |
| s monitorem, nic se neposílá | 0,97 až 1,06 s |
| 115 200 Bd bez přestávky oběma směry (11 500 znaků tam i zpět) | 5,9 až 6,3 s |

Nečinný monitor nic nestojí. Souvislý provoz je pomalý hlavně kvůli úsekům plánovače: každá hrana na lince ukončí úsek (CAUSAL.md, vlastní změny čipu).

Skutečné okno (`window-load serial`, program `serial_flood` píše 115 200 Bd bez přestávky, 15 s): deska běží 0,28× skutečného času, okno potvrzuje v mediánu za 6 ms (nejdéle 119 ms), fronta nejvýš 1, stránka odpovídá do 5 ms. Pro srovnání `blink`: 0,38×, 5 ms, nejdéle 158 ms. K otázce kvůli zahlcení má tak provoz daleko.
