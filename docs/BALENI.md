# Balení aplikace (M27)

Stav 2026-12-24: vydané jako 1.1.0, vyvinuté ve větvi `baleni`. Nastavení `apps/desktop/electron-builder.yml`, sestavení `pnpm --filter @ch32v003/docs build` a `pnpm --filter @ch32v003/desktop run package`, výstup `apps/desktop/dist/`. V CI `.github/workflows/package.yml` (Ubuntu a Windows, balíček se nainstaluje a vyzkouší).

## Aplikace jako příkaz

`ch32v003-emulator --board board.json` dělá totéž co `scripts/emulator.mjs` v repozitáři (je to tentýž soubor, v balíčku `resources/cli/emulator.mjs`): neběží-li emulátor, spustí ho s deskou a počká na port GDB; běží-li, nahraje nové sestavení. Node.js není potřeba: skript spouští sama aplikace s `ELECTRON_RUN_AS_NODE=1`.

- **Linux:** příkaz je sama aplikace; `src/main/index.ts` při `--board` neotevře okno, jen spustí skript a vrátí jeho návratový kód.
- **Windows:** `ch32v003-emulator.cmd` vedle programu (program s oknem tam do terminálu nic nevypíše; stejně to dělá VS Code).

## Zjištění

- **Windows, úloha VS Code nekončila** (2026-12-23, našla zkouška F5 v CI): VS Code čeká, dokud někdo drží konzoli úlohy. Nový proces dědí přístup ke konzoli a Electron v režimu Node ho na rozdíl od skutečného Node.js nezakáže, takže ji držel spuštěný emulátor a ladění se nepřipojilo. Skript proto na Windows spouští aplikaci přes `Start-Process` (`startOnWindows`), který nic nedědí. Mimo VS Code se chyba neprojeví; `ELECTRON_NO_ATTACH_CONSOLE` ani `cmd /c start` nestačí.
- **Windows, aktualizace:** instalátor smaže celou složku programu i se soubory uživatele (změřeno v CI).
- Na čistém Ubuntu chtějí projekty i `libnewlib-dev`; v návodu verze 1.0.0 chybí.
- Sestavená aplikace (`out/`) nepotřebuje žádné `node_modules`; balíček má kolem 100 až 130 MB, skoro všechno je Electron.
- **`.deb` je pro Ubuntu nejlepší volba:** přidá příkaz do `/usr/bin` a nainstaluje profil AppArmor, takže odpadnou potíže se sandboxem.
- **AppImage** s výchozím běhovým prostředím chce `libfuse2`, které Ubuntu už neinstaluje. Proto `toolsets.appimage: 1.0.3` (statické, `electron-builder` ho označuje jako beta); s ním se spustí i v terminálu bez profilu AppArmor.
- Zkouška `apps/desktop/scripts/package-trial.mjs` pouští balíček bez Node.js v `PATH` a s projektem ve složce s mezerou.

## Výsledek zkoušky v CI (2026-12-23, `d50546c`)

Ubuntu (`.deb` skutečně nainstalovaný, AppImage) i Windows (instalátor NSIS nainstalovaný potichu do `%LOCALAPPDATA%\Programs\ch32v003-emulator`): příkaz spustí aplikaci s deskou, druhé volání nahraje nové sestavení, chybný soubor hlásí srozumitelně, GDB server odpovídá. Všechno bez Node.js v `PATH`.

**F5 ve VS Code (`51414843060`, 2026-12-23):** projekt `blink` ze ZIPu, nástroje podle `examples/vscode/README.md`, skutečné VS Code a Cortex-Debug: na Ubuntu i Windows prošlo sestavení, spuštění aplikace, zastavení v `main()`, krok i druhé F5 se změněným kódem. Native Debug, cppdbg, `two-chips` a PlatformIO se s nainstalovanou aplikací automaticky nezkouší (Q-043).

## Projekty pro VS Code

Projekty jsou jedny (`examples/vscode`). `scripts/package-projects.mjs` z nich vyrobí `ch32v003-emulator-<verze>-vscode-projects.zip`: liší se jen `.vscode/settings.json` (`emulator.command` místo `emulator.root` a `emulator.node`) a úloha *emulator* v `.vscode/tasks.json`; ostatní soubory jsou bajt po bajtu stejné (`apps/desktop/test/packaging.test.ts`). `README.md` projektů popisují obě cesty. Když se nastavení v repozitáři změní tak, že převod neví jak dál, skript skončí chybou.

`apps/desktop/scripts/vscode-trial.mjs` zkouší F5 ve skutečném VS Code s vlastním profilem: sestavení, spuštění aplikace, zastavení v `main()`, krok, změna kódu a druhé F5. Místně trvá asi 30 s:

```bash
xvfb-run -a node apps/desktop/scripts/vscode-trial.mjs /snap/code/current/usr/share/code/code "<složka projektů ze ZIPu>" <složka s rozšířením Cortex-Debug>
```

## Zkušební instalátor pro Windows z Ubuntu

Běžně se staví v CI ve Windows a tam se i vyzkouší. Místně (bez nahrání na GitHub) `electron-builder --win nsis` skončí na `spawn wine ENOENT`: kvůli odinstalátoru chce spustit mezikrok ve `wine`. Jde to i bez něj vlastní třídou balíčku `UninstallerReader` (`app-builder-lib/out/targets/nsis/nsisUtil.js`), kterou používá na macOS: krátký skript přes API `electron-builder` přepíše v paměti `isMacOsCatalina` na `() => true`. Verze se dává jen v `extraMetadata.version` (`1.6.0-test.1`), aby se nepletla s vydanou. Takový instalátor CI nezkouší, pro vydání platí jen ten z CI.

## Verze, ikona, licence, nastavení

- Verze je v titulku okna a v *Help → About* (`src/main/about.ts`), bere se z `apps/desktop/package.json`. Mění se ve všech `package.json` naráz.
- Ikona: zdroj `apps/desktop/build/icon.svg`, `icon.png` z něj kreslí `scripts/icon.mjs`, `.ico` vyrobí `electron-builder`.
- Licence: doplněk Vite `scripts/third-party-licenses.mjs` zapíše balíčky, jejichž moduly jsou opravdu v sestavení (aplikace i web), k nim písmo Inter a ch32fun. Licence Electronu a Chromia přidává `electron-builder` sám. AppImage začíná běhovým prostředím [type2-runtime](https://github.com/AppImage/type2-runtime) (MIT).
- `emulator-settings.json` zůstává ve složce aplikace (požadavek zadavatele 2026-12-05). Nainstalovaná aplikace ho zapisuje i do adresáře uživatelských dat, aby nastavení přežilo aktualizaci; platí novější soubor.

## Vydání

Workflow `package.yml` po zkouškách složí artefakt `release-files` (instalátor, `.deb`, AppImage, ZIP projektů, `SHA256SUMS.txt`). U tagu `v*` navíc založí **koncept** vydání s textem z `CHANGELOG.md`; zveřejní se ručně. Tag musí souhlasit s verzí v `apps/desktop/package.json`.

Postup (vydání jen na pokyn zadavatele): verze ve všech `package.json`, verze a datum v `CHANGELOG.md`, commit, nahrát nejdřív jen tag `vX.Y.Z`. Až workflow doběhne, zkontrolovat a zveřejnit koncept a teprve potom nahrát `main`: web se z něj nasadí sám a odkazuje na poslední vydání.

Ruční ověření zadavatelem: Q-043 ([QUESTIONS.md](QUESTIONS.md)), 2026-12-24.
