# USART1: model, vzorkování a lookahead (M7, podle čipu od M16)

Zdroj: TRM kap. 12 (`USART1`, 0x40013800), kap. 7.3.2 (`AFIO_PCFR1`), ZADANI.md §6.4, §8.2. Implementace: `packages/core/src/peripherals/usart.ts`. Chování je od 2026-12-16 **změřené na dvou čipech CH32V003** (`firmware/probe_usart_a`, `probe_usart_b`, `calibration/2026-12-16/probe-usart-*.log`) a emulátor se jím řídí. Předpoklady: A-017 (přijímač), A-039 (vysílač a další režimy); rozpory s TRM: Q-031 v [QUESTIONS.md](QUESTIONS.md). USART2 čipů CH32V00x je druhá instance téže třídy; tam chování měřené není.

Jména v závorkách jsou řádky sond (a = `probe_usart_a`, b = `probe_usart_b`). `c` = takt zápisu, `T` = začátek bitu vysílače, takt = cyklus HCLK.

## Registry

`STATR` +0 (reset `0xC0` = TXE, TC), `DATAR` +4, `BRR` +8, `CTLR1` +0xC, `CTLR2` +0x10, `CTLR3` +0x14, `GPR` +0x18. `CTLR2` nemá bity 4 a 7 (a `regs.ones`). Bajt se zapíše do obou polovin 16bitového registru, na kterékoli ze čtyř adres (a `regs.byte`). Bez hodin se zápisy ztrácejí, čtení vrací naposled přečtenou hodnotu a rozdělaný rámec stojí (a `clock-off`). Reset přes `RCC_APB2PRSTR` platí hned, i uprostřed rámce (a `reset-in-frame`); do 2026-12-16 ho emulátor u CH32V003 neznal (chyběl v popisu čipu).

Mapování pinů (`AFIO_PCFR1` USART1_RM1 bit 21, USART1_RM bit 2, TRM 7.3.2.1):

| Mapování | TX | RX | CTS | CK |
|---|---|---|---|---|
| 0 | PD5 | PD6 | PD3 | PD4 |
| 1 | PD0 | PD1 | PC3 | PD7 |
| 2 | PD6 | PD5 | PC6 | PD7 |
| 3 | PC0 | PC1 | PC6 | PC5 |

RX, CTS a v polovičním duplexu i TX se čtou ze sítě pinu, ať je pin v jakémkoli režimu GPIO.

## Generátor rychlosti

Jeden generátor dělá **ticky** pro vysílač i přijímač: 16 ticků je bit, tedy přesně `BRR` taktů. Běží, když je `UE` a aspoň jedno z `TE`, `RE`.

- **`BRR` < 16** (celá část 0) se chová jako 16 (a `brr-small`).
- **Zlomek `f` = `BRR[3:0]`** prodlouží o takt prvních `f` ticků z pořadí 16, 8, 12, 4, 14, 6, 10, 2, 15, 7, 11, 3, 13, 5, 9 (a `parts.0` až `parts.15`). Délka bitu je proto vždy stejná (a `bits.*`), v bitu se posouvají jen vzorky a CK.
- **Start:** tick 0 je 2 takty po zápisu, který generátor spustil. Na čase zápisu `BRR` nezáleží (a `start.*`).
- **Vypnutí** generátor zastaví a zapnutí pokračuje ze stejného místa (`TE`, `RE` 2 takty po zápisu, `UE` 3; a `te-off-on`, `ue-off-on`).
- **Zápis `BRR` za běhu** platí hned: rozdělaný tick začne 3 takty po zápisu znovu s novou délkou, počet zbylých ticků bitu zůstane (a `mid.brr-up`, `mid.brr-down`).

## Vysílač

Všechno se děje na hranicích bitů generátoru.

- **Klidový rámec:** po `TE` 0 → 1 trvá do první hranice celý bit, pak se pošle 10 jedniček (11 s `M`) a teprve potom první bajt, celkem 11 nebo 12 bitů (a `start.ue-te`, `start.m9`). `TC` klidový rámec nenastaví (a `tc.idle-frame`). Po `UE` 0 → 1 se neposílá (a `ue-off-on`).
- **Začátek rámce:** první hranice `T` ≥ `c` + 2 od zápisu `DATAR`, tedy až o bit později (a `phase`). Bajt, který už čeká, naváže bez mezery. `TXE` se nastaví v `T`, `TC` na konci stop bitu, když nic nečeká (a `sr.one`, `sr.two`).
- **`TC` maže zápis 0, nebo čtení `STATR` a potom zápis `DATAR`** (i přes DMA). Zápis sám ho nechá (a `tc.*`).
- **Zápis do `DATAR` při `TXE` = 0** čekající bajt přepíše (a `overwrite`). Zápis při `UE` = 0 nebo `TE` = 0 se neztratí, bajt počká na zapnutí (a `dr-early`).
- **Formát:** parita (`PCE`, `PS`) se vezme se začátkem rámce; `M` platí až do konce 8. datového bitu a `STOP` do konce rámce (a `mid.until`, `mid.stop`). Když se `M` smaže během 9. bitu, rámec už neskončí (a `mid.m-lost`).
- **Přerušení (`SBK`):** 10 nul (11 s `M`, 13 s `LINEN`), pak stop bity podle `STOP`. Jde před čekajícím bajtem; `SBK` se smaže takt po začátku stop bitu a do jeho konce ho nejde znovu nastavit (a `sbk.*`). Musí být nastavené do `T` − 3.
- **`TE` = 0** pustí pin za takt a rozdělaný rámec zahodí, čekající bajt zůstane. **`UE` = 0** nechá rámec dokončit, další bajt se ještě načte do posuvného registru a odešle se po zapnutí (a `te-off-*`, `ue-off-*`).
- **Pin TX** budí až od první hranice po zapnutí; předtím, po `TE` = 0 a po `UE` = 0 plove, nebo má úroveň jiné periferie na témže pinu (a `levels`).

## Přijímač: dekódování z historie (A-017)

Přijímač **nikdy nečte instrukcemi CPU**, odvozuje události z historie sítě (ZADANI.md §6.4 pravidlo 4), stejně jako EXTI. Tick vidí pin, jak byl před 4 takty.

1. **Start bit:** tři ticky vysoko a čtvrtý nízko (b `on`, `on.low`, `false-start`). Tím tickem (0) začíná rámec. Z ticků 2, 4, 6 a z ticků 7, 8, 9 smí být vysoko nejvýš jeden, jinak start neplatí; jeden znamená `NE` (b `glitch.start`).
2. **Bity** rozhodují vzorky 6, 7 a 8 (b `rise`, `fall`). Když se neshodnou, nastaví se `NE` a hodnota **není většina**, ale `s8 ^ (s7 & ~s6)` (b `glitch.low`, `glitch.high`):

   | s6 s7 s8 | 000 | 001 | 010 | 011 | 100 | 101 | 110 | 111 |
   |---|---|---|---|---|---|---|---|---|
   | bit | 0 | 1 | 1 | 0 | 0 | 1 | 0 | 1 |

3. **Stop bit:** s 1 a 2 stop bity se kontroluje první, s 1,5 vzorky 16–18 za koncem slova, s 0,5 se nekontroluje vůbec (b `stop.rise`, `stop.next`).
4. **`RXNE`** (nebo `ORE`), `FE`, `NE` přijdou **na konci stop bitu**, tedy 10 bitů po začátku rámce; s 0,5 a 1,5 stop bity po nich, se 2 po prvním (b `when.byte`, `stop.when`). `PE` přijde už takt po konci slova (b `when.pe`).
5. **`DATAR` obsahuje i paritní bit** (b `word`).
6. **`ORE`:** starý bajt zůstane, nový se ztratí; `PE` a `NE` nového se nastaví, `FE` ne (b `overrun`).
7. **Mazání:** `RXNE` čtením `DATAR` nebo zápisem 0; `PE`, `FE`, `NE`, `ORE`, `IDLE` čtením `STATR` a kdykoli potom `DATAR`, i když příznak přišel až mezi nimi (b `clear.*`).
8. **Další start bit** se hledá už od 3. ticku stop bitu (tři vysoké, pak hrana), s 1,5 a 2 stop bity později (b `next-start`, `stop.next`). Nízká linka po chybném rámci nový rámec nezačne (b `when.low`).
9. **`IDLE`:** bity klidu se vzorkují stejně jako data a počítají se od konce stop bitu; příznak přijde po 10 bitech a 10 ticích, **i s `M` = 1** (b `when.byte9`). Jen jednou po přijatém bajtu; falešný start ho neposune (b `idle.*`). Bit, který vyjde 0, počítání vrátí na začátek (b `idle.sample`).
10. **Zapnutí:** po `UE` se čeká na první hranici bitu generátoru, teprve pak se hledá start bit (b `on.16`, `on.160`, `on.ue-again`). Po `RE` při běžícím generátoru hned (b `on.re-again`). Vypnutí rozdělaný rámec zahodí (b `off`).

**Tolerance rychlosti** (b `rate`): pro bajty 0x55 a 0x00 bit kratší o 5 % a delší o 4,4 % (slovo 8), o 4,4 % a 3,8 % (slovo 9) projde bez chyby; TRM slibuje 3 %. **Mezi dvěma čipy** (2026-12-18, `probe_link` `rate.*`, přijímač `BRR` 417, vysílač 392 až 442) přijme přijímač bez chyby vysílač s `BRR` 396 až 434–436, tedy −5 % až +4,3 %; hranice kolísá o 1 až 2 kroky mezi běhy (hodiny desek se liší o 0,13 %). Emulátor se stejným poměrem hodin dává hranice 396 a 436/437.

## Další režimy

- **`RWU`:** nastavit jde až po prvním přijatém bajtu, v adresním režimu jen s `RXNE` = 0 (b `rwu.before`, `address.*`). V utišení se nenastaví nic. Klid linky ho zruší v okamžiku, kdy by přišel `IDLE`, ale `IDLE` nenastaví. S `WAKE`: bajt s nejvyšším datovým bitem (bez parity) je adresa; cizí utiší (i sama, bez zápisu `RWU`), vlastní (`ADD`) probudí a přijme se.
- **Poloviční duplex (`HDSEL`):** přijímač poslouchá pin TX, ten budí jen během rámce, jinak plove. Vlastní vysílání přijímač neslyší (b `half-duplex.own`).
- **Hodiny CK (`CLKEN`):** jeden impuls na datový bit, poslední jen s `LBCL`; hrany takt před hranami TX. `CPHA` = 1: první hrana na začátku bitu, 0: uprostřed. Start a stop bit ani přerušení impuls nemají (a `ck.*`). Se samotným `RE` budí CK 0 bez ohledu na `CPOL`.
- **CTS (`CTSE`):** rozhoduje úroveň nejpozději 4 takty před hranicí; rozdělaný rámec dojede, další bajt i přerušení čekají. Klidový rámec ne (a `cts.*`). Příznak `CTS` nastaví každá hrana 4 takty po ní. **Smazat ho jde jen resetem periferie; zápis 0 ho naopak nastaví** (a `statr.write`, `cts.clear`).
- **LIN:** `LBD` přijde, když linka po 10 nebo 11 nulách (`LBDL`) zase stoupne, o tick později; i bez `LINEN` (b `lin.*`). S `LINEN` se bajty přijímají jen po přerušení. V polovičním duplexu `LINEN` vrací přijímač na pin RX a přerušení se hledá jen tam.
- **RTS (`RTSE`, změřeno mezi deskami 2026-12-18, `probe_link` `rts`):** pin RTS (mapování 0 a 1 PC2, 2 a 3 PC7) je 1, dokud přijímač nemůže brát bajt: po zapnutí `UE` a `RE` do první hranice bitu generátoru, od konce datových bitů rámce (bit před `RXNE`) do smazání `RXNE` (čtení `DATAR`). Druhý bajt, který přijde, když je RTS 1, skončí `ORE` (vysílač bez `CTSE` RTS neposlouchá).
- **Synchronní příjem (`CLKEN`, `RE`, změřeno 2026-12-18, `probe_link` `sync.*`):** přijímač vzorkuje RX hranami CK, které dělá vlastní vysílač: s `CPHA` = 0 první hranou impulzu, s `CPHA` = 1 druhou. Bez `LBCL` nemá 8. bit impulz a **přijímač bajt nedokončí** (žádné `RXNE`). Stop bit se nekontroluje (`FE` nepřijde). Emulátor to dělá stejně (od 2026-12-19, Q-038 bod 13; jen CH32V003 podle `params.syncRx` popisu čipu, CH32V00x přijímá i s `CLKEN` asynchronně jako dřív): s `CLKEN` a `RE` přijímač nehledá start bit, vezme RX v každém impulzu CK vlastního vysílače (událost `USART_RX_DONE` se stupněm `SYNC` na zachycovací hraně, uprostřed datového bitu pro obě hodnoty `CPHA`; čeká na ostatní budiče sítě) a se svým posledním bitem slovo hned dokončí. Všech 9 řádků `sync.*` obou desek se shoduje s čipem. Neměřené a převzaté z asynchronního přijímače (A-017): okamžik `RXNE` v rámci (emulátor: hrana posledního bitu), parita (`PE` spolu s `RXNE`), `ORE`, `M` = 1 (9 impulzů), tichý režim a adresa. V synchronním režimu emulátor nedělá `IDLE`, `NE` ani hledání přerušení (break). Jednou z 36 případů (deska A, případ 7, jeden běh) čip nastavil `NE`; emulátor ne.
- **Neemulováno (`W-USART`):** IrDA a čipová karta (P4 a). Registry se drží; pošle se obyčejný rámec. Co dělá čip, je v řádcích `irda` (impuls 3/16 bitu za nulu, v úsporném režimu 3 × `PSC` taktů) a `smartcard`.

## Přerušení a DMA

IRQ 32, **úrovňový požadavek**: `TXE·TXEIE | TC·TCIE | (RXNE | ORE)·RXNEIE | IDLE·IDLEIE | PE·PEIE | LBD·LBDIE | CTS·CTSIE | (FE|NE|ORE)·EIE·DMAR`. Platí i s `UE` = 0 (a `irq.*`, b `irq.*`). Po `mret` se požadavek zopakuje, dokud příznak platí.

DMA: `TXE` s `DMAT` (a `TE`) a `RXNE` s `DMAR` vytvoří **žádost, která čeká na svůj kanál** jako u časovačů (A-026), i když se mezitím povolení nebo příznak smaže (a, b `dma.wait`). Pozor po `dma.wait-read`: kanál zapnutý později přenese starý bajt. Zpoždění žádosti (4 až 7 taktů) emulátor nemá (Q7 v [ukoly/U2A-nalezy.md](ukoly/U2A-nalezy.md)).

## Sémantický lookahead jako funkce stavu (ZADANI.md §6.4)

`Usart.sensitiveInputs()` vrací seznam položek `{ netId, source, lookaheadNs, notBeforeNs }`. Plánovač M9 omezí čip horizontem `max(notBeforeNs, E + lookaheadNs)` pro každou položku (E = nejdřívější možná změna budiče). Příznak, který čte CPU dotazováním, spadá pod **pravidlo 1** (přerušitelné čtení `STATR`, `DATAR` a u utišeného přijímače `CTLR1`) a horizont neomezuje.

| Stav | Položky |
|---|---|
| přijímač vypnutý | žádná |
| zapnutý, žádný asynchronní odběratel příznaků (`RXNEIE`, `PEIE`, `IDLEIE`, `LBDIE`, `DMAR`) | `lookaheadNs = ∞` (jen čtení CPU) |
| čeká na start bit | `⌊(1 + slovo) · BRR · 10⁹ / 50 MHz⌋`: nejdřív přijde `PE` na konci slova |
| kontroluje start bit / přijímá rámec | `lookaheadNs = 0`, `notBeforeNs` = tick 9 / konec slova |
| synchronní příjem (`CLKEN`, CH32V003) | `lookaheadNs = ∞`: linka se bere jen na hranách vlastního CK a ty události čekají na budiče (pravidlo 1, jako MISO u mastera SPI); čip, který RX budí podle tohoto CK, tím není omezen. Ani čtení `STATR` a `DATAR` na RX nečeká. |
| `IDLEIE`, po bajtu, linka vysoko | **další položka** `USART1.RX.IDLE`: `notBeforeNs` = okamžik `IDLE`; reaguje na **nepřítomnost** hrany |
| `CTSE` | `USART1.CTS`: 0, když je `CTSIE` nebo něco čeká na odeslání, jinak ∞ |

Události, které vzorkují síť (`USART_RX_DONE`, `USART_RX_FLAG` a hranice vysílače s `CTSE`), mají navíc kontrolu `setSyncCheck`: neproběhnou dřív, než ostatní budiče sítě dopíšou historii.

## Testy

`usart.test.ts` (registry, rámce, příjem z generátoru, synchronní příjem na hranách CK, `IDLE`, tolerance, lookahead, snímky), `usart-firmware.test.ts` (příklady ch32fun), `usart-multi.test.ts` (dva čipy, DMA, CTS a `IDLE`: kauzální = lockstep), `v00x-usart2.test.ts`, **`usart-chip.test.ts`** (sondy proti záznamu obou desek, řádek po řádku; výjimky jsou v něm vyjmenované s důvodem).

## Mezi dvěma deskami (2026-12-18)

`firmware/probe_link` (část 1; části 3 a 5 standby), záznamy `calibration/2026-12-18/probe-link*.log`, test `twoboard-chip.test.ts`:

- **Mapování 2** (TX PD6, RX PD5): obě desky naráz posílají a přijímají (`map2`). RX na PD5 se skutečnými daty funguje.
- **Analogový režim na RX** (PD6): přijímač vidí 0, tedy start bit; 50 µs analogového režimu přijme jako bajt 0xE0 bez `FE`, další bajt přijde správně (`analog`). Emulátor stejně.
- **Standby uprostřed znaku** (E4, `e4.usart`): přijímač po probuzení pokračuje tam, kde stál, a doplní zbytek bitů z linky, která je už v klidu (0x5A → 0xFA); další bajt pak skončí `ORE`. Emulátor stejně.
- RTS a synchronní příjem viz výš.

## Neměřeno

Úplné řízení toku RTS → CTS mezi čipy (dráty je nespojí), poloviční duplex mezi čipy, přesné zpoždění hran na PD6 proti PD5, chování při změně `M`, `PCE`, `STOP` nebo `BRR` uprostřed přijímaného rámce (emulátor bere nové hodnoty pro bity, které ještě nerozhodl), hledání přerušení LIN na pinu RX během polovičního duplexu (emulátor ho nedělá), čipy CH32V00x.
