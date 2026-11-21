# Fáze F4: Více čipů a automatizace (M8 – M10)

> Zdroj pravdy je `ZADANI.md`. Odkazy `§x.y` míří do `ZADANI.md`. Před začátkem fáze si přečti celé `ZADANI.md`, zejména **§6, §7 a §10.4**, na nich celá fáze stojí.

**Cíl fáze:** deska s N čipy CH32V003 (cílově desítky) a součástkami propojenými sítěmi na jedné časové ose a **automatizované série a průzkum kombinací** přes `apps/cli`. To je hlavní přínos emulátoru (§6.9), proto fáze přichází hned po přerušeních a USART (F3) a před ostatními periferiemi (F5). Pořadí:
- **M8:** funkčně úplná deska v lockstepu, headless, s `apps/cli`, variacemi a profily.
- **M9:** kauzální plánovač jako optimalizace, která musí dát bit po bitu stejný výsledek jako lockstep.
- **M10:** GDB a UI pro víc čipů, logický analyzátor.

K dispozici jsou citlivé vstupy EXTI, USART RX a součástky (generátor). Periferie z F5 (TIM, DMA, ADC, I2C, SPI, …) si pak každá přinese vlastní lookahead a test kauzální = lockstep.

Každý krok uzavři zelenými testy a commitem.

---

## M8: Deska s více čipy v lockstepu + `apps/cli`

### Krok 1: Konfigurace desky

**Studuj:** §6.1, §5.3 (UID per čip), §6.9 (generátor konfigurace).

- Formát `board.json` (čipy, frekvence v celých Hz včetně skutečné HSI/HSE a dob náběhu PLL/HSE, UID, porty GDB, model časování, `debuggerAttached`, sítě, součástky), validace, dokumentace v `docs/`.
- Desktop načte soubor a ELF/HEX/BIN, core dostane data.
- Konfigurace pro jeden čip (implicitní i ze souboru) zůstává (zpětná kompatibilita M0–M7).

**Test:** načtení desky se 2, 10 a 20 čipy; chybná konfigurace (neexistující pin, kolize portů, dva čipy se stejným `id`) → srozumitelná chyba.

### Krok 2: Pořadí událostí, řez a lockstep

**Studuj:** §6.2 (klíč události, řez, posun klíče), §6.5, §6.6, §6.7.

- Klíč `(čas_ns, index, pořadí)`, pravidlo „instrukce přistupuje ke sběrnici v čase svého začátku, čtení vidí změny s menším klíčem“ a **řez**. Implementuj je jednou, ve sdíleném kódu, který budou používat oba plánovače.
- Režim `lockstep` (§6.7) jako výchozí plánovač desky s víc čipy: vždy instrukce nebo událost s globálně nejmenším klíčem; čip běží přes `runUntil(firstCycleAtOrAfter(…))`, dokud je jeho klíč nejmenší.
- Hranice dávky jako řez, razítkování vstupů z UI, potvrzený čas (§6.5, §6.6). Nečinná deska skočí na konec dávky.
- Napiš a přelož testovací firmwary `firmware/multi/` pro M8 (§13): `uart_ping`, `uart_ping_idle` (přerušení IDLE), `uart_ring`, `gpio_exti_handshake`, `bitbang_uart`.

**Testy:**
- jednotkové testy pravidla viditelnosti: zápis a čtení ve stejné nanosekundě z čipů s různým indexem, různé frekvence čipů,
- všechny firmwary M8 z `firmware/multi/` fungují v lockstepu (očekávané výstupy a průběhy na sítích); `uart_ring` pro N = 2, 5, 10, 20,
- determinismus dvou běhů,
- dva spící čipy čekající jeden na druhého (vzájemné EXTI) neuvíznou a probudí se ve správném okamžiku,
- vstup z UI (tlačítko) během dávky dostane čas hranice dávky.

### Krok 3: Zastavení desky (lockstep)

**Studuj:** §7.1 – §7.3, §10.2, §10.4.

- Debug API desky (§10.2): halt/resume/step(chipId), držení (hold), události `halted`/`resumed`/`waitingFor`.
- Zastavení jako řez (§7.2, lockstep): bez rollbacku.
- Krok čipu na desce (§10.4): instrukce A, pak běh do řezu klíče další instrukce A; breakpoint jiného čipu v intervalu zastaví desku dřív (krok A je přesto hotový).
- Pauza na hranici dávky (§6.6).
- Změna stavu za zastavení zahodí budoucnost a zapíše se do deníku s klíčem řezu (§7.1, §7.3).
- Zmrazení časovačů a hodin čipů s deskou (A-011).
- Záznam A-012 (řez) v `ASSUMPTIONS.md`.

**Testy:**
- breakpoint na A → stav všech čipů je řez `kA` (každý čip vykonal právě instrukce s menším klíčem),
- krok čipu A, během něhož narazí na breakpoint čip B (§10.4): A je za instrukcí, B na breakpointu,
- zápis do paměti čipu B za zastavení → pokračování odpovídá deníku a je deterministické při přehrání,
- opakované zastavení a pokračování (stovky cyklů v testu) dá stejný konečný výsledek jako běh bez zastavení.

### Krok 4: Věrnost vůči HW a `apps/cli`

**Studuj:** §6.8, §6.9, §11 (A-018, A-028).

- **Režim variací** (§6.8) s bezstavovým losováním: HSI, náběh PLL, latence přerušení, synchronizace vstupů, zpoždění debug hostitele, vzor RAM (HSE přibude v M14). Profily `dev` a `standalone`, výpis losovaných hodnot do logu, A-028 se zdroji rozsahů (datasheet: přesnost HSI, náběh PLL).
- **`apps/cli`** (§6.9): `emu run` a `emu sweep`, generátor konfigurace `gen.mjs`, paralelní série ve `worker_threads` (`--jobs`), pravidla `--expect`, metriky `--measure`, report CSV/JSON, `board.json` a příkaz k zopakování pro každé selhání, návratový kód. Návod v `docs/`.
- Vlastní testovací firmware `firmware/race_demo` (§13): souběh přerušení a hlavní smyčky, který se projeví jen u části semínek.
- CI: série `apps/cli` se semínky pro `blink`, `debugprintfdemo`, `uartdemo`, `systick_irq` (profil `standalone`) a `uart_ping`.

**Testy:**
- testy §13 „Vzor RAM, variace a profily“: stejné semínko = identický běh; různá semínka mění jen položky z tabulky variací a jen v jejich rozsahu; snímek s variacemi; `debugprintfdemo` v `standalone` nevisí,
- **losování nezávisí na délce úseků:** stejná deska s variacemi v lockstepu a s uměle rozsekanými úseky čipů (různé délky `runUntil`) dá identické losované hodnoty i výsledek (příprava na M9),
- `apps/cli` nad `race_demo` se 100 semínky najde aspoň jedno selhání, vypíše ho a opakované spuštění s tímto semínkem selže stejně; nad `blink` projde všech 100 semínek,
- `uart_ping` v profilu `standalone` projde se 100 semínky (odchylky HSI v rozsahu datasheetu nesmí rozbít UART); statistika do `BENCHMARKS.md`,
- výsledek série je stejný pro `--jobs 1` a `--jobs N`; `emu sweep --sample` se stejným semínkem vybere stejné kombinace; `uart_ring` přes `gen.mjs` s `--param n=2,5,10,20`.

**Benchmark** (do `BENCHMARKS.md`): lockstep s 1, 2, 10 a 20 čipy (spící i běžící, s komunikací i bez); paralelní série (běhy za minutu podle `--jobs`).

### Hotovo (M8), když

1. Všechny testy z kroků 1–4 jsou zelené.
2. Deska s 20 čipy (`uart_ring`) běží headless v lockstepu i přes `apps/cli` (benchmark v `BENCHMARKS.md`).
3. Dokumentace: `docs/` obsahuje formát `board.json`, generátor konfigurace, popis klíče, řezu a lockstepu a návod k `apps/cli`.

Tag `m8`.

---

## M9: Kauzální plánovač (optimalizace)

### Krok 5: Kauzální plánovač

**Studuj:** §6.4 (pravidla 0–4, výpočet horizontů, lookahead jako funkce stavu), §6.5, §6.6.

- Pravidlo 0: čip s globálně nejmenším klíčem smí vždy postoupit.
- Pravidlo 1: čtení čeká, dokud mají budiče klíč `≥ k − L` (přerušitelné čtení CPU z M2/M4, odložení události periferie). Pozor na rovnost času a nižší index.
- Pravidlo 2: nejdřívější změna výstupu jako minimum z meze dané CPU (u běžícího CPU jeho aktuální klíč) a meze dané periferií; **horizonty najednou přes celou desku (LBTS)** včetně součástek s chováním a přepočet při změně vstupních podmínek a stavu, na kterém závisí lookahead.
- Pravidlo 3: čip s nejmenším klíčem do `min(horizont, konec dávky)`.
- Pravidlo 4: žádné zápisy do cizích front. Odvozené události si cílový čip vytváří z historií na začátku úseku.
- Lookahead existujících citlivých vstupů (EXTI, USART RX včetně IDLE, součástky) zdokumentuj v `docs/` s odkazy do TRM. Periferie z F5 přidají své.
- Rozhraní pro lookahead navrhni tak, aby nová periferie v F5 přidala jen svou funkci lookaheadu a test, bez zásahu do plánovače.

### Krok 6: Snímky a zarovnání s rollbackem

**Studuj:** §7.1, §7.2.

- Snímky všech čipů a součástek na hranici dávky (konzistentní snímek desky).
- Zarovnání při zastavení (§7.2, kauzální plánovač): doběh čipů pozadu, obnova a společné přehrání čipů napřed (s oříznutím vlastních historií na čas snímku), vyhrává nejdřívější zastavení, stop reply až po zarovnání.

**Testy:**
- **kauzální = lockstep:** identické historie všech sítí, výstupy a konečné stavy čipů a součástek pro všechny firmwary v `firmware/multi/` a pro desky s 1 čipem z F2 a F3,
- **nezávislost na plánování** (§13): různé délky dávky a seedované přípustné volby plánovače → identické výsledky; při selhání se vypíše semínko,
- `uart_ping_idle`: výsledek shodný s lockstepem (lookahead IDLE),
- **kauzální = lockstep i se zapnutými variacemi** a s různými semínky (bezstavové losování, §6.8),
- breakpoint na A → všechny čipy mají stav shodný s lockstep referencí v řezu `kA`,
- „vyhrává nejdřívější zastavení“ (dva breakpointy na různých čipech, různé časy, jeden objevený až při přehrání),
- zastavení v okamžiku, kdy čip čeká na budiče (pravidlo 1),
- krok čipu A s breakpointem čipu B v intervalu: shodné s lockstepem,
- zápis do paměti čipu B za zastavení → pokračování odpovídá lockstep běhu se stejnou změnou ve stejném řezu,
- opakované zastavení a pokračování (stovky cyklů v testu) dá stejný konečný výsledek jako běh bez zastavení.

**Benchmark** (do `BENCHMARKS.md`): 1, 2, 10 a 20 čipů (spící i běžící, s komunikací i bez), srovnání s lockstepem, počet přepnutí mezi čipy, počet rollbacků; `uart_ring` s N = 10 a 20.

**Výkonnostní práh (§13):** kauzální plánovač aspoň 5× rychlejší než lockstep na `uart_ping` se 2 čipy. **Když práh nesplní, zastav se a předlož analýzu.** Deska zůstává funkční v lockstepu; přepínač plánovače v UI, `board.json` a `apps/cli`.

### Hotovo (M9), když

1. Všechny testy z kroků 5–6 jsou zelené, včetně **kauzální = lockstep**, **nezávislosti na plánování** a **zarovnání = lockstep reference**.
2. Výkonnostní práh je splněný a změřený v `BENCHMARKS.md` (nebo zadavatel odsouhlasil analýzu).
3. Kauzální plánovač je výchozí pro desky s víc čipy (i v `apps/cli`); lockstep jde zvolit.
4. Dokumentace: `docs/` obsahuje popis kauzálního plánovače (pravidla, výpočet horizontů, lookahead jednotlivých vstupů s odkazy do TRM) a postup, jak nová periferie přidá svůj lookahead.

Tag `m9`.

---

## M10: GDB a UI desky

### Krok 7: GDB na víc čipech

**Studuj:** §10.3, §10.4, §10.5.

- Server na každý čip (port z `board.json`), držení z relací.
- **Výchozí režim:** stop reply dostane jen relace, která zastavení způsobila.
- **Volitelný režim „Zastavit všechny relace“** (přepínač v UI a v `board.json`): stop reply všem relacím čekajícím na `c`/`s`. Ověř chování gdb a VS Code se zvoleným signálem a zapiš A-014.
- Všechny situace z tabulky §10.4.
- `docs/`: `launch.json` s `compounds` pro víc čipů (Cortex-Debug nebo Native Debug), postup pro PlatformIO s více prostředími, postup „selhání z `apps/cli` → otevřít v UI a GDB“.

**Testy:** scénáře z tabulky §10.4 automatizovaně proti `packages/gdb` (víc současných TCP relací), v obou režimech.

### Krok 8: UI desky a logický analyzátor

**Studuj:** §4, §12.

- Hlavní okno: pohled na desku (čipy, součástky, dráty z `board.json`; u desek s desítkami čipů přehledné rozložení nebo seznam), stav desky („čeká na relaci GDB čipu X“), čas desky, poměr k reálnému času, ovládání desky, profil a semínko.
- **Odtržení panelu čipu do samostatného okna** (`BrowserWindow` + vlastní MessagePort + vlastní Pinia; zavření okna vrátí panel).
- Panel každého čipu v okamžiku zastavení: registry, disassembly, **zdrojový řádek (DWARF z M7)**, konzole.
- **Logický analyzátor:** výběr sítí všech čipů, společná časová osa desky, kurzor v okamžiku zastavení, data z historií budičů do potvrzeného času; volitelný dekodér UART.
- Otevření `board.json` selhaného běhu z `apps/cli` se semínkem.
- Log varování filtrovatelný podle čipu.

**Test:** ruční ověření podle kontrolního seznamu v `docs/` (zapiš ho, §0 bod 6), plus komponentové testy storů.

### Hotovo (M10), když

1. Deska ze 2 čipů s `firmware/multi/uart_ping` funguje v UI: oba čipy, dráty, konzole obou čipů, logický analyzátor ukazuje průběh UART na síti.
2. Breakpoint ve VS Code na čipu A zastaví celou desku. Panel čipu B v aplikaci ukazuje jeho zdrojový řádek a registry ve stejném okamžiku. Pause ve VS Code u čipu B ukáže totéž.
3. Režim „Zastavit všechny relace“ funguje podle §10.4.
4. Testy kroku 7 jsou zelené.
5. Panel čipu jde odtrhnout do samostatného okna a vrátit.
6. Selhání `race_demo` nalezené přes `apps/cli` jde otevřít v UI a zopakovat.
7. Dokumentace v `docs/`: VS Code a PlatformIO pro víc čipů, kontrolní seznam UI.

Tag `m10`.
