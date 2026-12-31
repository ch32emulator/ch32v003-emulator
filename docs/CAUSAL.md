# Kauzální plánovač (M9)

Kód: `packages/core/src/board/causal.ts` (horizonty a plánovač), `board/board.ts` (snapshoty fází, zarovnání při zastavení), pravidlo pořadí a řez ve sdíleném `board/lockstep.ts`. Zadání: ZADANI.md §6.4, §6.7, §7.2. Výsledek je **bit po bitu stejný jako v lockstepu** (`docs/LOCKSTEP.md`), jen čipy, které se neovlivňují, běží dlouhými úseky. Výchozí plánovač desky (`"scheduler": "causal"`); `"scheduler": "lockstep"` v `board.json`, `--scheduler lockstep` v `apps/cli` a `BoardConfig.scheduler` zvolí referenci.

## Pravidla

0. **Postup je zaručený.** Čip s nejmenším „potenciálním časem činnosti“ smí vždy vykonat aspoň to, co začíná v tomto čase (`eff[i] + 1`), a navíc to, co by mu dal lockstep. V nejhorším případě se plánovač zúží na lockstep a nikdy neuvízne (`causal: … waits for another one` = chyba plánovače, hlídá test).
1. **Čtení sítě čeká na budiče.** Přerušitelné čtení CPU (`INDR`, `STATR`/`DATAR` USARTu) vrátí `needSync`, instrukce se nevykoná a čip nechá doběhnout ty, kteří mají menší klíč. Stejně čeká přenos DMA, který takový registr čte (`Dma.waits`, kontrola události `DMA_RUN`). Po `needSync` je čip „blokovaný“, dokud se jiný čip nehne.
2. **Citlivé vstupy omezují předbíhání (horizont).** `H(X) = min přes citlivé vstupy s čipu X max(notBefore(s), E(budič s) + lookahead(s))`. `E` je nejdřívější možná změna výstupu: běžící čip = jeho klíč; **spící čip = min(jeho vlastní nejbližší událost, jeho vlastní horizont)**; zastavený čip = ∞. `H` a `E` se počítají **najednou přes celou desku** (`computeHorizons`: nejkratší cesty, Bellman–Ford, nejvýš N+1 kol). Události, které se jen „dívají do historie“ (`EXTI_PLAN`, `USART_RX_PLAN`, `PIN_PLAN`, …), do „vlastních událostí“ nepatří, jinak by spící čekající čipy honily jeden druhého po taktu. Do `E` spícího čipu patří **záznam hrany v historii, na který se čip ještě nepodíval** (`Machine.unscannedNs()`): takový čip má práci v čase hrany.
3. **Pořadí.** Běží čip s nejmenším potenciálním časem `min(klíč, E)`, do `min(horizont, konec dávky)`. Navíc se úsek zkrátí, dokud čip „dluží“ pohled na zaznamenanou hranu (po něm se horizonty spočítají znovu: začal příjem rámce).
4. **Čipy se ovlivňují jen přes historii budičů.** Přijímače (EXTI, USART RX) si odvozují události samy z historie, **jen do rozsahu, který ostatní budiče už dopsaly** (`NetSet.coveredUntil`); události, jejichž klíč není před koncem úseku (`cutEvents`), se nevykonají.
5. **Zápis, který závisí na vstupech, čeká na budiče jako čtení.** Dokud čip nic nesleduje, nemá horizont a smí předběhnout souseda o celou dávku. Když pak zapne přijímač (EXTI, vstup časovače, USART RX, …), potřebuje znát výchozí úroveň sítě a hrany před zápisem, ale soused tam ještě nedošel. Periferie takové zápisy hlásí metodou `touchesInputs(offset, šířka, hodnota)`; `Bus.write` z CPU a z DMA potom:
   - vrátí `needSync`, když je některý cizí budič sítí na pinech čipu pozadu (nic se nezapíše, instrukce nebo přenos DMA se zopakuje),
   - po provedení ukončí úsek (`ChipContext.endSlice`), aby se horizonty spočítaly už s novým vstupem.

   V lockstepu se nečeká nikdy (čip, který běží, má nejmenší klíč), jeho výsledky se proto nemění. Zápisy zvenku (debugger, testy na hranici dávky) nečekají. Zbytečné `true` jen zdržuje, chybějící změní výsledek.

   | Periferie | Zápisy, které čekají |
   |---|---|
   | EXTI | `INTENR`, `EVENR`, `RTENR`, `FTENR` |
   | AFIO, RCC | `PCFR1`, `EXTICR`; `APBxPCENR`, `APBxPRSTR` (periferie po návratu hodin poslouchá dál) |
   | TIM1, TIM2 | `CTLR2`, `SMCFGR`, `CHCTLRx`, `CCER`, `BDTR`, i přes `DMAADR` |
   | USART | `CTLR3`; `STATR`, `BRR`, `CTLR1`, `CTLR2`, když přijímač nebo CTS poslouchá nebo ho zápis zapíná (samotný vysílač nečeká) |
   | I2C, SPI | `CTLR1`, vlastní adresy; `DATAR`, když poslouchá slave |
   | ADC, OPA CH32V003 | `CTLR2` se spouští z pinu; `EXTEN_CTR` |

**Pohled přesně na konci pokrytí.** Přijímač zpracuje jen změny **před** koncem rozsahu, který ostatní budiče dopsaly (v okamžiku konce se síť ještě může změnit znovu). Známá změna přesně na konci proto není postup: když už čip její takt minul, `plan` pohled nenaplánuje a podívá se znovu na začátku dalšího úseku (`onRunStart`). Plánovat ho do minulosti by se opakovalo bez konce.

## Lookahead existujících citlivých vstupů

Sémantický lookahead je **funkce stavu periferie** (`sensitiveInputs()`); 0 je vždy správně, jen pomalé. Podrobně `docs/USART.md`.

| Vstup | Lookahead | Zdroj |
|---|---|---|
| EXTI, pin s povolenou hranou | 0 (příznak o `sync.exti` taktů po hraně, probuzení ihned) | TRM 6.4, 6.5.1 (EXTI), A-010, A-036 |
| USART RX vypnutý | žádný vstup | TRM 12 (CTLR1.RE) |
| USART RX bez asynchronního odběratele (žádné `RXNEIE`, `PEIE`, `IDLEIE`, `LBDIE`, `DMAR`) | ∞: změnu linky vidí jen čtení `STATR`/`DATAR` (pravidlo 1) | TRM 12.10 |
| USART RX, čeká na start bit | `(1 + délka slova)` bitů při nejvyšší možné frekvenci (48 MHz + tolerance), tj. do zápisu `PE` na konci slova (`RXNE` přijde o stop bit později) | A-017, `docs/USART.md` |
| USART RX, uvnitř rámce | `notBefore` = kontrola start bitu (tick 9), potom konec slova, pak 0 | A-017 |
| USART RX v synchronním režimu (`CLKEN`, CH32V003) | ∞: linku čte jen událost na hraně vlastního CK, která čeká na budiče (pravidlo 1) | A-017, `docs/USART.md` |
| USART CTS (`CTSE`) | 0, když je `CTSIE` nebo něco čeká na odeslání, jinak ∞ | TRM 12.10.6; A-039 |
| ADC spoušť z pinu (`EXTSEL` / `JEXTSEL` = 110), vstupy OPA CH32V003 | 0: převod nebo úroveň na PD4 následuje hned za hranou (`PinWatch`, jeden na čip) | A-024, A-057, `docs/ADC.md` |
| USART RX, `IDLEIE` a otevřené okno | 0 s `notBefore` = konec okna: IDLE reaguje na **nepřítomnost** hrany | TRM 12.10.1 |
| GPIO čtené jen dotazováním | neomezuje horizont (pravidlo 1) | TRM 7 |
| Generátor, tlačítko, pull-up | nemají citlivý vstup; `E` = ∞ (generátor), konec dávky (tlačítko, vstupy z UI) | §6.4, §6.6 |

## Snapshoty a zarovnání při zastavení (§7.1, §7.2)

Na začátku každé fáze běhu (dávky, kroku) uloží deska snapshot všech čipů (`Machine.saveState(…, { histories: false, warnings: true })`): bez kopie historií pinů (jen rostou, vrácený čip je **ořízne** na čas snapshotu: `NetSet.truncateSource`) a bez kopie flash (nezměněná). Když čip A zastaví s klíčem `kA` (breakpoint, `ebreak`, chyba v přísném režimu), `Board.align`:

1. čipy **pozadu** (klíč před řezem) doběhnou do řezu (`runCausal` s A jako zmrazenou překážkou),
2. čipy **napřed** (postup za řezem) se **obnoví ze snapshotu**, jejich historie se ořízne, ztracené výstupy konzole se zahodí a **přehrají se společně** do řezu (determinismus je vytvoří znovu identicky),
3. **vyhrává nejdřívější zastavení**: čip, který při doběhu nebo přehrání zastaví s menším klíčem, se stane vítězem a všichni se zarovnají podle něj (A se vrátí, když je napřed),
4. nakonec se spící čipy dopočítají do řezu a přijímače dostanou kanonický stav (`Machine.settle`), takže stav po zastavení nezávisí na plánovači.

Krok čipu (`Board.step`) v kauzálním režimu: provede se instrukce čipu a zbytek se **zarovná na řez jeho další instrukce**; krokovaný čip je „vyňatý“ (stojí za instrukcí, nevrací se). Omezení: programování flash za běhu (M14) bude potřebovat kopii flash při prvním zápisu (snapshot fáze flash nekopíruje).

## Co se testuje (`packages/core/test`)

| Test | Co ověřuje |
|---|---|
| `causal-vs-lockstep.test.ts` | identické historie sítí, výstupy a konečné stavy čipů pro všechny firmwary `firmware/multi` (dev, standalone se semínky a variacemi, jiná délka dávky) |
| `causal-align.test.ts` | zastavení = stav lockstep reference v řezu; vyhrává nejdřívější zastavení; krok s breakpointem jiného čipu; zápis do paměti za zastavení; nezávislost na plánování (seedované volby čipu a délky úseků, jiné dávky); práh 5× |
| `lockstep-halt.test.ts` | totéž pro oba plánovače (opakované zastavení a pokračování, stovky cyklů) |
| `variations.test.ts` | losování nezávisí na délce úseků |
| `receiver-start-multi.test.ts` | pravidlo 5: čip napřed zapne uprostřed dávky každý z přijímačů (i přes DMA, AFIO a hodiny v RCC), oba modely časování, různé dávky a čekání; změna přesně na konci pokrytí |
| `dma-multi.test.ts` | DMA čte `INDR` pinu buzeného jiným čipem, CPU běží, spí (CH32V006) nebo vstupuje do přerušení |

## Jak nová periferie přidá svůj lookahead

Periferie, která reaguje na síť bez čtení CPU (TIM záchyt, I2C/SPI slave, DMA spouštěče ADC, …), přidá **jen**:

1. metodu `sensitiveInputs(): readonly SensitiveInput[]` (`nets/sensitive.ts`): síť, lookahead v ns jako **dolní mez** podle aktuálního stavu a `notBeforeNs`, kdy se nejdřív může cokoli projevit; připojí ji do `Machine.sensitiveInputs()`,
2. metodu `unscannedNs()` (čas pohledu na zaznamenanou, ale nezpracovanou změnu sítě) do `Machine.unscannedNs()` a `settle(toNs)` (kanonický stav v řezu), pokud si odvozuje události z historie,
   čte-li po řezu ještě změny **před** ním (USART rozhoduje bity až na konci znaku), i metodu `historyNeeds()`, jinak mu je paměťový limit historií smaže ([REVERSE.md](REVERSE.md)),
3. metodu `touchesInputs(offset, šířka, hodnota)` pro zápisy, které vstup zapnou, přesunou nebo na něm závisí (pravidlo 5); v `plan` plánuj pohled do minulosti jen pro změnu **před** koncem pokrytí,
4. test „kauzální = lockstep“ na desce, kde vstup budí jiný čip nebo součástka (`causal-vs-lockstep.test.ts`), a případ v `receiver-start-multi.test.ts`.

Plánovač, horizonty a zarovnání se nemění.

## Jádro, které čeká na flash (CH32V003)

Během operace řadiče FLASH jádro z flash nečte a stojí ([FLASH.md](FLASH.md)). Pro plánovač je to spící čip (`CpuState.SLEEP` s `cpu.flashWait`): před vlastní událostí (`FLASH_READY`) nic neudělá, jeho periferie ale běží a jejich události ho omezují jako jindy. Probudí ho jen konec operace, přerušení ne. Nic dalšího plánovač nepotřebuje, kauzální = lockstep hlídá `flash-multi.test.ts`.

**Počítadlo taktů na konci úseku:** když úsek skončí u instrukce, která čeká na načtení, může být čekání už v `cycles`, nebo ještě ve `stallStart`, podle toho, kde úsek skončil. Začátek instrukce (`progressNs`) i všechno další je stejné. Dva plánovače se tak v okamžiku pohledu mohou lišit v `cycles` o 1 až 3 takty (zjištěno v M41, platilo i předtím); test to srovná volbou `pendingFetch` v `helpers/compare.ts`.

**Krok** čipu, který na flash čeká, končí až za první instrukcí po operaci. `Machine.step` desce vrátí `flashWait`, deska nechá běžet ostatní čipy a zkusí to znovu. Konec dávky takový krok neukončí (na rozdíl od `wfi`, `W-STEP-SLEEP`).

## Součástky s chováním: tažené shluky (Q-013, M13)

Zařízení na I2C / SPI a další součástky s chováním (§6.1) nejsou uzly, které by plánovače desky spouštěly. Součástka nemá CPU a nikdy nemusí spekulativně předbíhat: její výstup je určen historiemi jejích vstupů a jejími vlastními událostmi. Proto se **dopočítává na požádání** (PDES řízená poptávkou):

- **Shluk** = součástky s chováním spojené sítěmi, které samy budí (např. 10 zařízení na jedné sběrnici I2C: každé čte výslednou úroveň SDA včetně výstupů ostatních). Shluk má vlastní frontu událostí (data), serializovatelný stav a indexy klíče `N + pořadí` svých součástek.
- **Posun shluku** `advanceTo(T)`: zpracuje změny vstupních sítí od čipů a vlastní události v pořadí klíčů `(t, index, pořadí)` až do `T`, nejvýš ale tam, kam sahají historie vstupních budičů čipů (`coveredUntilNs`). Shluk tak nikdy nepředbíhá své vstupy a sám nepotřebuje rollback kvůli předběhnutí.
- **Jediné místo napojení je `NetSet`:** před každou odpovědí o síti, kterou shluk budí (čtení, platnost, příští změna, pokrytí, průběh), se shluk posune. Když vstupy ještě nejsou pokryté, čtení je neplatné a stávající `needSync` (pravidlo 1) nechá zaostávající čip doběhnout.
- **Horizonty:** pokrytí budiče shluku je pokrytí jeho vstupů (konzervativní mez, správná). Lockstep: `hasWatcher` hledá cestu čip → shluk → síť sledovaná jiným čipem.
- **Vlastní změny čipu (M41):** čip, který sleduje síť buzenou shlukem a sám do něj budí (master I2C s vlastní adresou a paměť na sběrnici), by měl horizont svůj klíč + reakce shluku, tedy pár instrukcí. Smyčka přes sebe sama se proto do jeho horizontu počítá jen změnami, které už **udělal** (`Cluster.earliestNs(…, self)`), a jeho úsek skončí hned po instrukci nebo události, ve které změní pin vedoucí do shluku (`PinDriver.feedsCluster` → `ChipContext.ownChange` → `endSlice`, jen když to horizont předpokládal: `Machine.endsOnOwnChange`). Pak se horizonty spočítají znovu. Smyčky přes jiné čipy zůstávají konzervativní, deska s víc čipy na jedné sběrnici je proto dál pomalá. Hledání adres, 60 ms času desky: z 511 433 úseků na 941, z 13,6 s na 0,8 s.
- **Rollback (§7.2):** shluk se uloží na začátku fáze; když se obnovuje čip, jehož budič do shluku vede, obnoví se i shluk a jeho historie se zkrátí na čas fáze. Přehrání ho vytvoří znovu identicky.
- **Řez:** `settle` / `normalizeAtCut` posunou shluky k řezu, takže snímek desky nezávisí na plánovači.
