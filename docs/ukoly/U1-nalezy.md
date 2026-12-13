# U1: nálezy a otázky (2026-12-13)

Větev `m16-u1`. Model časování, tabulka ani import se neměnily.

## Rozhodnutí při řešení

- **`--programmer` předává `minichlink` volbu `-l`, ne proměnnou.** Obě cesty se čtou před otevřením programátoru (`minichlink.c:147–171`), platí tedy stejně pro `-w`, `-b` i `-T`. `-l` má navíc přednost před `MINICHLINK_programmer_serial_number` i `MINICHLINK_LINKE_SERIAL` a `minichlink`, který ji nezná, skončí chybou dřív, než něco zapíše; proměnnou by tiše přešel a vzal první programátor. Neznámé sériové číslo skončí chybou (`pgm-wch-linke.c:175–177`), na jiný LinkE se nepřepne.
- **`--anonymize-uid` nahrazuje otiskem i sériové číslo programátoru** v hlavičce logu (identifikuje hardware stejně jako UID). Zpráva na obrazovce a `--json` ho ukazují celé.
- **Programátor vybraný jen proměnnou prostředí** se do hlavičky ani do zprávy nezapisuje, jen ten z `--programmer`.
- Opraven zastaralý údaj v `docs/CALIBRATION.md` (import etapy 3 už `dma.transfer` odvozuje).

## Pro U2A, U2B a U3

1. **Validační test pouští emulátor nejvýš 3 s času desky** (`emulatorProtocol`, `limitMs = 3000`; stejně náhradní `minichlink`). Obraz s delší prodlevou na začátku (`docs/PROGRAMATOR.md`, pravidlo 5) nebo s dlouhým měřením se v emulátoru nedokončí: chybějící řádky `HWCHECK` se pak ve zprávě tváří jako rozdíl proti čipu. Kdo to potřebuje, zvedne limit pro svou etapu.
2. **Protokol bez jediného řádku `CAL <případ> …`** (jen `HWCHECK`) `emu calibrate` odmítne (`log 1 has no measurement`). Logy jsou v tu chvíli už zapsané. Etapa 5 spuštěná samotná (`--stages 5`) proto potřebuje aspoň jeden měřený případ (např. `CAL FLASH.*`), jinak je potřeba `mergeLogs` upravit.
3. **Jakmile obraz etapy přibude do `firmware/prebuilt`, běží i ve výchozím výběru** a test „all the images there are“ (`calibrate.test.ts`) ho vyžaduje: musí se v emulátoru dokončit řádkem `CAL.END stageN` (náhradní `minichlink` řádky etap 3 až 6 už zná).
4. `emu calibrate` ukončuje terminál `minichlink -T` zabitím procesu. Před vypnutím napájení (studený start) proto pusťte `minichlink -i` (`docs/PROGRAMATOR.md`, pravidlo 3).
5. **U3:** po přidání `calibration6.elf` by se etapa 6 spustila i na jedné desce; přeskočení bez druhé desky je potřeba doplnit spolu s druhým programátorem.

## Ověření na čipu (deska A, LinkE `7DBE8F06035B`)

`pnpm emu calibrate --part CH32V003F4P6 --programmer 7DBE8F06035B --stages 1 --runs 1 --out <scratchpad>` (protokol v repu není):

- volba funguje, hlavička logu má `programmer=7DBE8F06035B`, UID `e8f1abcd-5331be73` (správná deska), import proběhl: 645 měření, 29 parametrů, žádný se neliší od dodávané tabulky,
- všech 648 řádků `CAL` se přesně shoduje s etapou 1 z `calibration/2026-12-12/…e8f1abcd…-run1.log`,
- tabulka vyšla `"valid": false` (kód 1): validační test reprodukuje 515 z 645 měření. Vypsané neshody jsou o 1 takt, v případech, které `calibration-chip.test.ts` vede jako známé zbytky po J1–J5 (vysvětlí je etapa 4). Dokud zbytky zůstanou, dostane `"valid": false` každý, kdo `emu calibrate` pustí na CH32V003,
- `HWCHECK`: 8 řádků se od emulátoru liší (`DEBUGCSR`, `CSRDUMP`: obsah ladicích registrů),
- s neexistujícím číslem (`000000000000`) skončil příkaz kódem 3, hláškou o čísle a výpisem obou připojených LinkE; na žádnou desku nesáhl.

## Otázky

Žádné.
