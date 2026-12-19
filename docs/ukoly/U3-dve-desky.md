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

**Pull-up pro I2C:** zadavatel má rezistory 5,1 kΩ (2026-12-13): jeden z **PC1 na V** a jeden z **PC2 na V**, obojí na desce A (V je 3,3 V z LinkE). Druhá deska je s nimi spojená dráty 4 a 5. Zda jsou zapojené, potvrdí zadavatel; zeptej se, pokud to v zadání chybí.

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

## Z průzkumu na jedné desce: nezapomenout (zadavatel 2026-12-16)

Tohle se při průzkumu USART1, ADC, GPIO, RCC a PWR (`docs/PRUZKUM-PERIFERII.md` oddíly 2 až 5 a 7) změřit nedalo, jedna deska na to nestačí. Další průzkumy sem doplní, co na ně zbude.

| Co | Proč ne na jedné desce | Návrh (ověřit před psaním sondy) |
|---|---|---|
| **RTS** (`RTSE`): kdy výstup klesne a stoupne proti `RXNE` a čtení `DATAR` | RTS je na PC2 (mapování 0 až 2) nebo PC7 (mapování 3), oba piny jsou vyhrazené | mapování 0, drát 5 (PC2–PC2): deska B vysílá na RX desky A a úroveň RTS čte jako obyčejný vstup; potom B s `CTSE` |
| **synchronní příjem dat** (`CLKEN`, `RE`): na které hraně CK se bere bit pro `CPOL` a `CPHA`, vliv `LBCL` | chybí protistrana, která vyšle data podle CK | mapování 3 má CK na PC5 a RX na PC1, obojí je v tabulce drátů (6 a 4); deska B budí PC1 podle hran CK, pomalu |
| **příjem mezi dvěma čipy** s různými hodinami: skutečná tolerance rychlosti, `NE`, `FE`, `IDLE` | hodiny vysílače a přijímače jsou na jedné desce tytéž | dráty 2 a 3; předpověď je model vzorkování z A-017, změřený na jedné desce |
| **spoušť ADC z PC2** (`EXTSEL` = 110, `ADC_ETRGREG_RM` = 1): zpoždění od hrany do převodu | PC2 je vyhrazený, na jedné desce ho hýbe jen slabý pull; že spouští, změřeno je (`pin.pc2` v `probe_adc_b`) | drát 5 (PC2–PC2): deska B dá ostrou hranu, deska A porovná čas `STRT` s hranou zachycenou jinak; čekaná hodnota je jako u PD3 (žádné zpoždění) |
| **analogový režim na vstupech USART, SPI a I2C** (RX, CTS, SCK, MOSI, NSS, SCL, SDA): vidí periferie 0 jako časovače a EXTI? | vstup v analogovém režimu musí budit někdo jiný; jediný vnitřní zdroj (zesilovač) je na PD4, kde tyto vstupy nejsou | dráty 2 až 7: deska B vysílá, deska A přepne přijímací pin do analogového režimu a zpátky; čeká se klid na 0 a u USART start bit při přepnutí |
| **spoušť ADC z pinu v analogovém režimu** (PD3, PA2) | totéž | potřebuje drát na PD3 nebo PA2, v dnešním zapojení není; emulátor ji pouští dál |
| **CSS, když z HSE běží SYSCLK** (přímo a přes PLL): přejde čip na HSI, kdy přijde NMI? | hodiny pro HSE dělá TIM1 téhož čipu, zastaví se tedy spolu s HCLK a čip zůstane stát i s `CSSON` (`css.sys-*` v `probe_rcc_b`) | drát z PC4 desky A (MCO = HSI, 24 MHz, nebo výstup časovače 4 až 8 MHz) na PA1 desky B; deska A hodiny vypne, deska B je pod IWDG. Drát v dnešním zapojení není, po měření ho odpojit |
| **MCO a PLL z HSE**: kmitočet od HCLK výš a délka pulzů zdvojovače | vlastní čip vzorkuje pin nejvýš na HCLK | týž drát obráceně: MCO desky B čte deska A, nebo logický analyzátor |
| **probuzení ze standby hranou na pinu**: přesná doba od hrany do první instrukce a jestli hrana v okně zastavení hodin (724 až 727 taktů HSI po `wfi`) čip zasekne jako žádost SysTicku | na jedné desce umí hranu ve standby udělat jen pin, který se sám vybije, a kdy to přijde, nikdo neví (`wake.pin.*` v `probe_pwr_b`) | drát 5 (PC2–PC2) nebo jiný volný: deska B hrany posouvá po 0,1 µs proti usnutí desky A a čeká na její odpověď na jiném pinu; čeká se 247 µs |
| **příjem USARTu, SPI a I2C do čipu ve standby**: co přijde po probuzení, když znak začal, zatímco hodiny stály | chybí protistrana | dráty 2 a 3 (USART), 6 a 4 (SPI): deska B vysílá, deska A usne uprostřed znaku; čeká se, že přijímač pokračuje ve vzorkování od místa, kde stál |
| **I2C ve standby**: drží spící čip SCL v 0, když usne během natahování hodin? | vyhrazené piny PC1 a PC2 | dráty 5 a 6: deska A jako slave usne po `ADDR` |
| **klidové úrovně SCK, MOSI a MISO** vypnutého SPI (s hodinami a bez nich) | vyhrazené piny, nesmí se přepnout do alternativní funkce | před propojením ostatních vodičů jako `z.silent` v `probe_gpio_a`; NSS na PC0 je změřené |

**Výsledky (2026-12-18, bod 9 průzkumu, `docs/PRUZKUM-PERIFERII.md` oddíl 9; záznamy `calibration/2026-12-18/probe-link*.log`, `probe-spi*.log`):**

- **RTS:** vyřešeno; RTS stoupne na konci datových bitů (bit před `RXNE`), klesne po čtení `DATAR`, po zapnutí je bit nahoře. Emulováno (`docs/USART.md`).
- **Synchronní příjem:** vyřešeno; vzorkuje se hranami CK (`CPHA` = 0 první, 1 druhá hrana impulzu), bez `LBCL` bajt nepřijde, stop bit se nekontroluje. **Emulátor to nedělá** (Q-038 bod 13).
- **Příjem mezi dvěma čipy:** vyřešeno; bez chyby −5 % až +4,3 % (`BRR` 396 až 434–436 proti 417), hodiny desek se liší o 0,13 %.
- **Spoušť ADC z PC2:** vyřešeno; stejné zpoždění jako z PD3 (70 taktů od zachycené hrany do `STRT`, z vlastního PD3 80 od zápisu).
- **Analogový režim na vstupech:** vyřešeno pro RX (start bit), SCL a SDA (`BUSY`, START a STOP), SCK, MOSI a NSS slave; spoušť ADC z PC2 v analogovém režimu nespustí (emulátor opraven). Spoušť z PD3 a PA2 v analogovém režimu zůstává nezměřená (drát není).
- **CSS se SYSCLK z HSE:** vyřešeno s drátem 9; přepne na HSI a vyvolá NMI (přímo i přes PLL), s PLL jednou z deseti zaseknutí do resetu (Q-038 bod 14).
- **MCO a PLL z HSE:** nezměřeno (MCO desky B nevede na žádný drát).
- **Probuzení ze standby hranou:** vyřešeno; 247 µs (11 870 až 12 100 taktů desky na 48 MHz), hrana v okně zastavování hodin čip nezasekne (emulátor zasekával, opraveno); delší z obou dob (asi o 4 µs) podle fáze hrany emulátor nemá.
- **Příjem USARTu, SPI a I2C ve standby:** vyřešeno; USART pokračuje, kde stál; SPI slave přijímá i ve standby (emulátor ne); I2C slave bajt během standby nepotvrdí.
- **I2C ve standby:** vyřešeno; SCL zůstane dole celé standby.
- **Klidové úrovně SPI:** vyřešeno; SCK s `MSTR` i bez `SPE`, MOSI 1 s `SPE`, MISO jen vybraný slave, bez hodin nic.


## Hotovo, když

- `calibration6.elf` je v `firmware/prebuilt`, regresní test a test `emu calibrate` se dvěma deskami zelené, `pnpm test`, `lint`, `typecheck` zelené,
- `calibration/2026-12-13/final/` obsahuje dva běhy všech etap z obou desek,
- `docs/CALIBRATION.md` popisuje zapojení a etapu 6, `docs/ASSUMPTIONS.md` má u dotčených předpokladů ID případů,
- `docs/ukoly/U3-nalezy.md`: výsledky kontrol (čip × emulátor), srovnání kusů a běhů, otázky.
