# Klíč události, řez a lockstep (M8)

Popis toho, jak deska s více čipy drží **jednu časovou osu** (ZADANI.md §6.2, §6.7, §7.2). Kód: `packages/core/src/board/lockstep.ts` (plánovač a pravidlo pořadí), `board/board.ts` (řez dávky, zastavení, krok), `Machine.progressNs()`.

## Klíč a viditelnost

Každý přístup k síti a každá změna budiče má klíč `(čas_ns, index, pořadí)`:

- `čas_ns` je čas desky v celých nanosekundách (`timeOf(takt)`, přesná aritmetika, A-013),
- `index` je index čipu (součástky mají indexy za čipy: N + pořadí),
- `pořadí` je počitadlo přístupů čipu (`netSeq`).

**Instrukce přistupuje ke sběrnici v čase svého začátku** (po případném čekání na fetch, `stallStart`). **Čtení s klíčem `k` vidí právě změny s klíčem `< k`**: zápis jiného čipu ve stejné nanosekundě je vidět, jen když má zapisující čip nižší index. Test: `packages/core/test/lockstep-visibility.test.ts` (různé frekvence čipů, obě pořadí indexů, o 1 ns dřív a později).

## Klíč čipu a lockstep

Klíč čipu je `(Machine.progressNs(), index)`. `progressNs()` je čas, **před kterým je vše vykonáno**:

| Stav čipu | `progressNs()` |
|---|---|
| běží | čas další instrukce (u instrukce čekající na fetch čas jejího začátku), nebo čas nevykonané události, je-li dřív |
| spí (`wfi`) | čas nejbližší vlastní události, `∞` když žádnou nemá (spící čip nemění výstupy a vnější podnět mu přijde jako událost jeho vlastní fronty: pravidlo 4 v §6.4) |
| zastavený | čas, kde stojí |

Tento čas je i „postup“ budiče sítě (`PinDriver.validAt`, `coveredUntilNs`): čtenář sítě ví, že historie budiče je do něj úplná.

`runLockstep(chips, end)`: vždy běží čip s **nejmenším klíčem** a jen tak dlouho, dokud mu klíč zůstává nejmenší: limit běhu je `sliceLimitNs(klíč druhého)` (čip s nižším indexem smí ještě provést vše, co začíná přesně v čase druhého, čip s vyšším ne), nejvýš konec dávky. Úsek je `Machine.runUntilNs(limit, { cutEvents: true })`. **`cutEvents`**: události fronty čipu s taktem `≥ limit` se nevykonají ani tehdy, když je instrukce, která limit přesáhla, „odnesla“ čítač taktů za ně. Událost je akce s klíčem, smí běžet jen když je její klíč nejmenší (jinak by např. přijímač USART při dekódování rámce četl síť dřív, než ji ostatní čipy dopsaly). `Cpu.eventLimit` to hlídá; čip, který běží sám (testy jednoho čipu, `Machine.runUntil`), ho nemá.

Důsledky:

- čtení sítě v lockstepu **nikdy nepotřebuje synchronizaci** (`needSync` by znamenal chybu plánovače a skončí výjimkou),
- spící čip s aktivním citlivým vstupem (EXTI, USART RX) se honí za postupem sousedů po jednom taktu (jeho událost `EXTI_PLAN` / `USART_RX_PLAN` stojí na konci pokrytého rozsahu historie). Správné, ale pomalé: to řeší kauzální plánovač (M9),
- sítě se čtou a skenují jen do pokrytého rozsahu (`NetSet.coveredUntil`): EXTI a USART RX **neskenují historii za čas, který ostatní budiče ještě nedopsaly**.

## Dávka, řez, uspání

Dávka končí řezem `(T, −∞)`: každý čip vykonal všechny instrukce a události se začátkem `< T`. Spící čipy se na konci dávky dopočítají do `T` (`runUntilNs(T)`), takže jejich čítač taktů nezávisí na tom, jak byl běh rozsekán (délka dávky, `runUntil` po kouscích). Vstupy z UI (tlačítko, vynucení pinu, text do konzole) se dějí **mezi dávkami**, takže dostanou čas hranice dávky (`BoundaryDriver`, deník vstupů).

## Zastavení desky (§7.2, lockstep)

Čip A zastaví (breakpoint, `ebreak`, chyba v přísném režimu) v okamžiku, kdy je jeho instrukce s klíčem `kA` globálně nejmenší. Všechny čipy tedy vykonaly právě to, co má klíč `< kA`: **deska je v řezu `kA`, nic se nezarovnává ani nevrací** (A-012). Čas desky je čas `kA`. Držení (hold), události `halted` / `resumed` / `waitingFor` a pauza na hranici dávky jsou beze změny proti F2.

**Krok čipu A** (`Board.step`, §10.4): provede se instrukce A (vstup do přerušení a první instrukce obsluhy jsou jeden krok), pak běží deska k řezu klíče *další* instrukce A (A je pro ostatní „zmrazená“ překážka). Jiný čip B, který v tom intervalu narazí na breakpoint s klíčem `kB`, zastaví desku dřív: krok A je hotový, A stojí za instrukcí; vznikají dvě události `halted` (A: krok, B: breakpoint). Když B zastaví dřív, než přijde na A řada, krok A zůstane „rozpracovaný“ a po pokračování desky se dokončí. Krok spícího čipu: čas skočí na probuzení, ostatní čipy běží; nevzbudí-li se do konce dávky, krok končí na hranici dávky na `wfi` s varováním `W-STEP-SLEEP`. Čip držený relací GDB krok jiného čipu zablokuje (deska nebeží), držení z UI se krokem uvolní.

Zmrazení časovačů a hodin (A-011) je důsledek: nic neběží, dokud deska nejede.

## Co z toho plyne pro kauzální plánovač (M9)

Sdílené jsou: klíč, `sliceLimitNs`, definice `progressNs()`, `cutEvents` a řez dávky. Kauzální plánovač smí čipu dát delší úsek než lockstep (do horizontu), ale výsledek musí být bit po bitu stejný (§6.4, §13).
