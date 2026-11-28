# USART1: model, vzorkování a lookahead (M7)

Zdroj: TRM kap. 12 (`USART1`, 0x40013800), kap. 7.3.2 (`AFIO_PCFR1`), ZADANI.md §6.4, §8.2. Implementace: `packages/core/src/peripherals/usart.ts`, testy `usart.test.ts`, `usart-firmware.test.ts`. Předpoklady: A-017 (vzorkování RX), A-039 (vysílač, nepodporované režimy).

## Registry

`STATR` +0 (reset `0xC0` = TXE, TC), `DATAR` +4, `BRR` +8, `CTLR1` +0xC, `CTLR2` +0x10, `CTLR3` +0x14, `GPR` +0x18. Čtení `STATR` a `DATAR` je **přerušitelné čtení** (§5.4): závisí na dekódování sítě RX, takže při zaostávajícím budiči sítě čip vrátí `needSync`.

Mapování pinů (`AFIO_PCFR1` USART1_RM1 bit 21, USART1_RM bit 2, TRM 7.3.2.1): 0 = TX PD5 / RX PD6, 1 = PD0 / PD1, 2 = PD6 / PD5, 3 = PC0 / PC1. TX pin je budič alternativní funkce (`Gpio.setAfLevel`, klidová úroveň 1), RX čte síť pinu, ať je pin v jakémkoli režimu GPIO (TX a RX téhož čipu na jedné síti dávají smyčku).

## Vysílač

Doba bitu je přesně **BRR cyklů HCLK** (TRM 12.3: baud = `fPCLK2 / (16 · USARTDIV)`, `BRR = 16 · USARTDIV`). Rámec: start (0), slovo (8 bitů, 9 s `M`; při `PCE` je poslední bit slova paritní, tedy 7 resp. 8 datových bitů), stop bity (`STOP`: 1, 0,5, 2, 1,5). Každý přechod je událost plánovače (data, ne closures), výstup do sítě se zapisuje s časem události, ne instrukce. Zápis do `DATAR` při volném posuvném registru začne rámec o takt později (A-039), při obsazeném čeká bajt v datovém registru a navazuje bez mezery. `TXE` se nastaví v okamžiku, kdy bajt přejde do posuvného registru, `TC` na konci rámce, když je i `TXE`; zápis do `DATAR` smaže `TC`. `SBK` odešle rámec nul.

## Přijímač: dekódování z historie (A-017)

Přijímač **nikdy nečte instrukcemi CPU**, odvozuje události z historie sítě RX (ZADANI.md §6.4 pravidlo 4), stejně jako EXTI:

1. **Hledání start bitu:** první sestupná hrana sítě od zapnutí přijímače (`UE ∧ RE`, `BRR ≠ 0`). Nalezne se z historie budičů přesně (v ns), plánuje se událost na další známou změnu sítě nebo na konec úseku, kde jsou historie ostatních budičů úplné.
2. **Vzorkování:** od hrany se každý bit vzorkuje **třikrát**, v 8/16, 9/16 a 10/16 doby bitu, **v taktech přijímače** (`⌊(16 k + j) · BRR / 16⌋` taktů od hrany). Většina rozhoduje, neshoda (`2:1`) nastaví `NE`. Odchylka frekvence mezi odesílatelem a přijímačem se tak projeví sama (rozdílné HSI v konfiguraci čipu), bez umělého modelu chyby. Start bit, který ve svých vzorcích není nízký, není rámec (krátký šum): hledání pokračuje.
3. **Konec rámce** je u vzorku stop bitu (10/16 stop bitu). V tu chvíli se nastaví `RXNE` (nebo `ORE`, pokud `RXNE` ještě platí: datový registr si ponechá starou hodnotu), `FE` (stop bit nízký), `NE`, `PE` (parita celého slova podle `PS`). Přijímač je volný a nový start bit se hledá od tohoto okamžiku.
4. **Čtení:** čtení `STATR` a pak `DATAR` maže `PE`, `FE`, `NE`, `ORE`, `IDLE`; čtení `DATAR` maže `RXNE`; `RXNE` jde smazat i zápisem 0.
5. **IDLE:** nastaví se **přesně o jeden rámec (10 doby bitu, 11 s `M`) po konci posledního stop bitu**, pokud mezitím nepřišla sestupná hrana (další start bit); nenastaví se znovu, dokud nepřijde další rámec (TRM: „nebude nastaveno znovu, dokud není nastaven RXNE“), a na volné lince po zapnutí vůbec (nejdřív musí přijít rámec).

Zjednodušení proti TRM (A-017): start bit se detekuje na přesné hraně (ne na mřížce 16× vzorkovacích hodin přijímače, odchylka ≤ 1/16 bitu); vzorky 8, 9, 10 z 16 jsou pevné (TRM neuvádí, které z nich); u 0,5 a 1,5 stop bitu se vzorkuje první stop bit; šum (`NE`) se u start bitu nehlásí; CTS/RTS, CK, LIN, chytrá karta, IrDA, jednodrátový polovičně duplexní režim a DMA se neemulují (varování `W-USART`; DMA v M12).

## Přerušení

IRQ 32, **úrovňový požadavek**: `TXE·TXEIE | TC·TCIE | (RXNE | ORE)·RXNEIE | IDLE·IDLEIE | PE·PEIE | LBD·LBDIE | (FE|NE|ORE)·EIE·DMAR`. Po `mret` se požadavek zopakuje, dokud příznak platí.

## Sémantický lookahead RX jako funkce stavu (ZADANI.md §6.4)

`Usart.sensitiveInputs()` vrací pro síť RX seznam položek `{ netId, source, lookaheadNs, notBeforeNs }`. Plánovač M9 omezí čip horizontem `max(notBeforeNs, E + lookaheadNs)` pro každou položku (E = nejdřívější možná změna budiče). **Nejdřív se rozhodne, co může reagovat bez čtení CPU** (rozhodující pro pravidlo 2): přerušení (`RXNEIE`, `PEIE`, `IDLEIE`, `LBDIE`, `EIE` s `DMAR`) a DMA. Příznak, který čte CPU dotazováním, spadá pod **pravidlo 1** (přerušitelné čtení `STATR`/`DATAR`, `L = 0`) a horizont neomezuje.

| Stav přijímače | Položky |
|---|---|
| vypnutý (`UE = 0` nebo `RE = 0`, nebo `BRR = 0`) | žádná |
| zapnutý, žádný asynchronní odběratel příznaků | jedna položka, `lookaheadNs = ∞`, `notBeforeNs = 0` (jen čtení CPU) |
| čeká na start bit, `RXNEIE`/`PEIE`/DMA | `lookaheadNs = ⌊(1 + slovo) · BRR · 10⁹ / 50 MHz⌋`: hrana v čase `t` se projeví nejdřív jako `RXNE`/`ORE`/`FE`/`NE`/`PE` o `1 + slovo` bitů později (dolní mez s nejrychlejším taktem 50 MHz); `notBeforeNs = 0` |
| čeká na start bit, `LBDIE` s `LINEN` | totéž s 10 / 11 bity (`LBDL`): LBD se detekuje po 10 / 11 nízkých bitech |
| přijímá rámec (hrana už byla) | `lookaheadNs = 0`, `notBeforeNs` = okamžik vzorku stop bitu: před ním se nemůže nic projevit, ať linka dělá cokoli |
| `IDLEIE`, okno IDLE otevřené | **další položka** `USART1.RX.IDLE`: `lookaheadNs = 0`, `notBeforeNs` = konec okna. IDLE reaguje na **nepřítomnost** hrany: čip smí za konec okna jen tehdy, je-li historie sítě platná do konce okna |
| `IDLEIE`, okno není otevřené (zatím žádný rámec) | jen položka čekání na start bit (IDLE potřebuje nejdřív rámec) |

Příznaky, které by mohly reagovat dřív než `RXNE`, byly projité: **IDLE** (nepřítomnost hrany, výše), **LBD** (10/11 nízkých bitů, později než `RXNE` rámce se samými nulami nemůže nastat dřív než po `1 + slovo` bitech), **NE, FE, ORE, PE** (vznikají ve stejném okamžiku jako `RXNE`, u vzorku stop bitu), **TC, TXE** (patří vysílači, závisí na vlastních událostech čipu), **CTS** (neemuluje se). Přerušitelné čtení `STATR`/`DATAR` hlídá `firstInvalid(síť, čas čtení)` (pravidlo 1, `L = 0`).
