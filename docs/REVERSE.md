# Ladění pozpátku (M15, ZADANI.md §7.1, §7.4, §10.3, §10.5)

Deska si pamatuje svůj běh: **kontrolní body** (snímky celé desky) v rozestupu na hranicích dávek a **deník vstupů** s řezy. Z nich umí vrátit celou desku do libovolného dřívějšího řezu: `reverse-stepi`, `reverse-continue`, posuvník času, a uložit běh jako [soubor relace](SESSION.md).

## Zapnutí

- `BoardConfig.reverse` (`true` nebo `{ intervalNs, budgetBytes }`), v `board.json` pole `reverse` (viz [BOARD-JSON.md](BOARD-JSON.md)). Výchozí v jádru: **vypnuto** (série `apps/cli` záznam nepotřebují). **Aplikace (Electron, mock) ho zapíná**, pokud ho soubor nevypíná.
- Bez záznamu je `GdbSession` neohlašuje (`qSupported` bez `ReverseStep+`), `stepBack` odpoví chybou „reverse debugging is off“.

## Co je kontrolní bod

Snímek desky na hranici dávky (řez `(T, −∞)`): `Machine.saveState` všech čipů **bez historií pinů a bez flash**, stav součástek a shluků, stimuly z UI, varování součástek, odkaz na načtené ELF a firmware. **Flash** je jedno pole sdílené kontrolními body, mezi nimiž se nezměnila (porovnání 16 KB, ne kopie). **Historie sítí se do kontrolního bodu neukládají**: jsou jedna, souvislá a při obnově se oříznou na čas bodu (`NetSet.truncateSource`, `Cluster.restore`); přehrání je vytvoří znovu stejné. Proto se historie uchovávají zpět **až k nejstaršímu kontrolnímu bodu** (starší se zahodí, `base` zůstane stav v tom čase); počet záznamů na ovladač už nelimituje `limitHistory`, limit je rozpočet.

První kontrolní bod vzniká při prvním běhu nebo kroku (ne při vytvoření desky: testy a hostitelé ELF načítají až po něm). Další na první hranici dávky nejméně o `intervalNs` (výchozí **10 ms**) po předchozím. Interval kratší než dávka (1 ms) se zaokrouhlí na dávku.

**Rozpočet** (`budgetBytes`, výchozí **64 MiB**; součet kontrolních bodů a historií): při překročení se **starší polovina** kontrolních bodů ředí (každý druhý pryč), takže nedávná minulost zůstane hustá a dosah do minulosti roste; když není co ředit, odpadne nejstarší a historie se oříznou. Odhad velikosti je `estimateBytes` (`snapshot/codec.ts`), historie 21 B na změnu. Změřená spotřeba je v [BENCHMARKS.md](BENCHMARKS.md).

## Deník vstupů a řezy

Deska stojí mezi operacemi vždy v **řezu** (§6.2): na hranici dávky `(T, −∞)` nebo ve stopu čipu `(t, index)`. Každý vstup deníku nese řez, kde vznikl: `timeNs` a (jen ve stopu) `cutIndex`. Vstupy: tlačítko, analogový zdroj, hodnota zařízení, vynucený pin, text do konzole, připojení debuggeru, `vdd`, výpadek HSE, studený start, `load` (**s obrazem firmwaru**, ten je teď součástí záznamu), a zápisy debuggeru (paměť, registr, reset, flash). Deník se **neořezává** (jeden záznam jsou desítky bajtů; odchylka od §6.3 „čistí v souladu s nejstarším kontrolním bodem“, A-048); soubor relace obsahuje jen záznamy od nejstaršího kontrolního bodu.

**Pravidlo použití:** vstup se použije **při příchodu do jeho řezu** (všechny řezy `≤` řezu vstupu proběhly, žádný `>`). Stav „v řezu k“ je tedy stav po všech vstupech s řezem `≤ k`.

## Přehrání (tiché)

`replayTo(kontrolní bod, cíl)`: obnova bodu → po úsecích **jedné dávky** běh do řezu (dávka je kvůli [Q-016](QUESTIONS.md): kauzální plánovač dává u dlouhého volání jiný výsledek než lockstep) → u každého vstupu běh do jeho řezu, `applyEntry`, dál → řez cíle (`normalizeAtCut`). Přehrání **nezastavuje** (breakpointy jsou potlačené příznakem `Cpu.bpSuppress`, jinak se projdou jako Continue), nic nezapisuje do deníku, výstup konzole, který už UI dostalo, se **nepřehrává podruhé** (`deliveredNs`). Výsledek je stav, který měla deska v tom řezu při běhu vpřed (test: shoda `describeBoard` včetně historií sítí).

## Operace

- **Reverse step čipu X** (`Board.reverseStep`): deska se vrátí do řezu těsně před posledním krokem čipu X (krok = to, co dělá `step`: vstup do přerušení + první instrukce obsluhy je jeden krok); ostatní čipy stojí ve stejném řezu. Hledání: z kontrolního bodu se přehraje do bodu o 256 cyklů (pak ×8) před stavem, odtud se krokuje X (lockstep, jako `step`) a poslední hranice před současným řezem je cíl; pak se přehraje do ní. Čip, který **spí**, se vrací k instrukci, kterou usnul (`Cpu.sleepSince`), ne po jedné dávce. Stojí-li deska u nejstaršího bodu, je výsledek `begin`.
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
2. Chce-li zadavatel tlačítka ve VS Code, je nejmenší cesta **Native Debug** s `request: attach`, `target: localhost:3333`, `remote: true`, `gdbpath: gdb-multiarch` (sdílí stub). `stepBack` je tam **řádkový** `reverse-step` (GDB ho skládá z řady `bs`: jeden krok = přehrání do 10 ms, takže řádek s tisíci instrukcí zdrží). Ruční ověření: Q-017 krok 6.
3. Vlastní DAP adaptér (rozhoduje zadavatel, M17+): jen když je Native Debug nedostatečný; stub má vše, co by potřeboval (`bs`/`bc`, `replaylog`).

## UI

Řádek v liště desky (`BoardBar`): **◀◀ Continue back** (reverse continue), **posuvník času** v rozsahu záznamu (pustit = jít tam; deska se pozastaví), počet kontrolních bodů a paměť, odznak **in the past**, **Export session…**, **Import session…**. V panelu čipu **◀ Step back** (vedle Step). Po návratu zobrazí UI stav v řezu (registry, zdroj, piny, logický analyzátor do potvrzeného času); konzole se neopakuje. **Run** z minulosti přehraje záznam a pak pokračuje.

## Omezení a odchylky

- **Řádkový Step Back ve VS Code (Native Debug) a `reverse-step` / `reverse-next` v GDB přes dlouhou smyčku trvají prakticky neomezeně dlouho** (rozhodnutí zadavatele 2026-12-06: ponecháno jako omezení). GDB skládá řádkový krok zpět z jednotlivých `bs` (instrukcí) a končí, až se dostane na jiný řádek. Před řádkem za `Delay_Ms(250)` je to smyčka `while( ((int32_t)( SysTick->CNT - targend )) < 0 );` (`ch32fun.c:1890`), asi 4,5 milionu instrukcí; jeden `bs` stojí 40–45 ms (obnova kontrolního bodu a přehrání), tedy dny. Naměřeno na `blink.elf`: 3000 `bs` = 125 s a posun o 0,17 ms emulovaného času. Čip při tom není zacyklený, jen se vrací smyčkou. Obejití: **Reverse / `reverse-continue`** k breakpointu, breakpoint před `Delay_Ms`, nebo přesný `-exec reverse-stepi`; rozjetý krok jde zastavit Pause / Stop ve VS Code. Tlačítko **Step back** v emulátoru (F8) vrací jednu instrukci a omezení se ho netýká. Stub nepozná řádkový krok od `reverse-stepi` (oba jsou `bs`), takže jej nelze zrychlit přeskočením smyčky bez ztráty přesnosti `reverse-stepi`.

- Pokud se **volba kroku** čipu v minulosti rozhodne jinak než při běhu (spící čip: krok skončí na hranici dávky, `W-STEP-SLEEP`), je hranice kroků jiná než u běhu vpřed; `reverse-stepi` spícího čipu vrací **k instrukci, kterou usnul**, ne o „prázdný krok“ (A-048).
- Kauzální plánovač: viz Q-016 (délka volání ≥ 3 ms dává jiný výsledek než lockstep); přehrání proto jde po dávkách.
- Vpřed v minulosti s čekajícími vstupy: lockstep ve stopovém řezu (pomalejší).
- Stav `bpSkipPc` (přeskočení breakpointu při Continue) není zárukou: po návratu na zásah je čip zastaven a Continue ho přeskočí.
