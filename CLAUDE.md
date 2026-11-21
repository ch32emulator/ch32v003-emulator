# CLAUDE.md – Emulátor CH32V003 se simulací desky

## Na začátku každé práce
1. Přečti celé `ZADANI.md` (jediný zdroj pravdy). `ZMENY.md` je jen informativní přehled změn.
2. Zjisti aktuální milník: poslední tag `mN` v gitu → pracuješ na `M(N+1)`. Bez tagu pracuješ na M0.
3. Přečti soubor fáze, do které milník patří (`faze/F1-zaklad.md` … `faze/F7-kalibrace.md`, přehled v ZADANI.md §14). Pozor: od verze 2.4 je F4 = více čipů a automatizace (M8–M10), F5 = periferie (M11–M14).
4. Přečti `docs/PREDANI.md` (kde se pracuje, pasti, odchylky od zadání, stav po poslední fázi).
5. Projdi `docs/QUESTIONS.md`: nezodpovězené otázky blokují části, které na nich závisí. Položky „čeká na ruční ověření zadavatelem“ blokují tag milníku; „čeká na měření zadavatelem“ milník neblokuje (ZADANI.md §5.11.3).

## Pravidla (podrobně v ZADANI.md §0)
- Nejdřív studuj zdroje (§2), pak programuj. Rozpor zdroje se zadáním nahlas, neřeš ho po svém.
- Každé chování HW v kódu má v komentáři odkaz na zdroj (soubor:řádek ch32fun, kapitola manuálu/TRM). Nezdokumentované chování → `docs/ASSUMPTIONS.md` + `core/src/assumptions.ts`.
- Nejasnost → otázka do `docs/QUESTIONS.md` (ID, kontext, možnosti, doporučení) a zastav jen dotčenou část. Nehádej.
- Postupuj po milnících, nepředbíhej. Milník uzavři splněním akceptačních kritérií a tagem `mN`.
- Git: malé commity v angličtině (Conventional Commits), jen se zelenými testy, lintem a typecheckem. Žádný `push`, žádné PR, žádné přepisování historie bez pokynu zadavatele.

## Tvrdá pravidla kódu
- `packages/core`: žádné `node:*` (ani bez prefixu), `electron`, DOM; žádné globály `setImmediate`/`setTimeout`/`performance`/`process`; žádné `Date.now()` / `Math.random()` (náhodnost jen přes bezstavové losování `draw(semínko, zdroj, účel, klíč jevu)`, ZADANI.md §6.8); žádný měnitelný stav na úrovni modulu; celý stav `Machine` a součástek serializovatelný; události plánovače jsou data, ne closures. Smyčku desky a hodiny má řidič desky v utility procesu.
- Horká smyčka CPU: žádné `Map`/objektové slovníky, žádné `BigInt`, `| 0` a `>>> 0` pro 32bit aritmetiku; s časem desky (ns) nepracuje. Převody takty ↔ ns jen v synchronizačních bodech, přesně (celočíselně, ZADANI.md §6.2).
- Pořadí a viditelnost jen přes klíč `(čas_ns, index, pořadí)` a řez (ZADANI.md §6.2), jedna sdílená implementace.
- Dekodér: RV32EC + XW; `rd = x0` není NOP; RVC HINT = NOP.
- Časování CPU: v `timing/` žádné číselné konstanty taktů, čísla jen v tabulce `timing/tables/ch32v003.timing.json`; struktura modelu v kódu. Konstanty periferií z TRM zůstávají v kódu periferie s odkazem na TRM (ZADANI.md §5.11.2). Model nerozšiřuj bez měření a souhlasu zadavatele (§5.11.4).
- Cesty jen přes `node:path` (desktop, gdb). Skripty v `package.json` multiplatformní (Linux + Windows).
- GDB servery naslouchají na `127.0.0.1`.
- UI: Vue 3 `<script setup lang="ts">`, sdílený stav jen v Pinia (setup syntax), MessagePort zapouzdřený, velká data přes `shallowRef`/`markRaw`.

## Příkazy
- `pnpm test` · `pnpm lint` · `pnpm typecheck` · `pnpm dev`
- Firmware: `firmware/build.sh` (Linux/WSL), předpřeložené `.elf` jsou v repu.
- Série a průzkum (od M8): `pnpm emu run …` / `pnpm emu sweep …` (ZADANI.md §6.9).
