# U1: import etapy 3, registr dalších etap, volba programátoru

Společná pravidla, desky a postup s pracovním stromem: [README.md](README.md). Větev `m16-u1`.

## Kontext

Kalibrace CH32V003 je změřená (`docs/MERENI-2026-12-12.md`, protokoly `calibration/2026-12-12/`). Než přibudou další etapy firmwaru (U2A: etapa 4, U2B: etapa 5, U3: etapa 6), potřebuje import a `emu calibrate` několik úprav. Model časování ani tabulku **neměň**: to je samostatné rozhodnutí (`docs/ANALYZA-Q024.md`).

Čti: `docs/CALIBRATION.md`, `docs/TIMING.md` (vzorce odvození), `docs/ANALYZA-Q024.md` (J1, J5), `apps/cli/src/calibrate.ts`, `scripts/calibration-import.mjs`, `scripts/lib/calibration.mjs`, testy `apps/cli/test/calibrate.test.ts` a `packages/core/test/calibration-import.test.ts`.

## Úkoly

1. **Import etapy 3 (DMA).** `scripts/lib/calibration.mjs` dnes případy `DMA.*` neodvozuje. Doplň:
   - `dma.transfer = (T(DMA.M2M.W.N64) − T(DMA.M2M.W.N8)) / 56` (kontrola: bajt a půlslovo dávají totéž, jinak nesoulad struktury). Z protokolů 2026-12-12 musí vyjít 6.
   - `dma.cpu.stall` se z `DMA.STALL.OFF/ON` **neodvozuje** (smyčka ve flash nezdrží nic, analýza J5). Import vypíše poznámku a hodnotu tabulky ponechá. Pokud protokol obsahuje nové případy stall z U2A (`DMA.STALL.SRAM.*`), zatím je jen vypiš jako „neodvozeno, čeká na rozhodnutí Q-024“.
   - Vzorce zapiš do `docs/TIMING.md`.
2. **`irq.wake` z `IRQ.TICK.WFI`.** Import dnes navrhuje `irq.wake` = 2764 z jedné délky spánku a sloučená tabulka (`calibration/2026-12-12/2026-12-12-merged-4.timing.json`) tuto zastaralou hodnotu obsahuje. `irq.wake` a `wake.*` se z protokolu `CAL` **neodvozují** (model mřížky, `docs/PROGRAMATOR.md`). Import má hodnoty tabulky ponechat a `IRQ.TICK.WFI` použít jen jako kontrolu: porovnat s předpovědí emulátoru a mimo `tolerance` hlásit nesoulad. Ověř to i na cestě `emu calibrate --merge`.
3. **Registr etap 4, 5 a 6** v `stagesOf` (`apps/cli/src/calibrate.ts`): `calibration4.elf` (konec `CAL.END stage4\n`), `calibration5.elf` (`CAL.END stage5\n`), `calibration6.elf` (`CAL.END stage6\n`). Etapa, jejíž `.elf` v `firmware/prebuilt` (zatím) neexistuje, se při výchozím výběru tiše přeskočí a při `--stages` explicitně ohlásí srozumitelnou chybou. Uprav `--stages` (dnes povoluje jen 1, 2, 3) a `stagesInLog` (rozpoznání etapy podle hlavní verze `fw=`: etapa 4 = `fw=4.x.y`, 5 = `5.x.y`, 6 = `6.x.y`). Etapa 6 běží na dvou deskách naráz: v U1 stačí, aby šla vybrat; řízení dvou programátorů doplní U3.
4. **Volba programátoru:** `emu calibrate --programmer <sériové číslo>`. `minichlink` ho čte z proměnné prostředí `MINICHLINK_LINKE_SERIAL` (`~/ch32fun/minichlink/minichlink.c:168`; volba `-l` existuje také, ověř ve zdroji, která cesta funguje pro `-w`, `-b` i `-T`, a použij tu jednodušší). Vypiš ji do zprávy i do hlavičky logu. Test s náhradním `minichlink` (že se sériové číslo předá).
5. **`docs/CALIBRATION.md`:** pravidlo udev z `make install_udev_rules` končí skupinou `dialout`; doplň krátký návod pro uživatele mimo tuto skupinu (vlastní pravidlo pro `plugdev`, nebo přidání do `dialout`) a zmínku o `--programmer`, když jsou připojené dva programátory. Návod pro uživatele na webu (`apps/docs/guides/calibration.md`, anglicky) uprav stejně.
6. **Ověření se skutečným programátorem:** na konci jen `pnpm emu calibrate --part CH32V003F4P6 --programmer 7DBE8F06035B --stages 1 --runs 1 --out <adresář ve scratchpadu>` (deska A). Protokol neukládej do repa; ověřuješ jen, že volba funguje a že import projde. Pokud v tu chvíli na desce A pracuje U2A, tento krok vynech a napiš to do zprávy.

## Hotovo, když

- testy importu a `emu calibrate` pokrývají body 1–4 a jsou zelené (Linux), `pnpm test`, `lint`, `typecheck` zelené,
- import protokolů 2026-12-12 dá `dma.transfer` = 6, `irq.wake` a `wake.*` beze změny a žádný nový nesoulad mimo ty, které jmenuje `docs/ANALYZA-Q024.md`,
- `docs/TIMING.md` a `docs/CALIBRATION.md` popisují změny.

Nálezy a otázky piš do `docs/ukoly/U1-nalezy.md`.
