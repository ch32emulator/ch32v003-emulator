# Předání práce (stav po F1, tag `m2`)

Poznámky pro agenta, který pokračuje (F2: M3 printf + základní UI, M4 GPIO a sítě, M5 GDB). Zadání (`ZADANI.md`) zůstává jediným zdrojem pravdy; tohle je jen to, co se z něj nedá vyčíst.

## Kde se pracuje

- **Pracovní kopie je lokální klon `~/ch32v003`, ne repozitář na SMB sdílení** (`/run/user/1000/gvfs/smb-share:server=192.168.1.41,share=vyvoj/ch32v003`). Sdílení (gvfs-fuse) nepodporuje symlinky a hardlinky, takže tam `pnpm install` nefunguje. Na sdílení nic neinstaluj ani nespouštěj.
- Na sdílení má uživatel rozpracovaný `master` ve working tree (neverzované `ZADANI.md`, `faze/`…), proto push do `master` git odmítne. **Kód F1 je tam ve větvi `f1`** (tagy `m0`–`m2` jsou také tam). Další práci pushuj jen na pokyn uživatele (CLAUDE.md) a do větve `f1` (nebo nové), ne do `master`.
- Prostředí (Ubuntu 26.04): Node 22, pnpm 12, `gcc-riscv64-unknown-elf` 14.2 + `libnewlib-dev`, `gdb-multiarch` 17, `llvm` 21 (`llvm-mc` umí `+xwchc`), `xvfb`. Referenční zdroje jsou v `~/refs` (ch32fun na ověřeném commitu, CaiB, QingKe manuál jako `.txt`, TRM a datasheet jako `rm.txt`/`ds.txt`, riscv-arch-test). TRM/datasheet jsou zrcadlo z `github.com/wuxx/nanoCH32V003/doc`.
- Electron pod Linuxem: `EMU_NO_SANDBOX=1` (AppArmor), bez displeje `xvfb-run -a pnpm --filter @ch32v003/desktop smoke`. Firmware do utility procesu: `EMU_ELF=firmware/prebuilt/blink.elf pnpm dev`.

## Pravidla a pasti, na které jsem narazil

- **Horké smyčky CPU jsou generované.** Upravuj `packages/core/src/cpu/dispatch.template.txt`, pak `pnpm gen:dispatch` (vznikne `cpuDispatchFast.ts` a `cpuDispatchCal.ts`). `pnpm check:generated` (součást CI) selže, když jsou soubory neaktuální. `case` štítky musí být literální čísla (test `ops-literals`).
- **V `packages/core/src/timing/` nesmí být číselné konstanty taktů** (test povoluje jen 0, 1, 2, 4). Čísla patří do `tables/ch32v003.timing.json`, konstanty adres do `bus/memmap.ts`, sloty stavu do `cpu/fetchslots.ts`.
- **Výkon:** instrukční model ~50 MIPS, kalibrovaný (výchozí) jen ~20 MIPS, protože výpočet předvýběru běží u každé instrukce. Náměty na zrychlení jsou v `docs/BENCHMARKS.md`. Benchmarky spouštěj přes `scripts/run-bench.mjs` (esbuild); pod Vitestem vychází výkon zhruba poloviční.
- **Čas:** instrukce začíná až po doručení svých slov z předvýběru. Zdržená instrukce se u limitu `runUntil` nespustí, `Cpu.stallStart` říká kdy začne a `cycles` nemusí limit dosáhnout. Řídit se proto návratovým důvodem (`LIMIT`), ne porovnáním `cycles >= limit`. Běh podle času desky dělá `Machine.runUntilNs()` (po změně HCLK přepočítá limit v taktech); `Board.runBatch()` ho používá.
- **Přerušitelné čtení:** periferie může mít `syncCheck(offset, width, bus)`, volané před vedlejšími efekty čtení; vrátí-li true, instrukce se nevykoná a `runUntil` vrátí `NEED_SYNC` (použije M4/M8).
- **GPIO zatím neexistuje:** `blink` při běhu generuje varování `A-008` (nenamapované adresy), je to očekávané do M4. Debug modul má jen úložiště DMDATA0/1 (bez hostitele, ten je M3).
- `.gitignore` ignoruje `*.log`; fixture `packages/core/test/vectors/*.log` a `calibration/*.log` jsou vyjmuté. Prebuilt ELF jsou v `firmware/prebuilt/` (ne přímo `firmware/`), překlad `firmware/build.sh` jen Linux/WSL.
- Testy dostávají `firmware/prebuilt/*.elf` přes `packages/core/test/helpers/machine.ts`; nový firmware přidej do `firmware/build.sh` a commitni `.elf`.
- Po instalaci stahuje Electron binárku `apps/desktop/scripts/ensure-electron.mjs` (postinstall), protože pnpm 12 build skripty závislostí neprovede.

## Odchylky od zadání a otevřené otázky

- Dispatch varianta B (handlery) byla po benchmarku odstraněna (zůstala v gitu na tagu `m1`).
- Navíc oproti zadání: parametr `ctrl.trap` (takty vstupu do synchronní výjimky), předvýběr s hloubkou v kalibrovaném modelu (A-005), assumptions A-029 až A-032.
- **Q-004:** zadání říká `RCC_CFGR0` po resetu `0x20` (8 MHz), TRM V1.3 a datasheet říkají 0 (24 MHz). Implementováno podle zadání, jedna konstanta `RCC_CFGR0_RESET`. Kalibrační firmware při resetu zachytí RCC registry.
- **Q-002:** měření kalibrační etapy 1 na čipu zadavatele zatím neproběhlo, tabulka časování je z publikovaných hodnot a odhadů. Neblokuje.
- Q-001 (`mimpid`), Q-003 (ACT4 testy), Q-005 (doba zachycení PLL) jsou neblokující.
- CI na GitHubu nebylo nikdy spuštěno (repozitář nemá vzdálený server); lokálně vše prošlo, včetně čistého klonu.
