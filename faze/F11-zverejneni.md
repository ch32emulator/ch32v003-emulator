# Fáze F11: Zveřejnění (M25–M27)

> Zdroj pravdy je `ZADANI.md`. **Stav: schváleno 2026-12-23** (M26 v provozu, M27 vydané 2026-12-24 jako 1.1.0; M25 splněné 2026-12-24 ve větvi `m25`, na sloučení do `main` a tag čeká slovo zadavatele). Podklady: `docs/NAVRH-PO-F10.md`.

**Cíl fáze:** kdokoli emulátor najde, vyzkouší v prohlížeči a nainstaluje bez Node.js a pnpm.

**Rozhodnutí zadavatele (2026-12-23):** veřejný repozitář `ch32emulator/ch32v003-emulator`, licence MIT (`Copyright (c) 2026 ch32emulator`), instalátor pro Windows bez podpisu. V repozitáři i na webu musí být jasně vidět, že jde o **neoficiální** emulátor **vytvořený pomocí AI Claude**.

**Pravidla:** `push`, vydání (release) a změny nastavení repozitáře jen na pokyn zadavatele (§0). Do repozitáře se nesmí dostat soukromý e-mail zadavatele: commity mají adresu `noreply` GitHubu.

---

## M25: GitHub, licence a CI

**Úkoly:**
- Historie s adresou `noreply` v nové pracovní kopii; dosavadní repozitář a sdílení zůstanou beze změny jako archiv. Hashe zmíněné v dokumentech převést podle mapy.
- `LICENSE`, anglické `README.md` s upozorněním (neoficiální, AI), `license` v `package.json`, licence převzatých částí.
- Repozitář: popis a témata (`ch32v003`, `emulator`, `risc-v`), hlášení chyb se šablonou, krátké `CONTRIBUTING.md` anglicky.
- CI (`.github/workflows/ci.yml`) na Ubuntu a Windows. Testy `core` trvají asi 35 minut: rozdělit je na části, které běží souběžně, žádný test nevynechat.

**Hotovo, když:** CI je zelené na obou systémech, `git clone` + `pnpm install` + `pnpm dev` funguje podle `README.md` na čistém počítači a v celé zveřejněné historii není soukromá adresa.

**Stav 2026-12-24 (větev `m25`):**
- Témata repozitáře nastavená: `ch32v003`, `emulator`, `risc-v`, `wch`, `microcontroller`, `simulator`, `gdb`, `ch32fun`.
- Formuláře pro hlášení chyby a pro návrh nebo dotaz (`.github/ISSUE_TEMPLATE/`), GitHub je přečetl bez chyby; nabízet je začne až po sloučení do `main`. `CONTRIBUTING.md` je odkázaný z `README.md`.
- CI rozdělené: testy `core` ve třech souběžných částech, ostatní kontroly zvlášť. Běh 51532565230 zelený na Ubuntu i Windows za 12 minut (dřív 29). Soubory i počty testů jsou v každém souboru stejné jako v nerozděleném běhu 51414843248: `core` 105 souborů a 1611 testů, celkem 142 souborů. Dolní mez určuje jediný test `twoboard-i2c-chip.test.ts`.
- Čerstvý `git clone`, `pnpm install` a `pnpm dev` podle `README.md`: okno se otevře a připojí k emulátoru, vyzkoušeno na Ubuntu pod `xvfb`. Na vývojovém počítači, ne na čistém; na čistých strojích se v CI instaluje, testuje a na Ubuntu spouští sestavená aplikace.
- Historie: autoři, commiteři i tagy mají jen adresu `noreply`; ve zprávách, názvech souborů a obsahu všech verzí souborů soukromý e-mail není.

## M26: Web s emulátorem

**Úkoly:**
- GitHub Pages z `apps/docs` (`DOCS_BASE=/ch32v003-emulator/`), sestavení a nasazení vlastním workflow (`.github/workflows/pages.yml`) po každém nahrání do `main`, po testech a sestavení webu (na dlouhé testy `core` nečeká).
- Úvodní stránka vede rovnou k emulátoru. Návod, jak otevřít vlastní ELF v prohlížeči; program zůstane v počítači uživatele a nikam se neodesílá (ověřit).
- Upozornění (neoficiální, AI) na úvodní stránce i v patičce.

**Hotovo, když:** web běží na veřejné adrese ve Firefoxu a Chromu, spustí lekci i vlastní ELF a odkazy fungují i s předponou adresy.

## M27: Balení aplikace

**Úkoly:**
- `electron-builder`: AppImage a instalátor NSIS, každý na vlastním stroji v CI (§3.1), web nápovědy uvnitř. Vydání na GitHubu z tagu, s kontrolními součty.
- Licence knihoven třetích stran přibalit.
- **Projekty pro VS Code zůstanou jedny** (rozhodnutí zadavatele 2026-12-23), žádné klony: ZIP pro uživatele aplikace z nich vyrobí CI při vydání a liší se jen nastavením. V repozitáři fungují dál jako dosud.
- Aplikace dostane příkaz (např. `ch32v003-emulator --board board.json`), který dělá totéž co `scripts/emulator.mjs`: neběží-li, spustí ji s deskou a počká na port; běží-li, nahraje nové sestavení. Bez Node.js a pnpm. `launch.json` se nemění.
- Nejdřív prototyp: spouštění příkazem z úlohy VS Code na Windows, na Linuxu cesta k AppImage a balíček `.deb`.
- Návod: co Windows ukáže u nepodepsaného instalátoru a jak ověřit kontrolní součet; sandbox na Ubuntu.
- Verze aplikace viditelná v okně; první vydání s instalátorem je `1.1.0`.

**Hotovo, když:** na počítači bez vývojových nástrojů jde aplikaci nainstalovat, projít lekci 1 a z projektu `develop` se spustí F5. Ruční ověření zadavatelem na Windows a Ubuntu (`docs/QUESTIONS.md`).
