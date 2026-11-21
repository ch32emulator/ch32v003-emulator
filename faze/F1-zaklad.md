# Fáze F1: Základ (M0 – M2)

> Zdroj pravdy je `ZADANI.md`. Tento soubor říká **co a v jakém pořadí** udělat a **kdy je milník hotový**. Odkazy `§x.y` míří do `ZADANI.md`.
> Před začátkem fáze si přečti celé `ZADANI.md`.

**Cíl fáze:** funkční monorepo s CI, jádro CPU RV32EC + XW a jeden čip CH32V003, který v headless testu nastartuje firmware z ch32fun až do `main` a projde `SystemInit`. Už teď navržený pro víc instancí, serializovatelný stav, časovou základnu desky a vyměnitelný model časování, aby fáze F4–F6 nevyžadovaly přepis jádra. Kalibrační firmware (etapa 1) vzniká hned v M1, aby zadavatel mohl změřit čip dřív, než se model časování navrhne (§5.11).

---

## M0: Kostra

**Studuj:** §3, §3.1, §3.2, §4.

**Úkoly:**
- pnpm monorepo (`packages/core`, `packages/gdb`, `apps/desktop`), TS `strict`, `forceConsistentCasingInFileNames`.
- ESLint: zákaz importů `node:*` (i bez prefixu), `electron` a DOM v `core` (`no-restricted-imports`) a zákaz globálů `setImmediate`, `setTimeout`, `setInterval`, `performance`, `process`, `window`, `document` (`no-restricted-globals`); `tsconfig` pro `core` bez typů Node a bez `lib: dom`.
- Vitest ve všech balíčcích, kořenové skripty `pnpm test`, `pnpm lint`, `pnpm typecheck`, `pnpm dev` (multiplatformní, §3.1 bod 4).
- `electron-vite`, Vue 3 + Pinia (setup syntax). Electron okno, spuštění `utilityProcess`, předání `MessagePort`, ping/pong renderer ↔ utility zapouzdřený v jednom storu/modulu.
- Typy `EmuCommand` / `EmuEvent` v `core` (zatím jen ping/pong), připravené na `chipId` (§4).
- `.gitignore`, `.gitattributes`, `.editorconfig` (§3.1 bod 2).
- Kostra `docs/`: `ASSUMPTIONS.md` (prázdná šablona záznamu), `QUESTIONS.md`, `BENCHMARKS.md`, `EXAMPLES.md` (§8.7, zatím prázdná tabulka).
- GitHub Actions: matice `ubuntu-latest` + `windows-latest` (lint, typecheck, testy).
- `README.md`: postup zprovoznění na Ubuntu (Node LTS, pnpm, RISC-V toolchain, GDB) a stručně na Windows.
- Korektní ukončení utility procesu při zavření okna (§3.1 bod 7).

**Hotovo, když:**
- `pnpm test` a `pnpm dev` fungují na Ubuntu,
- ping/pong je viditelný v UI,
- CI je zelené na Ubuntu i Windows,
- ESLint selže, když se do `core` přidá import z `node:fs` nebo volání `setImmediate` (ověř testem nebo ukázkou v CI).

Tag `m0`.

---

## M1: Jádro CPU a kalibrační firmware (etapa 1)

**Studuj:** §5.2, §5.5 – §5.11 (zejména §5.11.3); RISC-V Unprivileged ISA (RV32E, C, HINT kódování) a Privileged ISA (Zicsr pravidla); QingKe V2 Processor Manual (CSR, výjimky); LLVM `RISCVInstrInfoXwch.td` (XW, §2.1). Ověř všechny hodnoty v tabulce CSR (§5.8) proti manuálu.

**Úkoly:**
- Stav CPU (§5.5) jako součást instance, **bez stavu na úrovni modulu** (§5.2 bod 6). `rd = x0` neplatí jako NOP (§5.5).
- Dekodér včetně rozbalení RVC a **XW** (§5.6), HINT kódování jako NOP, nelegální kódování → výjimka 2.
- Cache dekódovaných instrukcí (flash 8192 / SRAM 1024 položek) se zneplatňováním podle §5.6 (jednotkové testy nad RAM).
- Vykonávání RV32EC, obě varianty dispatch A/B, benchmark, výběr vítěze (§5.7).
- CSR včetně pravidel přístupu (§5.8), `trap()`, `mret`, `wfi` (zatím bez periferií) (§5.9, §5.10).
- **Rozhraní `TimingModel`** (§5.11.1), instrukční model, formát a schéma **tabulky parametrů časování** (§5.11.2) a prvky kalibrovaného modelu, které nezávisí na sběrnici: vykonání podle třídy operace a skoky (§5.11.1 body 1 a 3).
- Lokální plánovač: min-halda, **události jako data** (§5.2 bod 3).
- `saveState()` / `loadState()` pro CPU a plánovač (příprava na §5.2 bod 7).
- `assumptions.ts` s deduplikací varování (§11) + záznamy A-001 – A-007, A-021 – A-023 v `docs/ASSUMPTIONS.md`.
- **Kalibrační firmware, etapa 1** (§5.11.3): `firmware/calibration` s případy etapy 1 a částí `hwcheck`, `firmware/build.sh` (+ Windows ekvivalent nebo označení „jen Linux/WSL“), předpřeložený `calibration.elf`, `docs/CALIBRATION.md` (postup zadavatele). Do `docs/QUESTIONS.md` zapiš „čeká na měření zadavatelem (etapa 1)“. V emulátoru firmware poběží až s printf (M3); teď ověř překlad a disassembly měřených sekvencí (zarovnání, žádné zásahy překladače).
- Testy shody: zjisti proveditelnost `riscv-arch-test` / `riscv-tests` pro RV32E, jinak vlastní sada (§13). XW proti testovacím vektorům z `llvm-mc`/`llvm-objdump` (uložené v testu).

**Hotovo, když:**
- projdou jednotkové testy všech instrukcí včetně C, XW, HINT a krajních případů (§13),
- projdou testy shody (nebo náhradní sada se zdůvodněním v `docs/`),
- `BENCHMARKS.md` obsahuje výsledek obou variant dispatch a zdůvodnění volby,
- test: dvě instance CPU s různým programem se neovlivňují,
- test: save/load stavu CPU uprostřed programu → pokračování dá identický výsledek,
- test: `csrr` read-only CSR v přísném režimu nevyvolá výjimku, `csrw marchid` ano; zápis do `misa` se ignoruje,
- test: tabulka časování projde validací schématu; neznámý nebo chybějící parametr je chyba,
- test „jen data“ nad prvky z M1: upravená kopie tabulky změní takty bez změny kódu,
- `calibration.elf` (etapa 1) je přeložený v repu a `docs/CALIBRATION.md` popisuje měření tak, aby ho zadavatel zvládl bez dalších dotazů.

Tag `m1`.

---

## M2: Sběrnice, loader, start firmwaru, čas, deska s jedním čipem, snímky

**Studuj:** §5.3, §5.4, §5.12, §6.1, §6.2, §6.6, §7.1, §8.1 (RCC, FLASH, SysTick, PFIC), §9 (bez DWARF); `ch32fun.c` (handle_reset, SystemInit), `ch32fun.ld`, `ch32v003hw.h`; TRM (RCC reset hodnoty). Ověř adresy a bity proti TRM a manuálu.

**Úkoly:**
- Paměťová mapa, rychlá cesta flash/RAM, dispatch periferií s 8/16/32bit přístupy a `peek`, watch háček (§5.3, §5.4).
- **Přerušitelné čtení periferie** (§5.4 poslední bod): mechanismus navrhni teď (periferie zjistí potřebu synchronizace před vedlejšími efekty). Fáze F2 a F4 ho použijí, F1 ho jen otestuje umělou periferií. Rychlá cesta nesmí zpomalit (změř).
- ELF loader: PT_LOAD podle `p_paddr`, `.symtab`, kontrola `e_machine`/`e_flags`, čtení `.riscv.attributes` (§9).
- **Kalibrovaný model časování:** fetch (oblasti, `FLASH->ACTLR`, předvýběr, zarovnání) a datové přístupy podle oblasti (§5.11.1 body 2 a 4); stav modelu jako součást `saveState`. **Import měření** `scripts/calibration-import.mjs` (§5.11.3). **Tabulka** podle §5.11.2: z protokolu etapy 1, pokud ho zadavatel dodal (přes import), jinak ze zveřejněných hodnot a zdůvodněných odhadů. Když měření ukáže jev, který struktura nevyjádří, postupuj podle §5.11.4 (zastav se a předlož analýzu). `docs/TIMING.md`: struktura modelu, význam parametrů, vzorce odvození z měření. Kalibrovaný model je výchozí, instrukční volitelný.
- RCC (minimum + reset hodnoty: HCLK 8 MHz po resetu), FLASH registry (uložení, předání `TimingModel`), SysTick, PFIC (základ bez VTF a vnořování, reset přes `CFGR` s klíčem i `SCTLR` bit 31) (§8.1). Všechny periferie se `saveState`/`loadState`.
- `Machine.runUntil(limitCycle)` s návratovým důvodem (§5.12).
- **Časová základna** (§6.2): čas desky v nanosekundách, přesný převod takty ↔ ns po úsecích (`timeOf`, `firstCycleAtOrAfter`; `BigInt` nebo celočíselný rozklad, rozhodni benchmarkem), nový úsek při změně HCLK, srozumitelné zastavení při překročení rozsahu, konfigurovatelná skutečná frekvence HSI/HSE v celých Hz.
- **`Board` s jedním čipem** (§6.1, §6.6): `Board.runBatch()` v `core` (dávka 1 ms času desky, hranice dávky jako řez). **Řidič desky** (smyčka, `setImmediate`, reálný čas / maximální rychlost) v utility procesu `apps/desktop`, ne v `core`. API `Board` počítá s N čipy a se součástkami.
- **Bezstavové losování se semínkem** a **vzor RAM a registrů po zapnutí** (`ramInit`: `zero` / `fill` / `random`) podle §6.8; reset čipu RAM zachová (A-027). Doby náběhu PLL a HSE v hodinové konfiguraci čipu s hodnotou z datasheetu (§6.1, §8.1).
- **Snímky čipu** (§7.1): `Machine.saveState()` / `loadState()` přes celý stav, čítač generací flash, zneplatnění cache při obnově (§5.6).
- Firmware: předpřeložený `examples/blink` z ch32fun na ověřeném commitu (§2.1) přes `firmware/build.sh` z M1.
- Záznam A-008 do `ASSUMPTIONS.md`; A-013 (rozlišení a zaokrouhlení času) založ jako návrh.

**Hotovo, když:**
- headless test s ELF `examples/blink` dosáhne `main`, projde voláním `SystemInit` (návrat do `main`, PC na instrukci za voláním) a dosáhne smyčky `while(1)` (symboly a adresy z ELF; pořadí: `handle_reset` → `main` → `SystemInit`),
- test: frekvence HCLK je po resetu 8 MHz, po `SystemInit` 48 MHz a převod takty → čas desky je spojitý a monotónní přes všechny změny frekvence,
- vlastnostní test převodu: `timeOf(firstCycleAtOrAfter(t)) ≥ t` a `timeOf(firstCycleAtOrAfter(t) − 1) < t` pro náhodné frekvence a časy, shoda s referencí v `BigInt` (jen v testu), i blízko horní meze rozsahu (překročení = srozumitelné zastavení),
- test: dvě instance `Machine` s různým firmwarem v jednom procesu se neovlivňují (§5.2 bod 6),
- test snímku: běh do náhodného bodu → snímek → pokračování X taktů = obnova snímku → pokračování X taktů (identický stav CPU, RAM, periferií i fronty plánovače),
- test determinismu: dva běhy blink = identický stav po stejném počtu taktů,
- test: `Board.runBatch()` běží v testu bez řidiče desky (headless) a výsledek nezávisí na délce dávky,
- benchmark rychlé cesty s přerušitelným čtením zapsaný v `BENCHMARKS.md`,
- test „jen data“ (§5.11.2): upravená kopie tabulky změní takty blink smyčky bez změny kódu; kalibrovaný model reprodukuje protokol etapy 1, pokud ho zadavatel dodal (shodné případy přesně podle mediánu), jinak zveřejněné hodnoty z §5.11.2 (1 takt na komprimovanou ALU instrukci, 8 taktů na 5 a 16 taktů na 9 nekomprimovaných v sérii při 48 MHz z flash), případně je odchylka zdůvodněná v `docs/TIMING.md` (měření CaiB probíhalo přes přepínání pinů, počáteční stav předvýběru není známý),
- benchmark instrukčního a kalibrovaného modelu v `BENCHMARKS.md`,
- test: `ramInit = random` se stejným semínkem dá identický obsah RAM, s jiným semínkem jiný; SYSRESET obsah RAM zachová; `blink` funguje se všemi třemi vzory,
- test: `SystemInit` čeká na `PLLRDY` po dobu náběhu z hodinové konfigurace (ne okamžitě),
- test: `scripts/calibration-import.mjs` zpracuje ručně napsaný vzorový protokol a odvodí očekávané parametry.

Tag `m2`.
