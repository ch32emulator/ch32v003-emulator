# Popis čipu jako data (M20, ZADANI.md §5.13)

Všechno, čím se jeden čip liší od druhého, je v souboru `packages/core/src/chips/<rodina>.chip.json`. `Machine` se z něj sestaví; mimo `chips/` nejsou v kódu žádné adresy, velikosti pamětí, čísla přerušení ani piny (hlídá test `chips.test.ts`). Dnes je popsaná rodina **CH32V003** se čtyřmi díly.

| Díl | Pouzdro | Nevyvedené GPIO | Sdružené vývody |
|---|---|---|---|
| `CH32V003F4P6` (výchozí) | TSSOP20 | — | — |
| `CH32V003F4U6` | QFN20 | — | — |
| `CH32V003A4M6` | SOP16 | PC5, PD0, PD2, PD3 | — |
| `CH32V003J4M6` | SOP8 | PC0, PC3, PC5, PC6, PC7, PD0, PD2, PD3, PD7 | 1 = PD6 + PA1, 8 = PD1 (SWIO) + PD4 + PD5 |

(Datasheet CH32V003 V1.1, kap. 2.1 a tab. 2-1.)

## Použití

`partOf('CH32V003J4M6')` vrátí `PartDesc` (díl, pouzdro, `chip: ChipDesc`), `partNames()` seznam dílů. Čip na desce ho má v `machine.part`. `board.json` vybírá díl polem `part` ([BOARD-JSON.md](BOARD-JSON.md)). Díl je ve snímku čipu a v [souboru relace](SESSION.md); přehrání na jiném dílu je srozumitelná chyba.

## Formát (`formatVersion` 1)

Schéma a kontrola jsou v `chips/chip.ts` (`validateChip`): **chybějící i neznámé pole je chyba** a každá sekce musí mít `ref` (zdroj: soubor a řádek hlavičky ch32fun, kapitola RM nebo tabulka datasheetu). Adresy se píšou jako `"0x40013800"`.

| Sekce | Obsah |
|---|---|
| `family` | jméno rodiny |
| `core` | `name` (`V2A`, `V2C`), `isa` (`base` `rv32e`/`rv32i`, `extensions`), `misa`, `marchid`, `mimpid`. Jméno jádra vybírá vygenerovanou horkou smyčku |
| `memory` | `flash` (`base`, `alias`, `size`, `pageSize` rychlého a `sectorSize` standardního mazání), `sram` |
| `regions` | rozsahy sběrnic, které rozlišuje model časování |
| `interrupts.numbers` | jméno (jako v hlavičce bez `_IRQn`) → číslo |
| `ports`, `signals` | existující piny portů; piny s pevnou funkcí (SWIO, NRST, MCO, OSCI, OSCO) |
| `peripherals[]` | instance periferií, viz níže |
| `clock` | jmenovité HSI a HSE, doby náběhu |
| `timingTable` | jméno tabulky časování (`timing/index.ts`) |
| `electrical` | rozsah napájení, meze vstupního napětí, 5V tolerantní piny (pro pravidla ERC v M23) |
| `packages`, `parts`, `defaultPart` | pouzdro: číslo vývodu → seznam GPIO (víc GPIO = sdružený vývod) nebo `VDD`/`VSS`; díl → pouzdro. `sides` pouzdra je počet stran s vývody pro kresbu v editoru: 2 (výchozí, SOP a TSSOP) nebo 4 (QFN); vývod `0` je ploška pod čipem |

**Periferie:** `type` (vybírá třídu v `peripherals/`), `name`, `key` (klíč stavu ve snímku), `base`, `size`, `variant` (rozdíly uvnitř typu), `irq` (požadavek → jméno přerušení), `clock` a `reset` (sběrnice a bit v RCC), `remap` (bity `AFIO_PCFR1`, které tvoří číslo mapování, od nejnižšího), `pins` (signál → pin pro každé mapování), `dma` (požadavek → kanál od 1), `params` (čísla: počet kanálů DMA, bity ADC, pořadí časovače `unit`, kód portu v `EXTICR`).

## Rodina v jednom souboru: `dies` (M21)

Soubor popisu může mít nejvyšší klíč `dies`: jméno die → jen to, co je vlastní (`memory`, `ports`, `signals`, `electrical`, `clock`, `timingTable`, `defaultPart`, povinně `ref`). Zbytek souboru je společný základ (u `ch32v00x.chip.json` die CH32V002). `splitDies` z něj udělá jeden běžný popis na die (`family` = jméno die); `chips/index.ts` je pak ověří stejným `validateChip`. Periferie a pouzdra s polem `dies: ["CH32V005", …]` patří jen uvedeným die; pouzdro, které se u jednotlivých die liší, se píše vícekrát s klíčem `TSSOP20@CH32V002,CH32V004` (za `@` jsou die, jméno pouzdra je před ním). Díl uvádí `die`. Pole `supported: false` u periferie říká, že ji popis zná, ale build ji ještě neemuluje: v mapě je (`Unsupported`), přístup je varování `W-UNSUPPORTED` (čte 0) nebo v přísném režimu access fault.

Hodnota `variant` říká, ve kterém chování je periferie: `v003` = jako CH32V003, `v00x` = podle RM CH32V00x (RCC, FLASH, AFIO, ADC, PWR, IWDG, WWDG, EXTEN) nebo model z doby před měřením CH32V003 (GPIO, EXTI); rozdíly jsou v [V00X.md](V00X.md). Parametr `atrlr` u časovače je reset hodnota `ATRLR`.

## Jak přidat čip

1. Doplň rodinu do `FAMILIES` v `scripts/lib/ch32fun.mjs` a vypiš kostru: `node scripts/gen-chip.mjs <rodina>`. Kostra obsahuje, co vědí hlavičky ch32fun (báze, přerušení, velikosti pamětí, `-march`); `TODO` doplň z RM a datasheetu, ke každé sekci `ref`.
2. `node scripts/gen-chip.mjs <rodina> --facts` uloží fakta z hlaviček do `packages/core/test/vectors/`. Test s nimi popis porovnává i tam, kde ch32fun není stažený (CI).
3. Zaregistruj popis v `chips/index.ts`. Nové jádro: v šabloně `cpu/dispatch.template.txt` označ instrukce rozšíření `//@isa:<rozšíření>` (nebo blok `//@isa-begin:…` / `//@isa-end:…`) a spusť `node scripts/gen-dispatch.mjs`. Vznikne vlastní dvojice funkcí, ostatní jádra za ni neplatí.
4. Periferie stejného typu s jiným chováním dostane `variant` nebo `params`, ne kopii třídy. Typ, který build nezná, je chyba při vytvoření čipu.

**Co zatím předpokládá jednu instanci:** `Machine` má pojmenovaná pole `usart`, `i2c`, `spi`, `tim1`, `tim2` a druhy událostí (`EventKind`) jsou po instancích. Druhý USART nebo TIM3 (M22) přidá nové druhy událostí; zapojení na DMA, reset a hodiny už jde z popisu.

## Pouzdra

- **Nevyvedený GPIO** na čipu existuje a jeho registry fungují, ale není na žádné síti desky. Síť, která ho uvádí, je chyba načtení; v UI je označený „not brought out“ a nejde vynutit.
- **Sdružený vývod** je jedna síť: buď síť desky, která uvádí kterýkoli z jeho GPIO, nebo vlastní (`chip0.pin8`). Dvě různé sítě na jednom vývodu jsou chyba načtení. Dva výstupy s různou úrovní jsou zkrat (A-016).
- Chování, které datasheet nepopisuje, je v **A-049**.

## Kontrola elektrických pravidel (ERC, §6.10)

`board/erc.ts`. Nálezy jsou varování s ID `ERC-xxx` (i v přísném režimu), v UI v panelu Warnings, v `apps/cli` pravidlo `--expect noerc` ([CLI.md](CLI.md)). Opakování se slučuje podle pinu nebo sítě, ne podle instrukce.

| ID | Kdy | Druh |
|---|---|---|
| `ERC-001` | nevyvedený GPIO je výstup, nebo na něm poslouchá povolená linka EXTI | dynamické |
| `ERC-002` | GPIO na jednom vývodu pouzdra budí různé úrovně (vysvětluje zkrat A-016) | dynamické |
| `ERC-003` | výstup na sdruženém vývodu, na kterém je i SWIO (vývod 8 J4M6) | dynamické |
| `ERC-004` | linka I2C bez pull-upu: vývod `scl`/`sda` součástky (při načtení desky), nebo pin zapnutého I2C1 v režimu AF open-drain | statické i dynamické |
| `ERC-005` | **přepětí na vstupu:** pin čipu budí úroveň 1 napětím `vdd` čipu, nebo součástka s `"vdd"` budí síť, a nějaký jiný čip na síti snese míň: nejvýš `vdd` čtecího čipu + 0,3 V, na pinu FT 5,5 V (CH32V003: PC1, PC2, PC5, PC6; čipy V00x žádný FT pin nemají). Zdroj: datasheety tab. 3-1, 2-1. V přísném režimu zastaví čip, který budí (poškození čipu) | statické (součástky) i dynamické (pin čipu, změna `vdd` z UI) |
| `ERC-006` | výstup open-drain (GPIO nebo AF) na síti bez pull-upu; linky periferie I2C mají `ERC-004` | dynamické |
| `ERC-007` | zapnutá linka EXTI nebo přijímač USART (UE a RE) na pinu, na jehož síti není nic dalšího (součástka ani pin jiného čipu) a který nemá vlastní pull ani ho sám nebudí (výstup, jehož hrany hlídá EXTI, nález nedává); plovoucí vstup čte neurčitou úroveň | dynamické |
| `ERC-008` | síť spojuje čipy s různým napájením (`vdd`) bez převodníku úrovní (součástka později); i po změně `vdd` z UI | statické i dynamické |
| `ERC-009` | dělič napětí: na síti je rezistor k napájení i k zemi (A-059) | statické |
| `ERC-010` | tlačítko, enkodér, LED, displej nebo bzučák zapojené tak, že nic nedělají: nezapojený vývod, tlačítko mezi dvěma signály, LED obráceně nebo dvě v sérii (A-060), společný vývod sedmisegmentu na špatném napájení, aktivní bzučák obráceně (A-062) | statické |
| `ERC-011` | napájecí vývod čipu nebo zařízení není na svém symbolu, nebo `vdd` čipu odporuje zapojení | statické |
| `ERC-012` | nezapojený vývod součástky, kromě nepovinných a kromě výstupu, který nikdo nečte (LED a tlačítko mají `ERC-010`) | jen kresba |
| `ERC-013` | dvě zařízení se stejnou adresou na téže sběrnici I2C, nebo dvě se stejným číslem na jednom vodiči 1-Wire | jen kresba |
| `ERC-014` | LED nebo segment displeje bez rezistoru (displej má jeden nález za všechny segmenty): na obou stranách je vývod čipu, napájení, výstup nebo tlačítko. LED s `"to": "gnd"` je zkratka i s rezistorem a nález nemá | jen kresba |
| `ERC-016` | sériový monitor má prohozené RX a TX: RX na přijímacím a TX na vysílacím pinu USARTu (v mapování po resetu, jen když jsou špatně oba) | jen kresba |
| `ERC-015` | vodič 1-Wire bez rezistoru k napájení (vnitřní pull-up čipu má 35 až 55 kΩ, čidlo chce asi 5 kΩ) | jen kresba |

**Kontrola kresby (M31):** `checkDrawing` v `board/check.ts` vyhodnotí nad popisem desky všechna statická pravidla a tři pravidla kresby a u každého nálezu řekne vývody. Pravidla `ERC-004`, `ERC-005` a `ERC-008` mají jedinou implementaci (`staticFindings` v `erc.ts`) pro desku i kresbu; shodu hlídá `check.test.ts` na všech deskách z `docs/boards`. Pravidla „jen kresba“ běžící deska ani `apps/cli` nehlásí, aby `--expect noerc` nezačalo padat na zjednodušených deskách. Místo varování běžící desky najde `refsOfWarning`.

`ERC-009` až `ERC-011` vznikají v `board/wiring.ts` (jediná implementace i pro editor desky) a ukážou se hned po otevření desky. Zkrat napájení se zemí, dvě různá napětí na síti a přepólovaný čip nejsou nález, ale chyba: deska se nepostaví (`WiringError`).

Součástky mohou mít v `board.json` položku `"vdd"` (V): napájení, ze kterého budí síť; je to zdroj pro `ERC-005` (generátor, tlačítko k VDD, pull-up, hradlo). Čip má `vdd` v konfiguraci (výchozí 3,3 V) a z UI se mění (`Board.setChipVdd`, deník vstupů).

Dynamická pravidla volá čip ve chvíli, kdy něco změní (`ChipContext.erc`), a rozhodují se jen z jeho stavu a z pevného zapojení. Nález jde do logu čipu, který se vrací a přehrává s ním, takže výsledek nezávisí na plánovači (test kauzální = lockstep, jiná délka dávky, návrat v čase). Nové pravidlo = řádek v `ERC_RULES` se zdrojem, háček v `ErcHooks`, pokud je potřeba, a test. M23 přidal napětí, obecný open-drain a plovoucí vstupy (`ERC-005` … `ERC-008`).

Ukázky: `docs/boards/j4m6-shared-pins.json` (bez nálezu) a `docs/boards/j4m6-conflict.json` (firmware `j4m6_pins`, na TSSOP20 v pořádku, na SOP8 zkrat).
