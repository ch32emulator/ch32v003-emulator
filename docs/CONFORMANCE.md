# Testy shody jádra CPU (RV32EC + XW)

ZADANI.md §13 žádá zjistit, zda jde přeložit `riscv-arch-test` nebo `riscv-tests` pro RV32E, jinak nahradit vlastní sadou a výsledek zapsat. Stav k M1:

## Zjištění

| Sada | Proveditelnost |
|---|---|
| `riscv-tests` (`isa/rv32ui`, …) | **Nelze přímo:** testy používají registry x16–x31 (makra `TESTNUM`/`gp`/`x31`…) a v repozitáři nejsou varianty RV32E. |
| `riscv-arch-test` (ACT4, commit `12f451d`) | Má `tests/rv32e/{E,Zca,Zcb,M,Zba,…}` (např. `E-add-00.S`). Generuje samokontrolní ELF přes framework (Make + Python/uv, **Ruby + riscv-unified-db**, **Sail model** pro očekávané hodnoty) a vyžaduje vlastní konfiguraci DUT (`rvmodel_macros.h`, linker script, UDB YAML). Pro tento projekt (instalace bez kompilátoru C/C++, CI na Windows) je to neúměrné; jednorázové vygenerování ELF a jejich pozdější spuštění v emulátoru je možné (Q-003). |

## Použitá vlastní sada (s nezávislými orákuly)

| Co | Jak | Orákulum |
|---|---|---|
| Dekódování všech 32bitových instrukcí RV32E + Zicsr, hranice imm | `packages/core/test/decoder.test.ts` + `vectors/decoder.json` (66 instrukcí) | **GNU as 2.4x** (`riscv64-unknown-elf-as -march=rv32ec_zicsr`) |
| Rozbalení RVC (47 forem) | vektory „komprimovaná = rozbalená“: obě formy přeloží GNU as, dekodér musí dát totéž | GNU as |
| RVC HINT = NOP (11 kódování) | vektory | GNU as |
| XW (24 kódování, 8 instrukcí) | vektory z `llvm-mc -mattr=+xwchc` (LLVM 21) + rozbalená forma z GNU as | **llvm-mc** |
| Rezervovaná a nelegální kódování (registry ≥ 16, M/A/F/D, `fence.i`, `shamt[5]`, rezervované RVC) | `decoder.test.ts` | pravidla v ZADANI.md §5.6 |
| Sémantika ALU (rr, imm, posuny) | `cpu-alu.test.ts`: 13 × 13 krajních hodnot na instrukci | **BigInt** (nezávislá aritmetika) |
| Větvení, `jal/jalr`, RVC program | `cpu-branch.test.ts` | pravdivostní tabulky |
| Load/store, rozšíření znaménka, nezarovnání, `rd = x0` | `cpu-mem.test.ts` | ruční výpočet |
| CSR pravidla (`csrr`, `csrw marchid`, `misa` WARL, …) | `cpu-csr.test.ts` | ZADANI.md §5.8 |
| Výjimky, `mret`, přerušení, `wfi`, breakpointy | `cpu-trap.test.ts` | manuál QingKe kap. 2 |
| Obě varianty dispatch dávají totéž | `dispatch-variants.test.ts`: 430 náhodných programů (včetně výjimek) | varianta A × varianta B |
| Překladač → emulátor | **od M2/M3:** `calibration.elf` a ch32fun příklady | GCC |
| Doplněk: ověření na čipu | `firmware/calibration` část `HWCHECK` (A-001 … A-023, A-029) | **skutečný čip** (měří zadavatel) |

Další kroky (nepovinné, Q-003): jednorázově vygenerovat ELF z ACT4 `tests/rv32e/E` + `Zca` a spouštět je v emulátoru.
