# Web dokumentace a živý emulátor (`apps/docs`, M18)

ZADANI.md §12.2. Web v angličtině pro uživatele (VitePress 1.6.4), sestavený do statických souborů. Součástí je **živý emulátor**: skutečný `core` ve Web Workeru. Tentýž sestavený web je přibalený do aplikace (Help → Documentation, `?` u panelů) a funguje offline. Nic se nezveřejňuje (hosting určí zadavatel).

## Příkazy

| příkaz | co dělá |
|---|---|
| `pnpm --filter @ch32v003/docs dev` | vývojový server (nejdřív `gen`) |
| `pnpm --filter @ch32v003/docs build` | `gen` + `vitepress build` do `apps/docs/.vitepress/dist`; **mrtvý odkaz je chyba sestavení** (`ignoreDeadLinks: false`) |
| `pnpm --filter @ch32v003/docs preview` | prohlížení sestaveného webu (port 4173) |
| `pnpm --filter @ch32v003/docs gen` | `scripts/gen-assets.mjs` + `scripts/gen-outputs.mjs` (viz níže) |
| `pnpm --filter @ch32v003/docs test` | testy (Worker = `core`, stránky) |

`DOCS_BASE=/cesta/ pnpm --filter @ch32v003/docs build` nastaví `base` (výchozí `/`). Skripty jsou Node (Linux i Windows).

## Stránky

`index.md` (úvodní), `getting-started.md`, `concepts/*` (deska a sítě, čas desky a řez, kontrolní body a ladění pozpátku, profily a semínka, modely časování), `guides/*` (VS Code, PlatformIO, `emu run` / `emu sweep`), `reference/*` (`board.json`, CLI, GDB a `monitor`, formát lekcí, **panely okna**), `lessons/` (seznam a **dynamická trasa `lessons/[id]`**: jedna stránka na každý `apps/desktop/lessons/<id>/lesson.json`, `[id].paths.ts`). Kalibrace uživateli (M24) přibude jako návod. Od U5 (2026-12-22) navíc návod `guides/measuring-a-chip.md` (jak se čip měřil, anglická verze [METODIKA-MERENI.md](METODIKA-MERENI.md)) a `reference/chip-vs-documentation.md` (94 rozporů čipu s dokumentací, Q-029 až Q-038). Texty jsou přepis pro uživatele, ne kopie interních poznámek v `docs/*.md`.

## Živý emulátor

```
stránka (Vue) ── PortLike ── Worker (emulator.worker.ts) ── BoardHost ── BoardController ── Board (core)
   Pinia stores aplikace            totéž co proces utility, bez GDB a souborů
```

- `theme/emulator.worker.ts`: `BoardHost` (`apps/desktop/src/utility/boardHost.ts`) a řidič desky s hodinami prohlížeče (`workerEnv.ts`: `performance.now`, předání řízení přes `MessageChannel`, ne `setTimeout` kvůli prodlevě 4 ms). Protokol je `EmuCommand` / `EmuEvent` jako v aplikaci; nic dalšího Worker neumí a o stránce neví.
- `theme/workerPort.ts` zabalí Worker jako `PortLike` pro `emu` store aplikace. **Stores a komponenty aplikace se používají beze změny** (alias `@desktop` → `apps/desktop/src`). Žádný sdílený balíček se nezakládal (zadání: „je-li nutné je vyčlenit, předlož návrh“); aliasem to nebylo nutné. Návrh, kdyby zadavatel chtěl balíček `packages/ui`: přesunout `renderer/src/{components,stores,lib}` a `src/lessons`, `src/utility/{boardHost,boardData,layeredSources,controller,boardDriver}`; desktop i docs by je importovaly.
- `theme/LiveEmulator.vue` (`<LiveEmulator lesson="…" :nets="[…]" guided autorun />`) ukazuje **celé okno aplikace**: komponentu `EmulatorView.vue` (lišta desky se záznamem a posuvníkem času, Export/Import session, deska, lišta čipu se Step / Step over / Step out / Step back / Continue, všechny panely čipu, logický analyzátor, varování), k tomu `GuidePanel.vue` a `TourOverlay.vue`. Okno aplikace (`App.vue`) skládá stejnou `EmulatorView`. Rozhodnutí po ručním ověření Q-019 (2026-12-06): osekaný widget z M18 (vlastní tlačítka Run/Pause/Step/Step back, konzole, zdroj) neukazoval to, o čem stránky mluví (Continue back, posuvník, Export session, registry), a lekce na webu tak nešly projít jako v aplikaci.
  - Prvky, které v prohlížeči nejdou (servery GDB a přepínač „stop all GDB sessions“, odznak portu GDB, odtržení panelu do okna, Open board…, mapování adresáře zdrojů), skryje `lib/host.ts` (`inApplication()`: `window.emuHost` existuje jen v Electronu). Open ELF… a Import session… v prohlížeči fungují (Worker i mock mají `BoardHost`).
  - **Na stránce je jeden emulátor** (stores drží jednu desku); `ClientOnly`, takže při sestavení stránek se nespouští. Panely se ukážou, až Worker potvrdí desku stránky (`emu.boardGeneration`, událost `boardReplaced`): jinak by se panel zeptal prázdné první desky Workeru na čip `chip0` („unknown chip“).
  - `guided` (stránky lekcí) spustí lekci a otevře panel Lessons **jako v aplikaci**, včetně *Show me* (kotvy `data-tour` jsou v týchž komponentách). Bez `guided` se otevře jen deska lekce (`guide.openLessonBoard`), lekce neběží.
  - Stránka s emulátorem má v hlavičce `pageClass: emu-page` a `aside: false`: emulátor dostane celou šířku vedle postranního menu (až 1360 px), text zůstane na 760 px (`widget.css`; test v `pages.test.ts`). Panely čipu se v úzkém místě (pod 720 px šířky panelu) složí do jednoho sloupce (`@container`, platí i pro úzké okno aplikace).
  - Tlačítko **?** na webu otevře stránku webu v nové kartě (`setHelpBase`, emulátor na stránce si drží stav).
- `theme/widget.css` převádí proměnné stylu aplikace na proměnné VitePressu (světlé i tmavé téma webu platí i pro widget). Pomocné třídy aplikace (`.card`, `.row`, `.badge` …) mají nízkou váhu (`:where`), aby styly komponent vyhrály jako v aplikaci (jinak `.card` přebilo `position: fixed` panelu Lessons); prvky, které styluje VitePress (`.vp-doc p`, `table`, `h3` …), se resetují aspoň stejnou vahou.
- **Zdroje knihovny ch32fun** (`firmware/vendor/ch32fun/ch32fun.{c,h}`, kopie z commitu `firmware/build.sh`, licence MIT): `LessonAssets.library()` je předá s každou deskou lekce i příkladu (web, aplikace, testy), takže panel Source ukáže start, `Delay_Ms` a `printf` na libovolném počítači. Dřív panel hlásil „source file not found: …/firmware/.deps/ch32fun/…“ všude, kde `.deps` není (web, zabalená aplikace u uživatele). Test `apps/desktop/test/library-sources.test.ts`: kopie odpovídá `.deps` (je-li), a u každé lekce má každý soubor s kódem svůj zdroj (kromě `div.S` z libgcc, ten ukáže Disassembly).
- Firmware a zdroje: `scripts/gen-assets.mjs` z lekcí vygeneruje `theme/generated/lessonAssets.ts` (explicitní importy `?url` a `?raw`; nezverzováno), takže web obsahuje jen použité obrazy.

## Generované výstupy (determinismus)

`scripts/outputs.ts` (zabalený esbuildem, jako `apps/cli`) spustí **skutečný emulátor** nad deskami lekcí (profil `dev`, semínko 0) a zapíše `theme/generated/outputs.json`: výpis `printf` lekce 1 a 4, periodu blikání, dobu bitu UARTu, rozestup průchodů main smyčkou `debug_target`, počet a velikost kontrolních bodů po 100 ms. Stránky je vkládají komponentou `<EmuOutput name="blinkPeriodMs" />` (nebo `block` pro víc řádků). Jméno, které neexistuje, je chyba sestavení; test `apps/docs/test/pages.test.ts` hlídá, že hodnoty odpovídají tomu, co text říká.

## V aplikaci (offline)

- `apps/desktop/scripts/copy-docs.mjs` (po `electron-vite build`) zkopíruje web do `apps/desktop/out/docs`; ve vývoji má přednost `apps/docs/.vitepress/dist`, protože `pnpm dev` kopii neobnovuje (bez obojího aplikace napíše, jak web sestavit). Po změně stránek je potřeba web sestavit znovu.
- `src/main/docs.ts`: vlastní schéma **`ch32docs://app/`** (`protocol.handle`, standardní a bezpečné, aby fungoval Worker a `fetch`), `src/main/docsPath.ts` (čistá funkce: URL → soubor, `cleanUrls`, nic mimo adresář webu). Odkaz ven (`http(s)`) se otevře v systémovém prohlížeči (`setWindowOpenHandler`, `will-navigate`); totéž platí v hlavním okně.
- Menu **Help → Documentation** (F1) a **Help → Lessons**. Tlačítko **?** v rohu každého panelu (`PanelToggle.vue`, tabulka `lib/help.ts`) otevře stránku `reference/panels#<panel>`; v obyčejném prohlížeči (`?mock`) otevře `VITE_DOCS_URL` (výchozí `http://localhost:4173`, `pnpm --filter @ch32v003/docs preview`).
- Smoke test (`pnpm --filter @ch32v003/desktop smoke`, druhá fáze, `EMU_SMOKE_DOCS=1`): stránka lekce se načte ze schématu `ch32docs`, živý emulátor ve Workeru nastartuje, spustí se a konzole ukáže výstup firmwaru. Vyžaduje sestavený web.
- Balení: `out/docs` je součástí `out/` (stejně jako `out/main`, `out/renderer`), takže po zabalení aplikace (electron-builder, zatím není nastavený) půjde do balíčku s ní; `docs.ts` hledá `__dirname/../docs`, tedy `out/docs` po zabalení (ve vývoji až jako druhou možnost). Při nastavení balení ověřit, že `out/docs` v balíčku je (a že Electron čte z `app.asar` přes `net.fetch(file://…)`).

## Testy

- `apps/docs/test/worker.test.ts`: **Worker = `core` v Node** pro lekce 1 (blink) a 4 (`uart_ping`): stejná konzole (text po čipech) a stejné hrany sítí (`readWaveforms` proti `Board` v Node, stejné semínko), všechny zprávy přes `structuredClone`. Spouští kód Workeru (`emulator.worker.ts`) s náhradou za `self`; skutečný Worker v prohlížeči ověřila ruční kontrola a smoke test v Electronu.
- `apps/docs/test/pages.test.ts`: odkazy ze sidebaru a navigace jsou stránky, každá lekce má stránku, `<LiveEmulator>` otevírá existující lekci a sítě její desky, každá `<EmuOutput>` existuje a čísla odpovídají textu.
- `apps/desktop/test/help.test.ts`: každý panel má `?`, každé `?` vede na existující stránku a sekci, `ch32docs` neservíruje nic mimo web, jen cesty webu jsou stránky okna.
- Sestavení webu v CI (Linux i Windows) a smoke test dokumentace v Electronu (Linux, `xvfb`): `.github/workflows/ci.yml`.

## Co zbývá / poznámky

- Hosting a doména webu: až určí zadavatel. `DOCS_BASE` je připravené.
- Pro více živých emulátorů na jedné stránce by bylo potřeba víc instancí stores (Pinia) a víc Workerů; teď záměrně jeden.
- Dekodéry I2C a SPI v logickém analyzátoru (zadání F5) nejsou; widget ukazuje UART.

## Zveřejnění (2026-12-23)

Web běží na GitHub Pages: <https://ch32emulator.github.io/ch32v003-emulator/>. Nasazuje ho `.github/workflows/pages.yml` po každém nahrání do `main` (testy `apps/docs`, sestavení s `DOCS_BASE=/ch32v003-emulator/`). Vlastní ELF zpracuje stránka ve Workeru; kód webu stahuje jen vlastní soubory (`fetch` ve `webAssets.ts` a `lessonAssets.ts`) a nic neodesílá.
