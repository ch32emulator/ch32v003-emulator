# Uživatelské rozhraní (stav M12)

Aplikace: `pnpm dev` (Electron). Firmware do utility procesu při startu: `EMU_ELF=$PWD/firmware/prebuilt/debugprintfdemo.elf pnpm dev` (absolutní cesta: `pnpm dev` běží v `apps/desktop`), nebo tlačítko **Open ELF…** v liště čipu (vedle jména firmwaru; nahrává do toho čipu). Pod Linuxem s AppArmor `NO_SANDBOX=1`.

## Hlavní okno

- Lišta desky: profil a semínko (trvale viditelné, ZADANI.md §6.8), Run / Pause, Reset (SRAM přežije) a Cold start (zapnutí: SRAM a registry dostanou počáteční vzor), rychlost (reálný čas / maximum), čas desky (jen potvrzený, §6.5), poměr emulovaného a reálného času, a **na koho deska čeká** (§10.2: relace GDB, UI). V pravém horním rohu lišty je `?` (sekce *Top bar* nápovědy). **Téma** (jen v aplikaci): *system* / *light* / *dark*, uložené v `emulator-settings.json` (`theme`); hlavní proces ho nastaví jako `nativeTheme.themeSource`, takže ho přes `prefers-color-scheme` převezmou všechna okna (odtržené panely, okno dokumentace) i nativní prvky. Web má vlastní přepínač VitePress, proto se tam přepínač aplikace neukazuje. **Ask when the board is too busy** (`askWhenBusy`, M33) je i na webu.
- Pohled na desku: čipy jako bloky (zatím jeden).
- Panel čipu:
  - stav (běží / spí / zastaveno + důvod: breakpoint, ebreak, krok, pauza, reset), HCLK, počet taktů, kdo čip drží;
  - **Step**, **Halt**, **Continue**, **Reset chip**, **Reset & halt**;
  - **Console**: výstup `printf` z debug schránky (jen potvrzený čas) a vstupní řádek; text jde přes deník vstupů do firmwaru (`handle_debug_input`);
  - **Source** (M7): zdrojový kód firmwaru z DWARF `.debug_line`: výběr souboru (jen soubory, které mají kód), číslování řádků, **aktuální řádek** při zastavení (podle `pc`, volba „follow pc“ přepíná soubor sama) a **breakpoint na řádek**: klik na okraj nastaví breakpoint na všech adresách řádku (smyčka `for` jich má víc), druhý klik je odstraní; řádek bez kódu přesune breakpoint na nejbližší další řádek s kódem a řekne to. Od M35 jsou všechny řádky stejně vysoké, okraj a číslo řádku mají pevnou šířku a dlouhý řádek se posouvá s celým okénkem (stejně v Disassembly). Zdrojové soubory čte utility proces (`node:path`, `apps/desktop/src/utility/sourceFiles.ts`); cesty jsou cesty počítače, které firmware přeložil, takže když soubor na tomto počítači není, panel nabídne **mapování kořene zdrojů** (`/home/builder/proj` → `C:\\work\\proj`, nejdelší shoda vyhrává, mapování přežije výměnu desky). Rozdíl proti ELF po `load` z GDB ukazuje hlavička panelu čipu. ELF bez `-g` dostane hlášku místo kódu;
  - **Registers**: x0–x15 s ABI názvy, pc a hlavní CSR; barevně vyznačené změny od posledního zastavení;
  - **Disassembly**: tlačítko „Current line“ vrátí okno na instrukci na pc; okolí pc se symboly z ELF (včetně XW, `c.lbu`…), klik na okraj přepíná breakpoint;
  - **Memory**: hexdump, adresa nebo název symbolu, zkratky SRAM / Flash / RCC / SysTick (čtení bez vedlejších efektů);
- **Pins** (M4): PA/PC/PD (vstup / výstup / alternativní funkce, úroveň z **sítě** pinu, plovoucí a zkrat jsou vyznačené); u vstupu volba `–` / `0` / `1` (vynucení budičem z UI, přes deník vstupů, v čase nejbližší hranice dávky);
- **Pohled na desku** (M4, od M36 se schématem, viz níže): karty čipů, spojení sítí v textu pod nimi a vedle živé schéma. **LED** svítí podle podílu posledních 50 ms, bliká přesně s historií sítě. **Open board…** otevře `board.json` (`docs/BOARD-JSON.md`), **Open ELF…** firmware pro vybraný čip;
- **GDB** (M5): hlavička panelu ukazuje `GDB 127.0.0.1:3333`, „held by GDB session“ a „flash differs from ELF“ (po `load`); zastavení z GDB se projeví v UI a Pause v UI v GDB (`docs/GDB.md`);
- **Warnings**: deduplikovaný log (id, čip, pc, počet), `Clear` ho vyprázdní.

## Jedno okno pro aplikaci i web (Q-019)

Obsah hlavního okna je komponenta **`EmulatorView.vue`** (lišta desky, deska, panel vybraného čipu, logický analyzátor, varování). `App.vue` k ní přidá panel Lessons, zvýraznění a klávesy F5–F11; web dokumentace (`apps/docs`, `LiveEmulator.vue`) ukazuje tutéž `EmulatorView` s panelem Lessons a zvýrazněním (bez kláves: F5 v prohlížeči obnoví stránku). V prohlížeči (web, mock) `lib/host.ts` skryje, co bez Electronu nejde: servery GDB („stop all GDB sessions“, odznak portu), odtržení panelu, Open board…, mapování adresáře zdrojů (panel Source místo něj řekne, že zdroj kódu kompilátoru tu není, a odkáže na Disassembly). Panel Source na desce s více čipy ukazuje, čí je (*chip A*), a řádek bez kódu ohlásí výrazně i s firmwarem čipu. Panely čipu se v úzkém místě složí do jednoho sloupce (`@container`, pod 720 px). Na webu se rámeček „Show me“ a panel Lessons kreslí pod pevnou navigací stránky; `LiveEmulator.vue` předá `TourOverlay` výšku navigace (`topInset`), rámeček se na ní ořízne a prvek pod ní se nejdřív odroluje.

## Editor desky (M29)

Zadání: [../faze/F12-editor-desky.md](../faze/F12-editor-desky.md). Tlačítka **Edit board…** (deska, která právě běží) a **New board** (jeden čip) v liště otevřou jedno samostatné okno. Vlevo je seznam součástek, uprostřed plocha, vpravo vlastnosti.

**Knihovna, nebo vlastní plocha (rozhodnuto prototypem 2026-12-25): vlastní plocha v SVG.** Zkoušel jsem `@xyflow/vue` 2.1.0 (oficiální Vue Flow, MIT, stabilní od 16. 11. 2026; starší `@vue-flow/core` 1.48.2 nemá vydání od ledna 2026).

| Co editor potřebuje | Vue Flow |
|---|---|
| posun, zvětšení, mřížka, výběr oblastí „celé uvnitř“, přesun | umí |
| natočený čip s 20 vývody | jde, polohy vývodů se ale měří ze stránky a drát končí mimo mřížku (o velikost kolečka) |
| drát kliknutím s ohyby po cestě | neumí: kliknutí do prázdna rozdělaný drát zruší |
| pravoúhlé dráty s ohyby | jen vlastní kresbou hrany |
| napojení na existující drát | neumí (hrana není cíl) |
| okno bez Node.js a s přísným CSP | běží |

Dráty, ohyby, uzly i zásah myší by tedy byly stejně vlastní a stav knihovny by se musel držet shodný s dokumentem editoru, na kterém stojí kroky zpět. Žádná závislost nepřibyla.

**Kde co je**
- `src/editor/` je logika bez okna, Electronu a Node.js (R4), celá testovaná v `test/editor-logic.test.ts`: `document.ts` (neměnný dokument, sítě z drátů `withNets`), `edits.ts` (úpravy, každá vrací nový dokument), `history.ts` (kroky), `layout.ts` (otevření desky, samočinné rozmístění), `geometry.ts` (tvary a vedení drátů), `hit.ts` (co je pod ukazatelem), `groups.ts` (skupiny), `clipboard.ts` (kopírování), `values.ts` (pole vlastností).
- `renderer/src/stores/editor.ts` je stav okna a řeč s hostitelem, `renderer/src/components/editor/` komponenty, `main/editorWindow.ts` okno a dotaz na neuložené změny, `shared/editorText.ts` všechny texty.
- Protokol: `boardGet`, `boardApply`, `boardSave`, odpověď `boardReply` se stejným `reqId`.

**Pravidla**
- **Sítě vždy plynou z drátů.** Samočinné jméno je `N1`, `N2`, …; každé jiné je od uživatele a při spojení i rozdělení se zachová (ze dvou takových vyhraje to, které je v desce dřív, a okno to napíše). Síť s jedním vývodem nemá drát, je to jméno vývodu.
- **Dráty bez ohybů vede editor sám** a drží je dál od součástek a od drátů jiných sítí, aby nic nevypadalo spojené, co spojené není. Drát s ohybem vede tudy, kudy ho nakreslil uživatel. Cestu celou deskou nehledá, na to je ohyb.
- **Programy čipů** patří k dokumentu, ale drží je okno. Když uživatel v hlavním okně nahraje jiný ELF do čipu desky, která je v editoru, editor ho převezme a **Apply** ho nevrátí zpátky.
- **Neuloženo** se měří proti souboru, ne proti emulátoru: Apply desku neuloží. Hostitel si to pamatuje (`unsaved`), takže to ví i znovu otevřený editor.
- Nový čip ani součástka nepotřebují změnu editoru: čip se kreslí z popisu (`packages`, `sides`), součástka z katalogu. Vlastní značku mají jen `gnd`, `vdd`, `resistor`, `button`, `led`, `pullup` a `pulldown` (`SYMBOLS` v `geometry.ts`), ostatní jsou obdélník s vývody.

**Ovládání:** kliknutí na vývod začne drát, kliknutí do prázdna ho ohne, kliknutí na vývod nebo drát ho ukončí (jde i tažením), Esc ruší. Kolečko zvětšuje, prostřední tlačítko nebo mezerník s tažením posouvá. R natočí, Delete smaže. Všechny klávesy vypíše `?`.

**Výběr, schránka a kroky zpět (M30)**
- **Výběr** jsou součástky podle jména a dráty podle pořadí (`groups.ts`). Tažení z prázdného místa vybere, co je celé uvnitř (R3); Shift nebo Ctrl přidává a ubírá. Přesun, natočení a zarovnání berou s sebou dráty mezi vybranými součástkami i jejich uzly; dráty ven se jen natáhnou.
- **Schránka** (`clipboard.ts`) je systémová a nese text JSON se značkou, deskou a programy čipů. Vložení ho zkontroluje stejně jako soubor desky, cizí nebo poškozený text neudělá nic. **Cesta k programu v textu není** (nemá co odcházet z počítače); při vložení v témže okně si ji editor pamatuje sám. Kopírují se jen dráty mezi vybranými součástkami, vlastní jméno sítě dostane další volné číslo (`BTN` → `BTN2`) a čip nový port GDB i UID.
- **Vkládá se** ke kurzoru, jinak vedle originálu, vždy na nejbližší místo, kde nic neleží.
- **Kroky:** každá úprava je jeden krok s názvem (ukáže ho bublina tlačítek Undo a Redo), tažení i řada stisků šipek je jeden. Historie přežije Save i Apply; po otevření jiné desky začíná znovu. Při kreslení drátu bere Ctrl+Z zpět ohyby.

**Nálezy (M31):** seznam dole a trojúhelníky u vývodů. Nálezy kresby počítá `checkDrawing` z jádra po každé úpravě, nálezy běžící desky (`ERC-…`, `A-016`) se přidají, jen dokud běží právě tahle kresba; totéž dvakrát se neukáže. Kliknutí v seznamu místo ukáže, uložení nic nebrání.

**Návod a obrázky:** `apps/docs/guides/draw-a-board.md`, otevře ho i `?` v editoru. Obrázky dělá `pnpm --filter @ch32v003/desktop images` ze skutečného editoru (bez displeje pod `xvfb-run -a`); po změně vzhledu editoru je udělej znovu.

**Vyzkoušení bez Electronu:** `?mock&editor=new`, `?mock&editor=edit&demo=oled`. **Zkouška okna:** třetí část `pnpm --filter @ch32v003/desktop smoke` (`main/smokeEditor.ts`) kreslí desku skutečným ukazatelem, spustí ji, zkouší oblast, schránku, nabídku a kroky a zavře okno se změnami; `EMU_SMOKE_SHOT=<soubor.png>` uloží obrázek okna, když zkouška selže.

## Vývoj bez Electronu

`pnpm --filter @ch32v003/desktop mock` spustí jen renderer (Vite, port 5173). Stránka `http://localhost:5173/?mock&elf=debugprintfdemo.elf` v běžném prohlížeči provozuje desku přímo ve stránce (`src/renderer/src/mockHost.ts`, stejný `BoardController` jako v utility procesu). Je to pomůcka pro vývoj a ladění UI; aplikace ji nenačítá.

## Architektura

`renderer (Pinia: emu, chips)` ⇄ `emuLink` (jediné místo s MessagePortem) ⇄ `utility: BoardController` (`Board` + `BoardDriver`). Protokol `EmuCommand` / `EmuEvent` je v `packages/core/src/protocol`. Výstupy (konzole, varování, stavy čipů) odcházejí jen do potvrzeného času; stav čipu při běhu 30× za sekundu, při zastavení okamžitě.

**Potvrzování (F13, M32).** Každé okno má v `BoardHost` vlastní `WindowFeed` (`src/utility/windowFeed.ts`), stejný pro utility proces, Web Worker i mock:

- Stavy (deska, čipy, vývody, sítě, varování) a konzole jdou v jedné zprávě `publication` s pořadovým číslem. Okno ji potvrdí příkazem `published`, až ji zpracovalo a Vue obnovilo stránku (`emuLink.ts`, přes `MessageChannel`, protože na skrytém okně `requestAnimationFrame` stojí a `setTimeout` je zpomalený). Dokud potvrzení nepřijde, další publikace nejde.
- Ze stavů čeká jen nejnovější. Konzole čeká celá, nejvýš 100 000 bajtů na čip (tolik ukazuje i panel Console); při přetečení se vynechají nejstarší celé řádky a v konzoli je místo nich `… 950 lines skipped …`.
- Odpovědi na požadavky, chyby a `boardReplaced` jdou hned. Stav nové desky na potvrzení nečeká, okno je do té doby prázdné.
- Měření ve skutečném okně: `pnpm --filter @ch32v003/desktop window-load` (`scripts/window-load.mjs`, po `build`), čísla v [BENCHMARKS.md](BENCHMARKS.md).

**Otázka při zahlcení (F13, M33).** Když okno dlouhodobě nestíhá, emulátor desku pozastaví a okno se zeptá. Všechny meze jsou v `src/utility/overload.ts`.

- **Metrika** (`ConfirmTimes`, jedna v každém `WindowFeed`): publikace potvrzená později než za 500 ms je pozdní. Okno nestíhá, když pozdní publikace zabraly přes polovinu posledních 3 s. Jedna samotná nestačí, pokud nezabrala celé 3 s (otevření panelu, úklid paměti).
- **Pomalá deska se nepočítá jako pomalé okno (R4).** Potvrzení, které přijde během výpočtu dávky, přečte emulátor až po ní. Doba se proto počítá jen do předposledního pohledu, kdy potvrzení ještě jistě nebylo.
- **Kdy se neměří:** 1 s po spuštění desky, připojení okna, jeho zobrazení a po mezeře delší než 1 s mezi pohledy (uspaný počítač, dávka delší než 1 s); vůbec na skrytém okně (`windowVisible`, posílá `emuLink.ts` podle `visibilitychange`), když deska stojí, a ve vývojovém `?mock` (`sameThread`).
- **Příčina** (`BusyLog`): poslední sekunda skutečného času. Nejvýš jeden čip (od 1000 znaků za sekundu), jedna součástka (od 100 změn) a nová upozornění (od 20); vypíšou se nejvýš dvě nejsilnější. Změny součástek se čtou z budičů sítí, `core` se kvůli tomu neměnil (jen typy protokolu).
- **Pozastavení** zastaví jen smyčku desky mezi dávkami (`driver.pause()`), čipy se nezastaví a GDB nic nedostane (R5). Otázka je součást stavu desky (`boardState.overload`), takže ji ukazuje každé okno i okno znovu načtené a odpověď v jednom ji zavře ve všech.
- **Odpovědi** (`overloadAnswer`): *Continue* a *Continue with less console output* se na téže desce už neptají (R1). *Leave it paused* je od té chvíle běžné *Pause* (čipy zastavené, jdou krokovat, GDB dostane zastavení); další *Run* měří znovu. *Run* z jiného okna nebo z GDB otázku zavře.
- **Méně výstupu (R2):** okno dostane konzoli nejvýš jednou za sekundu, dohromady nejvýš 1000 bajtů, rozdělených rovným dílem mezi čipy, které něco vypsaly. Zůstává nejnovější text; když deska zastaví, přijde konec výpisu hned. Platí do nového postavení desky.
- **Okno:** `BusyQuestion.vue`, texty `busyText` v `lib/strings.ts`, nastavení `askWhenBusy` (zaškrtávátko v horní liště, výchozí zapnuto, R3).
- **Zkouška ve skutečném okně:** `window-load question hidden` a `window-load boards` (všechny ukázky a lekce v obou rychlostech bez otázky; `--part 1/3` rozdělí práci, `--throttle 4` zpomalí procesor okna).

**Pojistka (F13, M34).** Část, která neodpovídá, se po otázce spustí znovu. Meze (`STUCK_MS` 10 s, `ASK_AGAIN_MS` 30 s) a počítání ticha (`Silence`) jsou v `src/shared/guard.ts`, texty v `src/shared/guardText.ts`.

- **Kdo koho hlídá:** okno hlídá emulátor (`WindowFeed.stuck`, i u stojící desky: každou sekundu pošle prázdnou publikaci), emulátor hlídá hlavní proces (`guard-ping`), na webu stránka (`workerPort.ts`). Mezera v pohledech se počítá nejvýš jako 1 s, takže uspaný počítač otázku nevyvolá.
- **Okno** (`main/emulatorProcess.ts`): emulátor ohlásí `guard-window`, hlavní proces se zeptá systémovým dialogem (**Wait** / **Reload the window**), ukončí proces stránky, počká na `render-process-gone` a teprve potom ji načte. Na skryté okno se ptá, až je vidět. Událost `unresponsive` se nepoužívá, sama nepřišla.
- **Deska zamrzlého okna** se pozastaví podle M33 (do 5 s, i s otázkou); s vypnutou otázkou nebo po *Continue* běží dál. Znovu načtené okno dostane posledních 100 000 bajtů konzole každého čipu (`BoardHost.history`); totéž dostane i nově odtržený panel, který dřív začínal prázdný.
- **Emulátor:** při každé změně desky, programu, souboru nebo rychlosti pošle `guard-kept` (`KeptBoard`: deska s programy, zdrojové soubory ukázky, kořeny zdrojů, rychlost; u záznamu text souboru). Nový proces z toho desku postaví dřív, než se k němu připojí okna. Po neočekávaném konci se spustí hned, bez otázky.
- **Pád hned po startu** (do 5 s): podruhé za sebou se spustí s prázdnou deskou, potřetí aplikace skončí s vysvětlením.
- **Editor (R7):** po každém kroku pošle kresbu hlavnímu procesu (`EditorDraft`, jen v paměti) a po novém načtení ji sám otevře. Kroky zpět se neobnoví.
- **Okno po restartu emulátoru:** `emu.attach(port, 'restarted')` zahodí starou desku a dokončí všechny čekající požadavky, aby v panelech nic nezůstalo viset.
- **Zkouška:** čtvrtá část `pnpm --filter @ch32v003/desktop smoke` (`main/smokeGuard.ts`): nekonečná smyčka v okně, v editoru a v emulátoru, ukončený a na Linuxu i zastavený proces.

## Deska s více čipy (M10)

- **Pohled na desku**: čipy jako dlaždice (u desítek čipů mřížka s hustým rozložením, stav a čas každého čipu), **dráty mezi čipy** (sítě z `board.json` s úrovní, seznam vodičů `čip.pin ⟷ čip.pin`), součástky. Klik na čip ho vybere pro panel; tlačítko **detach** (⧉) u panelu čipu ho **odtrhne do samostatného okna** (vlastní `BrowserWindow`, vlastní `MessagePort` do utility procesu a vlastní Pinia; zavření okna panel vrátí do hlavního okna). Se zavřením hlavního okna se zavřou i odtržené panely, editor a nápověda a aplikace skončí.
- **Source: tlačítko „Current line“** vrátí panel na řádek pc zastaveného čipu (i do jiného souboru); panel se při zastavení posouvá jen uvnitř vlastního okna kódu, nikdy neposouvá celou stránku.
- **Reset / Cold start** (lišta desky): Reset = SYSRESET všech čipů (SRAM přežije), Cold start = výpadek napájení (SRAM a registry dostanou startovací vzorek, §6.8). Žádné z nich nenuluje čas desky ani historii drátů: čas jen roste.
- **Přepínač čipů** se při zastavení sám přepne na čip, který právě zastavil na breakpointu, `ebreak` nebo po kroku (VS Code a okno ukazují stejný čip); Pause ani opakované zveřejnění téhož zastavení volbu uživatele nemění.
- **Lišta desky**: profil a semínko, **plánovač** (kauzální / lockstep, přepíná se i `board.json` `scheduler`), poměr emulovaného a reálného času, **režim GDB** „Zastavit všechny relace“ (§10.4), čas desky a **na koho se čeká** („čeká na relaci GDB čipu B“).
- **Run při ladění z VS Code:** drží-li čip relace GDB, je vedle tlačítek horní lišty oranžový štítek „The debugger holds chip0: press Continue in VS Code“ (`held-by-debugger`, na konci řádku, aby se tlačítka neposouvala) a stejný text v bublině Run a Continue. Run zůstává povolené: na desce s více čipy uvolní čipy zastavené z UI, relaci GDB čip nevezme (ZADANI.md §10.4).
- **Registers**: registry jsou ve skupinách podle významu (Program flow: `pc`, `ra`, `sp`; Saved: `s0`, `s1`; Fixed: `gp`, `tp`, `zero`; Arguments, results: `a0` až `a5`; Temporaries: `t0` až `t2`), skupina se čte shora dolů; rozdělení je v `lib/registerGroups.ts`, texty v `lib/strings.ts` (na přání zadavatele 2026-12-22, dřív dva sloupce sudých a lichých).
- **Panel čipu v okamžiku zastavení**: registry, disassembly, **zdrojový řádek** (DWARF, M7) a konzole se ukazují **pro každý čip ve stejném okamžiku** (řezu) zastavení desky; hlavička panelu ukazuje čas čipu a jeho GDB port.
- **Logický analyzátor** (`LogicAnalyzer.vue`): výběr sítí **všech čipů** (zaškrtávátka), společná **časová osa desky**, kurzor v okamžiku zastavení (nebo klik), data z historií budičů **do potvrzeného času**; volitelný **dekodér UART** (8N1, rychlost) nad vybranou sítí.
- **Log varování** filtrovatelný podle čipu (výběr nad tabulkou).
- **Vylosované hodnoty** režimu variací (HSI a LSI čipů, semínko vzoru RAM) jsou v rozbalovacím bloku lišty (`profile standalone`); selhání z `apps/cli` se otevře přes **Open board…** (`docs/CLI.md`, `docs/GDB.md`).

### Kontrolní seznam ručního ověření M10 (zapsat výsledek do `docs/QUESTIONS.md`, Q-010)

Příprava: `NO_SANDBOX=1 EMU_BOARD=$PWD/docs/boards/uart-ping-dev.json pnpm dev` (`NO_SANDBOX=1` jen v terminálu bez povoleného `userns`); VS Code má v `.vscode/launch.json` konfigurace „board: chip A / B“ a `compounds` „board A + B“.

1. Hlavní okno ukazuje **dva čipy A a B**, dva dráty (`AB`, `BA`), v liště profil a semínko; **Run**: v konzolích obou čipů (přepínač čipů) přibývá text, v **logickém analyzátoru** (vybrat `AB`, `BA`) je vidět průběh UART a dekodér ukáže bajty `a`…`e`.
2. VS Code, `compounds` z `docs/GDB.md`: **breakpoint v `USART1_IRQHandler` čipu A** → zastaví **celá deska**; panel čipu B v aplikaci ukazuje jeho **zdrojový řádek a registry ve stejném okamžiku** (stejný čas desky v hlavičkách obou panelů).
3. **Pause ve VS Code u čipu B** (relace B) ukáže stejný stav (SIGINT, žádný další běh).
4. Přepínač **„Zastavit všechny relace“**: po zásahu breakpointu A dostane stop reply i relace B (VS Code ukáže zastavení obou ladění); Continue v obou pokračuje.
5. **Odtržení panelu** čipu B (⧉): otevře se okno se zdrojem, registry a konzolí B; zavření okna vrátí panel.
6. `emu run --board docs/boards/race-demo.json --seeds 1..100 …` najde selhání; adresář `failures/run…/` otevřít v UI (**Open board…**), **Run**: selhání se zopakuje (stejná vylosovaná HSI, stejné `g_lost`).

## Panely periferií (M11)

- **Peripherals** v panelu čipu (`PeripheralPanel.vue`): výběr periferie (TIM1, TIM2, EXTI, AFIO; další přibývají s milníky), registry s **dekódovanými poli** (jen pole s nenulovou hodnotou, názvy hodnot u režimů: `OC1M = PWM 1`, `SMS = encoder 3`…), změněné registry od posledního čtení barevně. Registry se čtou `peekem` (stejná cesta jako panel Memory, bez vedlejších efektů): po zastavení čipu, tlačítkem **Refresh** a při zapnutém **live** každých 250 ms i za běhu. Popis registrů je v `packages/core/src/peripherals/regmap.ts` (data podle TRM a `ch32v003hw.h`).
- Ukázky: `?mock&demo=pwm` (komplementární PWM s mrtvou dobou, dva dráty `CH1`, `CH1N`), `?mock&demo=capture` (čip A budí PWM, čip B ho zachytává přes TIM1); `docs/boards/tim-pwm.json`, `docs/boards/tim-capture.json` pro aplikaci (`EMU_BOARD=…`).

### Kontrolní seznam ručního ověření M11 (Q-011) — ověřeno zadavatelem 2026-11-30

Příprava: `NO_SANDBOX=1 EMU_BOARD=$PWD/docs/boards/tim-capture.json pnpm dev`.

1. **Run**, po ≈ 100 ms (firmware A čeká na `Delay_Ms(100)`) v panelu čipu A vybrat v **Peripherals** TIM1 a **live**: `CTLR1 = CEN`, `CNT` se mění, `CCER = CC1E CC1P CC1NE CC1NP`, `BDTR = DTG=… MOE` (hodnota DTG se mění po 20 ms), `CH1CVR = 5000`, `ATRLR = 10000`, `PSC = 9`.
2. V **Logic analyzer** (**show**, zaškrtnout sítě `PWM` a `CH1N`, okno 10 ms): `PWM` má periodu 2,083 ms a střídu 50 %, `CH1N` je jeho doplněk s mezerou (mrtvá doba).
3. Čip B (přepínač čipů) + Peripherals TIM1: `CHCTLR1 = CC1S=input TIx, CC2S=input TIy`, `CCER = CC1E CC2E CC2P`, `DMAINTENR = CC1IE CC2IE`; v **Console** čipu B přibývají řádky `capture 1 …` / `capture 0 …` (rozdíl vzestupná → sestupná 1042 µs = 50 000 taktů / 48).
4. **Pause**, panel Peripherals se po zastavení obnoví a ukazuje stav v okamžiku zastavení u obou čipů (A i B).
5. V okně Electronu přepnout **Detach** na čipu B: panel Peripherals je i v odtrženém okně.

### Rezistory, napájení a spojené sítě (M28)

- Pohled na desku neukazuje symboly `gnd` a `vdd`, u rezistoru ukáže hodnotu. Jméno sítě u LED, tlačítka a rezistoru je to, na kterém je vývod čipu. Síť spojená rezistory má v seznamu drátů všechna jména (`MOSI + MISO`), v logickém analyzátoru po najetí myší. Ukázka: Examples → `button-two-leds`.

### Analogový zdroj a DMA / ADC panely (M12, Q-011)

- **Posuvník analogového zdroje** v pohledu na desku (`BoardView.vue`, komponenta `analog`): tažení posílá `setAnalog` (deník vstupů, platí od nejbližší hranice dávky). Ukázky: `?mock&demo=adc`, `docs/boards/adc-pot.json`.
- Panel **Peripherals** nabízí navíc **DMA1** (7 kanálů: CFGR s poli, CNTR, adresy, INTFR) a **ADC1** (STATR, CTLR1/2, sekvence, data).

#### Kontrolní seznam ručního ověření M12 (Q-011) — ověřeno zadavatelem 2026-11-30

Příprava: `NO_SANDBOX=1 EMU_BOARD=$PWD/docs/boards/adc-pot.json pnpm dev`.

1. **Run**; po ≈ 100 ms se v konzoli objevují řádky `Count: N adc: 310` (1,0 V · 1023 / 3,3).
2. V pohledu na desku přetáhnout **posuvník** `pot` na ≈ 2,5 V: v následujících řádcích je `adc: 775`.
3. Panel **Peripherals → ADC1** (live): `CTLR2 = ADON EXTSEL`, `RSQR3: SQ1 = 7`, `RDATAR = 0x0136` (310), po posuvníku 0x0307 (775); **DMA1** ukazuje nulové kanály.
4. **Pause** a posuvník znovu: hodnota se projeví až po **Run** (od nejbližší hranice dávky).

### Zařízení I2C / SPI a displej SSD1306 (M13, Q-014)

- **Displej SSD1306** (`ssd1306-i2c`, `ssd1306-spi`) se v pohledu na desku kreslí jako panel (`OledDisplay.vue`, 2× zvětšený, `height` 32 / 64 řádků); obraz je obsah GDDRAM s nastavením displeje (zapnutí, inverze, kontrast, A1/C8 = vzpřímeně, A-043).
- **Obecné zařízení** (`i2c-device`, `spi-device`): u každého zdroje hodnoty je číselné pole; změna posílá `setDeviceValue` (deník vstupů, platí od nejbližší hranice dávky).
- **Skriptovaný master** (`i2c-master`, `spi-master`): počet transakcí a poslední přečtená data.
- Panel **Peripherals** nabízí navíc **I2C1**, **SPI1** a (M14) **PWR**; **FLASH** ukazuje i `OBR` a `WPR` (načtené option bytes).
- Ukázky: `?mock&demo=oled`, `?mock&demo=sensor`; desky `docs/boards/i2c-oled.json`, `i2c-sensor.json`, `i2c-eeprom.json`, `i2c-slave.json`, `spi-oled.json`, `spi-slave.json`, `spi-master-slave.json`.

#### Kontrolní seznam ručního ověření M13 (Q-014)

1. `NO_SANDBOX=1 EMU_BOARD=$PWD/docs/boards/i2c-oled.json pnpm dev`, **Run**: po ≈ 0,3 s je na panelu `oled` (128 × 32) binární vzor, po ≈ 2,2 s dvě úhlopříčky (X), dál čáry, kružnice, obrázek bomby, text; v konzoli `initializing i2c oled...done.` a názvy režimů. **Peripherals → I2C1** (live): `CTLR1 = PE ACK`, `CKCFGR: CCR = 1, DUTY, F/S = fast`, za běhu `STAR2: MSL BUSY TRA`.
2. `EMU_BOARD=$PWD/docs/boards/spi-oled.json`: **Run**, po ≈ 0,3 s náhodný obraz 128 × 64, pak se mění (hra Life). **Peripherals → SPI1**: `CTLR1 = MSTR, BR = /2, SPE, SSI, SSM, BIDIOE, BIDIMODE`.
3. `EMU_BOARD=$PWD/docs/boards/i2c-sensor.json`: v konzoli řádky `id=a5 value=1234 …` (firmware tiskne každé 2 ms); u součástky `sensor` za běhu přepsat **temp** na 777 a potvrdit Enter (nebo opustit pole; Esc zahodí): pole se během psaní nepřepisuje, další řádky mají `value=777`. **Pause** zastaví do desetin sekundy.
4. `EMU_BOARD=$PWD/docs/boards/i2c-slave.json`: LED `led` svítí 500 ms a 500 ms je zhasnutá (emulovaného času; skriptovaný master zapisuje registr 0 = 1 / 0 a mezitím ho čte), u `master` roste počet transakcí a poslední čtení je `01 00 00` / `00 00 00`. Mimo přenosy běží deska zhruba 0,6× reálného času.
5. `EMU_BOARD=$PWD/docs/boards/spi-master-slave.json` (dva čipy): v konzoli čipu `master` `spi 0: 00 41 be ef ok` … `done 5 ok`, v konzoli `slave` řádky `RX/MOSI(4): …`. **Warnings:** jen `W-CLK` (příklad `spi_slave` píše do SPI1 před zapnutím jeho hodin) a `A-015` (plovoucí piny čtené přes `INDR`).


### Ladění pozpátku a soubor relace (M15, Q-017)

- Lišta desky má řádek **◀◀ Continue back** (reverse continue), **posuvník času** (rozsah záznamu; po puštění deska jde na ten čas a stojí), údaj `čas ms z začátek … konec ms`, odznak **in the past** (deska stojí v minulosti: Run přehrává záznam), počet kontrolních bodů a paměť, **Export session…** a **Import session…**. V panelu čipu je **◀ Step back** vedle **Step**.
- Návrh UX (§M15 „předlož, pokud není jednoznačný“): tlačítka jen když deska nahrává; Step back i Continue back **samy pozastaví** běžící desku; posuvník se aktualizuje s časem desky a při tažení neposílá nic (jen při puštění), aby se nepřehrávalo na každý pixel; po návratu UI ukazuje stav v řezu (registry, zdroj, disassembly, piny, analyzátor), konzole se neopakuje.
- Export ukládá relaci s vloženým firmwarem (`embedFirmware`); Import ji nahradí desku (jako **Open board…**): deska stojí na začátku záznamu, **Run** ji přehrává.

#### Kontrolní seznam ručního ověření M15 (Q-017)

1. `NO_SANDBOX=1 EMU_BOARD=$PWD/docs/boards/button-pullup.json pnpm dev` (nebo `docs/boards/blink-leds.json`), **Run** asi 3 s, kliknout na tlačítko `sw1` (u button), **Pause**. V liště je posuvník a počet kontrolních bodů > 1.
2. **◀ Step back** v panelu čipu 3×: `pc` v registrech se vrací o instrukci, `t` čipu klesá; **Step** 3× vrátí stejná `pc`. Tlačítko je zašedlé na začátku záznamu.
3. Posuvník na ≈ ⅓: deska stojí, odznak **in the past**; konzole **neopakuje** už vypsané řádky; **Run** pokračuje (tlačítko se přehrává a po dosažení konce odznak zmizí).
4. U čipu nastavit breakpoint (klik v disassembly nebo zdroji), **Run** do zásahu, **Run** znovu do dalšího zásahu, pak **◀◀ Continue back**: deska stojí na předchozím zásahu (chip `breakpoint`).
5. **Export session…** (uloží `session.ch32v003-session.json`), pak **Import session…** téhož souboru: deska stojí na začátku, **Run** zopakuje běh (konzole, LED, tlačítko ve stejných časech).
6. (nepovinné) VS Code + Native Debug (`request: attach`, `remote: true`, `gdbpath: gdb-multiarch`, `target: localhost:3333`): tlačítka Step Back / Reverse Continue v ovládání ladění; `docs/REVERSE.md`.

### Ovládání z klávesnice, skládání panelů, konzole v čase (po ruční kontrole M15)

- **Klávesy** (jako ladění ve VS Code; působí na čip, jehož panel je vidět, a nepůsobí při probíhajícím skoku v čase): **F5** Continue, **F6** Pause (Halt), **F10** Step over (volání `jal`/`jalr` s návratem do `ra` proběhne celé, ostatní instrukce je krok), **F11** Step (jedna instrukce; „step into“), **Shift+F11** Step out (proběhne do `ret` aktuální funkce podle symbolů ELF, bez symbolu do `ra`), **F8** Step back, **Shift+F8** Continue back. Step over a Step out jsou tlačítka v panelu čipu (dočasné breakpointy zmizí při zastavení desky). Ve VS Code je F10 Step over a Shift+F11 Step out; jinak mapování odpovídá.
- **Tlačítka** jsou vždy zobrazená a jen se zakazují (`disabled`): horní řádek panelu čipu (Step back, Step, Step over, Step out, Halt, Continue, Reset chip, Reset & halt, detach) a řádek záznamu v liště desky (odznak „in the past“ si drží místo, chybová řádka také). Informace o čipu (stav, čas, HCLK) jsou na řádku pod tlačítky.
- **Skok v čase** (posuvník, Step back, Continue back) je z pohledu uživatele okamžitý (jednotky až desítky ms), proto se **žádný modální dialog nezobrazuje** (zadavatel 2026-12-06). Store ale dál nepošle druhý skok, dokud utility proces neodpoví `reverseDone`. Continue back **bez breakpointů** skočí na začátek záznamu hned; s breakpointem, který se nikdy nezasáhne, přehrává celý záznam (sekundy).
- **Sériový monitor (M42)** má panel `SerialPanel.vue` pod konzolí čipu, ke kterému je připojený (`chips.monitorsOf`), na desce s víc monitory pro každý jeden. Text přichází událostí `console` se `serial: true` a drží ho `chips.serial`; zkracování má společné s konzolí (`lib/textTail.ts`). Bez monitoru je v konzoli tlačítko *Add serial monitor*, a když program vysílá na lince, kterou nikdo nečte (`chipState.unreadSerial`), i nabídka. Volby (konec řádku, čas u řádků, vše) patří monitoru a končí s deskou. Kotvy: `serial-monitor`, `serial-input`, `serial-baud`, `add-serial`.
- **Nový překlad (M43):** když se otevřený `.elf` na disku změní (`utility/firmwareWatch.ts`, jednou za sekundu), panel čipu nabídne *Load it* (`chipState.newerFirmware`, příkaz `reloadFirmware`). Sám se nenačte. V prohlížeči nabídka není.
- **Konzole** ukazuje výstup k času, kde deska stojí: po skoku zpět zmizí pozdější řádky, po skoku vpřed nebo Run se vrátí (UI si pamatuje výstup s časy, `console` události nesou časy kousků). Výstup nového běhu po vstupu v minulosti nahradí starou budoucnost.
- **Panely** mají vpravo nahoře malou šipku ▾/▸ (sbalit / rozbalit; Board, Console, Source, Disassembly, Registers, Pins, Peripherals, Memory, Logic analyzer, Warnings). Výchozí je rozbaleno. Volba se ukládá, u panelů čipu pro každý čip zvlášť (viz níže), do `emulator-settings.json` v adresáři aplikace (u instalované aplikace složka programu, ve vývoji `apps/desktop`; když tam nejde psát, např. `.deb` a AppImage, do adresáře uživatelských dat). Nainstalovaná aplikace ho zapisuje i do adresáře uživatelských dat, protože aktualizace na Windows složku programu smaže; platí novější z obou (`main/settingsFile.ts`); v prohlížeči (mock) do `localStorage`.

### Panely a okno čipu (M35)

- **Štítek čipu** (`ChipBadge.vue`): u desky s více čipy mají Console, Source, Disassembly, Registers, Pins, Peripherals a Memory v záhlaví jméno čipu, ke kterému patří. Panely desky (Board, Logic analyzer, Warnings) ho nemají.
- **Okno čipu** (*detach*) si podle jména čipu pamatuje polohu, velikost a maximalizaci. Samo se po spuštění neotevírá. Když místo není na žádném připojeném monitoru, otevře se uprostřed hlavního (`main/windowPlaces.ts`).
- **Sbalené panely patří čipu, ne oknu** (R6): co je sbalené v hlavním okně, je sbalené i po *detach* a naopak. Každý čip má svoje, i když se v hlavním okně přepíná. Čip, u kterého uživatel ještě nic nesbalil, vypadá jako ten, u kterého sbaloval naposledy. Board, Logic analyzer a Warnings mají jedno společné sbalení.
- **S čipem se přenesou i volby v panelech:** Source soubor a *follow pc*, Memory adresa, Peripherals periferie a *live*, Console *show all* (`usePanelChoice` v `lib/panel.ts`). Platí do otevření jiné desky a do souboru se neukládají.
- **Wayland (výchozí na Ubuntu):** okno svou polohu nezná a nemůže ji nastavit, umístí ho GNOME. Velikost, maximalizace a sbalené panely fungují (Electron 45, GNOME, vyzkoušeno 2026-12-29).
- **Nastavení:** okno ukládá jen klíč, který změnilo, proto si okna nic nepřepíšou. Hlavní proces změnu hned pošle ostatním oknům. Klíče: `foldedPanels` panely desky a výchozí stav pro nový čip, `foldedPanels@<čip>` panely čipu, `windowPlaces` polohy oken (píše jen hlavní proces), `panelView@<čip>` volby v panelech (jen v paměti). `EMU_SETTINGS_DIR` dá nastavení jinam, používá to `smoke`.

### Živé schéma v panelu Board (M36)

- **Jedna kresba na třech místech:** `BoardDrawing.vue` kreslí součástky, dráty, uzly a jména sítí pro editor (`EditorCanvas.vue`), panel Board (`LiveBoard.vue`) i obrázky na webu (`BoardPicture.vue`). Kdo ji použije, přidá jen svoje (výběr, stav) přes sloty a třídy.
- **Zdroj:** událost `boardSpec` (popis desky bez programů a jejich cest) po `boardReplaced` a na `refresh`. Deska bez `layout` se rozmístí stejným `openBoard` jako v editoru. Deska ze souboru relace se popíše z nastavení v relaci (`sessionDrawing` v `utility/boardHost.ts`, U4).
- **Součástky za běhu:** vše o typu je v `lib/liveParts.ts` (co ukazuje, co jde ovládat, jaký příkaz se pošle). Nová součástka s ovládáním potřebuje jen záznam tam, ostatní se kreslí samy. Každá si čte svůj stav (`LivePart.vue`), proto změna jedné nepřekresluje ostatní.
- **Pásek WS2812 (M38):** `LedMatrix.vue` kreslí LED v symbolu i ve větším obrazu, místa a vzhled počítá `lib/ledMatrix.ts`. Místo pro LED v symbolu (`ledRoom`) musí souhlasit s tvarem v `editor/geometry.ts`. Pásek, jehož LED by byly blíž než 8 px, pokračuje na dalším řádku. Tlumené barvy se kreslí jasnější (odmocnina 2,2), jinak by nebyly vidět.
- **Sedmisegment a bzučák (M39):** číslice kreslí `SegmentDigits.vue` uvnitř symbolu (`PartSymbol.vue`, druh `digits`), v editoru a na obrázcích zhasnuté. Volné místo mezi popisky počítá `freeRoom`. Zvuk bzučáku drží `LivePart.vue` (`lib/buzzerSound.ts`): zapíná ho kliknutí, hraje jen za běhu desky a s každou publikací dostane novou výšku.
- **Enkodér a teploměr (M40):** šipky pod knoflíkem posílají po jedné západce, podržení opakuje; šipky na klávesnici dělají totéž, stisk knoflíku je jako u tlačítka. Ručička ukazuje skutečnou polohu z desky. Posuvník v panelu součástky má krok a text podle `liveParts.ts`, takže ukazuje i °C. Které symboly jsou krabičky, říká `isBoxed` v `editor/geometry.ts`.
- **Kolečko** posouvá okno, po kliknutí do schématu přibližuje, dokud ukazatel neodejde nebo nepřijde Esc (R1, U1). Posun a přiblížení sdílí s editorem `lib/zoomView.ts`.
- **Úrovně drátů** jen u stojící desky (`lib/netLevels.ts`, U2). Šedý drát: žádný čip na něm není, nebo je analogový.
- **Výška** podle desky, 170 až 285 px, tažením dolního okraje jiná (`boardHeight` v nastavení, dvojklik ji vrátí).
- **Rozložení:** do 6 čipů karty vlevo a schéma vpravo, u víc čipů karty nahoře přes celou šířku, pod 760 px vše pod sebou.
- **Kotvy lekcí:** `component@…` a `push-button@…` jsou na součástce ve schématu, `chip-tab@…` zůstal na kartě čipu.

### Emulátor a editor na webu (M37)

- **Stránka `/emulator`** (`apps/docs/emulator.md`, `EmulatorPage.vue`): emulátor přes celou stránku, na jeho místě editor. Je za nimi jeden emulátor a běží dál, i když je vidět editor. Stav drží `stores/boardPage.ts` (testovatelný bez prohlížeče), prohlížeč obsluhuje komponenta. Worker spouští `pageEmulator.ts`, společný se stránkami lekcí.
- **Tlačítka v liště** (*Open board…*, *Edit board…*, *New board*) dostane `BoardBar.vue` přes `BOARD_PAGE` (`lib/host.ts`). Na stránkách lekcí tatáž tlačítka přejdou na stránku *Emulator* a desku vezmou s sebou v paměti (`handOver.ts`), i se zdrojovými soubory lekce.
- **Přepínání:** *Edit board…* se vrátí k rozdělané kresbě, pokud patří k desce, která je v emulátoru. Jinak ji otevře znovu a na neuložené změny se zeptá. *Apply to emulator* přepne na emulátor, **‹ Emulator** se vrátí bez použití.
- **ZIP bez knihovny** (`shared/zip.ts`): ukládá se nezkomprimovaně, aby soubor otevřel každý prohlížeč, čte se i komprimovaný přes `DecompressionStream` (Chrome 103, Firefox 113, Safari 16.4). Starší prohlížeč poradí ZIP rozbalit. Meze: 32 MB před a 64 MB po rozbalení, 5000 souborů, kontrola CRC. Jména se jen porovnávají.
- **Jména a místa souborů** má aplikace i web z `shared/boardFiles.ts`. Při otevření se z `chip0-blink.elf` ve složce `*.firmware` předpona čipu zase odebere, jinak by jméno s každým uložením rostlo.
- **Rozdělaná kresba** se 0,3 s po změně uloží do IndexedDB (`lib/keptDraft.ts`) ve formátu desky, ne jako vnitřní stav editoru. Při neuložených změnách se prohlížeč před zavřením vždy zeptá (vlastními slovy, text stránka určit nemůže). Kdo přesto odejde, dostane při návratu nabídku pokračovat. Uložená kresba se už nenabízí. Přechod na jinou stránku webu se neptá, kresba zůstane.
- **Lekce 7** běží vedle editoru: od šířky 1240 px má vlastní sloupec, jinak zůstane v rohu.
- **Vzhled ovládacích prvků:** VitePress ruší šipky seznamů, rámeček a šipky číselných polí, obrys pole a odrážky. `widget.css` je uvnitř emulátoru vrací (`revert`), nový druh prvku je potřeba na webu zkontrolovat.
- **Zkouška:** `node apps/docs/scripts/try-page.mjs chrome|firefox [out.zip]` po sestavení webu projde celý postup skutečnou myší.

## Průvodce, lekce a příklady (M17)

Tlačítko **? Lessons** v liště desky otevře panel s lekcemi a galerií příkladů; zvýraznění „Show me“ kreslí `TourOverlay.vue` kolem prvku s kotvou `data-tour`. Formát lekcí, druhy podmínek a seznam kotev jsou v `docs/LESSONS.md`. Deska se z dat (příklad, lekce) otevírá příkazem `openBoard`; okna po něm dostanou událost `boardReplaced` a zapomenou starou desku (`chips.ts` `resetBoard`, `emu.ts`). V prohlížeči (`?mock`) funguje totéž (`mockHost.ts` používá `BoardHost` jako proces utility).

## Díl, pouzdro a ERC (M20, M23)

- **Blok čipu** (`BoardView.vue`) ukazuje díl a pouzdro (`CH32V003J4M6 · SOP8`). **Výběr dílu (M23):** v panelu čipu je vedle jeho jména seznam všech dílů (`part-select`, CH32V003, CH32V002 … V007); změna postaví desku znovu se stejným firmwarem, součástkami a sítěmi (čas desky začne od nuly, firmware se ověří proti jádru nového dílu, `W-ELF`). Pouzdro bez pinů, které deska používá, je srozumitelná chyba a deska zůstane. Tlačítko **Save board…** v liště desky uloží desku jako `board.json` s vybranými díly a firmwarem: aplikace se zeptá dialogem, kam (`saveBoard` s cestou → `saveBoard.ts` → událost `boardSaved`), cesty k firmwaru zapíše relativně k tomuto souboru a obrazy bez vlastního souboru (příklady, lekce) uloží do `<jméno>.firmware/`. V prohlížeči (web dokumentace) se jen stáhne text (`boardFile`) se jmény souborů. Varování z nahrání firmwaru (`W-ELF`, `W-TIMING`) jsou vidět hned, ostatní až s potvrzeným časem (§6.5). Kód pravidla ERC je podtržený a po najetí ukáže popis. Funguje i na výchozí desce po spuštění (jeden CH32V003F4P6 bez součástek, `defaultBoard`); deska ze souboru relace popis nemá, díl na ní změnit ani ji uložit nejde. Díl lze zapsat i přímo do `board.json` ([BOARD-JSON.md](BOARD-JSON.md)).
- **Pins**: sloupec *no.* je číslo vývodu pouzdra, u sdruženého vývodu zvýrazněné složení (`8 = PD4 + PD1 + PD5`), u nevyvedeného GPIO „not brought out“ (nejde vynutit).
- **Warnings**: nálezy `ERC-xxx` mají v bublině u ID název pravidla a zdroj ([CHIPS.md](CHIPS.md)).
- Panely **Peripherals**, **Memory** a **Disassembly** berou adresy z popisu čipu (`lib/part.ts`, `registerMaps`).
- Ukázka v prohlížeči: `?mock&demo=j4m6`; v aplikaci Examples → `j4m6-conflict`, `j4m6-shared-pins`.
