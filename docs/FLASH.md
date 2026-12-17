# FLASH a option bytes (podle čipu, M16)

`packages/core/src/peripherals/flashreg.ts`, `optionbytes.ts`; zastavení jádra `cpu/cpu.ts` (`flashWait`), `Bus.flashClosed`; TRM kap. 16, datasheet tab. 3-14; předpoklady A-025 a A-045 (`docs/ASSUMPTIONS.md`), rozpory s TRM Q-035, polarita `STANDBY_RST` Q-015.

Změřeno 2026-12-17 na deskách A i B, na každé dva běhy (`firmware/probe_flash_a`, `probe_flash_b`, záznamy `calibration/2026-12-17/probe-flash-*.log`). Emulátor se tím řídí (`packages/core/test/flash-chip.test.ts`, `flash-multi.test.ts`). V závorce je jméno případu sondy.

**CH32V00x není změřený** a chová se v emulátoru dál postaru (`flashreg-v00x.ts`, varianta `v00x`). Nic z toho, co je níž, pro něj neplatí.

## Pravidla pro firmware

1. **Program ve flash během operace stojí.** Zastaví se i jeho přerušení, a to na 2,8 až 3,4 ms, u `PER` na **50 ms**. USART bez DMA za tu dobu ztratí znaky, watchdog s kratší dobou čip resetuje.
2. **Program v SRAM musí po `BSY` = 0 ještě asi 1 µs počkat,** než na flash sáhne (i návratem z funkce nebo přes vektor přerušení). Jinak se čip **zasekne až do resetu**.
3. **Za `STRT` vždy nejdřív čekej na `BSY` = 0,** teprve pak měň `CTLR`. Kdo během mazání stránky vymaže `FTER`, zasekne čip až do resetu. Program ve flash to stihne jednou ze dvou instrukcí hned za `STRT`, program v SRAM kdykoli.
4. Režim (`PER`, `FTER`, `FTPG`, …) zapiš do `CTLR` zvlášť a `STRT` až dalším zápisem. Oba bity v jednom zápisu nespustí nic a chyba se nijak neohlásí.
5. Piš na adresy 0x08000000 a výš. Zápis přes zrcadlo na 0 i `ADDR` bez 0x08000000 se tiše ignoruje.
6. Po každém slovu rychlého programování patří `BUFLOAD`, jinak se slovo ztratí. Před stránkou patří `BUFRST`: buffer po naprogramování drží starý obsah a nové slovo se s ním sečte (AND).
7. Oba klíče do `KEYR` zapiš hned po sobě, bez jiného zápisu do registrů FLASH. Jeden omyl zamkne řadič až do resetu.

## Doby

Řadič počítá takty **HSI**, na HCLK nezáleží a `HSITRIM` dobu mění v poměru kmitočtu (a `val.time.*`). Obě desky a všechna opakování dávají totéž na několik taktů.

| Operace | Čip | Datasheet | Emulátor dřív |
|---|---|---|---|
| mazání stránky 64 B (`FTER`), i prázdné; option bytes (`OBER`) | 75 012 taktů HSI = 3,125 ms | 2,4 až 3,1 ms | 3 ms |
| mazání sektoru 1 KB (`PER`) | 16 stránek po sobě, **50,0 ms** | neuvádí | 3 ms |
| mazání celé flash (`MER`) | 3,38 ms | 2,4 až 3,1 ms | 10 ms |
| programování stránky (`FTPG`) | 67 080 taktů HSI = 2,795 ms, i s prázdným bufferem | 2,4 až 3,1 ms | 1 ms |
| půlslovo (`PG`, `OBPG`), jakákoli hodnota | 2,80 ms | 2,4 až 3,1 ms | 0,1 ms |
| `BUFRST`, `BUFLOAD` | 2,1 a 3,4 µs při 48 MHz | neuvádí | 0 |
| od `BSY` = 0, než jde flash zase číst | asi 1 µs | neuvádí | 0 |

Stránka po 64 B je tedy 23krát rychlejší než 32 půlslov a `FTER` 16krát rychlejší než `PER`.

**V režimu variací** si každý čip vylosuje dobu mazání, stránky a půlslova mezi 2,4 a 3,13 ms (položka `flash`, P16 a). Program, který čeká pevnou dobu místo na `BSY`, se tak pozná.

## Jádro během operace (P14 a)

- **Program ve flash stojí:** po zápisu, který operaci spustí, se ještě provedou dvě slova kódu, která už má prefetch. Pak jádro čeká až do konce a ještě asi 1 µs (a `core.*`).
- **Půlslovo zastaví jádro hned,** i když program běží ze SRAM (a `busy.pg-*`). Program v SRAM proto při programování po půlslovech pracovat nemůže, při ostatních operacích ano.
- **Přerušení čekají,** dokud jádro stojí, i s obsluhou a tabulkou vektorů v SRAM (a `irq.main`). Když program běží ze SRAM, obsluha v SRAM přijde hned. S vektorem nebo obsluhou ve flash přijde až po konci operace (a `irq.*`).
- **Čtení flash, option bytes a identifikace čipu** počká na konec a vrátí už nový obsah (a `read.*`).
- **Periferie běží dál:** časovače, SysTick i DMA ze SRAM (a `dma.stalled`, `dma.2`). DMA, které čte z flash, počká (a `dma.0`).
- **`wfi` během operace** usne až po jejím konci. Přerušení, které mezitím přišlo, se obslouží hned po operaci (a `wfi.*`).
- **Reset uprostřed mazání** (a `val.cut.erase.*`): do 20 µs je stránka netknutá, od 50 do 300 µs má všechny buňky 0 (mazání začíná naprogramováním) a od 500 µs je smazaná. Emulátor má hranice 35 a 400 µs.

### Dvě zaseknutí

Z obou pomůže jen reset (i od IWDG). Emulátor dělá totéž a hlásí `W-FLASH-HANG`.

- **Přístup do flash hned po `BSY` = 0 z programu v SRAM** (a `gap.*`): po mazání stránky zasekne čip přístup do 40 `nop` po konci, od 44 `nop` je v pořádku. Po `BUFRST` je hranice mezi 32 a 40. Zápis do flash v tu chvíli nevadí. Stejně dopadne program v SRAM, jehož obsluha konce operace (`EOPIE`) leží ve flash (a `int.isr-flash`).
- **Vymazané `FTER` během mazání** (a `busy.ctlr0*`, `busy.late0`): `BSY` zůstane 1 a vrácení `FTER` nepomůže. Z programu ve flash to udělá první nebo druhá 32bitová instrukce za `STRT`, třetí už počká (a `clear.*`). Stránka se při tak brzkém vymazání ani nezačne mazat. `PER` a `FTPG` se takto zaseknout nedají (a `busy.per-*`, `busy.ftpg-ctlr0`).

Nečekané je i `PG` a `FTPG` současně: zápis půlslova čip zasekne (a `pg.fast-half`).

## Registry a zámky

- Po resetu: `STATR` 0x8000, `CTLR` 0x8080, `ACTLR` 0. **`ADDR` reset nevynuluje** (a `reset.after`) a jde číst, i když ho TRM popisuje jen pro zápis.
- `CTLR` drží bity podle TRM. `OBPG` a `OBER` jen s `OBWRE` (b `ob.locked`), bity 16 a 17 jdou měnit jen při `FLOCK` = 0 (a `lock.flock-with`). `STRT`, `BUFRST` a `BUFLOAD` se čtou jako 1 asi 0,8 µs (a `val.strt`), ne až do konce operace.
- **Zápis bajtu a půlslova se rozkopíruje** do celého registru (a `w.*`), jako u GPIO.
- **Špatný klíč v `KEYR`** zamkne řadič do resetu, ale nevyvolá výjimku (a `key.*`). Totéž udělá jakýkoli jiný zápis do registrů FLASH mezi oběma klíči, čtení nevadí. Špatný klíč při odemčeném řadiči neudělá nic. Emulátor hlásí `W-FLASH-KEY`.
- `MODEKEYR`, `OBKEYR` a `BOOT_MODEKEYR` jde zkusit znovu. První dva platí jen při `LOCK` = 0.
- **Během operace** (program v SRAM) se zápis do `ADDR` a nižší poloviny `CTLR` ignoruje. Projde nastavení `LOCK` a `FLOCK`, klíče, `ACTLR` a mazání `EOP` (a `busy.*`).
- Od 0x4002202C jsou na čipu ještě čtyři slova, která žádný manuál nepopisuje (první se liší kus od kusu). Emulátor tam čte 0.

## Programování a mazání

- Programování jen maže bity (AND), i přes už naprogramované místo, bez chyby a se stejnou dobou (a `pg.and`, `pg.same`, `fp.over*`).
- **Bajt nebo slovo při `PG`** se ignoruje, výjimka nepřijde (a `pg.byte`, `pg.word`). Stejně dopadne zápis bez režimu a při zámku.
- Rychlé programování: stránku určuje `ADDR` ve chvíli `STRT`, pozici v bufferu adresa zápisu modulo 64 B. Zápis slova přepíše `ADDR`. Dvě slova na stejné místo se sečtou (AND), půlslovo a bajt naplní jen svou polovinu slova (a `fp.*`, `ftpg.*`).
- `FTER` a `PER` zarovnají `ADDR` dolů. `FTER` s `PER` smaže první stránku sektoru. `FTER` nebo `PER` s `FTPG` udělá něco nepopsaného: po 0,3 ms zbude v každém slovu jen dolní bajt (a `both.*`). Emulátor varuje a smaže.
- `EOP` nastaví konec každé operace včetně `BUFRST` a `BUFLOAD`. Maže se jen zápisem 1 a přežije další operaci (a `eop.*`).
- **Nenahraná flash je 0xFF.** Emulátor v ní měl dřív nuly.

## Přerušení FLASH (vektor 18)

Je to **úroveň:** `EOP` s `EOPIE`, `WRPRTERR` s `ERRIE` (a `int.*`, b `wp.int*`). Obsluha, která příznak nesmaže, se volá znovu. Pozdější povolení přerušení vyvolá a přijde i po `BUFRST` a `BUFLOAD`. Čekající přerušení zůstane čekat i po smazání příznaku.

## Option bytes

- `OBER` maže celý blok, `OBPG` programuje půlslovo: platí dolní bajt, inverzi dopočítá řadič. **`STRT` k tomu není potřeba** (b `ob.plain`, `ob.strt`), i když ho TRM chce. Bajt a slovo se ignorují.
- `OBR` a `WPR` se načtou **při každém systémovém resetu**, ne až po vypnutí napájení (b `ob.data.reset`).
- Smazaná dvojice (0xFF, 0xFF) platí jako 0xFF a není to chyba (b `ob.pair`). Dvojice, která nesedí, dá 0xFF a `OBERR` = 1.
- **`OBERR` pak zůstane 1 až do vypnutí napájení,** i když je blok už v pořádku (b `ob.twice.reset` a další).
- **`STANDBY_RST` (bit 2 v `USER`):** 1 = program po standby pokračuje, 0 = čip se resetuje už při vstupu do standby. Platí tedy SDK, ne TRM (Q-015). SRAM zůstane a v `RSTSCKR` **není žádný příznak**.
- **`IWDG_SW` = 0:** watchdog běží po softwarovém resetu i po resetu od sebe sama, 4096 period po 4 taktech LSI (134 až 141 ms).
- **`START_MODE` = 0:** po zapnutí napájení ukáže `RSTSCKR` jen `PORRSTF` (0x08000000).
- **Ochrana zápisu** (`WRPR`): `PG`, `FTPG`, `FTER` i `PER` nastaví hned `WRPRTERR`, bez `BSY`, `EOP` a výjimky, obsah zůstane. Další operace jinde funguje i bez smazání příznaku. **`MER` smaže i chráněný sektor** (b `wp.*`).

## Oblast bootloaderu (P15 a)

- `BOOT_MODEKEYR` odemkne `STATR.LOCK` i při `CTLR.LOCK` = 1. Bez odemčení se zápis `MODE` ignoruje, zápis 1 do `LOCK` zase zamkne a reset zamkne také (a `boot.*`).
- `MODE` = 1 samo zrcadlo na adrese 0 nepřepne, až reset.
- Tovární bootloader jde číst: 480 neprázdných slov, na obou deskách stejný součet. Obsah v repozitáři není, emulátor tam má 0xFF.

## Co emulátor nedělá

| Řádek | Proč |
|---|---|
| `boot.*` součty, `hold.other` | bootloader a nepopsané registry |
| `both.fter-ftpg`, `both.per-ftpg` | nedokumentovaná kombinace režimů |
| `fp.nowait`, `core.buf*` | pár taktů ve fázi konce operace |
| `fetch` | program, který přepisuje slovo hned za sebou, provede na čipu ještě jednou starý obsah |
| `val.dma.1` | čtyři přenosy DMA z flash trvají 52 taktů, ze SRAM 43, v emulátoru v obou případech 35; patří k časování DMA ([ukoly/U2A-nalezy.md](ukoly/U2A-nalezy.md)) |

Aplikace ukazuje jádro, které čeká na flash, jako spící. Krok v debuggeru operaci celou přejde.

## Co se neměřilo

- Ochrana čtení (`RDPR` jiné než 0xA5) a její zrušení, `RST_MODE`, bit 1 v `USER` (zákaz).
- Reset čipu s `STATR.MODE` = 1 a zápis do oblasti bootloaderu (zákaz).
- Reset uprostřed programování: jádro při půlslovu stojí, reset by musel přijít od watchdogu. Emulátor bere takové půlslovo jako naprogramované (A-025).
- Výpadek napájení během zápisu, životnost, jiné napájecí napětí a teplota, CH32V00x.
