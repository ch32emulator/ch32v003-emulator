# Formát `board.json` (verze 3)

Příklady: `docs/boards/*.json` (ve verzi 2 s `part`, nové součástky ukazuje `button-two-leds.json` ve verzi 3; příklad pro každou součástku určuje `apps/desktop/src/lessons/partExamples.ts`) a `examples/vscode/*/board.json` (desky projektů pro VS Code).

Konfigurace desky (ZADANI.md §6.1): čipy, součástky a sítě. `core` ji dostává jako data (`parseBoardJson` → `BoardSpec` → `specToBoardConfig` → `new Board(...)`); soubory (JSON i firmware, který zmiňuje) čte desktop (`apps/desktop/src/utility/loadBoard.ts`) nebo `apps/cli` (M8). Aplikace desku s chybějícím souborem firmwaru otevře bez něj (chyba v liště a varování `W-ELF` u čipu), `apps/cli` skončí chybou. **Save board…** (`saveBoard.ts`) zapíše cesty relativně k nově zvolenému místu; obraz bez vlastního souboru (příklad, lekce) uloží do složky `<jméno desky>.firmware` vedle `board.json`. Formát se verzuje polem `formatVersion`: **3** (od M28: napájecí symboly, rezistor, druhý vývod LED a tlačítka, napájecí vývody, kresba `layout`). **Verze 1 a 2 se čtou dál** beze změny významu (1 = 2 bez `part`); co patří až do verze 3, je v nich chyba. Ukládá se vždy verze 3. Jiná verze je srozumitelná chyba. Příklady: `docs/boards/*.json`. Spuštění: `EMU_BOARD=docs/boards/blink-leds.json pnpm dev`, nebo **Open board…** v hlavním okně.

```jsonc
{
  "formatVersion": 3,
  "name": "volitelný název",
  "profile": "dev",               // dev (výchozí) | standalone, ZADANI.md §6.8
  "seed": 0,                      // semínko desky (losování, §6.8)
  "batchNs": 1000000,             // délka dávky; výsledek na ní nesmí záviset
  "scheduler": "causal",          // causal (výchozí) | lockstep (pomalá reference, stejný výsledek), docs/CAUSAL.md
  "variations": true,             // režim variací (§6.8): true / false, nebo { "items": { "hsi": false, … }, "hsiRange": "room" | "full" }; výchozí podle profilu
  "chips": [
    {
      "id": "chip0",              // písmena, číslice, - a _; jedinečné v celé desce
      "part": "CH32V003F4P6",     // díl = čip a pouzdro (od verze 2; výchozí CH32V003F4P6), seznam v CHIPS.md
      "firmware": "blink.elf",    // cesta k ELF, relativně k souboru desky
      "gdbPort": 3333,            // port GDB serveru (M5), výchozí 3333 + index čipu
      "timing": "calibrated",     // calibrated (výchozí) | instruction | { "model", "table": id / soubor / tabulka } (M24, TIMING.md)
      "debuggerAttached": true,   // přepisuje profil (A-019)
      "strict": false,            // přepisuje profil (tolerantní / přísný režim, §11)
      "ramInit": { "mode": "random" },   // zero | fill (+ "byte") | random, přepisuje profil
      "clock": { "hsiHz": 24300000, "lsiHz": 116600 },   // skutečná frekvence HSI / HSE / LSI v celých Hz a doby náběhu v ns (ClockConfig); platí místo losované hodnoty
      "uid": [1, 2, 3],           // ESIG UID, výchozí odvozené z indexu čipu
      "debugHostDelayCycles": 64  // zpoždění emulovaného hostitele printf (A-018)
    }
  ],
  "components": [ /* viz níže */ ],
  "nets": [
    { "id": "BTN", "pins": ["chip0.PD3", "pu.a", "sw1.a"] }   // chipId.PXn, chipId.VDD / chipId.VSS nebo komponenta.vývod
  ],
  "layout": { /* kresba editoru, nepovinná, viz níže */ }
}
```

## Sítě

Síť je ideální drát (bez zpoždění a délky, ZADANI.md §6.3). Členem je pin čipu `chipId.PXn` (PA1–PA2, PC0–PC7, PD0–PD7) nebo vývod součástky `idSoučástky.vývod`. Pin musí být v pouzdru dílu **vyvedený**, jinak je to chyba načtení. U **sdruženého vývodu** (`CH32V003J4M6`, vývod 8 = PD1 + PD4 + PD5) stačí uvést jeden z jeho GPIO, na síti jsou pak všechny; dvě různé sítě na jednom vývodu jsou chyba ([CHIPS.md](CHIPS.md)). Pin, který v žádné síti není, má vlastní vnitřní síť. Pin ani vývod nesmí být ve dvou sítích. Síť smí spojovat **piny různých čipů** (od M8, `docs/LOCKSTEP.md`): deska běží v lockstepu na jedné časové ose, ve stejné nanosekundě rozhoduje klíč `(čas, index čipu, pořadí)`. Příklady: `docs/boards/uart-ping.json` (dva čipy po USART), `docs/boards/uart-ring.gen.mjs` (kruh z `n` čipů, generátor).

Hodnota sítě: silný budič (push-pull, součástka) převáží slabý (pull-up/pull-down, vstup s pull režimem). Dva silné budiče s různou hodnotou jsou **zkrat** (A-016: varování, v přísném režimu zastavení čipu s důvodem `fault`; čte se nízká úroveň). Síť bez budiče (plovoucí vstup) čte 0 s varováním A-015.

## Napájení, rezistory, LED a tlačítka (verze 3)

Pravidla schválil zadavatel v Q-044; vyhodnotí se jednou při stavbě desky (`core/src/board/wiring.ts`), emulátor nepočítá proudy ([ASSUMPTIONS.md](ASSUMPTIONS.md) A-059, A-060).

- **`gnd`, `vdd`:** silný budič 0 a 1, na desce jich smí být libovolně.
- **`resistor`:** k napájecímu symbolu je to pull-up nebo pull-down druhého konce; mezi dvěma signály **obě sítě spojí** do jedné. Ta má jméno sítě s vývodem čipu (jinak té, která je v souboru dřív) a ostatní jména se ukazují u ní. Dělič napětí se nepočítá (`ERC-009`).
- **`led`** s `a` a `k`: svítí, když je anoda buzená do 1 a katoda do 0.
- **`button`** s `a` a `b`: jeden vývod na `gnd` nebo `vdd` (i přes rezistor), stisk budí druhý. Mezi dvěma signály nedělá nic (`ERC-010`).
- **Nezapojený vývod je nezapojený** a `ERC-010` to řekne. Zkrácený zápis bez symbolu je `"to": "gnd"` (LED), `"to": "gnd"` nebo `"vdd"` (tlačítko); spolu se zapojeným druhým vývodem je to chyba. Ve verzích 1 a 2 chybějící `to` znamená `gnd` a při uložení se doplní.
- **Napájení:** `chip0.VDD` a `chip0.VSS`, u zařízení vývody `vdd` a `gnd`. Nezapojené se bere jako napájené. Čip zapojený na `vdd` má jeho napětí (`chips[].vdd` pak neplatí, `ERC-011`).
- **Deska se nepostaví**, když je na jedné síti `gnd` a `vdd`, dvě různá napětí, VDD čipu na zemi nebo VSS na napájení. Soubor jako takový je v pořádku a jde uložit.

## Kresba (`layout`, verze 3)

```jsonc
"layout": {
  "items": { "chip0": { "x": 10, "y": 8 }, "led1": { "x": 30, "y": 8, "rotate": 90 } },   // čipy a součástky podle id; rotate 0 (výchozí), 90, 180, 270 po směru hodin
  "wires": [{ "from": "chip0.PD6", "to": "#j1", "points": [[20, 9], [20, 12]] }],          // konce jako v nets, nebo #jméno uzlu; points jsou ohyby od from k to
  "junctions": { "j1": { "x": 20, "y": 15 } }                                              // místa, kde se dráty potkají mimo vývod
}
```

Souřadnice jsou celá čísla v krocích mřížky, `x` doprava, `y` dolů; `x`, `y` v `items` je **levý horní roh součástky tak, jak je natočená**. **Emulátor kresbu nečte** (`specToBoardConfig` ji vynechá), není proto ani v souboru relace a běh nemění. Kontroluje se jen tvar. Při rozporu platí `nets`: neznámé jméno v kresbě není chyba, srovná to editor (M29).

## Součástky

Typy, vývody, parametry s mezemi a výchozími hodnotami jsou jako data v katalogu `core/src/components/catalog.ts` (`COMPONENT_CATALOG`). Čte ho kontrola souboru (parametry od verze 3) i editor desky. **Nová součástka = záznam v katalogu a její model**; shodu hlídá `wiring.test.ts`.

| `type` | Vývody | Parametry | Popis |
|---|---|---|---|
| `gnd` | `p` | | zem (verze 3) |
| `vdd` | `p` | `volts` (1,8–5,5, výchozí 3,3) | napájení (verze 3) |
| `resistor` | `a`, `b` | `ohms` (jen informativní, výchozí 10 000) | pull-up, pull-down, nebo spojení dvou signálů (verze 3) |
| `pullup`, `pulldown` | `a` | `ohms` (jen informativní) | slabý budič na VDD / GND |
| `button` | `a`, `b` (verze 3) | `to`: `gnd` / `vdd`, jen když `b` není zapojené | tlačítko (spínač) mezi signálem a GND / VDD; stisknuté budí silně, uvolněné nic. Stav z UI přes deník vstupů, mění se na hranici dávky (§6.6) |
| `led` | `a` (anoda), `k` (katoda, verze 3) | `color`, `to`: `gnd`, jen když `k` není zapojené | jen vizualizace (jas = podíl posledních 50 ms, kdy svítí); nebudí síť |
| `generator` | `out` | `waveform` | silný budič, čistá funkce času desky |
| `gate` | `a` (vstup), `y` (výstup) | `fn`: `buf` (výchozí) / `not`, `delayNs` (celé ≥ 1, výchozí 10) | hradlo se zpožděním (transportní: kratší puls projde zpožděný), výstup push-pull. Součástka s chováním (Q-013): dopočítává se na požádání ve shluku |
| `i2c-device` | `scl`, `sda` | `address` (7 bit, 0x08–0x77), `size` (≤ 256), `registers` (`{"0x10": 85}` nebo pole od 0), `autoIncrement` (výchozí `true`), `values` (`[{ "name", "reg", "bytes" 1–4, "value", "order": "msb"/"lsb" }]`), `holdNs` (50), `stretchNs` (0) | obecné zařízení I2C s mapou registrů (docs/I2C.md); první zapsaný bajt je ukazatel registru, čtení od ukazatele; zdroje hodnot mění UI (`setDeviceValue`) |
| `eeprom-24c02` | `scl`, `sda` | `address` (0x50–0x57), `writeCycleNs` (5 000 000), `data` (počáteční obsah, jinak 0xFF), `holdNs` | EEPROM 24C02: zápis bajtu a stránky (8 B), čtení aktuální, náhodné a sekvenční, ACK polling během cyklu zápisu |
| `ssd1306-i2c` | `scl`, `sda` | `address` (0x3C / 0x3D), `height` (řádky panelu 32 / 64, výchozí 64), `holdNs` | OLED řadič SSD1306 na I2C (řídicí bajt Co, D/C#); obraz v UI (A-043) |
| `i2c-master` | `scl`, `sda` | `clockHz` (100 000), `startNs` (1 000 000), `script` (`[{ "address", "write": [..], "read": n, "delayNs" }]`), `repeat` | skriptovaný master I2C (protistrana čipu jako slave), respektuje natahování hodin |
| `spi-device` | `sck`, `mosi`, `miso`, `cs` | `mode` (0–3), `size` (≤ 128), `registers`, `values` (jako `i2c-device`), `holdNs` (5) | obecné zařízení SPI (docs/SPI.md): příkazový bajt (bit 7 čtení, bity 6..0 registr) a data; MISO jen při CS = 0 |
| `ssd1306-spi` | `sck`, `mosi`, `cs`, `dc`, `res` | `height` (32 / 64), `holdNs` | OLED řadič SSD1306 na 4vodičovém SPI (režim 0, D/C# s 8. bitem, RES# nízko = reset); obraz v UI |
| `serial-monitor` | `rx`, `tx` (oba nepovinné) | `baud` (300 až 3 000 000, výchozí 115 200), `vdd` | sériový monitor 8N1 (verze 3, M42, A-065); `rx` patří na TX čipu, `tx` na jeho RX. Přijatý text jde stejnou cestou jako konzole, pod jménem součástky (`console:monitor1:text` v `emu run`). Vstupy `setDeviceValue`: `send` (až 3 bajty, počet v nejvyšším bajtu), `baud` |
| `encoder` | `a`, `c` (společný), `b`, `sw` (nepovinný) | `edges` (hran na západku, 2 / 4), `stepNs` (20 000 000), `bounceNs` (zákmity, 0) | otočný enkodér s tlačítkem (verze 3, M40, A-063); `c` na `gnd` nebo `vdd`. Vstupy `setDeviceValue`: `cw` a `ccw` (počet západek), `press` (0 / 1) |
| `ds18b20` | `dq` | `temperature` (−55 až 125 °C, výchozí 25), `resolution` (9 až 12 bitů), `serial` (48 bitů, výchozí ze jména) | teploměr na sběrnici 1-Wire (verze 3, M40, A-064). Vstup `setDeviceValue`: `temperature` v šestnáctinách stupně nad −55 °C |
| `seven-segment` | `a` až `g`, `dp` (nepovinný), `com` | `common` (`cathode` / `anode`), `color` | jedna číslice; segment svítí jako LED (verze 3, M39, A-062) |
| `seven-segment-4` | `a` až `g`, `dp` (nepovinný), `d1` až `d4` | `common`, `color` | čtyři číslice se společnými segmenty, program je přepíná (verze 3, M39) |
| `buzzer` | `a` (+), `k` (−) | `kind` (`passive` / `active`), `toneHz` (tón aktivního, výchozí 2300) | bzučák; UI ukazuje frekvenci a na přání ji hraje (verze 3, M39, A-062) |
| `ws2812` | `din`, `dout` (nepovinný) | `count` (1–256, výchozí 8), `columns` (LED v řádku matice, bez něj jeden řádek), `serpentine` (každý druhý řádek běží zpátky), `order` (`GRB` / `RGB`), `resetNs` (50 000) | pásek nebo matice barevných LED (verze 3, M38, A-061); bity navíc jdou na `dout`; obraz v UI |
| `spi-master` | `sck`, `mosi`, `miso`, `cs` | `clockHz` (100 000), `mode`, `startNs`, `script` (`[{ "write": [..], "read": n, "delayNs" }]`), `repeat` | skriptovaný master SPI (protistrana čipu jako slave) |

`generator.waveform`:

- `{ "kind": "square", "periodNs": 1000000, "duty": 50, "offsetNs": 0, "startLevel": 0 }`: perioda v celých ns (≥ 2), `duty` v % (0–100 bez mezí) je podíl periody v úrovni `startLevel`, před `offsetNs` je opačná úroveň;
- `{ "kind": "edges", "initial": 0, "edges": [{ "tNs": 100000, "level": 1 }, …], "repeatNs": 0 }`: deterministický seznam hran (časy rostoucí, celé ns), volitelné opakování po `repeatNs`.

**Součástky s chováním** (`gate`, od M13 zařízení I2C / SPI): součástky spojené sítěmi, které samy budí, tvoří **shluk**. Plánovače desky ho nespouštějí; vrstva sítí ho posune na požádání, nejdál tam, kam jsou hotové historie jeho vstupů (`docs/CAUSAL.md`, Q-013). Reakce součástky na změnu vstupu nastane nejdřív o 1 ns později (zpoždění šíření).

Pořadí událostí ve stejné nanosekundě určuje klíč `(čas, index, pořadí)` (§6.2): součástky mají indexy za čipy (N + pořadí v `components`), proto čtení čipu přesně v čase hrany generátoru hranu ještě nevidí.

## Vstupy z UI a deník

Součástka, která budí síť (`generator`, `button` k VDD, `pullup`, `gate`) a není zapojená na symbol `vdd`, může mít `"vdd": 5` (napájení v V): zdroj pravidla `ERC-005` (přepětí na vstupu, [CHIPS.md](CHIPS.md)); čip má `vdd` v položce `chips[]` (výchozí 3,3 V). **Díl** čipu je `part` (CH32V003F4P6 výchozí, CH32V002F4P6, CH32V004F6P1, CH32V005F6P6, CH32V006F8P7, CH32V007E8R6 a další, seznam v [CHIPS.md](CHIPS.md) a [V00X.md](V00X.md)); firmware musí být přeložený pro jádro dílu.

VDD čipu (`setChipVdd(čip, V)`: reference ADC a PVD, M14) a selhání krystalu HSE (`failHse(čip)`: clock security system) se zapisují do deníku jako `{ kind: 'vdd', chipId, volts }` a `{ kind: 'hseFail', chipId }` a platí od nejbližší hranice dávky.

Hodnota obecného zařízení (`setDeviceValue(componentId, name, value)`, M13) jde do deníku jako `{ kind: 'deviceValue', componentId, name, value }`; zařízení ji dostane jako svou událost na nejbližší hranici dávky.

Tlačítko a vynucení pinu (`setButton`, `setPin`) dostanou čas **nejbližší hranice dávky** a jdou do deníku vstupů (§7.1): `{ kind: 'button', componentId, pressed }`, `{ kind: 'pin', chipId, pin, drive }`. Vynucení pinu je silný budič `0` / `1` (nebo `z` = pustit) navíc na síti pinu.

## Více čipů a kontroly (M8)

- `id` čipů, součástek a sítí jsou jedinečné, členy sítě jsou existující piny (`PA1`–`PA2`, `PC0`–`PC7`, `PD0`–`PD7`) a vývody součástek, pin je nejvýš v jedné síti. Chyba je `BoardConfigError` s přesnou zprávou (např. `net "X": chip "c0" has no pin "PA5"`).
- **Porty GDB**: výchozí `3333 + index čipu`; dva čipy na stejném portu (i výslovném a výchozím) jsou chyba.
- `clock`: `hsiHz`, `hseHz` (celé Hz), `lsiHz` (celé Hz, 50 000…300 000, výchozí 128 000: IWDG, AWU a LSI na vstupu TIM1; datasheet dovoluje 100 až 150 kHz), `hseAvailable` (boolean), `hseTolerancePpm` (0…10000, výchozí 50), `hsiStartupNs`, `hseStartupNs`, `pllStartupNs`, `lsiStartupNs` (celé ns); neznámé nebo neceločíselné hodnoty jsou chyba. **Výslovné `hsiHz` a `lsiHz` mají přednost před losovanými** (režim variací je pak pro čip nelosuje). **`hseHz` je jmenovitá frekvence krystalu**: u čipu s oscilátorem (`hseAvailable`) a s položkou `hse` režimu variací se skutečná frekvence losuje jednou při zapnutí v `±hseTolerancePpm` (A-047); `hseTolerancePpm: 0` nebo vypnutá položka dá přesně `hseHz`.
- `optionBytes` (M14): `{ "rdpr": 165, "user": 245, "data0": 255, "data1": 255, "wrpr": 4294967295 }`, každé pole celé číslo (`rdpr`, `user`, `data0`, `data1` 0…255, `wrpr` 0…2³²−1; WRPR3..0, bit k = 0: sektor k po 1 KB je chráněn proti zápisu). Chybějící pole mají tovární hodnotu (A-045). `user`: bit 0 `IWDG_SW` (0 = IWDG se spustí sám), bit 1 `STOP_RST`, bit 2 `STANDBY_RST` (0 = vstup do standby je reset), bity 4:3 `RST_MODE`, bit 5 `START_MODE` (1 = boot oblast). Co firmware do option bytes zapíše, platí od dalšího resetu.
- `ramInit`: `{ "mode": "zero" }`, `{ "mode": "fill", "byte": n }`, `{ "mode": "random" }`.
- UID každého čipu je výchozí odvozené z indexu (různé); jde ho zadat (`uid`).

## Režim variací (`variations`, §6.8)

Profil `standalone` zapíná všechny položky, `dev` žádnou. `"variations": true | false` přepíše profil, `"items"` jednotlivé položky (`hsi`, `hse`, `lsi`, `pllStartup`, `hseStartup`, `irqLatency`, `inputSync`, `debugHost`, `ram`, `flash`; neuvedené zůstávají podle profilu), `"hsiRange"` volí rozsah HSI z datasheetu: `room` (0…70 °C, −1,2 … +1,6 %) nebo `full` (−40…85 °C, ±2,2 %). Kmitočet LSI (`lsi`) se losuje od 100 do 150 kHz, doby mazání a programování flash (`flash`, jen CH32V003) od 2,4 do 3,13 ms. Rozsahy a zdroje: A-028. Vše se losuje z `seed` desky bezstavově (`draw`), takže stejné semínko je stejný běh; `Board.drawn` a `apps/cli` vypisují, co se vylosovalo (HSI, LSI, doby flash a případně HSE každého čipu, semínko vzoru RAM).


## Záznam pro ladění pozpátku (`reverse`, M15)

```json
{ "reverse": true }
{ "reverse": { "intervalMs": 10, "budgetMiB": 64 } }
{ "reverse": false }
```

Kontrolní body a deník vstupů pro `reverse-stepi` / `reverse-continue` v GDB, posuvník času v UI a [soubor relace](SESSION.md) ([REVERSE.md](REVERSE.md)). `intervalMs` = jeden rozestup kontrolních bodů pro celý záznam v čase desky (nejméně jedna dávka); **bez něj** platí výchozí rozestup podle stáří (od M19: 1 ms do 2 s, 5 ms do 10 s, dál 10 ms; spící deska 10 ms, [REVERSE.md](REVERSE.md)), `budgetMiB` = paměťový rozpočet kontrolních bodů a historií sítí (výchozí 64). Bez pole: aplikace (Electron, mock) nahrává, `emu run` / `emu sweep` ne.
