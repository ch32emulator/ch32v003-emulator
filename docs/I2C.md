# I2C1 a zařízení I2C (M13)

## Periferie čipu (`packages/core/src/peripherals/i2c.ts`)

- Registry podle TRM 13.11 (`I2C_TypeDef`, ch32v003hw.h): `CTLR1`, `CTLR2`, `OADDR1`, `OADDR2`, `DATAR`, `STAR1`, `STAR2`, `CKCFGR`. Programovací model je model STM32F1 (stejné bity a sekvence mazání příznaků), co TRM nechává otevřené, je v A-042.
- Piny: `AFIO_PCFR1` `I2C1REMAP1:I2C1RM` 00 → SCL PC2 / SDA PC1, 01 → PD1 / PD0, 1x → PC5 / PC6. Periferie linku stahuje k 0 nebo ji uvolní; pin musí být alternativní funkce open-drain a deska musí mít **pull-up** (komponenta `pullup`), jinak linka plove (A-015) a sběrnice nefunguje.
- **Master:** vlastní generátor hodin (událost `I2C1_RUN`), periody z `CKCFGR` (A-042). SDA se mění po sestupné hraně SCL, vzorkuje se v náběžné hraně čtením sítě (pravidlo 1, §6.4: když protistrana ještě nedoběhla, událost počká, `Scheduler.setSyncCheck`). Natahování hodin protistranou, arbitráž (ARLO), NACK (AF), opakovaný START, 7- a 10bitová adresa, BTF, DMA (kanály 6 a 7).
- **Slave a monitor sběrnice:** přijímač z historie SDA a SCL (§6.4 pravidlo 4, události `I2C1_PLAN`), reakce (ACK, datové bity, natažení SCL, příznaky ADDR, RxNE, TxE, BTF, STOPF, BERR, AF, OVR) přicházejí 3 takty po hraně (`I2C1_ACT`). Běží jen když jde periferii adresovat (`OADDR1`, `OADDR2.ENDUAL`, `ENGC`) nebo master čeká na natažené SCL; pak jsou SDA a SCL citlivé vstupy s lookaheadem 40 ns.
- **Konec úseku:** když periferie začne hlídat sběrnici uprostřed úseku plánovače, úsek skončí po rozpracované instrukci (`ChipContext.endSlice`), aby se horizonty spočítaly znovu.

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
- `firmware/multi/i2c_master.h`: jednoduchý master s dotazováním (pro vlastní firmwary).
