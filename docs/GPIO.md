# GPIO, AFIO a EXTI (podle čipu, M16)

`packages/core/src/peripherals/gpio.ts`, `afio.ts`, `exti.ts`, `lsi.ts`, vstup pinu `nets/netset.ts` (`InputNet`); TRM kap. 6.4, 6.5.1 a 7; předpoklady A-010, A-015, A-036 (`docs/ASSUMPTIONS.md`), rozpory s TRM Q-033.

Změřeno 2026-12-16 na deskách A i B, na každé dva běhy (`firmware/probe_gpio_a`, `probe_gpio_b`, záznamy `calibration/2026-12-16/probe-gpio-*.log`); emulátor se tím řídí (`packages/core/test/gpio-chip.test.ts`). V závorce je jméno případu sondy (a, b = která sonda).

**CH32V00x není změřený** a chová se v emulátoru dál postaru: varianta `v00x` periferií GPIO, AFIO a EXTI v popisu čipu. Nic z toho, co je níž, pro něj neplatí.

## Registry

- **`LCKR` na čipu není.** Čte se vždy jako 0 a sekvence z TRM 7.3.1.6 nic nezamkne, ani provedená v šesti taktech po sobě, ani na portech A, C a D (a `lckr.hold`, `lock.*`). Emulátor při zápisu ohlásí `W-GPIO-LCKR`.
- V `CFGLR` a `OUTDR` jsou jen bity pinů, které čip má: port A jen PA1 a PA2, po resetu tedy `0x440`, ne `0x44444444` (a `reset.a`, `cfglr.a`, `outdr.a`). Rezervovaný kód `CNF` = 11 se uloží.
- **Zápis bajtu nebo půlslova se rozkopíruje do celého registru**, u GPIO, AFIO i EXTI (a `w.*`). `BSHR` zapsaný po bajtech tak nastaví piny, které měl nulovat (`BS` vyhrává), a bajtový zápis do `INTFR` smaže i příznaky čar 8 a 9. Čtení bajtu je v pořádku (a `r.cfglr`).
- **Bez hodin portu se zápisy ztratí** a čtení vrátí to, co dalo poslední čtení téhož portu; pin budí dál svou úroveň a dál jím procházejí i výstupy časovače (a `clock.read`, `clock.write`, `clock.pin`). Stejně AFIO bez `AFIOEN`; přemapování a `EXTICR` při tom platí dál (a `clock.afio`, `remap.clock`).
- **EXTI žádné hodiny nepotřebuje:** registry jdou psát i číst bez `AFIOEN` a hrany se hlásí i bez hodin portu (a `clock.afio`, b `no-clock`).
- `RCC_APB2PRSTR` drží port ve stavu po resetu, zápisy se při tom ztrácejí (a `rst.*`). `AFIORST` vynuluje `PCFR1` a `EXTICR`, EXTI nechá být (a `rst.afio`).

## Pin

- **Analogový režim odpojí pin od všech číslicových vstupů:** nejen `INDR`, ale i EXTI, záchytu a `ETR` obou časovačů (a `path.0`). Vstup vidí 0, takže přepnutí pinu s úrovní 1 do analogového režimu je **sestupná hrana** a návrat vzestupná (a `to-analog.1`, b `false.analog`, `capture.analog`). Pro USART, SPI a I2C je to odvozené, jejich vstupy jsou na vyhrazených pinech.
- Rezervovaný vstupní režim (`CNF` = 11) je plovoucí vstup bez pullu (a `in.12`, `z.reserved`).
- **Víc periferií na jednom pinu:** výstupy se **sčítají logicky (OR)**, na pořadí zapnutí nezáleží (a `af.*`, 15 dvojic: TIM1, TIM2, TX a CK USARTu, MCO, SDA). Vypnutý výstup se neúčastní. MCO je proto na PC4 vidět, jen když je druhý výstup v 0.
- Kdo pin budí, když jeho periferie mlčí (a `z.silent`): CK a MCO nikdo, SDA s `PE` = 1 drží 1 (s otevřeným kolektorem tedy nic), bez `PE` nic.
- **NSS jako výstup SPI** (`SSOE`): 1, od prvního přenosu 0 až do vypnutí `SPE` (a `nss`). TRM 14.2.1 mluví o 0 při vysílání.
- **PD7 čte 1** (a `pd7`): je to NRST a má vlastní pull-up. Emulátor ho má, dokud `RST_MODE` v option bytes není 11. PD1 (SWIO) čte 1 kvůli programátoru, emulátor 0.
- Zápis `BSHR` je na pinu hned, záchyt časovačem ho vidí ve všech třech rychlostech `MODE` ve stejném taktu, s otevřeným kolektorem i při zapnutí výstupu přes `CFGLR` (b `capture.*`).

## AFIO

- `PCFR1` drží bity podle TRM (a `pcfr1`).
- Kód 01 v `EXTICR` (port B) a piny, které čip nemá (PA0, PA3), dávají čáře stálou úroveň 0 (a `exticr.*`).
- **`PA12_RM` = 1 vezme PA1 a PA2 všem funkcím:** nebudí, pull nemají, `INDR` i EXTI vidí 0, výstupy TIM1 neprojdou (a `pa12.1`, `pa12.edge`). `CFGLR` a `OUTDR` zůstanou a po vynulování bitu hned zase platí.
- **`TIM1_IREMAP` = 1 dá na vstup TIM1 CH1 signál LSI** místo pinu, v každém přemapování, i pro filtr a hodiny čítače; výstupu CH1 se nedotkne (a `lsi.*`, `val.lsi.*`). Bez běžícího LSI nepřijde žádná hrana.
- **Přemapování vstupu časovače za běhu je hrana**, když se úrovně starého a nového pinu liší (a `map.input`, b `capture.remap`). Výstup se přestěhuje hned (a `map.old`, `map.new`).

LSI naměřené proti HSI: deska A 116,6 kHz, deska B 122,0 kHz, střída 50 %. Emulátor má typických 128 kHz.

## EXTI

- **Falešnou hranu vyrobí všechno, co čáře změní úroveň**, i když se žádný pin nehnul: přepnutí `EXTICR`, `AFIORST`, analogový režim, `PA12_RM` (b `false.*`). Naopak zapnutí `RTENR`, `FTENR` nebo `INTENR` při úrovni 1 hranu nevyrobí, ani vypnutí hodin portu nebo AFIO. Před změnou čáry ji vypni v `INTENR`, nebo potom smaž `INTFR`.
- Hrana, která přišla při `INTENR` = 0, je pryč (b `late.edge`).
- **`SWIEVR` je úroveň:** když stojí na 1 a `INTENR` se zapne až potom, příznak se nastaví (b `late.sw`). Bit vynuluje zápis 1 do `INTFR` (i s příznakem) nebo zápis 0 (příznak zůstane). Druhý zápis 1 bez smazání nic neudělá (b `sw.again`).
- Příznak je v `INTFR` vidět 2 takty po hraně na pinu (b `edge.*`), stejně po zápisu `SWIEVR` (měřeno přes přerušení, `CAL J4.EXTI.*`).
- **Závody** (b `window.*`, hrana v taktu `h`): vypnutí `INTENR` nebo `RTENR` v taktu `h + 1` přijde pozdě, příznak se nastaví; zapnutí do taktu `h + 2` hranu ještě zachytí; smazání `INTFR` v taktu `h` a později příznak smaže i tehdy, když ještě není vidět. Hrana o takt později se neztratí.
- Zachytí i pulz dlouhý 1 takt, vzestupnou i sestupnou hranu (b `pulse.*`).
- Pozdní smazání příznaku těsně před `mret` druhý vstup do obsluhy nevyvolá, ani bez jediného `nop` (b `late-clear.*`; obsluha ve SRAM).
- `EVENR` budí `WFE` i bez `INTENR` a událost před `wfe` se pamatuje; `wfi` událost neprobudí (b `sleep.*`).

## Plovoucí pin a slabý pull

Emulátor to **nenapodobuje** (rozhodnutí P7 a): plovoucí pin čte 0 a hlásí A-015, pull platí hned. Na čipu (b `val.*`):

| Co | Deska A | Deska B |
|---|---|---|
| pin, který od resetu nikdo nebudil | 0, 256 čtení z 256 | totéž |
| pin nabitý na 0 a odpojený | drží 0 déle než 10 s | totéž |
| pin nabitý na 1 a odpojený | 1,3 s (PA1) až 8,1 s (PD4) | 1,1 s (PD0) až 8,4 s (PD4) |
| počet hran EXTI při tom pomalém poklesu | PD0 11 až 14 tisíc, PD2 40 až 50 tisíc, PD3 kolem 5 tisíc, PA1 a PD4 jedna | PD0 7 až 8 tisíc, PD2 45 až 55 tisíc, PD3 kolem 5 tisíc, PA1 a PD4 jedna |
| pull-up proti nabité 0 | 8 až 14 taktů (0,17 až 0,29 µs) | 8 až 13 taktů |
| pull-down proti nabité 1 | 16 až 28 taktů (0,33 až 0,58 µs) | 16 až 27 taktů |

- Po pullu i po výstupu drží pin stejně dlouho.
- **PC0 se chová jinak na obou deskách:** z 1 spadne do 1 µs a vnitřní pull-up ho nezvedne. Něco na desce ho stahuje k zemi, není to vlastnost čipu. Sondy proto PC0 používají jen jako výstup.
- Příklad `cap_touch_exti` měří dobu přeběhu přes pull, v emulátoru proto dá nulovou citlivost.

## Co se neměřilo

- Vliv analogového režimu na RX, SCK, MOSI, SCL, SDA a na spoušť ADC z pinu (vyhrazené piny, nebo pin nejde v tom režimu budit); viz [ukoly/U3-dve-desky.md](ukoly/U3-dve-desky.md).
- `SWCFG` = 100 (programátor by ztratil čip), režimy PD1 a PD7, strmost hran, proud výstupů.
- Obsluha s `HPE` u pozdního smazání příznaku; CH32V00x.

## Jak to dělá emulátor

- **Vstup pinu** je `InputNet`: stejný vodič jako síť, k němu brána s vlastní historií. Dokud brána drží LOW, čte se 0. Všechny číslicové vstupy (INDR, EXTI, TIM, USART, SPI, I2C) berou `Gpio.inputNet(i)`, takže hranu z přepnutí režimu najdou v historii jako každou jinou a platí pro ni i krok zpět a relace. Analogové čtení (ADC, OPA) bere síť přímo.
- **Výstupy periferií:** každá má na pinu svou úroveň (`AfSource`), `Gpio.afOut` je sečte. CH32V00x má jednu společnou (platí poslední zápis).
- **LSI** je signál podle času jako MCO (`ClockDriver`), na vlastní síti mimo desku.
