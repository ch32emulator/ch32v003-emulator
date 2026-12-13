# U3: etapa 6 (dvě propojené desky) a závěrečné měření

Společná pravidla, desky a postup s pracovním stromem: [README.md](README.md). Větev `m16-u3`. Pracuješ s **oběma** deskami. Začni až po sloučení U2A a U2B do `f10` a až zadavatel potvrdí, že jsou desky propojené podle tabulky níže.

## Kontext

Předpoklady o USART, I2C a SPI (A-017, A-039, A-042, A-044) a kontroly, které U2B přesunul sem (`docs/ukoly/U2B-nalezy.md`, „kandidáti pro U3“), potřebují druhý čip jako protistranu. Zadavatel má dvě desky. Po etapě 6 se změří **všechny etapy na obou deskách dvakrát**: to je závěrečné měření M16 (`faze/F7-kalibrace.md`).

Čti: `docs/ASSUMPTIONS.md` (A-017, A-039, A-042, A-044 a předpoklady z nálezů U2B), `docs/ukoly/U2A-nalezy.md`, `docs/ukoly/U2B-nalezy.md`, `docs/PROGRAMATOR.md`, `docs/CALIBRATION.md`, `apps/cli/src/calibrate.ts`, `firmware/calibration2/hwcheck2.c` (vzor výpisu), TRM CH32V003 (USART, I2C, SPI, AFIO). Mapování pinů ověř v TRM a `ch32v003hw.h`, ne podle této tabulky.

## Propojení (připojí zadavatel)

Názvy pinů podle potisku desky. Výchozí mapování bez remapování: USART1 TX PD5, RX PD6; I2C1 SCL PC2, SDA PC1; SPI1 NSS PC1, SCK PC5, MISO PC7, MOSI PC6.

| Drát | Deska A | Deska B | Účel |
|---|---|---|---|
| 1 | G | G | společná zem |
| 2 | PD5 | PD6 | USART: TX A → RX B |
| 3 | PD6 | PD5 | USART: TX B → RX A |
| 4 | PC1 | PC1 | I2C SDA; při testu SPI NSS |
| 5 | PC2 | PC2 | I2C SCL |
| 6 | PC5 | PC5 | SPI SCK |
| 7 | PC6 | PC6 | SPI MOSI |
| 8 | PC7 | PC7 | SPI MISO |

**Pull-up pro I2C:** dva rezistory 4,7 kΩ (2,2–10 kΩ) z PC1 a PC2 na V jedné desky. Pokud je zadavatel nemá, použij vnitřní pull-up volných pinů: propojka **PC0–PC1** a **PC3–PC2** na desce B, piny PC0 a PC3 jako vstup s pull-up (≈ 35–50 kΩ podle datasheetu, ověř). Pomalá náběžná hrana pak prodlužuje periodu SCL (master čeká na vysokou úroveň), takže měření časování I2C je s vnitřními pull-up jen orientační; v nálezech to uveď. Jak je deska zapojená, potvrdí zadavatel; zeptej se, pokud to v zadání chybí.

**Bezpečnost propojení:** na každé síti smí budit nejvýš jeden čip (TX jen vysílač, MISO jen slave, I2C open-drain). Dokud se čipy nedohodnou, kdo je kdo, drží oba vyhrazené piny jako vstupy. Firmware etap 1–5 je nebudí (README).

## Úkoly

1. **Firmware etapy 6** (`firmware/calibration6`, `firmware/prebuilt/calibration6.elf`, `fw=6.0.0`, konec `CAL.END stage6`): jeden obraz pro obě desky; role určí nižší UID (= master / vysílač). Kontroly:
   - `HWCHECK.USART_SAMPLE` (A-017): vysílač posouvá dobu bitu (BRR) po malých krocích nad i pod jmenovitou; přijímač zapisuje první krok s `FE` / `NE` / chybným bajtem; obě strany i obrácené role,
   - `HWCHECK.USART_IDLE` (A-017): okamžik `IDLE` po stop bitu vůči poslednímu bajtu,
   - `HWCHECK.USART_TX` (A-039): doba od zápisu `DATAR` do start bitu; vysílač si svůj TX pin čte sám (EXTI nebo `INDR` na stejném pinu), přijímač není potřeba,
   - `HWCHECK.I2C` (A-042): perioda SCL pro několik `CKCFGR` / `DUTY` (100 kHz a 400 kHz), zpoždění ACK slave za hranou, natahování hodin po `ADDR`, `DATAR` po NACK,
   - `HWCHECK.SPI` (A-044): zpoždění MISO slave za hranou SCK, chování při nezapsaném `DATAR` (co slave pošle), `BSY`, hardwarové NSS na PC1,
   - kandidáty z nálezů U2B, pokud jdou s tímto zapojením.
   Výsledky v řádcích `HWCHECK` / `CAL`; na konci uvolnit všechny vyhrazené piny (vstup).
2. **`emu calibrate` pro dvě desky:** etapa 6 se nahraje na obě desky (`--programmer <A> --partner <B>` nebo podobně; navrhni a popiš v `docs/CALIBRATION.md`), obě se pustí, protokoly se zachytí z obou terminálů. Test s náhradním `minichlink`. Etapa 6 je nepovinná: bez druhé desky se přeskočí s poznámkou.
3. **Emulátor:** deska se dvěma čipy (`board.json` jako `docs/boards/*.json`) se stejným zapojením spustí `calibration6.elf` na obou čipech; regresní test `packages/core/test/calibration6-emulator.test.ts` s předpovědí z dnešního modelu. Neshodu ani pád neopravuj, zapiš nález.
4. **Závěrečné měření:** na obou deskách dvakrát všechny etapy (1–5 každá deska zvlášť přes `--programmer`, 6 obě naráz), do `calibration/2026-12-13/final/`. Studený start a standby podle postupu z nálezů U2B. Před měřením jedné desky musí druhá běžet firmware, který vyhrazené piny nebudí (např. `calibration.elf`).
5. **Srovnání kusů a běhů:** krátká tabulka (případ, deska A běh 1 a 2, deska B běh 1 a 2, rozdíl) do `docs/ukoly/U3-nalezy.md`: co se mezi kusy a běhy liší (podklad pro `tolerance`).

## Hotovo, když

- `calibration6.elf` je v `firmware/prebuilt`, regresní test a test `emu calibrate` se dvěma deskami zelené, `pnpm test`, `lint`, `typecheck` zelené,
- `calibration/2026-12-13/final/` obsahuje dva běhy všech etap z obou desek,
- `docs/CALIBRATION.md` popisuje zapojení a etapu 6, `docs/ASSUMPTIONS.md` má u dotčených předpokladů ID případů,
- `docs/ukoly/U3-nalezy.md`: výsledky kontrol (čip × emulátor), srovnání kusů a běhů, otázky.
