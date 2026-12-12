# WCH-LinkE jako mezičlánek: co na čipu mění a jak se tomu vyhnout

Sepsáno 2026-12-12 po měření na CH32V003F4P6 (druhý kus, UID `db0dabcd-454dbe73`), WCH-LinkE firmware 2.18, `minichlink` z ch32fun `6fb28a8`. Firmware: `firmware/wake_probe`, `firmware/wake_sweep`; výstupy `calibration/2026-12-12/wake_*.log`. U každého bodu je napsáno, jestli jsme ho **změřili**, nebo ho jen **uvádějí jiní**.

## Krátce: pravidla

1. **Chování „jako v provozu“ testuj až po odpojení napájení**, ne po nahrání ani po resetu. Ladicí modul zůstává po nahrání zapnutý.
2. **Firmware, který se měří sám, ať si výsledek uloží do flash** a vypíše ho při dalším připojení (`firmware/wake_probe` je vzor). Každé připojení `minichlink` čip restartuje.
3. **Terminál `-T` ukonči čistě**, nebo po něm pusť `minichlink -i`. Jinak se další příkaz (třeba vypnutí napájení) může tiše neprovést.
4. **Firmware s `printf` přes ladicí drát hlídej `DidDebuggerAttach()`.** Bez programátoru se může zaseknout nebo hodně zpomalit.
5. **Do firmwaru se spánkem standby dej na začátek prodlevu** (několik sekund), ať jde čip znovu naprogramovat.

## Co programátor mění

| Jev | Stav | Jak se vyhnout |
|---|---|---|
| Připojení nastaví `DBGMCU_CR` (CSR 0x7C0) na 0x300: watchdogy stojí, když debugger zastaví jádro. Bez programátoru je 0. | změřeno; význam bitů RM V1.9 kap. 18.2.1 (RM V1.3 má bity jinde) | watchdog zkoušet bez ladění |
| Každé spuštění `minichlink` (i `-T`) čip restartuje. Čtení RAM ho umí restartovat také. | `-T` změřeno; čtení RAM [ch32fun #901](https://github.com/cnlohr/ch32fun/issues/901) | výsledky ukládat do flash; pro opakované čtení jeden dlouhý GDB server (`-G`) |
| `DMDATA0/1` bez programátoru **nejdou zapsat** a čtou se jako náhodná, pro kus stálá hodnota (u nás 0x7B3595F3). Když má bit 7 = 1, `while(!DebugPrintfBufferFree())` nikdy neskončí a každý znak `printf` čeká na timeout. | změřeno: hodnota a nezapisovatelnost; důsledky [ch32fun #909](https://github.com/cnlohr/ch32fun/issues/909) | `if (DidDebuggerAttach())` před ladicím výpisem |
| Po odpojení bez vypnutí napájení zůstane v `DMDATA0` jiná hodnota (u nás 0xFFFFFF07) než po studeném startu. | změřeno | testovat po vypnutí napájení |
| Vypnutí napájení (`-t`, `-f`) se tiše neprovede, když předchozí `minichlink` skončil násilně. Po čistém konci stačí 1 s. | změřeno 5 pokusy; příčina neznámá | nejdřív `minichlink -i`, pak `-t -f`; ověřit podle obsahu RAM |
| `minichlink -3` se k čipu připojí dřív, než ho zapne. `-k3` ho zapne bez ladění. | zdroj `minichlink.c` (`skip_startup`), změřeno | na studený start `-k3` |
| Po standby přestane ladicí port odpovídat, i když čip běží dál. Terminál pak donekonečna opakuje poslední znaky. | změřeno | reset (`minichlink -T` / `-i`), výsledky do flash |
| Po nahrání nejde dosáhnout nejnižší spotřeby ve standby, dokud se nevypne napájení. Podle jednoho měření stačí vynulovat `dmactive` v `dmcontrol`. | jen jiní: [ch32fun #233](https://github.com/cnlohr/ch32fun/issues/233), [Arduino fórum](https://forum.arduino.cc/t/ch32v003p4-sleep-and-wakeup/1290315); my spotřebu neměřili | vypnout a zapnout napájení |
| Ladění přes GDB v `minichlink` je nestabilní. | jen jiní: [ch32fun #246](https://github.com/cnlohr/ch32fun/issues/246) | – |

Standby s hodinami: v obou případech (po nahrání i po studeném startu) se SysTick ve standby zastavil a čip se probudil časovačem AWU, takže samotný přechod programátor nerozbil.

## Co programátor **nezpůsobuje**: pomalé probuzení z `wfi`

Po skutečném zapnutí napájení, kdy se ladicí modul vůbec neaktivoval (`dcsr` 0x40000003, náhodná RAM, první start), vyšlo probuzení stejně jako s programátorem. LinkE byl při tom fyzicky zapojený a napájel desku; úplně bez něj to ověřené není.

**Je to vlastnost čipu:**

- Čip se ze spánku (`wfi`, režim Sleep) probouzí jen v okamžicích na pevné mřížce počítané od usnutí: první asi po **65 µs**, další vždy po **603 taktech HSI (25,1 µs)**.
- Od žádosti o přerušení k obsluze tak uplyne **22 až 47 µs**, u velmi krátkého spánku až 64 µs. Bez spánku (čekání ve smyčce) je to 8–10 taktů, tedy 0,2 µs.
- Stejné pro HCLK 48, 24 i 8 MHz (v čase), pro obsluhu ve flash i v RAM, pro SysTick i TIM2, s vypnutým PLL, s `SRAMEN` = 0 i s `DBGMCU_CR` 0 nebo 1.
- Datasheet (V1.1 i V1.8, tab. 3-13) uvádí typicky 30 µs, což do rozsahu sedí. Že jde o mřížku, jsme nikde popsané nenašli.

**Pro firmware:** když na rychlosti reakce záleží, nečekej ve `wfi`, ale ve smyčce. Když reakce do ~50 µs stačí, `wfi` nevadí.

**Pro emulátor:** současný parametr `irq.wake` (2 takty) tohle nevyjádří ani po změně čísla, je potřeba nová část modelu (Q-025).

## Vedlejší nálezy ze studeného startu

- **`RSTSCKR` po zapnutí napájení ukazuje jen softwarový reset** (0x10000000), ne `PORRSTF`. Nejspíš proto, že čip po zapnutí projde továrním bootloaderem (`START_MODE` = 1 v option bytes), který ho resetuje do uživatelského programu. Firmware tedy zapnutí od softwarového resetu podle `RSTSCKR` nepozná. Emulátor po zapnutí dává 0x0C000000 (Q-025).
- `RCC_CFGR0` = 0x20 (HCLK 8 MHz) i po zapnutí napájení (Q-004).
- RAM po zapnutí je pro daný kus z velké části stejná, mezi starty se liší jednotlivé bity.
