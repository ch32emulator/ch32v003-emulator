# U5: metodika měření čipu a rozdíly čipu proti dokumentaci (2026-12-22)

**Stav: zadavatel 2026-12-22:** „Určitě se chci podělit o postup měření a jak ho zobecnit … udělej, jak navrhuješ, pro mě metodiku měření česky a zároveň do nápovědy“ a „do dokumentace/nápovědy emulátoru taky uveď, na jaké rozdíly mezi čipem a specifikací/dokumentací čipu se přišlo“.

Větev `metodika` (z `f10` na `f975771`), pracovní strom `~/ch32v003-periph`. Do `f10` nesloučovat, nepushovat, netagovat: to dělá koordinační session na pokyn zadavatele. **Kód emulátoru se nemění.** Jen dokumentace a web nápovědy (`apps/docs`, je sdílený aplikací i webem). Desky se neměří a nepoužívají.

## Proč

M16 je uzavřená (tag `m16`). Za ní stojí postup, který se osvědčil: soupis otázek, rozlišující sonda, dvě desky po dvou bězích, test čip proti emulátoru řádek po řádku, jedna dávka oprav. Tento postup našel 94 míst, kde se čip CH32V003 chová jinak, než píše TRM V1.3 nebo manuál QingKe V2 (Q-029 až Q-038), a dostal časování z 1425 na 1701 shod z 2054. Zadavatel chce, aby se další (kdo bude měřit třeba CH32V006) nemuseli stejným procesem prokousávat znovu.

## Výstupy

### 1. `docs/METODIKA-MERENI.md` (česky, pro zadavatele)

Úplná metodika, jak změřit čip a přenést ho do emulátoru. Musí stát sama o sobě (čtenář nezná historii projektu) a odkazovat na skutečné soubory v repu. Obsah aspoň:

1. **Postup po periferiích:** soupis otázek (zdroje TRM, datasheet, ch32fun, SDK WCH; šablona otázky a rozhodnutí P*), rozlišující sonda (každý případ má výsledek, který rozliší možnosti), měření (dvě desky, dva běhy), test `*-chip.test.ts` (porovnání řádek po řádku, tabulky výjimek `DIFFERENT`, `NOT_EMULATED`, `GRID`, `TIMING`, pravidla `near:1`, `any`, vždy s důvodem), jedna dávka oprav, zápis rozporů s TRM jako Q-0xx, sloučení. Odkaz na [PRUZKUM-PERIFERII.md](PRUZKUM-PERIFERII.md) jako vzorový průběh (body 1 až 9).
2. **Časování CPU:** kalibrační etapy 1 až 4, `emu calibrate`, import, validační test, nesoulad struktury, rozbor Q1 až Q8 jako příklad, jak se mění struktura modelu (měření → návrh s rychlostí → souhlas → implementace), seznam zbytku `calibration-residuals.json`.
3. **Infrastruktura sond:** `firmware/probe_common` (formát výstupu `KLÍČ hodnota`, `steps.h`, startovací kódy), `bench.py`, `twoboard.sh`, role podle UID, `probe_wires` na kontrolu propojení, `helpers/twoboard.ts` a další pomocníci testů. Jak přidat novou sondu a nový test.
4. **Dvě desky:** proč (rozdíl kusů, periferie mezi čipy), tabulka propojení, pravidlo „na každé síti budí nejvýš jeden čip“, open-drain u I2C, pull-upy, vypínání jedné desky.
5. **Pasti** (sebrat z [PROGRAMATOR.md](PROGRAMATOR.md), [PREDANI.md](PREDANI.md) „Pasti“, U*-nalezy, PRUZKUM-PERIFERII): programátor bez `-l` vezme cizí desku, option bytes (`RDPR`, `WRPR`, `SWCFG`, `LDOTRIM`), PD1 a PD7, `wfi` s čekající žádostí zasekne čip, etapa 4 a `--timeout`, `mtvec` bez bitů 9:2, souběžné testy zpomalí výpis, testy dvou desek jsou pomalé, a další.
6. **Proč nestačí ch32fun a TRM:** ch32fun ukazuje, co funguje, ne krajní případy ani časování; příklad, kdy grep vyvrátil domněnku (I2C `LAST`/`POS`).
7. **Zobecnění na další čip (např. CH32V006):** co se dá použít beze změny, co upravit (registry podle [V00X.md](V00X.md), jádro V2C, nové periferie), jak se chování liší podle čipu v kódu: popis čipu `packages/core/src/chips/*.chip.json` (`core.measured`, `core.timingRules`, `params.*`, `variant` periferií), přepínače vyhodnocené při sestavení stroje, oddělené modely `*-v00x.ts`, generovaná horká smyčka podle pravidel jádra (`//@rule:` v `cpu/dispatch.template.txt`, `scripts/gen-dispatch.mjs`), tabulka časování podle dílu. **Upřímně popsat i slabinu:** dnešní přepínač `variant: 'v00x'` znamená „neměřený starý model“, ne konkrétní chování; až se změří další čip, bude potřeba ho rozložit na pojmenované přepínače jako `core.measured`. Kódové změny jen navrhnout, nedělat.
8. **Rozpočet:** kolik práce a času stál každý krok (podle gitu a dokumentů), co bylo nejdražší, co by šlo udělat levněji (sondy hned při psaní periferie místo po dokončení emulátoru).

### 2. Web nápovědy (anglicky, `apps/docs`)

- **`guides/measuring-a-chip.md`** „Measuring a chip and carrying it into the emulator“: anglická verze metodiky pro ostatní. Kratší než česká, bez vnitřních věcí projektu (žádná jména session, ID rozhodnutí P*, cesty do `docs/ukoly`), ale s odkazy na soubory v repu, které čtenář použije (sondy, skripty, testy, popis čipu). Zařadit do postranního menu „Guides“ za „Calibrating the timing with your chip“.
- **`reference/chip-vs-documentation.md`** „CH32V003: where the chip differs from its documentation“: všech 94 rozporů z Q-029 až Q-038 (`docs/QUESTIONS.md`), po periferiích, každý jednou nebo dvěma větami: co píše TRM / manuál (kapitola), co dělá čip, jak se měřilo (obě desky, dva běhy), co dělá emulátor. Stručné shrnutí časování (co se liší od zveřejněných hodnot: obsazení sběrnice, předvýběr, vstup do přerušení a výjimek, DMA). Oddíl „Not measured / still open“: Q-038 body 12 a 14, E4, MCO a PLL z HSE, čipy CH32V00x neměřené. Oddíl „What the emulator still does differently“: shrnutí `calibration-residuals.json` a výjimek v testech `*-chip.test.ts` (po skupinách, ne řádek po řádku). Zařadit do „Reference“. Zdroje dokumentace uvádět kapitolou a verzí (TRM V1.3, QingKe V2 manual V1.1); necitovat dlouhé pasáže.
- Odkaz na obě stránky z `index.md` nebo `getting-started.md`, kde to dává smysl.
- Testy `apps/docs` (`pages.test.ts` a další) musí projít; pokud hlídají seznam stránek nebo odkazy, doplnit.

Stránky o CH32V00x ve webu **neměnit**: jejich skrytí je samostatný úkol, o kterém zadavatel teprve rozhoduje.

## Zdroje

`docs/QUESTIONS.md` (Q-029 až Q-039), `docs/PRUZKUM-PERIFERII.md`, `docs/ukoly/U2A-nalezy.md`, `U3-nalezy.md`, `U4-nalezy.md`, `docs/TIMING.md`, `docs/CALIBRATION.md`, `docs/PROGRAMATOR.md`, `docs/PREDANI.md`, `docs/ASSUMPTIONS.md`, periferní dokumenty `docs/{TIM,USART,ADC,GPIO,RCC,FLASH,PWR,CORE,I2C,SPI}.md`, `docs/V00X.md`, `firmware/probe_*`, `packages/core/test/*-chip.test.ts`, `packages/core/src/chips/`. Každé tvrzení o čipu musí mít oporu v těchto souborech; co v nich není, nepiš.

## Kontroly a commity

Malé commity anglicky (Conventional Commits, `docs:`), zakončené `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Pro `docs/` nic nespouštět; pro `apps/docs` jeho testy (`pnpm --filter @ch32v003/docs test`), lint a typecheck. Testy `core` ani dalších balíčků se nepouštějí (kód se nemění). Výstup kontrol uložit do souboru a cestu uvést.

## Hotovo, když

- `docs/METODIKA-MERENI.md` pokrývá body 1 až 8;
- dvě nové stránky nápovědy jsou v menu, testy `apps/docs`, lint a typecheck prošly;
- `docs/PREDANI.md` a `docs/ukoly/README.md` mají řádek o U5;
- na konci krátce česky: commity, co kde je, kolik rozporů stránka uvádí (musí sedět s Q-029 až Q-038), co jsi nemohl doložit, cesta k výstupu kontrol.
