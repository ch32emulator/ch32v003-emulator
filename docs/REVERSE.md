# Ladění pozpátku (M15, M19, ZADANI.md §7.1, §7.4, §10.3, §10.5)

Deska si pamatuje svůj běh: **kontrolní body** (snímky celé desky) v rozestupu na hranicích dávek a **deník vstupů** s řezy. Z nich umí vrátit celou desku do libovolného dřívějšího řezu: `reverse-stepi`, `reverse-continue`, posuvník času, a uložit běh jako [soubor relace](SESSION.md).

## Zapnutí

- `BoardConfig.reverse` (`true` nebo `{ intervalNs, budgetBytes }`), v `board.json` pole `reverse` (viz [BOARD-JSON.md](BOARD-JSON.md)). Výchozí v jádru: **vypnuto** (série `apps/cli` záznam nepotřebují). **Aplikace (Electron, mock) ho zapíná**, pokud ho soubor nevypíná.
- Bez záznamu je `GdbSession` neohlašuje (`qSupported` bez `ReverseStep+`), `stepBack` odpoví chybou „reverse debugging is off“.

## Co je kontrolní bod (M19)

Snímek desky na hranici dávky (řez `(T, −∞)`). **Je samostatný a úplný**: obnova potřebuje jen jeden bod, nikdy neskládá řetěz rozdílů, a její cena proto nezávisí na počtu ani stáří bodů (test počítá zkopírované stránky).

- **Stav v typovaných polích s pevným rozložením** (`snapshot/state.ts`). CPU, plánovač, časování, periferie i součástky popisují svůj stav jednou, v metodě `visitState(a)` (jméno, typ, hodnota); stejná metoda ukládá i obnovuje. Pole pevné délky leží na stálých místech, seznamy proměnné délky za nimi. Hodnota, která se do typu pole nevejde, je chyba, nikdy tichá změna. Z rozložení se generuje **schéma**: čitelný popis stavu (`saveState()`, `describeState`, testy `describeBoard`) a otisk rozložení v souboru relace.
- **Stránky 256 B se sdílením** (`snapshot/pages.ts`). Bod drží pro každý čip úplné tabulky odkazů na neměnné stránky: SRAM, flash a zabalený stav. Stránka, která se od předchozího bodu nezměnila, se nekopíruje, oba body odkazují na stejnou. Stránky i tabulky mají počty odkazů; vyřazení bodu vrátí jen to, na co nic jiného neodkazuje.
- **Špinavé stránky** (`PagedMemory`): rychlá cesta CPU nepočítá nic navíc. Každý zápis do SRAM už dřív nuloval položky cache dekódovaných instrukcí, které překrývá; nulová položka je zároveň značka „stránka se změnila“ (`DecodeCache.takeWritten`, vybere ji až snímek; položku, která se mezitím znovu dekódovala, nahlásí `Cpu.decodeMiss`). Zápisy do flash jdou jen přes `Bus.writeFlashDirect`, který příznak nastaví. DMA, HPE, programování flash, debugger i deník jdou přes tyto cesty. **Nový zápis do `ram8` / `flash8` musí zneplatnit cache, resp. zavolat `markRange`** (hlídá vlastnostní test proti úplným kopiím, `checkpoints.test.ts`).
- Bod dál nese délku deníku, odkaz na načtené ELF a firmware a seznam varování (sdílený, dokud nepřibude nové).
- Stejné snímky používá zarovnání při zastavení (§7.2): vrácený čip se obnoví z obrazu na začátku dávky.

**Historie sítí nejsou v bodu**: jsou jedna, souvislá, a uchovávají se zpět k nejstaršímu bodu **a před něj tak daleko, jak je běh z toho bodu ještě čte** (níže). Při návratu se platnost historie posune na čas bodu, ale **zaznamenaná budoucnost v ní zůstane** (`History.moveTo`, `n` platných a `m` uložených změn). Běh vpřed ji jen znovu potvrzuje a skok vpřed na pozdější bod ji celou zase zplatní. Vstup v minulosti ji zahodí (`forgetFuture`, §7.3).

> **Oprava chyby z M15.** Do M19 se historie při návratu ořízly. Po skoku zpět a pak vpřed na pozdější kontrolní bod v nich chyběly hrany mezi oběma časy, deska měla špatné úrovně sítí a pokračovala jinak než původní běh (`uart_ping`: po okruhu 7 ms → 1 ms → 7 ms zbyly na síti AB 3 změny z 27). Druhá oprava: obnova stavu časovače zapisovala klidovou úroveň do historie pinů a skok zpět mohl skončit výjimkou „history keys must not decrease“.

**Kam až běh čte zpět** (`Board.historyNeeds`, v bodu pole `needs`; opraveno 2026-12-17). Řez není hranice, za kterou se do historie nikdo nepodívá:

| kdo | co čte zpětně |
|---|---|
| každý čip | vstupní synchronizátory (INDR, EXTI, USART) a události uvnitř instrukce: posledních 64 taktů na všech sítích |
| USART, RX | bity znaku až na jeho konci, start bit, break, bity klidové linky; vždy aspoň tři bity nejpomalejší rychlosti, protože zápis `BRR` posune i ticky, které už proběhly |
| USART, CTS | synchronizátor, také přes standby |
| ADC | piny převodu, který právě běží (hodnota se bere až na konci převodu k času konce vzorkování) |
| EXTI, TIM, SPI, I2C, `PinWatch`, shluky součástek | nic, `settle` a `advanceTo` je v řezu dočtou až k němu |

Historie se proto zkracují podle `needs` nejstaršího bodu, ne podle jeho času. Stejné pravidlo platí pro `netHistoryMaxEntries` (deska bez záznamu) a relace nese poslední změny před svým startem (`start.changes`, [SESSION.md](SESSION.md)). Čip, který usne do standby uprostřed znaku nebo převodu, drží historii **té jedné sítě** po celý standby, i když to přesáhne rozpočet: správný výsledek má přednost.

> **Opravená chyba.** Historie se zkracovaly k času nejstaršího bodu. Když rozpočet nechal jen nejnovější bod, zmizely hrany znaku, který byl právě na cestě, a přijímač dostal jiný bajt (`uart_ping` mezi 6. a 7. ms: `g` místo `d`). Totéž potkalo relaci uloženou uprostřed znaku. Test `retention-forward.test.ts`.

**Rozestup.** První bod vzniká při prvním běhu nebo kroku (ne při vytvoření desky: testy a hostitelé ELF načítají až po něm), další na hranicích dávek:

| stáří bodu | výchozí rozestup |
|---|---|
| do 2 s | 1 ms (každá dávka) |
| do 10 s | 5 ms |
| starší | 10 ms |
| **celá deska spí** (od posledního bodu se žádný čip neprobudil) | 10 ms: přehrání spánku je levné |

Cenu skoku určuje přehrání od nejbližšího bodu, proto je blízká minulost hustá. `intervalNs` (`reverse.intervalMs`) nastaví jeden rozestup pro celý záznam a platí přesně, i když deska spí.

**Rozpočet** (`budgetBytes`, výchozí **64 MiB**; stránky, tabulky, režie bodů a historie 21 B na změnu): při překročení se **starší polovina** bodů ředí (každý druhý pryč), takže nedávná minulost zůstane hustá a dosah roste. Když většinu rozpočtu zabírají historie (rychlé PWM), nebo už není co ředit, odpadne začátek záznamu a historie se oříznou. Uvolňuje se na 90 % rozpočtu, aby se ředění nespouštělo u každého bodu. Spotřeba a dosah: [BENCHMARKS.md](BENCHMARKS.md) (M19).

## Deník vstupů a řezy

Deska stojí mezi operacemi vždy v **řezu** (§6.2): na hranici dávky `(T, −∞)` nebo ve stopu čipu `(t, index)`. Každý vstup deníku nese řez, kde vznikl: `timeNs` a (jen ve stopu) `cutIndex`. Vstupy: tlačítko, analogový zdroj, hodnota zařízení, vynucený pin, text do konzole, připojení debuggeru, `vdd`, výpadek HSE, studený start, `load` (**s obrazem firmwaru**, ten je teď součástí záznamu), a zápisy debuggeru (paměť, registr, reset, flash). Deník se **neořezává** (jeden záznam jsou desítky bajtů; odchylka od §6.3 „čistí v souladu s nejstarším kontrolním bodem“, A-048); soubor relace obsahuje jen záznamy od nejstaršího kontrolního bodu.

**Pravidlo použití:** vstup se použije **při příchodu do jeho řezu** (všechny řezy `≤` řezu vstupu proběhly, žádný `>`). Stav „v řezu k“ je tedy stav po všech vstupech s řezem `≤ k`.

## Přehrání (tiché)

`replayTo(kontrolní bod, cíl)`: obnova bodu → po úsecích **jedné dávky** běh do řezu (zavedeno kvůli chybě plánovače [Q-016](QUESTIONS.md), od 2026-12-17 opravené) → u každého vstupu běh do jeho řezu, `applyEntry`, dál → řez cíle (`normalizeAtCut`). Přehrání **nezastavuje** (breakpointy jsou potlačené příznakem `Cpu.bpSuppress`, jinak se projdou jako Continue), nic nezapisuje do deníku, výstup konzole, který už UI dostalo, se **nepřehrává podruhé** (`deliveredNs`). Výsledek je stav, který měla deska v tom řezu při běhu vpřed (test: shoda `describeBoard` včetně historií sítí).

## Operace

- **Reverse step čipu X** (`Board.reverseStep`): deska se vrátí do řezu těsně před posledním krokem čipu X (krok = to, co dělá `step`: vstup do přerušení + první instrukce obsluhy je jeden krok); ostatní čipy stojí ve stejném řezu. Hledání: z kontrolního bodu se přehraje do bodu o 64 cyklů (pak ×8) před stavem, odtud se krokuje X (lockstep, jako `step`) a poslední hranice před současným řezem je cíl; pak se přehraje do ní. Asi 8 000 cyklů před místem hledání si deska nechá **pomocný bod** (`Board.near`, mimo seznam, není v souboru relace): další kroky zpět přehrávají od něj. Čip, který **spí**, se vrací k instrukci, kterou usnul (`Cpu.sleepSince`), ne po jedné dávce. Stojí-li deska u nejstaršího bodu, je výsledek `begin`.
- **Reverse continue** (`Board.reverseContinue`): od posledního kontrolního bodu před řezem se přehrává s **aktivními breakpointy všech čipů** do současného řezu a sbírají se zásahy `(čas, index)`; nejpozdější vyhrává (prázdné → předchozí úsek). **Více zásahů v téže nanosekundě: později je zásah s větším indexem čipu** (klíč §6.2: při jízdě zpět se jde nejdřív do čipu s větším indexem, potom s menším; v řezu `(t, i)` už čipy s nižším indexem vykonaly instrukce začínající v `t`). Zásah v samém řezu, kde deska stojí, se nepočítá. Žádný zásah → začátek záznamu (`begin`: všechny čipy zastaveny na nejstarším kontrolním bodě).
- **Posuvník** (`Board.seek`): řez `(T, −∞)`, `T` se omezí na rozsah záznamu; všechny čipy zastavené.
- **Vpřed v minulosti:** `Run`, `step`, `continue` pokračují z řezu; dokud na desku čekají vstupy deníku, běží po **úsecích do jejich řezů** (kauzálně od hranice dávky, ve stopu lockstep) a použijí je. Dosáhne-li deska nejzazšího řezu, je zase „živá“.
- **Vstup v minulosti** (§7.3): zahodí se budoucnost (deník za řezem, kontrolní body za ním, výstup), vstup se zapíše a běh se počítá znovu.
- Zastavené čipy (držené relací GDB nebo UI) po návratu zůstanou zastavené a držené; čip, kvůli kterému se vracíme, je zastaven s důvodem `step` / `breakpoint`.

## GDB

`qSupported` ohlašuje `ReverseStep+;ReverseContinue+`, jen když deska nahrává. Paket `bs` = `Board.reverseStep(čip relace)`, `bc` = `Board.reverseContinue()` (zásah **kteréhokoli** čipu; relace jiného čipu dostane `T05` se stavem svého čipu v témže řezu). Odpověď přijde hned (deska přehrává uvnitř volání). Konec záznamu: `T05 … replaylog:begin;` (GDB: „Reached end of recorded history; stopping.“). `monitor recording` vypíše rozsah záznamu. Ověřeno skutečným `gdb-multiarch` (`packages/gdb/test/gdb-reverse.test.ts`: `reverse-stepi`, `reverse-continue`, konec záznamu nad blink a nad deskou `uart_ping`).

**Poznámka k více relacím:** relace jiného čipu se o návratu **nedozví** (RSP nemá asynchronní zprávu mimo non-stop režim); její GDB má v paměti staré registry. Po návratu z jiné relace dej v ní `stepi` / `info registers` po `flushregs`, nebo ji připoj znovu.

## VS Code (§10.5): zjištění a doporučení

DAP má `supportsStepBack`, požadavky `stepBack` a `reverseContinue`. Čtení zdrojů rozšíření (2026-12-05, `raw.githubusercontent.com`, master):

| Rozšíření | `supportsStepBack` | `stepBackRequest` / `reverseContinueRequest` |
|---|---|---|
| **Native Debug** (`webfreak.debug`, WebFreak001/code-debug) | ano (`gdb.ts` v `initializeRequest`) | ano (`mibase.ts`: `miDebugger.step(true)`, `miDebugger.continue(true)`; chybová hláška radí `target record-full`) |
| **Cortex-Debug** (`marus25.cortex-debug`) | **ne** (v `initializeRequest` není) | **ne** |

(Zjištěno čtením zdrojů, ne spuštěním VS Code; `backend/mi2/mi2.ts` Native Debugu, který posílá `-exec-step --reverse` apod., jsem nečetl.)

**Doporučení:**
1. **Nic nevyvíjet.** Ovládání zpět je v **konzoli GDB** ve VS Code (Debug Console, `-exec reverse-stepi`, `-exec reverse-continue`) i v terminálu `gdb-multiarch`; stub je podporuje. V Cortex-Debug tlačítka Krok zpět **nejsou**.
2. Chce-li zadavatel tlačítka ve VS Code, je nejmenší cesta **Native Debug** s `request: attach`, `target: localhost:3333`, `remote: true`, `gdbpath: gdb-multiarch` (sdílí stub). `stepBack` je tam **řádkový** `reverse-step` (GDB ho skládá z řady `bs`, od M19 ≈ 1 ms na instrukci; řádek s dlouhou smyčkou pořád zdrží). Ruční ověření: Q-017 krok 6.
3. Vlastní DAP adaptér (rozhoduje zadavatel, M17+): jen když je Native Debug nedostatečný; stub má vše, co by potřeboval (`bs`/`bc`, `replaylog`).

## UI

Řádek v liště desky (`BoardBar`): **◀◀ Continue back** (reverse continue), **posuvník času** v rozsahu záznamu (pustit = jít tam; deska se pozastaví), počet kontrolních bodů a paměť, odznak **in the past**, **Export session…**, **Import session…**. V panelu čipu **◀ Step back** (vedle Step). Po návratu zobrazí UI stav v řezu (registry, zdroj, piny, logický analyzátor do potvrzeného času); konzole se neopakuje. **Run** z minulosti přehraje záznam a pak pokračuje.

## Omezení a odchylky

- **Řádkový Step Back ve VS Code (Native Debug) a `reverse-step` / `reverse-next` v GDB přes dlouhou smyčku trvají prakticky neomezeně dlouho** (rozhodnutí zadavatele 2026-12-06: ponecháno jako omezení). GDB skládá řádkový krok zpět z jednotlivých `bs` (instrukcí) a končí, až se dostane na jiný řádek. Před řádkem za `Delay_Ms(250)` je to smyčka `while( ((int32_t)( SysTick->CNT - targend )) < 0 );` (`ch32fun.c:1890`), asi 4,5 milionu instrukcí; jeden `bs` stál v M15 40–45 ms (obnova kontrolního bodu a přehrání), tedy dny. **Od M19 stojí ≈ 0,9 ms**: 3000 `bs` přes `Delay_Ms` (0,15 ms emulovaného času) trvá 2,6 s místo 163 s (63×). Celá prodleva 250 ms je pořád víc než hodina, omezení proto platí dál. Čip při tom není zacyklený, jen se vrací smyčkou. Obejití: **Reverse / `reverse-continue`** k breakpointu, breakpoint před `Delay_Ms`, nebo přesný `-exec reverse-stepi`; rozjetý krok jde zastavit Pause / Stop ve VS Code. Tlačítko **Step back** v emulátoru (F8) vrací jednu instrukci a omezení se ho netýká. Stub nepozná řádkový krok od `reverse-stepi` (oba jsou `bs`), takže jej nelze zrychlit přeskočením smyčky bez ztráty přesnosti `reverse-stepi`.

- Pokud se **volba kroku** čipu v minulosti rozhodne jinak než při běhu (spící čip: krok skončí na hranici dávky, `W-STEP-SLEEP`), je hranice kroků jiná než u běhu vpřed; `reverse-stepi` spícího čipu vrací **k instrukci, kterou usnul**, ne o „prázdný krok“ (A-048).
- Přehrání jde po dávkách jako běh vpřed (zavedeno kvůli Q-016, ta je od 2026-12-17 opravená).
- Vpřed v minulosti s čekajícími vstupy: lockstep ve stopovém řezu (pomalejší).
- Stav `bpSkipPc` (přeskočení breakpointu při Continue) není zárukou: po návratu na zásah je čip zastaven a Continue ho přeskočí.
