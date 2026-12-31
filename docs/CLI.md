# `apps/cli`: série a průzkum kombinací (M8)

Headless běh desky (bez Electronu) pro automatické testy, CI a průzkum, jak spolu spolupracují desítky čipů (ZADANI.md §6.9). Každý běh je jedna deska v jednom vlákně; nezávislé běhy (semínka, kombinace parametrů) běží paralelně ve `worker_threads`.

```bash
pnpm emu run   --board docs/boards/uart-ping.json --seeds 1..100 --until 12ms --expect var:A.g_ok==5 --expect nofault
pnpm emu sweep --board docs/boards/uart-ring.gen.mjs --param n=2,5,10,20 --profile standalone --seeds 1..5 --until 45ms \
               --expect var:c0.g_done==1 --expect var:c0.g_rounds==3 --measure var:c0.g_chips --report out/ring.csv
```

(`pnpm emu` = `node apps/cli/bin/emu.mjs`; launcher přeloží balíček `esbuild`em, když je starší než zdroje. `core` je TypeScript, proto se spouští z přeloženého svazku `apps/cli/dist`.)

## Volby

| Volba | Význam |
|---|---|
| `--board <soubor>` | `board.json` (formát v `BOARD-JSON.md`), nebo **generátor** `gen.mjs` |
| `--param n=2,5,10` | parametr generátoru. `run`: jedna hodnota; `sweep`: seznam, výsledek je **kartézský součin** všech `--param` v pořadí voleb (první se mění nejpomaleji). Číselné řetězce jsou čísla |
| `--sample K` `--sample-seed S` | `sweep`: místo všech kombinací jen `K`, vybraných deterministicky podle semínka (částečný Fisher–Yates nad bezstavovým `draw`); stejné semínko = stejné kombinace |
| `--profile dev\|standalone` | přepíše profil desky (§6.8) |
| `--seeds 1..100` | semínka desky (`5`, `1,4,9`, `1..100`); každé semínko je jeden běh na kombinaci |
| `--until 50ms` | čas desky jednoho běhu (`ns`, `us`, `ms`, `s`; číslo bez jednotky = ms) |
| `--expect <pravidlo>` | pravidlo úspěchu, opakovatelné (níže) |
| `--measure <metrika>` | metrika pro report, opakovatelná |
| `--jobs N` | počet paralelních běhů (výchozí počet jader); `1` = bez vláken |
| `--report f.csv\|f.json` | jeden řádek (objekt) na běh: parametry (`param.*`), semínko, profil, díly čipů (`parts`, M23), výsledek `pass`/`fail`/`error`, důvody, metriky, `emu_ns`, `real_ms` |
| `--fail-dir <adresář>` | artefakty selhání (výchozí `failures/` vedle reportu, jinak `emu-failures/`) |
| `--stop-when-met` | běh skončí, jakmile jsou splněna všechna sledovatelná pravidla (`console`, `var`, `edges ≥`) |
| `--timing-table [čip=]<soubor\|id>` | jiná [tabulka časování](TIMING.md) pro všechny čipy téhož jádra, nebo pro jeden čip; lze opakovat (M24) |

## `emu calibrate` (M24, §5.11.6)

`emu calibrate --part <díl> [--minichlink <cesta>] [--programmer <sériové číslo>] [--runs N] [--stages 1,…,6] [--anonymize-uid] [--out <dir>] [--json]` změří tabulku časování skutečného čipu; `emu calibrate --merge <log…>` spojí protokoly více kusů. Návratový kód 0 platná tabulka, 1 neplatná, 2 chyba příkazu, 3 měření selhalo. Postup: [CALIBRATION.md](CALIBRATION.md).

## Pravidla (`--expect`)

| Pravidlo | Splněno, když |
|---|---|
| `console:<čip>:<text>[@čas]` | text se objevil v konzoli (debug printf) čipu, nejpozději v čase; místo čipu může být sériový monitor (`console:monitor1:text`, M42) |
| `uart:<čip>:<pin>:<baud>:<text>[@čas]` | text byl vyslán na pinu (dekóduje se **z historie sítě**, 8N1, nezávisle na emulovaném USART) |
| `var:<čip>.<symbol><op><číslo>[@čas]` | 32bitová proměnná firmwaru (symbol z ELF) splňuje podmínku v čase (výchozí: na konci); `op` je `== != < <= > >=` |
| `net:<síť>=<0\|1>@<čas>` | úroveň sítě v čase |
| `edges:<síť><op><n>[@čas]` | počet změn úrovně sítě do času |
| `nofault` | žádný čip nevzal synchronní výjimku (illegal, access fault, `ebreak` bez ladění …) ani nezastavil chybou v přísném režimu |
| `nohalt` | deska se nikdy nezastavila (breakpoint, `ebreak`, chyba) |
| `nowatchdogreset` | žádný čip se neresetoval nezávislým (IWDG) ani okenním (WWDG) watchdogem (M14) |
| `noerc` | žádný nález kontroly elektrických pravidel (`ERC-xxx`, [CHIPS.md](CHIPS.md), M20); hlášení vypíše všechny nálezy s vysvětlením |
| `nowarning[:<id>]` | žádné varování (nebo žádné s daným ID) |

Čas `@t` v pravidle je **termín**: běh se v něm zastaví na hranici dávky a hodnoty se vyhodnotí tam. Chyby v pravidle (neznámý čip, symbol, špatný tvar) jsou chyby běhu (`error`), ne tichý úspěch.

## Metriky (`--measure`)

`var:<čip>.<symbol>` hodnota na konci · `edges:<síť>` počet hran · `first:<pravidlo>` čas prvního splnění (rozlišení = dávka, u `console` přesný čas výstupu; −1 = nikdy) · `console-time:<čip>:<text>` přesný čas, kdy se text v konzoli dokončil. Vždy se uvádí `emu_ns` (emulovaný čas) a `real_ms`.

## Generátor `gen.mjs`

Node ESM, výchozí export `(params) => board`; vrací objekt ve formátu `board.json` (cesty k firmwaru relativně k souboru generátoru). Příklad: `docs/boards/uart-ring.gen.mjs` (kruh z `n` čipů, hlava a uzly, volitelný rozptyl HSI `hsiSpread`). **Díl jako parametr (M23):** `docs/boards/mixed-ping.gen.mjs` bere `--param part=CH32V003F4P6,CH32V006F8P7` (díl čipu B; CH32V00x mluví přes USART2), `vddA`, `vddB`; řada přes dva díly dá stejné výsledky při jakémkoli `--jobs`. Výpis a report (`parts`) uvádějí díl každého čipu, např. `A=CH32V003F4P6 B=CH32V006F8P7`. **Neměřený díl (U6, P33 a, 2026-12-22):** u desky s dílem CH32V00x vypíše `emu run`/`sweep` (a `emu calibrate --part`) jednou na stderr `emu: warning: unmeasured chip (…): behaviour and timing come from the datasheet, not from measurement`; stdout, `--json`, reporty a návratový kód se nemění (`apps/cli/src/measured.ts`). Do `core` jde jen výsledná konfigurace jako data. Generátor lze použít i pro varianty zapojení, role čipů, firmware podle role a odchylky hodin.

## Výstup a návratový kód

Souhrn (`PASS` / `FAIL` / `ERROR` na běh, počty), report, a **pro každé selhání** adresář `run<N>-seed<S>/` s `board.json` (semínko, profil a variace jsou v něm; cesty k firmwaru relativní) a `repeat.md` s přesným příkazem k zopakování v CLI a postupem pro UI a GDB (příkaz má cesty s `/` a argumenty v dvojitých uvozovkách, aby šel spustit v bash, PowerShellu i cmd). Návratový kód: `0` všechny běhy prošly, `1` aspoň jedno selhání, `2` chyba příkazové řádky, pravidla nebo desky.

Výsledek série **nezávisí na `--jobs` ani na pořadí dokončení**: běh je čistá funkce svého zadání (deska, semínko, pravidla), výsledky se řadí podle čísla zadání (test `apps/cli/test/cli.test.ts`).

## Semínka, profily a variace

`standalone` (§6.8) zapíná variace: skutečné HSI a LSI každého čipu v rozsahu datasheetu, dobu náběhu PLL, doby mazání a programování flash, rozptyl latencí přerušení a synchronizace vstupů (`tolerance` z tabulky časování) a vzor RAM podle semínka. Co se vylosovalo, je v `repeat.md` a v hlášení každého běhu (`drawn`). Jednotlivé položky jdou vypnout v `board.json` (`"variations": { "items": { "hsi": false } }`).

## `race_demo` a CI

`firmware/race_demo` (souběh přerušení EXTI a hlavní smyčky o jednu proměnnou) selže jen u části semínek: `emu run --board docs/boards/race-demo.json --seeds 1..100 --until 4ms --expect var:chip0.g_done==1 --expect var:chip0.g_lost==0` (asi čtvrtina selže; u každého selhání je `board.json` a příkaz k opakování). CI spouští série `blink`, `debugprintfdemo`, `uartdemo`, `systick_irq` (profil `standalone`) a `uart_ping` (`.github/workflows/ci.yml`, `docs/boards/ci-*.json`).
