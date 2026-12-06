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

`index.md` (úvodní), `getting-started.md`, `concepts/*` (deska a sítě, čas desky a řez, kontrolní body a ladění pozpátku, profily a semínka, modely časování), `guides/*` (VS Code, PlatformIO, `emu run` / `emu sweep`), `reference/*` (`board.json`, CLI, GDB a `monitor`, formát lekcí, **panely okna**), `lessons/` (seznam a **dynamická trasa `lessons/[id]`**: jedna stránka na každý `apps/desktop/lessons/<id>/lesson.json`, `[id].paths.ts`). Kalibrace uživateli (M24) přibude jako návod. Texty jsou přepis pro uživatele, ne kopie interních poznámek v `docs/*.md`.

## Živý emulátor

```
stránka (Vue) ── PortLike ── Worker (emulator.worker.ts) ── BoardHost ── BoardController ── Board (core)
   Pinia stores aplikace            totéž co proces utility, bez GDB a souborů
```

- `theme/emulator.worker.ts`: `BoardHost` (`apps/desktop/src/utility/boardHost.ts`) a řidič desky s hodinami prohlížeče (`workerEnv.ts`: `performance.now`, předání řízení přes `MessageChannel`, ne `setTimeout` kvůli prodlevě 4 ms). Protokol je `EmuCommand` / `EmuEvent` jako v aplikaci; nic dalšího Worker neumí a o stránce neví.
- `theme/workerPort.ts` zabalí Worker jako `PortLike` pro `emu` store aplikace. **Stores a komponenty aplikace se používají beze změny** (alias `@desktop` → `apps/desktop/src`): `BoardView`, `ConsolePanel`, `SourcePanel`, `LogicAnalyzer`, `emu`, `chips`, `analyzer`, `guide`, `settings`. Žádný sdílený balíček se nezakládal (zadání: „je-li nutné je vyčlenit, předlož návrh“); aliasem to nebylo nutné. Návrh, kdyby zadavatel chtěl balíček `packages/ui`: přesunout `renderer/src/{components,stores,lib}` a `src/lessons`, `src/utility/{boardHost,boardData,layeredSources,controller,boardDriver}`; desktop i docs by je importovaly.
- `theme/LiveEmulator.vue` (`<LiveEmulator lesson="…" :nets="[…]" guided autorun />`): ovládání (Run, Pause, Step, Step back, Reset, rychlost), deska s LED a tlačítky, konzole, zdrojový řádek, logický analyzátor. **Na stránce je jeden emulátor** (stores drží jednu desku); `ClientOnly`, takže při sestavení stránek se nespouští. `guided` přidá kroky lekce (`LessonSteps.vue`): stejná data a stejný `guide` store jako aplikace, bez kotev (není co zvýrazňovat): krok ukáže text a podmínku vyhodnotí nad widgetem.
- `theme/widget.css` převádí proměnné stylu aplikace na proměnné VitePressu (světlé i tmavé téma webu platí i pro widget).
- Firmware a zdroje: `scripts/gen-assets.mjs` z lekcí vygeneruje `theme/generated/lessonAssets.ts` (explicitní importy `?url` a `?raw`; nezverzováno), takže web obsahuje jen použité obrazy.

## Generované výstupy (determinismus)

`scripts/outputs.ts` (zabalený esbuildem, jako `apps/cli`) spustí **skutečný emulátor** nad deskami lekcí (profil `dev`, semínko 0) a zapíše `theme/generated/outputs.json`: výpis `printf` lekce 1 a 4, periodu blikání, dobu bitu UARTu, rozestup průchodů main smyčkou `debug_target`, počet a velikost kontrolních bodů po 100 ms. Stránky je vkládají komponentou `<EmuOutput name="blinkPeriodMs" />` (nebo `block` pro víc řádků). Jméno, které neexistuje, je chyba sestavení; test `apps/docs/test/pages.test.ts` hlídá, že hodnoty odpovídají tomu, co text říká.

## V aplikaci (offline)

- `apps/desktop/scripts/copy-docs.mjs` (po `electron-vite build`) zkopíruje web do `apps/desktop/out/docs`; `pnpm dev` bez sestaveného webu použije `apps/docs/.vitepress/dist` (nebo napíše, jak ho sestavit).
- `src/main/docs.ts`: vlastní schéma **`ch32docs://app/`** (`protocol.handle`, standardní a bezpečné, aby fungoval Worker a `fetch`), `src/main/docsPath.ts` (čistá funkce: URL → soubor, `cleanUrls`, nic mimo adresář webu). Odkaz ven (`http(s)`) se otevře v systémovém prohlížeči (`setWindowOpenHandler`, `will-navigate`); totéž platí v hlavním okně.
- Menu **Help → Documentation** (F1) a **Help → Lessons**. Tlačítko **?** v rohu každého panelu (`PanelToggle.vue`, tabulka `lib/help.ts`) otevře stránku `reference/panels#<panel>`; v obyčejném prohlížeči (`?mock`) otevře `VITE_DOCS_URL` (výchozí `http://localhost:4173`, `pnpm --filter @ch32v003/docs preview`).
- Smoke test (`pnpm --filter @ch32v003/desktop smoke`, druhá fáze, `EMU_SMOKE_DOCS=1`): stránka lekce se načte ze schématu `ch32docs`, živý emulátor ve Workeru nastartuje, spustí se a konzole ukáže výstup firmwaru. Vyžaduje sestavený web.
- Balení: `out/docs` je součástí `out/` (stejně jako `out/main`, `out/renderer`), takže po zabalení aplikace (electron-builder, zatím není nastavený) půjde do balíčku s ní; `docs.ts` hledá `__dirname/../docs`, tedy `out/docs` ve vývoji i po zabalení. Při nastavení balení ověřit, že `out/docs` v balíčku je (a že Electron čte z `app.asar` přes `net.fetch(file://…)`).

## Testy

- `apps/docs/test/worker.test.ts`: **Worker = `core` v Node** pro lekce 1 (blink) a 4 (`uart_ping`): stejná konzole (text po čipech) a stejné hrany sítí (`readWaveforms` proti `Board` v Node, stejné semínko), všechny zprávy přes `structuredClone`. Spouští kód Workeru (`emulator.worker.ts`) s náhradou za `self`; skutečný Worker v prohlížeči ověřila ruční kontrola a smoke test v Electronu.
- `apps/docs/test/pages.test.ts`: odkazy ze sidebaru a navigace jsou stránky, každá lekce má stránku, `<LiveEmulator>` otevírá existující lekci a sítě její desky, každá `<EmuOutput>` existuje a čísla odpovídají textu.
- `apps/desktop/test/help.test.ts`: každý panel má `?`, každé `?` vede na existující stránku a sekci, `ch32docs` neservíruje nic mimo web, jen cesty webu jsou stránky okna.
- Sestavení webu v CI (Linux i Windows) a smoke test dokumentace v Electronu (Linux, `xvfb`): `.github/workflows/ci.yml`.

## Co zbývá / poznámky

- Hosting a doména webu: až určí zadavatel. `DOCS_BASE` je připravené.
- Pro více živých emulátorů na jedné stránce by bylo potřeba víc instancí stores (Pinia) a víc Workerů; teď záměrně jeden.
- Dekodéry I2C a SPI v logickém analyzátoru (zadání F5) nejsou; widget ukazuje UART.
