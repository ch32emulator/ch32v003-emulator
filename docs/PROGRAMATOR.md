# WCH-LinkE jako mezičlánek: co na čipu mění a jak se tomu vyhnout

Sepsáno 2026-12-12 po měření na CH32V003F4P6 (druhý kus, UID `db0dabcd-454dbe73`; spánek potvrzen i na prvním, UID `e8f1abcd-5331be73`), WCH-LinkE firmware 2.18, `minichlink` z ch32fun `6fb28a8`. Firmware: `firmware/wake_probe`, `wake_sweep`, `wake_edge`, `wake_race`, `wake_window`; výstupy `calibration/2026-12-12/wake_*.log`. U každého bodu je napsáno, jestli jsme ho **změřili**, nebo ho jen **uvádějí jiní**.

## Krátce: pravidla

1. **Chování „jako v provozu“ testuj až po odpojení napájení**, ne po nahrání ani po resetu. Ladicí modul zůstává po nahrání zapnutý.
2. **Firmware, který se měří sám, ať si výsledek uloží do flash** a vypíše ho při dalším připojení (`firmware/wake_probe` je vzor). Každé připojení `minichlink` čip restartuje.
3. **Terminál `-T` ukonči čistě**, nebo po něm pusť `minichlink -i`. Jinak se další příkaz (třeba vypnutí napájení) může tiše neprovést.
4. **Firmware s `printf` přes ladicí drát hlídej `DidDebuggerAttach()`.** Bez programátoru se může zaseknout nebo hodně zpomalit.
5. **Do firmwaru se spánkem nebo s krátkým watchdogem dej na začátek prodlevu** (několik sekund), ať jde čip znovu naprogramovat. Když se čip už neozývá: `minichlink -ktf`, počkat 4 s, `minichlink -k3` a hned nahrát jiný firmware (vyzkoušeno).

## Co programátor mění

| Jev | Stav | Jak se vyhnout |
|---|---|---|
| Připojení nastaví `DBGMCU_CR` (CSR 0x7C0) na 0x300 (bez programátoru 0); registr drží všech 32 bitů a reset ho nemění. Podle RM V1.9 kap. 18.2.1 tím při zastaveném jádře stojí watchdogy (RM V1.3 má bity jinde). | hodnota změřena; **zda watchdogy při zastavení opravdu stojí, se změřit nepodařilo** (2026-12-18, `docs/CORE.md` E4: na desce B skončilo zastavení s 0x300 resetem od IWDG) | watchdog zkoušet bez ladění |
| Každé spuštění `minichlink` (i `-T`) čip restartuje. Čtení RAM ho umí restartovat také. | `-T` změřeno; čtení RAM [ch32fun #901](https://github.com/cnlohr/ch32fun/issues/901) | výsledky ukládat do flash; pro opakované čtení jeden dlouhý GDB server (`-G`) |
| `DMDATA0/1` bez programátoru **nejdou zapsat** a čtou se jako náhodná, pro kus stálá hodnota (u nás 0x7B3595F3). Když má bit 7 = 1, `while(!DebugPrintfBufferFree())` nikdy neskončí; s bity 7:6 = 10 navíc každý `printf` čeká celý timeout. Emulátor v profilu `standalone` dělá totéž, hodnotu určuje semínko. | změřeno: hodnota a nezapisovatelnost; důsledky [ch32fun #909](https://github.com/cnlohr/ch32fun/issues/909) | `if (DidDebuggerAttach())` před ladicím výpisem |
| Po odpojení bez vypnutí napájení zůstane v `DMDATA0` jiná hodnota (u nás 0xFFFFFF07) než po studeném startu. | změřeno | testovat po vypnutí napájení |
| Vypnutí napájení (`-t`, `-f`) se tiše neprovede, když předchozí `minichlink` skončil násilně. Po čistém konci stačí 1 s. | změřeno 5 pokusy; příčina neznámá | nejdřív `minichlink -i`, pak `-t -f`; ověřit podle obsahu RAM |
| `minichlink -3` se k čipu připojí dřív, než ho zapne. `-k3` ho zapne bez ladění. | zdroj `minichlink.c` (`skip_startup`), změřeno | na studený start `-k3` |
| Po sérii krátkých resetů od watchdogu (desítky za sekundu) přestane terminál číst, i když čip běží dál a výpis posílá. | změřeno 2026-12-17 (`firmware/probe_pwr_a`), opakovaně | výsledky nechat v SRAM a vypsat je až nově spuštěnému `minichlink -T`, který čip restartuje |
| Po standby přestane ladicí port odpovídat, i když čip běží dál. Terminál pak donekonečna opakuje poslední znaky. | změřeno | reset (`minichlink -T` / `-i`), výsledky do flash |
| Když se hodiny čipu zastaví nebo HCLK klesne pod asi 1 MHz uprostřed výpisu, terminál donekonečna opakuje poslední znaky (i stovky kB) a část dalšího řádku se ztratí. | změřeno 2026-12-16 (`firmware/probe_rcc_*`) | před takovým krokem počkat na `DebugPrintfBufferFree()` a 20 ms, po něm asi 0,5 s |
| Po vypnutí a zapnutí napájení (`-t -f`, `-k3`) se deska A neozvala ani `-i`, ani `-w`. | stalo se jednou, 2026-12-16 | dvakrát `minichlink -3`, pak hned nahrát (`minichlink -3 -w … flash -b`) |
| Když jádro stojí na flash (zaseknutí podle [FLASH.md](FLASH.md)), programátor se k čipu nepřipojí (`link error, nothing connected`). Totéž se stalo po `minichlink -i`, které čip restartovalo do sondy s takovým případem. | změřeno 2026-12-17, opakovaně | `minichlink -ktf`, 4 s, `-k3`; u firmwaru s rizikem zaseknutí zapnout IWDG a po měření nepouštět `-i` |
| Dva procesy `minichlink` nad jedním programátorem si rozbijí spojení, a vypnutí napájení pak tiše neproběhne. | stalo se 2026-12-17 | starý proces ukončit, pak `-ktf`, 4 s, `-k3` |
| Po nahrání nejde dosáhnout nejnižší spotřeby ve standby, dokud se nevypne napájení. Podle jednoho měření stačí vynulovat `dmactive` v `dmcontrol`. | jen jiní: [ch32fun #233](https://github.com/cnlohr/ch32fun/issues/233), [Arduino fórum](https://forum.arduino.cc/t/ch32v003p4-sleep-and-wakeup/1290315); my spotřebu neměřili | vypnout a zapnout napájení |
| Ladění přes GDB v `minichlink` je nestabilní. | jen jiní: [ch32fun #246](https://github.com/cnlohr/ch32fun/issues/246) | – |
| **Zastavení jádra bez restartu:** `minichlink -kr + <adresa> <počet> -l <sériové>` jádro zastaví a přečte RAM, `minichlink -e -l <sériové>` ho rozběhne. Funguje jen tehdy, když předchozí `minichlink` nechal programátor připravený bez ukončení: `minichlink -l <sériové> -h` (vypíše nápovědu a skončí bez `Exit`). Volba `-k` musí být první (`-kr`, ne `-l … -k -r`), jinak ji `minichlink` nepozná. | změřeno 2026-12-18 s `printf_probe`: počítadlo při zastavení stojí, po `-e` běží dál | – |
| S firmwarem, který pořád čte periferie (časovače, DMA, SysTick), zastavení přes `-kr` čip **restartovalo** (v `RSTSCKR` `SFTRSTF`) nebo ho nechalo stát; `-kw` do RAM čip restartuje vždy. Proto se nepodařilo změřit, co běží při zastaveném jádře. | změřeno 2026-12-18 (`firmware/probe_core_e4`, `calibration/2026-12-18/probe-core-e4-*.log`), příčina neznámá | k měření za běhu používat výpis přes `DMDATA`, ne zastavení |
| `dcsr` se čte 0x400000C3 (pole `cause` = 3: jádro už jednou zastavil programátor), po studeném startu 0x40000003; z programu nejde zapsat. `ebreak` vyvolá výjimku 3 s programátorem i bez něj (`ebreakm` = 0). | změřeno 2026-12-18 (`docs/CORE.md`) | ladicí výpisy přes `ebreak` nepoužívat |
| Odezva na `printf` (od zápisu `DMDATA0` do potvrzení): 1,5 až 4,4 ms, průměr 2,0 až 2,4 ms; zápis bajtu nebo půlslova do `DMDATA0/1` se ztratí. | změřeno 2026-12-18, 100 vzorků na desku | – |

Standby s hodinami: v obou případech (po nahrání i po studeném startu) se SysTick ve standby zastavil a čip se probudil časovačem AWU, takže samotný přechod programátor nerozbil. Přesné měření z 2026-12-17 to potvrzuje na obou deskách: doba probuzení ze standby (247 µs), zastavené časovače i stojící DMA ve spánku vyjdou s aktivním ladicím modulem a po studeném startu bez něj stejně (`firmware/probe_pwr_b`, `val.attached` a `val.cold`, [PWR.md](PWR.md)).

## Co programátor **nezpůsobuje**: pomalé probuzení z `wfi`

Po skutečném zapnutí napájení, kdy se ladicí modul vůbec neaktivoval (`dcsr` 0x40000003, náhodná RAM, první start), vyšlo probuzení stejně jako s programátorem. LinkE byl při tom fyzicky zapojený a napájel desku; úplně bez něj to ověřené není.

**Je to vlastnost čipu** (přesné hodnoty `firmware/wake_edge`, `calibration/2026-12-12/wake_edge-*.log`; obě desky se liší nejvýš o 4 takty):

- Čip se ze spánku (režim Sleep) probouzí jen v okamžicích na pevné mřížce počítané od usnutí: první **1050 taktů HSI** (43,8 µs) po usnutí, další vždy po **603 taktech HSI** (25,1 µs). Od okamžiku, který žádost našel, běží jádro znovu za **507 taktů HSI** (21,1 µs) a 14 taktů HCLK.
- Od žádosti o přerušení k obsluze tak uplyne **22 až 47 µs**, u velmi krátkého spánku až 65 µs. Bez spánku (čekání ve smyčce) je to 8–10 taktů, tedy 0,2 µs.
- Stejné pro `wfi`, WFE i SLEEPONEXIT, pro HCLK 48, 24, 8 i 3 MHz (v čase), pro obsluhu ve flash i v RAM, pro SysTick i TIM2, s vypnutým PLL. Mřížka se řídí HSI (posune ji i `HSITRIM`).
- Datasheet (V1.1 i V1.8, tab. 3-13) uvádí typicky 30 µs, což do rozsahu sedí. Že jde o mřížku, jsme nikde popsané nenašli.

**Pro firmware:** když na rychlosti reakce záleží, nečekej ve `wfi`, ale ve smyčce. Když reakce do ~50 µs stačí, `wfi` nevadí.

**V emulátoru:** od 2026-12-12 se spánek chová stejně (parametry `wake.first`, `wake.period`, `wake.start`, `irq.wake`; `docs/TIMING.md`). Proti čipu sedí na 15 taktů HCLK (`sleep-chip.test.ts`).

## Pasti spánku na čipu

### 1. S vypnutými přerušeními (MIE = 0) `wfi` nikdo neprobudí

Manuál QingKe i ZADANI.md (původní §5.10) tvrdily opak. Častý zápis `__disable_irq(); if (!hotovo) __WFI(); __enable_irq();` na čipu **zamrzne**.

| Spánek | MIE | Co čip probudí |
|---|---|---|
| `wfi` | 1 | povolené čekající přerušení |
| `wfi` | 0 | nic (ani s SEVONPEND, ani když žádost čekala už před usnutím) |
| WFE (`WFITOWFE`) | 1 | povolené čekající přerušení nebo událost |
| WFE | 0 | jen událost; s `SEVONPEND` = 1 je jí každá nová žádost o přerušení, i ta, která přišla před usnutím |

Tuto chybu měly i naše ukázky pro více čipů (`firmware/multi/multi.h`); teď používají WFE + SEVONPEND. Emulátor se chová podle tabulky.

### 2. Přerušení přesně při usínání čip zasekne

Když žádost přijde v okně **5 taktů HCLK** (0,1 µs při 48 MHz) kolem provedení `wfi`, jádro se **už neprobudí**: přerušení zůstane čekat a nepomůže ani další přerušení z jiného zdroje. Vysvobodí ho jen reset (v měření watchdog).

Změřeno na **obou deskách se stejným výsledkem** (`firmware/wake_race`, `calibration/2026-12-12/wake_race-*.log`); přesná poloha na první desce (`firmware/wake_window`, `wake_window-e8f1abcd.log`). Takty jsou počítané od začátku `wfi`:

| Žádost přijde | Co se stane |
|---|---|
| dřív než 4 takty před | obslouží se před spánkem (kdo potom usne a čeká na ni, čeká marně: běžný závod „kontrola, `wfi`“) |
| 4 až 3 takty před | obslouží se, čip neusne |
| **2 takty před až 2 takty po** | **čip se zasekne** (WFE: 1 před až 2 po) |
| do 11 taktů HSI po (0,45 µs) | spánek skončí hned, obsluha do 3 µs |
| později | normální probuzení za 22–47 µs |

- Platí pro `wfi` i WFE, MIE 0 i 1, SysTick i TIM2, `wfi` ve flash i v RAM, jinak zarovnané, s `nop` nebo `fence` okolo, 48, 24 i 8 MHz. Způsob, jak se tomu v kódu vyhnout, jsme nenašli.
- WFE s MIE = 0 má navíc jedno místo (3 takty před), kde se událost ztratí, ale čip se nezasekne: probudí ho další přerušení. To emulátor nedělá.
- Přerušení, které není povolené, čip ve `wfi` nezasekne.
- **Programátor to nezpůsobuje:** stejný výsledek po studeném startu, kdy se ladicí modul neaktivoval.
- Popis tohoto jevu jsme na internetu nenašli (hledáno 2026-12-12).

### 3. `SLEEPONEXIT` zasekne čip, když během obsluhy přijde další přerušení

Stejné zaseknutí, ale okno je **celá doba obsluhy** přerušení, po které má čip usnout: stačí, aby na konci (`mret`) jiné přerušení čekalo. Ani tady nepomůže další přerušení. `SLEEPONEXIT` proto na CH32V003 používej jen s jediným zdrojem přerušení.

### Co s tím ve firmwaru

- Kde přerušení může přijít kdykoli, **zapni watchdog** (IWDG), nebo čekej ve smyčce místo spánku. IWDG před `0xCCCC` nakrm klíčem `0xAAAA`, jinak první doba neodpovídá `RLDR` ([PWR.md](PWR.md)).
- Standby (`SLEEPDEEP` a `PDDS`) má stejné okno při usnutí a druhé, úzké, asi 30 µs potom, když se zastavují hodiny ([PWR.md](PWR.md)).
- Kde se ví, kdy přerušení přijde, stačí, aby to nebylo přesně při usínání (naše ukázky pro více čipů).
- S MIE = 0 spi přes WFE + `SEVONPEND` (past 1). Totéž nastavuje i [ovladač přerušení WCH v Zephyru](https://codex.ac6.fr/Zephyr/xref/Zephyr-latest/drivers/interrupt_controller/intc_wch_pfic.c).

**Emulátor** se od 2026-12-12 zasekne také a ohlásí `W-SLEEP-HANG` (kalibrovaný model; instrukční model spánek nečasuje). Okno je široké stejně, ale začíná o 3 takty později, protože model nezná zpoždění přerušení v pipeline (`sleep-chip.test.ts`).

## Vedlejší nálezy ze studeného startu

- **`RSTSCKR` po zapnutí napájení ukazuje jen softwarový reset** (0x10000000), ne `PORRSTF`. Nejspíš proto, že čip po zapnutí projde továrním bootloaderem (`START_MODE` = 1 v option bytes), který ho resetuje do uživatelského programu. Firmware tedy zapnutí od softwarového resetu podle `RSTSCKR` nepozná. Emulátor od 2026-12-12 dává totéž, když je `START_MODE` = 1 (tovární `USER` = 0xF5); s `START_MODE` = 0 dává 0x0C000000 (na čipu neměřeno).
- `RCC_CFGR0` = 0x20 (HCLK 8 MHz) i po zapnutí napájení (Q-004).
- RAM po zapnutí je pro daný kus z velké části stejná, mezi starty se liší jednotlivé bity.
