# CLAUDE.md – Emulátor CH32V003 se simulací desky

## Na začátku každé práce
1. Přečti celé `ZADANI.md` (jediný zdroj pravdy), včetně §1.1 Cílový stav a §1.2 Invarianty. `ZMENY.md` je jen informativní přehled změn.
2. Zjisti aktuální milník podle ZADANI.md §14: první milník v pořadí M0 … M15, M17 … M24 bez tagu `mN`. **M16 (F7) čeká na hardware zadavatele** a zařadí se, až zadavatel dodá protokoly; tagy proto nejsou souvislé.
3. Přečti soubor fáze, do které milník patří (`faze/F1-zaklad.md` … `faze/F10-ch32v00x.md`, přehled v ZADANI.md §14): F8 nápověda (M17–M18), F9 časová osa a popis čipu (M19–M20), F10 rodina CH32V00x (M21–M24). Každý soubor fáze má oddíl „Na co myslet kvůli dalším fázím“.
4. Přečti `docs/PREDANI.md` (kde se pracuje, pasti, odchylky od zadání, stav po poslední fázi).
5. Projdi `docs/QUESTIONS.md`: nezodpovězené otázky blokují části, které na nich závisí. Položky „čeká na ruční ověření zadavatelem“ blokují tag milníku; „čeká na měření zadavatelem“ milník neblokuje (ZADANI.md §5.11.3).

## Pravidla (podrobně v ZADANI.md §0)
- Nejdřív studuj zdroje (§2), pak programuj. Rozpor zdroje se zadáním nahlas, neřeš ho po svém.
- Každé chování HW v kódu má v komentáři odkaz na zdroj (soubor:řádek ch32fun, kapitola manuálu/TRM). Nezdokumentované chování → `docs/ASSUMPTIONS.md` + `core/src/assumptions.ts`.
- Nejasnost → otázka do `docs/QUESTIONS.md` (ID, kontext, možnosti, doporučení) a zastav jen dotčenou část. Nehádej.
- Postupuj po milnících, nepředbíhej. Milník uzavři splněním akceptačních kritérií a tagem `mN`.
- Git: malé commity v angličtině (Conventional Commits). Žádný `push`, žádné PR, žádné přepisování historie bez pokynu zadavatele.
- Co spustit před commitem (rozhodnutí zadavatele 2026-12-14, upraveno 2026-12-26 a 2026-12-31):
  - jen dokumentace (`docs/`, `*.md` mimo web nápovědy `apps/docs`): nic;
  - během práce: testy dotčené oblasti;
  - commit, který mění kód: `pnpm lint`, `pnpm typecheck` a testy jen těch oblastí, kterých se změna týká: změněný balíček nebo aplikace a ti, kdo změněný kód používají. Celá sada `core` (desítky minut) jen při zásahu do procesoru, časování, periferií, sběrnice, sítí, snímků nebo plánovače (i `components/cluster.ts`). Když se v `core` mění jen součástky (modely, katalog, kontrola zapojení, stav pro okno), stačí testy, které je používají;
  - sloučení do hlavní větve a přenos na sdílení: všechno (`pnpm test`, `pnpm lint`, `pnpm typecheck`).

## Tvrdá pravidla kódu
- `packages/core`: žádné `node:*` (ani bez prefixu), `electron`, DOM; žádné globály `setImmediate`/`setTimeout`/`performance`/`process`; žádné `Date.now()` / `Math.random()` (náhodnost jen přes bezstavové losování `draw(semínko, zdroj, účel, klíč jevu)`, ZADANI.md §6.8); žádný měnitelný stav na úrovni modulu; celý stav `Machine` a součástek serializovatelný; události plánovače jsou data, ne closures. Smyčku desky a hodiny má řidič desky v utility procesu.
- Horká smyčka CPU: žádné `Map`/objektové slovníky, žádné `BigInt`, `| 0` a `>>> 0` pro 32bit aritmetiku; s časem desky (ns) nepracuje. Převody takty ↔ ns jen v synchronizačních bodech, přesně (celočíselně, ZADANI.md §6.2).
- Pořadí a viditelnost jen přes klíč `(čas_ns, index, pořadí)` a řez (ZADANI.md §6.2), jedna sdílená implementace.
- Dekodér: RV32EC + XW (V2A), od M21 i Zmmul pro V2C podle popisu čipu; `rd = x0` není NOP; RVC HINT = NOP.
- Žádné nové konstanty konkrétního čipu (paměť, báze, piny, přerušení) mimo popis čipu `core/src/chips/` (od M20; do té doby jen v `bus/memmap.ts` nebo v periferii s odkazem). Nic nepředpokládá jediný typ čipu na desce (ZADANI.md §1.2).
- Stav periferií a součástek kompaktně v typovaných polích; kontrolní bod nikdy jako řetěz rozdílů (ZADANI.md §7.1).
- Časování CPU: v `timing/` žádné číselné konstanty taktů, čísla jen v tabulkách `timing/tables/*.timing.json` (výběr podle dílu, ZADANI.md §5.11.6); struktura modelu v kódu. Konstanty periferií z TRM zůstávají v kódu periferie s odkazem na TRM (ZADANI.md §5.11.2). Model nerozšiřuj bez měření a souhlasu zadavatele (§5.11.4).
- Cesty jen přes `node:path` (desktop, gdb). Skripty v `package.json` multiplatformní (Linux + Windows).
- GDB servery naslouchají na `127.0.0.1`.
- UI: Vue 3 `<script setup lang="ts">`, sdílený stav jen v Pinia (setup syntax), MessagePort zapouzdřený, velká data přes `shallowRef`/`markRaw`. Prvky, na které odkazují lekce, mají stálou kotvu `data-tour` (ZADANI.md §12.1).
- Texty pro uživatele (UI, lekce, web dokumentace) anglicky a na jednom místě kvůli překladu; `docs/` pro zadavatele česky.

## Příkazy
- `pnpm test` · `pnpm lint` · `pnpm typecheck` · `pnpm dev`
- Firmware: `firmware/build.sh` (Linux/WSL), předpřeložené `.elf` jsou v repu.
- Série a průzkum (od M8): `pnpm emu run …` / `pnpm emu sweep …` (ZADANI.md §6.9); kalibrace uživatelem (od M24): `pnpm emu calibrate …`.
