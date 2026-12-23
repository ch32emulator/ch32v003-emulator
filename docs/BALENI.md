# Balení aplikace (M27)

Stav 2026-12-23: prototyp ve větvi `baleni`. Nastavení `apps/desktop/electron-builder.yml`, sestavení `pnpm --filter @ch32v003/docs build` a `pnpm --filter @ch32v003/desktop run package`, výstup `apps/desktop/dist/`. V CI `.github/workflows/package.yml` (Ubuntu a Windows, balíček se nainstaluje a vyzkouší).

## Aplikace jako příkaz

`ch32v003-emulator --board board.json` dělá totéž co `scripts/emulator.mjs` v repozitáři (je to tentýž soubor, v balíčku `resources/cli/emulator.mjs`): neběží-li emulátor, spustí ho s deskou a počká na port GDB; běží-li, nahraje nové sestavení. Node.js není potřeba: skript spouští sama aplikace s `ELECTRON_RUN_AS_NODE=1`.

- **Linux:** příkaz je sama aplikace; `src/main/index.ts` při `--board` neotevře okno, jen spustí skript a vrátí jeho návratový kód.
- **Windows:** `ch32v003-emulator.cmd` vedle programu (program s oknem tam do terminálu nic nevypíše; stejně to dělá VS Code).

## Zjištění

- Sestavená aplikace (`out/`) nepotřebuje žádné `node_modules`; balíček má kolem 100 až 130 MB, skoro všechno je Electron.
- **`.deb` je pro Ubuntu nejlepší volba:** přidá příkaz do `/usr/bin` a nainstaluje profil AppArmor, takže odpadnou potíže se sandboxem.
- **AppImage** s výchozím běhovým prostředím chce `libfuse2`, které Ubuntu už neinstaluje. Proto `toolsets.appimage: 1.0.3` (statické, `electron-builder` ho označuje jako beta); s ním se spustí i v terminálu bez profilu AppArmor.
- Zkouška `apps/desktop/scripts/package-trial.mjs` pouští balíček bez Node.js v `PATH` a s projektem ve složce s mezerou.

## Výsledek zkoušky v CI (2026-12-23, `d50546c`)

Ubuntu (`.deb` skutečně nainstalovaný, AppImage) i Windows (instalátor NSIS nainstalovaný potichu do `%LOCALAPPDATA%\Programs\ch32v003-emulator`): příkaz spustí aplikaci s deskou, druhé volání nahraje nové sestavení, chybný soubor hlásí srozumitelně, GDB server odpovídá. Všechno bez Node.js v `PATH`. F5 z VS Code se zabalenou aplikací vyzkoušené není.

## Zbývá

- ZIP s projekty pro VS Code vyrobený z `examples/vscode` (jiné nastavení úlohy *emulator*), nahrání souborů k vydání s kontrolními součty.
- Verze v okně, ikona, licence knihoven třetích stran, umístění `emulator-settings.json` u nainstalované aplikace.
- Ruční ověření zadavatelem (F5 z VS Code na Windows a Ubuntu).
