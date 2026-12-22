# Úkoly pro uzavření M16 (2026-12-13)

> **2026-12-19: U2B je nahrazený průzkumem periferií a nespouští se; U3 je přepsaný jako závěrečné měření M16, schválený (P26 až P29 a) a změřený. Zadavatel rozhodl Q1 až Q8 podle doporučení; U4 model změnil, M16 potvrzená 2026-12-20 (tag `m16`).**
>
> **2026-12-14: U2B a U3 jsou odložené** (rozhodnutí zadavatele). U1 a U2A jsou hotové a sloučené do `f10`. Místo U2B a U3 se periferie procházejí systematicky jedna po druhé podle [../PRUZKUM-PERIFERII.md](../PRUZKUM-PERIFERII.md); jejich kontroly jsou tam rozdělené podle periferií. Zadání U2B a U3 zůstávají jako podklad, nespouštět.

Zadavatel 2026-12-13 souhlasil s pořadím: analýza Q-024 → rozšíření firmwaru o chybějící případy → import a data → rozšíření struktury modelu → uzavření M16. **Nový hardware nebude** (žádný CH32V00x, CH32V003J4M6, 24C02, SSD1306, krystal ani zdroj napětí): co ho potřebuje, se do M16 nedělá a v `ASSUMPTIONS.md` dostane výsledek „neověřitelné bez HW“ (Q-027).

Každý soubor `U*.md` je samostatné zadání pro jednoho agenta. Úkoly U1–U3 nemění model časování ani chování emulátoru (`packages/core/src`): připravují firmware, nástroje a měření. Model upravuje hlavní vlákno až po souhlasu zadavatele s `docs/ANALYZA-Q024.md`.

## Pořadí

| Úkol | Obsah | Desky | Závisí na | Velikost |
|---|---|---|---|---|
| [U1](U1-import-a-nastroje.md) | import etapy 3, registr etap 4–6 v `emu calibrate`, volba programátoru, oprava návodu | žádné (jen `minichlink -i` na konci) | – | S |
| [U2A](U2A-etapa4-casovani.md) | etapa 4: chybějící případy časování a doměření k analýze Q-024; etapa 3 rozšířená o DMA a CPU | **jen deska A** | U1 | M |
| ~~[U2B](U2B-etapa5-chovani.md)~~ | **nahrazeno průzkumem periferií** ([../PRUZKUM-PERIFERII.md](../PRUZKUM-PERIFERII.md), body 1 až 9); etapa 5 se nepíše (P26 a, 2026-12-19). Původně: etapa 5, chybějící kontroly chování na jedné desce (jádro, hodiny, flash, option bytes, standby, ADC, TIM, studený start) | – | – | – |
| [U3](U3-dve-desky.md) | závěrečné měření M16: etapy 1 až 4 na obou deskách, srovnání, analýza Q1 až Q8 (přepsáno a schváleno 2026-12-19, P26 až P29 a); **změřeno 2026-12-19, nálezy a podklady k rozhodnutí v [U3-nalezy.md](U3-nalezy.md)** | obě (propojené, měří se po jedné) | průzkum periferií | M |
| [U4](U4-model-casovani.md) | změna modelu časování podle Q1 až Q8 (zadavatel 2026-12-19: „podle doporučení“), nová tabulka ze závěrečných protokolů, validační test, výjimky v testech sond, benchmark; **hotovo, potvrzeno 2026-12-20, tag `m16`** | žádné | U3 | L |
| [U5](U5-metodika-a-rozdily.md) | metodika měření česky ([../METODIKA-MERENI.md](../METODIKA-MERENI.md)) a do nápovědy (`apps/docs/guides/measuring-a-chip.md`), 94 rozporů čipu s dokumentací v nápovědě (`apps/docs/reference/chip-vs-documentation.md`); jen dokumentace, kód emulátoru beze změny; **hotovo 2026-12-22, větev `metodika`, nesloučeno** | žádné | M16 | S |
| [U6](U6-skryti-v00x.md) | neměřené CH32V00x skryté v aplikaci za nastavením „Show unmeasured chips“ (P30), lekce 6 a smíšené desky jen s ním (P31), v nápovědě jedna stránka „Experimental: other chips (not measured)“ (P32), varování na stderr příkazové řádky (P33); `packages/core` beze změny; **hotovo 2026-12-22, větev `skryti-v00x`, nesloučeno, ruční ověření Q-040 potvrzené 2026-12-22** | žádné | U5 | S |

U2A a U2B mohou běžet **současně**: každý má svou desku a svůj pracovní strom. U1 musí být hotový dřív, U3 až po obou.

## Desky (stejné pro všechny úkoly)

| Deska | WCH-LinkE (sériové číslo) | UID čipu |
|---|---|---|
| **A** | `7DBE8F06035B` | `e8f1abcd-5331be73` |
| **B** | `69618F06EEFE` | `db0dabcd-454dbe73` |

- Programátor se vybírá proměnnou `MINICHLINK_LINKE_SERIAL=<sériové číslo>` (od U1 i volbou `emu calibrate --programmer`). **Nikdy nepracuj s deskou, která ti není přidělená.** Bez výběru by `minichlink` vzal první programátor, a to může být cizí deska.
- `minichlink` je v `PATH` (`~/.local/bin`), `sudo` není potřeba. LinkE se do VM připojují samy (`wch-link-attach.service`).
- **Než začneš, přečti `docs/PROGRAMATOR.md`** (pasti: každé připuštění `minichlink` čip restartuje, `-T` ukončovat čistě, studený start `minichlink -ktf`, 4 s, `minichlink -k3`, záchrana zaseknutého čipu, prodleva na začátku firmwaru se spánkem). Vypnutí a zapnutí napájení přes LinkE funguje i agentovi, zadavatel u desek být nemusí.
- Před prvním zápisem do flash si pamatuj, že tovární obsah je zálohovaný v `~/ch32v003-backup/`. Option bytes měň jen tam, kde to zadání úkolu výslovně dovoluje, a vždy je vrať na tovární hodnoty (`USER` 0xF5, `RDPR` 0xA5). **`RDPR` a `WRPR` nikdy neměň** (zapnutí ochrany čtení smaže flash a komplikuje další práci).

### Vyhrazené piny (propojení desek pro U3)

U3 propojí desky dráty na pinech **PC1, PC2, PC5, PC6, PC7, PD5, PD6** (a G). Firmware etap 1–5 tyto piny **nesmí budit** (nechá je ve stavu po resetu, tj. plovoucí vstup), aby po propojení nevznikl zkrat dvou výstupů. Dál nepoužívej **PD1** (SWIO, ladicí drát) a **PD7** (NRST: tovární `USER` 0xF5 ho drží jako reset).

## Jak pracovat (pro všechny úkoly)

1. Přečti `CLAUDE.md` a soubory, které zadání úkolu jmenuje. Celé `ZADANI.md` stačí proletět; podstatné jsou §0, §5.11, §6.8, §11 a `faze/F7-kalibrace.md`.
2. Pracuj ve vlastním pracovním stromu a větvi, ne v `~/ch32v003` přímo:
   ```bash
   cd ~/ch32v003 && git worktree add ../ch32v003-<úkol> -b m16-<úkol> f10
   cd ../ch32v003-<úkol> && cp -r ~/ch32v003/firmware/.deps firmware/ && pnpm install
   ```
   (`<úkol>` = `u1`, `u2a`, `u2b`, `u3`). Do větve `f10` nic nezapisuj. Hlavní vlákno větve sloučí.
3. Commity malé, anglicky (Conventional Commits); co před commitem spustit, říká `CLAUDE.md` (oddíl Pravidla, od 2026-12-14). Žádný `push`, žádný tag, žádné přepisování historie.
4. Naměřené protokoly ukládej do `calibration/2026-12-13/` (podsložka, ne `calibration/` samotné: protokoly na nejvyšší úrovni porovnává validační test s emulátorem a ten by dnes selhal).
5. Co čip udělá jinak než emulátor, **neopravuj v emulátoru**. Zapiš to do svého protokolu nálezů (zadání úkolu říká kam) s odkazem na řádky protokolu. Do `docs/ASSUMPTIONS.md` piš jen ID ověřovacího případu (řádek „Ověření na HW“); výsledky zapíše hlavní vlákno.
6. Nejasnost nebo rozpor se zdrojem: zastav dotčenou část, zapiš otázku do svého protokolu nálezů (kontext, možnosti, doporučení) a pokračuj na ostatním. Nehádej.
7. Na konci napiš krátkou zprávu: co je hotové, co ne a proč, větev a poslední commit, kde jsou protokoly a nálezy.
