# U2A: etapa 4 kalibrace (časování) a rozšíření etapy 3

Společná pravidla, desky a postup s pracovním stromem: [README.md](README.md). Větev `m16-u2a`. **Pracuješ jen s deskou A** (`MINICHLINK_LINKE_SERIAL=7DBE8F06035B`). Začni až po sloučení U1 do `f10` (registr etapy 4, volba `--programmer`).

## Kontext

Model časování je od 2026-12-13 rozšířený podle `docs/ANALYZA-Q024.md` (jevy J1–J5, `docs/TIMING.md` „Rozšíření modelu“). Analýza jmenuje měření, která rozhodnou podrobnosti struktury („Doměřit“), po rozšíření zbylo několik odchylek o 1 takt a v tabulce zůstávají parametry bez měření. Tvým úkolem je **napsat a na desce A změřit** případy, které to doplní. Model ani tabulku neměň.

Čti: `docs/ANALYZA-Q024.md` (celé), `docs/TIMING.md`, `docs/CALIBRATION.md`, `firmware/calibration/` (makra `BLOCK32`, `BLOCK16`, `BLOCK32M` v `cases.S`, měřicí smyčka a výstup v `calibration.c`), `firmware/calibration2/` (vzor pro přerušení: `stage2.S`, `calibration2.c`), `firmware/calibration3/calibration3.c`, `firmware/build.sh`, testy `packages/core/test/calibration*-emulator.test.ts`.

## Metoda (stejná jako etapy 1–3, ZADANI.md §5.11.3)

SysTick na HCLK (`STCLK` = 1), `CNT` před a po sekvenci; sekvence v asembleru; každý blokový případ pro N = 1, 8, 64 opakování a 9 opakování měření (min, medián, max); výpis až po měření; formát `CAL v1 … fw=4.0.0 …` a řádky `CAL <případ> <konfigurace> n=<N> min= med= max=`; konec `CAL.END stage4`. Konfigurace jako v etapě 1 (`48M.ACTLR1`, `24M.ACTLR1`, `24M.ACTLR0`; `.RAM` / `.FLASH`), u případů přerušení `48M.ACTLR1`. Nové případy mají stálá ID ve stylu existujících. Vyhrazené piny (README) nebuď.

## Případy etapy 4 (`firmware/calibration4`, `firmware/prebuilt/calibration4.elf`)

**A. Parametry, které dnes nemají měření** (`source: estimate` v `packages/core/src/timing/tables/ch32v003.timing.json`):
1. 16bitové formy: `SHIFT.C16` (`c.slli`), `UPPER.C16` (`c.lui`), `BRANCH.NT.C16` (`c.beqz` neprovedený), `JALR.C16` (`c.jr` / `c.jalr`, cíl v registru), `LOAD.SRAM.W32.C16` a `STORE.SRAM.W32.C16` už existují.
2. `ecall` / `ebreak` (bez debuggeru `ebreak` zastaví jádro, proto jen `ecall`; vlastní obsluha výjimky ve SRAM i ve flash: `ecall` → obsluha `mret` na `mepc + 4`), aby šlo oddělit `ctrl.trap`, `exec.ecall.c32` a `exec.mret.c32`. Navrhni sekvence tak, aby se dal každý z nich spočítat odečtením (zapiš vzorec do komentáře firmwaru i do svého protokolu nálezů).
3. `fetch.depth`: série k = 1 … 8 32bitových ALU instrukcí ve flash (`LATENCY` 1) hned po skoku, celková doba každé série (ne `u`). Z toho, kolik prvních instrukcí trvá 1 takt, vyjde hloubka předvýběru.
4. Datové přístupy na AHB: čtení a zápis registru RCC (např. zápis stejné hodnoty do `RCC->APB2PCENR`) a FLASH (`FLASH->ACTLR` jen čtení; zápis mění latenci, nezapisovat), šířka 32 bit, kód v RAM i flash: `LOAD.AHB.W32`, `STORE.AHB.W32`.
5. Debug modul: jen čtení `DMDATA1` (`LOAD.DEBUG.W32`). Do `DMDATA0/1` **nezapisuj**: během běhu je čte `minichlink` jako terminál.
6. `wfi` bez usnutí se změřit nedá bezpečně (past zaseknutí, `docs/PROGRAMATOR.md`): **vynech** a v nálezech zdůvodni.

**B. Doměření k analýze Q-024:**
1. J1: skutečný zpětný skok smyčky (`addi` + `bnez` na začátek bloku s k instrukcemi), R, F1, F0; skok na 32bitovou instrukci na adrese 4k + 2 ve flash (cíl zabírá dvě slova), F1 i F0; `fence` následovaný 32bitovou instrukcí na 4k + 2.
2. J2: (a) `sw` do SRAM následovaný 0, 1, 2, 3 ALU instrukcemi, kód v RAM (je zdržení vázané na instrukci, nebo na sběrnici?); (b) totéž pro `lw` z flash, kód ve flash F1; (c) `sw` do SRAM jako první instrukce po skoku, kód ve flash F1; (d) `lw` ze SRAM a `sw` do SRAM s kódem ve flash F0 (kontrola, že `c` = 0 / 1 platí i tam).
3. J3: obsluha přerušení (SW přerušení jako v etapě 2) ve flash, jejíž první instrukce je 32bitová na adrese 4k + 2; tabulka adres s HPE a obsluhou v SRAM; obsluha v SRAM, která začíná `lw` ze SRAM (souběh s fetch obsluhy).
4. J4: spouštěcí zápis do `PFIC_IPSR` následovaný (a) `nop`, (b) `lw` z flash (4 takty), (c) `c.nop`; počet instrukcí provedených před vstupem a doba vstupu. Totéž se spouštěcím zápisem do `EXTI->SWIEVR` (linka bez pinu). Rozhodne, jestli je zpoždění v taktech, nebo v instrukcích.

**C. Zbytkové odchylky po rozšíření J1–J5** (model je od 2026-12-13 upravený; `docs/TIMING.md` „Rozšíření modelu“, seznam v `packages/core/test/calibration-chip.test.ts`). Všechny jsou konstantní o 1 takt na celý případ; navrhni sekvence, které je oddělí:
1. přechod z kódu v SRAM zpět do flash podle poslední instrukce bloku (ALU, `lw` ze SRAM, `lw` z flash, `lw` / `sw` SysTick, `sw` do SRAM, `lw` GPIO) a zvlášť skok z flash do SRAM (dnes `fetch.sram.enter` = 2 přičtený skoku `jalr`); blok s 8 komprimovanými ALU začínající na 4k a na 4k + 2,
2. cíl skoku: 32bitová instrukce na 4k + 2 ve flash při `LATENCY` 1 a 0 (dnes čip o takt pomalejší při `LATENCY` 1),
3. série `c.lw` z flash ve flash při `LATENCY` 1, N = 1, 2, 3, 4, 8 (dnes od N = 8 o takt víc),
4. návrat z obsluhy v SRAM s HPE (`IRQ.RET.DIRECT.RAM.HPE`: čip 18, model 19) s různým obsahem obsluhy (jen `mret`; `sw` + `mret`),
5. DMA: doba od zápisu `EN` kanálu do prvního přenosu (čip o 14 taktů pomalejší než model) zvlášť od doby od posledního přenosu do `TCIF`; mem → mem i periferie → paměť.

## Rozšíření etapy 3 (`firmware/calibration3`, verze 3.1.0)

J5: smyčka CPU vedle běžícího přenosu SRAM → SRAM (stejně jako `DMA.STALL.ON`), ale (a) smyčka ALU v **SRAM**, (b) smyčka ve flash se čtením ze SRAM (`lw`), (c) smyčka ve flash se zápisem do SRAM (`sw`), (d) smyčka ve flash se čtením GPIO. ID `DMA.STALL.SRAM.ALU`, `.SRAM.LOAD`, `.SRAM.STORE`, `.APB.LOAD`, vždy s dvojicí OFF/ON. Stávající případy etapy 3 zůstanou beze změny, aby byla měření srovnatelná. Pokud se nevejde do flash, udělej z doplňku část etapy 4 a napiš to.

## Emulátor

Firmware musí běžet i v emulátoru (regresní test, §5.11.3): přidej `packages/core/test/calibration4-emulator.test.ts` podle vzoru `calibration3-emulator.test.ts` s předpovědí `packages/core/test/vectors/emulator-protocol4.log` (vygenerovanou **dnešním** modelem; neshoda s čipem je očekávaná) a aktualizuj předpověď etapy 3. Když emulátor na novém firmwaru spadne nebo se zasekne, model neopravuj: zapiš nález a případ v testu vynech s odkazem na nález.

## Měření

Na desce A: `pnpm emu calibrate --part CH32V003F4P6 --programmer 7DBE8F06035B --stages 3,4 --runs 2 --out calibration/2026-12-13`. Ladění firmwaru přes `minichlink -w … flash -b` a `-T` (README, `docs/PROGRAMATOR.md`). Commituj protokoly i firmware.

## Hotovo, když

- `calibration4.elf` a `calibration3.elf` 3.1.0 jsou v `firmware/prebuilt`, `firmware/build.sh calibration4` je postaví, regresní testy v emulátoru zelené, `pnpm test`, `lint`, `typecheck` zelené,
- dva běhy etap 3 a 4 na desce A jsou v `calibration/2026-12-13/`,
- `docs/CALIBRATION.md` popisuje etapu 4 a nové případy etapy 3; `docs/TIMING.md` u každého parametru ze seznamu A uvádí ID měření, ze kterých se dá spočítat (vzorec),
- `docs/ukoly/U2A-nalezy.md` obsahuje pro každý případ ze seznamů B a C čip × emulátor a co z toho plyne pro jevy J1–J5 (bez úpravy modelu), plus otázky.
