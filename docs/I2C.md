# I2C1 a zařízení I2C (M13)

## Periferie čipu (`packages/core/src/peripherals/i2c.ts`)

- Registry podle TRM 13.11 (`I2C_TypeDef`, ch32v003hw.h): `CTLR1`, `CTLR2`, `OADDR1`, `OADDR2`, `DATAR`, `STAR1`, `STAR2`, `CKCFGR`. Programovací model je model STM32F1 (stejné bity a sekvence mazání příznaků), co TRM nechává otevřené, je v A-042.
- Piny: `AFIO_PCFR1` `I2C1REMAP1:I2C1RM` 00 → SCL PC2 / SDA PC1, 01 → PD1 / PD0, 1x → PC5 / PC6. Periferie linku stahuje k 0 nebo ji uvolní; pin musí být alternativní funkce open-drain a deska musí mít **pull-up** (komponenta `pullup`), jinak linka plove (A-015) a sběrnice nefunguje.
- **Master:** vlastní generátor hodin (událost `I2C1_RUN`), periody z `CKCFGR` podle čipu (A-042, oddíl níže). SDA se mění po sestupné hraně SCL, vzorkuje se v náběžné hraně čtením sítě (pravidlo 1, §6.4: když protistrana ještě nedoběhla, událost počká, `Scheduler.setSyncCheck`). Natahování hodin protistranou, arbitráž (ARLO), NACK (AF), opakovaný START, 7- a 10bitová adresa, BTF, DMA (kanály 6 a 7).
- **Slave a monitor sběrnice:** přijímač z historie SDA a SCL (§6.4 pravidlo 4, události `I2C1_PLAN`), reakce na SDA (ACK, datové bity) `floor(FREQ/4)` + 5 taktů po pádu SCL, příznaky 3 takty po hraně (`I2C1_ACT`). Běží vždy při `PE` = 1 (kvůli `BUSY`); dokud periferii nejde adresovat a master nečeká na natažené SCL ani na volnou sběrnici, je **líný**: nemá citlivé vstupy ani události a historii linek projde až při čtení `STAR2` nebo žádosti o START. Jinak jsou SDA a SCL citlivé vstupy s lookaheadem 40 ns.
- **Konec úseku:** když periferie začne hlídat sběrnici uprostřed úseku plánovače, úsek skončí po rozpracované instrukci (`ChipContext.endSlice`), aby se horizonty spočítaly znovu.

## Jak se I2C1 chová na čipu (změřeno 2026-12-18)

Změřeno mezi dvěma propojenými deskami (A, B; SCL PC2, SDA PC1, pull-upy 5,1 kΩ na desce A) sondou `firmware/probe_i2c` (části 1 a 2, `prebuilt/probe_i2c1.elf`, `probe_i2c2.elf`), obě desky, dva běhy: `calibration/2026-12-18/probe-i2c-<UID>.log`. Emulátor se tím řídí (`packages/core/test/twoboard-chip.test.ts`). Jména v závorkách jsou řádky sondy. Takt = cyklus HCLK (48 MHz), `F` = pole `FREQ` v `CTLR2`. Hrany se měřily časovačem (TIM2 na PC1 a PC2) na téže desce; uvolněná linka stoupá přes pull-up 2 až 3 takty (`rise`: 7 a 8 taktů od zápisu proti 5 u push-pull), proto je na čipu každá vzestupná hrana o tolik později než v emulátoru, kde je síť ideální.

### Pravidla pro firmware

1. **`FREQ` mění jen dobu držení dat**, ne periody SCL. Hodnoty nad 36 (TRM: 2 až 36) fungují stejně.
2. **`CCR` pod minimem nepoužívej:** s vysokou fází 1 takt (Sm `CCR` 1, Fm `CCR` 1 s `DUTY` 0) master po STARTu stojí a už nic nepošle (`sm.ccr1`, `fm.ccr1`). `CCR` = 0 znamená 4096.
3. **`PE` = 0 přenos nezastaví ani neuvolní linky:** SCL i SDA zůstanou, jak byly, příznaky také. Na uvolnění sběrnice používej `SWRST` (pustí linky za 1 až 3 takty a vše smaže).
4. **`ADDR` maže jen čtení `STAR1` a pak `STAR2`**; zápis 0 do `STAR1` ho nesmaže (TRM ho vede jako RW0).
5. **Slave vysílač nepočítá PEC správně** (posílá jiný bajt, Q-038); PEC master vysílače a slave přijímače funguje.
6. **Čtení dvou bajtů bez `POS`** (ACK smazaný hned po `ADDR`) skončí po prvním bajtu: master na něj pošle NACK a dál čeká na STOP. Použij `POS` (ukázka STM32).

### Periody a podmínky (master)

| Co | Na čipu | Případ |
|---|---|---|
| `T_low`, `T_high` | Sm `CCR`/`CCR`; Fm `DUTY` 0: 2·`CCR`/`CCR`; `DUTY` 1: 16·`CCR`/9·`CCR`; `CCR` 0 = 4096 | `sm.*`, `fm.*` |
| nízká fáze | SCL se uvolní `T_low` po pádu (vidět o náběh později) | `*.p low` |
| vysoká fáze | `T_high` + 1 od okamžiku, kdy master SCL **vidí vysoko**; po natažení slavem stejně | `*.p high`, `stretched` |
| START | SDA klesne `T_low` po zápisu `START`, SCL `T_low` + 3 po SDA | `sm.1` |
| opakovaný START | SCL uvolní `T_low` po zápisu, SDA klesne `T_low` + 1 po viděném náběhu SCL, SCL `T_low` + 3 po SDA | `sm.1` |
| STOP | SDA klesne takt po zápisu `STOP` (byla-li 1), SCL uvolní `T_low` + 3 po SDA, SDA uvolní `T_low` + 1 po viděném náběhu SCL | `sm.1`, `sm.2` |
| START za STOP (volná sběrnice) | SDA klesne `T_low` + 3 po vzestupu SDA ve STOP | `sm.1` (`1 d6 S …`) |
| START, když sběrnici drží jiný master | čeká na jeho STOP, pak stejně | `busy.3`, `busy.4` |
| bit `STOP` zapsaný znovu, zatímco STOP probíhá | provede se STOP, START a hned další STOP | `sm.1` (první běh) |
| SDA (data, ACK) | mění se `floor(F/4)` + 5 taktů po pádu SCL (F 2: 5, 8: 7, 24: 11, 36: 14, 48: 17) | `sm.f*` |

Ve Fm se v START, opakovaném START i STOP počítá s `T_low`, ne s `T_high` (TRM časy neuvádí).

### Slave

- ACK a datové bity mění SDA také `floor(F/4)` + 5 taktů po pádu SCL (`slave.react`, F 8, 24, 48).
- Natažené SCL (po `ADDR`, `BTF`, a u vysílače po zápisu `DATAR`) se uvolní `floor(4·F/3)` + 8 taktů po přístupu, který ho povolil; na čipu kolísá o ±4 takty (`slave.release.f*`).
- SDA vzorkuje v okamžiku, kdy SCL vidí vysoko: SDA, která klesne do 2 taktů po uvolnění SCL, ještě platí jako data; později je to START (`sample.setup`). SDA smí stoupnout nejpozději 2 takty před pádem SCL, dřív je to STOP (`sample.hold-rise`); klesnout smí nejdřív v taktu pádu SCL, dřív je to START (`sample.hold-fall`).
- **Žádný vstupní filtr:** puls 1 taktu na SCL je hodina navíc, na SDA START a STOP (`filter.*`).
- `NOSTRETCH`: přetečení nechá v `DATAR` první bajt, další se ztratí a nastaví `OVR`; master dostává ACK. Při podtečení jde ven obsah posuvného registru, tedy naposled přijatý bajt (adresa čtení 0x75); bajt zapsaný předem se pošle nanejvýš později (dva běhy se liší, `nostretch.*`).
- `STOPF` přijde i po STARTu bez adresy (`analog`, `filter.sda`) a po adresovaném přenosu, i když v něm byl opakovaný START; nepřijde po cizí adrese a po NACK. Opakovaný START uprostřed adresovaného přenosu, po kterém přijde cizí adresa a STOP, je `BERR` (`sample.hold-fall`, `berr.*`).

### Příznaky, registry, BUSY

- `CTLR1` drží bity 0, 4 až 12 a 15; bity 1 až 3 (SMBus) ne. `ACK`, `POS` a `PEC` jen při `PE` = 1. `CKCFGR` nemá bity 12 a 13. Na 0x20 není nic (TRM 13.3 zmiňuje `RTR`). `DATAR` čte, co se do něj naposled zapsalo (`regs.*`).
- **`BUSY`** sleduje sběrnici při `PE` = 1 i bez vlastní adresy (cizí START i nízké SCL), při `PE` = 0 čte 0 (`busy.*`, `analog`). TRM tvrdí opak.
- `SB`, `ADDR` (čtení `STAR1` a `STAR2`), `BTF`, `TxE`, `RxNE`, `AF` podle STM32F1 (`txn.*`). `TRA`, `DUALF`, `GENCALL` maže STOP.
- **Příznak `AF` z dřívějšího přenosu nic nebrzdí** (změřeno 2026-12-31, sonda `firmware/probe_i2c_af`, obě desky, dva běhy, `calibration/2026-12-31/probe-i2c-af-<UID>.log`, Q-055): když ho program po nepotvrzené adrese nesmaže, další zápis (`write`, i 3 ms po NACK a s `FREQ` 48: `late`), čtení (`read1`, `read3`), opakovaný START (`restart`) i přenos bez dat (`scan`) proběhnou stejně jako se smazaným (`cleared`), jen `STAR1` celou dobu čte bit 10. Do M41 emulátor při `AF` = 1 nevysílal a program z Arduina uvázl. CH32V00x podle analogie (neměřeno).
- `ARLO`: master, který vysílá 1, vidí SDA nízko v celé vysoké fázi → `ARLO`, linky pustí. SDA stažená až uprostřed vysoké fáze (> 22 taktů po náběhu) je `BERR` (chybný START), master pokračuje a skončí `AF` (`arlo.*`).
- 10bitová adresa, `ENDUAL` (`DUALF`), všeobecné volání (`GENCALL`) fungují; master na vlastní adresu dostane NACK (`addr.*`).
- `PE` = 0 uprostřed přenosu nic neuvolní (master drží SCL dole, slave drží SCL i ACK), `STAR2` pak čte `BUSY` 0; `PE` = 1 přenos dokončí (`swrst.0`, `swrst.2`). `SWRST` uvolní linky a smaže vše (`swrst.1`).

### PEC, POS, LAST, DMA

- **PEC** = CRC-8 (x⁸ + x² + x + 1) přes adresu a data od STARTu; `STAR2.PEC` ho ukazuje průběžně. Master vysílač s bitem `PEC` pošle po posledním bajtu PEC a bit se smaže. Slave přijímač s bitem `PEC` (nastaveným po posledním datovém bajtu) porovná další bajt: chyba = `PECERR` a NACK; `STAR2.PEC` pak obsahuje CRC včetně přijatého bajtu (0, když sedí). Master přijímač s `POS` a `PEC` kontroluje. **Slave vysílač pošle místo PEC jiný bajt** (0xBF místo 0x94, `pec.3`, `pec.4`), emulátor posílá správný PEC a varuje `W-I2C` (Q-038).
- **POS**: s `POS` = 1 rozhoduje bit `ACK` o bajtu za tím, který se právě přijímá: čtení dvou bajtů podle STM32 funguje (`txn.read2-pos`).
- **LAST**: s `DMAEN` a `LAST` master pošle NACK na bajt, který je pro DMA poslední (`dma.read-last`). Bez `LAST` čte dál; bajt, za kterým je zapsaný `STOP`, dostane NACK (`dma.read`).
- DMA kanály 6 (TX) a 7 (RX) jako v TRM.

### Mapování 1x, analogový režim, standby

- Mapování 1x (SCL PC5, SDA PC6) funguje jako master i jako slave (`remap.*`).
- Analogový režim na SDA: periferie vidí 0, tedy START (`BUSY`); zpět = STOP (`STOPF`). Na SCL: `BUSY` (`analog`).
- Ve standby (E4, E5, `probe_link`): slave, který usne po `ADDR`, drží SCL celé standby dole; po probuzení pokračuje. Bajt, který přijde během standby, slave nepotvrdí.

### Co emulátor nedělá

- **Náběh linky přes pull-up** (sítě jsou ideální, ZADANI.md §6.3): vzestupné hrany jsou o 2 až 4 takty dřív než na čipu a s nimi i vše, co se od nich počítá (perioda je o náběh kratší). Vzorkování v okolí náběhu (`sample.*`) proto vyjde o tolik jinak.
- Kolísání doby uvolnění nataženého SCL (±4 takty) a fáze hodin dvou čipů (±1 takt v reakcích slave).
- PEC slave vysílače, jak ho posílá čip (posílá se správný PEC).
- Krátký START+STOP v téže vysoké fázi (`filter.sda`): čip nastaví jen `STOPF`, emulátor i `BERR`.
- Přenos po NACK bez `POS` (`txn.read2`): čip zůstane v podivném stavu (slave dál `BUSY`), emulátor skončí STOPem.

## Zařízení (`packages/core/src/components/i2cdev.ts`, popis v `docs/BOARD-JSON.md`)

Součástky s chováním (Q-013): shluk na sběrnici se dopočítává na požádání vrstvou sítí. Vývody `scl`, `sda` (open-drain).

| Typ | Co dělá |
|---|---|
| `i2c-device` | obecné zařízení s mapou registrů a zdroji hodnot (náhrada senzorů); první zapsaný bajt = ukazatel registru |
| `eeprom-24c02` | 256 B, stránka 8 B, zápis při STOP, cyklus zápisu `writeCycleNs` (během něj NACK = ACK polling) |
| `ssd1306-i2c` | OLED řadič (`docs/BOARD-JSON.md`, A-043), obraz v UI |
| `i2c-master` | skriptovaný master (protistrana čipu ve slave režimu) |

## Firmwary a testy

- `examples/i2c_oled` (`docs/boards/i2c-oled.json`), `examples/i2c_slave` (`docs/boards/i2c-slave.json`), `firmware/i2c_sensor_read` (`docs/boards/i2c-sensor.json`), `firmware/i2c_eeprom` (`docs/boards/i2c-eeprom.json`), `firmware/multi/i2c_master_slave` (2 čipy; `docs/boards/i2c-bus.gen.mjs`: 1 master a až 16 slave, test v `apps/cli`).
- `packages/core/test/i2c.test.ts`: framebuffer SSD1306, čip jako slave proti skriptovanému masteru, hodnota z UI, natahování hodin zařízením, NACK na neexistující adrese, 24C02 se zápisem stránky a ACK pollingem, dva čipy (kauzální = lockstep), snímek uprostřed přenosu.
- `packages/core/test/i2c-af.test.ts` (M41): sonda `probe_i2c_af` proti čipu řádek po řádku, `firmware/i2c_scan` (hledání adres jako knihovna `Wire` z Arduina, potom zápis a čtení 24C02 s nesmazaným `AF`), kauzální = lockstep a počet úseků plánovače.
- `firmware/multi/i2c_master.h`: jednoduchý master s dotazováním (pro vlastní firmwary).
